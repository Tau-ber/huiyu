import { initLayouts } from './layouts'
import { initReceipts, readTopic } from './receipts'
import { initPhrases } from './phrases'
import { initBond, readBond, getMemories, suggest } from './bond'
import { initArchive, readAppearances } from './archive'
import { page, previous, initTimeline } from './timeline'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { randomUUID as uuid } from 'node:crypto'
import { presets, validateCard, exportCard, type Card } from '../shared/personas'
import type { Profile, Person, Room, Service, State, Mode } from '../shared/api'
import { defaultMapping } from '../device'
import { loadProfile, saveProfile } from './key-settings'
import type { Vault } from './vault'

export function check(ok: unknown, message = '数据已变化，请重试。'): asserts ok {
  if (!ok) throw new Error(message)
}
export function required(value: string, length: number) {
  check(
    typeof value === 'string' && value.trim() && value.trim().length <= length,
    '请填写 1 至 ' + length + ' 个字符。',
  )
  return value.trim()
}

export class Store {
  db: DatabaseSync
  profile: Profile
  constructor(file: string) {
    this.db = new DatabaseSync(file)
    this.db.exec(`
      PRAGMA foreign_keys=ON;
      PRAGMA secure_delete=ON;
      CREATE TABLE IF NOT EXISTS people(id TEXT PRIMARY KEY, card TEXT NOT NULL, preset INTEGER UNIQUE, paused INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS memories(id TEXT PRIMARY KEY, person TEXT REFERENCES people(id) ON DELETE CASCADE, text TEXT, enabled INTEGER);
      CREATE TABLE IF NOT EXISTS rooms(id TEXT PRIMARY KEY, person TEXT REFERENCES people(id) ON DELETE CASCADE, mode TEXT, title TEXT, touched INTEGER, auth TEXT, omitMemory INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS lines(id TEXT PRIMARY KEY, room TEXT REFERENCES rooms(id) ON DELETE CASCADE, role TEXT, content TEXT, model TEXT, status TEXT, error TEXT, time INTEGER);
      CREATE INDEX IF NOT EXISTS line_room ON lines(room);
      CREATE TABLE IF NOT EXISTS resume_marks(seq INTEGER PRIMARY KEY, line TEXT NOT NULL UNIQUE REFERENCES lines(id) ON DELETE CASCADE, note TEXT NOT NULL, revision TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS services(id TEXT PRIMARY KEY, name TEXT, baseUrl TEXT, model TEXT, revision TEXT);
      CREATE TABLE IF NOT EXISTS keyed(id TEXT PRIMARY KEY REFERENCES services(id) ON DELETE CASCADE);
      CREATE TABLE IF NOT EXISTS copied(line TEXT PRIMARY KEY REFERENCES lines(id) ON DELETE CASCADE);
      CREATE TABLE IF NOT EXISTS alternatives(service TEXT REFERENCES services(id) ON DELETE CASCADE,model TEXT,PRIMARY KEY(service,model));
      CREATE INDEX IF NOT EXISTS room_person ON rooms(person,mode,touched);
      CREATE INDEX IF NOT EXISTS room_auth ON rooms(auth);
      CREATE TABLE IF NOT EXISTS last_visit(person TEXT REFERENCES people(id) ON DELETE CASCADE, mode TEXT, room TEXT REFERENCES rooms(id) ON DELETE CASCADE, PRIMARY KEY(person,mode));
      CREATE TABLE IF NOT EXISTS room_pin(room TEXT PRIMARY KEY REFERENCES rooms(id) ON DELETE CASCADE);
      CREATE TABLE IF NOT EXISTS room_path(room TEXT PRIMARY KEY REFERENCES rooms(id) ON DELETE CASCADE, parent TEXT REFERENCES rooms(id) ON DELETE CASCADE, source TEXT REFERENCES lines(id) ON DELETE SET NULL, origin TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS path_parent ON room_path(parent);
      CREATE INDEX IF NOT EXISTS path_source ON room_path(source);
      CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY, data TEXT);
      UPDATE lines SET status='stopped' WHERE status='stream';
    `)
    initReceipts(this)
    initPhrases(this)
    initTimeline(this)
    initBond(this)
    initArchive(this)
    const [row] = this.all<{ data: string }>('SELECT data FROM settings WHERE id=1')
    if (row) this.profile = loadProfile(row.data)
    else {
      this.restore()
      this.profile = {
        person: this.people()[0].id,
        mode: '陪伴',
        room: '',
        service: 'demo',
        limit: 8,
        mapping: [...defaultMapping],
        reviewAll: false,
        shortcut: false,
        virtual: false,
        dial: 'person',
      }
    }
    initLayouts(this)
    this.select(this.profile.person, this.profile.mode, this.profile.room)
  }
  run(sql: string, ...v: SQLInputValue[]) {
    return this.db.prepare(sql).run(...v)
  }
  all<T>(sql: string, ...v: SQLInputValue[]) {
    return this.db.prepare(sql).all(...v) as T[]
  }
  transaction<T>(fn: () => T, { saveSettings = true } = {}) {
    const before = { ...this.profile }
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const value = fn()
      if (saveSettings) this.save()
      this.db.exec('COMMIT')
      return value
    } catch (err) {
      this.db.exec('ROLLBACK')
      this.profile = before
      throw err
    }
  }
  save() {
    const { person, mode, room } = this.profile
    this.run(
      'INSERT INTO last_visit VALUES(?,?,?) ON CONFLICT(person,mode) DO UPDATE SET room=excluded.room WHERE room<>excluded.room',
      person,
      mode,
      room,
    )
    this.run('INSERT OR REPLACE INTO settings VALUES(1,?)', saveProfile(this.profile))
  }
  people(): Person[] {
    return this.all<{ id: string; card: string; preset: number | null; paused: number }>(
      'SELECT * FROM people ORDER BY rowid',
    ).map(({ id, card, preset, paused }) => ({
      ...validateCard(JSON.parse(card)),
      id,
      preset,
      paused: !!paused,
    }))
  }
  restore() {
    presets.forEach((p, i) =>
      this.run('INSERT OR IGNORE INTO people(id,card,preset) VALUES(?,?,?)', uuid(), JSON.stringify(p), i),
    )
  }
  card(id: string) {
    const p = this.people().find((p) => p.id === id)
    check(p)
    return p
  }
  export(id: string) {
    return exportCard(this.card(id))
  }
  putCard(card: Card, id?: string) {
    const json = JSON.stringify(validateCard(card))
    if (id) check(this.run('UPDATE people SET card=? WHERE id=?', json, id).changes)
    else {
      id = uuid()
      this.run('INSERT INTO people(id,card) VALUES(?,?)', id, json)
    }
    this.select(id)
  }
  rooms() {
    return this.all<Room>(
      `SELECT r.id,r.title,r.touched,r.omitMemory,(f.room IS NOT NULL) AS follow,(pin.room IS NOT NULL) AS pinned,link.parent,link.source,link.origin
      FROM rooms r LEFT JOIN room_follow f ON f.room=r.id LEFT JOIN room_pin pin ON pin.room=r.id LEFT JOIN room_path link ON link.room=r.id
      WHERE r.person=? AND r.mode=? ORDER BY pinned DESC,r.touched DESC,r.rowid DESC`,
      this.profile.person,
      this.profile.mode,
    )
  }
  select(person: string, mode: Mode = this.profile.mode, room?: string) {
    this.card(person)
    check(mode === '陪伴' || mode === '编程')
    Object.assign(this.profile, { person, mode })
    const rooms = this.rooms()
    const remembered = this.all<{ room: string }>(
      'SELECT room FROM last_visit WHERE person=? AND mode=?',
      person,
      mode,
    )[0]
    const current = rooms.find((c) => c.id === (room ?? remembered?.room)) || rooms[0]
    if (!current) this.newRoom()
    else {
      this.profile.room = current.id
      this.save()
    }
  }
  newRoom(clean = false) {
    const id = uuid()
    this.run(
      'INSERT INTO rooms VALUES(?,?,?,?,?,?,?)',
      id,
      this.profile.person,
      this.profile.mode,
      '新会话',
      Date.now(),
      '',
      +clean,
    )
    this.profile.room = id
    this.save()
  }
  needsKey(id: string) {
    return this.all('SELECT 1 FROM keyed WHERE id=?', id).length > 0
  }
  getService(id: string) {
    if (id === 'demo') return { id, name: '本地模拟', model: '本地模拟', baseUrl: '', revision: 'demo' }
    const [s] = this.all<Omit<Service, 'keyState'> & { revision: string }>(
      'SELECT * FROM services WHERE id=?',
      id,
    )
    check(s, '找不到该服务。')
    return s
  }
  read(vault: Pick<Vault, 'status'>, version: number): State {
    const { room, person, service } = this.profile
    const [r] = this.all<{ auth: string }>('SELECT auth FROM rooms WHERE id=? AND person=?', room, person)
    check(r)
    const services: Service[] = [
      { id: 'demo', name: '本地模拟', baseUrl: '', model: '本地模拟', keyState: 'none' },
      ...this.all<Omit<Service, 'keyState'>>(
        'SELECT id,name,baseUrl,model,(SELECT count(*) FROM rooms WHERE auth=services.revision) AS sharedRooms FROM services ORDER BY rowid',
      ).map((s): Service => {
        const keyState = vault.status(s.id, s.baseUrl)
        const models = this.all<{ model: string }>(
          'SELECT model FROM alternatives WHERE service=? ORDER BY rowid',
          s.id,
        ).map((r) => r.model)
        return {
          ...s,
          models: [...new Set([s.model, ...models])],
          keyState: keyState === 'none' && this.needsKey(s.id) ? 'unavailable' : keyState,
        }
      }),
    ]
    const recent = page(this)
    const revision = this.getService(service).revision
    let prior: ReturnType<typeof previous> | undefined
    if (recent.earlier && recent.lines.length) {
      const [first] = this.all<{ pos: number }>(
        'SELECT rowid pos FROM lines WHERE id=?',
        recent.lines[0].id,
      )
      prior = previous(this, first.pos)
    }
    return {
      ...this.profile,
      appearances: readAppearances(this),
      bond: readBond(this),
      topic: readTopic(this, recent.lines.at(-1)?.id, revision),
      earlier: recent.earlier,
      prior,
      version,
      services,
      people: this.people(),
      rooms: this.rooms(),
      memories: getMemories(this),
      lines: recent.lines,
      marked: this.all<{ line: string }>(
        'SELECT m.line FROM resume_marks m CROSS JOIN lines q ON q.id=m.line WHERE q.room=?',
        room,
      ).map((row) => row.line),
      needsConsent: service !== 'demo' && (this.profile.reviewAll === true || revision !== r.auth),
    }
  }
  begin(text: string, retry?: string) {
    const { room, service } = this.profile
    const { revision, model } = this.getService(service)
    const time = Date.now()
    if (retry) {
      check(
        this.run(
          "UPDATE lines SET content='',status='stream',model=?,error='',time=? WHERE id=? AND room=? AND role='assistant'",
          model,
          time,
          retry,
          room,
        ).changes,
      )
      // A retry overwrites an incomplete reply. Keep the confirmed memory,
      // but never link it to the replacement answer.
      this.run('DELETE FROM memory_source WHERE line=?', retry)
    } else {
      const question = uuid()
      this.run("INSERT INTO lines VALUES(?,?,'user',?,?,'done','',?)", question, room, text, model, time)
      suggest(this, text, question)
      this.run(
        "UPDATE rooms SET title=? WHERE id=? AND title='新会话' AND (SELECT count(*) FROM lines WHERE room=?)=1",
        Array.from(text.replace(/\s+/g, ' ')).slice(0, 30).join(''),
        room,
        room,
      )
    }
    this.run('UPDATE rooms SET auth=?, touched=? WHERE id=?', revision, time, room)
    if (retry) return retry
    const id = uuid()
    this.run("INSERT INTO lines VALUES(?,?,'assistant','',?,'stream','',?)", id, room, model, time)
    return id
  }
}

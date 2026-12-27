import { lockArchive, unlockArchive, isLocked, maxLocked, maxBackup } from './archive-crypto'
import { validArchivePassword } from '../shared/archive'
import { randomBytes, randomUUID as uuid } from 'node:crypto'
import { lstat } from 'node:fs/promises'
import { readBounded, saveAtomic } from './local-file'
import { isAbsolute, join, resolve } from 'node:path'
import { Worker } from 'node:worker_threads'
import { DatabaseSync } from 'node:sqlite'
import type { BrowserWindow } from 'electron'
import type { Engine } from './engine'
import type { Store } from './store'
import type { Mode, Result, State } from '../shared/api'
import type { Appearance, ArchiveCommand, ArchivePreview, PhotoSlot } from '../shared/archive'
import { assessTransfer, type PortablePhrase } from '../shared/phrase-transfer'
import { phraseLimit, type PhraseScope } from '../shared/phrases'
import { validatePhraseField } from './phrases'
import { validateCard, type Card } from '../shared/personas'
import { categories, guessCategory, validateSettings, type BondSettings } from '../shared/bond'
import { readSettings, writeSettings } from './recall-settings'
import { noteOrigin } from '../shared/notes'
import { memoryHash } from './bond'

const MiB = 1024 * 1024
const maxPhoto = 12 * MiB
const format = 'su7-companion.private-backup'
const invalid = '备份格式或内容无效，请选择完整的洄语或 SU7 Companion 私人备份。'
const badImage =
  '请选择有效的 PNG 或 JPEG，文件不超过 12 MB、单边不超过 8192 像素，合计不超过 2400 万像素。'
const tooLarge = '备份超过 64 MB 或条目上限，请减少会话或图片后重试。'
class ArchiveError extends Error {}
function ensure(value: unknown, message = invalid): asserts value {
  if (!value) throw new ArchiveError(message)
}

export function initArchive(s: Store) {
  s.db.exec(`CREATE TABLE IF NOT EXISTS appearance(
    person TEXT PRIMARY KEY REFERENCES people(id) ON DELETE CASCADE,
    avatar TEXT, background TEXT
  )`)
}

export function readAppearance(s: Store, person: string): Appearance {
  const [row] = s.all<{ avatar: string | null; background: string | null }>(
    'SELECT avatar,background FROM appearance WHERE person=?',
    person,
  )
  return { avatarUrl: row?.avatar ?? undefined, backgroundUrl: row?.background ?? undefined }
}

export function readAppearances(s: Store): Record<string, Appearance> {
  const rows = s.all<{ person: string; avatar: string | null; background: string | null }>(
    'SELECT person,avatar,CASE WHEN person=? THEN background END AS background FROM appearance',
    s.profile.person,
  )
  return Object.fromEntries(
    rows.map((r) => [
      r.person,
      { avatarUrl: r.avatar ?? undefined, backgroundUrl: r.background ?? undefined },
    ]),
  )
}

function setAppearance(db: DatabaseSync, person: string, value: Appearance) {
  if (!value.avatarUrl && !value.backgroundUrl) {
    db.prepare('DELETE FROM appearance WHERE person=?').run(person)
  } else {
    db.prepare('INSERT OR REPLACE INTO appearance(person,avatar,background) VALUES(?,?,?)').run(
      person,
      value.avatarUrl ?? null,
      value.backgroundUrl ?? null,
    )
  }
}

type ImageAPI = Pick<typeof Electron.nativeImage, 'createFromBuffer' | 'createFromBitmap'>

// Check encoded dimensions before invoking the native decoder. JPEG frame headers
// may follow variable-length metadata, so skip each complete segment by its size.
export function imageSize(b: Buffer) {
  ensure(b.length >= 24 && b.length <= maxPhoto, badImage)
  function dimensions(w: number, h: number) {
    ensure(w > 0 && h > 0 && w <= 8192 && h <= 8192 && w * h <= 24_000_000, badImage)
    return { width: w, height: h }
  }
  if (b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) {
    ensure(b.readUInt32BE(8) === 13 && b.toString('latin1', 12, 16) === 'IHDR', badImage)
    return dimensions(b.readUInt32BE(16), b.readUInt32BE(20))
  }
  ensure(b.readUInt16BE(0) === 0xffd8, badImage)
  let i = 2
  while (i + 4 <= b.length) {
    ensure(b[i++] === 0xff, badImage)
    while (b[i] === 0xff) i++
    const marker = b[i++]
    ensure(i + 2 <= b.length && marker !== 0xda && marker !== 0xd9, badImage)
    const size = b.readUInt16BE(i)
    ensure(size >= 2 && i + size <= b.length, badImage)
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      ensure(size >= 8, badImage)
      return dimensions(b.readUInt16BE(i + 5), b.readUInt16BE(i + 3))
    }
    i += size
  }
  throw new ArchiveError(badImage)
}

export function photoURL(bytes: Buffer, slot: PhotoSlot, native: ImageAPI): string {
  const header = imageSize(bytes)
  let image = native.createFromBuffer(bytes)
  ensure(!image.isEmpty(), badImage)
  let { width, height } = image.getSize()
  ensure(width > 0 && height > 0 && width * height === header.width * header.height, badImage)
  const avatar = slot === 'avatar'
  if (avatar && width !== height) {
    const d = Math.min(width, height)
    image = image.crop({
      x: Math.floor((width - d) / 2),
      y: Math.floor((height - d) / 2),
      width: d,
      height: d,
    })
    width = height = d
  }
  const scale = Math.min(1, (avatar ? 144 : 1600) / width, (avatar ? 144 : 1200) / height)
  if (scale < 1)
    image = image.resize({
      width: Math.max(1, Math.round(width * scale)),
      height: Math.max(1, Math.round(height * scale)),
      quality: 'best',
    })
  // Round-trip the decoded pixels. No original path, EXIF or trailing file bytes.
  const clean = native.createFromBitmap(image.toBitmap(), image.getSize())
  const encoded = avatar ? clean.toPNG() : clean.toJPEG(82)
  ensure(encoded.length > 0 && encoded.length <= (avatar ? 128 * 1024 : 3 * MiB), badImage)
  return 'data:image/' + (avatar ? 'png' : 'jpeg') + ';base64,' + encoded.toString('base64')
}

type MemoryRecord = {
  text: string
  enabled: boolean
  category: string
  pinned: boolean
  updated: number
  origin: string
  sourceLine?: number
}
type RoomRecord = { title: string; mode: Mode; touched: number; omitMemory: boolean }
type MessageRecord = {
  room: number
  role: 'user' | 'assistant'
  content: string
  status: 'done' | 'error' | 'stopped'
  time: number
  copied: boolean
}
type Suggestion = { line: number; text: string; category: string; created: number }
type Backup = {
  format: typeof format
  version: 1 | 2
  phrases?: PortablePhrase[]
  created: number
  card: Card
  paused: boolean
  settings: BondSettings
  appearance: Appearance
  memories: MemoryRecord[]
  rooms: RoomRecord[]
  active: number
  messages: MessageRecord[]
  candidates: Suggestion[]
  ignored: string[]
}

function record(value: unknown): asserts value is Record<string, unknown> {
  ensure(value && typeof value === 'object' && !Array.isArray(value))
}
function list(value: unknown, max: number): unknown[] {
  ensure(Array.isArray(value))
  ensure(value.length <= max, tooLarge)
  return value
}
function str(value: unknown, max: number, empty = false) {
  ensure(typeof value === 'string' && value.length <= max && (empty || value.trim().length))
  return value
}
function bool(v: unknown) {
  ensure(typeof v === 'boolean')
  return v
}
function integer(v: unknown, max = 8640000000000000) {
  ensure(typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= max)
  return v
}
function category(value: unknown) {
  const c = str(value, 64)
  ensure(categories.includes(c))
  return c
}

function checkTransfer(existing: PortablePhrase[], incoming: PortablePhrase[]) {
  const { conflicts, free } = assessTransfer(existing, incoming)
  ensure(!conflicts.some(Boolean), '常用语标题或正文重复，未导入任何条目。')
  for (const item of incoming)
    ensure(--free[item.scope] >= 0, '每种用途最多保存 ' + phraseLimit + ' 条常用语，未导入任何条目。')
}

function validatePhrases(value: unknown): PortablePhrase[] {
  const rows = list(value, 2 * phraseLimit)
  ensure(rows.length)
  const items = rows.map((row): PortablePhrase => {
    record(row)
    ensure(Object.keys(row).length === 4 && (row.scope === 'chat' || row.scope === 'reply'))
    return {
      scope: row.scope,
      title: validatePhraseField(row.title, true),
      text: validatePhraseField(row.text, false),
      pinned: bool(row.pinned),
    }
  })
  checkTransfer([], items)
  return items
}

function validateBackup(input: unknown, encrypted: boolean, native?: ImageAPI): Backup {
  record(input)
  ensure(input.format === format)
  // Only the authenticated envelope may opt in. Old readers reject v2
  // instead of silently discarding selected phrases on restore.
  ensure((input.version === 1 && !('phrases' in input)) || (encrypted && input.version === 2))
  const phrases = input.version === 2 ? validatePhrases(input.phrases) : undefined
  const card = validateCard(input.card)
  const settings = validateSettings(input.settings)
  const messagesInput = list(input.messages, 200_000)
  const memories = list(input.memories, 20_000).map((m) => {
    record(m)
    ensure(
      m.origin === '手动' || m.origin === '建议' || (noteOrigin(m.origin) && m.sourceLine === undefined),
    )
    return {
      text: str(m.text, 2000),
      enabled: bool(m.enabled),
      category: category(m.category),
      pinned: bool(m.pinned),
      updated: integer(m.updated),
      origin: m.origin,
      sourceLine: m.sourceLine === undefined ? undefined : integer(m.sourceLine, messagesInput.length - 1),
    }
  })
  const rooms = list(input.rooms, 10_000).map((r): RoomRecord => {
    record(r)
    ensure(r.mode === '陪伴' || r.mode === '编程')
    return {
      mode: r.mode,
      title: str(r.title, 100),
      touched: integer(r.touched),
      omitMemory: bool(r.omitMemory),
    }
  })
  const active = integer(input.active, rooms.length - 1)
  const pending = new Set<number>()
  const messages = messagesInput.map((m): MessageRecord => {
    record(m)
    const room = integer(m.room, rooms.length - 1)
    const user = !pending.has(room)
    ensure(m.role === (user ? 'user' : 'assistant'))
    ensure(m.status === 'done' || (!user && (m.status === 'stopped' || m.status === 'error')))
    if (user) pending.add(room)
    else pending.delete(room)
    return {
      room,
      role: user ? 'user' : 'assistant',
      status: m.status,
      time: integer(m.time),
      content: str(m.content, user ? 100_000 : 524_288, !user),
      copied: bool(m.copied),
    }
  })
  ensure(!pending.size)
  for (const m of memories) {
    if (m.sourceLine !== undefined) ensure(messages[m.sourceLine].content.length)
  }
  const candidates = list(input.candidates, 20_000).map((c) => {
    record(c)
    const line = integer(c.line, messages.length - 1)
    ensure(messages[line].role === 'user' && !messages[line].copied)
    return { line, text: str(c.text, 2000), category: category(c.category), created: integer(c.created) }
  })
  ensure(new Set(candidates.map((c) => memoryHash(c.text))).size === candidates.length)
  const ignored = list(input.ignored, 100_000).map((h) => {
    ensure(typeof h === 'string' && /^[0-9a-f]{64}$/.test(h))
    return h
  })
  ensure(new Set(ignored).size === ignored.length)
  const appearance: Appearance = {}
  record(input.appearance)
  for (const slot of ['avatar', 'background'] as const) {
    const key = `${slot}Url` as const
    const value = input.appearance[key]
    if (value === undefined) continue
    const prefix = slot === 'avatar' ? 'data:image/png;base64,' : 'data:image/jpeg;base64,'
    ensure(
      typeof value === 'string' &&
        value.startsWith(prefix) &&
        value.length <= (slot === 'avatar' ? 180_000 : 4 * MiB + 32),
      badImage,
    )
    const bytes = Buffer.from(value.slice(prefix.length), 'base64')
    ensure(prefix + bytes.toString('base64') === value, badImage)
    imageSize(bytes)
    // Native verification and resampling are mandatory for all external images.
    appearance[key] = native ? photoURL(bytes, slot, native) : value
  }
  return {
    format,
    version: input.version,
    ...(phrases && { phrases }),
    created: integer(input.created),
    card,
    paused: bool(input.paused),
    settings,
    appearance,
    memories,
    rooms,
    active,
    messages,
    candidates,
    ignored,
  }
}

// Backups use array positions instead of local IDs. Only explicit columns cross
// this boundary, never model names, service revisions, authentication or errors.
type ExportScope = Pick<Store['profile'], 'person' | 'room'>
function readPhrases(db: DatabaseSync, person: string, scopes: PhraseScope[]): PortablePhrase[] {
  return scopes.flatMap((scope) =>
    db
      .prepare(
        'SELECT title,text,pinned FROM phrases WHERE person=? AND scope=? ORDER BY pinned DESC,seq DESC LIMIT ?',
      )
      .all(person, scope, phraseLimit + 1)
      .map(({ title, text, pinned }) => ({
        scope,
        title: String(title),
        text: String(text),
        pinned: !!pinned,
      })),
  )
}
function encode(db: DatabaseSync, profile: ExportScope, scopes: PhraseScope[] = []) {
  const { person, room } = profile
  const p = db.prepare('SELECT card,paused FROM people WHERE id=?').get(person)
  ensure(p && typeof p.card === 'string')
  const settings = readSettings(db, person)
  const rows = db
    .prepare('SELECT id,title,mode,touched,omitMemory FROM rooms WHERE person=? ORDER BY rowid LIMIT 10001')
    .all(person)
  ensure(rows.length <= 10_000, tooLarge)
  const roomMap = new Map(rows.map((r, i) => [r.id, i]))
  const memories = db
    .prepare(
      `
    SELECT m.text,m.enabled,x.category,x.pinned,x.updated,x.origin,src.line
    FROM memories m LEFT JOIN memory_meta x ON x.id=m.id
    LEFT JOIN memory_source src ON src.id=m.id
    WHERE m.person=? ORDER BY m.rowid LIMIT 20001`,
    )
    .all(person)
  const candidates = db
    .prepare(
      'SELECT line,text,category,created FROM bond_candidates WHERE person=? ORDER BY rowid LIMIT 20001',
    )
    .all(person)
  const ignored = db
    .prepare('SELECT hash FROM bond_ignored WHERE person=? ORDER BY rowid LIMIT 100001')
    .all(person)
  ensure(memories.length <= 20_000 && candidates.length <= 20_000 && ignored.length <= 100_000, tooLarge)
  // Track only referenced messages. Reject mismatched owners instead of reading another role.
  const lineMap = new Map<string, number>()
  for (const m of memories) if (m.line !== null) lineMap.set(String(m.line), -1)
  for (const c of candidates) lineMap.set(String(c.line), -1)
  const messages = []
  let bytes = 0
  // Sort row IDs only. A joined ORDER BY over the full rows can spill large
  // message bodies to SQLite temporary storage before the size check.
  const query = db.prepare(`
    SELECT l.id,l.room,l.content,l.role,l.time,l.status,c.line IS NOT NULL AS copied
    FROM lines l LEFT JOIN copied c ON c.line=l.id
    WHERE l.rowid IN (
      SELECT m.rowid FROM rooms r JOIN lines m ON m.room=r.id WHERE r.person=? LIMIT 200001
    ) ORDER BY l.rowid`)
  // Use positional rows for the hot loop. SQLite can skip creating a named
  // property for every column of up to 200,000 emitted rows.
  query.setReturnArrays(true)
  const records = query.iterate(person) as unknown as Iterable<
    [string, string, string, string, number, string, number]
  >
  for (const [id, owner, content, role, time, status, copied] of records) {
    ensure(status !== 'stream', '回复正在生成，请等结束或停止后再备份。')
    ensure(typeof content === 'string')
    bytes += Buffer.byteLength(content)
    ensure(bytes <= maxBackup && messages.length < 200_000, tooLarge)
    if (lineMap.has(id)) lineMap.set(id, messages.length)
    messages.push({ room: roomMap.get(owner), role, content, time, status, copied: !!copied })
  }
  const image = db.prepare('SELECT avatar,background FROM appearance WHERE person=?').get(person)
  const phrases = readPhrases(db, person, scopes)
  const data = validateBackup(
    {
      format,
      version: phrases.length ? 2 : 1,
      ...(phrases.length && { phrases }),
      created: Date.now(),
      card: JSON.parse(p.card),
      paused: !!p.paused,
      settings,
      memories: memories.map((m) => ({
        text: m.text,
        enabled: !!m.enabled,
        category: m.category ?? guessCategory(String(m.text)),
        pinned: !!m.pinned,
        updated: m.updated ?? 0,
        origin: m.origin ?? '手动',
        sourceLine: m.line === null ? undefined : lineMap.get(String(m.line)),
      })),
      rooms: rows.map((r) => ({ ...r, omitMemory: !!r.omitMemory })),
      active: roomMap.get(room),
      messages,
      candidates: candidates.map((c) => ({ ...c, line: lineMap.get(String(c.line)) })),
      ignored: ignored.map((r) => r.hash),
      appearance: { avatarUrl: image?.avatar ?? undefined, backgroundUrl: image?.background ?? undefined },
    },
    scopes.length > 0,
  )
  const raw = JSON.stringify(data)
  ensure(Buffer.byteLength(raw) <= maxBackup, tooLarge)
  return raw
}

function insertPhrases(db: DatabaseSync, person: string, items: PortablePhrase[]) {
  const insert = db.prepare(
    'INSERT INTO phrases(id,person,scope,revision,title,text,pinned) VALUES(?,?,?,?,?,?,?)',
  )
  // Lists use descending sequence numbers within each pin group.
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]
    insert.run(uuid(), person, item.scope, uuid(), item.title, item.text, +item.pinned)
  }
}

function mergePhrases(
  db: DatabaseSync,
  person: string,
  items: PortablePhrase[] | undefined,
  indices: number[],
) {
  ensure(
    items && Array.isArray(indices) && indices.length && indices.length <= items.length,
    '请选择有效的常用语。',
  )
  const selected = new Set<number>()
  for (const index of indices) {
    ensure(Number.isSafeInteger(index) && index >= 0 && index < items.length, '请选择有效的常用语。')
    selected.add(index)
  }
  ensure(selected.size === indices.length, '请勿重复选择常用语。')
  const incoming = items.filter((_, index) => selected.has(index))
  // Recheck live rows and insert under one write lock, without saving
  // settings, stopping a conversation, or changing the active profile.
  db.exec('BEGIN IMMEDIATE')
  try {
    checkTransfer(readPhrases(db, person, ['chat', 'reply']), incoming)
    insertPhrases(db, person, incoming)
    db.exec('COMMIT')
    return incoming.length
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK')
  }
}

function insertRole(db: DatabaseSync, data: Backup) {
  const person = uuid()
  db.prepare('INSERT INTO people(id,card,paused) VALUES(?,?,?)').run(
    person,
    JSON.stringify(data.card),
    +data.paused,
  )
  writeSettings(db, person, data.settings)
  if (data.phrases) insertPhrases(db, person, data.phrases)
  setAppearance(db, person, data.appearance)
  const putMemory = db.prepare('INSERT INTO memories(id,person,text,enabled) VALUES(?,?,?,?)')
  const putMeta = db.prepare('INSERT INTO memory_meta(id,category,pinned,updated,origin) VALUES(?,?,?,?,?)')
  // A fresh 96-bit prefix plus a 32-bit index yields opaque, locality-friendly
  // IDs. Source links need no message ID array or per-memory database lookup.
  const prefix = randomBytes(12).toString('hex')
  const lineID = (i: number) => prefix + i.toString(16).padStart(8, '0')
  const sources: [string, number][] = []
  for (const m of data.memories) {
    const id = uuid()
    putMemory.run(id, person, m.text, +m.enabled)
    if (m.sourceLine !== undefined) sources.push([id, m.sourceLine])
    putMeta.run(id, m.category, +m.pinned, m.updated, m.origin)
  }
  const putRoom = db.prepare(
    "INSERT INTO rooms(id,person,mode,title,touched,auth,omitMemory) VALUES(?,?,?,?,?,'',?)",
  )
  const rooms = data.rooms.map((r) => {
    const id = uuid()
    putRoom.run(id, person, r.mode, r.title, r.touched, +r.omitMemory)
    return id
  })
  const putLine = db.prepare(
    "INSERT INTO lines(id,room,role,content,status,model,error,time) VALUES(?,?,?,?,?,'备份记录',?,?)",
  )
  const copy = db.prepare('INSERT INTO copied(line) VALUES(?)')
  data.messages.forEach((l, i) => {
    const id = lineID(i)
    putLine.run(
      id,
      rooms[l.room],
      l.role,
      l.content,
      l.status,
      l.status === 'error' ? '备份中的请求失败' : '',
      l.time,
    )
    if (l.copied) copy.run(id)
  })
  const putSource = db.prepare('INSERT INTO memory_source(id,line) VALUES(?,?)')
  for (const [id, i] of sources) putSource.run(id, lineID(i))
  const suggest = db.prepare(
    'INSERT INTO bond_candidates(id,person,line,text,category,created,hash) VALUES(?,?,?,?,?,?,?)',
  )
  for (const c of data.candidates)
    suggest.run(uuid(), person, lineID(c.line), c.text, c.category, c.created, memoryHash(c.text))
  const skip = db.prepare('INSERT INTO bond_ignored(person,hash) VALUES(?,?)')
  for (const hash of data.ignored) skip.run(person, hash)
  // Imported conversations must never inherit prior permission to share.
  return { person, mode: data.rooms[data.active].mode, room: rooms[data.active], service: 'demo' }
}

type Summary = Omit<Extract<ArchivePreview, { locked?: false }>, 'token'>
function summary(data: Backup): Summary {
  return {
    created: data.created,
    name: data.card.name,
    subtitle: data.card.subtitle,
    prompt: data.card.prompt,
    rooms: data.rooms.length,
    messages: data.messages.length,
    memories: data.memories.length,
    candidates: data.candidates.length,
    avatar: !!data.appearance.avatarUrl,
    background: !!data.appearance.backgroundUrl,
    ...(data.phrases && { phrases: structuredClone(data.phrases) }),
  }
}

export type ArchiveJob =
  | { op: 'encode'; db: string; profile: ExportScope; password?: string; scopes?: PhraseScope[] }
  | { op: 'decode'; bytes: Uint8Array; password?: string }
  | { op: 'commit'; db: string; appearance: Appearance }
type Decoded = { summary: Summary; appearance: Appearance }
type WorkerSelection = ReturnType<typeof insertRole>
type WorkerResult = WorkerSelection | Decoded | Uint8Array

function readJSON(bytes: Uint8Array) {
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
}
async function decrypt(bytes: Buffer, password: string) {
  return unlockArchive(bytes, password).catch(() => {
    throw new ArchiveError('密码不正确或备份已损坏。')
  })
}

// Executed inside archive-worker only. No Store constructor, app lifecycle,
// account credentials, IPC APIs or mutation of the existing user's settings.
export function archiveProcessor() {
  let staged: Backup | undefined
  return async (job: ArchiveJob): Promise<{ value: WorkerResult } | { error: string }> => {
    try {
      if (job.op === 'decode') {
        const b = Buffer.from(job.bytes.buffer, job.bytes.byteOffset, job.bytes.byteLength)
        const data = validateBackup(
          job.password === undefined ? readJSON(b) : await decrypt(b, job.password),
          job.password !== undefined,
        )
        staged = data
        return { value: { summary: summary(data), appearance: data.appearance } }
      }
      const db = new DatabaseSync(job.db, { readOnly: job.op === 'encode' })
      let json: string
      try {
        db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000;')
        if (job.op === 'commit') {
          ensure(staged)
          const data = staged
          staged = undefined
          data.appearance = job.appearance
          db.exec('BEGIN IMMEDIATE')
          const selection = insertRole(db, data)
          db.exec('COMMIT')
          return { value: selection }
        }
        db.exec('BEGIN')
        json = encode(db, job.profile, job.password === undefined ? [] : job.scopes)
        db.exec('COMMIT')
      } finally {
        if (db.isTransaction) db.exec('ROLLBACK')
        db.close()
      }
      return {
        value: job.password === undefined ? Buffer.from(json) : await lockArchive(json, job.password),
      }
    } catch (err) {
      return {
        error:
          err instanceof ArchiveError
            ? err.message
            : job.op === 'encode'
              ? '无法导出备份。'
              : job.op === 'commit'
                ? '恢复失败，请检查本地数据目录的剩余空间。'
                : invalid,
      }
    }
  }
}

function startWorker() {
  const worker =
    typeof __dirname === 'string'
      ? new Worker(join(__dirname, 'archive-worker.cjs'))
      : new Worker(resolve('src/main/archive-worker.ts'), { execArgv: [] })
  // A staged worker may exit between preview and confirmation. Handle an idle
  // failure here, and let the next request report the invalidated preview.
  worker.on('error', () => {})
  return worker
}
function work<T extends WorkerResult>(worker: Worker, job: ArchiveJob): Promise<T> {
  return new Promise((resolve, reject) => {
    function clear() {
      worker.off('error', failed)
      worker.off('exit', failed)
      worker.off('message', done)
    }
    function failed() {
      clear()
      reject(new ArchiveError('备份处理线程异常，请重新选择文件。'))
    }
    function done(result: { error: string } | { value: T }) {
      clear()
      if ('error' in result) reject(new ArchiveError(result.error))
      else resolve(result.value)
    }
    if (worker.threadId === -1) return failed()
    worker.once('error', failed)
    worker.once('exit', failed)
    worker.once('message', done)
    // Keep ciphertext in the parent on wrong-password retry.
    worker.postMessage(
      job,
      job.op === 'decode' && job.password === undefined ? [job.bytes.buffer as ArrayBuffer] : [],
    )
  })
}
type Remote = Decoded & { worker: Worker }
type Staged = Backup | Buffer | Remote
const active = new WeakSet<Store>()
const previewLifetime = 300_000
const pending = new WeakMap<
  Store,
  { person: string; token: string; data: Staged; timer: NodeJS.Timeout; expires: number }
>()
function forget(s: Store, keepWorker = false) {
  const item = pending.get(s)
  if (!item) return
  clearTimeout(item.timer)
  if (!keepWorker && 'worker' in item.data) void item.data.worker.terminate()
  pending.delete(s)
}
function currentPreview(s: Store) {
  const item = pending.get(s)
  // A sleeping desktop can resume before the queued timer callback runs.
  if (item && Date.now() >= item.expires) {
    forget(s)
    return
  }
  return item
}
function stage(s: Store, person: string, data: Staged): ArchivePreview {
  forget(s)
  const token = uuid()
  const timer = setTimeout(() => forget(s), previewLifetime)
  timer.unref()
  pending.set(s, { person, token, data, timer, expires: Date.now() + previewLifetime })
  if (Buffer.isBuffer(data)) return { locked: true, token }
  return { token, ...('worker' in data ? structuredClone(data.summary) : summary(data)) }
}

const large = 2 * MiB
async function decode(
  s: Store,
  bytes: Buffer,
  native: ImageAPI,
  verify: () => void,
  password?: string,
): Promise<Backup | Remote> {
  if (bytes.length < large || !s.db.location()) {
    const data = validateBackup(
      password === undefined ? readJSON(bytes) : await decrypt(bytes, password),
      password !== undefined,
      native,
    )
    verify()
    return data
  }
  const worker = startWorker()
  try {
    const info = await work<Decoded>(worker, { op: 'decode', bytes, password })
    verify()
    for (const slot of ['avatar', 'background'] as const) {
      const key = `${slot}Url` as const
      const img = info.appearance[key]
      if (img)
        info.appearance[key] = photoURL(
          Buffer.from(img.slice(img.indexOf(',') + 1), 'base64'),
          slot,
          native,
        )
    }
    worker.unref()
    return { ...info, worker }
  } catch (err) {
    void worker.terminate()
    throw err
  }
}

async function exportBytes(engine: Engine, password?: string, scopes?: PhraseScope[]) {
  const s = engine.store
  const db = s.db.location()
  const size = s.db.prepare('SELECT page_count*page_size n FROM pragma_page_count,pragma_page_size').get()
  if (!db || Number(size?.n) < large) {
    const json = encode(s.db, s.profile, password === undefined ? [] : scopes)
    return password === undefined ? json : await lockArchive(json, password)
  }
  const snapshot = engine.state()
  ensure(!snapshot.lines.some((l) => l.status === 'stream'), '回复正在生成，请等结束或停止后再备份。')
  const worker = startWorker()
  writing.set(s, snapshot)
  try {
    return await work<Uint8Array>(worker, {
      op: 'encode',
      db,
      profile: { person: s.profile.person, room: s.profile.room },
      password,
      scopes,
    })
  } finally {
    writing.delete(s)
    void worker.terminate()
  }
}

async function restore(engine: Engine, data: Backup | Remote) {
  const s = engine.store
  if (!('worker' in data)) {
    s.transaction(() => {
      Object.assign(s.profile, insertRole(s.db, data))
    })
    return
  }
  data.worker.ref()
  try {
    writing.set(s, engine.state())
    const db = s.db.location()
    ensure(db)
    const result = await work<WorkerSelection>(data.worker, {
      op: 'commit',
      db,
      appearance: data.appearance,
    })
    // Worker commits only an independent role. Select it only after a complete commit.
    s.transaction(() => {
      Object.assign(s.profile, result)
    })
  } finally {
    writing.delete(s)
    void data.worker.terminate()
  }
}

type LocalAPI = {
  nativeImage: ImageAPI
  dialog: {
    showOpenDialog(
      win: BrowserWindow,
      options: Electron.OpenDialogOptions,
    ): Promise<{ canceled: boolean; filePaths: string[] }>
    showSaveDialog(
      win: BrowserWindow,
      options: Electron.SaveDialogOptions,
    ): Promise<{ canceled: boolean; filePath: string }>
  }
}

export async function handleArchive(
  win: BrowserWindow,
  engine: Engine,
  c: ArchiveCommand,
  runtime?: LocalAPI,
): Promise<Result> {
  const s = engine.store
  const person = c.person
  function current() {
    ensure(person === s.profile.person, '角色已切换，请重新操作。')
  }
  let acquired = false
  try {
    current()
    // One expensive operation per store. Cancellation invalidates either type of staged token.
    if (c.action !== 'cancel') {
      ensure(!active.has(s), '正在处理另一项备份操作，请稍后再试。')
      active.add(s)
      acquired = true
    }
    if (
      c.action === 'restore' ||
      c.action === 'cancel' ||
      c.action === 'unlock' ||
      c.action === 'mergePhrases'
    ) {
      const selected = currentPreview(s)
      ensure(
        selected && selected.token === c.token && selected.person === person,
        '预览已失效，请重新选择备份。',
      )
      if (c.action === 'unlock') {
        ensure(Buffer.isBuffer(selected.data))
        ensure(validArchivePassword(c.password), '密码不正确或备份已损坏。')
        const { nativeImage } = runtime ?? (await import('electron'))
        const data = await decode(
          s,
          selected.data,
          nativeImage,
          () => {
            current()
            ensure(currentPreview(s) === selected, '预览已失效，请重新选择备份。')
          },
          c.password,
        )
        return { state: engine.state(), archivePreview: stage(s, person, data) }
      }
      forget(s, c.action === 'restore')
      if (c.action === 'cancel') return { state: engine.state() }
      ensure(!Buffer.isBuffer(selected.data))
      if (c.action === 'mergePhrases') {
        const items = 'worker' in selected.data ? selected.data.summary.phrases : selected.data.phrases
        const count = mergePhrases(s.db, person, items, c.indices)
        return { state: engine.state(), message: '已导入 ' + count + ' 条常用语。' }
      }
      engine.stop()
      await restore(engine, selected.data)
      return { state: engine.state(), message: '已恢复为独立角色，当前使用本地模拟。' }
    }
    if (c.action === 'photo' || c.action === 'reset') {
      ensure(c.slot === 'avatar' || c.slot === 'background')
      let value: string | undefined
      if (c.action === 'photo') {
        const { dialog, nativeImage } = runtime ?? (await import('electron'))
        const choice = await dialog.showOpenDialog(win, {
          title: c.slot === 'avatar' ? '选择本地头像' : '选择本地背景',
          properties: ['openFile'],
          filters: [{ name: 'PNG 或 JPEG 图片', extensions: ['png', 'jpg', 'jpeg'] }],
        })
        if (choice.canceled) return { state: engine.state() }
        const path = choice.filePaths[0]
        ensure(
          path && isAbsolute(path) && /\.(?:png|jpe?g)$/i.test(path) && (await lstat(path)).isFile(),
          badImage,
        )
        value = photoURL(await readBounded(path, maxPhoto, new ArchiveError(badImage)), c.slot, nativeImage)
      }
      current()
      setAppearance(s.db, person, { ...readAppearance(s, person), [c.slot + 'Url']: value })
      return { state: engine.state(), message: value ? '已更新本地图片。' : '已恢复默认外观。' }
    }
    const { dialog, nativeImage } = runtime ?? (await import('electron'))
    const plainFilter = { name: '明文私人备份', extensions: ['json'] }
    const encryptedFilter = { name: '加密私人备份', extensions: ['su7'] }
    if (c.action === 'backup' || c.action === 'protect') {
      const encrypted = c.action === 'protect'
      if (encrypted) ensure(validArchivePassword(c.password), '请填写至少 12 个字符的备份密码。')
      const requested = encrypted && c.scopes !== undefined ? c.scopes : []
      ensure(Array.isArray(requested) && requested.length <= 2, '请选择有效的常用语用途。')
      const scopes = [...new Set(requested)]
      ensure(
        scopes.length === requested.length && scopes.every((s) => s === 'chat' || s === 'reply'),
        '请选择有效的常用语用途。',
      )
      const suffix = encrypted ? '.su7' : '.json'
      const choice = await dialog.showSaveDialog(win, {
        title: encrypted ? '导出加密备份' : '导出私人备份',
        buttonLabel: encrypted ? '保存加密备份' : '保存明文备份',
        defaultPath: 'Huiyu-private-' + new Date().toISOString().replace(/[:.]/g, '-') + suffix,
        filters: [encrypted ? encryptedFilter : plainFilter],
      })
      if (choice.canceled) return { state: engine.state() }
      ensure(
        choice.filePath && isAbsolute(choice.filePath) && choice.filePath.toLowerCase().endsWith(suffix),
        '请选择 ' + suffix + ' 文件。',
      )
      current()
      const output = await exportBytes(engine, encrypted ? c.password : undefined, scopes)
      current()
      await saveAtomic(choice.filePath, output)
      return {
        state: engine.state(),
        message: encrypted ? '已导出加密备份，请妥善保管密码。' : '已导出私人备份，请妥善保管。',
      }
    }
    ensure(c.action === 'preview')
    forget(s)
    const choice = await dialog.showOpenDialog(win, {
      title: '选择私人备份',
      properties: ['openFile'],
      filters: [{ name: '洄语私人备份', extensions: ['su7', 'json'] }],
    })
    if (choice.canceled) return { state: engine.state() }
    const path = choice.filePaths[0]
    ensure(path && isAbsolute(path) && /\.(?:json|su7)$/i.test(path) && (await lstat(path)).isFile())
    const encrypted = /\.su7$/i.test(path)
    const bytes = await readBounded(
      path,
      encrypted ? maxLocked : maxBackup,
      new ArchiveError('请选择不超过 64 MB 的备份文件。'),
    )
    current()
    if (encrypted) {
      ensure(isLocked(bytes), '加密备份格式无效或版本不受支持。')
      return { state: engine.state(), archivePreview: stage(s, person, bytes) }
    }
    const data = await decode(s, bytes, nativeImage, current)
    return { state: engine.state(), archivePreview: stage(s, person, data) }
  } catch (err) {
    const fallback =
      c.action === 'backup' || c.action === 'protect'
        ? '备份失败，请检查所选位置是否可写。'
        : c.action === 'photo'
          ? badImage
          : c.action === 'mergePhrases'
            ? '常用语未导入，请重新预览后再试。'
            : invalid
    return {
      state: archiveBusy(s) ?? engine.state(),
      error: err instanceof ArchiveError ? err.message : fallback,
    }
  } finally {
    if (acquired) active.delete(s)
  }
}

const writing = new WeakMap<Store, State>()
export function archiveBusy(s: Store) {
  return writing.get(s)
}

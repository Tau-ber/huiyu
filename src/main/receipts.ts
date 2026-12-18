import type { Store } from './store'
import { check } from './store'
import { linkLimit, type Topic, type UseDetail } from '../shared/follow'
import type { BondSettings } from '../shared/bond'
import { fixedReason } from '../shared/priority'
import type { Memory } from '../shared/api'

// Local references only. No duplicate memory text, prompt, content hash,
// key or endpoint. Backup and branch paths never copy these records.
export function initReceipts(s: Store) {
  s.db.exec(`
    CREATE TABLE IF NOT EXISTS turn_use(
      reply TEXT PRIMARY KEY REFERENCES lines(id) ON DELETE CASCADE,
      turns INTEGER NOT NULL, preferences INTEGER NOT NULL, amount INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS turn_fact(
      reply TEXT REFERENCES turn_use(reply) ON DELETE CASCADE,
      fact TEXT REFERENCES memories(id) ON DELETE CASCADE,
      kind TEXT NOT NULL, PRIMARY KEY(reply,fact)
    );
    CREATE INDEX IF NOT EXISTS turn_fact_id ON turn_fact(fact);
    CREATE TABLE IF NOT EXISTS retry_omission(
      reply TEXT PRIMARY KEY REFERENCES lines(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS retry_minimal(
      reply TEXT PRIMARY KEY REFERENCES retry_omission(reply) ON DELETE CASCADE
    );
    CREATE TRIGGER IF NOT EXISTS clear_omission AFTER UPDATE OF status ON lines
      WHEN NEW.status='done'
      BEGIN DELETE FROM retry_omission WHERE reply=NEW.id; END;
    CREATE TABLE IF NOT EXISTS room_follow(
      room TEXT PRIMARY KEY REFERENCES rooms(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS active_topic(
      room TEXT PRIMARY KEY REFERENCES room_follow(room) ON DELETE CASCADE,
      reply TEXT, fact TEXT, revision TEXT NOT NULL, depth INTEGER NOT NULL,
      FOREIGN KEY(reply,fact) REFERENCES turn_fact(reply,fact) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS topic_fact ON active_topic(reply,fact);
    CREATE TRIGGER IF NOT EXISTS detach_fact AFTER UPDATE OF text,enabled ON memories
      WHEN OLD.text IS NOT NEW.text OR NEW.enabled=0
      BEGIN DELETE FROM turn_fact WHERE fact=OLD.id; END;
    CREATE TRIGGER IF NOT EXISTS failed_turn AFTER UPDATE OF status ON lines
      WHEN NEW.status IN ('error','stopped')
      BEGIN DELETE FROM turn_use WHERE reply=NEW.id; END;
    CREATE TRIGGER IF NOT EXISTS clear_topic_on_pause AFTER UPDATE OF paused ON people
      WHEN NEW.paused=1
      BEGIN DELETE FROM active_topic WHERE room IN (SELECT id FROM rooms WHERE person=NEW.id); END;
    CREATE TRIGGER IF NOT EXISTS clear_topic_in_room AFTER UPDATE OF omitMemory ON rooms
      WHEN NEW.omitMemory=1
      BEGIN DELETE FROM active_topic WHERE room=NEW.id; END;
  `)
}

export function readTopic(s: Store, last: string | undefined, revision: string): Topic | undefined {
  if (!last || !s.profile.limit) return
  return s.all<Topic>(
    `SELECT t.reply,t.fact id,t.depth FROM active_topic t
    JOIN lines l ON t.reply=l.id AND l.room=t.room
    JOIN memories m ON m.id=t.fact
    JOIN rooms r ON r.id=t.room AND r.person=m.person
    WHERE t.room=? AND l.id=? AND t.revision=? AND r.person=? AND l.status='done' AND m.enabled=1`,
    s.profile.room,
    last,
    revision,
    s.profile.person,
  )[0]
}
export function readUse(s: Store, room: string, reply: string): UseDetail {
  check(s.profile.room === room)
  const [row] = s.all<{ turns: number; preferences: number; amount: number }>(
    `SELECT u.turns,u.preferences,u.amount
    FROM turn_use u JOIN lines l ON u.reply=l.id JOIN rooms r ON l.room=r.id
    WHERE u.reply=? AND r.id=? AND r.person=? AND l.status='done' AND l.role='assistant'`,
    reply,
    room,
    s.profile.person,
  )
  check(row, '找不到这一轮的记录。')
  const items = s.all<UseDetail['items'][number]>(
    `SELECT t.fact id,t.kind FROM turn_fact t JOIN memories m ON m.id=t.fact
    WHERE t.reply=? AND m.person=? AND m.enabled=1 ORDER BY t.rowid`,
    reply,
    s.profile.person,
  )
  return { reply, turns: row.turns, preferences: !!row.preferences, count: row.amount, items }
}
export function recordUse(
  s: Store,
  reply: string,
  data: {
    turns: number
    preferences: boolean
    memories: Memory[]
    selected: boolean
    settings: BondSettings
    carry?: string
    depth: number
    allowNext: boolean
    revision: string
  },
) {
  const room = s.profile.room
  s.run('DELETE FROM active_topic WHERE room=?', room)
  s.run(
    'INSERT OR REPLACE INTO turn_use VALUES(?,?,?,?)',
    reply,
    data.turns,
    +data.preferences,
    data.memories.length,
  )
  const save = s.db.prepare('INSERT INTO turn_fact VALUES(?,?,?)')
  const possible: string[] = []
  for (const m of data.memories.slice(0, linkLimit)) {
    const kind = data.selected
      ? 'selected'
      : m.id === data.carry
        ? 'carried'
        : fixedReason(m, data.settings)
          ? 'fixed'
          : data.settings.selective
            ? 'matching'
            : 'all'
    save.run(reply, m.id, kind)
    if ((kind === 'matching' || kind === 'carried') && !m.pinned && m.category !== '称呼')
      possible.push(m.id)
  }
  if (data.allowNext && data.memories.length <= linkLimit && possible.length === 1 && data.depth < 2) {
    s.run(
      `INSERT INTO active_topic SELECT room,?,?,?,? FROM room_follow WHERE room=?`,
      reply,
      possible[0],
      data.revision,
      data.depth,
      room,
    )
  }
}

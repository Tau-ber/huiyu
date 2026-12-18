import type { Store } from './store'
import { check, required } from './store'
import type { Hit, Line, Mode, Page } from '../shared/api'

const columns = 'id,role,content,status,error,model,time'
const size = 80

export function initTimeline(s: Store) {
  // No prompts, excerpts, or duplicate full-text index in the schema.
  s.db.exec(`
    CREATE INDEX IF NOT EXISTS history_recent ON lines(time DESC, room);
    CREATE INDEX IF NOT EXISTS history_done ON lines(room,time,id)
      WHERE role='assistant' AND status='done';
  `)
}

// One page stays mounted. All boundaries and offsets are measured in user/assistant pairs.
export function page(s: Store, offset = 0): Page {
  const room = s.profile.room
  const [{ count }] = s.all<{ count: number }>('SELECT count(*) count FROM lines WHERE room=?', room)
  check(Number.isSafeInteger(offset) && offset >= 0 && offset % 2 === 0 && offset <= count)
  const rows = s.all<Line>(
    'SELECT ' +
      columns +
      ', EXISTS(SELECT 1 FROM turn_use u WHERE u.reply=lines.id) recorded FROM lines WHERE room=? ORDER BY rowid DESC LIMIT ? OFFSET ?',
    room,
    size,
    offset,
  )
  return { room, lines: rows.reverse(), offset, earlier: count - offset - rows.length }
}

// Failed and stopped responses don't consume the context budget, even across page boundaries.
export function previous(s: Store, before?: number) {
  const room = s.profile.room
  if (!s.profile.limit) return []
  return s.all<Line>(
    `WITH replies AS (
      SELECT rowid AS pos FROM lines INDEXED BY line_room WHERE room=? AND role='assistant' AND status='done'
        AND rowid<? ORDER BY rowid DESC LIMIT ?
    ), picks AS (
      SELECT pos FROM replies UNION ALL SELECT (SELECT max(rowid) FROM lines WHERE room=? AND rowid<replies.pos) FROM replies
    )
    SELECT ${columns} FROM lines WHERE rowid IN (SELECT pos FROM picks) AND room=? ORDER BY rowid`,
    room,
    before ?? Number.MAX_SAFE_INTEGER,
    s.profile.limit,
    room,
    room,
  )
}

export function branchPosition(s: Store, userId: string) {
  const [q] = s.all<{ pos: number }>(
    "SELECT rowid pos FROM lines WHERE id=? AND room=? AND role='user'",
    userId,
    s.profile.room,
  )
  check(q, '原消息已变化，请重新选择。')
  return q.pos
}
export function branch(s: Store, pos: number, text: string) {
  const parent = s.profile.room
  const [current] = s.all<{ omitMemory: number }>(
    `SELECT r.omitMemory FROM rooms r JOIN lines l ON l.room=r.id
       WHERE r.id=? AND r.person=? AND l.rowid=? AND l.role='user'`,
    parent,
    s.profile.person,
    pos,
  )
  check(current, '原消息已变化，请重新选择。')
  s.newRoom(!!current.omitMemory)
  const room = s.profile.room
  s.run(
    'UPDATE rooms SET title=? WHERE id=?',
    '分支 · ' + Array.from(text.replace(/\s+/g, ' ')).slice(0, 36).join(''),
    room,
  )
  s.run(
    `INSERT INTO lines(id,room,role,content,model,status,error,time)
    SELECT lower(hex(randomblob(16))),?,role,content,model,status,error,time FROM lines
    WHERE room=? AND rowid<? ORDER BY rowid`,
    room,
    parent,
    pos,
  )
  s.run('INSERT INTO copied(line) SELECT id FROM lines WHERE room=?', room)
}
export function search(
  s: Store,
  query: string,
  mode?: Mode,
  scope?: 'title' | 'user' | 'assistant',
): Hit[] {
  check(mode === undefined || mode === '陪伴' || mode === '编程', '搜索模式无效。')
  check(
    scope === undefined || scope === 'title' || scope === 'user' || scope === 'assistant',
    '搜索范围无效。',
  )
  const term = required(query, 100)
  const params: Record<string, string> = { $person: s.profile.person, $term: term }
  const filter = mode ? 'AND mode=$mode' : ''
  if (mode) params.$mode = mode
  const titles =
    scope && scope !== 'title'
      ? []
      : (s.db
          .prepare(
            `
    SELECT id room, mode, title, NULL line, 'title' role, '' excerpt, touched time
    FROM rooms WHERE person=$person ${filter} AND instr(lower(title),lower($term))
    ORDER BY touched DESC LIMIT 60`,
          )
          .all(params) as Hit[])
  if (scope === 'title') return titles

  // SQLite lower() folds ASCII only. Do not allocate lowercase copies of large
  // messages for entirely non-Latin queries. Calculate character offsets only
  // for the final result set, after the literal byte-substring match.
  const content = /[a-z]/i.test(term) ? 'lower(l.content)' : 'l.content'
  if (scope) params.$role = scope
  const messages = s.db
    .prepare(
      `
    WITH eligible AS MATERIALIZED (
      SELECT id,mode FROM rooms WHERE person=$person ${filter}
    ), hits AS MATERIALIZED (
      SELECT l.rowid pos FROM lines l INDEXED BY history_recent
      WHERE l.room IN (SELECT id FROM eligible) ${scope ? 'AND l.role=$role' : ''}
      AND instr(CAST(${content} AS BLOB), CAST(lower($term) AS BLOB))
      AND (NOT EXISTS (SELECT 1 FROM copied c WHERE c.line=l.id)
        OR NOT EXISTS (
          SELECT 1 FROM lines o INDEXED BY history_recent
          WHERE o.time=l.time AND o.room<>l.room AND o.role=l.role AND o.status=l.status
            AND o.model IS l.model AND o.content=l.content
            AND (SELECT mode FROM eligible WHERE id=o.room)=(SELECT mode FROM eligible WHERE id=l.room)
            AND NOT EXISTS (SELECT 1 FROM copied c WHERE c.line=o.id)
        ))
      ORDER BY l.time DESC LIMIT 60
    )
    SELECT r.id room, r.mode, r.title, l.id line, l.role,
      substr(l.content,max(instr(${content},lower($term))-26,1),120) excerpt,l.time
      FROM hits h JOIN lines l ON l.rowid=h.pos JOIN rooms r ON r.id=l.room`,
    )
    .all(params) as Hit[]
  return titles
    .concat(messages)
    .sort((a, b) => b.time - a.time)
    .slice(0, 60)
}
export function jump(s: Store, room: string, line?: string): Page {
  const [r] = s.all<{ mode: Mode }>(
    'SELECT mode FROM rooms WHERE id=? AND person=?',
    room,
    s.profile.person,
  )
  check(r, '找不到会话。')
  let offset = 0
  if (line) {
    const [found] = s.all<{ pos: number }>('SELECT rowid pos FROM lines WHERE room=? AND id=?', room, line)
    check(found, '找不到消息。')
    const [after] = s.all<{ count: number }>(
      'SELECT count(*) count FROM lines WHERE room=? AND rowid>?',
      room,
      found.pos,
    )
    offset = Math.floor(after.count / size) * size
  }
  s.select(s.profile.person, r.mode, room)
  return page(s, offset)
}

// Date means the local calendar day of the question. A retry may have moved
// the reply to another day, and a historical copy can predate its room.
export function seek(s: Store, target: { round: number } | { date: string }) {
  check(
    target &&
      typeof target === 'object' &&
      Object.hasOwn(target, 'round') !== Object.hasOwn(target, 'date'),
    '请选择日期或轮次。',
  )
  const room = s.profile.room
  let found: { id: string; pos: number } | undefined
  if ('round' in target) {
    check(
      Number.isSafeInteger(target.round) &&
        target.round >= 1 &&
        Number.isSafeInteger((target.round - 1) * 2),
      '请填写有效轮次。',
    )
    ;[found] = s.all<{ id: string; pos: number }>(
      'SELECT id,rowid pos FROM lines WHERE room=? ORDER BY rowid LIMIT 1 OFFSET ?',
      room,
      (target.round - 1) * 2,
    )
    check(found, '没有这一轮对话。')
  } else {
    check(typeof target.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(target.date), '请填写有效日期。')
    const day = new Date(target.date + 'T00:00:00')
    const [y, m, d] = target.date.split('-').map(Number)
    check(day.getFullYear() === y && day.getMonth() + 1 === m && day.getDate() === d, '请填写有效日期。')
    const start = day.getTime()
    const end = day.setHours(24, 0, 0, 0)
    ;[found] = s.all<{ id: string; pos: number }>(
      "SELECT id,rowid pos FROM lines WHERE room=? AND role='user' AND time>=? AND time<? ORDER BY rowid LIMIT 1",
      room,
      start,
      end,
    )
    check(found, '当天没有提问，请换个日期。')
  }
  const [{ count }] = s.all<{ count: number }>(
    'SELECT count(*) count FROM lines WHERE room=? AND rowid>?',
    room,
    found.pos,
  )
  return { page: page(s, Math.floor(count / size) * size), focus: found.id }
}

// Run with tsx. All data are generated here. No user profile or keys are needed.
import { performance } from 'node:perf_hooks'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir, cpus } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { Store } from '../src/main/store'
import { initTimeline, page, previous, search, branch } from '../src/main/timeline'
import { readBond } from '../src/main/bond'
import { type Hit } from '../src/shared/api'
import assert from 'node:assert/strict'

const turns = Number(process.argv[2] ?? 12000)
if (!Number.isInteger(turns) || turns < 10000 || turns > 100000) throw Error('轮次参数限 10000 至 100000。')
const temporary = mkdtempSync(join(tmpdir(), 'su7-history-bench-'))
const file = join(temporary, 'history.sqlite')
const s = new Store(file)
const { person, room } = s.profile
const other = s.people()[1].id
function seed() {
  const add = s.db.prepare("INSERT INTO lines VALUES(?,?,?,?,?,?, '',?)")
  const addRoom = s.db.prepare("INSERT INTO rooms VALUES(?,?,?,?,?,'',0)")
  let current = room
  const timestamp = Date.UTC(2026, 0, 1)
  const stride = Math.floor(turns / 100)
  const last = Math.ceil(turns / 4)
  const extra = turns + Math.ceil(turns / 6)
  let pivot = 0
  for (let i = 0; i < extra; i++) {
    const time = timestamp + i * 900_000
    if (i === turns || (i && i < turns && i % stride === 0 && i <= turns * 0.4)) {
      current = randomUUID()
      addRoom.run(
        current,
        i === turns ? other : person,
        i % (stride * 2) ? '陪伴' : '编程',
        '讨论 ' + i,
        time,
      )
    }
    const suffix = i === 3 ? '独有标记' : i === turns ? '别人的话题' : ''
    const text = '检查状态切换与断线重试，修复示例 [' + i + '] ' + suffix
    const reply =
      '**复现与排查**\n\n' +
      '建议先检查缓存键与类型是否一致，然后复现断线重试。\n'.repeat(3 + (i % 12)) +
      '\n\n    const value = rows.at(' +
      i +
      ')?.id\n'
    const question = add.run(randomUUID(), current, 'user', text, 'mock', 'done', time)
    if (i === turns - last) pivot = Number(question.lastInsertRowid)
    add.run(randomUUID(), current, 'assistant', reply, 'mock', i % 23 === 0 ? 'stopped' : 'done', time + 3000)
  }
  const [p] = s.all<{ room: string }>('SELECT room FROM lines WHERE rowid=?', pivot)
  const [{ mode }] = s.all<{ mode: '陪伴' | '编程' }>('SELECT mode FROM rooms WHERE id=?', p.room)
  s.select(person, mode, p.room)
  branch(s, pivot, '重新推演')
  s.select(person, mode, p.room)
}
function benchmark(fn: () => unknown) {
  for (let i = 0; i < 3; i++) fn()
  const samples = Array.from({ length: 21 }, () => {
    const before = performance.now()
    fn()
    return performance.now() - before
  }).sort((a, b) => a - b)
  return { p50: +samples[10].toFixed(3), p95: +samples[19].toFixed(3) }
}
const queries = ['断线', 'VALUE', '独有标记', '未出现的关键词']
function baselineStats() {
  return s.all<{ conversations: number; days: number; firstAt: number }>(
    `
    SELECT count(*) AS conversations, count(DISTINCT date(lines.time/1000,'unixepoch','localtime')) AS days,
           coalesce(min(lines.time),0) AS firstAt
    FROM lines JOIN rooms ON lines.room=rooms.id
    WHERE rooms.person=? AND lines.role='assistant' AND lines.status='done'
      AND NOT EXISTS (SELECT 1 FROM copied WHERE copied.line=lines.id)`,
    person,
  )[0]
}
function baselineSearch(query: string) {
  return s.db
    .prepare(
      `
    SELECT * FROM (
      SELECT id room, mode, title, NULL line, 'title' role, '' excerpt, touched time
      FROM rooms WHERE person=$person AND instr(lower(title),lower($term))
      UNION ALL
      SELECT r.id, r.mode, r.title, l.id, l.role,
        substr(l.content,max(instr(lower(l.content),lower($term))-26,1),120), l.time
      FROM rooms r JOIN lines l ON l.room=r.id
      WHERE r.person=$person AND instr(lower(l.content),lower($term))
    ) ORDER BY time DESC LIMIT 60`,
    )
    .all({ $person: person, $term: query }) as Hit[]
}
try {
  // Remove only new indexes in this disposable fixture, then measure v0.2
  // SQL on the original schema before applying the upgrade in place.
  s.db.exec('DROP INDEX IF EXISTS history_recent; DROP INDEX IF EXISTS history_done')
  s.transaction(seed)
  const [{ n }] = s.all<{ n: number }>('SELECT count(*) n FROM lines')
  const [{ copies }] = s.all<{ copies: number }>('SELECT count(*) copies FROM copied')
  const baseline = {
    stats: benchmark(baselineStats),
    ...Object.fromEntries(queries.map((q) => [q, benchmark(() => baselineSearch(q))])),
  }
  const expected = baselineStats()
  const oldBytes = statSync(file).size
  const start = performance.now()
  initTimeline(s)
  const upgradeMs = +(performance.now() - start).toFixed(3)
  const got = readBond(s)
  for (const key of ['conversations', 'days', 'firstAt'] as const) assert.equal(got[key], expected[key])
  assert.equal(search(s, '独有标记').length, 1)
  assert.equal(search(s, '别人的话题').length, 0)
  const current = {
    uncachedStats: benchmark(() => {
      s.db.exec('BEGIN')
      try {
        return readBond(s)
      } finally {
        s.db.exec('ROLLBACK')
      }
    }),
    stats: benchmark(() => readBond(s)),
    state: benchmark(() => s.read({ status: () => 'none' }, 1)),
    page: benchmark(() => page(s, 8000)),
    context: benchmark(() => previous(s)),
    ...Object.fromEntries(queries.map((q) => [q, benchmark(() => search(s, q))])),
  }
  console.log(
    JSON.stringify(
      {
        node: process.version,
        sqlite: process.versions.sqlite,
        platform: process.platform,
        cpu: cpus()[0]?.model,
        turns,
        lines: n,
        copies,
        oldBytes,
        bytes: statSync(file).size,
        upgradeMs,
        baseline,
        current,
      },
      null,
      2,
    ),
  )
} finally {
  s.db.close()
  rmSync(temporary, { recursive: true, force: true })
}

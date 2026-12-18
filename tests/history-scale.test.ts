import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, rmSync } from 'node:fs'
import { Store } from '../src/main/store'
import { readBond } from '../src/main/bond'
import { branch, branchPosition, initTimeline, jump, page, previous, search } from '../src/main/timeline'
import { context } from '../src/shared/api'

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'su7-timeline-'))
  const path = join(dir, 'isolated.sqlite')
  const s = new Store(path)
  t.after(() => {
    s.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const state = () => s.read({ status: () => 'none' }, 1)
  function pair(q: string, a: string, time: number) {
    const id = s.begin(q)
    s.run(
      'UPDATE lines SET time=? WHERE room=? AND rowid IN (SELECT rowid FROM lines WHERE room=? ORDER BY rowid DESC LIMIT 2)',
      time,
      s.profile.room,
      s.profile.room,
    )
    s.run("UPDATE lines SET status='done',content=? WHERE id=?", a, id)
    return id
  }
  return { s, path, state, pair }
}

test('跨 1 万轮，分页完整，跳转到页首尾，连续失败后保留完整上下文，升级索引不改变旧消息', (t) => {
  const { s, state } = setup(t)
  const { room, person } = s.profile
  s.db.exec('DROP INDEX history_recent; DROP INDEX history_done')
  s.run(
    `WITH RECURSIVE seq(n) AS (SELECT 0 UNION ALL SELECT n+1 FROM seq WHERE n<20001)
    INSERT INTO lines SELECT 'message-'||n,?, CASE n%2 WHEN 0 THEN 'user' ELSE 'assistant' END,
    CASE n WHEN 0 THEN '最初提问' WHEN 13577 THEN '罕见标记' ELSE '文本 '||n END,
    'mock', CASE WHEN n>19901 AND n%2=1 THEN 'stopped' ELSE 'done' END,'',n*1000 FROM seq`,
    room,
  )
  initTimeline(s)
  initTimeline(s)
  assert.equal(page(s).lines.length, 80)
  assert.equal(page(s, 20_000).lines.length, 2)
  assert.equal(page(s, 20_000).lines[0].content, '最初提问')
  assert.throws(() => page(s, 91))
  assert.throws(() => page(s, -80))
  assert.throws(() => page(s, 20_004))
  for (const n of [0, 1, 2, 81, 82, 13577, 20_001]) {
    const id = 'message-' + n
    const p = jump(s, room, id)
    assert.equal(p.offset, Math.floor((20_001 - n) / 80) * 80)
    assert.ok(p.lines.some((l) => l.id === id))
  }
  assert.equal(search(s, '罕见标记')[0].line, 'message-13577')
  const batch = context(state()).history
  assert.equal(batch.length, 16)
  assert.deepEqual(
    batch.map((l) => l.content),
    Array.from({ length: 16 }, (_, i) => '文本 ' + (19886 + i)),
  )
  const pivot = branchPosition(s, 'message-10000')
  assert.equal(previous(s, pivot).at(-1)?.id, 'message-9999')
  assert.equal(state().bond.conversations, 9951)
  s.select(s.people()[1].id)
  assert.deepEqual(search(s, '罕见标记'), [])
  assert.throws(() => jump(s, room, 'message-13577'))
  assert.throws(() => branch(s, pivot, '越界'))
  s.select(person, '陪伴', room)
  assert.throws(() => branch(s, pivot + 1, '回答不能成为分支点'))
  assert.equal(s.profile.room, room)
})

test('原件与复制件按人、模式、角色、时间、内容、状态和模型区分；保留真实重复，原会话删除后可定位副本', (t) => {
  const { s, state, pair } = setup(t)
  const { room, person } = s.profile
  pair('首条', '相同回答', 1000)
  pair('第二条', '相同回答', 1000)
  pair('第三条', '可变化回答', 2000)
  pair('截断点', '后续', 3000)
  const pivot = branchPosition(s, state().lines.at(-2)!.id)
  branch(s, pivot, '新会话')
  const child = s.profile.room
  const cloned = state().lines
  assert.equal(cloned.length, 6)
  assert.deepEqual(
    search(s, '相同回答').map((h) => h.room),
    [room, room],
  )
  assert.equal(readBond(s).conversations, 4)
  // Backup import remaps all model names identically.
  s.run("UPDATE lines SET model='备份记录'")
  assert.deepEqual(
    search(s, '相同回答').map((h) => h.room),
    [room, room],
  )
  const id = cloned.at(-1)!.id
  for (const [key, value] of [
    ['model', '不同模型'],
    ['status', 'error'],
    ['time', 2500],
    ['content', '可变化回答的副本'],
  ] as const) {
    s.db.exec('SAVEPOINT copy_test')
    s.run('UPDATE lines SET ' + key + '=? WHERE id=?', value, id)
    assert.equal(search(s, '可变化回答').length, 2)
    s.db.exec('ROLLBACK TO copy_test; RELEASE copy_test')
  }
  // The same line from another role cannot qualify as this branch's source.
  s.select(s.people()[1].id)
  pair('无关', '相同回答', 1000)
  s.select(person, '陪伴', child)
  s.run('DELETE FROM rooms WHERE id=?', room)
  const remaining = search(s, '相同回答')
  assert.equal(remaining.length, 2)
  assert.ok(remaining.every((h) => h.room === child))
  const target = remaining[0].line!
  assert.ok(jump(s, child, target).lines.some((l) => l.id === target))
  assert.equal(readBond(s).conversations, 0)
  assert.deepEqual(s.all('PRAGMA foreign_key_check'), [])
})

test('按模式与来源先过滤再限 60 条，标题、中文、英文、符号与含表情的摘录可准确匹配', (t) => {
  const { s, pair } = setup(t)
  const { person, room } = s.profile
  const text = '🐟'.repeat(70) + 'Test_% [literal] 你好' + '🌊'.repeat(140)
  pair('老查询', '老查询 ' + text, 1000)
  s.run("UPDATE rooms SET title='老查询 标题',touched=1 WHERE id=?", room)
  s.select(person, '编程')
  s.transaction(() => {
    for (let i = 1; i <= 75; i++) pair('老查询 问 ' + i, '老查询 答 ' + i, 2000 + i)
  })
  const recent = search(s, '老查询')
  assert.equal(recent.length, 60)
  assert.ok(recent.every((h) => h.mode === '编程'))
  assert.equal(search(s, '老查询', '陪伴').length, 3)
  assert.equal(search(s, '老查询', '陪伴', 'title')[0].room, room)
  const hits = search(s, '老查询', '编程', 'assistant')
  assert.equal(hits.length, 60)
  assert.ok(hits.every((h) => h.mode === '编程' && h.role === 'assistant'))
  assert.equal(hits.at(-1)?.excerpt, '老查询 答 16')
  assert.equal(search(s, '老查询', undefined, 'user').length, 60)
  const [hit] = search(s, 'TEST_% [literal] 你好', '陪伴', 'assistant')
  assert.ok(hit.excerpt.includes('Test_% [literal] 你好'))
  assert.equal(Array.from(hit.excerpt).length, 120)
  assert.ok(hit.excerpt.startsWith('🐟'.repeat(26) + 'Test'))
  assert.deepEqual(search(s, 'Test_AA'), [])
  assert.throws(() => search(s, '测试', '错误' as never))
  assert.throws(() => search(s, '测试', undefined, '错误' as never))
  assert.throws(() => search(s, '  '))
})

test('连续写入、事务回滚、其他连接提交和角色变更后不会复用过时的相处统计', (t) => {
  const { s, pair, path } = setup(t)
  const { person, room } = s.profile
  const id = pair('测试', '用例', 1000)
  const count = () => readBond(s).conversations
  assert.equal(count(), 1)
  assert.equal(count(), 1)
  assert.throws(
    () =>
      s.transaction(() => {
        s.run('INSERT INTO copied VALUES(?)', id)
        assert.equal(count(), 0)
        throw Error('模拟回滚')
      }),
    /模拟回滚/,
  )
  assert.equal(count(), 1)
  const other = new DatabaseSync(path)
  try {
    other.prepare("UPDATE lines SET status='error' WHERE id=?").run(id)
    assert.equal(count(), 0)
    other.prepare("UPDATE lines SET status='done' WHERE id=?").run(id)
    assert.equal(count(), 1)
  } finally {
    other.close()
  }
  s.transaction(() => {
    pair('A', 'B', 100_000_000)
    assert.equal(count(), 2)
  })
  assert.equal(readBond(s).days, 2)
  s.select(s.people()[1].id)
  assert.equal(count(), 0)
  s.select(person, '陪伴', room)
  assert.equal(count(), 2)
})

test('大量分支的重复命中在截取前排除，保留更早的原始记录', (t) => {
  const { s, pair, state } = setup(t)
  const { person, room } = s.profile
  pair('较早的命中', '回答', 1000)
  pair('较新的命中', '回答', 2000)
  const sources = state().lines.slice(2)
  s.transaction(() => {
    for (let i = 0; i < 85; i++) {
      const dest = 'clone-' + i,
        line = 'selected-' + i
      s.run("INSERT INTO rooms VALUES(?,?,'陪伴','副本',2000,'',1)", dest, person)
      for (const source of sources) {
        const copied = line + '-' + source.role
        s.run(
          'INSERT INTO lines SELECT ?,?,role,content,model,status,error,time FROM lines WHERE id=?',
          copied,
          dest,
          source.id,
        )
        s.run('INSERT INTO copied VALUES(?)', copied)
      }
    }
  })
  const hits = search(s, '命中', undefined, 'user')
  assert.deepEqual(
    hits.map((h) => h.excerpt),
    ['较新的命中', '较早的命中'],
  )
  assert.ok(hits.every((h) => h.room === room))
})

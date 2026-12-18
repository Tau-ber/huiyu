import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Store } from '../src/main/store'
import { Engine } from '../src/main/engine'
import { Vault } from '../src/main/vault'
import { context, type Command } from '../src/shared/api'
import { conflicts, priorFact } from '../src/shared/changes'
import { seek } from '../src/main/timeline'

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'companion-journey-'))
  const start = () =>
    new Engine(
      new Store(join(dir, 'test.sqlite')),
      new Vault(dir, {
        isEncryptionAvailable: () => false,
        getSelectedStorageBackend: () => 'basic_text',
        encryptString: (): never => assert.fail(),
        decryptString: (): never => assert.fail(),
      }),
    )
  let engine = start()
  t.after(() => {
    engine.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const restart = () => {
    engine.close()
    engine = start()
  }
  const snapshot = () => engine.state()
  const pair = (q: string, answer = '收到', status = 'done') => {
    const s = engine.store
    const id = s.begin(q)
    s.run('UPDATE lines SET content=?,status=? WHERE id=?', answer, status, id)
    return id
  }
  const run = async (c: Command, rejected = false) => {
    const result = await engine.run(c)
    if (rejected) assert.ok(result.error)
    else assert.equal(result.error, undefined)
    return result
  }
  return {
    get s() {
      return engine.store
    },
    snapshot,
    pair,
    run,
    restart,
  }
}
test('确认候选和手动摘记的来源可跨模式与重启，编辑保留来源，删除原会话只移除链接', async (t) => {
  const h = setup(t)
  const { snapshot, pair, run } = h
  const { room, person } = snapshot()
  const a = pair('我们一起看过流星雨。', '记得带上相机。')
  const c = snapshot().bond.candidates[0]
  assert.equal(c.room, room)
  await run({ op: 'memory', text: '带相机', enabled: true, person, fromLine: a })
  await run({ op: 'mode', mode: '编程' })
  await run({
    op: 'bond',
    person,
    action: 'confirm',
    id: c.id,
    text: '一起看过流星雨',
    category: '共同经历',
    pinned: false,
  })
  const [note, confirmed] = snapshot().memories
  assert.equal(note.source?.role, 'assistant')
  assert.equal(confirmed.source?.role, 'user')
  assert.equal(confirmed.source?.line, c.line)
  await run({ op: 'memory', person, id: note.id, text: '准备好相机', enabled: true })
  h.restart()
  const after = snapshot().memories
  assert.deepEqual(after[0].source, note.source)
  assert.deepEqual(after[1].source, confirmed.source)
  const hit = await run({ op: 'jump', person, room, line: after[0].source!.line })
  assert.equal(hit.page?.lines[1].id, a)
  assert.equal(snapshot().mode, '陪伴')
  await run({ op: 'deleteRoom', id: room })
  assert.equal(snapshot().memories.length, 2)
  assert.ok(snapshot().memories.every((m) => !m.source))
  assert.deepEqual(h.s.all('PRAGMA foreign_key_check'), [])
})
test('阻止伪造来源、跨会话与跨角色绑定，重试不把原来的摘记指到新回答', async (t) => {
  const h = setup(t)
  const { snapshot, pair, run } = h
  const { person, room, people } = snapshot()
  const answer = pair('原问题', '中断的答复', 'stopped')
  const add = { op: 'memory' as const, text: '中断时的摘记', fromLine: answer, enabled: true }
  await run({ ...add, fromLine: 'absent' }, true)
  await run({ op: 'new' })
  await run(add, true)
  await run({ op: 'person', id: people[1].id })
  await run(add, true)
  assert.equal(snapshot().memories.length, 0)
  await run({ op: 'person', id: person })
  await run({ op: 'room', id: room })
  await run(add)
  assert.equal(snapshot().memories[0].source?.line, answer)
  await run({ op: 'send', text: '', retry: answer, room, service: 'demo' })
  assert.equal(snapshot().memories[0].source, undefined)
  await run({ ...add, text: '流式回复', fromLine: answer }, true)
  await run({ op: 'stop' })
  assert.equal(snapshot().memories.length, 1)
})
test('称呼更换显式停用旧项，过期与重复选择回滚，旧记忆可重新启用', async (t) => {
  const { snapshot, pair, run } = setup(t)
  const { person } = snapshot()
  await run({ op: 'memory', person, text: '叫我小鱼', enabled: true, pinned: true })
  pair('以后叫我阿桥吧。')
  const c = snapshot().bond.candidates[0]
  const old = snapshot().memories[0]
  const confirm = {
    op: 'bond',
    action: 'confirm',
    person,
    text: c.text,
    category: c.category,
    id: c.id,
    pinned: false,
  } as const
  await run({ ...confirm, retire: [{ ...priorFact(old), text: '过期' }] }, true)
  await run({ ...confirm, retire: [priorFact(old), priorFact(old)] }, true)
  assert.equal(snapshot().bond.candidates.length, 1)
  assert.equal(snapshot().memories.length, 1)
  assert.ok(snapshot().memories[0].enabled)
  await run({ ...confirm, retire: [priorFact(old)] })
  assert.equal(snapshot().bond.candidates.length, 0)
  assert.equal(snapshot().memories[0].enabled, false)
  assert.equal(snapshot().memories[0].pinned, true)
  assert.doesNotMatch(context(snapshot()).system, /小鱼/)
  assert.match(context(snapshot()).system, /阿桥/)
  await run({ op: 'memory', ...old, person, enabled: true })
  assert.equal(context(snapshot()).memories.length, 2)
})
test('只提示同一对象的相反喜好，新消息中的不再喜欢仍须确认', async (t) => {
  const { pair, run, snapshot } = setup(t)
  const { person } = snapshot()
  for (const text of ['我喜欢咖啡', '我偏爱咖啡豆', '我喜欢黑咖啡', '我喜欢咖啡，但是不喝冰的'])
    await run({ op: 'memory', person, text, enabled: true })
  pair('我不再喜欢咖啡了。')
  pair('我不再喜欢绿茶了吗？')
  pair('我不再喜欢红茶了，不用记住。')
  const { memories, bond } = snapshot()
  assert.equal(bond.candidates.length, 1)
  const c = bond.candidates[0]
  assert.deepEqual(conflicts(c, memories), [memories[0]])
  assert.equal(conflicts({ text: '我不喜欢咖啡', category: '其他' }, memories).length, 0)
  assert.equal(
    conflicts({ text: '我讨厌咖啡', category: '喜好' }, [{ ...memories[0], enabled: false }]).length,
    0,
  )
  const accept = {
    op: 'bond' as const,
    person,
    action: 'confirm' as const,
    id: c.id,
    text: c.text,
    category: c.category,
    pinned: false,
  }
  await run({ ...accept, retire: [priorFact(memories[2])] }, true)
  await run({ ...accept, retire: [priorFact(memories[0])] })
  assert.equal(snapshot().memories.filter((m) => m.enabled).length, 4)
  assert.ok(snapshot().memories.at(-1)?.source)
})
test('目标完成与保存共同经历原子提交，重复、越权、过期资料和强制写入失败均保留原目标', async (t) => {
  const h = setup(t)
  const { snapshot, run } = h
  const { person, people } = snapshot()
  await run({ op: 'memory', text: '我想学编程', category: '目标', enabled: true })
  const goal = snapshot().memories[0]
  const finish = {
    op: 'memory' as const,
    person,
    enabled: true,
    text: '我们一起跑通了第一个程序',
    category: '共同经历',
    retire: [priorFact(goal)],
  }
  await run({ ...finish, text: goal.text }, true)
  await run({ ...finish, category: '习惯' }, true)
  await run({ op: 'person', id: people[1].id })
  await run({ ...finish, person: people[1].id }, true)
  await run({ op: 'person', id: person })
  h.s.db.exec("CREATE TRIGGER fail BEFORE UPDATE ON memories BEGIN SELECT RAISE(ABORT,'test'); END")
  await run(finish, true)
  h.s.db.exec('DROP TRIGGER fail')
  assert.deepEqual(snapshot().memories, [goal])
  await run(finish)
  assert.deepEqual(
    snapshot().memories.map((m) => m.enabled),
    [false, true],
  )
  assert.equal(snapshot().bond.relationship, '渐渐熟悉')
  await run({ ...finish, text: '另外一件事' }, true)
  assert.equal(snapshot().memories.length, 2)
})
test('长会话定位覆盖日期边界、不连续的旧记录、首尾页和无效输入，不切换角色或更改发送上下文', async (t) => {
  const h = setup(t)
  const { s, run, snapshot } = h
  const { room } = s.profile
  const insert = s.db.prepare("INSERT INTO lines VALUES(?,?,?,?,?,'done','',?)")
  s.transaction(() => {
    for (let n = 1; n <= 10001; n++) {
      const day = n === 7 || n === 456 ? 4 : 3
      insert.run(
        'q' + n,
        room,
        'user',
        '问题' + n,
        'mock',
        new Date(2026, 10, day, n === 7 ? 0 : 23, 0).getTime(),
      )
      insert.run('a' + n, room, 'assistant', '回答' + n, 'mock', new Date(2026, 10, 5, 0, 0).getTime())
    }
  })
  const original = context(snapshot())
  for (const n of [1, 2, 39, 40, 41, 42, 81, 2192, 9961, 10000, 10001]) {
    const r = await run({ op: 'seek', room, target: { round: n } })
    assert.equal(r.focus, 'q' + n)
    assert.ok(r.page?.lines.some((l) => l.id === r.focus))
  }
  assert.equal(seek(s, { date: '2026-11-04' }).focus, 'q7')
  assert.equal(seek(s, { date: '2026-11-03' }).focus, 'q1')
  for (const target of [
    { round: 0 },
    { round: 1.4 },
    { round: 10002 },
    { round: Number.NaN },
    { date: '2026-11-05' },
    { date: '2026-02-29' },
    { date: '2026-11-03', round: 2 },
  ])
    assert.throws(() => seek(s, target))
  await run({ op: 'seek', room: 'other', target: { round: 1 } }, true)
  assert.deepEqual(context(snapshot()), original)
  assert.equal(s.profile.room, room)
})

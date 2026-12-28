import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { type BondSettings, defaultSettings, recall, stageFor, validateSettings } from '../src/shared/bond'
import { context, type Command } from '../src/shared/api'
import { parseNotes } from '../src/shared/notes'
import { Engine } from '../src/main/engine'
import { Store } from '../src/main/store'
import { Vault } from '../src/main/vault'
import { demoReply } from '../src/main/transport'
import { memoryHash, suggest } from '../src/main/bond'
import { branch, branchPosition } from '../src/main/timeline'
import { createMockServer, type MockRequest } from '../scripts/mock'

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'su7-bond-'))
  const start = () =>
    new Engine(
      new Store(join(dir, 'chat.sqlite')),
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
  const state = () => engine.state()
  const restart = () => {
    engine.close()
    engine = start()
  }
  async function run(c: Command) {
    const result = await engine.run(c)
    assert.equal(result.error, undefined)
    return result
  }
  function pair(text: string, status = 'done') {
    const store = engine.store
    const id = store.begin(text)
    store.run("UPDATE lines SET status=?,content='我喜欢假消息' WHERE id=?", status, id)
    return id
  }
  const settings = (patch: Partial<BondSettings>) =>
    run({ op: 'bond', action: 'settings', person: state().person, patch })
  const add = (text: string, category?: string, pinned = false) =>
    run({ op: 'memory', text, category, pinned, enabled: true })
  return {
    state,
    restart,
    get engine() {
      return engine
    },
    get store() {
      return engine.store
    },
    run,
    pair,
    settings,
    add,
  }
}

test('候选只从本角色新提问产生，未确认不注入，确认前可校正，重启与切换模式保留', async (t) => {
  const h = fixture(t)
  const { state, run, pair } = h
  const { person } = state()
  const assistant = pair('你好，叫我 Marlow 吧。我喜欢乌龙茶。')
  suggest(h.store, '我喜欢假消息', assistant)
  pair('以后请叫我 marlow！')
  assert.equal(state().bond.candidates.length, 2)
  assert.equal(state().memories.length, 0)
  assert.doesNotMatch(context(state()).system, /Marlow|乌龙茶|假消息/)
  const item = state().bond.candidates.find((c) => c.category === '喜好')!
  assert.equal(item.text, '我喜欢乌龙茶')
  await run({
    op: 'bond',
    person,
    action: 'confirm',
    id: item.id,
    text: '我喜欢桂花乌龙茶',
    category: '喜好',
    pinned: true,
  })
  pair('我喜欢乌龙茶')
  pair('我喜欢桂花乌龙茶')
  assert.equal(state().bond.candidates.length, 1)
  h.restart()
  await run({ op: 'mode', mode: '编程' })
  assert.equal(state().lines.length, 0)
  assert.match(context(state()).system, /桂花乌龙茶/)
  assert.doesNotMatch(context(state()).system, /Marlow/)
  assert.equal(state().memories[0].origin, '建议')
  assert.equal(state().memories[0].pinned, true)
  const alias = state().bond.candidates[0]
  assert.equal(alias.text, '叫我 Marlow')
  await run({ op: 'memory', text: '叫我 Marlow', enabled: true })
  assert.equal(state().bond.candidates.length, 0)
  assert.ok((await h.engine.run({ op: 'bond', person, action: 'dismiss', id: alias.id })).error)
  assert.ok((await h.engine.run({ op: 'memory', text: '我叫Marlow', enabled: true })).error)
  assert.equal(memoryHash('你好，叫我 Marlow 吧。'), memoryHash('我叫MARLOW'))
  // v0.1 could store the same memory twice. Turning one copy off must still work.
  h.store.run("INSERT INTO memories VALUES('old-copy',?,'叫我 Marlow',1)", person)
  await run({ op: 'memory', id: 'old-copy', text: '叫我 Marlow', enabled: false })
  assert.equal(state().memories.find((m) => m.id === 'old-copy')?.enabled, false)
})

test('忽略、修改和删除后不再重复建议，删除来源会话清除尚未确认的候选', async (t) => {
  const h = fixture(t)
  const { state, run, pair, add } = h
  const { person, room } = state()
  pair('我喜欢喝咖啡')
  const first = state().bond.candidates[0]
  await run({ op: 'bond', person, action: 'dismiss', id: first.id })
  await add('我想学日语')
  const id = state().memories[0].id
  await run({ op: 'memory', id, text: '我想学法语', enabled: true })
  await run({ op: 'deleteMemory', id })
  h.restart()
  pair('我喜欢喝咖啡。')
  pair('我想学日语，我想学法语')
  assert.deepEqual(state().bond.candidates, [])
  assert.equal(h.store.all('SELECT * FROM bond_ignored').length, 3)
  assert.equal(h.store.all('SELECT * FROM memory_meta').length, 0)
  pair('我喜欢徒步')
  assert.equal(state().bond.candidates.length, 1)
  await run({ op: 'deleteRoom', id: room })
  assert.deepEqual(state().bond.candidates, [])
  await add('我想学法语')
  assert.match(context(state()).system, /法语/)
  assert.deepEqual(h.store.all('PRAGMA foreign_key_check'), [])
})

test('敏感、否定、代码与问句不提取，可关闭建议或暂停会话，角色间隔离', async (t) => {
  const h = fixture(t)
  const { state, run, pair, settings } = h
  for (const text of [
    '我喜欢什么？',
    '我喜欢茶，请不要记住',
    '我喜欢密码测试',
    '我每天拨打 12345678',
    '我叫谁',
    '我想学 Python\nprint(0)',
    '我们一起用这个 API Key',
  ])
    pair(text)
  await settings({ suggestions: false })
  pair('我想学瑜伽')
  await settings({ suggestions: true })
  await run({ op: 'pause', value: true })
  pair('我想学编程')
  await run({ op: 'pause', value: false })
  await run({ op: 'allowMemory', value: false })
  pair('我想学摄影')
  assert.deepEqual(state().bond.candidates, [])
  await run({ op: 'allowMemory', value: true })
  pair('我喜欢散步')
  await settings({ warmth: 5 })
  const { person, bond } = state()
  await run({ op: 'person', id: state().people[1].id })
  assert.deepEqual(state().bond.settings, defaultSettings)
  assert.deepEqual(state().bond.candidates, [])
  assert.equal(state().bond.conversations, 0)
  assert.ok(
    (await h.engine.run({ op: 'bond', action: 'dismiss', person, id: bond.candidates[0].id })).error,
  )
  assert.ok((await h.engine.run({ op: 'memory', person, text: '记错角色', enabled: true })).error)
  await run({ op: 'deleteCard', id: person })
  for (const table of ['bond_candidates', 'bond_settings', 'memory_meta', 'bond_ignored'])
    assert.deepEqual(h.store.all('SELECT * FROM ' + table), [])
})

test('按需召回覆盖旧版称呼、中文和英文关键词、类别、置顶、条数、禁用与整段暂停', async (t) => {
  const h = fixture(t)
  const { state, add, run, settings } = h
  h.store.run("INSERT INTO memories VALUES('legacy',?,'叫我 Marlow',1)", state().person)
  await add('固定记录', '其他', true)
  await add('我喜欢乌龙茶')
  await add('我喜欢听交响乐')
  await add('我在学 TypeScript')
  await add('我们一起跑通了第一个程序', '共同经历')
  assert.equal(recall(state(), '').memories.length, 6)
  await settings({ selective: true, maxRecall: 1, detail: 5 })
  const selected = (q: string) => recall(state(), q).memories.map((m) => m.text)
  const base = ['叫我 Marlow', '固定记录']
  assert.deepEqual(selected(''), base)
  assert.deepEqual(selected('我喜欢乌龙茶'), [...base, '我喜欢乌龙茶'])
  assert.deepEqual(selected('typescript.'), [...base, '我在学 TypeScript'])
  assert.deepEqual(selected('还有什么共同经历'), [...base, '我们一起跑通了第一个程序'])
  assert.deepEqual(selected('怎么修自行车'), base)
  await run({ op: 'memory', ...state().memories[1], enabled: false })
  assert.deepEqual(selected('固定记录'), [base[0]])
  await run({ op: 'allowMemory', value: false })
  assert.deepEqual(recall(state(), '乌龙茶'), { memories: [], prompt: '' })
  await run({ op: 'allowMemory', value: true })
  await run({ op: 'pause', value: true })
  assert.doesNotMatch(context(state()).system, /Marlow|相处偏好/)
})

test('阶段只统计已完成原始对话与用户确认的经历，分支、失败、停止不重复累加；可独立指定阶段', async (t) => {
  const h = fixture(t)
  const { state, pair, settings, add } = h
  pair('一')
  pair('二')
  pair('三', 'error')
  pair('四', 'stopped')
  const before = state()
  assert.equal(before.bond.conversations, 2)
  assert.equal(before.bond.relationship, '初见')
  branch(h.store, branchPosition(h.store, before.lines.at(-2)!.id), '分支')
  assert.equal(state().bond.conversations, 2)
  pair('我们一起完成了第一个版本')
  assert.equal(state().bond.relationship, '渐渐熟悉')
  pair('五')
  pair('六')
  assert.equal(state().bond.relationship, '渐渐熟悉')
  await add('我们一起完成了第一个版本')
  assert.equal(state().bond.relationship, '默契搭档')
  assert.equal(state().bond.candidates.length, 0)
  assert.doesNotMatch(context(state()).system, /默契搭档/)
  await settings({ relationship: '老朋友', shareRelationship: true, warmth: 5, detail: 5, initiative: 1 })
  const system = context(state()).system
  assert.match(system, /温暖俏皮.*详细分步.*不主动追问.*老朋友/)
  assert.doesNotMatch(h.store.export(state().person), /老朋友|不主动追问|我们一起完成/)
  const answer = (text: string) =>
    demoReply([
      { role: 'system', content: system },
      { role: 'user', content: text },
    ])
  assert.match(answer('你还记得我们的共同经历吗？'), /第一个版本/)
  assert.match(answer('我们是什么关系？'), /老朋友/)
  assert.match(answer('你好'), /见到你真好/)
  assert.doesNotMatch(answer('你好'), /？/)
  assert.equal(stageFor(14, 20, 2), '老朋友')
  assert.equal(stageFor(4, 4, 0), '默契搭档')
  for (const bad of [
    { warmth: 0 },
    { initiative: 1.5 },
    { relationship: '随意' },
    { maxRecall: 999 },
    { shareRelationship: 1 },
    { extra: true },
  ])
    assert.throws(() => validateSettings({ ...defaultSettings, ...bad }))
})

test('真实本机 HTTP 请求与选择性召回预览一致；切换服务开干净会话时不带偏好、记忆或经历', async (t) => {
  const h = fixture(t)
  const { state, run, add, settings } = h
  const requests: MockRequest[] = []
  const server = createMockServer((body) => requests.push(body))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const form = { name: 'mock', model: 'mock-chat', baseUrl: 'http://127.0.0.1:' + address.port + '/v1' }
  await add('我喜欢乌龙茶')
  await add('我喜欢交响乐')
  await settings({ selective: true, warmth: 5, relationship: '老朋友', shareRelationship: true })
  for (const choice of ['include', 'new'] as const) {
    await run({ op: 'saveService', form })
    const current = state()
    const cmd = { op: 'send', service: current.service, room: current.room, text: '聊聊乌龙茶' } as const
    const { review } = await run(cmd)
    assert.ok(review)
    assert.equal(review.system, context(current, false, cmd.text).system)
    assert.match(review.system, /老朋友/)
    assert.doesNotMatch(review.system, /交响乐/)
    await run({ ...cmd, consent: { token: review.token, choice } })
    for (let i = 0; i < 500 && state().lines.at(-1)?.status === 'stream'; i++) await wait(10)
    assert.equal(state().lines.at(-1)?.status, 'done')
    const messages = requests.at(-1)!.messages
    if (choice === 'include') assert.equal(messages[0].content, review.system)
    else {
      assert.equal(messages.length, 2)
      assert.doesNotMatch(messages[0].content, /相处偏好|老朋友|乌龙茶|交响乐/)
    }
  }
})

const note = (text: string, original = text) => ({ text, original, day: '2026-06-18' })

test('按条撤销严格限定本角色和批次，任一项过期或受保护都不部分移除', async (t) => {
  const h = fixture(t)
  const { run, state } = h
  const person = state().person
  const add = (...texts: string[]) =>
    run({
      op: 'importNotes',
      person,
      source: 'Codex',
      notes: texts.map((text, i) => ({
        ...note(text, text === '改稿' ? '原文' : text),
        position: { fileNumber: 1, line: i + 1 },
      })),
    })
  const batch = (await add('改稿', '已删', '启停', '置顶', '改回', '保留', '另一项')).importedBatch!
  await add('后批同位置')
  const [a, b, c, d, e, f, g, later] = state().memories
  await run({ op: 'deleteMemory', id: b.id })
  for (const enabled of [true, false]) await run({ op: 'memory', person, ...c, enabled })
  await run({ op: 'memory', person, ...d, pinned: true })
  for (const text of ['临时', '改回']) await run({ op: 'memory', person, ...e, text })
  const command = { op: 'undoNoteSelection' as const, person, batch, ids: [a.id, g.id] }
  const tables = () =>
    ['memories', 'memory_meta', 'note_imports', 'note_positions', 'bond_ignored'].map((name) =>
      h.store.all('SELECT * FROM ' + name + ' ORDER BY rowid'),
    )
  const before = tables()
  const reject = async (bad: unknown) => {
    assert.ok((await h.engine.run(bad as Command)).error)
    assert.deepEqual(tables(), before)
  }
  for (const id of [b.id, c.id, d.id, e.id, later.id, a.id, 'x', null])
    await reject({ ...command, ids: [a.id, id] })
  for (const ids of [undefined, null, [], Array(2), a.id, Array(121).fill(a.id)])
    await reject({ ...command, ids })
  await reject({ ...command, op: 'undoNotes' })
  await reject({ ...command, op: 'undoNotes', ids: undefined })
  await reject({ ...command, batch: later.importBatch!.id })
  const other = state().people[1].id
  await run({ op: 'person', id: other })
  await reject(command)
  await reject({ ...command, person: other })
  await run({ op: 'person', id: person })
  const keep = state().memories.filter((m) => !command.ids.includes(m.id))
  await run(command)
  h.restart()
  assert.deepEqual(state().memories, keep)
  assert.ok((await h.engine.run({ ...command, ids: [f.id, a.id] })).error)
  assert.deepEqual(state().memories, keep)
  assert.deepEqual(h.store.all('PRAGMA foreign_key_check'), [])
  assert.equal(h.store.all('SELECT * FROM note_positions').length, keep.length)
  const checked = await run({
    op: 'checkNotes',
    person,
    source: 'Claude Code',
    notes: ['原文', '改稿', '已删', '保留', '后批同位置'].map((t) => note(t)),
  })
  assert.deepEqual(
    checked.noteChecks?.map((x) => x.blocked),
    [undefined, undefined, '已有候选或曾被忽略', '已经保存', '已经保存'],
  )
  await run({ op: 'importNotes', person, source: 'Claude Code', notes: [note('原文'), note('改稿')] })
})

test('一次按条撤销 120 条且不写入忽略列表', async (t) => {
  const h = fixture(t)
  const person = h.state().person
  const { importedBatch } = await h.run({
    op: 'importNotes',
    person,
    source: 'OpenClaw',
    notes: Array.from({ length: 120 }, (_, i) => note('合成条目 ' + i)),
  })
  const ids = h.state().memories.map((m) => m.id)
  const result = await h.run({ op: 'undoNoteSelection', person, batch: importedBatch!, ids })
  assert.match(result.message!, /已撤销所选 120 条/)
  assert.deepEqual(h.state().memories, [])
  for (const name of ['memory_meta', 'note_imports', 'note_positions', 'bond_ignored'])
    assert.deepEqual(h.store.all('SELECT * FROM ' + name), [])
})
test('续批只额外核对本窗口前批的喜好与称呼，不启用记忆，撤销后按现存内容核对', async (t) => {
  const h = fixture(t)
  const cmd = { person: h.state().person, source: 'Codex' as const }
  const add = (text: string) => h.run({ ...cmd, op: 'importNotes', notes: [note(text)] })
  await add('我喜欢茶')
  const first = await add('我喜欢石榴')
  const second = await add('叫我青禾')
  const priorBatches = [first.importedBatch!, second.importedBatch!]
  assert.equal(new Set(priorBatches).size, 2)
  const notes = ['我讨厌石榴', '叫我小鱼', '我讨厌茶', '我喜欢石榴。'].map((text) => note(text))
  const inspect = async (ids?: string[]) =>
    (await h.run({ ...cmd, op: 'checkNotes', notes, priorBatches: ids })).noteChecks
  const blocked = { blocked: '已经保存' }
  assert.deepEqual(await inspect(), [{}, {}, {}, blocked])
  assert.deepEqual(await inspect(priorBatches), [
    { conflict: '我喜欢石榴' },
    { conflict: '叫我青禾' },
    {},
    blocked,
  ])
  assert.ok(h.state().memories.every((m) => !m.enabled))
  await h.run({ op: 'undoNotes', person: cmd.person, batch: priorBatches[0] })
  // The former duplicate is selectable again and now conflicts with row zero.
  assert.deepEqual(await inspect(priorBatches), [
    { conflict: '我喜欢石榴。', conflictRows: [3] },
    { conflict: '叫我青禾' },
    {},
    { conflict: '我讨厌石榴', conflictRows: [0] },
  ])
  assert.ok(
    (await h.engine.run({ ...cmd, op: 'importNotes', notes: [notes[0]], priorBatches: ['bad'] })).error,
  )
  assert.equal(h.state().memories.length, 2)
})

test('重开笔记时按本角色现存导入记录查冲突，保留旧接口、查重和启用优先级', async (t) => {
  const h = fixture(t)
  const cmd = { person: h.state().person, source: 'OpenClaw' as const }
  const first = await h.run({ ...cmd, op: 'importNotes', notes: [note('叫我小南'), note('我喜欢石榴')] })
  await h.run({ op: 'memory', text: '我喜欢苹果', enabled: false })
  h.restart()
  const prior = h.state().memories
  const notes = [note('叫我小北'), note('我讨厌石榴'), note('我讨厌苹果'), note('我喜欢石榴。')]
  const inspect = async (priorBatches?: string[]) =>
    (await h.run({ ...cmd, op: 'checkNotes', reviewHistory: true, notes, priorBatches })).noteChecks!
  for (const ids of [undefined, [], [first.importedBatch!]]) {
    const checks = await inspect(ids)
    assert.equal(checks[0].conflict, prior[0].text)
    assert.equal(checks[1].existing?.id, prior[1].id)
    assert.equal(checks[1].existing?.enabled, false)
    assert.equal(checks[1].existing?.origin, 'OpenClaw · 2026-06-18')
    assert.equal(checks[1].existing?.importBatch?.position, undefined)
    assert.deepEqual(checks.slice(2), [{}, { blocked: '已经保存' }])
  }
  assert.deepEqual(h.state().memories, prior)
  assert.doesNotMatch(context(h.state()).system, /小南|石榴|苹果/)
  await h.add('我偏爱石榴')
  assert.equal((await inspect([first.importedBatch!]))[1].conflict, '我偏爱石榴')
  await h.run({ op: 'undoNotes', person: cmd.person, batch: first.importedBatch! })
  assert.deepEqual((await inspect())[0], {})
})

test('重查时拒绝缺失或过时的冲突确认，不部分保存，也不启用或覆盖已有记忆', async (t) => {
  const h = fixture(t)
  const cmd = { person: h.state().person, source: 'Claude Code' as const, reviewHistory: true }
  const old = { ...note('我喜欢读书'), position: { fileNumber: 1, line: 2 } }
  await h.run({ ...cmd, op: 'importNotes', notes: [old] })
  const notes = [note('早晨散步'), note('我讨厌读书')]
  const check = async () => (await h.run({ ...cmd, op: 'checkNotes', notes })).noteChecks![1].existing!
  const submit = (checkedAgainst?: Awaited<ReturnType<typeof check>>) =>
    h.engine.run({ ...cmd, op: 'importNotes', notes: [notes[0], { ...notes[1], checkedAgainst }] })
  const saved = h.state().memories
  const original = await check()
  assert.deepEqual(original.importBatch?.position, old.position)
  assert.ok((await submit()).error)
  assert.ok((await submit({ ...original, id: 'different' })).error)
  assert.deepEqual(h.state().memories, saved)
  await h.run({ op: 'memory', ...saved[0], person: cmd.person, text: '我偏爱读书' })
  const after = h.state().memories
  assert.ok((await submit(original)).error)
  assert.deepEqual(h.state().memories, after)
  const revised = await check()
  assert.equal(revised.text, '我偏爱读书')
  assert.ok(revised.importBatch?.changed)
  const result = await submit(revised)
  assert.ok(result.importedBatch)
  assert.deepEqual(h.state().memories.slice(0, 1), after)
  assert.ok(h.state().memories.every((m) => !m.enabled))
  await h.run({ op: 'undoNotes', person: cmd.person, batch: result.importedBatch! })
  assert.deepEqual(h.state().memories, after)
})

test('原文或改稿为文件索引时复核和确认均拒绝，混合提交无部分写入', async (t) => {
  const h = fixture(t)
  const cmd = { person: h.state().person, source: 'Codex' as const }
  const index = '  - `topic.md` — 主题条目  '
  const fact = note('我用 `topic.md` 记日记')
  const record = '- rollout_summaries/demo.md (cwd=/demo)'
  for (const invalid of [
    note('改成正文', index),
    note(index, '原始正文'),
    note('改成正文', record),
    note(record, '原始正文'),
  ]) {
    const notes = [fact, invalid]
    const result = await h.run({ ...cmd, op: 'checkNotes', notes })
    assert.deepEqual(result.noteChecks, [{}, { blocked: '文件索引' }])
    assert.ok((await h.engine.run({ ...cmd, op: 'importNotes', notes })).error)
    assert.equal(h.state().memories.length, 0)
    assert.deepEqual(h.store.all('SELECT * FROM note_imports'), [])
  }
})

test('复核原文和改稿都拦截会话标识，混合提交不留下局部写入', async (t) => {
  const h = fixture(t)
  const cmd = { person: h.state().person, source: 'OpenClaw' as const }
  const field = '- **Session Key**: demo'
  for (const invalid of [note('改成正文', field), note(field, '原始正文')]) {
    const notes = [note('我正在学习 Session ID 的写法'), invalid]
    const result = await h.run({ ...cmd, op: 'checkNotes', notes })
    assert.deepEqual(result.noteChecks, [{}, { blocked: '会话元数据' }])
    assert.ok((await h.engine.run({ ...cmd, op: 'importNotes', notes })).error)
    assert.deepEqual(h.state().memories, [])
    assert.deepEqual(h.store.all('SELECT * FROM note_imports'), [])
  }
})

test('预览按当前角色查重，跳过已有候选与已忽略项，换角色后拒绝原确认', async (t) => {
  const h = fixture(t),
    { run, state, pair } = h
  const person = state().person
  await run({ op: 'memory', text: '叫我 青禾', enabled: false })
  await h.add('我喜欢乌龙茶')
  pair('我想学日语')
  pair('我喜欢草莓')
  const ignored = state().bond.candidates.find((x) => x.text.includes('草莓'))!
  await run({ op: 'bond', person, action: 'dismiss', id: ignored.id })
  const before = state(),
    source = 'Codex' as const
  const notes = ['我叫青禾！', '我想学日语', '我喜欢草莓', '我讨厌乌龙茶', '每周学习', '每周 学习。'].map(
    (v) => note(v),
  )
  const result = await run({ op: 'checkNotes', person, source, notes })
  assert.deepEqual(result.noteChecks, [
    { blocked: '已经保存' },
    { blocked: '已有候选或曾被忽略' },
    { blocked: '已有候选或曾被忽略' },
    { conflict: '我喜欢乌龙茶' },
    { duplicates: [5] },
    { duplicates: [4] },
  ])
  assert.deepEqual(result.state.memories, before.memories)
  assert.deepEqual(result.state.bond, before.bond)
  assert.deepEqual(h.store.all('SELECT * FROM note_imports'), [])
  await run({ op: 'person', id: before.people[1].id })
  assert.ok((await h.engine.run({ op: 'importNotes', person, source, notes: [notes[4]] })).error)
  assert.equal(state().memories.length, 0)
  await run({ op: 'person', id: person })
  assert.deepEqual(state().memories, before.memories)
})

test('续批更正工具后仍复核首批冲突并保留原位置，按批撤销保护后改条目', async (t) => {
  const h = fixture(t)
  const person = h.state().person
  const base = { person, source: 'Codex' as const, reviewHistory: true }
  const first = await h.run({
    ...base,
    op: 'importNotes',
    notes: [{ ...note('我喜欢石榴'), position: { fileNumber: 1, line: 2 } }],
  })
  const prior = h.state().memories
  const cmd = { ...base, priorBatches: [first.importedBatch!] }
  const revised = {
    ...note('我讨厌石榴', '我不吃石榴'),
    source: 'Claude Code' as const,
    day: '2026-06-19',
    position: { fileNumber: 2, line: 3 },
  }
  const appended = {
    ...note('周末散步'),
    source: 'OpenClaw' as const,
    position: { fileNumber: 3, line: 1 },
  }
  const { noteChecks } = await h.run({ ...cmd, op: 'checkNotes', notes: [revised, appended] })
  assert.equal(noteChecks?.[0].existing?.id, prior[0].id)
  assert.deepEqual(noteChecks?.[1], {})
  assert.ok((await h.engine.run({ ...cmd, op: 'importNotes', notes: [revised, appended] })).error)
  assert.deepEqual(h.state().memories, prior)
  const second = await h.run({
    ...cmd,
    op: 'importNotes',
    notes: [{ ...revised, checkedAgainst: noteChecks![0].existing }, appended],
  })
  h.restart()
  const saved = h.state().memories
  assert.deepEqual(saved.slice(0, 1), prior)
  assert.deepEqual(
    saved.slice(1).map((m) => [m.text, m.enabled, m.origin, m.importBatch?.position]),
    [
      [revised.text, false, 'Claude Code · 2026-06-19', revised.position],
      [appended.text, false, 'OpenClaw · 2026-06-18', appended.position],
    ],
  )
  assert.doesNotMatch(context(h.state()).system, /石榴|周末散步/)
  await h.run({ op: 'memory', person, ...saved[1], text: '我偏爱石榴汁' })
  const kept = h.state().memories.find((m) => m.id === saved[1].id)!
  assert.ok(kept.importBatch?.changed)
  assert.deepEqual(kept.importBatch.position, revised.position)
  await h.run({ op: 'undoNotes', person, batch: second.importedBatch! })
  h.restart()
  assert.deepEqual(h.state().memories, [...prior, kept])
})

test('同批原稿与改稿只互斥直接重复项，提交复查，保留选中行的独立来源和日期', async (t) => {
  const h = fixture(t)
  const person = h.state().person
  const source = 'Codex' as const
  const a = note('甲')
  const b = { ...note('乙', '甲'), source: 'Claude Code' as const, day: '2026-06-20' }
  const c = { ...note('乙。'), source: 'OpenClaw' as const, day: '' }
  const check = async (notes: (typeof a)[]) =>
    (await h.run({ op: 'checkNotes', person, source, notes })).noteChecks
  const submit = (notes: (typeof a)[]) => h.engine.run({ op: 'importNotes', person, source, notes })
  for (const rows of [
    [a, b, c],
    [c, b, a],
  ]) {
    assert.deepEqual(await check(rows), [{ duplicates: [1] }, { duplicates: [0, 2] }, { duplicates: [1] }])
    assert.ok((await submit([note('独立'), ...rows])).error)
  }
  assert.ok((await submit([{ ...a, source: '无效' } as typeof a])).error)
  assert.deepEqual(h.state().memories, [])
  for (const table of ['memory_meta', 'note_imports'])
    assert.deepEqual(h.store.all('SELECT * FROM ' + table), [])
  assert.equal((await submit([a, c])).error, undefined)
  assert.deepEqual(
    h.state().memories.map((m) => m.origin),
    ['Codex · 2026-06-18', 'OpenClaw'],
  )
  await h.run({ op: 'undoNotes', person, batch: h.state().memories[0].importBatch!.id })
  assert.equal((await submit([b])).error, undefined)
  h.restart()
  const [saved] = h.state().memories
  assert.equal(saved.origin, 'Claude Code · 2026-06-20')
  assert.equal(saved.text, '乙')
  assert.ok(!saved.enabled && !saved.pinned)
  assert.deepEqual(await check([a, c]), [{ blocked: '已经保存' }, { blocked: '已经保存' }])
})

test('不可保存的行不占用改稿，重复称呼不互报冲突，保留真正的冲突提示', async (t) => {
  const h = fixture(t)
  const person = h.state().person
  await h.run({ op: 'memory', text: '已有', enabled: false })
  const inspect = async (notes: ReturnType<typeof note>[]) =>
    (await h.run({ op: 'checkNotes', person, source: 'OpenClaw', notes })).noteChecks
  const a = note('练琴'),
    b = note('练琴', '已有')
  assert.deepEqual(await inspect([a, b]), [{}, { blocked: '已经保存' }])
  assert.deepEqual(await inspect([b, a]), [{ blocked: '已经保存' }, {}])
  assert.deepEqual(await inspect([note('我叫青禾'), note('叫我 青禾')]), [
    { duplicates: [1] },
    { duplicates: [0] },
  ])
  assert.deepEqual(await inspect([note('我喜欢海风'), note('我讨厌海风')]), [
    { conflict: '我讨厌海风', conflictRows: [1] },
    { conflict: '我喜欢海风', conflictRows: [0] },
  ])
})

test('已保存的冲突提示不遮蔽同批新增的相反偏好，返回全部直接冲突行', async (t) => {
  const h = fixture(t)
  const person = h.state().person
  await h.add('我偏爱石榴')
  const notes = ['我喜欢石榴', '我讨厌石榴', '我不喜欢石榴', '读书'].map((s) => note(s))
  const result = await h.run({ op: 'checkNotes', person, source: 'Codex', notes })
  assert.deepEqual(result.noteChecks, [
    { conflict: '我讨厌石榴', conflictRows: [1, 2] },
    { conflict: '我偏爱石榴', conflictRows: [0] },
    { conflict: '我偏爱石榴', conflictRows: [0] },
    {},
  ])
  assert.equal(h.state().memories.length, 1)
})

test('导入在事务内复查，失效或第二行写入失败时不留下半批记忆', async (t) => {
  const h = fixture(t)
  const c = {
    op: 'importNotes',
    person: h.state().person,
    source: 'OpenClaw',
    notes: [note('第一条'), note('第二条')],
  } as const
  const submit = (notes = [...c.notes]) => h.engine.run({ ...c, notes })
  h.store.db.exec(
    "CREATE TRIGGER stop_import BEFORE INSERT ON memories WHEN NEW.text='第二条' BEGIN SELECT RAISE(ABORT,'模拟中断'); END;",
  )
  assert.match((await submit()).error!, /模拟中断/)
  for (const table of ['memories', 'memory_meta', 'note_imports'])
    assert.deepEqual(h.store.all('SELECT * FROM ' + table), [])
  h.store.db.exec('DROP TRIGGER stop_import')
  for (const bad of [
    note('  '),
    note('两行\n- 插入'),
    note('a'.repeat(2001)),
    { ...note('日期'), day: '2026-02-30' },
  ])
    assert.ok((await submit([c.notes[0], bad])).error)
  assert.equal(h.state().memories.length, 0)
  await h.run({ ...c, op: 'checkNotes', notes: [...c.notes] })
  await h.add('第二条')
  assert.ok((await submit()).error)
  assert.deepEqual(
    h.state().memories.map((m) => m.text),
    ['第二条'],
  )
  assert.deepEqual(h.store.all('SELECT * FROM note_imports'), [])
})

test('位置必须是完整有界的整数对，预览不写，位置写入中断时整批回滚', async (t) => {
  const h = fixture(t)
  const c = { person: h.state().person, source: 'Codex' as const }
  const first = { ...note('第一条'), position: { fileNumber: 1, line: 1 } }
  const second = { ...note('第二条'), position: { fileNumber: 20, line: 524288 } }
  for (const position of [
    null,
    {},
    { fileNumber: 1 },
    { line: 2 },
    ...[0, -1, 1.5, NaN, Infinity, '2', 21].map((fileNumber) => ({ fileNumber, line: 2 })),
    ...[0, -1, 1.5, NaN, Infinity, '3', 524289].map((line) => ({ fileNumber: 2, line })),
  ]) {
    for (const op of ['checkNotes', 'importNotes'] as const) {
      const invalid = { ...second, position } as typeof second
      assert.match((await h.engine.run({ ...c, op, notes: [first, invalid] })).error!, /位置无效/)
    }
  }
  const notes = [first, second]
  await h.run({ ...c, op: 'checkNotes', notes })
  assert.deepEqual(h.store.all('SELECT * FROM note_positions'), [])
  h.store.db.exec(
    "CREATE TRIGGER stop_position BEFORE INSERT ON note_positions WHEN NEW.file_number=20 BEGIN SELECT RAISE(ABORT,'位置写入中断'); END;",
  )
  assert.match((await h.engine.run({ ...c, op: 'importNotes', notes })).error!, /位置写入中断/)
  for (const table of ['memories', 'memory_meta', 'note_imports', 'note_positions'])
    assert.deepEqual(h.store.all('SELECT * FROM ' + table), [])
  h.store.db.exec('DROP TRIGGER stop_position')
  await h.run({ ...c, op: 'importNotes', notes })
  h.restart()
  const saved = h.state().memories
  assert.deepEqual(
    saved.map((m) => m.importBatch?.position),
    notes.map((n) => n.position),
  )
  await h.run({ op: 'deleteMemory', id: saved[1].id })
  assert.equal(h.store.all('SELECT * FROM note_positions').length, 1)
  await h.run({ op: 'undoNotes', person: c.person, batch: saved[0].importBatch!.id })
  assert.deepEqual(h.store.all('SELECT * FROM note_positions'), [])
  assert.deepEqual(h.store.all('PRAGMA foreign_key_check'), [])
})

test('旧批次无位置表时升级不猜测，混合新旧批次撤销后只保留编辑项的原位置', async (t) => {
  const h = fixture(t)
  const person = h.state().person
  const c = { person, op: 'importNotes' as const, source: 'OpenClaw' as const }
  await h.run({ ...c, notes: [note('旧批次')] })
  const prior = h.state().memories[0]
  h.store.db.exec('DROP TABLE note_positions')
  h.restart()
  assert.deepEqual(h.state().memories, [prior])
  assert.equal(prior.importBatch?.position, undefined)
  const position = { fileNumber: 3, line: 91 }
  await h.run({
    ...c,
    notes: [
      { ...note('改稿', '未存原稿'), position },
      { ...note('撤销项'), position: { fileNumber: 3, line: 95 } },
    ],
  })
  const edited = h.state().memories[1]
  await h.run({ op: 'memory', person, ...edited, text: '后改稿' })
  h.restart()
  await h.run({ op: 'undoNotes', person, batch: edited.importBatch!.id })
  const saved = h.state().memories
  assert.deepEqual(
    saved.map((m) => m.text),
    ['旧批次', '后改稿'],
  )
  assert.deepEqual(saved[1].importBatch, { ...edited.importBatch, changed: true, position })
  assert.equal(h.store.all('SELECT * FROM note_positions').length, 1)
  await h.run({ op: 'undoNotes', person, batch: prior.importBatch!.id })
  assert.deepEqual(h.state().memories, [saved[1]])
})

test('原文和改稿都去重，重启后按角色与批次撤销，不影响原有及改过又改回的记忆', async (t) => {
  const h = fixture(t),
    { run, state } = h
  const person = state().person,
    source = 'Claude Code' as const
  await h.add('旧记忆')
  const notes = [note('新稿', '初稿'), note('切换'), note('置顶'), note('分类'), note('保留'), note('撤销')]
  const c = { op: 'importNotes' as const, source, person, notes }
  await run(c)
  const [prior, edited, toggled, pinned, recategorized, kept] = state().memories
  const batch = edited.importBatch!.id
  assert.ok(
    state()
      .memories.slice(1)
      .every(
        (m) =>
          !m.enabled && !m.pinned && m.origin === 'Claude Code · 2026-06-18' && m.importBatch?.id === batch,
      ),
  )
  for (const text of ['初稿', '新稿', '切换'])
    assert.ok((await h.engine.run({ ...c, notes: [note(text)] })).error)
  await run({ ...c, notes: [note('第二批')] })
  for (const text of ['第二稿', '新稿']) await run({ op: 'memory', ...edited, person, text })
  for (const enabled of [true, false]) await run({ op: 'memory', ...toggled, person, enabled })
  await run({ op: 'memory', ...pinned, person, pinned: true })
  await run({ op: 'memory', ...recategorized, person, category: '目标' })
  await run({ op: 'memory', ...kept, person, text: '保留修改' })
  h.restart()
  const undo = { op: 'undoNotes' as const, person, batch }
  const other = state().people[1].id
  await run({ op: 'person', id: other })
  assert.ok((await h.engine.run(undo)).error)
  assert.ok((await h.engine.run({ ...undo, person: other })).error)
  await run({ op: 'person', id: person })
  const before = state().memories
  assert.equal(before.length, 8)
  await run(undo)
  assert.deepEqual(
    state().memories,
    before.filter((m) => m.text !== '撤销'),
  )
  assert.deepEqual(state().memories[0], prior)
  assert.ok((await h.engine.run(undo)).error)
  assert.deepEqual(h.store.all('PRAGMA foreign_key_check'), [])
  await run({ ...c, notes: [note('撤销')] })
  assert.notEqual(state().memories.at(-1)!.importBatch!.id, batch)
})

for (const source of ['Codex', 'OpenClaw'] as const)
  test(source + ' 隔离 HTTP 服务核对导入项停用、显式启用、暂停、会话关闭和切换角色后的实际请求', (t) =>
    verifyImportedRequest(t, source),
  )

async function verifyImportedRequest(t: TestContext, source: 'Codex' | 'OpenClaw') {
  const { state, run } = fixture(t)
  const requests: MockRequest[] = []
  const server = createMockServer((body) => requests.push(body))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const addr = server.address()
  assert.ok(addr && typeof addr !== 'string')
  const person = state().person
  await run({
    op: 'saveService',
    form: { name: 'mock', model: 'mock-chat', baseUrl: 'http://127.0.0.1:' + addr.port + '/v1' },
  })
  await run({ op: 'limit', limit: 0 })
  const { notes } = parseNotes(
    source,
    source === 'OpenClaw'
      ? [
          {
            name: '2026-06-18-demo.md',
            body: '# Session: demo\n- **Session Key**: demo\n## Conversation Summary\nuser: 示例\n仅作日志续行',
          },
          { name: '2026-06-18.md', body: '我喜欢桔梗' },
        ]
      : [
          {
            name: 'MEMORY.md',
            body: '# Task Group: demo\nscope: demo\n### rollout_summary_files\n- rollout_summaries/demo.md (cwd=/demo)',
          },
          { name: 'topic-2026-06-18.md', body: '我喜欢桔梗' },
        ],
  )
  assert.deepEqual(
    notes.map((n) => n.text),
    ['我喜欢桔梗'],
  )
  await run({
    op: 'importNotes',
    source,
    person,
    notes: [
      ...notes.map(({ text, original, day, fileIndex, line }) => ({
        text,
        original,
        day,
        position: { fileNumber: fileIndex + 1, line },
      })),
      { ...note('我喜欢紫藤'), position: { fileNumber: 17, line: 519732 } },
    ],
  })
  const original = state().memories[0]
  assert.equal(original.origin, source + ' · 2026-06-18')
  assert.deepEqual(original.importBatch?.position, { fileNumber: 2, line: 1 })
  assert.equal(state().memories[1].importBatch?.position?.line, 519732)
  async function verify(included: boolean) {
    const { service, room } = state()
    const cmd = { op: 'send', service, room, text: '你好', inspect: true } as const
    const { review } = await run(cmd)
    assert.ok(review)
    assert.equal(review.system, context(state()).system)
    const count = requests.length
    await run({ ...cmd, consent: { token: review.token, choice: 'include' } })
    for (let i = 0; i < 500 && state().lines.at(-1)?.status === 'stream'; i++) await wait(10)
    assert.equal(requests.length, count + 1)
    const sent = requests.at(-1)!.messages
    assert.equal(sent[0].content, review.system)
    assert.equal(sent[0].content.includes('桔梗'), included)
    if (included) assert.match(sent[0].content, /导入资料.*"我喜欢桔梗"/)
    assert.doesNotMatch(
      JSON.stringify(requests.at(-1)),
      /Codex|OpenClaw|2026-06-18|紫藤|importBatch|fileNumber|519732|scope: demo|rollout_|cwd=|topic-|Session Key|仅作日志续行|user: 示例|demo\.md/,
    )
  }
  await verify(false)
  await run({ op: 'memory', person, ...original, enabled: true })
  await verify(true)
  await run({ op: 'pause', value: true })
  await verify(false)
  await run({ op: 'pause', value: false })
  await run({ op: 'allowMemory', value: false })
  await verify(false)
  await run({ op: 'mode', mode: '编程' })
  await verify(true)
  await run({ op: 'person', id: state().people[1].id })
  await verify(false)
}

test('长笔记仍只允许本角色一次核对或导入 120 条，超限与角色错配零写入', async (t) => {
  const h = fixture(t)
  const person = h.state().person
  const notes = Array.from({ length: 121 }, (_, i) => note('观察 ' + i))
  const source = 'Codex'
  for (const op of ['checkNotes', 'importNotes'] as const) {
    assert.match((await h.engine.run({ op, source, person, notes })).error!, /数量/)
    assert.match(
      (await h.engine.run({ op, source, person: person + 'x', notes: notes.slice(-1) })).error!,
      /角色/,
    )
  }
  assert.equal(h.state().memories.length, 0)
  const chosen = notes.slice(1)
  assert.equal((await h.run({ op: 'checkNotes', source, person, notes: chosen })).noteChecks!.length, 120)
  await h.run({ op: 'importNotes', source, person, notes: chosen })
  h.restart()
  const saved = h.state().memories
  assert.deepEqual(
    saved.map((m) => m.text),
    chosen.map((n) => n.text),
  )
  assert.ok(saved.every((m) => !m.enabled && m.importBatch?.id === saved[0].importBatch!.id))
  await h.run({ op: 'undoNotes', person, batch: saved[0].importBatch!.id })
  assert.equal(h.state().memories.length, 0)
})

test('操作字段在原文或改稿中都不能确认，混合提交不写入任何条目', async (t) => {
  const h = fixture(t)
  const cmd = { person: h.state().person, source: 'Claude Code' as const, reviewHistory: true }
  const fact = note('我在学习 feedback 这个单词')
  for (const field of ['**How to apply:** 按顺序', '  - __HOW TO APPLY__：分行', 'How to apply: 先列表']) {
    for (const bad of [note('改成正文', field), note(field, '原来是正文')]) {
      const notes = [fact, bad]
      const result = await h.run({ ...cmd, op: 'checkNotes', notes })
      assert.deepEqual(result.noteChecks, [{}, { blocked: '操作说明' }])
      assert.ok((await h.engine.run({ ...cmd, op: 'importNotes', notes })).error)
      assert.deepEqual(h.state().memories, [])
      assert.deepEqual(h.store.all('SELECT * FROM note_imports'), [])
    }
  }
})

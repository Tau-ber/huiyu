import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { type BondSettings, defaultSettings, recall, stageFor, validateSettings } from '../src/shared/bond'
import { context, type Command } from '../src/shared/api'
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
  assert.ok((await h.engine.run({ op: 'bond', action: 'dismiss', person, id: bond.candidates[0].id })).error)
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

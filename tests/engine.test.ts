import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import { createMockServer, type MockRequest } from '../scripts/mock'
import { Engine } from '../src/main/engine'
import { Store } from '../src/main/store'
import { Vault } from '../src/main/vault'
import { parseCard, presets } from '../src/shared/personas'
import { context, type Command, type Send, type State } from '../src/shared/api'

// Each test uses a clean, real SQLite file and ephemeral HTTP listeners. Requests
// are retained in the test process only. No OS keychain or personal data access.
async function localService(t: TestContext, expectedKey?: string) {
  const requests: MockRequest[] = []
  const auth: boolean[] = []
  const server = createMockServer((body) => requests.push(body))
  server.on('request', (req) =>
    auth.push(
      expectedKey ? req.headers.authorization === 'Bearer ' + expectedKey : !req.headers.authorization,
    ),
  )
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const baseUrl = 'http://127.0.0.1:' + address.port + '/v1'
  return { form: { name: '本机模拟', baseUrl, model: 'mock-chat' }, requests, auth }
}

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'companion-engine-'))
  const db = join(dir, 'companion.sqlite')
  const sessionOnly = {
    getSelectedStorageBackend: () => 'basic_text' as const,
    isEncryptionAvailable: () => false,
    encryptString: (): never => assert.fail(),
    decryptString: (): never => assert.fail(),
  }
  const start = () => new Engine(new Store(db), new Vault(dir, sessionOnly))
  let engine = start()
  const restart = () => {
    engine.close()
    engine = start()
  }
  t.after(() => {
    engine.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const state = () => engine.state()
  const run = async (c: Command) => {
    const result = await engine.run(c)
    assert.equal(result.error, undefined)
    return result
  }
  const send = (text: string, retry?: string): Send => {
    const { room, service } = state()
    return { op: 'send', text, room, service, retry }
  }
  const accept = async (cmd: Send, choice: 'include' | 'new' = 'include') => {
    const { review } = await run(cmd)
    if (review) {
      const result = await run({ ...cmd, consent: { token: review.token, choice } })
      assert.equal(result.review, undefined)
    }
  }
  const until = async (check: (s: State) => boolean) => {
    const end = Date.now() + 8000
    while (Date.now() < end) {
      const current = state()
      if (check(current)) return current
      await wait(15)
    }
    assert.fail('未等到预期会话状态。末条状态为 ' + state().lines.at(-1)?.status)
  }
  const finished = () =>
    until((s) => s.lines.at(-1)?.status === 'done' && s.lines.at(-1)?.role === 'assistant')
  const streaming = () => until((s) => s.lines.at(-1)?.status === 'stream' && !!s.lines.at(-1)?.content)
  return {
    dir,
    get engine() {
      return engine
    },
    run,
    restart,
    state,
    send,
    accept,
    until,
    finished,
    streaming,
  }
}

test('全新数据库、无密钥与设备，本机模拟聊天、主动记忆、重启恢复和跨模式共享', async (t) => {
  const { state, run, send, restart, finished } = fixture(t)
  const first = state()
  assert.equal(first.service, 'demo')
  assert.equal(first.virtual, false)
  assert.equal(first.people[0].id, first.person)
  assert.deepEqual(
    first.people.map((p) => p.name),
    ['白龙星遥', '澄海', '小满'],
  )
  assert.deepEqual(first.lines, [])
  await run(send('叫我 Marlow'))
  const before = await finished()
  assert.match(before.lines[1].content, /Marlow/)
  assert.equal(before.memories.length, 0)
  await run({ op: 'memory', text: before.lines[0].content, enabled: true })
  await run({ op: 'rename', id: first.room, title: '初次聊天' })
  restart()
  assert.equal(state().room, first.room)
  assert.equal(state().rooms[0].title, '初次聊天')
  assert.deepEqual(state().lines, before.lines)
  await run({ op: 'mode', mode: '编程' })
  assert.notEqual(state().room, first.room)
  assert.equal(state().lines.length, 0)
  await run(send('你还记得我叫什么吗？'))
  assert.match((await finished()).lines[1].content, /Marlow/)
  await run({ op: 'mode', mode: '陪伴' })
  assert.equal(state().room, first.room)
})

test('真实 HTTP 三轮、限制历史、重启后核验请求体、编程模式与角色隔离、记忆删除', async (t) => {
  const api = await localService(t)
  const { state, run, send, restart, accept, finished } = fixture(t)
  const [star, reviewer] = state().people
  await run({ op: 'saveService', form: api.form })
  await run({ op: 'memory', text: '暂定称呼', enabled: true })
  const id = state().memories[0].id
  await run({ op: 'memory', id, text: '叫我 Marlow', enabled: true })
  await run({ op: 'memory', text: '禁用内容', enabled: false })
  await run({ op: 'limit', limit: 1 })
  for (const text of ['星遥的私聊', '第二轮', '第三轮']) {
    const before = state()
    const preview = context(before)
    await accept(send(text))
    const after = await finished()
    const sent = api.requests.at(-1)!
    assert.equal(sent.model, api.form.model)
    assert.equal(sent.messages[0].content, preview.system)
    assert.ok(sent.messages[0].content.includes(star.prompt))
    assert.match(sent.messages[0].content, /模式：陪伴/)
    assert.match(sent.messages[0].content, /叫我 Marlow/)
    assert.doesNotMatch(sent.messages[0].content, /禁用内容|暂定称呼/)
    assert.deepEqual(sent.messages.slice(1), [
      ...before.lines.slice(-2).map(({ role, content }) => ({ role, content })),
      { role: 'user', content: text },
    ])
    assert.equal(after.lines.length, before.lines.length + 2)
  }
  assert.equal(api.requests.length, 3)
  const room = state().room
  restart()
  assert.equal(state().limit, 1)
  assert.equal(state().room, room)
  assert.equal(state().needsConsent, false)
  await run({ op: 'mode', mode: '编程' })
  await accept(send('TypeError: undefined'))
  await finished()
  const code = api.requests.at(-1)!.messages
  assert.equal(code.length, 2)
  assert.match(code[0].content, /模式：编程/)
  assert.match(code[0].content, /叫我 Marlow/)
  await run({ op: 'person', id: reviewer.id })
  assert.equal(state().memories.length, 0)
  await accept(send('继续'))
  await finished()
  const independent = api.requests.at(-1)!.messages
  assert.ok(independent[0].content.includes(reviewer.prompt))
  assert.doesNotMatch(JSON.stringify(independent), /星遥|Marlow|TypeError|第三轮/)
  await run({ op: 'person', id: star.id })
  await run({ op: 'pause', value: true })
  assert.doesNotMatch(context(state()).system, /Marlow/)
  await run({ op: 'pause', value: false })
  assert.match(context(state()).system, /Marlow/)
  await run({ op: 'deleteMemory', id })
  await run({ op: 'limit', limit: 0 })
  await accept(send('继续'))
  await finished()
  const final = api.requests.at(-1)!.messages
  assert.equal(final.length, 2)
  assert.doesNotMatch(JSON.stringify(final), /Marlow|用户确认的长期记忆/)
  assert.ok(api.auth.every(Boolean))
})

test('跨服务取消不发送，预览变更使旧确认失效，新会话不携带历史和记忆', async (t) => {
  const a = await localService(t),
    b = await localService(t)
  const { state, run, send, accept, finished } = fixture(t)
  await run({ op: 'saveService', form: a.form })
  const idA = state().service
  const firstRoom = state().room
  await run({ op: 'memory', text: '我喜欢橘猫', enabled: true })
  await accept(send('今天去海边'))
  await finished()
  await run({ op: 'saveService', form: b.form })
  const idB = state().service
  assert.notEqual(idA, idB)
  const cmd = send('新问题')
  const { review } = await run(cmd)
  assert.ok(review)
  assert.equal(review.baseUrl, b.form.baseUrl)
  assert.equal(review.history[0].content, '今天去海边')
  assert.equal(review.memories[0].text, '我喜欢橘猫')
  // Cancellation sends no approval command to the main process.
  await run({ op: 'service', id: idA })
  assert.equal(state().lines.length, 2)
  assert.equal(b.requests.length, 0)
  await run({ op: 'service', id: idB })
  await run({ op: 'memory', text: '新的记忆', enabled: true })
  const stale = await run({ ...cmd, consent: { token: review.token, choice: 'include' } })
  assert.ok(stale.review)
  assert.notEqual(stale.review.token, review.token)
  assert.equal(b.requests.length, 0)
  await accept(cmd, 'new')
  await finished()
  assert.notEqual(state().room, firstRoom)
  assert.equal(b.requests[0].messages.length, 2)
  assert.equal(b.requests[0].messages[1].content, cmd.text)
  assert.doesNotMatch(JSON.stringify(b.requests), /橘猫|海边|新的记忆/)
  assert.equal(context(state()).memories.length, 0)
  await run({ op: 'room', id: firstRoom })
  assert.equal(state().lines.length, 2)
  await accept(send('带入旧上下文'))
  await finished()
  assert.equal(b.requests[1].messages.length, 4)
  assert.match(b.requests[1].messages[0].content, /橘猫/)
  assert.equal(b.requests[1].messages[1].content, '今天去海边')
})

test('流中忽略重复 Continue，停止后重试复用消息行，切角色与删除时丢弃迟到结果', async (t) => {
  const api = await localService(t)
  const h = fixture(t)
  const { state, run, send, accept, finished, streaming, restart } = h
  const [star, reviewer] = state().people
  const room = state().room
  await run({ op: 'saveService', form: api.form })
  await accept(send('继续'))
  const partial = await streaming()
  const retry = partial.lines[1].id
  await run(send('继续'))
  await run(send('继续'))
  await run({ op: 'stop' })
  assert.equal(state().lines[1].status, 'stopped')
  assert.equal(api.requests.length, 1)
  await accept(send('', retry))
  const retried = await finished()
  assert.equal(retried.lines.length, 2)
  assert.equal(retried.lines[1].id, retry)
  assert.deepEqual(api.requests[1], api.requests[0])
  await accept(send('私聊'))
  await streaming()
  const stale = send('过时请求')
  await run({ op: 'person', id: reviewer.id })
  assert.ok((await h.engine.run(stale)).error)
  await accept(send('新的消息'))
  const other = await finished()
  assert.equal(other.lines.length, 2)
  assert.equal(other.lines[0].content, '新的消息')
  assert.doesNotMatch(JSON.stringify(other.lines), /私聊/)
  await run({ op: 'person', id: star.id })
  const stopped = state().lines[3]
  assert.equal(stopped.status, 'stopped')
  assert.notEqual(stopped.content, other.lines[1].content)
  await accept(send('将被删除'))
  await streaming()
  await run({ op: 'deleteRoom', id: room })
  await accept(send('保留的会话'))
  await finished()
  restart()
  assert.notEqual(state().room, room)
  assert.equal(state().lines.length, 2)
  assert.equal(state().lines[0].content, '保留的会话')
  assert.deepEqual(h.engine.store.all('SELECT id FROM lines WHERE room=?', room), [])
  assert.deepEqual(h.engine.store.all('PRAGMA foreign_key_check'), [])
})

test('失败后更换模型重试，失败历史不重复、不转发部分结果，恢复崩溃中的会话', async (t) => {
  const api = await localService(t)
  const h = fixture(t)
  await h.run({ op: 'saveService', form: { ...api.form, model: 'cut' } })
  const id = h.state().service
  await h.accept(h.send('测试断流'))
  const bad = await h.until((s) => s.lines.at(-1)?.status === 'error')
  assert.match(bad.lines[1].error, /中断/)
  assert.equal(context(bad).history.length, 0)
  await h.run({ op: 'saveService', form: { ...api.form, id } })
  assert.equal(h.state().needsConsent, true)
  await h.accept(h.send('', bad.lines[1].id))
  assert.equal((await h.finished()).lines.length, 2)
  assert.equal(api.requests[1].messages.length, 2)
  assert.equal(api.requests[1].messages[1].content, '测试断流')
  h.engine.store.run("UPDATE lines SET status='stream' WHERE id=?", bad.lines[1].id)
  h.restart()
  assert.equal(h.state().lines[1].status, 'stopped')
})

test('探测只发送测试句；修改地址需确认并解绑旧密钥；日志、导出、状态和数据库无明文密钥', async (t) => {
  const key = randomUUID()
  const a = await localService(t, key),
    b = await localService(t)
  const h = fixture(t)
  const { state, run, send, accept, finished, restart } = h
  const logs: unknown[][] = []
  for (const method of ['log', 'warn', 'error', 'info', 'debug'] as const)
    t.mock.method(console, method, (...args: unknown[]) => {
      logs.push(args)
    })
  await run({ op: 'memory', text: '秘密记忆', enabled: true })
  await run({ op: 'probe', form: { ...a.form, key } })
  assert.equal(a.requests[0].messages.length, 1)
  assert.equal(a.requests[0].messages[0].role, 'user')
  assert.doesNotMatch(JSON.stringify(a.requests), /秘密记忆|星遥/)
  assert.equal(state().services.length, 1)
  await run({ op: 'saveService', form: { ...a.form, key } })
  const id = state().service
  assert.equal(state().services.at(-1)?.keyState, 'session')
  await accept(send('私聊内容'))
  await finished()
  assert.ok(a.auth.every(Boolean))
  assert.ok(!JSON.stringify(a.requests).includes(key))
  assert.ok(!JSON.stringify(state()).includes(key))
  const card = h.engine.store.export(state().person)
  assert.doesNotMatch(card, /秘密记忆|私聊内容|127\.0\.0\.1/)
  writeFileSync(join(h.dir, 'card.json'), card)
  assert.ok((await h.engine.run({ op: 'saveService', form: { ...b.form, id } })).error)
  assert.ok((await h.engine.run({ op: 'probe', form: { ...b.form, id } })).error)
  assert.equal(b.requests.length, 0)
  await run({ op: 'saveService', form: { ...b.form, id, changeAddress: true } })
  assert.equal(state().services.at(-1)?.keyState, 'none')
  assert.equal(state().needsConsent, true)
  await accept(send('另一服务'), 'new')
  await finished()
  assert.deepEqual(b.auth, [true])
  restart()
  for (const file of readdirSync(h.dir))
    assert.ok(!readFileSync(join(h.dir, file)).includes(key), '本地文件中出现测试密钥')
  assert.ok(!JSON.stringify(logs).includes(key))
  await run({ op: 'deleteService', id })
  assert.equal(state().service, 'demo')
  assert.equal(state().services.length, 1)
})

test('同名角色独立，恢复预设保留自定义修改，删除级联清除个人会话与记忆', async (t) => {
  const h = fixture(t)
  const { run, state, restart } = h
  const [star, reviewer] = state().people
  await run({ op: 'card', id: star.id, card: { ...star, greeting: '新的开场' } })
  await run({ op: 'memory', text: '仅原角色可见', enabled: true })
  await run({ op: 'card', card: parseCard(h.engine.store.export(star.id)) })
  const copy = state().person
  assert.notEqual(copy, star.id)
  assert.equal(state().memories.length, 0)
  assert.equal(state().lines.length, 0)
  await run({ op: 'deleteCard', id: reviewer.id })
  await run({ op: 'restore' })
  restart()
  assert.equal(state().people.filter((p) => p.name === star.name).length, 2)
  assert.equal(state().people.find((p) => p.id === star.id)?.greeting, '新的开场')
  assert.equal(state().people.find((p) => p.preset === 1)?.prompt, presets[1].prompt)
  await run({ op: 'deleteCard', id: star.id })
  assert.equal(state().person, copy)
  for (const table of ['memories', 'rooms'])
    assert.deepEqual(h.engine.store.all('SELECT id FROM ' + table + ' WHERE person=?', star.id), [])
  assert.deepEqual(h.engine.store.all('PRAGMA foreign_key_check'), [])
})

test('临时密钥丢失后不降级为免密发送，用户显式移除后才允许', async (t) => {
  const api = await localService(t)
  const h = fixture(t)
  await h.run({ op: 'saveService', form: { ...api.form, key: randomUUID() } })
  await h.accept(h.send('口令有效'))
  await h.finished()
  const id = h.state().service
  h.restart()
  assert.equal(h.state().services.at(-1)?.keyState, 'unavailable')
  const response = await h.engine.run(h.send('禁止免密自动重发'))
  assert.match(response.error!, /密钥不可用/)
  assert.equal(api.requests.length, 1)
  assert.equal(h.state().lines.length, 2)
  await h.run({ op: 'saveService', form: { ...api.form, id, key: '' } })
  await h.accept(h.send('允许免密'), 'new')
  await h.finished()
  assert.equal(api.requests.length, 2)
  assert.equal(api.auth.at(-1), true)
})

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { context, type Send, type Command } from '../src/shared/api'
import { Engine } from '../src/main/engine'
import { Store } from '../src/main/store'
import { Vault } from '../src/main/vault'
import { listModels } from '../src/main/models'
import { createMockServer, type MockRequest } from '../scripts/mock'

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'su7-history-'))
  const s = new Store(join(dir, 'test.sqlite'))
  const e = new Engine(
    s,
    new Vault(dir, {
      isEncryptionAvailable: () => false,
      getSelectedStorageBackend: () => 'basic_text',
      encryptString: () => assert.fail(),
      decryptString: () => assert.fail(),
    }),
  )
  t.after(() => {
    e.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const run = async (c: Command) => {
    const r = await e.run(c)
    assert.equal(r.error, undefined)
    return r
  }
  const send = (text: string, branch?: string): Send => ({
    op: 'send',
    text,
    branch,
    room: s.profile.room,
    service: s.profile.service,
  })
  function put(q: string, a: string, status = 'done') {
    const answer = s.begin(q)
    s.run('UPDATE lines SET content=?, status=? WHERE id=?', a, status, answer)
  }
  return { e, s, run, send, put }
}

test('长会话按 40 轮翻页，全文定位遵守角色隔离，条件字符作为字面值处理', async (t) => {
  const { e, s, run, put } = fixture(t)
  const person = s.profile.person,
    room = s.profile.room
  for (let i = 0; i < 126; i++) put('问题 ' + i, i === 38 ? 'Hello_RIVER % 进度' : '答复 ' + i)
  const latest = e.state()
  assert.equal(latest.earlier, 172)
  assert.equal(latest.lines.length, 80)
  assert.equal(latest.lines[0].content, '问题 86')
  const older = await run({ op: 'page', room, offset: 80 })
  assert.equal(older.page?.lines[0].content, '问题 46')
  assert.equal(older.page?.earlier, 92)
  await run({ op: 'mode', mode: '编程' })
  const result = await run({ op: 'search', person, query: '_river %' })
  assert.equal(result.hits?.length, 1)
  assert.equal(result.hits![0].mode, '陪伴')
  const id = result.hits![0].line!
  const jump = await run({ op: 'jump', person, room, line: id })
  assert.equal(jump.state.mode, '陪伴')
  assert.equal(jump.page?.offset, 160)
  assert(jump.page?.lines.find((l) => l.id === id))
  const other = e.state().people[1].id
  await run({ op: 'person', id: other })
  assert.deepEqual((await run({ op: 'search', person: other, query: 'RIVER' })).hits, [])
  assert((await e.run({ op: 'jump', person: other, room, line: id })).error)
  assert((await e.run({ op: 'page', room, offset: 0 })).error)
  assert((await e.run({ op: 'search', person, query: 'RIVER' })).error)
  assert.equal(s.profile.person, other)
})

test('连续失败跨页仍保留完整问答，旧问题分支不复制未来消息、记忆建议或累计关系', async (t) => {
  const { s, e, put, run, send } = fixture(t)
  const original = s.profile.room
  put('我喜欢看海', '知道了')
  put('A2', 'B2')
  const changed = e.state().lines.at(-2)!.id
  for (let i = 0; i < 44; i++) put('未来问题' + i, '错误残片', 'error')
  assert.deepEqual(
    context(e.state()).history.map((l) => l.content),
    ['我喜欢看海', '知道了', 'A2', 'B2'],
  )
  const unrelated = e.state().lines.at(-1)!.id
  assert((await e.run(send('篡改', unrelated))).error)
  const initial = e.state()
  const { state } = await run(send('换个问法', changed))
  assert.notEqual(state.room, original)
  assert.equal(state.lines.length, 4)
  assert.deepEqual(
    state.lines.slice(0, 3).map((l) => l.content),
    ['我喜欢看海', '知道了', '换个问法'],
  )
  assert.equal(state.bond.conversations, initial.bond.conversations)
  assert.equal(state.bond.candidates.length, initial.bond.candidates.length)
  await run({ op: 'stop' })
  const parent = await run({ op: 'room', id: original })
  assert.equal(parent.state.earlier, 12)
  assert.equal(s.all('SELECT 1 FROM lines WHERE id=?', changed).length, 1)
  assert.deepEqual(s.all('PRAGMA foreign_key_check'), [])
})

test('同地址多模型切换需重新预览，分支与实际发出的历史相同，新会话排除历史与记忆', async (t) => {
  const { s, e, put, run, send } = fixture(t)
  const requests: MockRequest[] = []
  const server = createMockServer((b) => requests.push(b))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const addr = server.address()
  assert(addr && typeof addr !== 'string')
  const form = {
    name: '测试',
    baseUrl: 'http://127.0.0.1:' + addr.port + '/v1',
    model: 'mock-chat',
    models: ['mock-chat', 'slow', 'mock-chat'],
  }
  assert((await run({ op: 'listModels', form })).models!.includes('slow'))
  await run({ op: 'saveService', form })
  const id = s.profile.service
  assert.deepEqual(e.state().services.at(-1)?.models, ['mock-chat', 'slow'])
  await run({ op: 'memory', text: '叫我 小七', enabled: true })
  put('讨论起点', '可以')
  put('旧问题', '原答复')
  const q = e.state().lines[2]
  put('未来消息', '未来回答')
  await run({ op: 'choose', id, model: 'slow' })
  assert((await e.run({ op: 'choose', id, model: 'other' })).error)
  const cmd = send('修订', q.id)
  const show = await run(cmd)
  assert.equal(show.review?.model, 'slow')
  assert.deepEqual(
    show.review?.history.map((l) => l.content),
    ['讨论起点', '可以'],
  )
  assert.equal(requests.length, 0)
  await run({ ...cmd, consent: { token: show.review!.token, choice: 'include' } })
  for (let i = 0; !requests.length && i < 100; i++) await wait(12)
  assert.equal(requests.length, 1)
  assert.equal(requests[0].model, 'slow')
  assert.equal(requests[0].messages[0].content, show.review?.system)
  assert.deepEqual(
    requests[0].messages.slice(1).map((m) => m.content),
    ['讨论起点', '可以', '修订'],
  )
  await run({ op: 'stop' })
  await run({ op: 'choose', id, model: 'mock-chat' })
  assert(e.state().needsConsent)
  const clean = send('独立问题')
  const { review } = await run(clean)
  await run({ ...clean, consent: { token: review!.token, choice: 'new' } })
  for (let i = 0; requests.length < 2 && i < 100; i++) await wait(12)
  assert.equal(requests[1].messages.length, 2)
  assert.doesNotMatch(JSON.stringify(requests[1]), /小七|讨论起点|未来/)
})

test('模型列表只发 GET，过滤密钥回显、重复 ID 和控制字符，拒绝重定向与超限正文', async (t) => {
  const key = randomUUID()
  const seen: string[] = []
  const host = createServer((req, res) => {
    seen.push(req.url!)
    assert.equal(req.method, 'GET')
    assert.equal(req.headers.authorization === 'Bearer ' + key, true)
    if (req.url?.startsWith('/redirect')) res.writeHead(301, { location: '/leak' }).end()
    else if (req.url?.startsWith('/large')) res.end('a'.repeat(1024 * 1024 + 1))
    else res.end(JSON.stringify({ data: ['model-X', 'model-X', key, 'bad\nkey', 3].map((id) => ({ id })) }))
  })
  host.listen(0, '127.0.0.1')
  await once(host, 'listening')
  t.after(() => {
    host.close()
    host.closeAllConnections()
  })
  const addr = host.address()
  assert(addr && typeof addr !== 'string')
  const url = 'http://127.0.0.1:' + addr.port
  const read = (path: string) => listModels(url + path, key, new AbortController().signal)
  assert.deepEqual(await read('/v1'), ['model-X'])
  await assert.rejects(read('/redirect'), /重定向/)
  await assert.rejects(read('/large'), /无法读取/)
  assert.deepEqual(seen, ['/v1/models', '/redirect/models', '/large/models'])
})

test('快捷键默认关闭，注册失败时不存为开启，映射与旋钮范围一同校验', async (t) => {
  const { e, s, run } = fixture(t)
  assert.equal(s.profile.shortcut, false)
  assert((await e.run({ op: 'shortcut', value: true })).error)
  assert.equal(s.profile.shortcut, false)
  const mapping = s.profile.mapping.slice()
  mapping[2] = 'ask'
  await run({ op: 'map', mapping, dial: 'room' })
  assert.equal(s.profile.dial, 'room')
  assert.equal(s.profile.mapping[2], 'ask')
  assert((await e.run({ op: 'map', mapping: mapping.slice(2), dial: 'person' })).error)
  assert.equal(s.profile.dial, 'room')
})

test('完成的回答不允许原地覆盖，必须走分支', async (t) => {
  const { s, e, put, send } = fixture(t)
  put('原提问', '原回答')
  const reply = e.state().lines[1].id
  const result = await e.run({ ...send(''), retry: reply })
  assert(result.error)
  assert.equal(result.state.lines[1].content, '原回答')
  assert.equal(s.rooms().length, 1)
})

test('摘选会话只带入指定问答和记忆，下一轮、编辑分支与源会话删除均保持隔离', async (t) => {
  const { e, s, run, send, put } = fixture(t)
  const bodies: MockRequest[] = []
  const server = createMockServer((b) => bodies.push(b))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const addr = server.address()
  assert(addr && typeof addr !== 'string')
  const original = s.profile.room
  put('无关话题', '这段保持私密')
  put('写一个小工具', '先画草图')
  put('请列出任务', '加入测试')
  await run({ op: 'memory', text: '叫我小风', enabled: true, pinned: true })
  await run({ op: 'memory', text: '偏好木色', enabled: true })
  await run({ op: 'bond', person: s.profile.person, action: 'settings', patch: { warmth: 5 } })
  await run({
    op: 'saveService',
    form: { name: '验证', model: 'mock-chat', baseUrl: 'http://127.0.0.1:' + addr.port + '/v1' },
  })
  const c = send('怎样开始？')
  const r = (await run(c)).review!
  assert.equal(r.history.length, 6)
  assert.match(r.preference, /相处偏好/)
  const selection = {
    turns: [r.history[4].id, r.history[2].id],
    memories: [r.memories[1].id],
    preference: false,
  }
  const accepted = await run({ ...c, consent: { choice: 'pick', token: r.token, selection } })
  const picked = accepted.state
  assert.equal(picked.rooms.length, 2)
  assert.equal(picked.rooms.find((room) => room.id === picked.room)?.parent, original)
  assert.equal(picked.rooms.find((room) => room.id === picked.room)?.omitMemory, 1)
  assert.equal(picked.bond.conversations, 3)
  assert.deepEqual(
    picked.lines.slice(0, 4).map((l) => l.content),
    ['写一个小工具', '先画草图', '请列出任务', '加入测试'],
  )
  for (let i = 0; i < 100 && !bodies.length; i++) await wait(12)
  assert.equal(bodies.length, 1)
  assert.match(bodies[0].messages[0].content, /偏好木色/)
  assert.doesNotMatch(JSON.stringify(bodies[0]), /无关话题|这段保持私密|叫我小风|相处偏好/)
  assert.deepEqual(
    bodies[0].messages.slice(1).map((m) => m.content),
    ['写一个小工具', '先画草图', '请列出任务', '加入测试', '怎样开始？'],
  )
  await run({ op: 'stop' })
  const next = send('继续')
  const voluntary = (await run({ ...next, inspect: true })).review!
  assert.equal(voluntary.memories.length, 0)
  assert.equal(bodies.length, 1)
  await run(next)
  for (let i = 0; i < 100 && bodies.length < 2; i++) await wait(12)
  assert.equal(bodies.length, 2)
  assert.doesNotMatch(JSON.stringify(bodies[1]), /偏好木色|叫我小风|这段保持私密|相处偏好/)
  await run({ op: 'stop' })
  const pivot = picked.lines[2].id
  const fork = (await run(send('把任务拆小', pivot))).state
  const active = fork.rooms.find((r) => r.id === fork.room)!
  assert.equal(active.source, pivot)
  assert.equal(active.parent, picked.room)
  assert.equal(active.omitMemory, 1)
  await run({ op: 'stop' })
  await run({ op: 'deleteRoom', id: original })
  assert.equal(e.state().rooms.find((r) => r.id === picked.room)?.parent, null)
  assert.equal(e.state().rooms.find((r) => r.id === fork.room)?.parent, picked.room)
  await run({ op: 'deleteRoom', id: picked.room })
  assert.equal(e.state().rooms[0].parent, null)
  assert.equal(e.state().lines[0].content, '写一个小工具')
  assert.deepEqual(s.all('PRAGMA foreign_key_check'), [])
})

test('逐次确认适用于继续、重试和编辑，拒绝伪造的选择、已失效的预览与重复轮次', async (t) => {
  const { e, s, run, send, put } = fixture(t)
  put('计划在这里', '规划如下')
  await run({ op: 'memory', enabled: true, text: '旧记忆' })
  await run({
    op: 'saveService',
    form: { name: '只读检查', model: 'mock-chat', baseUrl: 'http://127.0.0.1:1/v1' },
  })
  put('第二个问题', '部分片段', 'stopped')
  assert.equal(e.state().needsConsent, false)
  await run({ op: 'reviewAll', value: true })
  const c = send('继续')
  const r = (await run(c)).review!
  const q = r.history[0].id
  assert.equal(r.history.length, 2)
  assert((await run(send('修改第一个问题', q))).review)
  assert((await run({ ...c, text: '', retry: e.state().lines.at(-1)!.id })).review)
  for (const selection of [
    { turns: [q, q], memories: [], preference: false },
    { turns: [r.history[1].id], memories: [], preference: false },
    { turns: ['不属于这次的消息'], memories: [], preference: true },
    { turns: [], memories: ['未知记忆'], preference: false },
  ]) {
    const failed = await e.run({ ...c, consent: { token: r.token, choice: 'pick', selection } })
    assert(failed.error)
  }
  const selection = { turns: [q], memories: [r.memories[0].id], preference: true }
  await run({ op: 'deleteMemory', id: r.memories[0].id })
  const stale = await run({ ...c, consent: { token: r.token, choice: 'pick', selection } })
  assert(stale.review)
  assert.notEqual(stale.review.token, r.token)
  assert.deepEqual(stale.review.memories, [])
  assert.equal(stale.state.lines.length, 4)
  assert.equal(s.rooms().length, 1)
})

test('置顶不改变当前会话，角色和模式分别记住最后访问，删除时清理导航，并支持重启', async (t) => {
  const { e, s, run, put } = fixture(t)
  const person = s.profile.person,
    one = s.profile.room
  put('旧会话', '一')
  const two = (await run({ op: 'new' })).state.room
  put('置顶这个', '二')
  await run({ op: 'pin', id: two, value: true })
  await run({ op: 'room', id: one })
  const code = (await run({ op: 'mode', mode: '编程' })).state.room
  assert((await e.run({ op: 'pin', id: two, value: false })).error)
  await run({ op: 'mode', mode: '陪伴' })
  assert.equal(s.profile.room, one)
  assert.equal(s.rooms()[0].id, two)
  assert.equal(s.rooms()[0].pinned, 1)
  const other = e.state().people[1].id
  await run({ op: 'person', id: other })
  assert((await e.run({ op: 'pin', id: two, value: false })).error)
  await run({ op: 'person', id: person })
  assert.equal(s.profile.room, one)
  await run({ op: 'mode', mode: '编程' })
  assert.equal(s.profile.room, code)
  const [info] = s.all<{ file: string }>('PRAGMA database_list')
  const reopen = new Store(info.file)
  try {
    reopen.select(person, '陪伴')
    assert.equal(reopen.profile.room, one)
    assert.equal(reopen.rooms()[0].id, two)
  } finally {
    reopen.db.close()
  }
  await run({ op: 'deleteCard', id: person })
  assert.equal(s.all('SELECT * FROM room_pin').length, 0)
  assert.equal(s.all('SELECT * FROM last_visit WHERE person=?', person).length, 0)
  assert.deepEqual(s.all('PRAGMA foreign_key_check'), [])
})

test('本轮调整拒绝重复、稀疏、跨会话、回答和范围外的 ID，旧核对失效后不创建分支', async (t) => {
  const { e, s, run, send, put } = fixture(t)
  put('别处的问题', '另一条回答')
  const outside = e.state().lines[0].id
  await run({ op: 'new' })
  put('预算之外', '不应补位')
  put('留下这条', '这一轮完整')
  await run({ op: 'limit', limit: 1 })
  await run({ op: 'memory', text: '甲的称呼', enabled: true })
  await run({ op: 'memory', text: '关闭项', enabled: false })
  const c = { ...send('现在呢'), inspect: true }
  const r = (await run(c)).review!
  const q = r.history[0].id,
    m = r.memories[0].id
  const disabled = e.state().memories.find((x) => !x.enabled)!.id
  const ok = { turns: [q], memories: [m], preference: false }
  for (const invalid of [
    { turns: [outside] },
    { turns: [e.state().lines[0].id] },
    { turns: [q, q] },
    { turns: [r.history[1].id] },
    { memories: [disabled] },
    { memories: [m, m] },
    { memories: Array(1) },
    { memories: ['other'] },
    { preference: 'true' as unknown as boolean },
  ]) {
    const r2 = await e.run({
      ...c,
      consent: { choice: 'once', token: r.token, selection: { ...ok, ...invalid } },
    })
    assert.ok(r2.error)
    assert.equal(r2.sent, undefined)
    assert.equal(r2.state.lines.length, 4)
  }
  const original = s.profile.room
  put('新一轮', '新回答')
  const edit = { ...send('编辑内容', e.state().lines[4].id), inspect: true }
  const old = (await run(edit)).review!
  await run({ op: 'memory', id: m, text: '改过的称呼', enabled: true })
  const stale = await run({ ...edit, consent: { choice: 'once', token: old.token, selection: ok } })
  assert.ok(stale.review && !stale.sent)
  assert.notEqual(stale.review.token, old.token)
  assert.equal(stale.state.room, original)
  assert.equal(stale.state.rooms.length, 2)
  assert.deepEqual(s.all('SELECT * FROM retry_minimal'), [])
})

test('停止后重试保留最小范围保护，另开会话不会消除原回复的保护，删除会话后级联清理', async (t) => {
  const { s, run, send, put } = fixture(t)
  put('涉及隐私', '原文')
  const c = { ...send('请继续'), inspect: true }
  const r = (await run(c)).review!
  const consent = {
    token: r.token,
    choice: 'once' as const,
    selection: { turns: [], memories: [], preference: false },
  }
  const first = await run({ ...c, consent })
  const reply = first.state.lines.at(-1)!.id
  await run({ op: 'stop' })
  const retry = { ...send(''), retry: reply }
  const check = (await run(retry)).review!
  assert.ok(check.minimalOnRetry && check.omitOnRetry)
  assert.deepEqual(
    s.all<{ reply: string }>('SELECT * FROM retry_minimal').map((row) => ({ ...row })),
    [{ reply }],
  )
  const sent = await run({ ...retry, consent: { choice: 'new', token: check.token } })
  assert.notEqual(sent.state.room, c.room)
  await run({ op: 'stop' })
  await run({ op: 'room', id: c.room })
  assert.ok((await run(retry)).review?.minimalOnRetry)
  await run({ op: 'deleteRoom', id: c.room })
  assert.deepEqual(s.all('SELECT * FROM retry_minimal'), [])
  assert.deepEqual(s.all('SELECT * FROM retry_omission'), [])
  assert.deepEqual(s.all('PRAGMA foreign_key_check'), [])
})

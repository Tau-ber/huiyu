import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Store } from '../src/main/store'
import { Engine } from '../src/main/engine'
import { Vault } from '../src/main/vault'
import { context, type Command, type Send } from '../src/shared/api'
import { followUp } from '../src/shared/follow'

const fact = '我们一起在西湖边散步'
const subject = '聊聊西湖吧。'

async function setup(t: TestContext, follow = true) {
  const dir = mkdtempSync(join(tmpdir(), 'companion-follow-'))
  const requests: { role: string; content: string }[][] = []
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    requests.push(JSON.parse(body).messages)
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ choices: [{ message: { content: '已收到' } }] }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address()
  assert.ok(addr && typeof addr === 'object')
  const s = new Store(join(dir, 'test.sqlite'))
  const engine = new Engine(
    s,
    new Vault(dir, {
      isEncryptionAvailable: () => false,
      getSelectedStorageBackend: () => 'basic_text',
      encryptString: (): never => assert.fail(),
      decryptString: (): never => assert.fail(),
    }),
  )
  t.after(() => {
    engine.close()
    server.close()
    server.closeAllConnections()
    rmSync(dir, { recursive: true, force: true })
  })
  const { room, person } = s.profile
  const service = 'local'
  s.transaction(() => {
    s.run(
      "INSERT INTO services VALUES('local','本机测试',?,'mock-chat','revision')",
      'http://127.0.0.1:' + addr.port + '/v1',
    )
    s.run("UPDATE rooms SET auth='revision' WHERE id=?", room)
    s.profile.service = service
  })
  const state = () => engine.state()
  const run = async (c: Command, rejected = false) => {
    const r = await engine.run(c)
    if (rejected) assert.ok(r.error)
    else assert.equal(r.error, undefined)
    return r
  }
  const settings = { op: 'bond', action: 'settings', person } as const
  await run({ ...settings, patch: { selective: true, warmth: 4 } })
  const add = { op: 'memory', person, text: fact, category: '共同经历', enabled: true } as const
  await run(add)
  if (follow) await run({ op: 'follow', room, value: true })
  const id = state().memories[0].id
  const send = (text: string, extra?: Partial<Send>): Send => ({
    op: 'send',
    room: state().room,
    service,
    text,
    ...extra,
  })
  const done = async (text = subject, extra?: Partial<Send>) => {
    const r = await run(send(text, extra))
    assert.equal(r.review, undefined)
    for (let i = 0; i < 300 && state().lines.at(-1)?.status === 'stream'; i++) await sleep(10)
    const last = state().lines.at(-1)!
    assert.equal(last.status, 'done', last.error)
    return last.id
  }
  const use = async (reply: string) => (await run({ op: 'turnUse', room: state().room, reply })).use!
  return { s, run, state, room, person, requests, done, send, id, use, add, settings }
}

test('追问只接受完整短句，不把引文、换题、否定或复合命令当追问', () => {
  for (const q of ['那上次呢？', ' 继续！', '为什么呢', '换一个试试…', '然后呢?']) assert.ok(followUp(q))
  for (const q of [
    '“继续”',
    '继续学日语',
    '不用继续',
    '算了，换一个试试',
    '继续。\n聊聊航天',
    '为什么呢？别提上次',
    '继续' + ' '.repeat(49),
  ])
    assert.ok(!followUp(q))
})

test('接续默认关闭，打开不能追溯生效，连续两轮后只剩固定项', async (t) => {
  const { run, state, room, person, requests, done, use, id } = await setup(t, false)
  await run({ op: 'memory', person, text: '叫我 小禾', enabled: true })
  await done()
  await run({ op: 'follow', room, value: true })
  assert.equal(state().topic, undefined)
  const first = await use(await done())
  assert.ok(first.items.some((x) => x.kind === 'matching' && x.id === id))
  for (const question of ['那上次呢？', '继续']) {
    const next = await use(await done(question))
    assert.equal(next.count, 2)
    assert.ok(next.items.some((x) => x.id === id && x.kind === 'carried'))
    assert.ok(requests.at(-1)![0].content.includes(fact))
  }
  assert.equal(state().topic, undefined)
  const last = await use(await done('为什么'))
  assert.deepEqual(
    last.items.map((x) => x.kind),
    ['fixed'],
  )
  assert.ok(!requests.at(-1)![0].content.includes(fact))
})

test('关闭角色或会话记忆、零轮、退出按需模式及切换服务都会永久清除当前接续', async (t) => {
  const { state, room, done, run, settings } = await setup(t)
  const switches: [Command, Command][] = [
    [
      { op: 'pause', value: true },
      { op: 'pause', value: false },
    ],
    [
      { op: 'allowMemory', value: false },
      { op: 'allowMemory', value: true },
    ],
    [
      { op: 'limit', limit: 0 },
      { op: 'limit', limit: 4 },
    ],
    [
      { ...settings, patch: { selective: false } },
      { ...settings, patch: { selective: true } },
    ],
    [
      { op: 'follow', room, value: false },
      { op: 'follow', room, value: true },
    ],
    [
      { op: 'service', id: 'demo' },
      { op: 'service', id: 'local' },
    ],
  ]
  for (const [off, on] of switches) {
    await done()
    assert.ok(context(state(), false, '继续').carry)
    await run(off)
    await run(on)
    assert.equal(state().topic, undefined)
    assert.equal(context(state(), false, '继续').carry, undefined)
  }
})

test('多项命中与新话题不接续，历史问答不会被重新检索', async (t) => {
  const { state, run, done, add, use } = await setup(t)
  await done()
  await done('换个话题，解释一下光合作用。')
  assert.equal(state().topic, undefined)
  await run({ ...add, text: '我们在西湖边骑自行车' })
  const last = await done()
  assert.equal((await use(last)).count, 2)
  assert.equal(state().topic, undefined)
  assert.equal((await use(await done('继续'))).count, 0)
})

test('取消接续后过期核对不能发送，单次排除保留原会话与问答，下一轮恢复偏好', async (t) => {
  const { state, room, requests, done, send, run, use } = await setup(t)
  const reply = await done()
  const cmd = send('继续', { inspect: true })
  const before = (await run(cmd)).review!
  assert.ok(before.carry)
  await run({ op: 'dropTopic', room, reply })
  const { review } = await run({ ...cmd, consent: { choice: 'include', token: before.token } })
  assert.ok(review && review.token !== before.token && !review.carry)
  assert.equal(requests.length, 1)
  const inspected = (await run(send(subject, { inspect: true }))).review!
  const second = await done(subject, { consent: { choice: 'historyOnly', token: inspected.token } })
  const receipt = await use(second)
  assert.equal(state().room, room)
  assert.equal(state().topic, undefined)
  assert.deepEqual(receipt, { reply: second, turns: 1, preferences: false, count: 0, items: [] })
  assert.deepEqual(
    requests[1].map((m) => m.content),
    [inspected.base, subject, '已收到', subject],
  )
  await done()
  assert.match(requests[2][0].content, /温暖自然/)
  assert.ok(requests[2][0].content.includes(fact))
  await run({ op: 'dropTopic', room, reply }, true)
})

test('停用再开启、改写或删除记忆不会复活旧链接，记录只留数量和引用', async (t) => {
  const { s, run, done, state, id, use, add } = await setup(t)
  const edit = { ...add, id }
  const first = await done()
  assert.deepEqual(Object.keys(s.all<object>('SELECT * FROM turn_fact')[0]), ['reply', 'fact', 'kind'])
  await run({ ...edit, enabled: false })
  await run(edit)
  assert.equal(state().topic, undefined)
  assert.deepEqual((await use(first)).items, [])
  assert.equal((await use(first)).count, 1)
  const second = await done()
  await run({ ...edit, text: '我们在西湖边看过落日' })
  assert.equal(state().topic, undefined)
  assert.deepEqual((await use(second)).items, [])
  const third = await done()
  await run({ op: 'deleteMemory', id })
  assert.equal(state().topic, undefined)
  assert.deepEqual((await use(third)).items, [])
  assert.equal(s.all('SELECT * FROM turn_fact').length, 0)
})

test('从本轮带入停用前复查角色、会话和有效关联，拒绝错项与过期确认', async (t) => {
  const { run, state, room, person, done, use, id, add } = await setup(t)
  const reply = await done()
  const off = { op: 'disableTurnMemory', room, person, reply, id } as const
  const control = '我们一起在北海边散步'
  await run({ ...add, text: control })
  const other = state().memories.find((m) => m.text === control)!
  await run({ ...off, id: other.id }, true)
  await run({ ...off, room: '另一会话' }, true)
  await run({ ...off, person: '另一角色' }, true)
  await run({ ...off, reply: state().lines[0].id }, true)
  assert.ok(state().memories.every((m) => m.enabled))
  const r = await run(off)
  assert.deepEqual(r.use, await use(reply))
  assert.equal(r.use?.count, 1)
  assert.deepEqual(r.use?.items, [])
  assert.equal(state().topic, undefined)
  assert.deepEqual(
    state().memories.find((m) => m.id === other.id),
    other,
  )
  await run(off, true)
  await run({ ...add, id })
  await run(off, true)
  const later = await done()
  const updated = '我们一起在西湖边骑车'
  await run({ ...add, id, text: updated })
  await run({ ...off, reply: later }, true)
  const now = state().memories.find((m) => m.id === id)!
  assert.ok(now.enabled)
  assert.equal(now.text, updated)
})

test('其他角色和分支无法查原记录，删除原会话级联清理', async (t) => {
  const { s, run, done, state, room, person, requests } = await setup(t)
  const reply = await done()
  const read = { op: 'turnUse', room, reply } as const
  const branch = state().lines[0].id
  await run({ op: 'person', id: state().people.find((p) => p.id !== person)!.id })
  assert.equal(state().topic, undefined)
  await run(read, true)
  await run({ ...read, room: state().room }, true)
  await run({ op: 'follow', room, value: true }, true)
  await run({ op: 'person', id: person })
  await done('继续', { branch })
  assert.notEqual(state().room, room)
  assert.equal(state().topic, undefined)
  assert.ok(!requests[1][0].content.includes(fact))
  await run(read, true)
  await run({ ...read, room: state().room }, true)
  await run({ op: 'deleteRoom', id: room })
  assert.equal(s.all('SELECT * FROM turn_use WHERE reply=?', reply).length, 0)
  assert.equal(s.all('SELECT * FROM active_topic').length, 0)
  assert.equal(s.all('SELECT * FROM room_follow').length, 0)
  assert.deepEqual(s.all('PRAGMA foreign_key_check'), [])
})

test('停止与失败的轮次不会留下记录，重试不重复提问也不开启接续', async (t) => {
  const { s, run, room, done, state, send, use } = await setup(t)
  await run(send(subject))
  await run({ op: 'stop' })
  const reply = state().lines.at(-1)!.id
  assert.equal(state().lines.at(-1)!.status, 'stopped')
  await run({ op: 'turnUse', room, reply }, true)
  assert.equal(s.all('SELECT * FROM turn_use').length, 0)
  assert.equal(await done('', { retry: reply }), reply)
  assert.equal(state().lines.length, 2)
  assert.equal(state().topic, undefined)
  assert.equal((await use(reply)).count, 1)
  s.run("UPDATE lines SET status='error' WHERE id=?", reply)
  assert.equal(s.all('SELECT * FROM turn_use').length, 0)
})

test('首次单次排除不授权下一轮完整记忆，分支也要单独确认', async (t) => {
  const { s, room, state, requests, send, run, done } = await setup(t)
  s.run("UPDATE rooms SET auth='' WHERE id=?", room)
  const first = (await run(send(subject))).review!
  assert.ok(first)
  await done(subject, { consent: { choice: 'historyOnly', token: first.token } })
  assert.ok(state().needsConsent)
  const second = (await run(send(subject))).review!
  assert.ok(second && second.memories.length === 1)
  assert.equal(requests.length, 1)
  await done(subject, { consent: { choice: 'include', token: second.token } })
  assert.equal(state().needsConsent, false)
  const branch = state().lines.at(-2)!.id
  const third = (await run(send(subject, { branch, inspect: true }))).review!
  assert.ok(third.branch)
  await done(subject, { branch, consent: { choice: 'historyOnly', token: third.token } })
  assert.notEqual(state().room, room)
  assert.ok(state().needsConsent)
  assert.ok(!requests.at(-1)![0].content.includes(fact))
})

test('单次排除后停止，重试要核对，成功才清除排除标记', async (t) => {
  const { s, state, requests, send, run, done, use } = await setup(t)
  const first = (await run(send(subject, { inspect: true }))).review!
  await run(send(subject, { consent: { choice: 'historyOnly', token: first.token } }))
  await run({ op: 'stop' })
  const retry = state().lines.at(-1)!.id
  const r = await run(send('', { retry }))
  assert.ok(r.review?.omitOnRetry && !r.sent)
  await done('', { retry, consent: { choice: 'historyOnly', token: r.review.token } })
  assert.equal((await use(retry)).count, 0)
  assert.ok(!requests.at(-1)![0].content.includes(fact))
  assert.equal(s.all('SELECT * FROM retry_omission').length, 0)
  assert.equal(state().needsConsent, false)
})

test('称呼与置顶收窄后按匹配记录，历史接续不带回，重开旧开关恢复常带', async (t) => {
  const f = await setup(t)
  const { run, settings, person, done, use, requests, state } = f
  await run({ op: 'memory', person, category: '称呼', text: '叫我 小垚', enabled: true })
  await run({ op: 'memory', person, category: '喜好', text: '我喜欢乌龙茶', pinned: true, enabled: true })
  assert.equal((await use(await done())).items.filter((m) => m.kind === 'fixed').length, 2)
  assert.ok(state().topic)
  await run({ ...settings, patch: { nameOnDemand: true, pinOnDemand: true } })
  assert.equal(state().topic, undefined)
  const term = await done('你还记得怎么称呼我吗？')
  assert.match(requests.at(-1)![0].content, /小垚/)
  assert.doesNotMatch(requests.at(-1)![0].content, /乌龙茶/)
  assert.deepEqual(
    (await use(term)).items.map((m) => m.kind),
    ['matching'],
  )
  assert.equal(state().topic, undefined)
  await done('继续')
  assert.doesNotMatch(requests.at(-1)![0].content, /乌龙茶|小垚/)
  const tea = await done('我喜欢乌龙茶吗？')
  assert.deepEqual(
    (await use(tea)).items.map((m) => m.kind),
    ['matching'],
  )
  assert.equal(state().topic, undefined)
  await run({ ...settings, patch: { nameOnDemand: false, pinOnDemand: false } })
  assert.equal((await use(await done('继续'))).items.filter((m) => m.kind === 'fixed').length, 2)
})

test('按需开关拒绝非法类型、串角色和过期授权，系统提示与实际核对一致', async (t) => {
  const { run, settings, state, send, requests } = await setup(t)
  await run({
    op: 'memory',
    person: settings.person,
    text: '叫我 小沅',
    category: '称呼',
    pinned: true,
    enabled: true,
  })
  await run({ ...settings, patch: { nameOnDemand: 1 as unknown as boolean } }, true)
  await run({ ...settings, patch: { pinOnDemand: null as unknown as boolean } }, true)
  await run({ ...settings, person: state().people[1].id, patch: { pinOnDemand: true } }, true)
  await run({ op: 'reviewAll', value: true })
  const cmd = send('继续')
  const initial = await run(cmd)
  assert.ok(initial.review)
  await run({ ...settings, patch: { pinOnDemand: true } })
  const changed = await run({ ...cmd, consent: { choice: 'include', token: initial.review.token } })
  assert.ok(changed.review)
  assert.equal(requests.length, 0)
  assert.doesNotMatch(context(state(), false, '继续').system, /小沅/)
})

test('本轮去掉一条记忆和偏好，原会话不补位、不接续，下轮按原有规则发送', async (t) => {
  const { run, requests, state, send, done, room, use, add, id, s } = await setup(t)
  await run({ ...add, text: '称呼我小雨', category: '称呼' })
  await done()
  assert.equal(state().topic?.id, id)
  const inspect = (await run(send('为什么？', { inspect: true }))).review!
  assert.equal(inspect.carry, id)
  const consent = {
    choice: 'once' as const,
    token: inspect.token,
    selection: { turns: [], memories: [id], preference: false },
  }
  const reply = await done('为什么？', { consent })
  assert.equal(requests[1].length, 2)
  assert.match(requests[1][0].content, /西湖边/)
  assert.doesNotMatch(JSON.stringify(requests[1]), /小雨|相处偏好|聊聊西湖吧/)
  assert.equal(state().room, room)
  assert.equal(state().lines.length, 4)
  assert.equal(state().topic, undefined)
  assert.equal(state().needsConsent, false)
  assert.deepEqual(structuredClone(await use(reply)), {
    reply,
    turns: 0,
    preferences: false,
    count: 1,
    items: [{ id, kind: 'selected' }],
  })
  assert.deepEqual(s.all('SELECT * FROM retry_minimal'), [])
  await done('继续')
  assert.equal(requests[2].length, 6)
  assert.match(requests[2][0].content, /小雨/)
  assert.match(requests[2][0].content, /相处偏好/)
  assert.doesNotMatch(requests[2][0].content, /西湖边/)
})

test('首发、停止、再次停止和成功重试后，局部发送都不能授权当前服务的全部资料', async (t) => {
  const { s, room, run, send, done, state, requests } = await setup(t)
  s.run("UPDATE rooms SET auth='' WHERE id=?", room)
  const c = send(subject)
  const selection = { turns: [], memories: [], preference: true }
  const r = (await run(c)).review!
  await run({ ...c, consent: { choice: 'once', token: r.token, selection } })
  await run({ op: 'stop' })
  const reply = state().lines.at(-1)!.id
  const retry = send('', { retry: reply })
  for (let i = 0; i < 2; i++) {
    const review = (await run(retry)).review!
    assert.ok(review.minimalOnRetry)
    const consent = { choice: 'once' as const, token: review.token, selection }
    if (!i) {
      await run({ ...retry, consent })
      await run({ op: 'stop' })
    } else await done('', { retry: reply, consent })
    assert.equal(state().needsConsent, true)
  }
  assert.equal(state().lines.length, 2)
  assert.deepEqual(s.all('SELECT * FROM retry_omission'), [])
  assert.deepEqual(s.all('SELECT * FROM retry_minimal'), [])
  assert.doesNotMatch(requests.at(-1)![0].content, /西湖边/)
  assert.ok((await run(send('再来一轮'))).review)
})

test('撤回服务授权同时清空跨会话授权和话题，旧确认失效，保留原文与其他服务', async (t) => {
  const { s, run, send, state, requests, done, person } = await setup(t)
  await done()
  assert.ok(state().topic)
  const old = (await run(send('继续', { inspect: true }))).review!
  const before = state().lines
  s.run(
    "INSERT INTO services VALUES('other','第二个服务','http://localhost:8000/v1','model','otherRevision')",
  )
  for (const auth of ['revision', 'otherRevision']) {
    s.run("INSERT INTO rooms VALUES(?,?,'编程','另一个会话',0,?,0)", 'room-' + auth, person, auth)
  }
  const counts = () =>
    state()
      .services.filter((m) => m.id !== 'demo')
      .map((m) => m.sharedRooms)
  assert.deepEqual(counts(), [2, 1])
  for (const id of ['demo', 'missing']) await run({ op: 'revokeSharing', id }, true)
  assert.deepEqual(counts(), [2, 1])
  await run({ op: 'revokeSharing', id: 'local' })
  assert.deepEqual(counts(), [0, 1])
  assert.equal(state().topic, undefined)
  assert.deepEqual(state().lines, before)
  assert.equal(state().needsConsent, true)
  const same = await run(send('继续', { consent: { choice: 'include', token: old.token } }))
  assert.ok(same.review && !same.sent)
  assert.notEqual(old.token, same.review.token)
  assert.equal(requests.length, 1)
  await done('继续', { consent: { choice: 'include', token: same.review.token } })
  assert.deepEqual(counts(), [1, 1])
})

test('撤回中止本服务正在生成的回答，重试仍要确认，未使用的旧核对也会失效', async (t) => {
  const { s, run, send, state, requests } = await setup(t, false)
  const old = (await run(send(subject, { inspect: true }))).review!
  await run({ op: 'revokeSharing', id: 'local' })
  const again = await run(send(subject, { consent: { choice: 'include', token: old.token } }))
  assert.ok(again.review && !again.sent)
  assert.equal(requests.length, 0)
  assert.ok((await run(send(subject, { consent: { choice: 'include', token: again.review.token } }))).sent)
  s.run(
    "INSERT INTO services VALUES('other','第二个服务','http://localhost:8000/v1','model','otherRevision')",
  )
  await run({ op: 'revokeSharing', id: 'other' })
  assert.equal(state().lines.at(-1)?.status, 'stream')
  await run({ op: 'revokeSharing', id: 'local' })
  const last = state().lines.at(-1)!
  assert.equal(last.status, 'stopped')
  const retry = await run(send('', { retry: last.id }))
  assert.ok(retry.review && !retry.sent)
})

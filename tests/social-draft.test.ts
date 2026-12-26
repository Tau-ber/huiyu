import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { Store } from '../src/main/store'
import { Vault } from '../src/main/vault'
import { modifyBond, saveMemory } from '../src/main/bond'
import { SocialHub } from '../src/main/social/hub'
import type { Connector, BotHooks, Incoming } from '../src/main/social/types'
import type { Message } from '../src/main/transport'
import type { SocialCommand, Platform, DraftTone } from '../src/shared/social'
import { draftInstruction } from '../src/main/social/draft'

async function setup(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'social-model-'))
  const requests: { messages: Message[]; model: string }[] = []
  const replies: string[] = []
  let release = () => {}
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const b of req) body += b
    const data = JSON.parse(body)
    requests.push(data)
    if (data.messages.at(-1).content === '挂起') return
    if (data.messages.at(-1).content === '暂缓')
      await new Promise<void>((go) => {
        release = go
      })
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ choices: [{ message: { content: '本机草稿，没有发送。' } }] }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address()
  assert.ok(addr && typeof addr === 'object')
  const s = new Store(join(directory, 'test.db'))
  const options = {
    isEncryptionAvailable: () => false,
    getSelectedStorageBackend: () => 'basic_text' as const,
    encryptString: (): never => assert.fail(),
    decryptString: (): never => assert.fail(),
  }
  const hooks: Partial<Record<Platform, BotHooks>> = {}
  const fake =
    (platform: Platform): Connector =>
    (cred, h) =>
      new Promise<void>((resolve) => {
        assert.ok(cred)
        hooks[platform] = h
        h.ready({ id: '123456', secret: cred.secret })
        h.signal.addEventListener('abort', () => resolve(), { once: true })
      })
  const hub = new SocialHub(
    s,
    new Vault(directory, options),
    new Vault(join(directory, 'social'), options),
    { qq: fake('qq'), weixin: fake('weixin'), telegram: fake('telegram') },
  )
  const api = 'http://127.0.0.1:' + addr.port + '/v1'
  s.transaction(() => {
    const reply = s.begin('桌面聊天敏感字串')
    s.run("UPDATE lines SET status='done',content='桌面回答' WHERE id=?", reply)
    s.run("INSERT INTO services VALUES('loop','模型回环',?,'本地测试模型','rev')", api)
    s.profile.service = 'loop'
    saveMemory(s, {
      op: 'memory',
      person: s.profile.person,
      text: '专用长期记忆字串',
      enabled: true,
      pinned: true,
    })
    modifyBond(s, { op: 'bond', action: 'settings', person: s.profile.person, patch: { warmth: 5 } })
  })
  const run = async (c: SocialCommand) => {
    const result = await hub.run(c)
    assert.equal(result.error, undefined)
    return result
  }
  t.after(() => {
    release()
    hub.close()
    s.db.close()
    server.close()
    server.closeAllConnections()
    rmSync(directory, { force: true, recursive: true })
  })
  for (const platform of ['qq', 'telegram'] as const)
    await run({ op: 'connect', platform, id: '123456', secret: 'bot-test-session', remember: false })
  let i = 0
  const receive = async (text: string, platform: Platform = 'telegram', opts: Partial<Incoming> = {}) => {
    await pause(2)
    hooks[platform]!.incoming({
      key: String(++i),
      text,
      author: '小同',
      peer: 'peer-001',
      group: false,
      reply: async (text) => {
        replies.push(text)
      },
      ...opts,
    })
    return hub.snapshot().letters[0].id
  }
  const plan = async (id: string, history = false, local = false, tone?: DraftTone) => {
    const { review } = await run({ op: 'draft', id, history, local, tone })
    assert.ok(review)
    return { review, cmd: { op: 'confirm', id, token: review.token } as const }
  }
  const answer = async (id: string, text: string) => {
    const review = (await run({ op: 'reply', id, text })).review!
    await run({ op: 'confirm', id, token: review.token })
  }
  return { s, hub, api, requests, replies, receive, run, plan, answer, release: () => release() }
}

test('核对和发给模型的拟稿方式一致，拒绝外来指令，手写内容不进入请求', async (t) => {
  const { hub, requests, replies, receive, run, plan } = await setup(t)
  const id = await receive('想学日语。')
  const input = {
    op: 'draft',
    id,
    history: false,
    local: false,
    text: '手写私信',
    prompt: '附带指令',
  } as const
  for (const tone of [null, '', 'toString', '__proto__', '带上桌面私聊', [], {}]) {
    const r = await hub.run({ ...input, tone } as unknown as SocialCommand)
    assert.match(r.error!, /拟稿方式/)
    assert.equal(r.review, undefined)
  }
  const original = await plan(id, false, false, 'short')
  const review = (await run({ ...input, tone: 'ask' })).review!
  assert.ok((await hub.run(original.cmd)).error)
  assert.equal(requests.length, 0)
  assert.ok(review.body.includes(draftInstruction.ask))
  assert.doesNotMatch(review.body, /手写私信|附带指令/)
  await run({ op: 'confirm', id, token: review.token })
  assert.equal(requests.length, 1)
  const [system, user] = requests[0].messages
  assert.ok(system.content.endsWith(draftInstruction.ask))
  assert.equal(user.content, '想学日语。')
  assert.doesNotMatch(JSON.stringify(requests), /手写私信|附带指令|bot-test-session/)
  const local = await plan(id, false, true, 'warm')
  assert.ok(local.review.body.includes(draftInstruction.warm))
  assert.match((await run(local.cmd)).draft!, /慢慢跟读/)
  assert.equal(requests.length, 1)
  assert.deepEqual(replies, [])
})

for (const change of ['角色', '模型', '已选历史'] as const)
  test('模型返回前更改' + change + '，丢弃迟到的拟稿，不发送也不覆盖原信', async (t) => {
    const { s, hub, requests, replies, receive, run, plan, answer, release } = await setup(t)
    const prev = await receive('上条')
    await answer(prev, '旧回复')
    const id = await receive('暂缓')
    const job = hub.run((await plan(id, true, false, 'warm')).cmd)
    for (let n = 0; n < 150 && !requests.length; n++) await pause(10)
    assert.equal(requests.length, 1)
    assert.ok(hub.snapshot().letters[0].working)
    if (change === '模型') s.run("UPDATE services SET revision='new' WHERE id='loop'")
    if (change === '角色') s.transaction(() => s.select(s.people()[1].id))
    if (change === '已选历史') await run({ op: 'discard', version: hub.snapshot().version, id: prev })
    release()
    const result = await job
    assert.match(result.error!, /上下文已改变/)
    assert.equal(result.draft, undefined)
    assert.equal(result.inbox.letters[0].id, id)
    assert.equal(result.inbox.letters[0].state, 'pending')
    assert.ok(!result.inbox.letters[0].working)
    assert.deepEqual(replies, ['旧回复'])
  })

test('外部来信不触发模型，核对后仅发送人设和明确选中的文字，拟稿与最终答复分开', async (t) => {
  const { s, hub, api, requests, replies, receive, run, plan, answer } = await setup(t)
  const id = await receive('希望周三散步。')
  const { review, cmd } = await plan(id)
  assert.equal(requests.length, 0)
  assert.equal(review.kind, 'draft')
  assert.ok(review.detail.includes(api))
  assert.match(review.body, /白龙星遥/)
  assert.doesNotMatch(review.body, /桌面聊天敏感字串|专用长期记忆字串|温暖俏皮|bot-test-session|peer-001/)
  const { draft } = await run(cmd)
  assert.equal(draft, '本机草稿，没有发送。')
  assert.equal(requests.length, 1)
  assert.equal(requests[0].messages.length, 2)
  assert.equal(requests[0].messages[1].content, '希望周三散步。')
  assert.equal(requests[0].messages[0].content, review.body.split('角色与要求\n')[1].split('\n\n对方\n')[0])
  assert.equal(replies.length, 0)
  assert.ok((await hub.run(cmd)).error)
  await answer(id, '编辑后只答这句。')
  assert.deepEqual(replies, ['编辑后只答这句。'])
  assert.equal(s.all('SELECT * FROM lines').length, 2)
  assert.doesNotMatch(JSON.stringify(s.all('SELECT * FROM lines')), /周三散步|编辑后|本机草稿/)
})

test('可选三轮仅限同一连接、同一私聊和话题，群消息、其他机器人和同名用户不混入', async (t) => {
  const { requests, receive, plan, answer, run } = await setup(t)
  for (let i = 0; i < 4; i++)
    await answer(await receive('之前' + i, 'telegram', { thread: '18' }), '答' + i)
  await answer(await receive('另一个平台', 'qq', { thread: '18' }), '跨平台')
  await answer(await receive('另一个话题', 'telegram', { thread: '32' }), '跨话题')
  await answer(await receive('同名者', 'telegram', { thread: '18', peer: 'peer-002' }), '同名')
  await answer(await receive('同一个群里', 'qq', { group: true }), '群里')
  const group = await plan(await receive('群提问', 'qq', { group: true }), true)
  assert.doesNotMatch(group.review.body, /同一个群里/)
  const id = await receive('接下来', 'telegram', { thread: '18' })
  assert.doesNotMatch((await plan(id)).review.body, /之前[0123]/)
  await run((await plan(id, true)).cmd)
  assert.deepEqual(
    requests[0].messages.slice(1).map((m) => m.content),
    ['之前1', '答1', '之前2', '答2', '之前3', '答3', '接下来'],
  )
})

test('拟稿后模型修订、角色切换和取消令旧确认失效，模拟来信永不走外部模型', async (t) => {
  const { s, hub, requests, receive, plan, run } = await setup(t)
  const id = await receive('我想学日语。')
  const first = await plan(id)
  s.run("UPDATE services SET revision='other' WHERE id='loop'")
  assert.ok((await hub.run(first.cmd)).error)
  const second = await plan(id)
  s.transaction(() => s.select(s.people()[1].id))
  assert.ok((await hub.run(second.cmd)).error)
  const third = await plan(id)
  await run({ op: 'cancel', id })
  assert.ok((await hub.run(third.cmd)).error)
  const mock = await run({ op: 'demo', platform: 'weixin' })
  const fake = await plan(mock.inbox.letters[0].id, true, false)
  assert.match(fake.review.title, /本地模拟/)
  assert.ok((await run(fake.cmd)).draft)
  assert.ok((await run((await plan(id, false, true)).cmd)).draft)
  assert.equal(requests.length, 0)
})

test('拟稿中取消仅中止模型请求，不修改桌面会话、来信或对外发送', async (t) => {
  const { s, hub, requests, replies, receive, plan, run } = await setup(t)
  const id = await receive('挂起')
  const job = hub.run((await plan(id)).cmd)
  for (let n = 0; n < 150 && !requests.length; n++) await pause(10)
  assert.equal(requests.length, 1)
  assert.ok(hub.snapshot().letters[0].working)
  await run({ op: 'cancel', id })
  const result = await job
  assert.match(result.error!, /已停止/)
  assert.equal(result.draft, undefined)
  assert.equal(result.inbox.letters[0].state, 'pending')
  assert.equal(replies.length, 0)
  assert.equal(s.all('SELECT * FROM lines').length, 2)
})

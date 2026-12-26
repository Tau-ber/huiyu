import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setImmediate as tick } from 'node:timers/promises'
import { SocialHub } from '../src/main/social/hub'
import { qq } from '../src/main/social/qq'
import { type BotHooks, type Connector, type Incoming } from '../src/main/social/types'
import { Store } from '../src/main/store'
import { Vault } from '../src/main/vault'
import { inboxLimit, type Platform, type SocialCommand, type SocialCount } from '../src/shared/social'

const account = '10203040'
const secret = 'test-only-synthetic-secret'

function fixture(t: TestContext, realQQ?: Connector) {
  const dir = mkdtempSync(join(tmpdir(), 'su7-replay-'))
  const store = new Store(':memory:')
  const storage = {
    isEncryptionAvailable: () => false,
    getSelectedStorageBackend: () => 'basic_text' as const,
    encryptString: (): never => assert.fail(),
    decryptString: (): never => assert.fail(),
  }
  let link!: { hooks: BotHooks; fail: () => void }
  let robot = account
  const fake: Connector = (_, hooks) =>
    new Promise((resolve, reject) => {
      link = { hooks, fail: () => reject(new Error('连接中断')) }
      hooks.signal.addEventListener('abort', () => resolve(), { once: true })
      hooks.ready({ id: robot, secret })
    })
  const counts: SocialCount[] = []
  const sent: string[] = []
  const vault = new Vault(dir, storage)
  const start = () =>
    new SocialHub(
      store,
      vault,
      new Vault(join(dir, 'social'), storage),
      { qq: realQQ ?? fake, telegram: fake, weixin: fake },
      (c) => counts.push(c),
    )
  let hub = start()
  t.after(() => {
    hub.close()
    store.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const run = async (command: SocialCommand) => {
    const result = await hub.run(command)
    assert.equal(result.error, undefined)
    return result
  }
  const online = async (platform: Platform = 'qq', id = account) => {
    robot = id
    await run({ op: 'connect', platform, ...(platform === 'qq' ? { id } : {}), secret, remember: false })
    return link
  }
  const deliver = (key: string, more: Partial<Incoming> = {}) =>
    link.hooks.incoming({
      key,
      author: '小禾',
      peer: '私聊用户',
      group: false,
      text: '来信' + key,
      reply: async (text, signal) => {
        signal.throwIfAborted()
        sent.push(text)
      },
      ...more,
    })
  const preview = async (id = hub.snapshot().letters[0].id) => {
    const { review } = await run({ op: 'reply', id, text: '已核对' })
    assert.ok(review)
    return { op: 'confirm', token: review.token, id } as const
  }
  return {
    store,
    counts,
    sent,
    run,
    online,
    deliver,
    preview,
    read: () => hub.snapshot(),
    resume: () => hub.resume(),
    execute: (c: SocialCommand) => hub.run(c),
    restart: () => {
      hub.close()
      hub = start()
    },
  }
}

test('同一平台和机器人已回复的消息在清理、断开、移除凭据和重新连接后仍被拦截，重启后不留痕迹', async (t) => {
  const f = fixture(t)
  await f.online()
  f.deliver('opaque-key')
  const first = await f.preview()
  await f.run(first)
  await f.run({ op: 'clearDone', version: f.read().version, ids: [first.id] })
  f.deliver('opaque-key')
  assert.equal(f.read().replayed, 1)
  f.deliver('unanswered')
  const stale = await f.preview()
  await f.run({ op: 'disconnect', platform: 'qq' })
  assert.deepEqual(f.read().letters, [])
  await f.online()
  f.deliver('opaque-key')
  f.deliver('unanswered')
  assert.ok((await f.execute(stale)).error)
  assert.equal(f.read().replayed, 2)
  assert.equal(f.read().letters.length, 1)
  assert.notEqual(f.read().letters[0].id, stale.id)
  await f.run({ op: 'forget', platform: 'qq' })
  await f.online()
  f.deliver('opaque-key')
  assert.deepEqual(f.read().letters, [])
  assert.equal(f.read().replayed, 3)
  assert.deepEqual(f.sent, ['已核对'])
  f.restart()
  await f.online()
  f.deliver('opaque-key')
  assert.equal(f.read().letters.length, 1)
  assert.equal(f.read().replayed, 0)
  assert.deepEqual(f.sent, ['已核对'])
})

test('相同消息键按平台及 READY 的真实机器人 ID 隔离，微信与 Telegram 无需用户填写 ID', async (t) => {
  const f = fixture(t)
  for (const platform of ['qq', 'weixin', 'telegram'] as const) {
    await f.online(platform)
    f.deliver('same')
    assert.equal(f.read().letters.length, 1)
    await f.run(await f.preview())
    await f.run({ op: 'disconnect', platform })
    await f.online(platform, '20304050')
    f.deliver('same')
    assert.equal(f.read().letters.length, 1)
    await f.run({ op: 'disconnect', platform })
    await f.online(platform)
    f.deliver('same')
    assert.equal(f.read().letters.length, 0)
    await f.run({ op: 'disconnect', platform })
  }
  assert.equal(f.read().replayed, 3)
  assert.equal(f.sent.length, 3)
})

test('回执未知和发送中意外断线均先锁定原消息，旧连接的迟到回执不改变新收件箱', async (t) => {
  const f = fixture(t)
  const first = await f.online()
  let attempts = 0
  f.deliver('lost', {
    reply: async () => {
      attempts++
      throw new Error('连接超时')
    },
  })
  assert.ok((await f.execute(await f.preview())).error)
  assert.equal(f.read().letters[0].state, 'unknown')
  let arrive!: () => void
  f.deliver('in-flight', {
    reply: () =>
      new Promise((resolve) => {
        attempts++
        arrive = resolve
      }),
  })
  const sending = f.execute(await f.preview())
  first.fail()
  await tick()
  assert.ok(f.read().letters.every((r) => r.expired && r.state === 'unknown'))
  await f.run({
    op: 'connect',
    platform: 'qq',
    id: account,
    secret,
    remember: false,
    replaceIds: f.read().letters.map((r) => r.id),
  })
  for (const key of ['in-flight', 'lost']) f.deliver(key)
  assert.equal(f.read().replayed, 2)
  assert.equal(f.read().letters.length, 0)
  arrive()
  assert.ok((await sending).error)
  assert.equal(f.read().letters.length, 0)
  assert.equal(attempts, 2)
  assert.equal(f.sent.length, 0)
})

test('大量待处理来信轮换后仍拦截已发送记录，满箱拒收的未处理来信可再次投递', async (t) => {
  const f = fixture(t)
  await f.online()
  f.deliver('sent')
  await f.run(await f.preview())
  for (let i = 0; i < inboxLimit; i++) f.deliver('pending-' + i)
  assert.equal(f.read().letters.length, inboxLimit)
  assert.ok(f.read().letters.every((r) => r.state === 'pending'))
  f.deliver('overflow')
  assert.equal(f.read().discarded, 1)
  await f.run({ op: 'discard', version: f.read().version, id: f.read().letters[0].id })
  f.deliver('overflow')
  assert.equal(f.read().letters[0].text, '来信overflow')
  for (let i = 0; i < 2100; i++) {
    await f.run({ op: 'discard', version: f.read().version, id: f.read().letters[0].id })
    f.deliver('rotate-' + i)
  }
  await f.run({ op: 'discard', version: f.read().version, id: f.read().letters[0].id })
  f.deliver('sent')
  assert.equal(f.read().letters.length, inboxLimit - 1)
  assert.equal(f.read().replayed, 1)
})

test('QQ 时限按最早到期项刷新待处理数，过期拟稿确认失效，手动断开取消剩余计时', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() })
  const f = fixture(t)
  await f.online()
  const now = Date.now()
  f.deliver('late', { expiresAt: now + 3000 })
  f.deliver('soon', { expiresAt: now + 1000 })
  const { id } = f.read().letters[0]
  const draft = { op: 'draft', id, history: false, local: true } as const
  const { review } = await f.run(draft)
  t.mock.timers.tick(999)
  assert.equal(f.counts.at(-1)?.pending, 2)
  t.mock.timers.tick(1)
  assert.equal(f.counts.at(-1)?.pending, 1)
  assert.equal(f.read().letters[0].expired, true)
  assert.ok((await f.execute({ op: 'confirm', token: review!.token, id })).error)
  assert.ok((await f.execute(draft)).error)
  assert.ok((await f.execute({ op: 'reply', id, text: '不能回复' })).error)
  await f.run({ op: 'disconnect', platform: 'qq' })
  const n = f.counts.length
  t.mock.timers.tick(3000)
  assert.equal(f.counts.length, n)
  assert.equal(f.sent.length, 0)
})

test('休眠后定时器尚未执行，确认也会再次检查绝对时限', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const f = fixture(t)
  await f.online()
  f.deliver('expiring', { expiresAt: Date.now() + 60_000 })
  const token = await f.preview()
  t.mock.timers.tick(60_000)
  assert.ok((await f.execute(token)).error)
  assert.equal(f.read().letters[0].expired, true)
  assert.equal(f.counts.at(-1)?.pending, 0)
  assert.equal(f.sent.length, 0)
})

test('QQ 合成网关帧贯通收件箱，原时间控制群聊与私聊期限，平台超时回执与未知回执分开处理', async (t) => {
  const now = Date.now()
  t.mock.timers.enable({ apis: ['Date'], now })
  type Transport = NonNullable<Parameters<typeof qq>[2]>
  const socket: ReturnType<Transport['open']> = {
    onmessage: null,
    onerror: null,
    onclose: null,
    send() {},
    close() {},
  }
  const posts: string[] = []
  const f = fixture(t, (credential, hooks) =>
    qq(credential, hooks, {
      open: () => socket,
      async request(url) {
        if (url.endsWith('/app/getAppAccessToken'))
          return Response.json({ access_token: 'synthetic-token', expires_in: 7200 })
        if (url.endsWith('/gateway/bot')) return Response.json({ url: 'wss://api.bot.qq.com/websocket/' })
        posts.push(url)
        return Response.json({ code: 304103 })
      },
    }),
  )
  await f.run({ op: 'connect', platform: 'qq', remember: false, id: account, secret })
  await tick()
  assert.ok(socket.onmessage)
  const emit = (value: unknown) =>
    socket.onmessage!.call(
      socket as WebSocket,
      new MessageEvent('message', { data: JSON.stringify(value) }),
    )
  emit({ op: 10, d: { heartbeat_interval: 45_000 } })
  emit({ op: 0, t: 'READY', s: 1, d: { session_id: 'sample' } })
  const message = {
    id: 'opaque-id',
    author: { user_openid: 'USER01' },
    content: '合成来信',
    message_type: 0,
  }
  emit({
    op: 0,
    s: 2,
    t: 'C2C_MESSAGE_CREATE',
    d: { ...message, timestamp: new Date(now - 59 * 60_000).toISOString() },
  })
  emit({
    op: 0,
    s: 3,
    t: 'GROUP_AT_MESSAGE_CREATE',
    d: {
      ...message,
      group_openid: 'GROUP01',
      author: { member_openid: 'MEMBER01' },
      timestamp: new Date(now + 100_000).toISOString(),
    },
  })
  emit({
    op: 0,
    s: 4,
    t: 'C2C_MESSAGE_CREATE',
    d: { ...message, id: 'too-late', timestamp: new Date(now - 3_600_000).toISOString() },
  })
  const [old, group, dm] = f.read().letters
  assert.equal(old.expired, true)
  assert.equal(dm.expiresAt, now + 60_000)
  assert.equal(group.expiresAt, now + 3_600_000)
  assert.equal(f.counts.at(-1)?.pending, 2)
  assert.deepEqual(posts, [])
  const result = await f.execute(await f.preview(group.id))
  assert.match(result.error!, /时限/)
  assert.equal(result.inbox.letters[1].expired, true)
  assert.equal(result.inbox.letters[1].state, 'pending')
  assert.equal(f.counts.at(-1)?.pending, 1)
  assert.deepEqual(posts, ['https://api.bot.qq.com/v2/groups/GROUP01/messages'])
  assert.doesNotMatch(JSON.stringify(f.read()), /opaque-id|synthetic-token|synthetic-secret|stamp/)
})

test('QQ 截止时停止正在等待的模型请求，不保留草稿也不发送', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() })
  const f = fixture(t)
  f.store.run(
    "INSERT INTO services(id,name,baseUrl,model,revision) VALUES('local','本机','http://127.0.0.1:11434/v1','模拟','1')",
  )
  f.store.profile.service = 'local'
  let request: AbortSignal | undefined
  const fetch = t.mock.method(
    globalThis,
    'fetch',
    (_url: string, init: RequestInit) =>
      new Promise<Response>((_, reject) => {
        request = init.signal!
        request.addEventListener('abort', () => reject(new Error('已中止')), { once: true })
      }),
  )
  await f.online()
  f.deliver('busy', { expiresAt: Date.now() + 10_000 })
  const { id } = f.read().letters[0]
  const { review } = await f.run({ op: 'draft', id, local: false, history: false })
  assert.equal(fetch.mock.callCount(), 0)
  const pending = f.execute({ op: 'confirm', id, token: review!.token })
  assert.equal(fetch.mock.callCount(), 1)
  assert.equal(f.read().letters[0].working, true)
  t.mock.timers.tick(10_000)
  assert.ok(request?.aborted)
  const result = await pending
  assert.ok(result.error)
  assert.equal(result.draft, undefined)
  assert.equal(result.inbox.letters[0].working, false)
  assert.equal(result.inbox.letters[0].expired, true)
  assert.equal(f.sent.length, 0)
})

test('模拟收件箱满时明确拒绝第 61 封和新平台首封示例，保留原会话，腾出位置后可重试', async (t) => {
  const f = fixture(t)
  await f.run({ op: 'demo', platform: 'qq' })
  for (let i = 1; i < inboxLimit; i++) await f.run({ op: 'example', platform: 'qq', text: '待处理' + i })
  const before = f.read()
  assert.equal(before.letters.length, inboxLimit)
  const next = { op: 'example', platform: 'qq', actor: '阿远', text: '再试一封' } as const
  const refused = await f.execute(next)
  assert.match(refused.error!, /收件箱已满/)
  assert.deepEqual(refused.inbox.letters, before.letters)
  const other = await f.execute({ op: 'demo', platform: 'telegram' })
  assert.match(other.error!, /收件箱已满/)
  assert.deepEqual(other.inbox.links, before.links)
  assert.deepEqual(other.inbox.letters, before.letters)
  await f.run(await f.preview())
  const accepted = await f.run(next)
  assert.equal(accepted.inbox.letters.length, inboxLimit)
  assert.equal(accepted.inbox.letters[0].text, next.text)
  assert.equal(accepted.inbox.letters[0].author, next.actor)
  assert.equal(f.sent.length, 0)
})

test('三平台外部编号和正文相同，重连后不可复用旧清单，新清单只移出所选两封', async (t) => {
  const f = fixture(t)
  for (const platform of ['qq', 'weixin', 'telegram'] as const) {
    await f.online(platform)
    f.deliver('same')
  }
  const before = f.read()
  const [other, keep, qq] = before.letters
  assert.deepEqual(
    before.letters.map((m) => m.platform),
    ['telegram', 'weixin', 'qq'],
  )
  assert.equal(new Set(before.letters.map((m) => m.id)).size, 3)
  const batch = (version: number, id: string): SocialCommand => ({
    op: 'discardPending',
    version,
    ids: [other.id, id],
  })
  await f.run({ op: 'disconnect', platform: 'qq' })
  await f.online('qq')
  f.deliver('same')
  const refreshed = f.read()
  const next = refreshed.letters[0]
  assert.notEqual(next.id, qq.id)
  const notices = f.counts.length
  for (const cmd of [
    batch(before.version, qq.id),
    batch(refreshed.version, qq.id),
    batch(before.version, next.id),
  ]) {
    assert.ok((await f.execute(cmd)).error)
    assert.deepEqual(f.read(), refreshed)
  }
  assert.equal(f.counts.length, notices)
  const valid = batch(refreshed.version, next.id)
  const { inbox } = await f.run(valid)
  assert.deepEqual(inbox, { ...refreshed, version: refreshed.version + 1, letters: [keep] })
  assert.ok((await f.execute(valid)).error)
  assert.deepEqual(f.read(), inbox)
  assert.equal(f.counts.length, notices + 1)
  assert.deepEqual(f.sent, [])
})

test('同秒同文按收件顺序让位，满箱拒收可再投，已尝试的原信不占新位置', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const f = fixture(t)
  await f.online()
  const text = '明天见'
  const deliver = (key: string) => f.deliver(key, { text })
  f.deliver('a', {
    text,
    reply: async () => {
      throw new Error('没有回执')
    },
  })
  deliver('b')
  const [b, a] = f.read().letters
  assert.equal(a.at, b.at)
  assert.ok((await f.execute(await f.preview(a.id))).error)
  for (let i = 2; i < inboxLimit; i++) deliver('keep-' + i)
  const full = f.read()
  const kept = full.letters.slice(0, -2)
  deliver('retry')
  assert.deepEqual(f.read().letters, full.letters)
  assert.deepEqual(f.read().capacity, { rejected: 1, replaced: 0 })
  await f.run(await f.preview(b.id))
  await f.run({ op: 'reviewReply', id: a.id, checked: true, outcome: 'missing' })
  deliver('retry')
  const first = f.read().letters
  assert.equal(first[0].arrival, inboxLimit + 1)
  assert.deepEqual(first.slice(1), [...kept, { ...b, state: 'sent', answer: '已核对' }])
  deliver('a')
  assert.deepEqual(f.read().letters, first)
  deliver('next')
  deliver('b')
  deliver('retry')
  const box = f.read()
  assert.equal(box.letters[0].arrival, inboxLimit + 2)
  assert.deepEqual(box.letters.slice(1), [first[0], ...kept])
  const stats = box.links.find((l) => l.platform === 'qq')!.stats!
  assert.deepEqual([stats.received, stats.sent, stats.discarded, stats.replayed], [62, 1, 1, 2])
  assert.deepEqual([box.discarded, box.replayed], [1, 2])
  assert.deepEqual(box.capacity, { rejected: 1, replaced: 2 })
  const badge = f.counts.at(-1)!
  assert.deepEqual([badge.full, badge.pending, badge.unknown], [true, inboxLimit, 0])
  assert.deepEqual(f.sent, ['已核对'])
})

test('只有统计变化可沿用移出清单，真实收件、跨过期时刻和旧清单重用均拒绝', async (t) => {
  const now = Date.now()
  t.mock.timers.enable({ apis: ['Date'], now })
  const f = fixture(t)
  await f.online()
  f.deliver('deadline', { expiresAt: now + 60000 })
  f.deliver('first')
  f.deliver('second')
  const box = f.read()
  const [a, b] = box.letters
  const drop = (version: number, id: string): SocialCommand => ({
    op: 'discardPending',
    version,
    ids: [id],
  })
  f.deliver('bad', { text: '' })
  const ignored = f.read()
  assert.equal(ignored.version, box.version + 1)
  assert.equal(ignored.discarded, 1)
  assert.equal(ignored.capacity, undefined)
  for (const v of [box.version - 1, box.version + 0.5, ignored.version + 1])
    assert.ok((await f.execute(drop(v, a.id))).error)
  await f.run(drop(box.version, a.id))
  assert.ok((await f.execute(drop(ignored.version, b.id))).error)
  const previous = f.read().version
  f.deliver('new')
  assert.ok((await f.execute(drop(previous, b.id))).error)
  const latest = f.read().version
  t.mock.timers.setTime(now + 60000)
  f.deliver('bad', { text: '' })
  assert.ok((await f.execute(drop(latest, b.id))).error)
  assert.deepEqual(
    f.read().letters.map((l) => l.arrival),
    [4, 2, 1],
  )
  assert.ok(f.read().letters.at(-1)?.expired)
})

for (const wakeFirst of [true, false]) {
  test('满箱同刻到期，保护发送中和待核实 · ' + (wakeFirst ? '先唤醒' : '先投递'), async (t) => {
    const now = 1_800_000_000_000
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now })
    const expiresAt = now + 10000
    const f = fixture(t)
    await f.online()
    f.deliver('lost', {
      expiresAt,
      reply: async () => {
        throw Error('无回执')
      },
    })
    assert.ok((await f.execute(await f.preview())).error)
    let ack!: () => void
    f.deliver('busy', {
      expiresAt,
      reply: () =>
        new Promise<void>((done) => {
          ack = done
        }),
    })
    const result = f.run(await f.preview())
    f.deliver('first', { expiresAt })
    f.deliver('second', { expiresAt })
    const old = await f.preview()
    await f.online('weixin')
    f.deliver('keep')
    await f.online('telegram')
    for (let i = 5; i < inboxLimit; i++) f.deliver('keep-' + i)
    t.mock.timers.setTime(expiresAt - 1)
    f.deliver('retry')
    const before = f.read()
    const [second, , busy, lost] = before.letters.slice(-4)
    assert.deepEqual([busy.state, lost.state], ['sending', 'unknown'])
    assert.deepEqual(before.capacity, { rejected: 1, replaced: 0 })
    t.mock.timers.setTime(expiresAt)
    // No snapshot or badge read until the first external event has happened.
    if (wakeFirst) f.resume()
    f.deliver('retry')
    if (!wakeFirst) f.resume()
    const box = f.read()
    assert.deepEqual(box.capacity, { rejected: 1, replaced: 1 })
    assert.equal(box.letters[0].arrival, inboxLimit + 1)
    assert.deepEqual(box.letters.slice(1), [
      ...before.letters.slice(0, -4),
      { ...second, expired: true },
      busy,
      lost,
    ])
    const badge = f.counts.at(-1)!
    assert.deepEqual([badge.pending, badge.urgent, badge.unknown, badge.full], [57, 0, 1, false])
    assert.match((await f.execute(old)).error!, /确认已过期/)
    const clear = { op: 'clearDone', version: box.version } as const
    for (const row of [busy, lost]) {
      assert.ok((await f.execute({ ...clear, ids: [second.id, row.id] })).error)
      assert.deepEqual(f.read(), box)
    }
    await f.run({ ...clear, ids: [second.id] })
    ack()
    const final = (await result).inbox
    assert.deepEqual(
      final.letters.slice(-2).map((m) => m.state),
      ['sent', 'unknown'],
    )
    assert.deepEqual(final.letters.slice(0, -2), box.letters.slice(0, -3))
    assert.deepEqual(f.sent, [])
  })
}

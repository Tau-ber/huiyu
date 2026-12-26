import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setImmediate as tick } from 'node:timers/promises'
import { SocialHub } from '../src/main/social/hub'
import { ReplyExpired, type BotHooks, type Connector, type Incoming } from '../src/main/social/types'
import { Store } from '../src/main/store'
import { Vault } from '../src/main/vault'
import {
  inboxLimit,
  socialCount,
  replacementId,
  urgentWindow,
  type Platform,
  type SocialCommand,
  type SocialCount,
} from '../src/shared/social'

const account = '11112222'
const secret = 'synthetic-health-test'
const connect = { op: 'connect', platform: 'qq', id: account, secret, remember: false } as const
const drop = { op: 'demoDrop', platform: 'qq' } as const
const demo = { op: 'demo', platform: 'qq' } as const
const fixed = 1_800_000_000_000
function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'su7-connection-'))
  const db = new Store(':memory:')
  const storage = {
    isEncryptionAvailable: () => false,
    getSelectedStorageBackend: () => 'basic_text' as const,
    encryptString: (): never => assert.fail(),
    decryptString: (): never => assert.fail(),
  }
  const counts: SocialCount[] = []
  const links: {
    hooks: BotHooks
    fail: () => void
    ready: () => void
    deliver: (key: string, m?: Partial<Incoming>) => void
  }[] = []
  const fake: Connector = (credentials, hooks) =>
    new Promise((resolve, reject) => {
      assert.ok(credentials)
      hooks.signal.addEventListener('abort', () => resolve(), { once: true })
      links.push({
        hooks,
        ready: () => hooks.ready(credentials),
        fail: () => reject(Error('断线 ' + secret)),
        deliver: (key, m = {}) =>
          hooks.incoming({
            key,
            peer: 'USER42',
            text: '收到的消息正文',
            group: false,
            author: '模拟联系人',
            reply: async () => {},
            ...m,
          }),
      })
    })
  const unused: Connector = async () => assert.fail()
  const hub = new SocialHub(
    db,
    new Vault(dir, storage),
    new Vault(join(dir, 'social'), storage),
    { qq: fake, weixin: unused, telegram: unused },
    (c) => counts.push(c),
  )
  t.after(() => {
    hub.close()
    db.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const run = async (c: SocialCommand) => {
    const r = await hub.run(c)
    assert.equal(r.error, undefined)
    return r
  }
  const open = async (remember = false) => {
    await run({ ...connect, remember })
    const l = links.at(-1)!
    l.ready()
    return l
  }
  const read = () => hub.snapshot()
  const link = (p: Platform = 'qq') => read().links.find((l) => l.platform === p)!
  const prepare = async () => {
    const id = read().letters[0].id
    const { review } = await run({ op: 'reply', id, text: '已核对的回复正文' })
    return { op: 'confirm', id, token: review!.token } as const
  }
  return { hub, counts, links, run, open, read, link, prepare, badge: () => counts.at(-1)! }
}

test('连接诊断按真实阶段标记时间，仅统计成功入箱和受理回执，历史快照不回写', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: fixed })
  const f = fixture(t)
  assert.equal(f.link().stats, undefined)
  await f.run(connect)
  const l = f.links[0]
  const connecting = f.link().stats
  assert.deepEqual(connecting, { startedAt: fixed, received: 0, sent: 0, discarded: 0, replayed: 0 })
  l.deliver('too-early')
  t.mock.timers.tick(100)
  l.ready()
  t.mock.timers.tick(200)
  l.deliver('first')
  l.deliver('first')
  l.deliver('bad', { text: '' })
  const before = f.link().stats!
  assert.equal(before.received, 1)
  assert.equal(before.sent, 0)
  t.mock.timers.tick(500)
  await f.run(await f.prepare())
  l.deliver('first')
  await f.run({ op: 'clearDone', version: f.read().version, ids: [f.read().letters[0].id] })
  assert.deepEqual(f.link().stats, {
    startedAt: fixed,
    readyAt: fixed + 100,
    lastReceivedAt: fixed + 300,
    lastSentAt: fixed + 800,
    received: 1,
    sent: 1,
    discarded: 1,
    replayed: 1,
  })
  assert.equal(before.sent, 0)
  assert.equal(connecting.readyAt, undefined)
  assert.deepEqual(f.badge(), { ...socialCount(f.read()), changes: f.hub.badge().changes })
  assert.equal(f.badge().discarded, 1)
  t.mock.timers.tick(100)
  l.fail()
  await tick()
  assert.equal(f.link().stats!.failedAt, fixed + 900)
  assert.equal(f.badge().errors, 1)
  assert.doesNotMatch(
    JSON.stringify([f.link(), f.counts]),
    /USER42|模拟联系人|正文|11112222|synthetic-health/,
  )
  await f.run({ op: 'disconnect', platform: 'qq' })
  assert.equal(f.link().stats, undefined)
  assert.equal(f.badge().errors, 0)
})

test('模拟断线不会影响其他平台，真实连接、未连接、重复触发都不能演练', async (t) => {
  const f = fixture(t)
  assert.ok((await f.hub.run(drop)).error)
  await f.run(demo)
  await f.run(await f.prepare())
  await f.run({ op: 'example', platform: 'qq', text: '待回复' })
  await f.run({ op: 'demo', platform: 'weixin' })
  const other = f.link('weixin')
  const old = f.link().stats!
  assert.equal(old.readyAt, old.startedAt)
  assert.equal(old.received, 2)
  assert.equal(old.sent, 1)
  await f.run(drop)
  assert.equal(f.link().phase, 'error')
  assert.match(f.link().status, /模拟连接已中断/)
  assert.equal(f.badge().demo, 1)
  assert.equal(f.badge().pending, 1)
  assert.equal(f.badge().errors, 1)
  assert.ok((await f.hub.run(drop)).error)
  const ids = f
    .read()
    .letters.filter((m) => m.platform === 'qq')
    .map((m) => m.id)
  assert.equal(ids.length, 2)
  await f.run({ ...demo, replaceIds: ids.reverse() })
  assert.equal(f.link().stats!.received, 1)
  assert.equal(f.link().stats!.sent, 0)
  assert.deepEqual(f.link('weixin'), other)
  await f.run({ op: 'disconnect', platform: 'qq' })
  await f.run(connect)
  assert.ok((await f.hub.run(drop)).error)
  f.links[0].ready()
  assert.ok((await f.hub.run(drop)).error)
  assert.equal(f.link().phase, 'online')
  assert.equal(f.links[0].hooks.signal.aborted, false)
})

test('重连前必须逐项核对，拒绝过时、重复、他平台和缺失的清单，保留旧收件及凭据', async (t) => {
  const f = fixture(t)
  const l = await f.open(true)
  l.deliver('a')
  l.deliver('b')
  await f.run({ op: 'demo', platform: 'telegram' })
  l.fail()
  await tick()
  const before = f.read()
  const [other, b, a] = before.letters
  const restore = { op: 'restore', platform: 'qq' } as const
  for (const command of [restore, demo, connect]) {
    for (const replaceIds of [
      undefined,
      [],
      [a.id],
      [a.id, a.id],
      [a.id, other.id],
      [b.id, a.id, other.id],
    ]) {
      const result = await f.hub.run({ ...command, replaceIds })
      assert.match(result.error!, /核对/)
      assert.deepEqual(result.inbox, before)
      assert.equal(f.links.length, 1)
    }
  }
  await f.run({ op: 'discard', version: f.read().version, id: b.id })
  assert.ok((await f.hub.run({ ...restore, replaceIds: [a.id, b.id] })).error)
  assert.equal(f.links.length, 1)
  await f.run({ ...restore, replaceIds: [a.id] })
  f.links[1].ready()
  assert.equal(f.link().phase, 'online')
  assert.equal(f.link().stats!.received, 0)
  assert.deepEqual(f.read().letters, [other])
})
// The UI's "no receipt" switch skips the connector. Exercise the actual
// outstanding promise here with a local transport that can outlive its link.
for (const result of ['成功', '失败', '过期']) {
  test('同账号核实再重连，同文新信不继承旧尝试，迟到回执不生效 · ' + result, async (t) => {
    const f = fixture(t)
    await f.run({ op: 'demo', platform: 'weixin' })
    const other = f.read().letters[0]
    const old = await f.open()
    let release!: () => void
    let calls = 0
    old.deliver('prior', {
      reply: async () => {
        calls++
        await new Promise<void>((done) => {
          release = done
        })
        if (result === '失败') throw Error('旧连接返回失败')
        if (result === '过期') throw new ReplyExpired()
      },
    })
    const plan = await f.prepare()
    const inflight = f.hub.run(plan)
    assert.equal(f.read().letters[0].state, 'sending')
    old.fail()
    await tick()
    const lost = f.read().letters[0]
    assert.equal(lost.state, 'unknown')
    assert.equal(lost.attempt, '已核对的回复正文')
    const prior = { ...connect, replaceIds: [replacementId(lost)] }
    await f.run({ op: 'reviewReply', id: lost.id, checked: true, outcome: 'missing' })
    const verified = f.read()
    const notices = f.counts.length
    const rejected = await f.hub.run(prior)
    assert.match(rejected.error!, /重新确认/)
    assert.deepEqual(rejected.inbox, verified)
    assert.equal(f.counts.length, notices)
    assert.equal(f.links.length, 1)
    await f.run({ ...connect, replaceIds: [replacementId(verified.letters[0])] })
    const fresh = f.links[1]
    fresh.ready()
    fresh.deliver('prior')
    assert.equal(f.link().stats!.replayed, 1)
    assert.deepEqual(f.read().letters, [other])
    fresh.deliver('next', {
      reply: async () => {
        calls++
      },
    })
    const before = f.read()
    const current = before.letters[0]
    assert.notEqual(current.id, lost.id)
    assert.equal(current.text, lost.text)
    assert.equal(current.state, 'pending')
    assert.equal(current.attempt, undefined)
    assert.equal(current.outcome, undefined)
    assert.equal(f.link().stats!.sent, 0)
    const n = f.counts.length
    const nextPlan = await f.prepare()
    release()
    assert.ok((await inflight).error)
    old.deliver('obsolete')
    assert.ok((await f.hub.run(plan)).error)
    assert.deepEqual(f.read(), before)
    assert.equal(f.counts.length, n)
    assert.equal(calls, 1)
    await f.run(nextPlan)
    assert.ok((await f.hub.run(nextPlan)).error)
    assert.equal(calls, 2)
    assert.equal(f.link().stats!.sent, 1)
    assert.deepEqual(f.read().letters[1], other)
  })
}

test('回执到达前断线，提醒待核实，迟到的旧账号事件与回执均不污染新连接', async (t) => {
  const f = fixture(t)
  const old = await f.open()
  let finish!: () => void
  old.deliver('uncertain', {
    reply: () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  })
  const prepared = await f.prepare()
  const sending = f.hub.run(prepared)
  assert.equal(f.badge().unknown, 0)
  old.fail()
  await tick()
  assert.equal(f.badge().unknown, 1)
  assert.equal(f.link().stats!.sent, 0)
  assert.equal(f.link().stats!.lastSentAt, undefined)
  assert.ok((await f.hub.run(connect)).error)
  await f.run({ ...connect, id: '33334444', replaceIds: [prepared.id] })
  const fresh = f.links[1]
  fresh.ready()
  fresh.deliver('uncertain')
  const next = f.read()
  assert.equal(f.link().stats!.received, 1)
  assert.equal(f.badge().unknown, 0)
  old.deliver('late')
  old.hooks.status('旧连接')
  old.ready()
  finish()
  assert.ok((await sending).error)
  assert.deepEqual(f.read(), next)
  assert.equal(f.link().stats!.sent, 0)
})
test('不打开面板也会在剩十分钟及到期时发送最新计数，多个计时器顺序稳定', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: fixed })
  const f = fixture(t)
  const l = await f.open()
  l.deliver('first', { expiresAt: fixed + urgentWindow + 2000 })
  l.deliver('second', { expiresAt: fixed + urgentWindow + 4000 })
  assert.equal(f.badge().urgent, 0)
  const n = f.counts.length
  t.mock.timers.tick(1999)
  assert.equal(f.counts.length, n)
  t.mock.timers.tick(1)
  assert.equal(f.badge().urgent, 1)
  t.mock.timers.tick(2000)
  assert.equal(f.badge().urgent, 2)
  t.mock.timers.tick(urgentWindow - 2000)
  assert.equal(f.badge().pending, 1)
  assert.equal(f.badge().urgent, 1)
  t.mock.timers.tick(2000)
  assert.equal(f.badge().pending, 0)
  assert.equal(f.badge().urgent, 0)
  assert.equal(f.counts.length, n + 4)
})
test('休眠后重新进入提醒窗口，回复或断开取消定时，无离线残留提醒', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: fixed })
  const f = fixture(t)
  await f.run(demo)
  t.mock.timers.setTime(fixed + 55 * 60_000)
  f.hub.resume()
  assert.equal(f.badge().urgent, 1)
  await f.run(await f.prepare())
  assert.equal(f.badge().urgent, 0)
  const n = f.counts.length
  t.mock.timers.tick(600_000)
  assert.equal(f.counts.length, n)
  await f.run({ op: 'example', platform: 'qq', text: '另一封' })
  await f.run(drop)
  assert.equal(f.badge().pending, 0)
  const afterDrop = f.counts.length
  t.mock.timers.tick(3600_000)
  assert.equal(f.counts.length, afterDrop)
})
test('满箱按可替换空间判断，待核实和发送中受保护，失效后自动腾位', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: fixed })
  const f = fixture(t)
  const l = await f.open()
  let fail!: () => void
  l.deliver('first', {
    reply: () =>
      new Promise((_, reject) => {
        fail = () => reject(Error('超时'))
      }),
  })
  const prepared = await f.prepare()
  for (let i = 1; i < inboxLimit; i++) l.deliver(String(i), i === 1 ? { expiresAt: fixed + 1000 } : {})
  assert.equal(f.badge().full, true)
  const attempted = f.hub.run(prepared)
  assert.equal(f.badge().full, true)
  assert.equal(f.badge().pending, inboxLimit - 1)
  fail()
  assert.ok((await attempted).error)
  assert.equal(f.badge().full, true)
  assert.equal(f.badge().unknown, 1)
  l.deliver('too-many')
  assert.equal(f.link().stats!.discarded, 1)
  t.mock.timers.tick(1000)
  assert.equal(f.badge().full, false)
  assert.equal(f.read().letters.length, inboxLimit)
  l.deliver('too-many')
  assert.equal(f.badge().full, true)
  assert.equal(f.link().stats!.received, inboxLimit + 1)
  assert.deepEqual(f.badge(), { ...socialCount(f.read()), changes: f.hub.badge().changes })
  await f.run(await f.prepare())
  assert.equal(f.read().letters.length, inboxLimit)
  assert.equal(f.badge().full, false)
  assert.equal(f.badge().unknown, 1)
})

test('回拨越过临期起点会产生新版本，同一批来信在窗口内唤醒不改变提醒归属', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: fixed })
  const f = fixture(t)
  const link = await f.open()
  const at = fixed + 30000
  link.deliver('first', { expiresAt: at + urgentWindow })
  link.deliver('later', { expiresAt: at + 2 * urgentWindow })
  t.mock.timers.setTime(at)
  const first = f.hub.badge()
  assert.equal(first.urgent, 1)
  t.mock.timers.setTime(at - 1)
  const early = f.hub.badge()
  assert.equal(early.version, first.version + 1)
  assert.equal(early.urgent, 0)
  assert.deepEqual(early, f.badge())
  t.mock.timers.setTime(at)
  const again = f.hub.badge()
  assert.equal(again.urgent, 1)
  const changes = again.changes!
  f.hub.resume()
  await f.run({ op: 'demo', platform: 'weixin' })
  assert.deepEqual(f.hub.badge().changes!.qq, changes.qq)
  assert.notEqual(f.badge().changes!.weixin.pending, changes.weixin.pending)
  t.mock.timers.setTime(at + urgentWindow)
  const second = f.hub.badge()
  assert.equal(second.urgent, 1)
  assert.ok(second.changes!.qq.soon > changes.qq.soon)
  assert.equal(second.changes!.qq.unknown, changes.qq.unknown)
  for (const letter of f.read().letters) assert.ok(!JSON.stringify(second).includes(letter.id))
  t.mock.timers.setTime(at - 1)
  assert.equal(f.hub.badge().byPlatform!.qq.pending, 1)
  assert.equal(f.hub.badge().urgent, 0)
})

test('恢复时只额外给出计数有效区间，临期起点包含在内，到期时刻不含在内', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: fixed })
  const f = fixture(t)
  const l = await f.open()
  assert.deepEqual(f.hub.windowBadge(), f.badge())
  const start = fixed + 1000
  const end = start + urgentWindow
  l.deliver('first', { expiresAt: end })
  l.deliver('second', { expiresAt: end + 1 })
  assert.deepEqual(f.hub.windowBadge(), { ...f.badge(), validUntil: start })
  t.mock.timers.setTime(start)
  assert.deepEqual(f.hub.windowBadge(), { ...f.badge(), validFrom: start, validUntil: start + 1 })
  t.mock.timers.setTime(start + 1)
  assert.deepEqual(f.hub.windowBadge(), { ...f.badge(), validFrom: start + 1, validUntil: end })
  t.mock.timers.setTime(start - 1)
  assert.deepEqual(f.hub.windowBadge(), { ...f.badge(), validUntil: start })
  t.mock.timers.setTime(end)
  assert.deepEqual(f.hub.windowBadge(), { ...f.badge(), validFrom: start + 1, validUntil: end + 1 })
  t.mock.timers.setTime(end + 1)
  assert.deepEqual(f.hub.windowBadge(), f.badge())
  assert.equal(f.badge().pending, 0)
})

test('读取角标不会用同一版本给出两种到期计数', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: fixed })
  const f = fixture(t)
  const l = await f.open()
  const deadline = fixed + 1000
  l.deliver('boundary', { expiresAt: deadline })
  const last = f.badge()
  assert.equal(last.urgent, 1)
  let reads = 0
  t.mock.method(Date, 'now', () => (reads++ === 0 ? deadline - 1 : deadline))
  const before = f.hub.badge()
  assert.deepEqual(before, last)
  const after = f.hub.badge()
  assert.deepEqual(after, f.badge())
  assert.equal(after.version, last.version + 1)
  assert.deepEqual([after.pending, after.urgent], [0, 0])
})

test('唤醒时两封同时到期，下一封晚一毫秒，旧确认不能发送或波及待核实项', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: fixed })
  const f = fixture(t)
  await f.run({ op: 'demo', platform: 'weixin' })
  const l = await f.open()
  const deadline = fixed + 30000
  l.deliver('uncertain', {
    expiresAt: deadline,
    reply: async () => {
      throw Error('模拟无回执')
    },
  })
  assert.ok((await f.hub.run(await f.prepare())).error)
  assert.equal(f.read().letters[0].state, 'unknown')
  const keep = f.read().letters
  let calls = 0
  for (const n of [1, 2, 3])
    l.deliver('group-' + n, {
      group: true,
      expiresAt: n === 1 ? deadline + 1 : deadline,
      reply: async () => {
        calls++
      },
    })
  t.mock.timers.setTime(deadline - 1)
  const old = await f.prepare()
  const tally = () => [f.badge().pending, f.badge().urgent, f.badge().unknown]
  assert.deepEqual(tally(), [4, 3, 1])
  const n = f.counts.length
  t.mock.timers.setTime(deadline)
  f.hub.resume()
  assert.equal(f.counts.length, n + 1)
  assert.deepEqual(tally(), [2, 1, 1])
  assert.deepEqual(
    f.read().letters.map((l) => !!l.expired),
    [true, true, false, false, false],
  )
  const at = f.read()
  assert.match((await f.hub.run(old)).error!, /确认已过期/)
  assert.deepEqual(f.read(), at)
  t.mock.timers.tick(1)
  assert.deepEqual(tally(), [1, 0, 1])
  assert.equal(f.counts.length, n + 2)
  assert.deepEqual(f.read().letters.slice(3), keep)
  assert.equal(calls, 0)
})

for (const success of [true, false]) {
  test('截止前一毫秒已发出，过期后回执只处理一次 · ' + (success ? '受理' : '无回执'), async (t) => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: fixed })
    const f = fixture(t)
    const l = await f.open()
    let release!: () => void
    let calls = 0
    const deadline = fixed + 30000
    l.deliver('inflight', {
      expiresAt: deadline,
      reply: async () => {
        calls++
        await new Promise<void>((done) => {
          release = done
        })
        if (!success) throw Error('模拟无回执')
      },
    })
    const plan = await f.prepare()
    t.mock.timers.setTime(deadline - 1)
    const result = f.hub.run(plan)
    assert.equal(f.read().letters[0].state, 'sending')
    t.mock.timers.setTime(deadline)
    f.hub.resume()
    assert.equal(f.read().letters[0].state, 'sending')
    assert.deepEqual([f.badge().pending, f.badge().urgent, f.badge().unknown], [0, 0, 0])
    t.mock.timers.tick(1)
    release()
    assert.equal(!!(await result).error, !success)
    const row = f.read().letters[0]
    assert.equal(row.state, success ? 'sent' : 'unknown')
    assert.equal(row.expired, undefined)
    assert.ok((await f.hub.run(plan)).error)
    assert.equal(calls, 1)
    if (!success) {
      assert.equal(row.attemptedAt, deadline - 1)
      assert.equal(row.attempt, '已核对的回复正文')
      assert.equal(f.badge().unknown, 1)
      await f.run({ op: 'reviewReply', id: row.id, outcome: 'missing', checked: true })
      assert.equal(f.read().letters[0].state, 'reviewed')
      assert.equal(f.badge().unknown, 0)
    }
    assert.equal(f.link().stats!.sent, success ? 1 : 0)
  })
}

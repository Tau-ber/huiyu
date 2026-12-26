import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, rmSync } from 'node:fs'
import { setImmediate as tick } from 'node:timers/promises'
import { SocialHub } from '../src/main/social/hub'
import { ReplyExpired, type BotHooks, type Connector, type Incoming } from '../src/main/social/types'
import { Store } from '../src/main/store'
import { Vault } from '../src/main/vault'
import {
  inboxLimit,
  replacementId,
  type Platform,
  type ReviewOutcome,
  type SocialCommand,
  type SocialCount,
} from '../src/shared/social'
import { defaults, resultList, canClear } from '../src/shared/inbox'

const platform = 'qq'
const start = {
  op: 'connect',
  platform,
  id: '77771111',
  secret: 'synthetic-review-only',
  remember: false,
} as const
const demo = { op: 'demo', platform } as const
const message = '核对这段回复文字'
const resolve = (id: string, outcome: ReviewOutcome = 'seen') =>
  ({ op: 'reviewReply', id, checked: true, outcome }) as const
const discardPending = (version: number, ...ids: string[]) =>
  ({ op: 'discardPending', version, ids }) as const
const fail = async () => {
  throw Error('未收到平台确认。')
}

function fixture(t: TestContext) {
  const folder = mkdtempSync(join(tmpdir(), 'su7-review-'))
  const db = new Store(':memory:')
  const storage = {
    isEncryptionAvailable: () => false,
    getSelectedStorageBackend: () => 'basic_text' as const,
    encryptString: (): never => assert.fail(),
    decryptString: (): never => assert.fail(),
  }
  let current!: BotHooks
  let drop!: () => void
  let calls = 0
  const counts: SocialCount[] = []
  const connect: Connector = (cred, hooks) =>
    new Promise((done, reject) => {
      current = hooks
      hooks.signal.addEventListener('abort', () => done(), { once: true })
      drop = () => reject(Error('连接中断。'))
      hooks.ready(cred!)
    })
  const never: Connector = async () => assert.fail()
  const hub = new SocialHub(
    db,
    new Vault(folder, storage),
    new Vault(join(folder, 'social'), storage),
    { qq: connect, weixin: never, telegram: never },
    (value) => counts.push(value),
  )
  t.after(() => {
    hub.close()
    db.db.close()
    rmSync(folder, { recursive: true, force: true })
  })
  const run = async (c: SocialCommand) => {
    const r = await hub.run(c)
    assert.equal(r.error, undefined)
    return r
  }
  const reject = async (c: SocialCommand) => {
    const r = await hub.run(c)
    assert.ok(r.error, c.op + ' should be rejected')
    return r
  }
  const read = () => hub.snapshot()
  const receive = (key: string, reply: Incoming['reply'] = fail) => {
    current.incoming({
      key,
      author: '小云',
      peer: 'peer-321',
      group: false,
      text: '来信正文' + key,
      reply: async (text, signal) => {
        calls++
        return reply(text, signal)
      },
    })
    return read().letters[0]?.id
  }
  const plan = async (id: string, simulateUnknown?: boolean) => {
    const r = await run({ op: 'reply', id, text: message, simulateUnknown })
    return { op: 'confirm', id, token: r.review!.token } as const
  }
  return {
    db,
    run,
    reject,
    read,
    plan,
    receive,
    counts,
    badge: () => counts.at(-1)!,
    calls: () => calls,
    drop: async () => {
      drop()
      await tick()
    },
  }
}

test('无回执模拟仅限本地，仍需核对回复，取消和替换确认不会改变收件状态', async (t) => {
  const f = fixture(t)
  await f.run(start)
  const id = f.receive('真实入口')
  await f.reject({ op: 'reply', id, text: message, simulateUnknown: true })
  assert.equal(f.calls(), 0)
  await f.run({ op: 'disconnect', platform })
  for (const p of ['qq', 'weixin', 'telegram'] as Platform[]) {
    const m = (await f.run({ op: 'demo', platform: p })).inbox.letters[0]
    const first = await f.plan(m.id, true)
    await f.run({ op: 'cancel', id: m.id })
    await f.reject(first)
    const old = await f.plan(m.id)
    const command = await f.plan(m.id, true)
    await f.reject(old)
    await f.reject(resolve(m.id))
    const r = await f.run(command)
    assert.equal(r.inbox.letters[0].state, 'unknown')
    assert.equal(r.inbox.letters[0].attempt, message)
    await f.reject(command)
    await f.reject({ op: 'reply', id: m.id, text: '再来一次' })
  }
  assert.equal(f.badge().unknown, 3)
  assert.equal(f.calls(), 0)
  assert.ok(f.read().links.every((l) => l.stats?.sent === 0))
})

test('人工核实必须显式确认且只可记录一次，人工结果不计入成功回复、不写入聊天库', async (t) => {
  const f = fixture(t)
  await f.run(start)
  const id = f.receive('未确认')
  const before = Date.now()
  await f.reject(await f.plan(id))
  const view = f.read().letters[0]
  assert.equal(view.state, 'unknown')
  assert.equal(view.answer, undefined)
  assert.ok(view.attemptedAt! >= before)
  assert.equal(view.attempt, message)
  assert.equal(f.badge().unknown, 1)
  for (const patch of [
    { checked: false },
    { checked: 'yes' },
    { outcome: 'received' },
    { outcome: null },
    { id: 'not-here' },
  ])
    await f.reject({ ...resolve(id), ...patch } as SocialCommand)
  assert.deepEqual(f.read().letters[0], view)
  const [r] = await Promise.all([f.run(resolve(id)), f.reject(resolve(id, 'missing'))])
  const m = r.inbox.letters[0]
  assert.equal(m.state, 'reviewed')
  assert.equal(m.outcome, 'seen')
  assert.ok(m.reviewedAt! >= m.attemptedAt!)
  assert.equal(m.answer, undefined)
  assert.equal(f.badge().unknown, 0)
  assert.equal(f.badge().pending, 0)
  assert.equal(r.inbox.links[0].stats?.sent, 0)
  assert.equal(r.inbox.links[0].stats?.lastSentAt, undefined)
  await f.reject({ op: 'reply', id, text: message })
  await f.reject({ op: 'draft', id, local: true, history: true })
  assert.equal(f.calls(), 1)
  assert.doesNotMatch(JSON.stringify([f.counts, r.inbox.links[0].stats]), /小云|peer-321|来信正文|回复文字/)
  assert.equal(f.db.all('SELECT * FROM lines').length, 0)
})

test('复核未见回信仍保留尝试去重，单独清理后重连同账号继续拦截', async (t) => {
  const f = fixture(t)
  await f.run(start)
  const id = f.receive('重复')
  await f.reject(await f.plan(id))
  const newId = f.receive('另一封')
  await f.reject(await f.plan(newId))
  await f.run(resolve(id, 'missing'))
  await f.reject({ op: 'clearDone', version: f.read().version, ids: [id, newId] })
  const rows = f.read().letters
  assert.deepEqual(rows.map(canClear), [false, true])
  assert.deepEqual(
    resultList(rows, { ...defaults, status: 'reviewed', query: '核对这段' }, {}, Date.now()).map(
      (l) => l.id,
    ),
    [id],
  )
  assert.equal(resultList(rows, { ...defaults, status: 'sent' }, {}, Date.now()).length, 0)
  await f.run({ op: 'clearDone', version: f.read().version, ids: [id] })
  f.receive('重复')
  assert.equal(f.read().replayed, 1)
  await f.run({ op: 'disconnect', platform })
  await f.run(start)
  f.receive('重复')
  f.receive('另一封')
  assert.equal(f.read().replayed, 3)
  assert.equal(f.read().letters.length, 0)
  assert.equal(f.calls(), 2)
})

test('发送中断线后可人工核对，迟到的成功回执不覆盖结果，旧重连清单被拒绝', async (t) => {
  const f = fixture(t)
  await f.run(start)
  let complete!: () => void
  const id = f.receive(
    '迟到',
    () =>
      new Promise((done) => {
        complete = done
      }),
  )
  const response = f.reject(await f.plan(id))
  assert.equal(f.read().letters[0].state, 'sending')
  await f.reject(resolve(id))
  await f.drop()
  const old = f.read().letters[0]
  assert.equal(old.attempt, message)
  assert.equal(old.state, 'unknown')
  assert.equal(old.expired, true)
  await f.run(resolve(id))
  const current = f.read()
  complete()
  await response
  assert.deepEqual(f.read(), current)
  await f.reject({ ...demo, replaceIds: [replacementId(old)] })
  assert.deepEqual(f.read(), current)
  await f.run({ ...demo, replaceIds: current.letters.map(replacementId) })
  assert.equal(f.read().letters[0].state, 'pending')
  assert.equal(f.calls(), 1)
})

test('满箱保护待核实，人工核实后可腾位，成功与明确超时的回执不留待核实内容', async (t) => {
  const f = fixture(t)
  await f.run(start)
  const id = f.receive('第一封')
  await f.reject(await f.plan(id))
  for (let i = 1; i < inboxLimit; i++) f.receive(String(i), async () => {})
  f.receive('过量')
  assert.equal(f.badge().full, true)
  assert.equal(f.read().discarded, 1)
  await f.run(resolve(id, 'missing'))
  assert.equal(f.badge().full, false)
  const expired = f.receive('过量', async () => {
    throw new ReplyExpired()
  })
  await f.reject(resolve(id))
  assert.equal(f.badge().full, true)
  await f.reject(await f.plan(expired))
  const timedOut = f.read().letters[0]
  assert.equal(timedOut.expired, true)
  assert.equal(timedOut.attempt, undefined)
  assert.equal(timedOut.attemptedAt, undefined)
  await f.reject(resolve(expired))
  const success = f.receive('受理', async () => {})
  await f.run(await f.plan(success))
  const sent = f.read().letters[0]
  assert.equal(sent.answer, message)
  assert.equal(sent.attempt, undefined)
  assert.equal(sent.attemptedAt, undefined)
  await f.reject(resolve(success))
})

test('批量移出拒绝旧版本、空选、重复、缺失及平台与模拟混选，整批保留', async (t) => {
  const f = fixture(t)
  await f.run(start)
  const a = f.receive('平台一')
  const b = f.receive('平台二')
  const old = f.read().version
  const sample = (await f.run({ op: 'demo', platform: 'weixin' })).inbox.letters[0].id
  const before = f.read()
  const notices = f.counts.length
  for (const cmd of [
    discardPending(old, a, b),
    discardPending(before.version),
    discardPending(before.version, a, a),
    discardPending(before.version, a, 'not-here'),
    discardPending(before.version, a, sample),
    discardPending(before.version, sample, b),
  ]) {
    await f.reject(cmd)
    assert.deepEqual(f.read(), before)
  }
  assert.equal(f.counts.length, notices)
  assert.equal(f.calls(), 0)
})

test('批量移出遇到过期、已发送或待核实来信时不先移除有效项', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const f = fixture(t)
  const expired = (await f.run(demo)).inbox.letters[0].id
  t.mock.timers.tick(60 * 60_000)
  assert.equal(f.read().letters[0].expired, true)
  const add = async (text: string) => (await f.run({ op: 'example', platform, text })).inbox.letters[0].id
  const sent = await add('已回信')
  await f.run(await f.plan(sent))
  const unknown = await add('等待核实')
  await f.run(await f.plan(unknown, true))
  const valid = await add('待回复')
  const before = f.read()
  for (const id of [expired, sent, unknown]) {
    await f.reject(discardPending(before.version, valid, id))
    assert.deepEqual(f.read(), before)
  }
  assert.equal(f.badge().unknown, 1)
  assert.equal(f.badge().pending, 1)
})

test('批量移出保留正在核对的来信和确认凭证，其他待回复仍可单独移出', async (t) => {
  const f = fixture(t)
  const id = (await f.run(demo)).inbox.letters[0].id
  const other = (await f.run({ op: 'example', platform, text: '另一封' })).inbox.letters[0].id
  const before = f.read()
  const confirm = await f.plan(id)
  await f.reject(discardPending(before.version, other, id))
  assert.deepEqual(f.read(), before)
  await f.run(discardPending(before.version, other))
  assert.equal((await f.run(confirm)).inbox.letters[0].answer, message)
  assert.equal(f.calls(), 0)
})

test('批量移出仅删除所选来信，一次更新计数，不外发也不登记回复尝试', async (t) => {
  const f = fixture(t)
  await f.run(start)
  const a = f.receive('移出一')
  const keep = f.receive('保留')
  const b = f.receive('移出二')
  const before = f.read()
  const notices = f.counts.length
  const cmd = discardPending(before.version, a, b)
  const { inbox } = await f.run(cmd)
  assert.deepEqual(inbox, {
    ...before,
    version: before.version + 1,
    letters: before.letters.filter((m) => m.id === keep),
  })
  await f.reject(cmd)
  await f.reject({ op: 'reply', id: a, text: message })
  assert.deepEqual(f.read(), inbox)
  assert.equal(f.counts.length, notices + 1)
  assert.equal(f.badge().version, inbox.version)
  assert.equal(f.badge().pending, 1)
  assert.equal(f.badge().byPlatform?.qq.pending, 1)
  await f.run({ op: 'disconnect', platform })
  await f.run(start)
  f.receive('移出一')
  assert.equal(f.read().replayed, 0)
  assert.equal(f.badge().pending, 1)
  assert.equal(f.calls(), 0)
  assert.equal(f.db.all('SELECT * FROM lines').length, 0)
})

test('清理遇发送中、待核实、读取后断线或新增核实记录时整批保留，重新核对仅提交一次', async (t) => {
  const f = fixture(t)
  await f.run(start)
  const first = f.receive('已处理', async () => {})
  await f.run(await f.plan(first))
  let finish!: () => void
  const second = f.receive(
    '等待回执',
    () =>
      new Promise<void>((done) => {
        finish = done
      }),
  )
  const response = f.reject(await f.plan(second))
  const clear = (version: number, ids = [first, second]): SocialCommand => ({
    op: 'clearDone',
    ids,
    version,
  })
  const retained = async (cmd: SocialCommand) => {
    const before = f.read()
    const n = f.counts.length
    await f.reject(cmd)
    assert.deepEqual(f.read(), before)
    assert.equal(f.counts.length, n)
  }
  const reading = f.read()
  assert.equal(reading.letters[0].state, 'sending')
  await retained(clear(reading.version))
  await f.drop()
  const dropped = f.read()
  assert.equal(dropped.letters[0].state, 'unknown')
  await retained(clear(reading.version, [first]))
  await retained(clear(dropped.version))
  await f.run(resolve(second, 'missing'))
  await retained(clear(dropped.version))
  const current = f.read()
  const n = f.counts.length
  const cmd = clear(current.version)
  const { inbox } = await f.run(cmd)
  assert.deepEqual(inbox, { ...current, letters: [], version: current.version + 1 })
  await retained(cmd)
  finish()
  await response
  assert.deepEqual(f.read(), inbox)
  assert.equal(f.counts.length, n + 1)
  assert.equal(f.calls(), 2)
})

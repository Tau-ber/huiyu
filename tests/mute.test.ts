import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SocialHub } from '../src/main/social/hub'
import type { Connector } from '../src/main/social/types'
import { Store } from '../src/main/store'
import { Vault } from '../src/main/vault'
import {
  due,
  homeReminders,
  nextDelay,
  platformReminders,
  quietUntil,
  unmuted,
} from '../src/shared/reminder'
import {
  type Letter,
  type Platform,
  type SocialCount,
  inboxLimit,
  socialCount,
  urgentWindow,
} from '../src/shared/social'

const hidden = 'synthetic-private-text'
const now = 1800000000000
const letter = (platform: Platform, fields: Partial<Letter> = {}): Letter => ({
  id: hidden,
  author: hidden,
  peer: hidden,
  thread: hidden,
  text: hidden,
  answer: hidden,
  attempt: hidden,
  group: false,
  at: now,
  demo: true,
  state: 'pending',
  platform,
  ...fields,
})

test('全部和分平台独立倒计时，休眠越过多个截止时间只恢复已到期的范围', () => {
  const before = {
    all: quietUntil(15, now),
    qq: quietUntil(60, now),
    weixin: quietUntil(15, now + 10),
    telegram: quietUntil('session', now),
  }
  assert.equal(due(before, now - 2000), before)
  assert.equal(nextDelay(before, now - 2000), 60000)
  assert.equal(nextDelay(before, now + 899999), 1)
  const partial = due(before, now + 900000)
  assert.equal(partial.all, null)
  assert.equal(nextDelay(partial, now + 900000), 10)
  assert.equal(before.all, now + 900000)
  const after = due(before, now + 3600000)
  assert.deepEqual(after, { ...unmuted, telegram: 'session' })
  assert.equal(nextDelay(after, now + 3600000), null)
})

test('首页隐藏暂停平台的临期、待核实、断线和忽略数，操作定位到其余各平台', () => {
  const source = socialCount(
    {
      version: 11,
      links: [
        { platform: 'qq', phase: 'error' },
        { platform: 'weixin', phase: 'error' },
        { platform: 'telegram', phase: 'demo' },
      ],
      letters: [
        letter('qq', { expiresAt: now + urgentWindow }),
        letter('qq', { state: 'unknown' }),
        letter('weixin', { state: 'unknown' }),
        letter('telegram'),
      ],
      discarded: 9,
      discardedByPlatform: { qq: 7, weixin: 0, telegram: 2 },
    },
    now,
  )
  const { active, count } = homeReminders(source, { ...unmuted, qq: 'session' })
  assert.deepEqual(count, {
    pending: 1,
    online: 0,
    demo: 1,
    unknown: 1,
    urgent: 0,
    discarded: 2,
    errors: 1,
    full: false,
    version: 11,
  })
  assert.deepEqual(
    active.map((n) => [n.kind, n.platform]),
    [
      ['unknown', 'weixin'],
      ['errors', 'weixin'],
      ['discarded', 'telegram'],
      ['pending', 'telegram'],
    ],
  )
  assert.doesNotMatch(JSON.stringify(active), /QQ|临期|7 条|9 条/)
  assert.ok(!JSON.stringify({ active, count, source }).includes(hidden))
  assert.equal(source.pending, 2)
  assert.equal(homeReminders(source, unmuted).count, source)
})

test('QQ 仅在有效时限内提醒，到期或暂停后允许其他平台优先展示', () => {
  const data = {
    version: 1,
    links: [],
    discarded: 0,
    letters: [letter('qq', { expiresAt: now + urgentWindow }), letter('weixin')],
  }
  const quiet = { ...unmuted, telegram: quietUntil(15, now) }
  const soon = homeReminders(socialCount(data, now), quiet)
  assert.equal(soon.active[0].platform, 'qq')
  assert.equal(soon.active[0].kind, 'soon')
  const after = homeReminders(socialCount(data, now + urgentWindow), quiet)
  assert.equal(after.count.pending, 1)
  assert.equal(after.active[0].platform, 'weixin')
  assert.equal(after.active[0].kind, 'pending')
})

test('仅暂停平台占满收件箱时不提示，存在可操作的其他平台来信时可从横条打开', () => {
  const data = {
    version: 1,
    links: [],
    discarded: 0,
    letters: Array.from({ length: inboxLimit }, () => letter('qq')),
  }
  const quiet = { ...unmuted, qq: quietUntil(15, now) }
  const full = homeReminders(socialCount(data, now), quiet)
  assert.equal(full.count.full, false)
  assert.deepEqual(full.active, [])
  data.letters[0] = letter('telegram')
  const shared = homeReminders(socialCount(data, now), quiet)
  assert.equal(shared.count.full, true)
  assert.equal(shared.active[0].kind, 'full')
  assert.equal(shared.active[0].platform, 'telegram')
})

test('全部暂停、逐个平台暂停和缺少平台明细的旧计数都不会泄露静音平台待办', () => {
  const source = socialCount({ version: 2, letters: [letter('qq')], links: [], discarded: 1 }, now)
  const session = quietUntil('session', now)
  for (const result of [
    homeReminders(source, { ...unmuted, all: session }),
    homeReminders(source, { ...unmuted, qq: session, weixin: session, telegram: session }),
    homeReminders({ ...source, byPlatform: undefined }, { ...unmuted, qq: session }),
  ]) {
    assert.equal(result.paused, true)
    assert.deepEqual(result.active, [])
    assert.equal(result.count.pending, 0)
    assert.equal(result.count.discarded, 0)
  }
})

test('只读与推送计数一致，断开重连保留各平台累计忽略数，空收件箱唤醒也刷新计时', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'su7-mute-'))
  const store = new Store(':memory:')
  const storage = {
    isEncryptionAvailable: () => false,
    getSelectedStorageBackend: () => 'basic_text' as const,
    encryptString: (): never => assert.fail(),
    decryptString: (): never => assert.fail(),
  }
  const counts: SocialCount[] = []
  const qq: Connector = (cred, hooks) =>
    new Promise((resolve) => {
      hooks.signal.addEventListener('abort', () => resolve(), { once: true })
      assert.ok(cred)
      hooks.ready(cred)
      for (const text of ['', hidden]) {
        hooks.incoming({
          key: text || 'blank',
          text,
          author: hidden,
          peer: hidden,
          group: false,
          reply: async () => {},
        })
      }
    })
  const unused: Connector = async () => assert.fail()
  const hub = new SocialHub(
    store,
    new Vault(dir, storage),
    new Vault(join(dir, 'social'), storage),
    { qq, weixin: unused, telegram: unused },
    (count) => counts.push(count),
  )
  t.after(() => {
    hub.close()
    store.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const empty = hub.badge()
  hub.resume()
  assert.ok(hub.badge().version > empty.version)
  for (const total of [1, 2]) {
    const result = await hub.run({
      op: 'connect',
      platform: 'qq',
      id: '11112222',
      secret: hidden,
      remember: false,
    })
    assert.equal(result.error, undefined)
    const badge = hub.badge()
    assert.equal(badge.pending, 1)
    assert.equal(badge.byPlatform?.qq.discarded, total)
    assert.deepEqual(badge, counts.at(-1))
    const { changes, ...totals } = badge
    assert.ok(changes)
    assert.deepEqual(totals, socialCount(hub.snapshot()))
    assert.equal(hub.snapshot().links[0].stats?.discarded, 1)
    const disconnected = await hub.run({ op: 'disconnect', platform: 'qq' })
    assert.equal(disconnected.error, undefined)
    assert.deepEqual(disconnected.inbox.discardedByPlatform, { qq: total, weixin: 0, telegram: 0 })
    assert.equal(platformReminders(disconnected.inbox, now)[0].discarded, total)
    assert.equal(homeReminders(hub.badge(), { ...unmuted, qq: 'session' }).count.discarded, 0)
  }
  assert.doesNotMatch(
    JSON.stringify(counts),
    /11112222|synthetic-private-text|author|peer|letters|account|text|secret|token/,
  )
})

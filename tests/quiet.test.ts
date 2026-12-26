import test from 'node:test'
import assert from 'node:assert/strict'
import { reminderChanges } from '../src/main/social/updates'
import {
  homeReminders,
  matchesNotice,
  noticeTimeChanged,
  noticeKey,
  platformReminders,
  quietDelay,
  quietLabel,
  quietUntil,
  unmuted,
} from '../src/shared/reminder'
import { type Inbox, type Letter, platforms, urgentWindow, socialCount } from '../src/shared/social'

const now = 1800000000000
const hidden = 'private-account-letter-id'
const sample: Letter = {
  author: hidden,
  text: hidden,
  answer: hidden,
  at: now,
  peer: hidden,
  thread: hidden,
  group: false,
  platform: 'qq',
  id: hidden,
  demo: true,
  state: 'pending',
}
function inbox(letters: Letter[]): Inbox {
  return {
    version: 1,
    links: platforms.map((platform) => ({
      platform,
      phase: 'demo',
      status: hidden,
      account: hidden,
      qr: hidden,
      saved: 'none',
    })),
    letters,
    discarded: 0,
    replayed: 0,
  }
}

test('免打扰按本机截止时间恢复，休眠越界和时间回拨都能重新计算', () => {
  const until = quietUntil(15, now)
  assert.equal(until, now + 900000)
  assert.equal(quietUntil(60, now), now + 3600000)
  assert.equal(quietDelay(until, now), 60000)
  assert.equal(quietDelay(until, now - 1), 60000)
  assert.equal(quietDelay(until, now + 899999), 1)
  assert.equal(quietDelay(until, now + 900000), 0)
  assert.equal(quietDelay(until, now + 3600000), 0)
  assert.match(quietLabel(until), /免打扰至 \d+:\d+:\d+/)
})

test('手动恢复和直到退出均无需定时器，标签不含待办计数', () => {
  const until = quietUntil('session', now)
  assert.equal(quietDelay(until, now + 86400000), null)
  assert.equal(quietDelay(null, now), null)
  assert.equal(quietLabel(until), '免打扰至退出应用')
  assert.equal(quietLabel(null), '提醒已开启')
})

test('各平台待办只含计数和状态，不含收件人、凭据、原文或回复', () => {
  const box = inbox([
    { ...sample, expiresAt: now + urgentWindow },
    { ...sample, expiresAt: now + urgentWindow + 1 },
    { ...sample, expiresAt: now },
    { ...sample, expired: true },
    { ...sample, platform: 'weixin', state: 'unknown' },
    { ...sample, platform: 'weixin', state: 'sent' },
    { ...sample, platform: 'telegram', state: 'sending' },
  ])
  box.links[1].phase = 'error'
  box.links[2].stats = { startedAt: now, received: 1, discarded: 2, sent: 0, replayed: 0 }
  box.discarded = 3
  const before = structuredClone(box)
  const rows = platformReminders(box, now)
  assert.deepEqual(rows, [
    { platform: 'qq', demo: true, pending: 2, unknown: 0, urgent: 1, interrupted: false, discarded: 0 },
    { platform: 'weixin', demo: false, pending: 0, unknown: 1, urgent: 0, interrupted: true, discarded: 0 },
    {
      platform: 'telegram',
      demo: true,
      pending: 0,
      unknown: 0,
      urgent: 0,
      interrupted: false,
      discarded: 2,
    },
  ])
  assert.ok(!JSON.stringify(rows).includes(hidden))
  assert.deepEqual(box, before)
  for (const field of ['pending', 'unknown', 'urgent'] as const) {
    assert.equal(
      rows.reduce((sum, r) => sum + r[field], 0),
      socialCount(box, now)[field],
    )
  }
  assert.equal(platformReminders(box, now + 1)[0].urgent, 2)
  assert.equal(platformReminders(box, now + urgentWindow + 1)[0].platform, 'weixin')
})

test('未连接、已处理、过期和仅有上次连接的忽略计数不会给本次连接留下待办', () => {
  const box = inbox([
    { ...sample, state: 'sent' },
    { ...sample, state: 'reviewed' },
    { ...sample, platform: 'telegram', expired: true },
  ])
  box.links[1].phase = 'off'
  box.discarded = 7
  assert.deepEqual(platformReminders(box, now), [])
})

test('只核对原提醒范围，拒绝同名同数换信、旧版本与缺少成员序号的计数', () => {
  for (const state of ['pending', 'unknown'] as const) {
    const changes = reminderChanges()
    const times = { ...unmuted, weixin: 'session' as const }
    const source = { ...sample, state }
    const before = inbox([source])
    const count = (box: Inbox) => ({
      ...socialCount(box, now),
      changes: changes(box.letters, now, box.version),
    })
    const visible = count(before)
    const key = noticeKey(homeReminders(visible, times).active[0], visible)
    const target = { key, times, version: before.version }
    assert.ok(!key.includes(hidden))
    const muted = { ...inbox([source, { ...sample, id: 'muted', platform: 'weixin' }]), version: 2 }
    const later = count(muted)
    assert.equal(matchesNotice(target, later, muted, now), true)
    assert.equal(matchesNotice(target, visible, muted, now), false)
    assert.equal(matchesNotice({ ...target, version: 2 }, visible, before, now), false)
    assert.equal(matchesNotice(target, socialCount(muted, now), muted, now), false)
    const next = { ...muted, version: 3, letters: [{ ...source, id: 'replacement' }, muted.letters[1]] }
    const fresh = count(next)
    assert.deepEqual(fresh.byPlatform, later.byPlatform)
    assert.equal(matchesNotice(target, fresh, next, now), false)
    const current = noticeKey(homeReminders(fresh, times).active[0], fresh)
    assert.equal(matchesNotice({ ...target, key: current }, fresh, next, now), true)
  }
})

test('读取后的最后一毫秒跨过 QQ 期限，两次临期总数相同也不能沿用旧点击', () => {
  const box = inbox([
    { ...sample, expiresAt: now + 1 },
    { ...sample, id: 'second', expiresAt: now + 1 + urgentWindow },
  ])
  const fresh = { ...socialCount(box, now), changes: reminderChanges()(box.letters, now, box.version) }
  const item = homeReminders(fresh, unmuted).active[0]
  assert.equal(item.kind, 'soon')
  assert.equal(fresh.urgent, 1)
  assert.equal(socialCount(box, now + 1).urgent, 1)
  const target = { key: noticeKey(item, fresh), version: fresh.version, times: unmuted }
  assert.equal(matchesNotice(target, fresh, box, now), true)
  assert.equal(matchesNotice(target, fresh, box, now + 1), false)
  assert.equal(noticeTimeChanged(fresh, box, now), false)
  assert.equal(noticeTimeChanged(fresh, box, now + 1), true)
  assert.equal(noticeTimeChanged(socialCount(box, now + 1), box, now + 1), false)
})

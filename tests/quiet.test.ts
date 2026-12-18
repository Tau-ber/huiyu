import test from 'node:test'
import assert from 'node:assert/strict'
import { platformReminders, quietDelay, quietLabel, quietUntil } from '../src/shared/reminder'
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

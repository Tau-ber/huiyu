import test from 'node:test'
import assert from 'node:assert/strict'
import { socialCount, urgentWindow, type Letter } from '../src/shared/social'

import { defaults, resultList } from '../src/shared/inbox'
import { mailItems } from '../src/shared/mail-dial'

const now = 1_800_000_000_000
const box = { version: 1, discarded: 0, links: [] }
const message = { at: now, demo: true, group: false, author: '', peer: '', text: '' }
const qq: Letter = { ...message, id: 'q', platform: 'qq', state: 'pending' }

test('QQ 到期即移出待办，临期窗口包含上界', () => {
  for (const [remaining, pending, urgent] of [
    [0, 0, 0],
    [1, 1, 1],
    [urgentWindow, 1, 1],
    [urgentWindow + 1, 1, 0],
  ]) {
    const letters = [{ ...qq, expiresAt: now + remaining }]
    const count = socialCount({ ...box, letters }, now)
    for (const row of [count, count.byPlatform?.qq]) {
      assert.deepEqual([row?.pending, row?.urgent], [pending, urgent], `QQ 剩余 ${remaining} ms`)
    }
  }
})

test('三平台同屏时仅 QQ 计入临期，微信待办和 Telegram 待核实分别计数', () => {
  const letters: Letter[] = [
    { ...qq, id: 'expired', expiresAt: now },
    { ...qq, expiresAt: now + urgentWindow },
    { ...qq, id: 'w', platform: 'weixin', expiresAt: now + 1 },
    { ...qq, id: 't', platform: 'telegram', state: 'unknown' },
  ]
  const { pending, urgent, unknown, byPlatform } = socialCount({ ...box, letters }, now)
  assert.deepEqual({ pending, urgent, unknown }, { pending: 2, urgent: 1, unknown: 1 })
  assert.deepEqual(
    resultList(letters, { ...defaults, status: 'soon' }, {}, now).map((l) => l.id),
    ['q'],
  )
  assert.deepEqual(
    mailItems(letters, {}, now)
      .filter((l) => l.soon)
      .map((l) => l.id),
    ['q'],
  )
  const idle = { online: 0, demo: 0, errors: 0, discarded: 0 }
  assert.deepEqual(byPlatform, {
    qq: { ...idle, pending: 1, urgent: 1, unknown: 0 },
    weixin: { ...idle, pending: 1, urgent: 0, unknown: 0 },
    telegram: { ...idle, pending: 0, urgent: 0, unknown: 1 },
  })
})

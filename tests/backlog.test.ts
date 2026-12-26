import test from 'node:test'
import assert from 'node:assert/strict'
import { backlog, canConfirmRemoval, removable } from '../src/shared/backlog'
import { canClear, defaults, resultList } from '../src/shared/inbox'
import { inboxLimit, platforms, type Inbox, type Letter } from '../src/shared/social'

const now = 2_000_000
const sample = (id: string, fields: Partial<Letter> = {}): Letter => ({
  id,
  at: now,
  platform: 'qq',
  author: '阿远',
  peer: 'peer',
  text: '待核对的来信',
  group: false,
  demo: true,
  state: 'pending',
  ...fields,
})
const inbox = (letters: Letter[]): Inbox => ({
  version: 7,
  links: platforms.map((platform) => ({ platform, phase: 'demo', status: '本地模拟', saved: 'none' })),
  letters,
  discarded: 0,
  replayed: 0,
})

test('积压统计按平台复用状态筛选，待核实和发送中不占可清理数量', () => {
  const box = inbox([
    sample('a', { expiresAt: now + 600_000 }),
    sample('b', { state: 'unknown', expired: true }),
    sample('c', { state: 'reviewed', outcome: 'missing' }),
    sample('d', { platform: 'weixin', state: 'sent' }),
    sample('e', { platform: 'weixin', expired: true }),
    sample('f', { platform: 'telegram', state: 'sending' }),
    sample('g', { platform: 'telegram' }),
  ])
  const drafts = { a: '问一问', g: '   ' }
  const stats = backlog(box, drafts, now)
  assert.deepEqual(
    stats.rows.map((row) => row.cells.map((x) => x.count)),
    [
      [1, 1, 1, 1, 1],
      [0, 0, 0, 0, 2],
      [1, 0, 0, 0, 0],
    ],
  )
  assert.equal(stats.free, 53)
  assert.equal(stats.clearable, 3)
  assert.equal(stats.demo.length, 0)
  for (const row of stats.rows)
    for (const { count, first, filter } of row.cells) {
      const rows = resultList(box.letters, filter, drafts, now)
      assert.equal(count, rows.length)
      assert.equal(first, rows[0])
    }
  const clear = resultList(box.letters, { ...defaults, status: 'clearable' }, drafts, now)
  assert.deepEqual(
    clear.map((m) => m.id),
    ['c', 'd', 'e'],
  )
  assert.ok(clear.every(canClear))
})

test('最早到期与等待最久分别定位，跳过拟稿中、过期和已处理来信，同毫秒按先来后到', () => {
  const box = inbox([
    sample('new', { at: now - 30, expiresAt: now + 550 }),
    sample('early', { at: now - 30, expiresAt: now + 550 }),
    sample('long', { platform: 'weixin', at: now - 350 }),
    sample('work', { working: true, at: now - 700, expiresAt: now + 100 }),
    sample('old', { state: 'sent', at: now - 800, expiresAt: now + 300 }),
    sample('expired', { at: now - 900, expiresAt: now }),
  ])
  const order = [...box.letters]
  const stats = backlog(box, { early: '还有草稿' }, now)
  assert.equal(stats.earliest.id, 'early')
  assert.equal(stats.oldest.id, 'long')
  assert.deepEqual(
    stats.demo.map((m) => m.id),
    ['long', 'new'],
  )
  assert.equal(backlog(box, {}, now + 550).earliest, undefined)
  assert.deepEqual(box.letters, order)
})

test('满箱空位与自动可替换位置分开计算，模拟和真实移出候选分开', () => {
  const box = inbox(
    Array.from({ length: inboxLimit }, (_, i) =>
      sample(String(i), i % 2 ? { demo: false, platform: 'weixin' } : {}),
    ),
  )
  box.links[1].phase = 'online'
  const stats = backlog(box, {}, now)
  assert.equal(stats.free, 0)
  assert.equal(stats.clearable, 0)
  assert.equal(stats.live.length, inboxLimit / 2)
  assert.ok(stats.demo.every((m) => m.demo))
  assert.ok(stats.live.every((m) => !m.demo))
  box.letters[0].state = 'sent'
  box.letters[1].expired = true
  box.letters[2].state = 'unknown'
  assert.equal(backlog(box, {}, now).clearable, 2)
  assert.equal(backlog(box, {}, now).free, 0)
})

test('移出核对拒绝空清单、混选、重复、版本变化、草稿和状态变化，不扩大为新来信', () => {
  const box = inbox([
    sample('a'),
    sample('b', { expiresAt: now + 1 }),
    sample('c', { demo: false, platform: 'weixin' }),
  ])
  box.links[1].phase = 'online'
  const [a, b, c] = box.letters
  const selection = { letters: [a, b], version: box.version, demo: true }
  assert.ok(canConfirmRemoval(box, {}, now, selection))
  assert.ok(canConfirmRemoval(box, {}, now, { ...selection, demo: false, letters: [c] }))
  for (const letters of [[], [a, a], [a, c], [c], [sample('gone')], Array(1)]) {
    assert.ok(!canConfirmRemoval(box, {}, now, { ...selection, letters }))
  }
  assert.ok(!canConfirmRemoval(box, {}, now + 1, selection))
  assert.ok(!canConfirmRemoval(box, { a: ' ' }, now, selection))
  assert.ok(!canConfirmRemoval(box, { b: '发一半' }, now, selection))
  assert.ok(!canConfirmRemoval({ ...box, version: 8 }, {}, now, selection))
  const counters = { ...box, version: 9, removalVersion: 7, discarded: 1, replayed: 1 }
  assert.ok(canConfirmRemoval(counters, {}, now, selection))
  for (const version of [6, 7.5, 10, NaN])
    assert.ok(!canConfirmRemoval(counters, {}, now, { ...selection, version }))
  assert.ok(!canConfirmRemoval(counters, { a: '新草稿' }, now, selection))
  for (const update of [
    { state: 'unknown' },
    { state: 'sending' },
    { state: 'sent' },
    { state: 'reviewed' },
    { working: true },
    { attempt: '之前的回送' },
    { expired: true },
  ] as const) {
    const changed = { ...b, ...update }
    assert.ok(!removable(changed, {}, now))
    assert.ok(!canConfirmRemoval(inbox([box.letters[0], changed]), {}, now, selection))
  }
})

test('同版本同编号不能转给另一封来信，断线、来源错配、身份冲突及重号均拒绝整批', () => {
  const a = sample('a')
  const b = sample('b', { platform: 'weixin' })
  const review = { letters: [a, b], version: 7, demo: true }
  const current = inbox([{ ...b }, { ...a }])
  assert.ok(canConfirmRemoval(current, {}, now, review))
  for (const fields of [
    { platform: 'telegram' },
    { peer: '另一群' },
    { group: true },
    { author: '另一个人' },
    { thread: '另一话题' },
    { text: '另一个问题' },
    { at: now + 1 },
    { expiresAt: now + 500 },
  ] satisfies Partial<Letter>[]) {
    assert.ok(!canConfirmRemoval(inbox([a, { ...b, ...fields }]), {}, now, review))
  }
  for (const phase of ['off', 'connecting', 'error', 'online'] as const) {
    const disconnected = inbox([a, b])
    disconnected.links[1].phase = phase
    assert.deepEqual(backlog(disconnected, {}, now).demo, [a])
    assert.ok(!canConfirmRemoval(disconnected, {}, now, review))
  }
  const ambiguous = inbox([a, b, { ...b, platform: 'telegram' }])
  assert.deepEqual(backlog(ambiguous, {}, now).demo, [a])
  assert.ok(!canConfirmRemoval(ambiguous, {}, now, review))
  const blocked = new Set([b.id])
  assert.deepEqual(backlog(current, {}, now, blocked).demo, [a])
  assert.ok(!canConfirmRemoval(current, {}, now, review, blocked))
})

test('满箱让位只列先收到的前三封可清理项，同刻到期不改变次序，腾空后撤下', () => {
  const letters = Array.from({ length: inboxLimit }, (_, i) =>
    sample(String(i), { arrival: i + 1 }),
  ).reverse()
  const box = inbox(letters)
  const m = (n: number) => letters[inboxLimit - n]
  m(1).state = 'sending'
  m(2).state = 'unknown'
  m(3).state = 'reviewed'
  m(4).expiresAt = now
  for (const n of [5, 6, 7]) Object.assign(m(n), { expired: true, expiresAt: now })
  const active = backlog(box, {}, now)
  assert.equal(active.clearable, 4)
  assert.deepEqual(
    active.replacements.map((l) => l.arrival),
    [3, 5, 6],
  )
  m(4).expired = true
  assert.deepEqual(
    backlog(box, {}, now).replacements.map((l) => l.arrival),
    [3, 4, 5],
  )
  assert.deepEqual(backlog(inbox(letters.slice(1)), {}, now).replacements, [])
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/main/store'
import { SocialHub } from '../src/main/social/hub'
import { Vault } from '../src/main/vault'
import type { Inbox, Letter, SocialCommand } from '../src/shared/social'
import {
  clearPreview,
  canConfirmClear,
  discardPreview,
  canConfirmDiscard,
} from '../src/shared/clear-preview'
import {
  canClear,
  conversation,
  defaults,
  expired,
  nextPending,
  pending,
  remaining,
  resultList,
  soon,
  urgentWindow,
  type Filters,
} from '../src/shared/inbox'

const now = 2000000
function make(id: string, fields: Partial<Letter> = {}): Letter {
  return {
    id,
    at: now,
    platform: 'qq',
    author: '阿远',
    peer: 'USER_01',
    text: '周末去看展吗？',
    demo: false,
    group: false,
    state: 'pending',
    ...fields,
  }
}
const ids = (items: Letter[], options: Partial<Filters>, drafts = {}) =>
  resultList(items, { ...defaults, ...options }, drafts, now).map((m) => m.id)

test('会话按平台、来源、对象、群聊、话题隔离，不能只看同名和相同正文', () => {
  const root = make('a')
  const messages = [
    root,
    make('b'),
    make('c', { platform: 'telegram' }),
    make('d', { peer: 'USER_02' }),
    make('e', { group: true }),
    make('f', { thread: '42' }),
    make('g', { demo: true }),
  ]
  assert.deepEqual(ids(messages, { only: 'a' }), ['a', 'b'])
  assert.deepEqual(ids(messages, { only: 'a', platform: 'weixin' }), [])
  assert.deepEqual(ids(messages.slice(1), { only: 'a' }), [])
  assert.ok(conversation(messages[4], make('h', { group: true, author: '小唐' })))
  assert.ok(!conversation(messages[4], make('i', { group: true, thread: '2' })))
})
test('查找会规范化大小写、全角、首尾空白，响应字面量和已发回复，不索引草稿和隐含键', () => {
  const rows = [
    make('private-key', { author: '小禾', text: 'A+b[0]' }),
    make('r', { state: 'sent', answer: 'ＱＵＩＺ ３', thread: '分组七', platform: 'telegram' }),
  ]
  assert.deepEqual(ids(rows, { query: '  Ａ＋Ｂ[0] ' }), ['private-key'])
  assert.deepEqual(ids(rows, { query: 'Quiz 3' }), ['r'])
  assert.deepEqual(ids(rows, { query: '小禾' }), ['private-key'])
  assert.deepEqual(ids(rows, { query: '分组七' }), ['r'])
  assert.deepEqual(ids(rows, { query: 'user_01', platform: 'telegram' }), ['r'])
  assert.deepEqual(ids(rows, { query: 'private-key' }), [])
  assert.deepEqual(ids(rows, { query: '机密' }, { 'private-key': '机密' }), [])
})
test('倒计时含十分钟整，截止后不能回复，清理须等主进程标记', () => {
  const at = (n: number) => make('a', { expiresAt: now + n })
  assert.equal(soon(at(urgentWindow + 1), now), false)
  assert.equal(soon(at(urgentWindow), now), true)
  assert.equal(soon(at(0), now), false)
  assert.equal(expired(at(0), now), true)
  assert.equal(pending(at(0), now), false)
  assert.equal(canClear(at(-1)), false)
  assert.equal(canClear(make('b', { expired: true })), true)
  assert.deepEqual([60001, 60000, 1, 0, -1].map(remaining), [
    '剩 2 分钟',
    '剩 60 秒',
    '剩 1 秒',
    '已到期',
    '已到期',
  ])
})
test('待核实、发送中即使断线过期仍不进入批量清理或草稿列表', () => {
  const rows = [
    make('a', { state: 'unknown', expired: true }),
    make('b', { state: 'sending', expired: true }),
    make('c', { expired: true }),
    make('d', { state: 'sent' }),
    make('e'),
    make('f'),
  ]
  assert.deepEqual(ids(rows, { status: 'expired' }), ['c'])
  assert.deepEqual(ids(rows, { status: 'unknown' }), ['a'])
  assert.deepEqual(ids(rows, { status: 'pending' }), ['e', 'f'])
  assert.deepEqual(
    ids(rows, { status: 'draft' }, { a: '未发送', b: '草稿', c: '临时', d: '提醒', e: '  ', f: '留下' }),
    ['f'],
  )
  assert.deepEqual(
    rows.filter(canClear).map((m) => m.id),
    ['c', 'd'],
  )
})
test('到期优先保留同截止时间顺序，下一条可循环且跳过忙碌、过期与当前来信', () => {
  const rows = [
    make('a', { state: 'sent' }),
    make('b'),
    make('c', { expiresAt: now + 1500 }),
    make('d', { expiresAt: now + 1000, working: true }),
    make('e', { expiresAt: now + 1500 }),
    make('f', { expiresAt: now }),
  ]
  assert.deepEqual(ids(rows, { urgentFirst: true }), ['d', 'c', 'e', 'b', 'a', 'f'])
  assert.equal(rows[0].id, 'a')
  assert.deepEqual(ids(rows, { status: 'soon' }), ['c', 'd', 'e'])
  assert.equal(nextPending(rows, 'c', now)?.id, 'e')
  assert.equal(nextPending(rows, 'e', now)?.id, 'b')
  assert.equal(nextPending(rows, 'gone', now)?.id, 'b')
  assert.equal(nextPending(rows.slice(3), 'e', now), undefined)
  assert.equal(nextPending([], 'gone', now), undefined)
})
test('主进程合并模拟群聊并隔离同名私聊，批量清理遇过期选择、重复或未回复项整体取消', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'su7-filter-'))
  const db = new Store(':memory:')
  const nope = (): never => assert.fail('模拟不应使用凭据或连接平台')
  const vault = new Vault(dir, {
    isEncryptionAvailable: () => false,
    getSelectedStorageBackend: () => 'basic_text',
    encryptString: nope,
    decryptString: nope,
  })
  const hub = new SocialHub(db, vault, vault, { qq: nope, telegram: nope, weixin: nope })
  t.after(() => {
    hub.close()
    db.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  async function run(c: SocialCommand) {
    const r = await hub.run(c)
    assert.equal(r.error, undefined)
    return r
  }
  const create = async (c: SocialCommand) => (await run(c)).inbox.letters[0]
  const reply = async (id: string) => {
    const r = await run({ op: 'reply', id, text: '我会带书。' })
    await run({ op: 'confirm', id, token: r.review!.token })
  }
  const a = await create({ op: 'demo', platform: 'qq' })
  const b = await create({ op: 'demo', platform: 'telegram' })
  const c = await create({
    op: 'example',
    platform: 'qq',
    group: true,
    actor: '阿远',
    text: '周六一起复习？',
  })
  const d = await create({ op: 'example', platform: 'qq', group: true, actor: '小唐', text: '图书馆见。' })
  assert.deepEqual(ids(hub.snapshot().letters, { only: c.id }), [d.id, c.id])
  assert.deepEqual(ids(hub.snapshot().letters, { only: a.id }), [a.id])
  await reply(a.id)
  await reply(b.id)
  await reply(c.id)
  const before = hub.snapshot()
  for (const selection of [
    [],
    [a.id, d.id],
    [a.id, a.id],
    [a.id, 'gone'],
    Array.from({ length: 61 }, (_, i) => String(i)),
  ]) {
    assert.ok((await hub.run({ op: 'clearDone', version: hub.snapshot().version, ids: selection })).error)
    assert.deepEqual(hub.snapshot(), before)
  }
  const selected = ids(before.letters, { platform: 'qq', status: 'sent' })
  const fresh = await create({ op: 'example', platform: 'qq', actor: '小唐', text: '新收到的来信' })
  await reply(fresh.id)
  const afterReply = hub.snapshot()
  assert.ok((await hub.run({ op: 'clearDone', ids: selected, version: before.version })).error)
  assert.deepEqual(hub.snapshot(), afterReply)
  await run({ op: 'clearDone', version: hub.snapshot().version, ids: selected })
  assert.deepEqual(
    hub.snapshot().letters.map((m) => m.id),
    [fresh.id, d.id, b.id],
  )
})

test('单删核对完整对象、处理状态、连接与原样草稿，排除重复编号，保留未选项', () => {
  const m = make('a')
  const box: Inbox = {
    version: 1,
    discarded: 0,
    replayed: 0,
    letters: [m],
    links: [
      {
        platform: 'qq',
        phase: 'online',
        status: '在线',
        saved: 'none',
        account: '测试甲',
        stats: { startedAt: now, received: 1, sent: 0, discarded: 0, replayed: 0 },
      },
    ],
  }
  const p = discardPreview(box, m, '草稿 ')
  const valid = (snapshot: Inbox) => canConfirmDiscard(p, snapshot, '草稿 ')
  assert.ok(valid({ ...box, version: 3, letters: [make('b'), m] }))
  assert.ok(!canConfirmDiscard(p, box, '草稿'))
  assert.ok(!valid({ ...box, letters: [m, m] }))
  assert.ok(!valid({ ...box, letters: [] }))
  for (const field of [
    { author: '小唐' },
    { peer: '其他群' },
    { thread: '其他话题' },
    { group: true },
    { text: '不同正文' },
    { at: now + 1 },
    { demo: true },
    { platform: 'telegram' },
    { working: true },
    { state: 'sending' },
    { expired: true },
    { expiresAt: now },
    { attempt: '新尝试' },
    { answer: '回复' },
    { attemptedAt: now },
    { outcome: 'missing' },
    { reviewedAt: now },
  ] satisfies Partial<Letter>[])
    assert.ok(!valid({ ...box, letters: [{ ...m, ...field }] }))
  const sending = { ...m, state: 'sending' } as const
  assert.ok(!canConfirmDiscard(discardPreview(box, sending, ''), { ...box, letters: [sending] }, ''))
  const link = box.links[0]
  link.stats!.received++
  assert.ok(valid(box))
  link.stats!.startedAt++
  assert.ok(!valid(box))
  link.stats!.startedAt--
  link.account = '测试乙'
  assert.ok(!valid(box))
})

test('清理仅认原信和核实结果，不随无关新来信、其他平台断线或列表重排扩大', () => {
  const sent = make('a', { state: 'sent', answer: '已收到' })
  const reviewed = make('b', {
    state: 'reviewed',
    outcome: 'seen',
    reviewedAt: now,
    attempt: '待核对内容',
    attemptedAt: now - 1,
  })
  const box: Inbox = {
    version: 3,
    discarded: 0,
    replayed: 0,
    letters: [sent, reviewed],
    links: [
      {
        platform: 'qq',
        phase: 'online',
        status: '在线',
        account: '模拟甲',
        saved: 'none',
        stats: { startedAt: now, received: 2, sent: 1, discarded: 0, replayed: 0 },
      },
    ],
  }
  const p = clearPreview(box, defaults, box.letters)
  const valid = (next: Inbox) => canConfirmClear(p, next, defaults, new Set())
  const more = structuredClone(box)
  more.version++
  more.links[0].stats!.received++
  more.links.push({ platform: 'weixin', phase: 'error', status: '已断开', saved: 'none' })
  more.letters.reverse()
  more.letters.unshift(make('new', { state: 'sent' }))
  assert.ok(valid(more))
  const wrong = { ...defaults, status: 'pending' } as const
  assert.ok(!canConfirmClear(clearPreview(box, wrong, [sent]), box, wrong, new Set()))
  assert.ok(!valid({ ...box, letters: [sent] }))
  assert.ok(!valid({ ...box, letters: [sent, reviewed, { ...reviewed, platform: 'telegram' }] }))
  assert.ok(!canConfirmClear(p, box, defaults, new Set(['b'])))
  for (const field of [
    { at: now + 1 },
    { text: '替换' },
    { platform: 'weixin' },
    { group: true },
    { peer: '另一个人' },
    { thread: '新话题' },
    { working: true },
    { attempt: '新内容' },
    { attemptedAt: now },
    { outcome: 'missing' },
    { reviewedAt: now + 1 },
    { expired: true },
    { state: 'sending' },
    { state: 'unknown' },
    { state: 'pending' },
    { state: 'sent' },
    { state: 'pending', expired: true },
  ] satisfies Partial<Letter>[]) {
    assert.ok(!valid({ ...box, letters: [sent, { ...reviewed, ...field }] }))
  }
  assert.ok(!valid({ ...box, letters: [{ ...sent, answer: '改变' }, reviewed] }))
  const link = box.links[0]
  for (const update of [
    { phase: 'error' },
    { account: '模拟乙' },
    { stats: { ...link.stats!, startedAt: now + 1 } },
  ] as const)
    assert.ok(!valid({ ...box, links: [{ ...link, ...update }] }))
  const offline: Inbox = { ...box, links: [{ ...link, phase: 'error' }] }
  assert.ok(canConfirmClear(clearPreview(offline, defaults, box.letters), offline, defaults, new Set()))
})

test('筛选或会话锚点变更使清理预览失效，只有主进程已经标记的过期项可清', () => {
  const anchor = make('a')
  const expired = make('b', { expired: true })
  const box: Inbox = {
    version: 4,
    letters: [anchor, expired],
    links: [{ platform: 'qq', phase: 'online', status: '在线', saved: 'none' }],
    discarded: 0,
    replayed: 0,
  }
  const filter = { ...defaults, only: anchor.id }
  const preview = clearPreview(box, filter, [expired])
  const ok = (next: Inbox, fields: Partial<Filters> = {}) =>
    canConfirmClear(preview, next, { ...filter, ...fields }, new Set())
  assert.ok(ok(box))
  for (const field of [
    { query: '另一条' },
    { platform: 'qq' },
    { only: undefined },
    { status: 'expired' },
    { urgentFirst: true },
  ] satisfies Partial<Filters>[])
    assert.ok(!ok(box, field))
  assert.ok(!ok({ ...box, letters: [expired] }))
  assert.ok(!ok({ ...box, letters: [{ ...anchor, peer: '新对象' }, expired] }))
  assert.ok(!ok({ ...box, letters: [anchor, make('b', { expiresAt: now - 1 })] }))
})

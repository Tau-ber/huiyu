import assert from 'node:assert/strict'
import test from 'node:test'
import {
  allMail,
  mailItems,
  mailChoices,
  sameMail,
  sameReply,
  visibleDrafts,
  replyRecipient,
  stepMail,
  type MailItem,
  type MailFilter,
} from '../src/shared/mail-dial'
import { inboxLimit, platforms, urgentWindow, type Letter } from '../src/shared/social'

const now = 2_000_000
const letter = (id: string, overrides: Partial<Letter> = {}): Letter => ({
  id,
  at: now - 30,
  platform: 'qq',
  demo: true,
  author: '小禾',
  peer: '小禾',
  group: false,
  text: '周六上午的安排',
  state: 'pending',
  ...overrides,
})
const urgent = now + urgentWindow
test('旋钮选回复核对原信的每一个身份字段，同名对象和相同 ID 不足以插入', () => {
  const original = letter('q')
  assert.ok(sameReply(original, { ...original }, now))
  assert.equal(sameReply(original, undefined, now), false)
  for (const changed of [
    { id: 'x' },
    { platform: 'weixin' },
    { demo: false },
    { author: '小唐' },
    { peer: '会话 2' },
    { at: now },
    { thread: '2' },
    { group: true },
    { text: '另一句' },
    { expiresAt: urgent },
  ] satisfies Partial<Letter>[]) {
    assert.equal(sameReply(original, { ...original, ...changed }, now), false)
    assert.deepEqual(
      visibleDrafts([{ ...original, ...changed }], { q: { owner: original, value: '手写' } }, now),
      {},
    )
  }
})

test('草稿随原信恢复，拟稿中仍可见，换群、过期和已处理时不显示或标记', () => {
  const owner = letter('q', { group: true, expiresAt: urgent })
  const saved = { q: { owner, value: '仅给原群' } }
  const visible = (m: Letter, time = now) => visibleDrafts([m], saved, time)
  const other = { ...owner, peer: '另一群' }
  assert.deepEqual(visible(other), {})
  assert.equal(mailItems([other], visible(other), now)[0].draft, false)
  assert.deepEqual(visible({ ...owner, working: true }), { q: saved.q.value })
  assert.deepEqual(visible({ ...owner, expired: true }), {})
  assert.deepEqual(visible(owner, urgent), {})
  for (const state of ['sending', 'sent', 'unknown', 'reviewed'] as const)
    assert.deepEqual(visible({ ...owner, state }), {})
  assert.deepEqual(visible({ ...owner }), { q: '仅给原群' })
  assert.equal(mailItems([owner], visible(owner), now)[0].draft, true)
})

test('回复到期、拟稿、发送及需核实时都不接受旋钮插入，休眠后按当前时间重算', () => {
  const a = letter('a', { expiresAt: urgent })
  assert.ok(sameReply(a, a, urgent - 1))
  assert.equal(sameReply(a, a, urgent), false)
  for (const changed of [
    { working: true },
    { expired: true },
    { state: 'sending' },
    { state: 'sent' },
    { state: 'unknown' },
    { state: 'reviewed' },
  ] satisfies Partial<Letter>[]) {
    const b = { ...a, ...changed }
    assert.equal(sameReply(a, b, now), false)
    assert.equal(sameReply(b, a, now), false)
  }
})

test('选回复注明平台、模拟状态、私聊或群聊和话题，不把正文当作收件人', () => {
  assert.equal(replyRecipient(letter('q')), 'QQ · 本地模拟 · 私聊 · 小禾')
  assert.equal(replyRecipient(letter('w', { platform: 'weixin', demo: false })), '微信 · 私聊 · 小禾')
  assert.equal(
    replyRecipient(letter('g', { peer: '同学群', group: true })),
    'QQ · 本地模拟 · 群聊 同学群 · 小禾',
  )
  assert.equal(
    replyRecipient(letter('t', { platform: 'telegram', thread: '三', peer: '会话二' })),
    'Telegram · 本地模拟 · 私聊 · 小禾 · 会话二 · 话题 三',
  )
})
const drafts = { w: '还在编辑', q: '  ', g: '先放一放', u: '不能展示' }
const letters = [
  letter('q'),
  letter('w', { platform: 'weixin' }),
  letter('g', { group: true, peer: 'SＵ7 读书群', thread: '第１期', expiresAt: urgent }),
  letter('u', { platform: 'telegram', state: 'unknown', attempt: '尝试发送的内容', attemptedAt: 1 }),
  letter('a', { expiresAt: urgent + 1 }),
  letter('b', { expiresAt: now + 1 }),
  letter('c', { expiresAt: urgent }),
]
const items = mailItems(letters, drafts, now)
const choices = (filter: Partial<MailFilter> = {}) => mailChoices(items, { ...allMail, ...filter })
const ids = (filter?: Partial<MailFilter>) => choices(filter).rows.map((x) => x.id)

test('旋钮选信精确区分临期前后一毫秒、待核实、草稿和普通待办，同组保持收件顺序', () => {
  assert.deepEqual(ids(), ['b', 'g', 'c', 'u', 'w', 'q', 'a'])
  assert.deepEqual(choices().counts, { all: 7, draft: 2, soon: 3, unknown: 1 })
  assert.deepEqual(ids({ tag: 'soon' }), ['b', 'g', 'c'])
  assert.deepEqual(ids({ tag: 'draft' }), ['g', 'w'])
  assert.deepEqual(ids({ tag: 'unknown' }), ['u'])
  assert.deepEqual(ids({ platform: 'weixin', tag: 'soon' }), [])
  assert.deepEqual(
    items.map((m) => m.id),
    letters.map((m) => m.id),
  )
  assert.deepEqual(
    mailChoices(mailItems(letters, drafts, now + 1), allMail).rows.map((m) => m.id),
    ['g', 'c', 'a', 'u', 'w', 'q'],
  )
  assert.deepEqual(
    mailChoices(mailItems(letters, drafts, urgent), allMail).rows.map((m) => m.id),
    ['a', 'u', 'w', 'q'],
  )
})

test('选信排除过期、断线失效、拟稿、发送中与已办，回执未明不受旧时限影响', () => {
  const result = mailItems(
    [
      letter('expired', { expired: true }),
      letter('deadline', { expiresAt: now }),
      letter('writing', { working: true }),
      letter('sending', { state: 'sending' }),
      letter('sent', { state: 'sent', answer: '已回复' }),
      letter('done', { state: 'reviewed', outcome: 'seen' }),
      letter('uncertain', { state: 'unknown', expired: true, expiresAt: 0, attempt: '候选回复' }),
    ],
    {},
    now,
  )
  assert.deepEqual(
    result.map((m) => [m.id, m.unknown, m.soon]),
    [['uncertain', true, false]],
  )
  assert.deepEqual(mailChoices([], allMail), {
    counts: { all: 0, soon: 0, draft: 0, unknown: 0 },
    rows: [],
  })
})

test('搜索仅对平台、姓名、群聊、话题和原信做宽窄字符匹配，计数跟随平台和搜索词', () => {
  for (const query of ['  su７ ', '读书', '第1期']) assert.deepEqual(ids({ query }), ['g'])
  assert.deepEqual(ids({ query: 'Ｑq' }), ['b', 'g', 'c', 'q', 'a'])
  assert.deepEqual(ids({ query: 'teLEgrAm' }), ['u'])
  assert.deepEqual(ids({ query: '小禾', platform: 'weixin' }), ['w'])
  assert.deepEqual(ids({ query: '周六' }), ids())
  assert.deepEqual(choices({ query: 'qQ', tag: 'draft' }).counts, { all: 5, draft: 1, soon: 3, unknown: 0 })
  assert.deepEqual(choices({ platform: 'telegram', tag: 'draft' }).counts, {
    all: 1,
    draft: 0,
    soon: 0,
    unknown: 1,
  })
  assert.deepEqual(ids({ query: '\t  ' }), ids())
})

test('列表快照不携带草稿正文、已发回复、回执内容或连接字段，按这些文字搜索无结果', () => {
  const injected = {
    ...letter('w'),
    answer: '回复正文',
    attempt: '尝试正文',
    secret: '连接私密字段',
    reviewedAt: 123,
  }
  const snap = mailItems([injected], drafts, now)
  assert.ok(snap[0].draft)
  for (const query of [
    '还在编辑',
    '回复正文',
    '尝试正文',
    '连接私密字段',
    '123',
    '尝试发送的内容',
    '不能展示',
  ]) {
    assert.ok(!JSON.stringify(snap).includes(query))
    assert.ok(!JSON.stringify(items).includes(query))
    assert.deepEqual(ids({ query }), [])
    assert.equal(mailChoices(snap, { ...allMail, query }).rows.length, 0)
  }
})

test('同名、相同正文也需逐字段核对，来信被替换、来源或待核实状态变化均要求重选', () => {
  const item = items[2]
  assert.ok(sameMail(item, { ...item, soon: false, draft: false }))
  for (const patch of [
    { id: 'z' },
    { platform: 'weixin' as const },
    { demo: false },
    { author: '小唐' },
    { at: now },
    { group: false },
    { peer: '新群聊' },
    { thread: undefined },
    { text: item.text + '。' },
    { expiresAt: urgent + 1 },
    { unknown: true },
  ])
    assert.equal(sameMail(item, { ...item, ...patch }), false, JSON.stringify(patch))
})

test('满箱 60 封、每个位置双向循环，队首插入或优先级变化不依赖旧下标，长正文末尾可搜索', () => {
  const many = Array.from({ length: inboxLimit }, (_, i) =>
    letter('message-' + i, {
      platform: platforms[i % 3],
      text: '壹'.repeat(8188) + String(i).padStart(4, '0'),
    }),
  )
  const options = mailItems(many, {}, now)
  assert.equal(options.length, 60)
  for (const delta of [-1, 1] as const) {
    let item: MailItem | null = null
    const seen = new Set<string>()
    for (let i = 0; i < options.length; i++) {
      item = stepMail(options, item, delta)
      assert.ok(item)
      seen.add(item.id)
      assert.equal(item, options[delta > 0 ? i : options.length - i - 1])
    }
    assert.equal(seen.size, 60)
    assert.equal(stepMail(options, item, delta), options.at(delta > 0 ? 0 : -1))
    assert.equal(stepMail([], item, delta), null)
    assert.equal(stepMail([options[4]], item, delta), options[4])
    const moved = mailChoices(mailItems(many, { 'message-17': '一笔草稿' }, now), allMail).rows
    assert.equal(stepMail(moved, options[17], delta), moved.at(delta))
  }
  assert.deepEqual(mailChoices(options, { ...allMail, query: '0059' }).rows, [options[59]])
})

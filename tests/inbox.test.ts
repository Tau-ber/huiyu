import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/main/store'
import { SocialHub } from '../src/main/social/hub'
import { Vault } from '../src/main/vault'
import type { Letter, SocialCommand } from '../src/shared/social'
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
    assert.ok((await hub.run({ op: 'clearDone', ids: selection })).error)
    assert.deepEqual(hub.snapshot(), before)
  }
  const selected = ids(before.letters, { platform: 'qq', status: 'sent' })
  const fresh = await create({ op: 'example', platform: 'qq', actor: '小唐', text: '新收到的来信' })
  await reply(fresh.id)
  await run({ op: 'clearDone', ids: selected })
  assert.deepEqual(
    hub.snapshot().letters.map((m) => m.id),
    [fresh.id, d.id, b.id],
  )
})

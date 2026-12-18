import assert from 'node:assert/strict'
import { test } from 'node:test'
import { actions, defaultMapping } from '../src/device'
import { firstPair, compareOptions } from '../src/shared/layout-compare'
import { differences, labels, type LayoutBook, type NamedLayout } from '../src/shared/layouts'
import { setup } from './layout-fixture'

const home = { mapping: defaultMapping, dial: 'person' } as const
const sample = (id: string, name: string = id): NamedLayout => ({ ...home, id, name })
function library(items: NamedLayout[], pinned: string[] = []): LayoutBook {
  return {
    current: home,
    previous: { ...home, dial: 'room' },
    revision: 'snapshot',
    damaged: [],
    items,
    pinned,
  }
}

test('没有两套可用副本时不对比，当前设置、上一步、损坏项都不占位置', () => {
  const b = library([], ['lost'])
  b.damaged.push({ id: 'lost', name: '无法读取' })
  assert.equal(firstPair(b), undefined)
  b.items.push(sample('a'))
  assert.equal(firstPair(b), undefined)
  assert.deepEqual(compareOptions(b, b.items[0], ''), [])
  b.items.push(sample('b'))
  assert.deepEqual(firstPair(b), b.items)
})

test('默认选择尊重固定顺序，一套固定时用列表的第一套其他方案补齐，原列表顺序保留', () => {
  const a = sample('a')
  const b = sample('b')
  const c = sample('c')
  const items = [a, b, c]
  for (const [pins, expected] of [
    [[], [a, b]],
    [['a'], [a, b]],
    [['b'], [b, a]],
    [['c'], [c, a]],
    [
      ['c', 'b'],
      [c, b],
    ],
    [
      ['b', 'c'],
      [b, c],
    ],
    [
      ['old', 'c'],
      [c, a],
    ],
  ] as const) {
    const book = library(items, [...pins])
    const before = structuredClone(book)
    assert.deepEqual(firstPair(book), expected)
    assert.deepEqual(book, before)
  }
})

test('候选使用编号排除另一侧，允许同内容异名。全半角、大小写、连续空格与尾号都可检索', () => {
  const other = sample('other', '项目 ＳＵ７  安静（1）')
  const left = sample('left', '项目 ＳＵ７  安静（2）')
  const right = sample('right', '项目 su7 安静（3）')
  const next = sample('next', '项目复盘🎧')
  next.mapping = defaultMapping.with(2, 'ask')
  const b = library([other, left, right, next], ['left', 'other'])
  assert.deepEqual(compareOptions(b, other, '  su7    安静  '), [
    { item: left, count: 0, pinned: true },
    { item: right, count: 0, pinned: false },
  ])
  assert.deepEqual(compareOptions(b, other, '(1)'), [])
  assert.deepEqual(
    compareOptions(b, other, '（3）').map((x) => x.item),
    [right],
  )
  assert.deepEqual(
    compareOptions(b, other, '(2)').map((x) => x.item),
    [left],
  )
  assert.deepEqual(compareOptions(b, other, '🎧'), [{ item: next, count: 1, pinned: false }])
  assert.deepEqual(
    compareOptions(b, other, '  ').map((x) => x.item),
    [left, right, next],
  )
  assert.deepEqual(compareOptions(b, other, '   不存在'), [])
})

test('逐键对照所有动作组合，保留留空、继续和停止的实际中文含义', () => {
  for (const [i] of defaultMapping.entries())
    for (const a of actions)
      for (const b of actions) {
        const before = { ...home, mapping: defaultMapping.with(i, a) }
        const after = { ...home, mapping: defaultMapping.with(i, b) }
        const expected = a === b ? [] : [{ key: 'K0' + (i + 1), before: labels[a], after: labels[b] }]
        assert.deepEqual(differences(before, after), expected)
      }
})

test('九键与旋钮的 1024 种差异组合逐一核对，交换左右只交换文字，不改变数量、顺序和原件', () => {
  const first = sample('first')
  const second = sample('second')
  const b = library([first, second])
  for (let mask = 0; mask < 1024; mask++) {
    second.mapping = defaultMapping.map((a, i) => (mask & (1 << i) ? 'resume' : a))
    second.dial = mask & 512 ? 'room' : 'person'
    const expected = defaultMapping.flatMap((a, i) =>
      mask & (1 << i) ? [{ key: 'K0' + (i + 1), before: labels[a], after: '续聊清单' }] : [],
    )
    if (mask & 512) expected.push({ key: '旋钮', before: '选择角色', after: '选择会话' })
    const before = structuredClone(b)
    assert.deepEqual(differences(first, second), expected)
    assert.deepEqual(
      differences(second, first),
      expected.map(({ key, before, after }) => ({ key, before: after, after: before })),
    )
    assert.equal(compareOptions(b, first, '')[0].count, expected.length)
    assert.deepEqual(b, before)
  }
})

test('满库 16 套交叉对照全部 240 对，比较不写入 SQLite，固定和恢复点在重启前后完全一致', async (t) => {
  const { run, change, list, store, reload } = setup(t)
  for (let n = 0; n < 16; n++) {
    const mapping = defaultMapping.map((a, i) => (n & (1 << (i % 4)) ? 'memory' : a))
    await run({ op: 'map', mapping, dial: n % 3 ? 'room' : 'person' })
    await change({ action: 'save', name: '已存 ' + n, pin: n === 6 || n === 15 })
  }
  const book = await change({ action: 'swapPins' })
  const original = structuredClone(book)
  const changes = () => store().all('SELECT total_changes() AS writes')
  const before = changes()
  assert.deepEqual(
    firstPair(book)?.map((item) => item.name),
    ['已存 15', '已存 6'],
  )
  let seen = 0
  for (const a of book.items) {
    const options = compareOptions(book, a, '')
    assert.equal(options.length, 15)
    for (const { item: b, count, pinned } of options) {
      assert.notEqual(a.id, b.id)
      const keyCount = a.mapping.filter((action, i) => action !== b.mapping[i]).length
      assert.equal(count, keyCount + Number(a.dial !== b.dial))
      assert.equal(pinned, book.pinned.includes(b.id))
      seen++
    }
  }
  assert.equal(seen, 240)
  assert.deepEqual(changes(), before)
  assert.deepEqual(book, original)
  assert.deepEqual(await list(), original)
  reload()
  assert.deepEqual(await list(), original)
  assert.deepEqual(store().all('PRAGMA foreign_key_check'), [])
})

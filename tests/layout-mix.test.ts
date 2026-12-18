import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { actions } from '../src/device'
import { archiveProcessor } from '../src/main/archive'
import { context } from '../src/shared/api'
import { editCopy, startCopy } from '../src/shared/layout-copy'
import { firstPair, type LayoutPair } from '../src/shared/layout-compare'
import {
  currentPair,
  mixEdit,
  mixName,
  mixRows,
  positionLabel,
  bindingLabel,
} from '../src/shared/layout-mix'
import {
  layoutLimit,
  layoutNameKey,
  nameProblem,
  savedNames,
  type Layout,
  type LayoutBook,
  type NamedLayout,
} from '../src/shared/layouts'
import { setup } from './layout-fixture'

const left: NamedLayout = {
  id: 'one',
  name: '白天办公',
  mapping: ['continue', 'stop', 'new', 'prev', 'confirm', 'next', 'mode', 'none', 'phrases'],
  dial: 'person',
}
const right: NamedLayout = {
  id: 'two',
  name: '夜间写代码',
  mapping: ['stop', 'continue', 'ask', 'next', 'prev', 'confirm', 'memory', 'resume', 'none'],
  dial: 'room',
}
const pair: LayoutPair = [left, right]
function expected(mask: number): Layout {
  return {
    mapping: left.mapping.map((action, index) => (mask & (1 << index) ? right.mapping[index] : action)),
    dial: mask & 512 ? 'room' : 'person',
  }
}
const positions = (mask: number) => Array.from({ length: 10 }, (_, i) => i).filter((i) => mask & (1 << i))
function inserted(before: LayoutBook, after: LayoutBook, name: string, layout: Layout) {
  const item = after.items.at(-1)!
  assert.ok(item.id && !savedNames(before).some((s) => s.id === item.id))
  assert.notEqual(before.revision, after.revision)
  assert.deepEqual(item, { name, id: item.id, mapping: layout.mapping, dial: layout.dial })
  assert.deepEqual(after, { ...before, revision: after.revision, items: [...before.items, item] })
  return item
}
async function seed(t: TestContext) {
  const api = setup(t)
  for (const { name, mapping, dial } of pair) {
    await api.run({ op: 'map', mapping, dial })
    await api.change({ action: 'save', name, pin: true })
  }
  await api.run({ op: 'map', mapping: left.mapping.with(6, 'resume'), dial: 'room' })
  await api.run({ op: 'virtual', value: true })
  const before = await api.list()
  const saved = firstPair(before)!
  assert.deepEqual(
    saved.map((s) => s.name),
    pair.map((s) => s.name),
  )
  assert.deepEqual(before.previous, expected(1023))
  return { ...api, before, saved }
}

test('组合建议名保留两侧名称，避让同名、全角、空格、编号和 24 字上限，不切开组合字符', () => {
  const base = left.name + ' + ' + right.name
  assert.equal(mixName(pair, []), base)
  const used = [left.name + '  ＋  ' + right.name, base + '(２)', base + '（4）'].map((name, i) => ({
    name,
    id: String(i),
  }))
  assert.equal(mixName(pair, used), base + '（3）')
  for (const a of [
    '桌面',
    '周'.repeat(23) + '甲',
    '🌐'.repeat(24),
    'a\u0301'.repeat(12),
    '界' + '\u0300'.repeat(23),
  ])
    for (const b of ['编程', '周'.repeat(23) + '乙', '🌈'.repeat(24), 'b\u0301'.repeat(12)]) {
      const saved: { id: string; name: string }[] = []
      for (let n = 0; n < layoutLimit; n++) {
        const name = mixName(
          [
            { ...left, name: a },
            { ...right, name: b },
          ],
          saved,
        )
        assert.equal(nameProblem(name, saved), undefined)
        assert.ok(name.includes(' + '))
        assert.doesNotMatch(name, /\uFFFD|[ab]…|…\u0301/u)
        if (a.endsWith('甲') && b.endsWith('乙')) assert.match(name, /甲 \+ .*乙/)
        saved.push({ id: String(n), name })
      }
    }
})

test('九键和旋钮的 1024 种组合正反顺序一致。每次选取可撤销并重做，无重复或多余的自定义动作', () => {
  const untouched = structuredClone(pair)
  for (let mask = 0; mask < 1024; mask++) {
    const indices = positions(mask)
    let d = startCopy(left)
    for (const i of indices.toReversed()) d = editCopy(d, { type: 'take', source: right, position: i })
    assert.deepEqual(d.layout, expected(mask))
    assert.deepEqual(
      mixRows(pair, d.layout).map((r) => r.origin),
      Array.from({ length: 10 }, (_, i) => (indices.includes(i) ? 'B' : 'A')),
    )
    assert.deepEqual(mixEdit(pair, '  共用键位  ', d.layout), {
      action: 'mix',
      id: 'one',
      other: 'two',
      name: '共用键位',
      fromB: indices,
      changes: [],
    })
    assert.deepEqual(mixEdit([right, left], '反向', d.layout).fromB, positions(1023 ^ mask))
    assert.equal(d.past.length, indices.length)
    for (const _ of indices) d = editCopy(d, { type: 'undo' })
    assert.deepEqual(d.layout, expected(0))
    for (const _ of indices) d = editCopy(d, { type: 'redo' })
    assert.deepEqual(d.layout, expected(mask))
  }
  assert.deepEqual(pair, untouched)
})

test('选择同一动作不增加步骤，整套选用只需一步撤销，切到自由改键后仍能回到指定来源', () => {
  let d = startCopy(left)
  for (const i of [NaN, -1, 1.5, 10, 99])
    assert.equal(editCopy(d, { type: 'take', source: right, position: i }), d)
  d = editCopy(d, { type: 'take', source: right, position: 2 })
  const single = d
  assert.equal(editCopy(single, { type: 'take', source: right, position: 2 }), single)
  d = editCopy(d, { type: 'restore', original: right })
  assert.equal(d.past.length, 2)
  assert.deepEqual(d.layout, expected(1023))
  d = editCopy(d, { type: 'undo' })
  assert.deepEqual(d.layout, single.layout)
  assert.equal(d.position, 2)
  d = editCopy(d, { type: 'bind', action: 'phrases' })
  assert.equal(d.future.length, 0)
  assert.equal(mixRows(pair, d.layout)[2].origin, 'custom')
  d = editCopy(d, { type: 'take', source: left, position: 2 })
  assert.deepEqual(d.layout, expected(0))
  assert.equal(positionLabel(9), '旋钮')
  assert.equal(bindingLabel(right, 9), '选择会话')
  assert.equal(bindingLabel(d.layout, 2), '新会话')
})

test('异名同键在两侧共用，额外改键和旋钮覆盖单独表示，再选回原值会清除覆盖', () => {
  const same: LayoutPair = [left, { ...right, mapping: left.mapping.slice(), dial: left.dial }]
  assert.ok(mixRows(same, left).every(({ origin, different }) => origin === 'both' && !different))
  let d = editCopy(startCopy(left), { type: 'swap', other: 1 })
  d = editCopy(d, { type: 'take', source: right, position: 9 })
  assert.deepEqual(mixEdit(same, '临时', d.layout), {
    action: 'mix',
    id: 'one',
    other: 'two',
    name: '临时',
    changes: [
      { index: 0, action: 'stop' },
      { index: 1, action: 'continue' },
    ],
    fromB: [],
    dial: 'room',
  })
  assert.equal(mixRows(same, d.layout).filter((r) => r.origin === 'custom').length, 3)
  d = editCopy(d, { type: 'restore', original: same[1] })
  assert.deepEqual(mixEdit(same, '临时', d.layout), {
    action: 'mix',
    id: 'one',
    other: 'two',
    name: '临时',
    changes: [],
    fromB: [],
  })
})

test('1024 套组合逐次用独立 SQLite 事务保存和删除，32 次重启，原方案、当前配置、两个固定入口和上一次设置不变', async (t) => {
  const { change, run, store, list, reload, before, saved } = await seed(t)
  const tables = () =>
    ['key_layout_pins', 'key_history', 'settings', 'last_visit'].map((table) =>
      store().all('SELECT * FROM ' + table),
    )
  const writes = () => store().all<{ n: number }>('SELECT total_changes() n')[0].n
  const profile = structuredClone(store().profile)
  const state = async () => {
    const { version, ...snapshot } = (await run({ op: 'read' })).state
    return snapshot
  }
  const initial = await state()
  for (let mask = 0; mask < 1024; mask++) {
    const name = '双源测试 ' + mask
    // Profile loading can reorder the JSON keys. Take a byte-level snapshot
    // for this insert and compare the decoded values across restarts.
    const untouched = tables()
    const n = writes()
    const itemSet = await change(
      {
        action: 'mix',
        name,
        id: saved[0].id,
        other: saved[1].id,
        fromB: positions(mask).reverse(),
        changes: [],
      },
      before.revision,
    )
    assert.equal(writes(), n + 1)
    assert.deepEqual(tables(), untouched)
    const item = inserted(before, itemSet, name, expected(mask))
    const config = store().all<{ config: string }>('SELECT config FROM key_layouts WHERE id=?', item.id)[0]
      .config
    assert.deepEqual(JSON.parse(config), expected(mask))
    if ((mask + 1) % 32 === 0) {
      reload()
      assert.deepEqual(await list(), itemSet)
      assert.deepEqual(store().profile, profile)
      assert.deepEqual(await state(), initial)
    }
    assert.deepEqual(await change({ action: 'delete', id: item.id }, itemSet.revision), before)
  }
  assert.deepEqual(store().profile, profile)
  assert.deepEqual(await state(), initial)
})

test('全量覆盖自由改键的 234 种动作和旋钮组合，所有来源与额外编辑按实际结果保存', async (t) => {
  const { change, before, saved } = await seed(t)
  let i = 0
  for (let k = 0; k < 9; k++)
    for (const action of actions)
      for (const dial of ['person', 'room'] as const) {
        const base = expected(0b101010101)
        const result = { mapping: base.mapping.with(k, action), dial }
        const name = '细调 ' + ++i
        const command = mixEdit(saved, name, result)
        const reverse = mixEdit([saved[1], saved[0]], name, result)
        const written = await change(i % 2 ? command : reverse, before.revision)
        const item = inserted(before, written, name, result)
        assert.deepEqual(await change({ action: 'delete', id: item.id }), before)
      }
  assert.equal(i, 234)
})

test('组合是独立的已存方案。替换并删除来源后，可改名、固定、继续组合、切换和两次恢复', async (t) => {
  const { change, list, apply, reload, before, saved } = await seed(t)
  const result = expected(0b1000000100)
  const added = await change(mixEdit(saved, '原组合', result))
  const item = inserted(before, added, '原组合', result)
  await change({ action: 'replace', id: saved[0].id })
  await change({ action: 'delete', id: saved[1].id })
  await change({ action: 'rename', id: item.id, name: '通勤' })
  const pinned = await change({ action: 'pin', id: item.id })
  const [a, b] = firstPair(pinned)!
  assert.deepEqual(b, { ...item, name: '通勤' })
  const another = await change(mixEdit([a, b], '下个组合', expected(7)))
  inserted(pinned, another, '下个组合', expected(7))
  await change({ action: 'delete', id: a.id })
  const applied = await apply({ type: 'saved', id: b.id })
  assert.deepEqual(applied.current, result)
  assert.deepEqual(applied.previous, before.current)
  reload()
  assert.deepEqual(await list(), applied)
  assert.deepEqual((await apply({ type: 'previous' })).current, before.current)
  assert.deepEqual(await apply({ type: 'previous' }), applied)
})

test('组合必须来自本库两条不同、可读取的已存记录，不能用内置名称、外库编号、已损坏方案或同名替代', async (t) => {
  const { saved, reject, store, before, list, change } = await seed(t)
  const other = await seed(t)
  const cmd = { op: 'layouts', revision: before.revision, ...mixEdit(saved, '另存', expected(137)) }
  for (const bad of [
    null,
    false,
    0,
    '',
    '旧名称',
    '默认',
    saved[1].name,
    other.saved[1].id,
    {},
    undefined,
  ]) {
    await reject({ ...cmd, other: bad })
    await reject({ ...cmd, id: bad })
  }
  await reject({ ...cmd, other: saved[0].id }, /不同/)
  await reject({ ...cmd, action: 'copy' }, /修改内容/)
  assert.deepEqual(await list(), before)
  store().run("UPDATE key_layouts SET config='bad' WHERE id=?", saved[1].id)
  const broken = await list()
  assert.ok(!currentPair(broken, saved))
  await reject({ ...cmd, revision: broken.revision }, /两套/)
  await change({ action: 'delete', id: saved[1].id })
  const newBook = await change({ action: 'save', name: saved[1].name })
  assert.notEqual(newBook.items.at(-1)!.id, saved[1].id)
  assert.ok(!currentPair(newBook, saved))
  await reject({ ...cmd, revision: newBook.revision }, /两套/)
  assert.deepEqual(await list(), newBook)
})

test('位置只能选择一次。拒绝越界、重复、稀疏、无差异或与手动动作冲突的来源参数', async (t) => {
  const { saved, list, reject, before, store } = await seed(t)
  const cmd = { op: 'layouts', revision: before.revision, ...mixEdit(saved, '另存', expected(513)) }
  const writes = () => store().all<{ n: number }>('SELECT total_changes() n')[0].n
  const n = writes()
  for (const fromB of [
    undefined,
    null,
    {},
    '2',
    new Array(2),
    [0, 0],
    [9, 9],
    [-1],
    [10],
    [0.3],
    [true],
    [null],
    [undefined],
    [NaN],
    [Infinity],
    ['0'],
    [[]],
    Array(11).fill(0),
    Object.assign([1], { meta: 'other' }),
  ])
    await reject({ ...cmd, fromB })
  for (const changes of [
    undefined,
    null,
    {},
    false,
    [{}],
    new Array(2),
    [{ index: 0, action: 'none' }],
    [{ index: 9, action: 'none' }],
    [{ index: 2, action: 'ask' }],
    [{ index: 2, action: 'new' }],
    [
      { index: 1, action: 'none' },
      { index: 1, action: 'prev' },
    ],
    [{ index: 3, action: 'continue', name: '隐藏数据' }],
    [{ index: 1, action: 'send' }],
    [{ index: '4', action: 'none' }],
  ])
    await reject({ ...cmd, changes })
  for (const dial of ['room', 'person', null, 'bad', 1]) await reject({ ...cmd, dial })
  for (const name of ['默认', '  ', '\u2800', '控制\u200b', '太'.repeat(25), saved[0].name])
    await reject({ ...cmd, name })
  for (const extra of [
    { mapping: left.mapping },
    { preset: '编程' },
    { pin: true },
    { virtual: true },
    { shortcut: true },
    { token: 'external' },
    { text: '不能发出' },
    { source: { type: 'previous' } },
    { apply: true },
    { layout: {} },
  ])
    await reject({ ...cmd, ...extra })
  assert.deepEqual(await list(), before)
  assert.equal(writes(), n)
})

test('来源相同时可自定义旋钮、原样保留或自由改键，不能虚构来自 B 的差异', async (t) => {
  const { change, apply, saved, reject, list } = await seed(t)
  await apply({ type: 'saved', id: saved[0].id })
  const b = await change({ action: 'replace', id: saved[1].id })
  const same = firstPair(b)!
  const request = mixEdit(same, '保持一致', expected(0))
  assert.deepEqual(request.fromB, [])
  for (let i = 0; i < 10; i++)
    await reject({ op: 'layouts', ...request, fromB: [i], revision: b.revision }, /相同|无效/)
  assert.deepEqual(await list(), b)
  const added = await change(request)
  inserted(b, added, request.name, expected(0))
  const edit = mixEdit(same, '修改旋钮', expected(516))
  assert.deepEqual(edit.fromB, [])
  assert.deepEqual(edit.changes, [{ index: 2, action: 'ask' }])
  assert.equal(edit.dial, 'room')
  inserted(added, await change(edit), edit.name, expected(516))
})

test('同一组合草稿不能跨版本提交。改名和调序可重新核对，来源改键或删除不能带入旧选择', async (t) => {
  const { saved, before, change, reject, run, list } = await seed(t)
  const source = structuredClone(saved)
  const edit = mixEdit(source, '常用组合', expected(701))
  const submit = (b: LayoutBook) => reject({ ...edit, op: 'layouts', revision: b.revision }, /刷新/)
  const reversed = await change({ action: 'swapPins' })
  await submit(before)
  const renamed = await change({ action: 'rename', id: source[1].id, name: '名称更新了' })
  await submit(reversed)
  const newPair = currentPair(renamed, source)!
  assert.equal(newPair[0].id, source[0].id)
  assert.equal(newPair[1].name, '名称更新了')
  assert.deepEqual(mixEdit(newPair, edit.name, expected(701)), edit)
  await run({ op: 'dial', dial: 'person' })
  await submit(renamed)
  const changed = await list()
  const overwritten = await change({ action: 'replace', id: source[1].id })
  await submit(changed)
  const removed = await change({ action: 'delete', id: source[0].id })
  await submit(overwritten)
  assert.equal(currentPair(removed, source), undefined)
  assert.deepEqual(await list(), removed)
})

test('损坏的旁项保留原名和位置。三个并发请求竞争最后一个空位时仅插入一套', async (t) => {
  const { saved, run, change, reject, store, list, reload } = await seed(t)
  const reserved = mixName(saved, [])
  await change({ action: 'save', name: reserved })
  for (let i = 3; i < layoutLimit - 1; i++) await change({ action: 'save', name: '键位 ' + i })
  store().run("UPDATE key_layouts SET config='bad' WHERE normalized=?", layoutNameKey(reserved))
  const b = await list()
  assert.equal(b.damaged.length, 1)
  const name = mixName(saved, savedNames(b))
  assert.equal(name, reserved + '（2）')
  const cmd = { op: 'layouts' as const, revision: b.revision, ...mixEdit(saved, name, expected(515)) }
  await reject({ ...cmd, name: reserved }, /同名/)
  const [first] = await Promise.all([
    run(cmd),
    reject(cmd, /刷新/),
    reject({ ...cmd, name: '另一个' }, /刷新/),
  ])
  const full = await list()
  inserted(b, full, name, expected(515))
  assert.deepEqual(first.layouts, full)
  assert.equal(savedNames(full).length, layoutLimit)
  await reject({ ...cmd, revision: full.revision, name: '不能添加' }, /最多/)
  reload()
  assert.deepEqual(await list(), full)
})

test('插入后失败会回滚组合。相同版本和选择可再次保存，不产生残损项', async (t) => {
  const { saved, store, before, change, reject, list, reload } = await seed(t)
  const edit = mixEdit(saved, '写入重试', expected(523))
  store().db.exec(
    "CREATE TEMP TRIGGER fail_mix AFTER INSERT ON key_layouts BEGIN SELECT RAISE(ABORT,'模拟组合中断'); END",
  )
  await reject({ op: 'layouts', revision: before.revision, ...edit }, /模拟组合中断/)
  assert.deepEqual(await list(), before)
  assert.equal(store().all('SELECT * FROM key_layouts').length, 2)
  store().db.exec('DROP TRIGGER fail_mix')
  const added = await change(edit, before.revision)
  inserted(before, added, edit.name, expected(523))
  reload()
  assert.deepEqual(await list(), added)
})

test('组合、两个来源的名称与编号都留在键位库内，不带入对话、模型请求、角色卡或私人备份', async (t) => {
  const { db, store, change, list, run, saved } = await seed(t)
  const b = await change(mixEdit(saved, '本机专用组合', expected(729)))
  const person = store().people()[1].id
  await run({ op: 'person', id: person })
  await run({ op: 'mode', mode: '编程' })
  const state = (await run({ op: 'read' })).state
  assert.deepEqual(await list(), b)
  const raw = await archiveProcessor()({ op: 'encode', db, profile: store().profile })
  assert.ok('value' in raw && raw.value instanceof Uint8Array)
  for (const data of [
    JSON.stringify(state),
    JSON.stringify(context(state, false, '检查一下')),
    store().export(person),
    Buffer.from(raw.value).toString('utf8'),
  ]) {
    for (const item of b.items) {
      assert.ok(!data.includes(item.id))
      assert.ok(!data.includes(item.name))
    }
    assert.ok(!data.includes('fromB'))
  }
  assert.deepEqual(state.lines, [])
})

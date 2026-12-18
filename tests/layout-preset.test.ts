import assert from 'node:assert/strict'
import { test } from 'node:test'
import { actions, defaultMapping, presets, type Action } from '../src/device'
import { archiveProcessor } from '../src/main/archive'
import { context } from '../src/shared/api'
import { copyEdit, editCopy, presetEdit, presetName, startCopy } from '../src/shared/layout-copy'
import {
  differences,
  layoutLimit,
  layoutNameKey,
  nameProblem,
  savedNames,
  type Layout,
  type LayoutBook,
  type LayoutPreset,
} from '../src/shared/layouts'
import { setup } from './layout-fixture'

const keys: Action[] = ['continue', 'stop', 'new', 'prev', 'confirm', 'next', 'mode', 'none', 'none']
const examples: LayoutPreset[] = [
  { name: '默认', mapping: keys, dial: 'person' },
  { name: '日常', mapping: keys.with(6, 'memory'), dial: 'person' },
  { name: '编程', mapping: keys.with(2, 'ask').with(6, 'new'), dial: 'room' },
]
const [standard, daily, code] = examples
const edited: Layout = { mapping: code.mapping.with(6, 'resume'), dial: 'person' }
const onlyLayout = ({ mapping, dial }: Layout): Layout => ({ mapping, dial })

function verifyInsert(before: LayoutBook, after: LayoutBook, name: string, expected: Layout) {
  const item = after.items.at(-1)!
  assert.ok(item.id && !savedNames(before).some((row) => row.id === item.id))
  assert.notEqual(before.revision, after.revision)
  assert.deepEqual(item, { id: item.id, name, ...onlyLayout(expected) })
  assert.deepEqual(after, { ...before, revision: after.revision, items: [...before.items, item] })
  return item
}

test('三套内置布局的区别只在 K03、K07 和旋钮。草稿有独立的九键数组', () => {
  assert.deepEqual(presets, examples)
  assert.deepEqual(defaultMapping, keys)
  for (const preset of presets) {
    assert.ok(differences(standard, preset).every(({ key }) => ['K03', 'K07', '旋钮'].includes(key)))
    const draft = startCopy(preset)
    assert.deepEqual(draft.layout, onlyLayout(preset))
    assert.notEqual(draft.layout.mapping, preset.mapping)
    draft.layout.mapping.fill('none')
    draft.layout.dial = 'room'
  }
  assert.deepEqual(presets, examples)
  assert.deepEqual(defaultMapping, keys)
})

test('内置方案的建议名避让全半角、隐藏字符和占用的编号，优先补第一个空位', () => {
  for (const source of presets) {
    const base = '我的' + source.name
    const used = [' ' + base + ' ', '我\ufe0f的' + source.name + '(２)', base + '（4）'].map((name, i) => ({
      id: String(i),
      name,
    }))
    assert.equal(presetName(source, []), base)
    assert.equal(presetName(source, used), base + '（3）')
    for (let i = 0; i < layoutLimit; i++) {
      const name = presetName(source, used)
      assert.equal(nameProblem(name, used), undefined)
      used.push({ id: 'item-' + i, name })
    }
    assert.equal(presetName(source, used), base + '（20）')
  }
})

test('三套内置方案的 3072 种位置组合只提交最终差异，不附带整套键位、编号或编辑历史', () => {
  let runs = 0
  for (const source of presets)
    for (let mask = 0; mask < 1024; mask++) {
      const changes: { index: number; action: Action }[] = []
      let draft = startCopy(source)
      for (let index = 8; index >= 0; index--) {
        if (!(mask & (1 << index))) continue
        const action = source.mapping[index] === 'none' ? 'resume' : 'none'
        draft = editCopy(editCopy(draft, { type: 'select', position: index }), { type: 'bind', action })
        changes.unshift({ index, action })
      }
      const dial = source.dial === 'person' ? 'room' : 'person'
      if (mask & 512)
        draft = editCopy(editCopy(draft, { type: 'select', position: 9 }), { type: 'dial', value: dial })
      const payload = presetEdit(source, '   键位检查   ', draft.layout)
      assert.deepEqual(payload, {
        action: 'fromPreset',
        preset: source.name,
        name: '键位检查',
        changes,
        ...(mask & 512 ? { dial } : {}),
      })
      assert.equal(differences(source, draft.layout).length, changes.length + Number(!!(mask & 512)))
      runs++
    }
  assert.equal(runs, 3072)
  assert.deepEqual(presets, examples)
})

test('空库可以直接用三套内置值另存。未改键时不创建上一套，应用并恢复后不改名或关联内置对象', async (t) => {
  const { list, change, reload, apply } = setup(t)
  let book = await list()
  assert.equal(book.items.length, 0)
  for (const item of examples) {
    const name = presetName(item, savedNames(book))
    const saved = await change(presetEdit(item, name, item))
    verifyInsert(book, saved, name, item)
    assert.equal(saved.previous, undefined)
    assert.deepEqual(saved.current, onlyLayout(standard))
    book = saved
  }
  reload()
  assert.deepEqual(await list(), book)
  const target = book.items.at(-1)!
  const matching = await apply({ type: 'saved', id: book.items[0].id })
  assert.deepEqual(matching, book)
  const switched = await apply({ type: 'saved', id: target.id })
  assert.deepEqual(switched.current, onlyLayout(code))
  assert.deepEqual(switched.previous, book.current)
  await change({ action: 'delete', id: target.id })
  const restored = await apply({ type: 'previous' })
  assert.deepEqual(restored.current, book.current)
  assert.deepEqual(restored.previous, onlyLayout(code))
  assert.deepEqual((await apply({ type: 'preset', name: '编程' })).current, onlyLayout(code))
  assert.deepEqual(presets, examples)
})

test('从编程新建只插入一行，保留当前自定义键、上次恢复点、两个固定位置、模拟开关与原设置', async (t) => {
  const { list, run, change, store, reload, apply } = setup(t)
  await change({ action: 'save', name: '日间', pin: true })
  await apply({ type: 'preset', name: '日常' })
  await change({ action: 'save', name: '随手记', pin: true })
  await run({ op: 'bind', index: 0, action: 'phrases' })
  await run({ op: 'virtual', value: true })
  const before = await list()
  assert.equal(before.pinned.length, 2)
  assert.deepEqual(before.previous, onlyLayout(daily))
  const profile = structuredClone(store().profile)
  const rows = () =>
    ['settings', 'key_layout_pins', 'key_history', 'last_visit'].map((table) =>
      store().all('SELECT * FROM ' + table),
    )
  const data = rows()
  const writes = () => store().all<{ n: number }>('SELECT total_changes() n')[0].n
  const n = writes()
  const next = await change(presetEdit(code, '代码复查', edited))
  assert.equal(writes(), n + 1)
  const item = verifyInsert(before, next, '代码复查', edited)
  assert.deepEqual(rows(), data)
  assert.deepEqual(store().profile, profile)
  assert.deepEqual(
    store()
      .all<{ config: string }>('SELECT config FROM key_layouts WHERE id=?', item.id)
      .map(({ config }) => JSON.parse(config)),
    [edited],
  )
  reload()
  assert.deepEqual(await list(), next)
  assert.deepEqual((await apply({ type: 'previous' })).current, onlyLayout(daily))
})

test('3 套内置配置 × 9 键 × 13 个动作 × 2 个旋钮范围共 702 次独立保存和删除，39 次重开本机库', async (t) => {
  const { list, change, run, reload } = setup(t)
  await run({ op: 'map', mapping: keys.with(8, 'phrases'), dial: 'room' })
  const before = await change({ action: 'save', name: '自用', pin: true })
  let i = 0
  for (const source of examples)
    for (let index = 0; index < 9; index++)
      for (const action of actions)
        for (const dial of ['room', 'person'] as const) {
          const expected = { mapping: source.mapping.with(index, action), dial }
          const name = '临时方案 ' + ++i
          const added = await change(presetEdit(source, name, expected), before.revision)
          const item = verifyInsert(before, added, name, expected)
          if (i % 18 === 0) {
            reload()
            assert.deepEqual(await list(), added)
          }
          assert.deepEqual(await change({ action: 'delete', id: item.id }, added.revision), before)
        }
  assert.equal(i, 702)
  assert.deepEqual(presets, examples)
  assert.deepEqual(defaultMapping, keys)
})

test('起始方案必须是内置原名，拒绝混入已存编号、来源键位、固定、设备、发送字段或伪造操作', async (t) => {
  const { list, change, reject, store } = setup(t)
  const b = await change({ action: 'save', name: '原名', pin: true })
  const command = { op: 'layouts', revision: b.revision, ...presetEdit(code, '合法新名', edited) }
  const saved = b.items[0]
  for (const preset of [
    undefined,
    null,
    0,
    false,
    [],
    {},
    '',
    ' 编程',
    '编程\u200b',
    '自定义',
    saved.id,
    saved.name,
    'previous',
    'constructor',
  ])
    await reject({ ...command, preset }, /找不到指定的内置/)
  for (const extra of [
    { id: saved.id },
    { id: undefined },
    { pin: true },
    { source: { type: 'previous' } },
    { mapping: keys },
    { settings: {} },
    { virtual: true },
    { text: '无关文字' },
    { previous: {} },
    { instead: saved.id },
    { action: 'copy', id: saved.id },
    { action: 'fromPreset', changes: Object.assign([], { name: '不应出现的字段' }) },
  ])
    await reject({ ...command, ...extra }, /修改内容无效/)
  for (const name of [
    false,
    null,
    '',
    '  ',
    '\u2800',
    '编程',
    ' 原名 ',
    '缺\r失',
    '隐\u200b藏',
    '太'.repeat(25),
  ])
    await reject({ ...command, name })
  assert.deepEqual(await list(), b)
  assert.equal(store().all('SELECT * FROM key_layouts').length, 1)
})

test('拒绝无效旋钮、稀疏数组、位置重复、越界、缺失或未定义的动作，整批无副作用', async (t) => {
  const { list, reject, change } = setup(t)
  const b = await list()
  const part = { index: 3, action: 'resume' }
  const command = { op: 'layouts', revision: b.revision, ...presetEdit(code, '完整九键', edited) }
  for (const changes of [
    undefined,
    null,
    '',
    {},
    new Array(3),
    Array(10).fill(part),
    [part, part],
    [part, null],
    [false],
    [{}],
    [[part]],
    [{ ...part, id: 1 }],
    ...[-1, 9, '3', 2.5, Infinity, null, undefined, NaN].map((index) => [{ ...part, index }]),
    ...[NaN, null, {}, '', 'macro', 'text', false, undefined].map((action) => [part, { index: 7, action }]),
  ]) {
    await reject({ ...command, changes }, /修改/)
    assert.deepEqual(await list(), b)
  }
  for (const dial of ['UNKNOWN', '', null, {}, 1]) await reject({ ...command, dial }, /旋钮/)
  const expected: Layout = { mapping: keys.map(() => 'phrases'), dial: 'person' }
  const edit = presetEdit(code, '完整九键', expected)
  assert.equal(edit.changes.length, 9)
  const after = await change({ ...edit, changes: edit.changes.reverse() }, b.revision)
  verifyInsert(b, after, edit.name, expected)
  assert.deepEqual(presets, examples)
})

test('草稿来自内置值也要核对版本，切换、固定、改名后必须刷新，刷新后不能覆盖同名项', async (t) => {
  const { apply, change, reject, list } = setup(t)
  const a = await change({ action: 'save', name: '日间' })
  const id = a.items[0].id
  const edit = presetEdit(code, '代码复查', edited)
  const command = (book: LayoutBook) => ({ op: 'layouts', revision: book.revision, ...edit })
  const switched = await apply({ type: 'preset', name: '编程' })
  await reject(command(a), /刷新/)
  const pinned = await change({ action: 'pin', id })
  await reject(command(switched), /刷新/)
  const renamed = await change({ action: 'rename', id, name: edit.name })
  await reject(command(pinned), /刷新/)
  await reject(command(renamed), /同名/)
  assert.deepEqual(await list(), renamed)
  const next = await change({ ...edit, name: '代码复查 2' }, renamed.revision)
  verifyInsert(renamed, next, '代码复查 2', edited)
})

test('损坏记录保留名称与容量，最后一个位置只接受一次保存，新建满额不影响内置切换', async (t) => {
  const { list, run, store, change, reject, apply } = setup(t)
  const reserved = '我的编程（２）'
  for (let i = 0; i < layoutLimit - 1; i++)
    await change({ action: 'save', name: i === 0 ? '我的编程' : i === 1 ? reserved : '工作键位 ' + i })
  store().run("UPDATE key_layouts SET config='unreadable' WHERE normalized=?", layoutNameKey(reserved))
  const b = await list()
  assert.equal(b.damaged.length, 1)
  const name = presetName(code, savedNames(b))
  assert.equal(name, '我的编程（3）')
  const command = { op: 'layouts' as const, revision: b.revision, ...presetEdit(code, name, edited) }
  await reject({ ...command, name: '我的编程(2)' }, /同名/)
  const [first] = await Promise.all([
    run(command),
    reject(command, /刷新/),
    reject({ ...command, name: '额外' }, /刷新/),
  ])
  const full = await list()
  assert.deepEqual(first.layouts, full)
  assert.equal(savedNames(full).length, layoutLimit)
  const inserted = verifyInsert(b, full, name, edited)
  await reject({ ...command, revision: full.revision, name: '多余' }, /最多/)
  const active = await apply({ type: 'preset', name: '日常' })
  assert.deepEqual(active.current, onlyLayout(daily))
  assert.deepEqual(active.damaged, b.damaged)
  const reduced = await change({ action: 'delete', id: inserted.id })
  assert.equal(presetName(code, savedNames(reduced)), name)
  verifyInsert(reduced, await change(presetEdit(code, name, edited)), name, edited)
})

test('在插入后触发本机写入异常会整体回滚，重启仍可用同一个版本保存，副本与起点互相独立', async (t) => {
  const { list, reload, store, change, reject } = setup(t)
  const b = await change({ action: 'save', name: '设备原配置', pin: true })
  const edit = presetEdit(code, '代码复查', edited)
  store().db.exec(
    "CREATE TEMP TRIGGER fail_preset AFTER INSERT ON key_layouts BEGIN SELECT RAISE(ABORT,'模拟写入中断'); END",
  )
  await reject({ op: 'layouts', revision: b.revision, ...edit }, /模拟写入中断/)
  assert.deepEqual(await list(), b)
  reload()
  assert.deepEqual(await list(), b)
  const added = await change(edit, b.revision)
  const source = verifyInsert(b, added, edit.name, edited)
  const duplicate = await change(copyEdit(source, '另存工作键位', daily))
  const copy = verifyInsert(added, duplicate, '另存工作键位', daily)
  await change({ action: 'replace', id: source.id })
  await change({ action: 'delete', id: source.id })
  reload()
  assert.deepEqual((await list()).items, [...b.items, copy])
  assert.deepEqual(presets, examples)
})

test('从模板新建不把方案名、编号或编辑记录带进对话、模型请求、角色卡和私人备份', async (t) => {
  const { db, list, store, run, change } = setup(t)
  const b = await change(presetEdit(code, '独立于角色的本地键位', edited))
  const person = store().people()[1].id
  await run({ op: 'person', id: person })
  await run({ op: 'mode', mode: '编程' })
  const state = (await run({ op: 'read' })).state
  assert.deepEqual(await list(), b)
  const result = await archiveProcessor()({ op: 'encode', db, profile: store().profile })
  assert.ok('value' in result && result.value instanceof Uint8Array)
  for (const data of [
    JSON.stringify(state),
    JSON.stringify(context(state, false, '检查请求')),
    JSON.stringify(store().profile),
    store().export(person),
    Buffer.from(result.value).toString(),
  ]) {
    for (const item of [b.items[0].id, b.items[0].name, 'fromPreset']) assert.ok(!data.includes(item))
  }
  assert.deepEqual(state.lines, [])
})

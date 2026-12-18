import assert from 'node:assert/strict'
import { test } from 'node:test'
import { actions, defaultMapping } from '../src/device'
import { archiveProcessor } from '../src/main/archive'
import { context } from '../src/shared/api'
import { copyEdit, copyName, dialPosition, editCopy, startCopy, undoLimit } from '../src/shared/layout-copy'
import {
  differences,
  layoutLimit,
  layoutNameLimit,
  nameProblem,
  savedNames,
  type Layout,
  type LayoutBook,
  type NamedLayout,
} from '../src/shared/layouts'
import { setup } from './layout-fixture'

const original: NamedLayout = {
  name: '晚间聊天',
  id: 'original',
  mapping: defaultMapping.with(2, 'phrases').with(6, 'resume'),
  dial: 'person',
}
function copyFrom(book: LayoutBook, name = '独立副本') {
  const source = book.items[0]
  return copyEdit(source, name, { mapping: source.mapping.with(2, 'ask'), dial: 'room' })
}
function onlyAdded(before: LayoutBook, after: LayoutBook, expected: Layout, name: string) {
  const item = after.items.at(-1)!
  assert.notEqual(after.revision, before.revision)
  assert.ok(!savedNames(before).some((s) => s.id === item.id))
  assert.deepEqual(item, { id: item.id, name, mapping: expected.mapping, dial: expected.dial })
  assert.deepEqual(after, { ...before, revision: after.revision, items: [...before.items, item] })
  return item
}
const select = (position: number) => ({ type: 'select' as const, position })

test('副本名称留出后缀空间，跳过兼容同名且不拆开表情与组合字符', () => {
  assert.equal(copyName('晚间聊天', []), '晚间聊天（副本）')
  const taken = ['Ａ B', 'A  B(副本)', 'ａ b（副本 ２）'].map((name, i) => ({ id: String(i), name }))
  assert.equal(copyName('A B', taken), 'A B（副本 3）')
  assert.equal(copyName('A B（副本 2）', taken), 'A B（副本 3）')
  for (const base of [
    '🎧'.repeat(24),
    '晚'.repeat(19) + '👍🏻回顾',
    '早'.repeat(19) + 'e\u0301早上',
    '工 位  A '.repeat(3),
  ]) {
    const reserved = [{ id: 'original', name: base }]
    for (let i = 1; i <= 15; i++) {
      const name = copyName(base, reserved)
      assert.equal(nameProblem(name, reserved), undefined)
      assert.ok(Array.from(name).length <= layoutNameLimit)
      assert.ok(!name.includes('👍') && !name.includes('e'))
      reserved.push({ id: String(i), name })
    }
  }
})

test('编辑器只操作独立副本，选位置、重复赋值和错误目标都不消耗撤销次数', () => {
  const initial = startCopy(original)
  assert.notEqual(initial.layout.mapping, original.mapping)
  assert.deepEqual(Object.keys(initial.layout).sort(), ['dial', 'mapping'])
  for (const position of [-1, 10, 1.1, NaN]) assert.equal(editCopy(initial, select(position)), initial)
  assert.equal(editCopy(initial, { type: 'undo' }), initial)
  assert.equal(editCopy(initial, { type: 'redo' }), initial)
  assert.equal(editCopy(initial, { type: 'bind', action: 'continue' }), initial)
  assert.equal(editCopy(initial, { type: 'dial', value: 'room' }), initial)
  const dial = editCopy(initial, select(dialPosition))
  assert.equal(editCopy(dial, { type: 'bind', action: 'new' }), dial)
  assert.equal(editCopy(dial, { type: 'dial', value: 'person' }), dial)
  assert.deepEqual(dial.past, [])
  assert.deepEqual(dial.future, [])
})

test('跨按键与旋钮撤销会回到修改位置，重做沿原顺序，另作修改后清空重做分支', () => {
  const init = startCopy(original)
  const first = editCopy(editCopy(init, select(2)), { type: 'bind', action: 'memory' })
  const second = editCopy(editCopy(first, select(9)), { type: 'dial', value: 'room' })
  const one = editCopy(editCopy(second, select(5)), { type: 'undo' })
  assert.equal(one.position, 9)
  assert.deepEqual(one.layout, first.layout)
  const two = editCopy(one, { type: 'undo' })
  assert.equal(two.position, 2)
  assert.deepEqual(two.layout, init.layout)
  assert.deepEqual(editCopy(editCopy(two, { type: 'redo' }), { type: 'redo' }), second)
  const fork = editCopy(one, { type: 'dial', value: 'person' })
  assert.equal(fork, one)
  const branch = editCopy(editCopy(one, select(8)), { type: 'bind', action: 'prev' })
  assert.equal(editCopy(branch, { type: 'redo' }), branch)
  assert.equal(original.mapping[2], 'phrases')
  assert.equal(original.dial, 'person')
})

test('连续 1,000 次修改后，最近 100 步逐项撤销再逐项重做，初始副本未被污染', () => {
  const source = structuredClone(original)
  let draft = startCopy(source)
  const history = [draft.layout]
  for (let i = 0; i < 1000; i++) {
    const position = i % 10
    draft = editCopy(draft, select(position))
    const { layout } = draft
    draft = editCopy(
      draft,
      position === 9
        ? { type: 'dial', value: layout.dial === 'person' ? 'room' : 'person' }
        : {
            type: 'bind',
            action: actions[(actions.indexOf(layout.mapping[position]) + 1) % actions.length],
          },
    )
    assert.notEqual(draft.layout, layout)
    history.push(draft.layout)
    assert.equal(draft.past.length, Math.min(i + 1, undoLimit))
  }
  assert.equal(undoLimit, 100)
  for (let i = 1; i <= undoLimit; i++) {
    draft = editCopy(draft, { type: 'undo' })
    assert.deepEqual(draft.layout, history.at(-i - 1))
  }
  assert.equal(editCopy(draft, { type: 'undo' }), draft)
  for (let i = 1; i <= undoLimit; i++) {
    draft = editCopy(draft, { type: 'redo' })
    assert.deepEqual(draft.layout, history.at(-undoLimit + i - 1))
  }
  assert.deepEqual(source, original)
})

test('核对 1,024 种修改组合，保存参数只传原编号、新名称与真正变化的动作', () => {
  for (let mask = 0; mask < 1024; mask++) {
    let draft = startCopy(original)
    const changes = []
    for (let i = 0; i < 9; i++) {
      if (mask & (1 << i)) {
        changes.push({ index: i, action: 'memory' })
        draft = editCopy(editCopy(draft, select(i)), { type: 'bind', action: 'memory' })
      }
    }
    if (mask & 512) draft = editCopy(editCopy(draft, select(9)), { type: 'dial', value: 'room' })
    assert.deepEqual(copyEdit(original, '  看代码  ', draft.layout), {
      action: 'copy',
      id: original.id,
      name: '看代码',
      changes,
      ...(mask & 512 ? { dial: 'room' } : {}),
    })
    assert.equal(differences(original, draft.layout).length, changes.length + Number(!!(mask & 512)))
  }
})

test('副本从指定原件取值而非当前配置，只插入一行。当前值、上一步、两个固定位置和所有设置逐字节保留', async (t) => {
  const { change, run, list, store, reload, apply } = setup(t)
  await run({ op: 'map', mapping: original.mapping, dial: 'person' })
  await change({ action: 'save', name: original.name, pin: true })
  await run({ op: 'map', mapping: defaultMapping.with(0, 'none'), dial: 'room' })
  await change({ action: 'save', name: '平时', pin: true })
  await run({ op: 'bind', index: 7, action: 'confirm' })
  await run({ op: 'virtual', value: true })
  const before = await list()
  const profile = structuredClone(store().profile)
  const sql = () =>
    ['settings', 'key_layout_pins', 'key_history', 'last_visit'].map((table) =>
      store().all('SELECT * FROM ' + table),
    )
  const rows = sql()
  const writes = () => store().all<{ n: number }>('SELECT total_changes() n')[0].n
  const n = writes()
  const saved = await change(copyFrom(before))
  assert.equal(writes(), n + 1)
  assert.deepEqual(store().profile, profile)
  assert.deepEqual(sql(), rows)
  const item = onlyAdded(
    before,
    saved,
    { mapping: original.mapping.with(2, 'ask'), dial: 'room' },
    '独立副本',
  )
  assert.deepEqual(
    store()
      .all<{ config: string }>('SELECT config FROM key_layouts WHERE id=?', item.id)
      .map((s) => JSON.parse(s.config)),
    [{ mapping: item.mapping, dial: item.dial }],
  )
  reload()
  assert.deepEqual(await list(), saved)
  assert.deepEqual((await apply({ type: 'previous' })).current, before.previous)
})

test('保持相同键位也允许另存，独立改名、替换、删除原件、切换并重启不互相影响', async (t) => {
  const { change, list, run, reload, apply } = setup(t)
  const before = await change({ action: 'save', name: '原件', pin: true })
  const [item] = before.items
  const identical = await change(copyEdit(item, '副本', item))
  const copy = onlyAdded(before, identical, item, '副本')
  await run({ op: 'dial', dial: 'room' })
  await change({ action: 'replace', id: copy.id })
  const renamed = await change({ action: 'rename', id: copy.id, name: '会话旋钮' })
  assert.deepEqual(renamed.items[0], item)
  await change({ action: 'delete', id: item.id })
  reload()
  const book = await list()
  assert.deepEqual(book.items, [{ ...copy, dial: 'room', name: '会话旋钮' }])
  assert.deepEqual(book.pinned, [])
  await apply({ type: 'preset', name: '日常' })
  assert.deepEqual((await apply({ type: 'saved', id: copy.id })).current, {
    dial: 'room',
    mapping: item.mapping,
  })
})

test('每个位置的 13 种动作与两个旋钮范围共 234 次真实保存，次次核对独立原件和重启状态', async (t) => {
  const { change, run, list, reload } = setup(t)
  await run({ op: 'map', mapping: original.mapping, dial: original.dial })
  await change({ action: 'save', name: '原件', pin: true })
  await run({ op: 'bind', index: 2, action: 'none' })
  const before = await list(),
    source = before.items[0]
  let seq = 0
  for (let i = 0; i < 9; i++)
    for (const action of actions)
      for (const dial of ['room', 'person'] as const) {
        const layout = { mapping: source.mapping.with(i, action), dial }
        const name = '副本 ' + ++seq
        const after = await change(copyEdit(source, name, layout))
        const item = onlyAdded(before, after, layout, name)
        if (seq % 18 === 0) {
          reload()
          assert.deepEqual(await list(), after)
        }
        assert.deepEqual(await change({ action: 'delete', id: item.id }), before)
      }
  assert.equal(seq, 234)
})

test('副本命令拒绝缺失或越界的动作、重复位置、伪造编号、同名及无关字段，不能代替切换和固定', async (t) => {
  const { list, change, reject } = setup(t)
  const b = await change({ action: 'save', name: 'A B' })
  const command = { op: 'layouts', revision: b.revision, ...copyFrom(b) }
  const part = command.changes[0]
  for (const invalid of [
    { changes: undefined },
    { changes: null },
    { changes: {} },
    { changes: new Array(2) },
    { changes: Array(10).fill(part) },
    { changes: [part, part] },
    { changes: [false] },
    { changes: [null] },
    { changes: [{}] },
    { changes: [{ ...part, other: true }] },
    ...[-1, 0.3, 9, Infinity, NaN, '2', {}, null].map((index) => ({ changes: [{ ...part, index }] })),
    ...['send', 'confirmExternal', 'other', {}, null, undefined].map((action) => ({
      changes: [{ index: 0, action }],
    })),
    ...['unknown', 'PERSON', 0, null, {}].map((dial) => ({ dial })),
    ...[null, false, '', '默认', ' Ａ   ｂ ', '长'.repeat(25), '无\n效'].map((name) => ({ name })),
    { id: undefined },
    { id: null },
    { id: '默认' },
    { id: 'different' },
    { mapping: defaultMapping },
    { source: { type: 'previous' } },
    { pin: true },
    { shortcut: true },
    { virtual: true },
    { text: '不可发送' },
    { instead: b.items[0].id },
  ]) {
    await reject({ ...command, ...invalid })
    assert.deepEqual(await list(), b)
  }
})

test('陈旧草稿不能跨改名、换键、变更固定位置或同名重建，也不能把副本写入另一份资料', async (t) => {
  const { list, change, reject, run } = setup(t)
  const other = setup(t)
  const first = await change({ action: 'save', name: '晨间' })
  const id = first.items[0].id
  const command = (b: LayoutBook) => ({ op: 'layouts', revision: b.revision, ...copyFrom(b) })
  await other.change({ action: 'save', name: '晨间' })
  await other.reject(command(first), /刷新/)
  const a = await change({ action: 'rename', id, name: '通勤' })
  await reject(command(first), /刷新/)
  await run({ op: 'dial', dial: 'room' })
  await reject(command(a), /刷新/)
  const b = await list()
  const pinned = await change({ action: 'pin', id })
  await reject(command(b), /刷新/)
  const newer = await change({ action: 'replace', id })
  await reject(command(pinned), /刷新/)
  await change({ action: 'delete', id })
  const rebuilt = await change({ action: 'save', name: '通勤' })
  await reject(command(newer), /刷新/)
  await reject({ ...command(newer), revision: rebuilt.revision }, /找不到/)
  assert.deepEqual(await list(), rebuilt)
})

test('最后一个位置的重复保存只接受一次。已损坏的原件不能复制，但仍计算容量', async (t) => {
  const { list, change, store, reject, run } = setup(t)
  for (let i = 0; i < layoutLimit - 1; i++) await change({ action: 'save', name: '原件' + i })
  const originalBook = await list()
  const broken = originalBook.items.at(-1)!
  store().run("UPDATE key_layouts SET config='bad' WHERE id=?", broken.id)
  const book = await list()
  const command = { op: 'layouts' as const, ...copyFrom(book), revision: book.revision }
  await reject({ ...command, id: broken.id }, /找不到/)
  await reject({ ...command, name: broken.name }, /同名/)
  const [saved] = await Promise.all([
    run(command),
    reject(command, /刷新/),
    reject({ ...command, name: '另一个' }, /刷新/),
  ])
  const full = await list()
  assert.deepEqual(saved.layouts, full)
  assert.equal(savedNames(full).length, layoutLimit)
  assert.deepEqual(full.damaged, book.damaged)
  await reject({ ...command, revision: full.revision, name: '超限' }, /最多/)
  assert.deepEqual(await list(), full)
})

test('数据库在副本插入后报错会整体回滚，同一份草稿可再次保存', async (t) => {
  const { change, run, reject, store, list, reload } = setup(t)
  await run({ op: 'bind', index: 2, action: 'phrases' })
  const b = await change({ action: 'save', name: '不要覆盖', pin: true })
  const request = copyFrom(b)
  store().db.exec(
    "CREATE TEMP TRIGGER fail_copy AFTER INSERT ON key_layouts BEGIN SELECT RAISE(ABORT,'不能写入副本'); END",
  )
  await reject({ op: 'layouts', revision: b.revision, ...request }, /不能写入副本/)
  assert.deepEqual(await list(), b)
  store().db.exec('DROP TRIGGER fail_copy')
  const saved = await change(request, b.revision)
  reload()
  assert.deepEqual(await list(), saved)
})

test('键位副本在本机角色间共用，草稿、编号和名称不进入聊天、角色卡、模型内容和私人备份', async (t) => {
  const { db, store, change, run, list } = setup(t)
  const orig = await change({ action: 'save', name: '实验键位源' })
  const copied = await change(copyFrom(orig, '副本只保存在键位库'))
  const person = store().people()[1].id
  await run({ op: 'person', id: person })
  await run({ op: 'mode', mode: '编程' })
  const state = (await run({ op: 'read' })).state
  assert.deepEqual(await list(), copied)
  const archive = await archiveProcessor()({ op: 'encode', db, profile: store().profile })
  assert.ok('value' in archive && archive.value instanceof Uint8Array)
  const text = [
    JSON.stringify(state),
    JSON.stringify(context(state, false, '帮我整理昨天的任务')),
    JSON.stringify(store().profile),
    store().export(person),
    Buffer.from(archive.value).toString(),
  ].join('\n')
  for (const item of copied.items) {
    assert.ok(!text.includes(item.id))
    assert.ok(!text.includes(item.name))
  }
  assert.deepEqual(state.lines, [])
})

test('九键 72 种有方向的对调都是一步，旋钮不参与。相同动作、重复位置或越界不产生新步骤', () => {
  const distinct: Layout = { dial: 'room', mapping: actions.slice(0, 9) }
  const before = structuredClone(distinct)
  let pairs = 0
  for (let i = 0; i < 9; i++) {
    const base = editCopy(startCopy(distinct), select(i))
    for (const bad of [i, -1, NaN, 0.1, 9, 99])
      assert.equal(editCopy(base, { type: 'swap', other: bad }), base)
    for (let j = 0; j < 9; j++) {
      if (i === j) continue
      const swapped = editCopy(base, { type: 'swap', other: j })
      assert.equal(swapped.past.length, 1)
      assert.deepEqual(swapped.layout, {
        dial: 'room',
        mapping: before.mapping.map((key, index) =>
          index === i ? before.mapping[j] : index === j ? before.mapping[i] : key,
        ),
      })
      const undone = editCopy(swapped, { type: 'undo' })
      assert.deepEqual(undone.layout, distinct)
      assert.deepEqual(editCopy(undone, { type: 'redo' }), swapped)
      assert.deepEqual(editCopy(swapped, { type: 'swap', other: j }).layout, distinct)
      pairs++
    }
  }
  assert.deepEqual(distinct, before)
  assert.equal(pairs, 72)
  const dial = editCopy(startCopy(original), select(dialPosition))
  assert.equal(editCopy(dial, { type: 'swap', other: 1 }), dial)
  const identical = editCopy(startCopy(original), select(8))
  assert.equal(editCopy(identical, { type: 'swap', other: 7 }), identical)
})

test('全部还原只重置临时布局，一次撤销恢复整份编辑，恢复后保存不夹带历史值', () => {
  const base = startCopy(original)
  let draft = editCopy(base, { type: 'swap', other: 2 })
  draft = editCopy(editCopy(draft, select(9)), { type: 'dial', value: 'room' })
  const reset = editCopy(draft, { type: 'restore', original })
  assert.deepEqual(reset.layout, base.layout)
  assert.equal(reset.past.length, draft.past.length + 1)
  assert.equal(editCopy(reset, { type: 'restore', original }), reset)
  assert.deepEqual(editCopy(reset, { type: 'undo' }).layout, draft.layout)
  assert.deepEqual(copyEdit(original, '恢复原样', reset.layout), {
    action: 'copy',
    id: original.id,
    name: '恢复原样',
    changes: [],
  })
})

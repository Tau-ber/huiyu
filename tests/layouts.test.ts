import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaultMapping, presets } from '../src/device'
import { archiveProcessor } from '../src/main/archive'
import type { Command } from '../src/shared/api'
import { differences, sameLayout, layoutLimit, nameProblem, type Layout } from '../src/shared/layouts'
import { setup } from './layout-fixture'

const custom: Layout = {
  mapping: ['phrases', 'stop', 'ask', 'prev', 'confirm', 'next', 'resume', 'none', 'none'],
  dial: 'room',
}
const restore = { type: 'previous' } as const
const home = { type: 'preset', name: '默认' } as const

test('初次读取不改键，不生成历史或启用设备。差异包含九键和旋钮，顺序稳定', async (t) => {
  const { list, apply, reject } = setup(t)
  const initial = await list()
  assert.deepEqual(initial.items, [])
  assert.equal(initial.previous, undefined)
  assert.deepEqual(initial.current, { mapping: defaultMapping, dial: 'person' })
  assert.deepEqual(differences(initial.current, custom), [
    { key: 'K01', before: '继续', after: '聊天常用语' },
    { key: 'K03', before: '新会话', after: '快速提问' },
    { key: 'K07', before: '切换模式', after: '续聊清单' },
    { key: '旋钮', before: '选择角色', after: '选择会话' },
  ])
  await reject({ op: 'layouts', action: 'switch', source: restore, revision: initial.revision }, /找不到/)
  assert.deepEqual(await apply(home), initial)
  for (const preset of presets) {
    const next = await apply({ type: 'preset', name: preset.name })
    assert.ok(sameLayout(preset, next.current))
    assert.deepEqual(next.current.mapping.slice(7), ['none', 'none'])
  }
})

test('保存、改名、更新和删除都是明确操作，独立副本不会跟随当前设置变化', async (t) => {
  const { run, change, list, apply, reload } = setup(t)
  await run({ op: 'map', ...custom })
  const first = await change({ action: 'save', name: '  会话  ' })
  const { id } = first.items[0]
  assert.deepEqual(first.items, [{ id, name: '会话', ...custom }])
  const renamed = await change({ action: 'rename', id, name: '夜间' })
  assert.deepEqual(renamed.items, [{ id, name: '夜间', ...custom }])
  assert.deepEqual(renamed.previous, first.previous)
  const defaults = await apply(home)
  assert.deepEqual(defaults.items, renamed.items)
  const replaced = await change({ action: 'replace', id })
  assert.deepEqual(replaced.items, [{ id, name: '夜间', ...defaults.current }])
  assert.deepEqual(replaced.previous, custom)
  reload()
  assert.deepEqual(await list(), replaced)
  await apply(restore)
  const selected = await apply({ type: 'saved', id })
  const deleted = await change({ action: 'delete', id })
  assert.deepEqual(deleted.items, [])
  assert.deepEqual(deleted.current, selected.current)
  assert.deepEqual(deleted.previous, custom)
  assert.deepEqual((await apply(restore)).current, custom)
})

test('快速逐键修改只更新目标键，旋钮和还原动作各占一次历史，原样写入不丢失恢复点', async (t) => {
  const { run, list, apply, reload } = setup(t)
  await Promise.all([
    run({ op: 'bind', index: 0, action: 'phrases' }),
    run({ op: 'bind', index: 6, action: 'resume' }),
  ])
  const two = await list()
  assert.deepEqual(two.current.mapping, defaultMapping.with(0, 'phrases').with(6, 'resume'))
  assert.deepEqual(two.previous?.mapping, defaultMapping.with(0, 'phrases'))
  await run({ op: 'dial', dial: 'room' })
  const after = await list()
  assert.deepEqual(after.previous, two.current)
  await run({ op: 'map', ...after.current })
  await run({ op: 'bind', index: 6, action: 'resume' })
  await run({ op: 'dial', dial: 'room' })
  reload()
  assert.deepEqual(await list(), after)
  const old = await apply(restore)
  assert.deepEqual(old.previous, after.current)
  assert.deepEqual(old.current, two.current)
  reload()
  assert.deepEqual(await apply(restore), after)
})

test('空白、控制字符、兼容字、大小写、空格变体、内置名和超长名称一并校验', async (t) => {
  const { list, reject, change } = setup(t)
  const { revision, items } = await change({ action: 'save', name: 'A B' })
  for (const name of [
    '',
    '  ',
    '\u3000',
    'A \n B',
    '\0',
    '\u200b',
    '\u202e恶意',
    '\ud800',
    '\u2800',
    '\u034f',
    '\uFE0F',
    '   ａ   Ｂ ',
    'A\u034f B',
    'a B',
    '默认',
    ' 编程',
    '日常 ',
    '鱼'.repeat(25),
    null,
    123,
  ]) {
    await reject({ op: 'layouts', action: 'save', revision, name }, /名称/)
  }
  const valid = '🐟'.repeat(24)
  assert.equal(nameProblem(valid, items), undefined)
  const next = await change({ action: 'rename', id: items[0].id, name: 'a b' })
  assert.equal(next.items[0].name, 'a b')
  const more = await change({ action: 'save', name: valid })
  await reject(
    { op: 'layouts', action: 'rename', name: 'A B', id: more.items[1].id, revision: more.revision },
    /同名/,
  )
  assert.deepEqual(await list(), more)
})

test('达到 16 套上限仍能改名、恢复和删除，释放后可以继续新增', async (t) => {
  const { list, change, reject } = setup(t)
  for (let n = 0; n < layoutLimit; n++) await change({ action: 'save', name: '第' + n + '套' })
  const book = await list()
  assert.equal(book.items.length, 16)
  await reject({ op: 'layouts', action: 'save', revision: book.revision, name: '超出' }, /16/)
  await change({ action: 'rename', id: book.items[0].id, name: '改名' })
  await change({ action: 'delete', id: book.items[1].id })
  const more = await change({ action: 'save', name: '新建' })
  assert.equal(more.items.length, 16)
  assert.equal(more.items.at(-1)?.name, '新建')
})

test('过期预览不能切换、覆盖、重命名或删除，即使旧目标 ID 仍有效', async (t) => {
  const { list, change, run, reject } = setup(t)
  const first = await change({ action: 'save', name: '编辑前' })
  const id = first.items[0].id
  await run({ op: 'map', ...custom })
  const second = await list()
  const latest = await change({ action: 'rename', id, name: '编辑后' })
  for (const revision of [first.revision, second.revision, undefined]) {
    for (const edit of [
      { action: 'switch', source: { type: 'saved', id } },
      { action: 'delete', id },
      { action: 'save', name: '另存' },
      { action: 'replace', id },
      { action: 'rename', id, name: '覆盖' },
    ]) {
      await reject({ op: 'layouts', revision, ...edit }, /重新核对/)
    }
  }
  assert.deepEqual(await list(), latest)
})

test('错误的按键、旋钮、来源、操作和稀疏数组全部拒绝，外部附加字段不会改变权限', async (t) => {
  const { reject, list, run, change, store } = setup(t)
  const before = await change({ action: 'save', name: '权限测试' })
  const { revision } = before
  for (const index of [-1, 9, 0.5, '0', null]) await reject({ op: 'bind', index, action: 'stop' })
  for (const mapping of [
    Array(9),
    Array(8).fill('none'),
    Array(10).fill('none'),
    ['bad', ...defaultMapping.slice(1)],
    undefined,
    {},
    null,
  ])
    await reject({ op: 'map', mapping })
  for (const dial of ['invalid', '', null, []]) {
    await reject({ op: 'map', mapping: defaultMapping, dial })
    await reject({ op: 'dial', dial })
  }
  await reject({ op: 'bind', index: 0, action: 'invalid' })
  await reject({ op: 'layouts', action: 'replace', id: 'bad-id', revision })
  await reject({ op: 'layouts', action: 'bad', id: before.items[0].id, revision })
  for (const source of [
    null,
    {},
    { type: 'custom', ...custom },
    { type: 'preset', name: '任意' },
    { type: 'saved', id: '404' },
  ])
    await reject({ op: 'layouts', action: 'switch', source, revision })
  assert.deepEqual(await list(), before)
  await run({
    op: 'layouts',
    action: 'switch',
    source: { type: 'preset', name: '编程' },
    revision,
    ...custom,
    virtual: true,
    shortcut: true,
    mode: '编程',
  } as Command)
  assert.ok(sameLayout(store().profile, presets[2]))
  assert.equal(store().profile.virtual, false)
  assert.equal(store().profile.shortcut, false)
  assert.equal(store().profile.mode, '陪伴')
})

test('设置写入失败时，键位、还原点和方案库与主表一同回滚', async (t) => {
  const { reject, list, change, run, store, reload } = setup(t)
  await run({ op: 'map', ...custom })
  const before = await change({ action: 'save', name: '保留' })
  store().db.exec(
    "CREATE TEMP TRIGGER fail BEFORE INSERT ON settings BEGIN SELECT RAISE(ABORT,'拒绝写入'); END",
  )
  await reject({ op: 'bind', index: 0, action: 'stop' }, /拒绝写入/)
  for (const edit of [
    { action: 'save', name: '中断' },
    { action: 'delete', id: before.items[0].id },
    { action: 'switch', source: home },
  ]) {
    await reject({ op: 'layouts', revision: before.revision, ...edit }, /拒绝写入/)
  }
  assert.deepEqual(await list(), before)
  reload()
  assert.deepEqual(await list(), before)
})

test('旧版本改键会使旧恢复点失效，用户保存的副本可继续切换', async (t) => {
  const { list, apply, store, reload, run, change } = setup(t)
  await run({ op: 'map', ...custom })
  const saved = await change({ action: 'save', name: '副本' })
  store().profile.mapping = defaultMapping.with(1, 'new')
  store().save()
  reload()
  const back = await list()
  assert.equal(back.previous, undefined)
  assert.deepEqual(back.items, saved.items)
  assert.equal(back.current.mapping[1], 'new')
  assert.deepEqual((await apply({ type: 'saved', id: saved.items[0].id })).current, custom)
})

test('损坏的方案隔离且无法应用，旋钮回退到选择角色，完整方案和聊天可用', async (t) => {
  const { store, reload, run, reject, change, list, apply } = setup(t)
  const bad = await change({ action: 'save', name: '不可应用' })
  const id = bad.items[0].id
  const good = (await change({ action: 'save', name: '正常方案' })).items[1]
  store().run("UPDATE key_layouts SET config='{}' WHERE id=?", id)
  store().run("UPDATE settings SET data=json_set(data,'$.dial','bad')")
  reload()
  const book = await list()
  assert.deepEqual(book.damaged, [{ id, name: '不可应用' }])
  assert.deepEqual(book.items, [good])
  await reject(
    { op: 'layouts', action: 'switch', revision: book.revision, source: { type: 'saved', id } },
    /损坏/,
  )
  for (const action of ['rename', 'replace'])
    await reject({ op: 'layouts', action, revision: book.revision, id, name: '错误' })
  await reject({ op: 'layouts', action: 'save', revision: book.revision, name: '不可应用' }, /同名/)
  const { state } = await run({ op: 'read' })
  assert.deepEqual(state.mapping, defaultMapping)
  assert.equal(state.dial, 'person')
  await apply({ type: 'preset', name: '编程' })
  const again = await apply({ type: 'saved', id: good.id })
  assert.ok(sameLayout(again.current, good))
  await change({ action: 'delete', id })
  reload()
  assert.deepEqual((await list()).damaged, [])
  assert.deepEqual((await list()).items, [good])
})

test('恢复行损坏时不套用默认覆盖，下一次改键能重新记录正确的上一次设置', async (t) => {
  const { store, reload, list, run, reject, apply } = setup(t)
  await run({ op: 'map', ...custom })
  store().run("UPDATE key_history SET previous='unexpected'")
  reload()
  const book = await list()
  assert.equal(book.previous, undefined)
  assert.deepEqual(book.current, custom)
  await reject({ op: 'layouts', action: 'switch', source: restore, revision: book.revision }, /找不到/)
  await run({ op: 'bind', index: 8, action: 'prev' })
  assert.deepEqual((await apply(restore)).current, custom)
})

test('方案跨角色和模式共用，只保存键位及旋钮。普通状态、角色卡和私人备份不包含名称或编号', async (t) => {
  const { db, store, run, change, list } = setup(t)
  await run({ op: 'map', ...custom })
  const { items } = await change({ action: 'save', name: '本机键位仅此一份' })
  const [saved] = store().all<{ config: string }>('SELECT config FROM key_layouts')
  assert.deepEqual(JSON.parse(saved.config), custom)
  const other = store().people()[1].id
  await run({ op: 'person', id: other })
  await run({ op: 'mode', mode: '编程' })
  assert.deepEqual((await list()).items, items)
  const { state } = await run({ op: 'read' })
  const backup = await archiveProcessor()({ op: 'encode', db, profile: store().profile })
  assert.ok('value' in backup && backup.value instanceof Uint8Array)
  const raw = [
    JSON.stringify(state),
    store().export(other),
    Buffer.from(backup.value).toString('utf8'),
  ].join('\n')
  assert.ok(!raw.includes(items[0].name))
  assert.ok(!raw.includes(items[0].id))
  assert.deepEqual(state.lines, [])
  assert.equal(state.person, other)
  assert.equal(state.mode, '编程')
})

test('混合切换、修改、恢复和重启 240 步，逐次对照本机副本与上一份实际设置', async (t) => {
  const { run, list, change, apply, store, reload } = setup(t)
  // Fixed inputs and a separate model make failures reproducible.
  let seed = 15963
  function choose(count: number) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return Math.floor((seed / 4294967296) * count)
  }
  const values = ['prev', 'next', 'none', 'resume', 'phrases', 'ask', 'continue', 'stop', 'new'] as const
  let current: Layout = { mapping: [...defaultMapping], dial: 'person' }
  let previous: Layout | undefined
  const library = new Map<string, { name: string; config: Layout }>()
  function set(next: Layout) {
    if (current.dial === next.dial && current.mapping.join() === next.mapping.join()) return
    previous = current
    current = next
  }
  for (let step = 1; step <= 240; step++) {
    const id = [...library.keys()][choose(library.size)]
    const item = library.get(id)
    const op = choose(10)
    const name = '方案 ' + step
    if (op === 0 && previous) {
      await apply(restore)
      set(previous)
    } else if (op === 1 && item) {
      await change({ action: 'delete', id })
      library.delete(id)
    } else if (op === 2 && item) {
      await change({ action: 'rename', id, name })
      item.name = name
    } else if (op === 3 && item) {
      await apply({ type: 'saved', id })
      set(item.config)
    } else if (op === 4 && item) {
      await change({ action: 'replace', id })
      item.config = current
    } else if ((op === 5 || !item) && library.size < layoutLimit) {
      const saved = await change({ action: 'save', name })
      const added = saved.items.at(-1)!
      assert.ok(!library.has(added.id))
      library.set(added.id, { name, config: current })
    } else if (op === 6) {
      const preset = presets[choose(presets.length)]
      await apply({ type: 'preset', name: preset.name })
      set({ mapping: [...preset.mapping], dial: preset.dial })
    } else if (op === 7) {
      const dial = choose(2) ? 'room' : 'person'
      await run({ op: 'dial', dial })
      set({ ...current, dial })
    } else {
      const index = choose(9)
      const action = values[choose(values.length)]
      await run({ op: 'bind', index, action })
      set({ ...current, mapping: current.mapping.with(index, action) })
    }
    if (step % 20 === 0) reload()
    const book = await list()
    assert.deepEqual(book.current, current, '当前设置 ' + step)
    assert.deepEqual(book.previous, previous, '恢复点 ' + step)
    assert.deepEqual(
      book.items,
      Array.from(library, ([id, { name, config }]) => ({ id, name, ...config })),
      '副本 ' + step,
    )
    assert.equal(book.damaged.length, 0)
  }
  assert.equal(store().all('SELECT id FROM lines').length, 0)
  assert.equal(store().profile.virtual, false)
  assert.equal(store().profile.shortcut, false)
})

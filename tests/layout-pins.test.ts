import assert from 'node:assert/strict'
import { test } from 'node:test'
import { archiveProcessor } from '../src/main/archive'
import { defaultMapping } from '../src/device'
import {
  pinnedLayouts,
  sameLayout,
  type Layout,
  type LayoutBook,
  type NamedLayout,
} from '../src/shared/layouts'
import { setup } from './layout-fixture'

const pinNames = (b: LayoutBook) => pinnedLayouts(b).map((item) => item.name)
const snapshot = (b: LayoutBook) => ({
  current: b.current,
  previous: b.previous,
  items: b.items,
  damaged: b.damaged,
})
const save = (name: string, pin = false) => ({ action: 'save', name, pin }) as const

test('初始无固定项。保存和固定可以一次完成，改名与更新同步，重启后读取原顺序', async (t) => {
  const { list, change, run, reload } = setup(t)
  const initial = await list()
  assert.deepEqual(initial.pinned, [])
  const first = await change(save('白天'))
  assert.deepEqual(first.pinned, [])
  await run({ op: 'dial', dial: 'room' })
  const second = await change(save('晚上', true))
  assert.deepEqual(second.pinned, [second.items[1].id])
  const id = second.items[0].id
  const both = await change({ action: 'pin', id })
  assert.deepEqual(pinNames(both), ['晚上', '白天'])
  const renamed = await change({ action: 'rename', id, name: '午间' })
  assert.deepEqual(pinNames(renamed), ['晚上', '午间'])
  assert.deepEqual(pinnedLayouts(renamed)[1].mapping, defaultMapping)
  await run({ op: 'bind', index: 2, action: 'phrases' })
  const before = await list()
  const updated = await change({ action: 'replace', id })
  assert.deepEqual(updated.pinned, both.pinned)
  assert.deepEqual(pinnedLayouts(updated)[1], { id, name: '午间', ...before.current })
  assert.deepEqual(updated.previous, before.previous)
  reload()
  assert.deepEqual(await list(), updated)
})

test('交换、替换左右入口及取消固定不改变列表顺序、当前键位、恢复点、聊天或设备设置', async (t) => {
  const { change, run, list, store, apply } = setup(t)
  await change(save('第一组', true))
  await run({ op: 'map', mapping: defaultMapping.with(2, 'phrases'), dial: 'room' })
  await change(save('第二组', true))
  await run({ op: 'bind', index: 6, action: 'resume' })
  await change(save('第三组'))
  await run({ op: 'virtual', value: true })
  const before = await list()
  const state = (await run({ op: 'read' })).state
  const profile = structuredClone(store().profile)
  const [a, b, c] = before.items.map((row) => row.id)
  const swapped = await change({ action: 'swapPins' })
  assert.deepEqual(swapped.pinned, [b, a])
  const left = await change({ action: 'replacePin', id: c, instead: b })
  assert.deepEqual(left.pinned, [c, a])
  const right = await change({ action: 'replacePin', id: b, instead: a })
  assert.deepEqual(right.pinned, [c, b])
  const single = await change({ action: 'unpin', id: c })
  assert.deepEqual(single.pinned, [b])
  const empty = await change({ action: 'unpin', id: b })
  assert.deepEqual(empty.pinned, [])
  for (const book of [swapped, left, right, single, empty])
    assert.deepEqual(snapshot(book), snapshot(before))
  assert.deepEqual(store().profile, profile)
  const after = (await run({ op: 'read' })).state
  assert.ok(after.version > state.version)
  assert.deepEqual(after, { ...state, version: after.version })
  assert.deepEqual((await apply({ type: 'previous' })).current, before.previous)
})

test('满两个位置不自动挤掉旧项，拒绝重复、未知、空白或错误位置。保存并固定失败不会留下第三套', async (t) => {
  const { change, reject, list } = setup(t)
  const a = (await change(save('早起', true))).items[0].id
  const lone = await change(save('午休'))
  const b = lone.items[1].id
  for (const edit of [
    { action: 'swapPins' },
    { action: 'replacePin', id: b, instead: a },
    { action: 'unpin', id: b },
  ]) {
    await reject({ op: 'layouts', revision: lone.revision, ...edit })
    assert.deepEqual(await list(), lone)
  }
  await change({ action: 'pin', id: b })
  const before = await change(save('晚上'))
  const c = before.items[2].id
  for (const edit of [
    { action: 'pin', id: a },
    { action: 'pin', id: c },
    { action: 'unpin', id: c },
    { action: 'pin', id: 'missing' },
    { action: 'pin', id: null },
    { action: 'pin' },
    { action: 'replacePin', id: c },
    { action: 'replacePin', id: c, instead: 'missing' },
    { action: 'replacePin', id: a, instead: b },
    { action: 'replacePin', id: 'missing', instead: b },
    { action: 'save', name: '多余', pin: 'true' },
    save('冲突', true),
  ]) {
    await reject({ op: 'layouts', revision: before.revision, ...edit })
    assert.deepEqual(await list(), before)
  }
  assert.equal((await change(save('普通保存'))).items.length, 4)
})

test('编辑固定位置使旧的替换、切换、排序与未确认删除失效，修改失败不改动方案库', async (t) => {
  const { list, change, reject, run } = setup(t)
  await change(save('晚间', true))
  await run({ op: 'dial', dial: 'room' })
  await change(save('日间', true))
  const before = await change(save('备用'))
  const [a, b, c] = before.items.map((row) => row.id)
  const current = await change({ action: 'swapPins' })
  assert.notEqual(current.revision, before.revision)
  assert.deepEqual(current.pinned, [b, a])
  for (const edit of [
    { action: 'delete', id: a },
    { action: 'swapPins' },
    { action: 'pin', id: c },
    { action: 'unpin', id: b },
    { action: 'replacePin', id: c, instead: b },
    { action: 'switch', source: { type: 'saved', id: a } },
  ]) {
    await reject({ op: 'layouts', revision: before.revision, ...edit }, /重新核对/)
    assert.deepEqual(await list(), current)
  }
  const renamed = await change({ action: 'rename', id: b, name: '午间' })
  await reject(
    { op: 'layouts', action: 'replacePin', id: c, instead: b, revision: current.revision },
    /重新核对/,
  )
  assert.deepEqual(await list(), renamed)
})

test('删除固定项只移除对应位置，补位后同名新方案不接管旧编号，原有恢复点仍可用', async (t) => {
  const { change, list, run, reload, apply, store } = setup(t)
  await change(save('头一个', true))
  await run({ op: 'map', mapping: defaultMapping.with(6, 'resume'), dial: 'room' })
  const before = await change(save('第二个', true))
  const [a, b] = before.pinned
  const one = await change({ action: 'delete', id: a })
  assert.deepEqual(one.pinned, [b])
  assert.deepEqual(one.previous, before.previous)
  assert.deepEqual(one.current, before.current)
  const again = await change(save('头一个'))
  const copy = again.items[1]
  assert.notEqual(copy.id, a)
  assert.deepEqual(again.pinned, [b])
  const full = await change({ action: 'pin', id: copy.id })
  assert.deepEqual(full.pinned, [b, copy.id])
  reload()
  assert.deepEqual(await list(), full)
  await change({ action: 'delete', id: b })
  await change({ action: 'delete', id: copy.id })
  assert.deepEqual((await list()).pinned, [])
  assert.deepEqual((await apply({ type: 'previous' })).current, before.previous)
  assert.deepEqual(store().all('PRAGMA foreign_key_check'), [])
})

test('旧库新增固定位置表时已有方案和恢复点保持不变，旧版直接删掉方案时不会残留入口', async (t) => {
  const { store, run, change, list, reload } = setup(t)
  await run({ op: 'dial', dial: 'room' })
  const original = await change(save('旧版副本'))
  store().db.exec('DROP TABLE key_layout_pins')
  reload()
  assert.deepEqual(await list(), original)
  const a = original.items[0].id
  await change({ action: 'pin', id: a })
  const two = await change(save('第二套', true))
  const b = two.pinned[1]
  store().run('DELETE FROM key_layouts WHERE id=?', a)
  assert.deepEqual((await list()).pinned, [b])
  assert.deepEqual(store().all('PRAGMA foreign_key_check'), [])
  // Model an external legacy writer that did not enable FK enforcement.
  store().db.exec('PRAGMA foreign_keys=OFF')
  store().run('DELETE FROM key_layouts WHERE id=?', b)
  reload()
  assert.deepEqual((await list()).pinned, [])
  assert.deepEqual(store().all('SELECT * FROM key_layout_pins'), [])
  assert.deepEqual(store().all('PRAGMA foreign_key_check'), [])
  assert.deepEqual((await list()).previous, original.previous)
})

test('损坏的固定方案单独隔离，剩余入口可用，新方案可填补，损坏原件保留待确认删除', async (t) => {
  const { store, change, list, reject, reload } = setup(t)
  await change(save('不能解析', true))
  const initial = await change(save('正常方案', true))
  const [a, b] = initial.pinned
  store().run("UPDATE key_layouts SET config='{}' WHERE id=?", a)
  reload()
  const broken = await list()
  assert.deepEqual(broken.damaged, [{ id: a, name: '不能解析' }])
  assert.deepEqual(broken.pinned, [b])
  await reject({ op: 'layouts', action: 'pin', id: a, revision: broken.revision }, /可固定/)
  const replacement = await change(save('新的', true))
  assert.deepEqual(pinNames(replacement), ['正常方案', '新的'])
  assert.deepEqual(replacement.damaged, broken.damaged)
  await change({ action: 'delete', id: a })
  assert.deepEqual((await list()).pinned, replacement.pinned)
})

test('第二个位置写入失败时回滚新增、交换和替换，保存与固定同一事务且可重试', async (t) => {
  const { store, change, reject, list, reload } = setup(t)
  await change(save('甲', true))
  const one = await change(save('乙'))
  const [a, b] = one.items.map((row) => row.id)
  function preventSecond() {
    store().db.exec(
      "CREATE TEMP TRIGGER fail_pin BEFORE INSERT ON key_layout_pins WHEN NEW.slot=2 BEGIN SELECT RAISE(ABORT,'simulated pin failure'); END",
    )
  }
  preventSecond()
  await reject({ op: 'layouts', revision: one.revision, ...save('整批撤回', true) })
  await reject({ op: 'layouts', revision: one.revision, action: 'pin', id: b })
  assert.deepEqual(await list(), one)
  store().db.exec('DROP TRIGGER fail_pin')
  await change({ action: 'pin', id: b })
  const two = await change(save('丙'))
  const c = two.items[2].id
  preventSecond()
  await reject({ op: 'layouts', revision: two.revision, action: 'swapPins' })
  await reject({ op: 'layouts', revision: two.revision, action: 'replacePin', id: c, instead: a })
  assert.deepEqual(await list(), two)
  reload()
  assert.deepEqual(await list(), two)
  assert.deepEqual((await change({ action: 'swapPins' })).pinned, [b, a])
})

test('固定项不随角色切换，状态、设置、人格卡和角色备份不含快捷位置和方案标识', async (t) => {
  const { store, run, db, change, list } = setup(t)
  const title = '只在本机的常用编辑'
  const book = await change(save(title, true))
  const person = store().people()[1].id
  await run({ op: 'person', id: person })
  const { state } = await run({ op: 'mode', mode: '编程' })
  assert.deepEqual((await list()).pinned, book.pinned)
  const result = await archiveProcessor()({ op: 'encode', db, profile: store().profile })
  assert.ok('value' in result && result.value instanceof Uint8Array)
  const data = [
    JSON.stringify(state),
    JSON.stringify(store().profile),
    store().export(person),
    Buffer.from(result.value).toString(),
  ].join('\n')
  assert.ok(!data.includes(title) && !data.includes(book.pinned[0]))
  assert.equal(state.virtual, false)
  assert.equal(state.shortcut, false)
})

test('连续混合 320 次固定、编辑、应用和恢复，16 次重启后仍与独立列表和历史一致', async (t) => {
  const { list, change, run, reload, store } = setup(t)
  let seed = 1701
  const draw = (size: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return Math.floor((seed / 2 ** 32) * size)
  }
  let current: Layout = { mapping: defaultMapping, dial: 'person' }
  let previous: Layout | undefined
  function apply({ mapping, dial }: Layout) {
    if (!sameLayout(current, { mapping, dial })) {
      previous = current
      current = { mapping, dial }
    }
  }
  const items: NamedLayout[] = []
  const pins: string[] = []
  const covered = new Set<string>()
  for (let step = 1; step <= 320; step++) {
    const choices = ['map']
    const free = items.filter(({ id }) => !pins.includes(id))
    if (items.length < 16) choices.push('save', 'save')
    if (free.length) choices.push(pins.length === 2 ? 'replacePin' : 'pin')
    if (pins.length === 2) choices.push('swapPins')
    if (pins.length) choices.push('unpin', 'switch')
    if (items.length) choices.push('delete', 'rename', 'replace')
    if (previous) choices.push('restore')
    const action = choices[draw(choices.length)]
    covered.add(action)
    const name = '本地方案 ' + step
    const index = draw(items.length)
    const slot = draw(pins.length)
    if (action === 'map') {
      apply({ mapping: defaultMapping.with(draw(9), 'resume'), dial: draw(2) ? 'person' : 'room' })
      await run({ op: 'map', ...current })
    } else if (action === 'save') {
      const pin = pins.length < 2 && !!draw(2)
      const saved = await change(save(name, pin))
      const id = saved.items.at(-1)!.id
      items.push({ name, id, ...current })
      if (pin) pins.push(id)
    } else if (action === 'pin' || action === 'replacePin') {
      const id = free[draw(free.length)].id
      if (action === 'pin') {
        await change({ action, id })
        pins.push(id)
      } else {
        await change({ action, id, instead: pins[slot] })
        pins[slot] = id
      }
    } else if (action === 'swapPins') {
      await change({ action })
      pins.reverse()
    } else if (action === 'unpin') {
      await change({ action, id: pins[slot] })
      pins.splice(slot, 1)
    } else if (action === 'switch') {
      const id = pins[slot]
      await change({ action, source: { type: 'saved', id } })
      apply(items.find((item) => item.id === id)!)
    } else if (action === 'restore') {
      await change({ action: 'switch', source: { type: 'previous' } })
      apply(previous!)
    } else {
      const { id } = items[index]
      if (action === 'rename') {
        await change({ action, id, name })
        items[index].name = name
      } else if (action === 'replace') {
        await change({ action, id })
        Object.assign(items[index], current)
      } else {
        await change({ action: 'delete', id })
        items.splice(index, 1)
        if (pins.includes(id)) pins.splice(pins.indexOf(id), 1)
      }
    }
    if (step % 20 === 0) reload()
    const actual = await list()
    assert.deepEqual(actual.pinned, pins, 'step ' + step)
    assert.deepEqual(snapshot(actual), { current, previous, items, damaged: [] }, 'step ' + step)
  }
  assert.equal(covered.size, 11)
  assert.deepEqual(store().all('PRAGMA foreign_key_check'), [])
})

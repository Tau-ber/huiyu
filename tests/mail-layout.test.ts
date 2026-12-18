import assert from 'node:assert/strict'
import test from 'node:test'
import { defaultMapping, type Action } from '../src/device'
import { loadProfile, saveProfile } from '../src/main/key-settings'
import { setLayout } from '../src/main/layouts'
import { setup } from './layout-fixture'

const mixed: Action[] = ['inbox', 'stop', 'resume', 'prev', 'confirm', 'next', 'phrases', 'inbox', 'none']
const visible: Action[] = ['none', 'stop', 'resume', 'prev', 'confirm', 'next', 'phrases', 'none', 'none']
const base: Action[] = ['none', 'stop', 'none', 'prev', 'confirm', 'next', 'none', 'none', 'none']

test('九键全部 512 种选信位置在两代旧格式上只留空对应位置，双向恢复逐键匹配', async (t) => {
  const { store } = setup(t)
  const s = store()
  s.transaction(() => setLayout(s, { mapping: visible, dial: 'room' }))
  for (let bits = 0; bits < 512; bits++) {
    const mapping = visible.map((a, i) => (bits & (1 << i) ? 'inbox' : a))
    const current = { mapping, dial: 'room' as const }
    const shown = mapping.map((a) => (a === 'inbox' ? 'none' : a))
    const old = shown.map((a) => (a === 'resume' || a === 'phrases' ? 'none' : a))
    const full = { ...s.profile, ...current }
    const raw = JSON.parse(saveProfile(full))
    assert.deepEqual(raw.mapping, old)
    assert.deepEqual(raw.listBindings ?? raw.mapping, shown)
    assert.deepEqual(raw.mailBindings, bits ? mapping : undefined)
    assert.deepEqual(loadProfile(JSON.stringify(raw)), full)
    s.transaction(() => setLayout(s, current))
    assert.deepEqual(s.profile.mapping, mapping)
    const [undo] = s.all<{ applied: string; previous: string }>('SELECT applied,previous FROM key_history')
    assert.equal(undo.applied, JSON.stringify({ mapping: shown, dial: 'room' }))
    assert.equal(JSON.parse(undo.previous).appliedMail, bits || undefined)
  }
})

test('旧版修改可见键位优先，损坏的选信层不能改动其他键、恢复继续或替换续聊', (t) => {
  const profile = setup(t).store().profile
  const raw = JSON.parse(saveProfile({ ...profile, mapping: mixed }))
  const read = (overrides: object) => loadProfile(JSON.stringify({ ...raw, ...overrides })).mapping
  assert.deepEqual(read({}), mixed)
  assert.deepEqual(read({ listBindings: visible.with(2, 'phrases') }), visible.with(2, 'phrases'))
  const legacy = base.with(4, 'ask')
  assert.deepEqual(read({ mapping: legacy }), legacy)
  for (const mailBindings of [
    null,
    'inbox',
    mixed.slice(1),
    mixed.concat('inbox'),
    mixed.with(1, 'inbox'),
    mixed.with(0, 'continue'),
    mixed.with(2, 'none'),
    mixed.with(6, 'resume'),
    mixed.map((a, i) => (i === 3 ? 'bogus' : a)),
  ])
    assert.deepEqual(read({ mailBindings }), visible)
  for (const mapping of [
    undefined,
    null,
    mixed,
    base.map((a, i) => (i === 3 ? 'broken' : a)),
    base.slice(1),
  ]) {
    assert.deepEqual(read({ mapping }), Array(9).fill('none'))
  }
  assert.deepEqual(read({ listBindings: mixed }), base)
  assert.deepEqual(read({ mailBindings: undefined, listBindings: undefined }), base)
})

test('相同旧键位的两套选信配置在保存、改名、固定、重启和恢复后保持不同，空操作不改恢复点', async (t) => {
  const { run, list, change, apply, reload, store } = setup(t)
  await run({ op: 'map', mapping: mixed, dial: 'room' })
  const first = await change({ action: 'save', name: '选信甲', pin: true })
  const id = first.items[0].id
  const other = mixed.with(7, 'none').with(8, 'inbox')
  await run({ op: 'map', mapping: other, dial: 'room' })
  await run({ op: 'bind', index: 8, action: 'inbox' })
  const b = await change({ action: 'save', name: '选信乙', pin: true })
  const [a, z] = store()
    .all<{ config: string }>('SELECT config FROM key_layouts ORDER BY rowid')
    .map((r) => JSON.parse(r.config))
  assert.deepEqual(a.mapping, visible)
  assert.deepEqual(a.mapping, z.mapping)
  assert.deepEqual(a.mailBindings, mixed)
  assert.deepEqual(z.mailBindings, other)
  assert.deepEqual(b.previous?.mapping, mixed)
  reload()
  assert.deepEqual(await list(), b)
  const renamed = await change({ action: 'rename', id, name: '甲改名' })
  assert.deepEqual(renamed.pinned, b.pinned)
  assert.deepEqual((await apply({ type: 'previous' })).current.mapping, mixed)
  reload()
  assert.deepEqual((await list()).previous?.mapping, other)
  assert.deepEqual(await apply({ type: 'previous' }), renamed)
  assert.deepEqual((await apply({ type: 'saved', id })).current.mapping, mixed)
  await run({ op: 'map', mapping: defaultMapping, dial: 'person' })
  reload()
  assert.deepEqual((await apply({ type: 'previous' })).current.mapping, mixed)
})

test('替换选信掩码或损坏副本时拒绝误恢复，坏方案留存且不能应用', async (t) => {
  const { run, list, change, reject, reload, store } = setup(t)
  await run({ op: 'map', mapping: mixed, dial: 'room' })
  const first = await change({ action: 'save', name: '原位' })
  const id = first.items[0].id
  const [row] = store().all<{ data: string }>('SELECT data FROM settings')
  const raw = JSON.parse(row.data)
  raw.mailBindings = mixed.with(0, 'none')
  store().run('UPDATE settings SET data=?', JSON.stringify(raw))
  reload()
  assert.deepEqual((await list()).current.mapping, raw.mailBindings)
  assert.equal((await list()).previous, undefined)
  for (const damage of [
    { mapping: mixed, dial: 'room' },
    { mapping: visible, dial: 'room', mailBindings: mixed.with(0, 'continue') },
    { mapping: visible, dial: 'room', appliedMail: 1 },
  ]) {
    const bad = JSON.stringify(damage)
    store().run('UPDATE key_layouts SET config=? WHERE id=?', bad, id)
    const book = await list()
    assert.deepEqual(book.items, [])
    assert.deepEqual(book.damaged, [{ id, name: '原位' }])
    await reject(
      { op: 'layouts', action: 'switch', revision: book.revision, source: { type: 'saved', id } },
      /损坏/,
    )
    assert.equal(store().all<{ config: string }>('SELECT config FROM key_layouts')[0].config, bad)
  }
})

test('写入选信键位途中出错时，当前映射与恢复点一同回滚并可再次启动', async (t) => {
  const { store, run, list, reload } = setup(t)
  await run({ op: 'map', mapping: mixed, dial: 'room' })
  const before = await list()
  const s = store()
  assert.throws(
    () =>
      s.transaction(() => {
        setLayout(s, { mapping: defaultMapping, dial: 'person' })
        s.save()
        throw new Error('模拟事务失败')
      }),
    /模拟事务失败/,
  )
  assert.deepEqual(await list(), before)
  reload()
  assert.deepEqual(await list(), before)
})

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { defaultMapping, presets, type Action } from '../src/device'
import { Store } from '../src/main/store'
import type { Profile } from '../src/shared/api'

const full: Action[] = ['phrases', 'stop', 'ask', 'next', 'confirm', 'prev', 'resume', 'none', 'none']
const visible: Action[] = ['none', 'stop', 'ask', 'next', 'confirm', 'prev', 'none', 'none', 'none']

function fixture(t: TestContext) {
  mkdirSync('.tmp', { recursive: true })
  const dir = mkdtempSync('.tmp/key-settings-')
  const file = join(dir, 'companion.sqlite')
  let store = new Store(file)
  t.after(() => {
    if (store.db.isOpen) store.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const reopen = () => {
    store.db.close()
    store = new Store(file)
    return store.profile
  }
  // Read the same settings row used by old clients, without loadProfile's conversion.
  const stored = (): Profile & { listBindings?: Action[] } => {
    const [row] = store.all<{ data: string }>('SELECT data FROM settings WHERE id=1')
    return JSON.parse(row.data)
  }
  const replace = (raw: unknown) => store.run('UPDATE settings SET data=? WHERE id=1', JSON.stringify(raw))
  const save = (patch: Partial<Profile>) => {
    Object.assign(store.profile, patch)
    store.save()
  }
  return { reopen, stored, replace, save }
}

test('新资料沿用默认九键，三套原方案无需扩展字段，旧偏好缺少的开关保持关闭', (t) => {
  const { reopen, stored, replace, save } = fixture(t)
  const initial = stored()
  assert.deepEqual(initial.mapping, defaultMapping)
  assert.equal(initial.dial, 'person')
  assert.equal(initial.virtual, false)
  const { shortcut, reviewAll, ...old } = initial
  replace(old)
  assert.deepEqual(reopen(), { ...old, shortcut: false, reviewAll: false })
  for (const { mapping, dial } of presets) {
    save({ mapping, dial })
    assert.deepEqual(reopen(), { ...initial, mapping, dial })
    assert.deepEqual(stored(), { ...initial, mapping, dial })
  }
})

test('清单键只在旧版留空，重启恢复两项新动作，原会话、旋钮与其他偏好不变', (t) => {
  const { reopen, stored, replace, save } = fixture(t)
  const settings = {
    ...stored(),
    mapping: full,
    dial: 'room' as const,
    virtual: true,
    limit: 4,
    reviewAll: true,
    shortcut: true,
  }
  save(settings)
  const legacy = stored()
  assert.deepEqual(legacy, { ...settings, mapping: visible, listBindings: full })
  assert.deepEqual(reopen(), settings)
  // A legacy version changed only an unrelated preference, retaining unknown fields.
  replace({ ...legacy, limit: 8 })
  assert.deepEqual(reopen(), { ...settings, limit: 8 })
  save({ mapping: defaultMapping })
  assert.deepEqual(reopen(), { ...settings, mapping: defaultMapping, limit: 8 })
  assert.ok(!('listBindings' in stored()))
})

test('旧版改绑任意键后整组过期扩展失效，再次留空也不会重新激活清单键', (t) => {
  const { reopen, stored, replace, save } = fixture(t)
  for (const mapping of [visible.with(0, 'memory'), visible.with(2, 'new')]) {
    save({ mapping: full })
    const legacy = stored()
    assert.deepEqual(legacy.listBindings, full)
    replace({ ...legacy, mapping })
    assert.deepEqual(reopen().mapping, mapping)
    assert.ok(!('listBindings' in stored()))
    replace({ ...stored(), mapping: visible })
    assert.deepEqual(reopen().mapping, visible)
  }
})

test('扩展损坏或试图替换成继续键时保留旧版映射，清除异常扩展', (t) => {
  const { reopen, stored, replace } = fixture(t)
  const base = { ...stored(), mapping: visible }
  for (const listBindings of [
    null,
    {},
    full.slice(1),
    [...full, 'none'],
    full.with(0, 'continue'),
    ['bad', ...full.slice(1)],
  ]) {
    replace({ ...base, listBindings })
    assert.deepEqual(reopen(), base)
    assert.deepEqual(stored(), base)
  }
})

test('旧版映射缺失、数量异常或含未知动作时禁用全部九键，其他设置及会话保留', (t) => {
  const { reopen, stored, replace } = fixture(t)
  const base = { ...stored(), virtual: true, reviewAll: true }
  const disabled = { ...base, mapping: Array(9).fill('none') }
  for (const mapping of [
    undefined,
    null,
    9,
    'continue',
    visible.slice(0, 8),
    [...visible, 'none'],
    [...visible.slice(0, 8), 'unknown'],
  ]) {
    replace({ ...base, mapping, listBindings: full })
    assert.deepEqual(reopen(), disabled)
    assert.deepEqual(stored(), disabled)
  }
})

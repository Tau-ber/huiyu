import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { checkProjectNotices, projectNotices } from '../scripts/notices.ts'

test('公开许可与 SPDX 的 PolyForm Noncommercial 1.0.0 原文一致，包清单一致', () => {
  const digest = createHash('sha256').update(readFileSync('LICENSE')).digest('hex')
  assert.equal(digest, 'ffcca38841adb694b6f380647e15f17c446a4d1656fed51a1e2041d064c94cc8')
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
  assert.equal(pkg.license, 'PolyForm-Noncommercial-1.0.0')
  assert.equal(JSON.parse(readFileSync('package-lock.json', 'utf8')).packages[''].license, pkg.license)
})

for (const mac of [true, false]) {
  test((mac ? 'Mac' : 'Windows') + ' 洄语条款与范围说明独立随包，拒绝漏件、错位和截断', () => {
    const base = mac ? 'Contents/Resources/' : ''
    const files = new Map([
      [base + 'HUIYU-LICENSE.txt', readFileSync('LICENSE')],
      [base + 'HUIYU-NOTICE.md', readFileSync('NOTICE.md')],
    ])
    const load = (key: string) => {
      const data = files.get(key)
      assert(data)
      return data
    }
    assert.equal(projectNotices(mac).length, files.size)
    checkProjectNotices(mac, load)
    assert.throws(() => checkProjectNotices(!mac, load))
    for (const key of [...files.keys()]) {
      const original = load(key)
      files.delete(key)
      assert.throws(() => checkProjectNotices(mac, load))
      files.set(key, original.subarray(0, -1))
      assert.throws(() => checkProjectNotices(mac, load), /洄语许可文件不一致/)
      files.set(key, original)
    }
  })
}

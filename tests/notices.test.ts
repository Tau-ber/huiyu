import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { checkRuntimeNotices, frontendNotices } from '../scripts/notices.ts'

const vite = ['@phosphor-icons/react', 'qrcode.react']
  .map((name) => {
    const path = 'node_modules/' + name
    const version = JSON.parse(readFileSync(path + '/package.json', 'utf8')).version
    return '## ' + name + ' - ' + version + '\n\n' + readFileSync(path + '/LICENSE', 'utf8')
  })
  .join('\n')

test('二维码外层 ISC 不替代生成器许可，重复构建只补一次，验包不自动修补', () => {
  assert.throws(() => frontendNotices(vite), /QR Code Generator/)
  const ready = frontendNotices(vite, true)
  assert.equal(frontendNotices(ready, true), ready)
  assert.equal(frontendNotices(ready), ready)
  assert.equal(ready.match(/Copyright \(c\) Project Nayuki\./g)?.length, 1)
  assert.throws(() => frontendNotices(ready.replace('Project Nayuki.', '')), /QR Code Generator/)
  assert.throws(() => frontendNotices(ready.slice(0, -30)), /QR Code Generator/)
  assert.throws(() => frontendNotices(ready.replace('2020 Phosphor Icons', '')), /phosphor/)
  assert.throws(() => frontendNotices(ready.replace('ISC License', '')), /qrcode.react/)
})

test('Mac 从应用资源、Windows 从根目录核对原件，缺失、截断和错平台均失败', () => {
  const license = '5154e165bd6c2cc0cfbcd8916498c7abab0497923bafcd5cb07673fe8480087d'
  const darwin = 'c53638bf45845d195cc3db2c21163eb4b515e7c8e4dd2d3637881d4be235f1b8'
  const win = '438eec3367c72097014af514ec0b7ddb3c8cc0830f7f699ab396931ed96ee888'
  for (const mac of [true, false]) {
    const root = mac ? 'Contents/Resources/' : ''
    const entries = new Map([
      [root + 'LICENSE', license],
      [root + 'LICENSES.chromium.html', mac ? darwin : win],
    ])
    const verify = () => checkRuntimeNotices(mac, (path) => entries.get(path) ?? '')
    verify()
    for (const [path, original] of [...entries]) {
      entries.delete(path)
      assert.throws(verify, /运行时许可/)
      entries.set(path, original.slice(1))
      assert.throws(verify, /运行时许可/)
      entries.set(path, original)
    }
    entries.set(root + 'LICENSES.chromium.html', mac ? win : darwin)
    assert.throws(verify, /LICENSES.chromium.html/)
  }
})

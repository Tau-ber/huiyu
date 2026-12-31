import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const read = (path: string) => readFileSync(join(import.meta.dirname, '..', path), 'utf8').trim()
const normalize = (text: string) => text.replace(/\s+/g, ' ').trim()

// Vite includes qrcode.react's ISC text, but its reference to the embedded
// generator points at a directory absent from the installed npm package.
function requiredNotices() {
  const doc = read('docs/THIRD-PARTY.md')
  const icons = read('node_modules/@phosphor-icons/react/LICENSE')
  const qr = read('node_modules/qrcode.react/LICENSE')
  const index = doc.indexOf('## QR Code Generator (MIT)')
  assert(index > 0 && normalize(doc.slice(0, index)).includes(normalize(icons)), '源码缺少图标许可')
  const nested = doc.slice(index)
  // Both upstream MIT grants have the same body, with different credits.
  const grant = icons.slice(icons.indexOf('Permission is hereby granted'))
  assert(
    grant.startsWith('Permission is hereby granted') && normalize(nested).endsWith(normalize(grant)),
    '二维码生成器许可不完整',
  )
  assert(nested.includes('Copyright (c) Project Nayuki.'), '二维码生成器缺少署名')
  return { icons, qr, nested }
}

export function frontendNotices(text: string, supplement = false) {
  const { icons, qr, nested } = requiredNotices()
  const result = supplement && !text.includes(nested) ? text.trimEnd() + '\n\n' + nested + '\n' : text
  const flat = normalize(result)
  for (const [name, license] of [
    ['@phosphor-icons/react - 2.1.10', icons],
    ['qrcode.react - 4.2.0', qr],
    ['QR Code Generator', nested],
  ]) {
    assert(flat.includes(name) && flat.includes(normalize(license)), '应用缺少完整许可 ' + name)
  }
  return result
}

// These digests belong to the two platform archives pinned in docs/BUILD.md.
// Recheck the original files when upgrading Electron.
export const runtimeFiles = ['LICENSE', 'LICENSES.chromium.html'] as const
export function checkRuntimeNotices(mac: boolean, digest: (relative: string) => string) {
  const prefix = mac ? 'Contents/Resources/' : ''
  const expected = [
    '5154e165bd6c2cc0cfbcd8916498c7abab0497923bafcd5cb07673fe8480087d',
    mac
      ? 'c53638bf45845d195cc3db2c21163eb4b515e7c8e4dd2d3637881d4be235f1b8'
      : '438eec3367c72097014af514ec0b7ddb3c8cc0830f7f699ab396931ed96ee888',
  ]
  runtimeFiles.forEach((file, i) => {
    const path = prefix + file
    assert.equal(digest(path), expected[i], '运行时许可与 Electron 45.7.0 原件不符 ' + path)
  })
}

// Keep our terms separate from Electron's LICENSE and Chromium's notices.
export function projectNotices(mac: boolean) {
  const prefix = mac ? 'Contents/Resources/' : ''
  return [
    ['LICENSE', prefix + 'HUIYU-LICENSE.txt'],
    ['NOTICE.md', prefix + 'HUIYU-NOTICE.md'],
  ] as const
}

export function checkProjectNotices(mac: boolean, load: (relative: string) => Buffer) {
  for (const [source, relative] of projectNotices(mac)) {
    const expected = readFileSync(join(import.meta.dirname, '..', source))
    assert(expected.length > 0 && expected.equals(load(relative)), '洄语许可文件不一致 ' + relative)
  }
}

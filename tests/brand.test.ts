import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { archiveName, binaryFor, productFor } from '../scripts/artifacts.ts'
import { setupProfile } from '../src/main/profile'
import { appFileName, displayName, profileName } from '../src/shared/brand'

function fixture(packaged = true, explicit = false) {
  const base = join(process.cwd(), '临时 目录')
  const paths = { appData: base, userData: join(base, '另一个目录'), sessionData: join(base, '独立缓存') }
  let name = ''
  const mock = {
    isPackaged: packaged,
    commandLine: { hasSwitch: (flag: string) => flag === 'user-data-dir' && explicit },
    setName(value: string) {
      name = value
    },
    getPath(key: keyof typeof paths) {
      return paths[key]
    },
    setPath(key: keyof typeof paths, value: string) {
      paths[key] = value
    },
  }
  return {
    app: mock as unknown as Parameters<typeof setupProfile>[0],
    paths,
    name: () => name,
  }
}

test('洄语的界面名称、打包文件与脚本共用一个版本，旧版文件名仍可解析', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
  assert.equal(pkg.productName, appFileName)
  assert.equal(productFor(pkg.version), appFileName)
  assert.ok(readFileSync('index.html', 'utf8').includes('<title>' + displayName + '</title>'))
  for (let i = 1; i <= 24; i++) {
    const v = '0.' + i + '.0'
    assert.equal(productFor(v), 'SU7 Companion')
    assert.equal(archiveName(v, 'source'), 'SU7-Companion-' + v + '-source.zip')
    assert.equal(binaryFor(v, 'win32'), 'SU7 Companion-win32-x64/SU7 Companion.exe')
  }
  for (const v of ['0.25.0', '0.100.1', '1.0.0']) {
    assert.equal(binaryFor(v, 'darwin'), 'Huiyu-darwin-arm64/Huiyu.app/Contents/MacOS/Huiyu')
    assert.equal(binaryFor(v, 'win32'), 'Huiyu-win32-x64/Huiyu.exe')
    assert.equal(archiveName(v, 'win32-x64'), 'Huiyu-' + v + '-win32-x64.zip')
  }
  assert.throws(() => archiveName('0.25.0', '../source'))
  assert.throws(() => productFor('../0.25.0'))
  assert.throws(() => binaryFor('0.25.0', 'unsupported'))
})

test('多平台发布命名兼容 0.24、0.25 和后续主版本，拒绝无效目标和版本', () => {
  const archiveTargets = ['darwin-arm64', 'win32-x64', 'source']
  assert.equal(archiveName('0.25.0', 'darwin-arm64'), 'Huiyu-0.25.0-darwin-arm64.zip')
  assert.equal(archiveName('0.25.0', 'source'), 'Huiyu-0.25.0-source.zip')

  for (const [version, name, prefix] of [
    ['0.24.99', 'SU7 Companion', 'SU7-Companion'],
    ['0.25.1', 'Huiyu', 'Huiyu'],
    ['2.0.0', 'Huiyu', 'Huiyu'],
  ] as const) {
    for (const target of archiveTargets) {
      assert.equal(archiveName(version, target), `${prefix}-${version}-${target}.zip`)
    }
    assert.equal(binaryFor(version, 'win32'), `${name}-win32-x64/${name}.exe`, version)
    assert.equal(
      binaryFor(version, 'darwin'),
      `${name}-darwin-arm64/${name}.app/Contents/MacOS/${name}`,
      version,
    )
  }

  for (const target of ['darwin-x64', 'win32-arm64', 'win32', 'source.zip']) {
    assert.throws(() => archiveName('0.25.1', target), /打包目标无效/, target)
  }
  for (const target of archiveTargets) {
    assert.throws(() => binaryFor('0.25.1', target), /成品验收需要/, target)
  }
  for (const version of ['0.24', 'v0.25.0', '0.25.0-rc.1', '2.0.0/../0.24.0']) {
    for (const target of archiveTargets) {
      assert.throws(() => archiveName(version, target), /版本号无效/, `${version} ${target}`)
    }
    for (const platform of ['darwin', 'win32']) {
      assert.throws(() => binaryFor(version, platform), /版本号无效/, `${version} ${platform}`)
    }
  }
})

test('改名后，启动阶段继续使用原钥匙串名称和资料目录，成品忽略开发环境的测试路径', () => {
  for (const packaged of [true, false]) {
    const f = fixture(packaged)
    const expected = join(f.paths.appData, 'SU7 Companion')
    assert.equal(profileName, 'SU7 Companion')
    assert.equal(setupProfile(f.app, packaged ? '不应使用' : undefined), expected)
    assert.equal(f.paths.userData, expected)
    assert.equal(f.paths.sessionData, expected)
    assert.equal(f.name(), 'SU7 Companion')
  }
})

test('指定独立资料时保留原位置和独立缓存，开发模式仍可显式隔离测试', () => {
  for (const packaged of [true, false]) {
    const f = fixture(packaged, true)
    const previous = { ...f.paths }
    assert.equal(setupProfile(f.app, '不应使用'), previous.userData)
    assert.equal(f.name(), 'SU7 Companion')
    assert.deepEqual(f.paths, previous)
  }
  const dev = fixture(false)
  const custom = join(dev.paths.appData, '测试')
  assert.equal(setupProfile(dev.app, custom), custom)
  assert.equal(dev.paths.sessionData, custom)
})

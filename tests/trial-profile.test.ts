import assert from 'node:assert/strict'
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { setupTrialProfile } from '../src/main/profile'
import { bundleId, displayName, profileName } from '../src/shared/brand'
import { trialId } from '../src/shared/trial-id'

function fixture(t: TestContext) {
  const base = mkdtempSync(join(tmpdir(), 'huiyu-trial-'))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  const id = 'abcd12345678'
  const dir = join(base, 'Huiyu Trial ' + id)
  const regular = join(base, profileName)
  mkdirSync(regular)
  const data = join(regular, 'companion.sqlite')
  writeFileSync(data, '对照')
  const paths = { appData: base, userData: regular, sessionData: regular }
  let name = ''
  const mock = {
    isPackaged: true,
    commandLine: { hasSwitch: () => false },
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
  const launch = (key = id) =>
    setupTrialProfile(mock as unknown as Parameters<typeof setupTrialProfile>[0], key)
  return { dir, regular, paths, mock, launch, name: () => name, data }
}
test(
  '默认源码保持普通身份，试用按提交分开资料、缓存和启动名称',
  { skip: process.platform === 'win32' },
  (t) => {
    assert.deepEqual(
      [trialId, profileName, displayName, bundleId],
      ['', 'SU7 Companion', '洄语 Huiyu', 'local.su7.companion'],
    )
    const f = fixture(t)
    const marker = join(f.dir, '.huiyu-trial')
    assert.equal(existsSync(f.dir), false)
    assert.equal(f.launch(), f.dir)
    assert.equal(readFileSync(marker, 'utf8'), 'abcd12345678')
    assert.equal(f.paths.userData, f.dir)
    assert.equal(f.paths.sessionData, f.dir)
    assert.equal(f.name(), 'Huiyu Trial abcd12345678')
    const file = join(f.dir, 'companion.sqlite')
    writeFileSync(file, '试用')
    assert.notEqual(f.launch('12345678abcd'), f.dir)
    assert.equal(f.launch(), f.dir)
    assert.equal(readFileSync(marker, 'utf8'), 'abcd12345678')
    assert.equal(readFileSync(file, 'utf8'), '试用')
    assert.equal(readFileSync(f.data, 'utf8'), '对照')
  },
)
test('拒绝普通目录参数、无标记目录、错版与资料链接', { skip: process.platform === 'win32' }, (t) => {
  const f = fixture(t)
  assert.throws(() => f.launch('../other'))
  f.mock.commandLine.hasSwitch = () => true
  assert.throws(() => f.launch())
  f.mock.commandLine.hasSwitch = () => false
  symlinkSync(f.regular, f.dir)
  assert.throws(() => f.launch())
  rmSync(f.dir)
  mkdirSync(f.dir, { mode: 0o700 })
  assert.throws(() => f.launch())
  const marker = join(f.dir, '.huiyu-trial')
  writeFileSync(marker, '12345678abcd')
  assert.throws(() => f.launch())
  writeFileSync(marker, 'abcd12345678')
  symlinkSync(f.data, join(f.dir, 'companion.sqlite'))
  assert.throws(() => f.launch())
  rmSync(join(f.dir, 'companion.sqlite'))
  for (const key of ['companion.sqlite', 'companion.sqlite-journal']) {
    linkSync(f.data, join(f.dir, key))
    assert.throws(() => f.launch())
    rmSync(join(f.dir, key))
  }
  mkdirSync(join(f.dir, 'social'))
  symlinkSync(f.regular, join(f.dir, 'social', 'credentials'))
  assert.throws(() => f.launch())
  assert.equal(readFileSync(f.data, 'utf8'), '对照')
  assert.equal(f.name(), '')
})

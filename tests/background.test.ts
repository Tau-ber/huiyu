import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { electron, testProfile } from '../scripts/quiet-electron.mjs'

test('后台测试只允许真实存在的项目临时子目录，拒绝外部路径、别名和普通文件', async (t) => {
  mkdirSync('.tmp', { recursive: true })
  const dir = mkdtempSync(join(realpathSync('.tmp'), 'quiet-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'not-a-dir')
  writeFileSync(file, 'fixture')
  assert.equal(testProfile(dir), dir)
  for (const value of [
    '',
    '.',
    resolve('.tmp'),
    resolve('.'),
    resolve('src'),
    file,
    join(dir, 'missing'),
  ]) {
    assert.throws(() => testProfile(value))
  }
  const alias = join(dir, 'link')
  symlinkSync(realpathSync('src'), alias, process.platform === 'win32' ? 'junction' : 'dir')
  assert.throws(() => testProfile(alias))
  await assert.rejects(electron.launch({ args: ['.'] }), /独立测试资料目录/)
  const profile = '--user-data-dir=' + dir
  await assert.rejects(electron.launch({ args: [profile, profile] }))
  await assert.rejects(electron.launch({ args: [profile, '--start-maximized'] }))
  await assert.rejects(electron.launch({ args: [profile], env: { SU7_TEST_DIR: resolve('src') } }))
  await assert.rejects(
    electron.launch({ args: [profile], executablePath: process.execPath }),
    /只能验证本项目/,
  )
})

test('成品交互脚本与开发版共用运行顺序，清单模式不启动应用，所有脚本都有单独复验入口', () => {
  const output = execFileSync(process.execPath, ['scripts/verify-smoke.mjs', '--list'], {
    encoding: 'utf8',
  })
  const listed = output.trim().split(/\r?\n/)
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'))
  const expected = Array.from(String(scripts.smoke).matchAll(/scripts\/(smoke[\w-]*\.mjs)/g), (m) => m[1])
  assert.deepEqual(listed, expected)
  assert.equal(new Set(listed).size, listed.length)
  assert.ok(listed.includes('smoke-layout-practice.mjs'))
  const commands = Object.entries(scripts)
    .filter(([name]) => name.startsWith('verify:'))
    .flatMap(([, line]) => String(line).split(' && '))
  for (const name of listed)
    assert.ok(
      commands.some((line) => line.endsWith(' scripts/' + name + ' --packaged')),
      name,
    )
})

test('所有交互测试共用隐藏启动器，禁止绕过它启动桌面应用或操纵系统鼠标', () => {
  const files = readdirSync('scripts').filter((f) => /\.(?:ts|mjs|cjs)$/.test(f))
  const content = (f: string) => readFileSync(join('scripts', f), 'utf8')
  const direct = files.filter((f) =>
    /(?:from |(?:import|require)\()['"]playwright['"]|\b_electron\b/.test(content(f)),
  )
  assert.deepEqual(direct, ['quiet-electron.mjs'])
  for (const f of files) {
    const code = content(f)
    assert.doesNotMatch(
      code,
      /\b(?:osascript|cliclick|robotjs|nut-js|xdotool)\b|\.mouse\.(?:move|click|down|up)\(|\.bringToFront\(/,
      f,
    )
    if (/electron\.launch\(/.test(code) && f !== 'quiet-electron.mjs')
      assert.match(code, /(?:from |import\()['"]\.\/quiet-electron\.mjs['"]/, f)
  }
  const commands = JSON.parse(readFileSync('package.json', 'utf8')).scripts
  for (const [key, value] of Object.entries(commands)) {
    if (key !== 'start') assert.doesNotMatch(String(value), /\belectron\s+\.|npm (?:run )?start\b/, key)
  }
})

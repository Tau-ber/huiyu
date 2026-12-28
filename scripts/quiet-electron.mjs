// Always stage a separate, background-only host. Do not launch installed or archived
// applications directly, even on an error. All native changes are confined to .tmp.
import { _electron } from 'playwright'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { randomBytes, createHash } from 'node:crypto'
import { basename, dirname, join, relative, resolve, isAbsolute, sep } from 'node:path'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  realpathSync,
  copyFileSync,
  cpSync,
  renameSync,
  writeFileSync,
  existsSync,
  lstatSync,
} from 'node:fs'
import { extractFile } from '@electron/asar'
import assert from 'node:assert/strict'

const root = realpathSync(resolve(import.meta.dirname, '..'))
const scratch = join(root, '.tmp')
const require = createRequire(import.meta.url)
const hosts = new Map()
const keys = new Map()
const sessionDirs = new Map()
const sha = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
const mac = process.platform === 'darwin'
const suffix = '--user-data-dir='

export function testProfile(path) {
  assert.ok(typeof path === 'string' && path && isAbsolute(path), '缺少独立测试资料目录')
  const resolved = realpathSync(path)
  assert.ok(
    resolved === resolve(path) &&
      resolved.startsWith(scratch + sep) &&
      lstatSync(resolved).isDirectory() &&
      !lstatSync(scratch).isSymbolicLink(),
    '禁止使用测试范围外的目录',
  )
  return resolved
}

function stage(executablePath) {
  const packed = !!executablePath
  const binary = realpathSync(executablePath || require('electron'))
  const old = hosts.get(binary)
  if (old) return old.bin
  if (packed) assert.ok(binary.startsWith(join(root, 'release') + sep), '只能验证本项目的运行包')
  const path = mkdtempSync(join(scratch, 'quiet-host-'))
  const original = mac ? resolve(binary, '../../..') : dirname(binary)
  const folder = join(path, basename(original))
  const bin = join(folder, relative(original, binary))
  const resources = mac ? join(folder, 'Contents', 'Resources') : join(folder, 'resources')
  const staging = join(resources, 'app')
  try {
    if (mac) {
      assert.ok(original.endsWith('.app'))
      execFileSync('/bin/cp', ['-cR', original, folder])
      const plist = join(folder, 'Contents', 'Info.plist')
      const set = (key, type, value) =>
        execFileSync('/usr/bin/plutil', ['-replace', key, type, value, plist])
      set('LSUIElement', '-bool', 'YES')
      set('CFBundleIdentifier', '-string', 'local.su7.companion.quiet')
      const agent = execFileSync('/usr/bin/plutil', ['-extract', 'LSUIElement', 'raw', plist], {
        encoding: 'utf8',
      }).trim()
      assert.ok(agent === 'true' || agent === '1', '必须以后台应用启动')
    } else cpSync(original, folder, { recursive: true, verbatimSymlinks: true })
    const asar = join(resources, 'app.asar')
    const subject = join(resources, 'subject.asar')
    if (packed) {
      renameSync(asar, subject)
      assert.equal(
        sha(subject),
        sha(
          mac
            ? join(original, 'Contents', 'Resources', 'app.asar')
            : join(original, 'resources', 'app.asar'),
        ),
      )
    }
    assert.ok(!existsSync(asar) && !existsSync(staging))
    const info = JSON.parse(
      packed
        ? extractFile(subject, 'package.json').toString()
        : readFileSync(join(root, 'package.json'), 'utf8'),
    )
    assert.equal(info.name, 'su7-companion')
    assert.equal(info.main, 'dist/main.cjs')
    mkdirSync(staging)
    const quiet = { staging, packaged: packed, entry: packed ? info.main : join(root, info.main) }
    writeFileSync(
      join(staging, 'package.json'),
      JSON.stringify({ name: info.name, version: info.version, main: 'quiet-main.cjs', quiet }),
    )
    copyFileSync(join(root, 'scripts', 'quiet-main.cjs'), join(staging, 'quiet-main.cjs'))
    if (mac) {
      execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', '--timestamp=none', folder], {
        stdio: 'pipe',
      })
      execFileSync('/usr/bin/codesign', ['--verify', '--strict', folder])
    }
    hosts.set(binary, { bin, path })
    return bin
  } catch (error) {
    rmSync(path, { recursive: true, force: true })
    throw error
  }
}
process.once('exit', () => {
  for (const { path } of hosts.values()) rmSync(path, { recursive: true, force: true })
  for (const path of sessionDirs.values()) rmSync(path, { recursive: true, force: true })
})

function options(config) {
  const args = config.args || []
  const supplied = args.filter((arg) => arg.startsWith(suffix))
  assert.ok(supplied.length <= 1)
  const profile = testProfile(supplied[0]?.slice(suffix.length) || config.env?.SU7_TEST_DIR)
  if (config.env?.SU7_TEST_DIR) assert.equal(config.env.SU7_TEST_DIR, profile)
  assert.ok(args.every((a) => a.startsWith(suffix) || a === '.' || a === '--disable-background-networking'))
  if (!keys.has(profile)) keys.set(profile, randomBytes(32).toString('hex'))
  const trial = config.env?.SU7_TRIAL_ID
  if (trial) assert.ok(mac && config.executablePath && /^[a-f0-9]{12}$/.test(trial))
  // Chromium checks parent backup metadata when closing disk caches on
  // macOS. Keep those caches in OS scratch space, separate from the app's
  // test database, which must still live in the checked .tmp profile.
  if (mac && !sessionDirs.has(profile)) {
    sessionDirs.set(profile, realpathSync(mkdtempSync(join(tmpdir(), 'su7-companion-session-'))))
  }
  const env = {
    PATH: process.env.PATH,
    HOME: profile,
    USERPROFILE: profile,
    TMPDIR: profile,
    TEMP: profile,
    TMP: profile,
    APPDATA: profile,
    LOCALAPPDATA: profile,
    SU7_TEST_DIR: profile,
    ...(trial ? { SU7_TRIAL_ID: trial } : {}),
    ...(mac ? { SU7_TEST_SESSION: sessionDirs.get(profile) } : {}),
    SU7_FIXTURE_KEY: keys.get(profile),
    ...(process.platform === 'win32'
      ? { SystemRoot: process.env.SystemRoot, ComSpec: process.env.ComSpec }
      : {}),
  }
  return {
    executablePath: stage(config.executablePath),
    args: [suffix + profile, '--disable-background-networking', '--no-first-run', '--use-mock-keychain'],
    cwd: root,
    env,
    timeout: config.timeout ?? 15000,
  }
}

export function checkImage(entry) {
  const dir = testProfile(dirname(entry))
  assert.equal(entry, join(dir, 'test-main.cjs'))
  const run = options({ env: { SU7_TEST_DIR: dir } })
  execFileSync(run.executablePath, run.args, {
    env: { ...run.env, SU7_IMAGE_CHECK: entry },
    timeout: 30000,
    windowsHide: true,
  })
}

export async function quietStatus(app) {
  const state = await app.evaluate(({ BrowserWindow }) => {
    const { created, shown, focused } = globalThis.quiet
    const win = BrowserWindow.getAllWindows()[0]
    return {
      created,
      shown,
      focused,
      visible: win.isVisible(),
      focus: win.isFocused(),
      focusable: win.isFocusable(),
    }
  })
  assert.deepEqual(state, {
    created: 1,
    shown: 0,
    focused: 0,
    visible: false,
    focus: false,
    focusable: false,
  })
  return state
}

export const electron = {
  async launch(config) {
    const settings = options(config)
    const app = await _electron.launch(settings)
    let closing
    app.process().once('exit', () => {
      if (!closing) {
        process.exitCode = 1
        console.error('后台测试进程意外退出。')
      }
    })
    try {
      const page = await app.firstWindow({ timeout: settings.timeout })
      await quietStatus(app)
      const trial = settings.env.SU7_TRIAL_ID
      const expected = trial
        ? join(settings.env.SU7_TEST_DIR, 'Huiyu Trial ' + trial)
        : settings.env.SU7_TEST_DIR
      assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), expected)
      if (mac)
        assert.equal(
          await app.evaluate(({ app }) => app.getPath('sessionData')),
          trial ? expected : settings.env.SU7_TEST_SESSION,
        )
      const virtualIO = () => {
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: {
            writeText: async (text) => {
              globalThis.su7TestCopy = text
            },
          },
        })
        Object.defineProperty(navigator, 'hid', { configurable: true, value: undefined })
      }
      await page.addInitScript(virtualIO)
      await page.waitForURL(/^file:/, { waitUntil: 'domcontentloaded', timeout: settings.timeout })
      await page.evaluate(virtualIO)
      const close = app.close.bind(app)
      async function checkedClose() {
        try {
          await quietStatus(app)
        } finally {
          await close()
        }
      }
      app.close = () =>
        (closing ??= checkedClose().catch((error) => {
          // Some suites close in a best-effort finally block. A failed guard
          // must still fail the test command even when teardown is caught.
          process.exitCode = 1
          console.error('后台窗口退出检查失败。')
          throw error
        }))
      return app
    } catch (error) {
      await app.close().catch(() => {})
      throw error
    }
  },
}

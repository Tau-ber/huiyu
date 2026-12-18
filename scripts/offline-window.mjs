// Run solely in a throwaway profile with the built-in offline connectors.
import { binaryFor } from './artifacts.ts'
import { electron } from './quiet-electron.mjs'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'

export async function offlineWindow(suite, run) {
  const packaged = process.argv[2] === '--packaged'
  const root = resolve(import.meta.dirname, '..')
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const executablePath = packaged ? join(root, 'release', version, binaryFor(version)) : undefined
  mkdirSync(join(root, '.tmp'), { recursive: true })
  const dir = mkdtempSync(join(root, '.tmp', suite + '-'))
  let app, page
  const errors = []
  const q = (s) => page.locator(s)
  const btn = (name) => page.getByRole('button', { name, exact: true })
  const visible = (target) => target.waitFor({ state: 'visible' })
  const click = (name) => btn(name).click()
  const draft = () => page.getByLabel('回复内容', { exact: true })
  const inspect = async () =>
    page.evaluate(async () => (await window.companion.social({ op: 'read' })).inbox)
  const close = () => q('dialog[aria-label="社交消息"] > .row button[title="关闭"]').click()
  const shot = async (name) => {
    if (process.env.SU7_SHOTS) {
      await page.screenshot({ path: join(root, '.tmp', name + '.png'), scale: 'css' })
    }
  }
  async function size(w, h) {
    await app.evaluate(
      ({ BrowserWindow }, [width, height]) => BrowserWindow.getAllWindows()[0].setSize(width, height),
      [w, h],
    )
    await page.waitForFunction((width) => innerWidth === width, w)
    const overflow = await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          'dialog,.social-form,.social-nav,.social-content,.letter-view,.navfoot,nav,.mail-notice,.health-history,.replace-list,main',
        ),
      ]
        .filter((n) => n.scrollWidth > n.clientWidth + 2)
        .map((n) => n.className),
    )
    assert.deepEqual(overflow, [])
  }
  async function launch() {
    app = await electron.launch({
      executablePath,
      cwd: root,
      args: [...(packaged ? [] : ['.']), '--user-data-dir=' + dir],
      env: { ...process.env, SU7_TEST_DIR: dir },
      timeout: 15000,
    })
    assert.deepEqual(
      await app.evaluate(({ app }) => [app.getPath('userData'), app.getVersion(), app.isPackaged]),
      [dir, version, packaged],
    )
    await app.evaluate(() => {
      globalThis.network = []
      globalThis.fetch = async () => {
        globalThis.network.push('fetch')
        throw new Error('unexpected fetch')
      }
      globalThis.WebSocket = class {
        constructor() {
          globalThis.network.push('socket')
          throw new Error('unexpected socket')
        }
      }
    })
    page = await app.firstWindow()
    page.setDefaultTimeout(7500)
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (r) => {
      if (!r.url().startsWith('file:')) errors.push('外部资源')
    })
    await visible(btn('社交消息'))
  }
  const ipc = async (c) => {
    const r = await page.evaluate((cmd) => window.companion.social(cmd), c)
    assert.equal(r.error, undefined)
    return r
  }
  const waitCount = async (n) =>
    page.waitForFunction((count) => document.querySelectorAll('.letter').length === count, n)
  const letter = (text) => q('.letter').filter({ hasText: text })
  const openDemo = async (name) => {
    await click(name)
    await q('.social-sample button').click()
    await visible(draft())
  }
  const writeMessage = async (actor, text, group = false) => {
    await click('QQ 机器人')
    await page.getByLabel('模拟发信人').selectOption({ label: actor })
    await page.getByLabel('模拟来信').fill(text)
    if (group) await page.getByLabel('模拟群聊 @').check()
    await click('添加来信')
    await visible(q('.bot-bubble').filter({ hasText: text }))
  }
  async function answer(text) {
    await draft().fill(text)
    await click('核对回复')
    await click('确认模拟回复')
    await visible(q('.mine-bot'))
    assert.equal(await q('.mine-bot').innerText(), text)
  }
  try {
    await launch()
    await run({
      get app() {
        return app
      },
      get page() {
        return page
      },
      async restart() {
        assert.deepEqual(await app.evaluate(() => globalThis.network), [])
        await app.close()
        await launch()
        return page
      },
      q,
      btn,
      visible,
      click,
      draft,
      inspect,
      close,
      shot,
      size,
      ipc,
      waitCount,
      letter,
      openDemo,
      writeMessage,
      answer,
    })
    assert.deepEqual(await app.evaluate(() => globalThis.network), [])
    assert.deepEqual(errors, [])
  } catch (e) {
    if (page && !page.isClosed()) await shot(suite + '-failure')
    throw e
  } finally {
    await app?.close().catch(() => {})
    rmSync(dir, { recursive: true, force: true })
  }
}

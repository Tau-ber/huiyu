import { binaryFor } from './artifacts.ts'
import { electron } from './quiet-electron.mjs'
import assert from 'node:assert/strict'
import { resolve, join } from 'node:path'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
// Use the isolated test host registry. Do not occupy a native key combination.
mkdirSync('.tmp', { recursive: true })
const dir = mkdtempSync(resolve('.tmp/shortcut-'))
const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
const executablePath = resolve('release', version, binaryFor(version))

let app
try {
  app = await electron.launch({ executablePath, args: ['--user-data-dir=' + dir], timeout: 12000 })
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), dir)
  const page = await app.firstWindow({ timeout: 8000 })
  page.setDefaultTimeout(6500)
  await page.locator('.composer').waitFor()
  const registered = () => app.evaluate(() => globalThis.quiet.shortcuts.has('CommandOrControl+Shift+Y'))
  assert.equal(await registered(), false)
  await page.locator('.navfoot button').last().click()
  const box = page.locator('.su7-bind input')
  await box.click()
  await page.locator('.su7-bind input:checked:enabled,.su7-bind .error').first().waitFor()
  if (await page.locator('.su7-bind .error').count()) {
    throw new Error(await page.locator('.su7-bind .error').innerText())
  }
  assert.equal(await registered(), true)
  await box.click()
  await page.locator('.su7-bind input:not(:checked):enabled').waitFor()
  assert.equal(await registered(), false)
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].webContents.send('companion:wake'),
  )
  await page.waitForFunction(() => document.activeElement?.matches('.composer textarea'))
  assert.equal(await page.locator('.mine').count(), 0)
  console.log('在模拟注册表核验快捷键绑定和释放，模拟唤起使输入框获得页面内焦点，没有新增消息')
} finally {
  if (app) await app.close()
  rmSync(dir, { recursive: true, force: true })
}

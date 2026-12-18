// Temporary profile, synthetic memories, loopback model and no keys.
import { binaryFor } from './artifacts.ts'
import { electron } from './quiet-electron.mjs'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'

const root = resolve(import.meta.dirname, '..')
const packaged = process.argv[2] === '--packaged'
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const executablePath = packaged ? join(root, 'release', version, binaryFor(version)) : undefined
mkdirSync(join(root, '.tmp'), { recursive: true })
const dir = mkdtempSync(join(root, '.tmp', 'scope-'))
const requests = [],
  errors = []
const server = createServer(async (req, res) => {
  if (req.url !== '/v1/chat/completions' || req.method !== 'POST' || req.headers.authorization) {
    errors.push('意外请求')
    res.writeHead(400).end()
    return
  }
  let body = ''
  req.setEncoding('utf8')
  for await (const part of req) body += part
  requests.push(JSON.parse(body))
  const content =
    requests.at(-1).messages.at(-1).content === game
      ? '假设答案是 73，范围从 1 到 100。先猜 50，发现太小，就只在 51 到 100 中找。再猜 75，发现太大，范围就缩到 51 到 74。每次都猜中间的数，最多 7 次就能猜中。'
      : '我收到了这次提问。'
  const message = JSON.stringify({ choices: [{ delta: { content } }] })
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  res.end('data: ' + message + '\n\ndata: [DONE]\n\n')
})
let app, page
const q = (s) => page.locator(s)
const title = (name) => page.getByTitle(name, { exact: true })
const button = (name) => page.getByRole('button', { name, exact: true })
const checkbox = (name) => page.getByRole('checkbox', { name, exact: true })
const draft = () => q('.composer textarea')
const visible = (target) => target.waitFor({ state: 'visible' })
const nameChoice = '只在问到称呼时带入'
const pinChoice = '置顶记忆只在相关时带入'
const name = '叫我 小舟'
const pin = '我想学木雕'
const ordinary = '解释一下二分查找。'
const game = '怎么用二分查找猜数字？'
const askName = '你还记得我叫什么吗？'
const askPin = '我想学的木雕，该怎么入门？'
const change = async (label, value) => {
  assert.equal(await checkbox(label).isChecked(), !value)
  await checkbox(label).click()
  await visible(page.getByRole('checkbox', { name: label, exact: true, checked: value }))
}
async function command(c) {
  const r = await page.evaluate((cmd) => window.companion.run(cmd), c)
  assert.equal(r.error, undefined)
  return r.state
}
async function launch() {
  app = await electron.launch({
    cwd: root,
    executablePath,
    args: [...(packaged ? [] : ['.']), '--user-data-dir=' + dir, '--disable-background-networking'],
    env: { ...process.env, SU7_TEST_DIR: dir },
    timeout: 15000,
  })
  // Check identity before any interaction with the renderer or its state.
  assert.deepEqual(
    await app.evaluate(({ app }) => [app.getPath('userData'), app.getVersion(), app.isPackaged]),
    [dir, version, packaged],
  )
  page = await app.firstWindow({ timeout: 10000 })
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (!r.url().startsWith('file:')) errors.push('渲染进程访问外部资源')
  })
  await visible(draft())
}
async function resize(width, height) {
  await app.evaluate(
    ({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h),
    [width, height],
  )
  await page.waitForFunction((w) => innerWidth === w, width)
  assert.deepEqual(
    await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          '.bond,.scope-switches,.bond-tabs,.scope-result,.pane,dialog,.composer,main',
        ),
      ]
        .filter((node) => node.scrollWidth > node.clientWidth + 2)
        .map((node) => node.className),
    ),
    [],
  )
}
async function panel(query) {
  await draft().fill(query)
  await title('长期记忆').click()
  await button('下次请求').click()
  await visible(checkbox('按需召回'))
}
async function closePanel() {
  await title('关闭面板').click()
  await q('.bond').waitFor({ state: 'hidden' })
}
async function assertScope(expected) {
  await visible(
    q('.scope-result').filter({
      hasText: '带入 ' + expected.length + ' 条，未带入 ' + (2 - expected.length) + ' 条',
    }),
  )
  const included = await q('.bond-options .why-recall p').allTextContents()
  assert.deepEqual(included.sort(), [...expected].sort())
}
async function reviewedSend(query, expected, panelOpen = true) {
  const n = requests.length
  let preview
  if (panelOpen) {
    await assertScope(expected)
    preview = await q('.bond details')
      .filter({ has: page.getByText('人格、模式和记忆', { exact: true }) })
      .locator('p.raw')
      .textContent()
    await closePanel()
  } else await draft().fill(query)
  assert.equal(await draft().inputValue(), query)
  const previous = await q('article.theirs[data-status=done]').count()
  await title('核对后发送').click()
  const scope = q('dialog .send-content details').filter({
    hasText: '人格与长期记忆 · ' + expected.length + ' 条',
  })
  await scope.locator('summary').click()
  const system = await scope.locator('.raw').textContent()
  if (preview !== undefined) assert.equal(system, preview)
  for (const memory of [name, pin]) assert.equal(system.includes(memory), expected.includes(memory))
  assert.equal(requests.length, n)
  await button('带入上下文发送').click()
  await visible(q('article.theirs[data-status=done]').nth(previous))
  assert.equal(requests.length, n + 1)
  const { messages } = requests[n]
  assert.deepEqual(messages, [
    { role: 'system', content: system },
    { role: 'user', content: query },
  ])
  if (!expected.length) assert.doesNotMatch(JSON.stringify(messages), /小舟|我想学木雕|用户确认的长期记忆/)
}
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const baseUrl = 'http://127.0.0.1:' + server.address().port + '/v1'
  await launch()
  const first = await command({ op: 'read' })
  assert.equal(first.bond.settings.selective, false)
  assert.equal(first.memories.length, 0)
  const person = first.person
  await command({ op: 'memory', person, text: name, category: '称呼', enabled: true })
  await command({ op: 'memory', person, text: pin, category: '目标', enabled: true, pinned: true })
  await command({ op: 'limit', limit: 0 })
  await command({ op: 'saveService', form: { name: '本机回环', model: 'scope-test', baseUrl } })
  await page.reload()
  await visible(draft())
  await panel(ordinary)
  assert.equal(await q('.scope-switches').count(), 0)
  await change('按需召回', true)
  await visible(checkbox(nameChoice))
  assert.equal(await checkbox(nameChoice).isChecked(), false)
  assert.equal(await checkbox(pinChoice).isChecked(), false)
  await reviewedSend(ordinary, [name, pin])
  await panel(ordinary)
  await change(nameChoice, true)
  await reviewedSend(ordinary, [pin])
  await panel(ordinary)
  await change(nameChoice, false)
  await change(pinChoice, true)
  await reviewedSend(ordinary, [name])
  console.log('通过 · 默认与两项独立开关、长期记忆面板和发送核对与本机请求逐字一致')
  await title('新建会话').click()
  await q('article.theirs').first().waitFor({ state: 'detached' })
  await panel(game)
  assert.equal(await checkbox(pinChoice).isChecked(), true)
  await change(nameChoice, true)
  await assertScope([])
  await resize(720, 550)
  assert.equal(await checkbox(nameChoice).isChecked(), true)
  assert.equal(await checkbox(pinChoice).isChecked(), true)
  await resize(1180, 800)
  await reviewedSend(game, [])
  await panel(askName)
  await assertScope([name])
  if (process.env.SU7_SHOTS) {
    await q('.toast').waitFor({ state: 'hidden' })
    await page.screenshot({ path: join(root, '.tmp', 'scope.png'), scale: 'css' })
  }
  await reviewedSend(askName, [name])
  await panel(askPin)
  await reviewedSend(askPin, [pin])
  console.log('通过 · 双开关、普通问题零注入、分别询问称呼和置顶目标、720 × 550 小窗')
  await app.close()
  app = undefined
  await launch()
  const state = await command({ op: 'read' })
  assert.equal(state.person, person)
  assert.ok(state.bond.settings.nameOnDemand && state.bond.settings.pinOnDemand)
  await panel(ordinary)
  assert.equal(await checkbox(nameChoice).isChecked(), true)
  assert.equal(await checkbox(pinChoice).isChecked(), true)
  await reviewedSend(ordinary, [])
  await q('.person').nth(1).click()
  await visible(q('.who').getByText('澄海'))
  const other = await command({ op: 'read' })
  assert.notEqual(other.person, person)
  assert.equal(other.memories.length, 0)
  assert.equal(other.bond.settings.selective, false)
  assert.ok(!other.bond.settings.nameOnDemand && !other.bond.settings.pinOnDemand)
  await reviewedSend(askName, [], false)
  await q('.person').first().click()
  await visible(q('.who').getByText('白龙星遥'))
  await panel(askName)
  await reviewedSend(askName, [name])
  assert.equal(requests.length, 9)
  assert.deepEqual(errors, [])
  console.log('通过 · 退出重启后设置保持，切换角色不共享称呼、置顶项或开关，返回原角色恢复')
} catch (e) {
  if (page && !page.isClosed() && process.env.SU7_SHOTS)
    await page.screenshot({ path: join(root, '.tmp', 'scope-failure.png'), scale: 'css' })
  throw e
} finally {
  await app?.close().catch(() => {})
  server.close()
  server.closeAllConnections()
  rmSync(dir, { recursive: true, force: true })
}

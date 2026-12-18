// Synthetic history and a loopback chat endpoint, never point this at a real profile.
import { binaryFor } from './artifacts.ts'
import { electron } from './quiet-electron.mjs'
import { mkdirSync, mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { Store } from '../src/main/store.ts'
import { saveMemory, modifyBond } from '../src/main/bond.ts'

const root = resolve(import.meta.dirname, '..')
const packaged = process.argv[2] === '--packaged'
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
const executablePath = packaged ? join(root, 'release', version, binaryFor(version)) : undefined
mkdirSync(join(root, '.tmp'), { recursive: true })
const dir = mkdtempSync(join(root, '.tmp', 'follow-'))
const requests = [],
  errors = []
let failOnce = false
const server = createServer(async (req, res) => {
  let body = ''
  for await (const chunk of req) body += chunk
  if (req.url !== '/v1/chat/completions' || req.headers.authorization) errors.push('非预期请求')
  requests.push(JSON.parse(body))
  if (failOnce) {
    failOnce = false
    res.writeHead(429, { 'Content-Type': 'application/json' })
    res.end('{}')
    return
  }
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  res.end(
    'data: ' +
      JSON.stringify({ choices: [{ delta: { content: '我们可以从西湖边的北山街出发。' } }] }) +
      '\n\ndata: [DONE]\n\n',
  )
})
let app, page
const q = (selector) => page.locator(selector)
const btn = (name) => page.getByRole('button', { name, exact: true })
const title = (name) => page.getByTitle(name, { exact: true })
const visible = (el) => el.waitFor({ state: 'visible' })
async function shot(name) {
  if (process.env.SU7_SHOTS) {
    await q('.toast').waitFor({ state: 'hidden' })
    await page.screenshot({ path: join(root, '.tmp', name + '.png'), scale: 'css' })
  }
}
async function size(width, height) {
  await app.evaluate(
    ({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h),
    [width, height],
  )
  await page.waitForFunction((w) => innerWidth === w, width)
  const over = await page.evaluate(() =>
    [
      ...document.querySelectorAll(
        'dialog,main,.composer,.tools,.trail-head,.trail,.compare-list,.bond-tabs,.bond,.memory,.seek-line,.pane,.memorybtn,.trail-entry',
      ),
    ]
      .filter((x) => x.scrollWidth > x.clientWidth + 2)
      .map((el) => el.className),
  )
  assert.deepEqual(over, [])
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
  page = await app.firstWindow({ timeout: 10000 })
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (!r.url().startsWith('file:')) errors.push('渲染进程请求外部资源')
  })
  await visible(q('.composer textarea'))
}
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const baseUrl = 'http://127.0.0.1:' + server.address().port + '/v1'
  const db = new Store(join(dir, 'companion.sqlite'))
  db.transaction(() => {
    saveMemory(db, { op: 'memory', text: '叫我 小禾', enabled: true })
    saveMemory(db, { op: 'memory', text: '我们一起在西湖边散步', category: '共同经历', enabled: true })
    saveMemory(db, { op: 'memory', text: '我想学西班牙语', category: '目标', enabled: true })
    modifyBond(db, {
      op: 'bond',
      person: db.profile.person,
      action: 'settings',
      patch: { selective: true },
    })
    db.run("INSERT INTO services VALUES('preview','本机测试',?,'本机回环','v1')", baseUrl)
    db.profile.service = 'preview'
  })
  db.db.close()
  await launch()
  const draft = () => q('.composer textarea')
  const read = () => page.evaluate(async () => (await window.companion.run({ op: 'read' })).state)
  const open = async (tab) => {
    await title('长期记忆').click()
    await btn(tab).click()
  }
  const close = async () => {
    await title('关闭面板').click()
    await q('.bond').waitFor({ state: 'hidden' })
  }
  const done = async (count) => {
    await visible(q('article.theirs[data-status=done]').nth(count - 1))
    assert.equal(requests.length, count)
  }
  const system = (i) => requests[i - 1].messages[0].content
  const trial = () => q('dialog[aria-label="试聊语气"]')
  const lab = (name) => trial().getByRole('button', { name, exact: true })
  await draft().fill('我的未发草稿')
  await open('相处')
  await btn('试聊语气').click()
  await lab('耐心倾听').click()
  const before = await q('.trial-answer').innerText()
  await lab('分步指导').click()
  assert.notEqual(await q('.trial-answer').innerText(), before)
  await lab('学习计划').click()
  await shot('trial')
  await lab('换一个试试').click()
  await visible(q('.trial-answer').nth(1))
  await size(720, 550)
  await lab('代码排错').click()
  await lab('为什么').click()
  await size(720, 550)
  await lab('关闭试聊').click()
  assert.equal((await read()).bond.settings.detail, 3)
  assert.equal(await draft().inputValue(), '我的未发草稿')
  await btn('试聊语气').click()
  await lab('分步指导').click()
  await lab('应用到当前角色').click()
  // The right-hand endpoint always reads 详细分步. Wait for the selection to match.
  await visible(q('.bond-scale .bond-on').filter({ hasText: /^详细分步$/ }))
  const config = await read()
  assert.equal(config.bond.settings.detail, 5)
  assert.equal(config.bond.settings.initiative, 5)
  assert.equal(config.lines.length, 0)
  assert.equal(config.bond.conversations, 0)
  assert.equal(requests.length, 0)
  console.log('通过 · 三种场景试聊、偏好预览和应用、窄窗、取消不改设置、无联网与历史写入')

  await btn('下次请求').click()
  const follow = page.getByLabel('追问时接续上一轮记忆')
  assert.equal(await follow.isChecked(), false)
  await follow.click()
  await visible(page.getByRole('checkbox', { name: '追问时接续上一轮记忆', checked: true }))
  await close()
  await draft().fill('聊聊西湖吧。')
  await title('发送').click()
  await btn('带入上下文发送').click()
  await done(1)
  assert.match(system(1), /西湖边散步/)
  assert.match(system(1), /详细分步/)
  await draft().fill('别提西湖，换个话题。')
  assert.equal(await q('.carry-hint').count(), 0)
  await draft().fill('那上次呢？')
  await visible(q('.carry-hint'))
  await size(720, 550)
  await size(1180, 810)
  await shot('carry')
  await title('核对后发送').click()
  await visible(q('.carry-note'))
  await btn('取消').click()
  assert.equal(requests.length, 1)
  assert.equal(await draft().inputValue(), '那上次呢？')
  await title('发送').click()
  await done(2)
  assert.match(system(2), /西湖边散步/)
  assert.doesNotMatch(system(2), /接续上一轮|西班牙语|我的未发草稿/)
  await q('article.theirs').last().getByText('本轮带入', { exact: true }).click()
  await visible(q('.used-list').getByText('接续上一轮', { exact: true }))
  assert.match(await q('.use-summary').innerText(), /1 轮历史 · 2 条记忆/)
  await shot('use')
  await btn('关闭记录').click()
  console.log('通过 · 单轮匹配、短问接续、核对取消、HTTP 实发与本轮带入一致')

  await app.close()
  app = undefined
  await launch()
  await draft().fill('继续')
  await visible(q('.carry-hint'))
  await btn('不接续').click()
  await q('.carry-hint').waitFor({ state: 'hidden' })
  await title('发送').click()
  await done(3)
  assert.doesNotMatch(system(3), /西湖边散步/)
  assert.match(system(3), /小禾/)
  await draft().fill('想聊聊西湖。')
  await title('核对后发送').click()
  await page.getByLabel('本次不带记忆和相处偏好').check()
  await btn('留在本会话发送').click()
  await done(4)
  assert.equal(requests[3].messages.length, 8)
  assert.doesNotMatch(system(4), /西湖边散步|小禾|详细分步/)
  assert.equal((await read()).rooms.length, 1)
  await draft().fill('聊聊西湖吧。')
  await title('发送').click()
  await done(5)
  assert.match(system(5), /西湖边散步/)
  await q('article.theirs').last().getByText('本轮带入', { exact: true }).click()
  await q('.used-row').filter({ hasText: '西湖边散步' }).getByText('停用记忆').click()
  await btn('确认').click()
  await visible(q('dialog').getByText(/部分记忆已修改/))
  await btn('关闭记录').click()
  await btn('继续').click()
  await done(6)
  assert.doesNotMatch(system(6), /西湖边散步/)
  failOnce = true
  await draft().fill('再试一次')
  await title('核对后发送').click()
  await page.getByLabel('本次不带记忆和相处偏好').check()
  await btn('留在本会话发送').click()
  await visible(q('article.theirs[data-status=error]'))
  assert.equal(requests.length, 7)
  await app.close()
  app = undefined
  await launch()
  await btn('重试').click()
  await visible(q('dialog').getByText(/上一次未带入/))
  assert.ok(await page.getByLabel('本次不带记忆和相处偏好').isChecked())
  assert.equal(requests.length, 7)
  await btn('留在本会话发送').click()
  await visible(q('article.theirs[data-status=done]').nth(6))
  assert.equal(requests.length, 8)
  assert.equal((await read()).lines.length, 14)
  assert.deepEqual(requests[6].messages, requests[7].messages)
  assert.doesNotMatch(system(8), /小禾|详细分步/)
  await open('下次请求')
  await page.getByLabel('每次发给模型前都确认').click()
  await visible(page.getByRole('checkbox', { name: '每次发给模型前都确认', checked: true }))
  await close()
  await q('article.mine').last().getByText('编辑', { exact: true }).click()
  await page.getByLabel('修改后的消息').fill('修改后在分支问')
  await btn('创建分支并发送').click()
  await page.getByLabel('本次不带记忆和相处偏好').check()
  await btn('在新分支发送').click()
  await visible(q('article.mine').last().getByText('修改后在分支问', { exact: true }))
  await visible(q('article.theirs[data-status=done]').nth(6))
  assert.equal(requests.length, 9)
  assert.doesNotMatch(system(9), /小禾|详细分步/)
  assert.equal((await read()).rooms.length, 2)
  assert.equal((await read()).topic, undefined)
  console.log('通过 · 单次排除后限流、重启重试默认排除、修改问题分支发送与正文核对')
  await q('.person').nth(1).click()
  await visible(q('.who').getByText('澄海'))
  assert.equal((await read()).bond.settings.detail, 3)
  assert.equal((await read()).topic, undefined)
  assert.deepEqual(errors, [])
  console.log('通过 · 重启后取消接续、单次不带记忆、下一轮恢复、从回执停用与角色隔离')
} catch (e) {
  if (page && !page.isClosed()) {
    console.error((await q('body').innerText()).slice(-510))
    if (process.env.SU7_SHOTS) await page.screenshot({ path: '.tmp/follow-error.png', scale: 'css' })
  }
  throw e
} finally {
  await app?.close().catch(() => {})
  server.close()
  server.closeAllConnections()
  rmSync(dir, { recursive: true, force: true })
}

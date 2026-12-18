// Real Electron and HTTP, synthetic data only.
import { binaryFor } from './artifacts.ts'
import { electron } from './quiet-electron.mjs'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { once } from 'node:events'
import { createServer } from 'node:http'
import assert from 'node:assert/strict'

const root = resolve(import.meta.dirname, '..')
const packaged = process.argv.includes('--packaged')
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const executablePath = packaged ? join(root, 'release', version, binaryFor(version)) : undefined

const requests = [],
  errors = []
let app, page, origin
const question = '今晚适合去看星星吗？'
const answer = '出发前可以先看看云量。'
const server = createServer(async (req, res) => {
  if (req.url !== '/source/v1/chat/completions' || req.method !== 'POST' || req.headers.authorization) {
    errors.push('意外请求')
    return res.writeHead(400).end()
  }
  let body = ''
  req.setEncoding('utf8')
  for await (const part of req) body += part
  requests.push(JSON.parse(body).messages.at(-1).content)
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  res.end('data: ' + JSON.stringify({ choices: [{ delta: { content: answer } }] }) + '\n\ndata: [DONE]\n\n')
})
mkdirSync(join(root, '.tmp'), { recursive: true })
const dir = mkdtempSync(join(root, '.tmp', 'access-'))
const q = (selector) => page.locator(selector)
const btn = (name) => page.getByRole('button', { name, exact: true })
const checkbox = (name) => page.getByRole('checkbox', { name, exact: true })
const visible = (el) => el.waitFor({ state: 'visible' })
const draft = () => q('.composer textarea')
const send = () => page.getByTitle('发送', { exact: true }).click()
const done = (n) => visible(q('article.theirs[data-status=done]').nth(n - 1))
const read = () => command({ op: 'read' })

async function command(c) {
  const result = await page.evaluate((cmd) => window.companion.run(cmd), c)
  assert.equal(result.error, undefined)
  return result.state
}
async function launch() {
  app = await electron.launch({
    executablePath,
    cwd: root,
    args: [...(packaged ? [] : ['.']), '--user-data-dir=' + dir, '--disable-background-networking'],
    env: { ...process.env, SU7_TEST_DIR: dir },
    timeout: 15000,
  })
  assert.deepEqual(
    await app.evaluate(({ app }) => [app.getPath('userData'), app.getVersion(), app.isPackaged]),
    [dir, version, packaged],
  )
  await app.evaluate((_, host) => {
    const send = globalThis.fetch
    globalThis.blocked = 0
    globalThis.fetch = async (url, options) => {
      if (url !== host + '/source/v1/chat/completions') {
        globalThis.blocked++
        throw Error('仅允许本机测试服务')
      }
      return send(url, { ...options, redirect: 'error' })
    }
  }, origin)
  page = await app.firstWindow({ timeout: 10000 })
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (!r.url().startsWith('file:')) errors.push('渲染进程请求外部资源')
  })
  await visible(draft())
}
async function close() {
  assert.equal(await app.evaluate(() => globalThis.blocked), 0)
  await app.close()
  app = undefined
}
async function connect(model) {
  await command({
    op: 'saveService',
    form: { name: '本机测试', model, baseUrl: origin + '/' + model + '/v1' },
  })
  await page.reload()
  await visible(draft())
}
async function size(width, height) {
  await app.evaluate(
    ({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h),
    [width, height],
  )
  await page.waitForFunction((w) => innerWidth === w, width)
  assert.deepEqual(
    await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          'dialog,.access-body,.access-service,.access-confirm,.hints,main,.composer',
        ),
      ]
        .filter((el) => el.scrollWidth > el.clientWidth + 2)
        .map((el) => el.className),
    ),
    [],
  )
}
async function shot(name) {
  if (!process.env.SU7_SHOTS) return
  await q('.toast').waitFor({ state: 'hidden' })
  await page.screenshot({ path: join(root, '.tmp', name + '.png'), scale: 'css' })
}
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  origin = 'http://127.0.0.1:' + server.address().port
  await launch()

  const access = () => btn('数据与授权').click()
  const count = async (n) => visible(q('.access-service small').filter({ hasText: n + ' 个会话已授权' }))
  const review = () => checkbox('每次发送聊天前都确认')
  const confirm = () => btn('带入上下文发送')
  await access()
  await visible(q('.access-body').getByText(/尚未配置模型服务/))
  assert.equal(await q('.access-service').count(), 0)
  await review().click()
  await visible(q('.access-body input:checked'))
  await page.waitForFunction(async () => (await window.companion.run({ op: 'read' })).state.reviewAll)
  await review().click()
  await visible(q('.access-body input:not(:checked)'))
  await page.waitForFunction(async () => !(await window.companion.run({ op: 'read' })).state.reviewAll)
  await btn('完成').click()
  await connect('source')
  await access()
  await count(0)
  assert.ok(await btn('撤回聊天授权').isDisabled())
  await btn('完成').click()
  await draft().fill(question)
  await send()
  await visible(confirm())
  assert.deepEqual(requests, [])
  await confirm().click()
  await done(1)
  assert.deepEqual(requests, [question])
  assert.equal(await q('article.theirs .ai-origin').innerText(), 'AI 生成')
  assert.ok(!(await read()).needsConsent)
  console.log('通过 · 模拟模式可管理逐次确认，未授权时必须核对，确认后只请求一次本机模型并标明 AI 来源')
  await access()
  await count(1)
  await size(1180, 800)
  await shot('access')
  await btn('撤回聊天授权').click()
  await btn('取消').click()
  await count(1)
  assert.ok(!(await read()).needsConsent)
  await btn('撤回聊天授权').click()
  await size(720, 550)
  await btn('确认撤回').scrollIntoViewIfNeeded()
  await shot('access-small')
  await btn('确认撤回').click()
  await count(0)
  await visible(q('.access-result'))
  assert.ok(await btn('撤回聊天授权').isDisabled())
  assert.ok((await read()).needsConsent)
  await btn('完成').click()
  await close()
  console.log('通过 · 两种窗口核对服务授权数，取消不改变状态，确认后撤回该服务授权')
  await launch()
  await done(1)
  const state = await read()
  assert.ok(state.needsConsent)
  assert.equal(state.services.find((m) => m.id === state.service).sharedRooms, 0)
  assert.equal(state.lines.at(-1).content, answer)
  const next = '明天呢？'
  await draft().fill(next)
  await send()
  await visible(confirm())
  await btn('取消').click()
  assert.equal(await draft().inputValue(), next)
  assert.deepEqual(requests, [question])
  assert.deepEqual(errors, [])
  await close()
  console.log('通过 · 重启保留配置和原问答，再发仍需确认，取消保留草稿且无新请求')
} catch (e) {
  if (page && !page.isClosed()) await shot('access-failure')
  throw e
} finally {
  await app?.close().catch(() => {})
  server.close()
  server.closeAllConnections()
  rmSync(dir, { recursive: true, force: true })
}

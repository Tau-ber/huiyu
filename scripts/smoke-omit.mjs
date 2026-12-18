// Real Electron and HTTP, synthetic data only. The two services share a loopback port.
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

const omit = '这次展览的内部代号是蓝砚'
const keep = '我想学木雕'
const extra = '我偏爱乘火车旅行'
const pairs = [
  ['上周的画放在哪里？', '那幅画收在书架最上层。'],
  ['帮我记一下，' + omit + '。', '好的，我知道了。'],
  ['展览暂时叫什么名字？', '内部暂时称作「蓝砚」。'],
  ['木雕入门画什么好？', '先画几片形状简单的叶子。'],
  ['我该怎样安排周末的练习？', '周六练习线条，周日复盘作品。'],
  ['周六的练习需要多久？', '先从二十分钟开始。'],
  ['帮我列一下练习材料。', '先准备纸和铅笔。'],
]
const requests = [],
  errors = []
let app,
  page,
  origin,
  limited = false
const server = createServer(async (req, res) => {
  const target = req.url === '/target/v1/chat/completions'
  if (
    (!target && req.url !== '/source/v1/chat/completions') ||
    req.method !== 'POST' ||
    req.headers.authorization
  ) {
    errors.push('意外请求')
    return res.writeHead(400).end()
  }
  let body = ''
  req.setEncoding('utf8')
  for await (const part of req) body += part
  const data = JSON.parse(body)
  requests.push({ target, data })
  const pair = pairs.find(([question]) => question === data.messages.at(-1).content)
  if (!pair) {
    errors.push('提问原文已改变')
    return res.writeHead(400).end()
  }
  if (limited) {
    limited = false
    return res.writeHead(429, { 'Content-Type': 'application/json' }).end('{}')
  }
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  res.end(
    'data: ' + JSON.stringify({ choices: [{ delta: { content: pair[1] } }] }) + '\n\ndata: [DONE]\n\n',
  )
})
mkdirSync(join(root, '.tmp'), { recursive: true })
const dir = mkdtempSync(join(root, '.tmp', 'omit-'))
const q = (selector) => page.locator(selector)
const btn = (name) => page.getByRole('button', { name, exact: true })
const checkbox = (name) => page.getByRole('checkbox', { name, exact: true })
const visible = (el) => el.waitFor({ state: 'visible' })
const draft = () => q('.composer textarea')
const send = () => page.getByTitle('发送', { exact: true }).click()
const stay = () => btn('留在本会话发送').click()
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
      if (![host + '/source/v1/chat/completions', host + '/target/v1/chat/completions'].includes(url)) {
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
          'dialog,.send-content,.overlap-alert,.share-actions,.send-choice,main,.composer',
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
async function exclude() {
  await btn('调整本轮范围').click()
  const fact = checkbox('本轮带入' + omit)
  assert.ok(await fact.isChecked())
  await fact.uncheck()
  assert.ok(await checkbox('本轮带入' + keep).isChecked())
  await visible(q('.overlap-alert'))
  await visible(btn('排除相关问答'))
}
async function preview(turns, facts) {
  const section = (text) =>
    q('.send-content details').filter({ has: page.getByText(text, { exact: true }) })
  const history = section('历史消息 · ' + turns.length + ' 轮')
  const profile = section('人格与长期记忆 · ' + facts.length + ' 条')
  await visible(history.locator('summary'))
  await visible(profile.locator('summary'))
  assert.deepEqual(
    await history.locator('p.raw').allTextContents(),
    turns.flatMap((n) => ['我　' + pairs[n][0], '角色　' + pairs[n][1]]),
  )
  const system = await profile.locator('p.raw').textContent()
  for (const text of [omit, keep, extra]) assert.equal(system.includes(text), facts.includes(text))
  assert.equal(system.includes('详细分步'), facts.length > 0)
  return system
}
function checkRequest(n, system, turns, question) {
  assert.equal(requests.length, n)
  const messages = [
    { role: 'system', content: system },
    ...turns.flatMap((i) => [
      { role: 'user', content: pairs[i][0] },
      { role: 'assistant', content: pairs[i][1] },
    ]),
    { role: 'user', content: pairs[question][0] },
  ]
  assert.deepEqual(requests[n - 1], { target: true, data: { model: 'target', stream: true, messages } })
  assert.doesNotMatch(JSON.stringify(requests[n - 1]), /蓝砚|书架最上层/)
}
async function checkEmpty() {
  await visible(btn('调整本轮范围'))
  assert.ok(await checkbox('本次不带记忆和相处偏好').isChecked())
  return preview([], [])
}

try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  origin = 'http://127.0.0.1:' + server.address().port
  await launch()
  const { room, person } = await read()
  await command({ op: 'limit', limit: 3 })
  await connect('source')
  for (let i = 0; i < 4; i++) {
    await draft().fill(pairs[i][0])
    await send()
    if (i === 0) await btn('带入上下文发送').click()
    await done(i + 1)
  }
  assert.equal(requests.length, 4)
  assert.ok(requests.every(({ target }) => !target))
  const add = (text) => command({ op: 'memory', person, enabled: true, text })
  await add(omit)
  await add(keep)
  await command({ op: 'bond', person, action: 'settings', patch: { detail: 5 } })
  await connect('target')
  await draft().fill(pairs[4][0])
  await send()
  await exclude()
  await preview([1, 2, 3], [keep])
  await size(1180, 800)
  await btn('排除相关问答').scrollIntoViewIfNeeded()
  await shot('omit')
  // Temporarily pausing all facts must not restore an individually excluded one.
  const skip = checkbox('本次不带记忆和相处偏好')
  await skip.check()
  await preview([1, 2, 3], [])
  await skip.uncheck()
  assert.equal(await checkbox('本轮带入' + omit).isChecked(), false)
  await preview([1, 2, 3], [keep])
  await btn('挑选历史和记忆').click()
  await preview([], [])
  await btn('返回常规发送').click()
  await preview([1, 2, 3], [keep])
  await btn('历史 3/3').click()
  const query = page.getByLabel('搜索本轮问答')
  await query.fill('蓝砚')
  assert.deepEqual(await q('.scope-hit').allTextContents(), ['提问可能相关', '回答可能相关'])
  assert.equal(await q('.choices .pick-entry').count(), 2)
  await q('.choices .pick-entry')
    .last()
    .evaluate((row) => row.scrollIntoView({ block: 'end' }))
  await shot('omit-history')
  await btn('清空匹配项').click()
  await preview([3], [keep])
  assert.equal(await q('.overlap-alert').count(), 0)
  await btn('全选匹配项').click()
  await preview([1, 2, 3], [keep])
  await query.fill('')
  assert.equal(await q('.choices .pick-entry').count(), 3)
  await btn('排除相关问答').click()
  await preview([3], [keep])
  const noHistory = checkbox('本次不带历史')
  await noHistory.check()
  await preview([], [keep])
  await noHistory.uncheck()
  await preview([3], [keep])
  // Simulate a range change while the old confirmation dialog is still open.
  await command({ op: 'limit', limit: 4 })
  await stay()
  await visible(q('dialog').getByText(/内容已经变化/))
  await checkEmpty()
  await btn('取消').click()
  assert.equal(await draft().inputValue(), pairs[4][0])
  assert.equal(requests.length, 4)
  assert.equal((await read()).lines.length, 8)
  console.log(
    '通过 · 跨服务时暂停再恢复仍保留排除，提问和回答可按匹配项切换，拦截过期确认，取消保留草稿且未发请求',
  )

  await command({ op: 'limit', limit: 3 })
  await draft().fill('帮我写一份蓝砚的介绍。')
  await btn('核对后发送').click()
  await exclude()
  await btn('排除相关问答').click()
  await visible(q('.overlap-alert').filter({ hasText: '本次消息' }))
  assert.equal(await btn('排除相关问答').count(), 0)
  await btn('取消').click()
  assert.equal(requests.length, 4)
  await draft().fill(pairs[4][0])
  await btn('核对后发送').click()
  await exclude()
  await size(720, 550)
  await q('.choices .pick-entry')
    .last()
    .evaluate((row) => row.scrollIntoView({ block: 'end' }))
  await shot('omit-small')
  await btn('排除相关问答').click()
  await btn('收起本轮范围').click()
  const first = await preview([3], [keep])
  await stay()
  await done(5)
  checkRequest(5, first, [3], 4)
  const state = await read()
  assert.equal(state.room, room)
  assert.equal(state.rooms.length, 1)
  assert.deepEqual(
    state.lines.map((l) => l.content),
    pairs.slice(0, 5).flat(),
  )
  assert.ok(state.memories.length === 2 && state.memories.every((m) => m.enabled))
  assert.equal(state.needsConsent, true)
  await q('article.theirs').last().getByText('本轮带入', { exact: true }).click()
  assert.match(await q('.use-summary').innerText(), /1 轮历史 · 1 条记忆 · 包含相处偏好/)
  assert.deepEqual(await q('.used-row p').allTextContents(), [keep])
  await btn('关闭记录').click()
  console.log(
    '通过 · 提醒本次消息含相同内容，小窗排除单条记忆与两轮相关问答，预览、请求与回执一致，保留原会话',
  )

  await size(1180, 800)
  await draft().fill(pairs[5][0])
  await send()
  await preview([2, 3, 4], [omit, keep])
  await exclude()
  await btn('排除相关问答').click()
  const failed = await preview([3, 4], [keep])
  limited = true
  await stay()
  await visible(q('article.theirs[data-status=error]'))
  checkRequest(6, failed, [3, 4], 5)
  await add(extra)
  await close()
  await launch()
  await btn('重试').click()
  const retry = await checkEmpty()
  assert.ok(await checkbox('本次不带历史').isChecked())
  assert.equal(requests.length, 6)
  await stay()
  await done(6)
  checkRequest(7, retry, [], 5)
  assert.equal((await read()).lines.length, 12)
  console.log('通过 · 下轮恢复常规范围且保留首次授权检查，限流后新增记忆、重启重试默认不带历史、记忆和偏好')

  await command({ op: 'reviewAll', value: true })
  await q('article.mine').nth(4).getByText('编辑', { exact: true }).click()
  await page.getByLabel('修改后的消息').fill(pairs[6][0])
  await btn('创建分支并发送').click()
  await exclude()
  await btn('排除相关问答').click()
  const branch = await preview([3], [keep, extra])
  await btn('在新分支发送').click()
  await visible(btn('回到原问题'))
  await visible(q('article.theirs').last().filter({ hasText: pairs[6][1] }))
  checkRequest(8, branch, [3], 6)
  assert.notEqual((await read()).room, room)
  await btn('回到原问题').click()
  await visible(q('article.found'))
  assert.deepEqual(
    (await read()).lines.map((l) => l.content),
    pairs.slice(0, 6).flat(),
  )
  console.log('通过 · 编辑旧提问时只核对原问题前的问答，排除项不进入分支请求，返回原问题后历史完整')
  await draft().fill(pairs[6][0])
  await btn('核对后发送').click()
  await checkbox('本次不带历史').check()
  const cleanHistory = await preview([], [omit, keep, extra])
  await stay()
  await done(7)
  assert.equal(requests.length, 9)
  assert.deepEqual(requests.at(-1).data.messages, [
    { role: 'system', content: cleanHistory },
    { role: 'user', content: pairs[6][0] },
  ])
  assert.equal((await read()).room, room)
  assert.deepEqual(errors, [])
  await close()
  console.log('通过 · 一键排除全部历史可独立使用，保留本轮确认的记忆与偏好，原会话不变')
} catch (e) {
  if (page && !page.isClosed()) await shot('omit-failure')
  throw e
} finally {
  await app?.close().catch(() => {})
  server.close()
  server.closeAllConnections()
  rmSync(dir, { recursive: true, force: true })
}

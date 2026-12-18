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
const dir = mkdtempSync(join(root, '.tmp', 'pick-'))
const requests = [],
  errors = []
const server = createServer(async (req, res) => {
  let body = ''
  for await (const chunk of req) body += chunk
  if (req.url !== '/v1/chat/completions' || req.headers.authorization) errors.push('非预期请求')
  requests.push(JSON.parse(body))
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  res.end(
    'data: ' +
      JSON.stringify({ choices: [{ delta: { content: '可以先确认行程，再安排住宿。' } }] }) +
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
    [...document.querySelectorAll('dialog,main,.composer,.tools,.send-content,.choice,.share-actions')]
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
    const person = db.profile.person
    const put = (question, answer) => {
      const id = db.begin(question)
      db.run("UPDATE lines SET content=?,status='done' WHERE id=?", answer, id)
    }
    put('一起安排下周的假期吧。', '打算去哪儿？')
    put('周六要参加家庭聚会。', '那我们把周六留出来。')
    put('周日去西湖看日落，想找一条步行路线。', '可以从北山街出发，沿着白堤走。')
    db.run("UPDATE rooms SET title='杭州周末计划' WHERE id=?", db.profile.room)
    saveMemory(db, { op: 'memory', text: '叫我小林', enabled: true })
    saveMemory(db, { op: 'memory', text: '喜欢在湖边散步', enabled: true })
    modifyBond(db, { op: 'bond', person, action: 'settings', patch: { detail: 2 } })
    db.run("INSERT INTO services VALUES('preview','本机测试',?,'mock-chat','local-v1')", baseUrl)
    db.profile.service = 'preview'
  })
  db.db.close()
  await launch()
  await title('会话选项').click()
  await btn('置顶会话').click()
  await visible(q('.room [aria-label=已置顶]'))
  const draft = '帮我把步行路线拆成三段吧。'
  await q('.composer textarea').fill(draft)
  await title('发送').click()
  await btn('挑选历史和记忆').click()
  await page.getByLabel('选择第 3 轮').click()
  await shot('share')
  await size(720, 550)
  await q('.pick-tabs button').filter({ hasText: '记忆' }).click()
  await page.getByLabel('选择第 2 条记忆').click()
  await shot('share-narrow')
  await btn('取消').click()
  assert.equal(requests.length, 0)
  assert.equal(await q('.composer textarea').inputValue(), draft)
  await size(1180, 800)
  await title('核对后发送').click()
  await btn('挑选历史和记忆').click()
  await page.getByLabel('选择第 3 轮').click()
  await q('.pick-tabs button').filter({ hasText: '记忆' }).click()
  await page.getByLabel('选择第 2 条记忆').click()
  await q('dialog summary').filter({ hasText: '人格与长期记忆' }).click()
  const sys = await q('dialog details').last().locator('.raw').innerText()
  assert.match(sys, /喜欢在湖边散步/)
  assert.doesNotMatch(sys, /叫我小林|相处偏好/)
  await btn('仅带所选，新会话发送').click()
  await visible(btn('回到原会话'))
  await visible(q('article:last-child[data-status=done]'))
  assert.equal(requests.length, 1)
  assert.equal(requests[0].messages[0].content, sys)
  assert.deepEqual(
    requests[0].messages.slice(1).map((m) => m.content),
    ['周日去西湖看日落，想找一条步行路线。', '可以从北山街出发，沿着白堤走。', draft],
  )
  assert.equal(await q('article').count(), 4)
  assert.equal(await q('.room').count(), 2)
  await shot('picked')
  console.log('通过 · 完整问答摘选、预览与实际请求一致、取消不发送、窄窗可操作、新会话只含所选')
  await title('长期记忆').click()
  await btn('下次请求').click()
  await page.getByLabel('每次发给模型前都确认').click()
  await visible(page.getByRole('checkbox', { name: '每次发给模型前都确认', checked: true }))
  await title('关闭面板').click()
  await app.close()
  app = undefined
  await launch()
  assert.equal(await q('.room').first().locator('.clip').innerText(), '杭州周末计划')
  await btn('继续').click()
  await visible(btn('带入上下文发送'))
  assert.equal(requests.length, 1)
  await btn('带入上下文发送').click()
  await visible(q('.mine').nth(2))
  await visible(q('article:last-child[data-status=done]'))
  assert.equal(requests.length, 2)
  assert.doesNotMatch(JSON.stringify(requests[1]), /家庭聚会|叫我小林|喜欢在湖边散步|相处偏好/)
  await btn('回到原会话').click()
  await visible(title('杭州周末计划'))
  await visible(q('.mine').getByText('周六要参加家庭聚会。'))
  await btn('编程').click()
  await visible(q('.welcome'))
  await btn('陪伴').click()
  await visible(q('.mine').getByText('周六要参加家庭聚会。'))
  await title('搜索会话').click()
  const query = page.getByLabel('关键词')
  await query.fill('西湖')
  await page.getByLabel('筛选模式').selectOption('编程')
  await visible(page.getByText('没有匹配项', { exact: true }))
  await page.getByLabel('筛选模式').selectOption('陪伴')
  await page.getByLabel('搜索范围').selectOption('user')
  await visible(q('.excerpt mark'))
  assert.equal(await q('.search-results button').count(), 1)
  await query.press('Enter')
  await visible(q('article.found'))
  await q('article.found').getByText('编辑').click()
  await page.getByLabel('修改后的消息').fill('把周日的路线改成骑行吧')
  await btn('创建分支并发送').click()
  await btn('带入上下文发送').click()
  await visible(btn('回到原问题'))
  await btn('回到原问题').click()
  await visible(q('article.found'))
  assert.match(await q('article.found .body').innerText(), /西湖/)
  assert.deepEqual(errors, [])
  console.log('通过 · 重启后逐次确认、后续请求排除未选项、置顶和上次访问、筛选去重与分支返回定位')
} catch (e) {
  if (page && !page.isClosed()) {
    console.error((await q('body').innerText()).slice(-550))
    if (process.env.SU7_SHOTS) await page.screenshot({ path: '.tmp/share-error.png', scale: 'css' })
  }
  throw e
} finally {
  if (app) await app.close().catch(() => {})
  server.close()
  server.closeAllConnections()
  rmSync(dir, { recursive: true, force: true })
}

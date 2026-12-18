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
const dir = mkdtempSync(join(root, '.tmp', 'journey-'))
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
      JSON.stringify({ choices: [{ delta: { content: '一起看看这一版的进展。' } }] }) +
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
    const person = db.profile.person
    const current = db.profile.room
    for (let i = 1; i <= 96; i++) {
      const text =
        i === 4
          ? '我想学陶艺。'
          : i === 9
            ? '我们一起做了第一只茶杯。'
            : i === 92
              ? '以后叫我小林吧。'
              : '第 ' + i + ' 轮，记录今天的练习。'
      const answer = db.begin(text)
      db.run(
        "UPDATE lines SET status='done',content=? WHERE id=?",
        i === 4 ? '从一块陶泥开始吧。' : '练习记录 ' + i,
        answer,
      )
      db.run(
        'UPDATE lines SET time=? WHERE rowid IN (SELECT rowid FROM lines ORDER BY rowid DESC LIMIT 2)',
        new Date(2026, 9, 1 + Math.floor((i - 1) / 10), 9, i % 10).getTime(),
      )
    }
    db.run("UPDATE rooms SET title='陶艺练习日记' WHERE id=?", current)
    saveMemory(db, { op: 'memory', text: '叫我 小舟', enabled: true, pinned: true })
    saveMemory(db, { op: 'memory', text: '我喜欢乌龙茶', enabled: true })
    modifyBond(db, { op: 'bond', person, action: 'settings', patch: { selective: true } })
    db.run("INSERT INTO services VALUES('preview','本机测试',?,'mock-chat','local-v1')", baseUrl)
    db.profile.service = 'preview'
  })
  db.db.close()
  await launch()
  const mem = (text) => q('.bond .memory').filter({ hasText: text })
  const pending = (text) => q('.bond-candidate').filter({ hasText: text })
  const open = async (tab) => {
    await title('长期记忆').click()
    if (tab) await btn(tab).click()
  }
  const close = async () => {
    await title('关闭面板').click()
    await q('.bond').waitFor({ state: 'hidden' })
  }
  const snapshot = () => page.evaluate(async () => (await window.companion.run({ op: 'read' })).state)
  const input = () => q('.composer textarea')
  const seek = () => title('按日期或轮次定位').click()
  await input().fill('草稿保留')
  await size(720, 550)
  await seek()
  await page.getByLabel('提问日期').fill('2026-10-30')
  await btn('定位当天').click()
  await visible(q('dialog [role=alert]'))
  await page.getByLabel('提问日期').fill('2026-10-05')
  await btn('定位当天').click()
  await visible(q('.found .body').filter({ hasText: '第 41 轮' }))
  await seek()
  await page.getByLabel('对话轮次').fill('4')
  await page.getByLabel('对话轮次').press('Enter')
  await visible(q('.found .body').filter({ hasText: '陶艺' }))
  await q('.theirs').filter({ hasText: '陶泥' }).getByText('记住', { exact: true }).click()
  await q('.bond-editor textarea').fill('陶艺练习从认识陶泥开始')
  await btn('保存记忆').click()
  await visible(mem('陶泥'))
  await mem('陶泥').getByText('查看原文').click()
  await visible(q('.found .body').filter({ hasText: '陶泥' }))
  assert.equal(await input().inputValue(), '草稿保留')
  assert.equal(requests.length, 0)
  console.log('通过 · 日期无命中与跨页定位、按轮次跳转、从回复保存并返回原文、草稿保留')

  await open('待确认')
  await pending('小林').getByText('确认保存').click()
  await visible(btn('保存并停用旧项'))
  await size(720, 550)
  await btn('取消').click()
  assert.ok((await snapshot()).memories.find((m) => m.text.includes('小舟')).enabled)
  await pending('小林').getByText('确认保存').click()
  await size(1200, 800)
  await shot('compare')
  await btn('保存并停用旧项').click()
  await visible(mem('小舟').getByText('已停用', { exact: true }))
  await mem('小舟').getByRole('checkbox').click()
  await visible(btn('同时保留'))
  await btn('取消').click()
  await btn('待确认').click()
  await pending('我想学陶艺').getByText('确认保存').click()
  await visible(mem('我想学陶艺'))
  await btn('待确认').click()
  await pending('茶杯').getByText('确认保存').click()
  await visible(mem('第一只茶杯'))
  await btn('足迹').click()
  await visible(q('.trail-entry').filter({ hasText: '我想学陶艺' }))
  await shot('journey')
  await size(720, 550)
  await btn('记为完成').click()
  await q('.bond-editor textarea').fill('我们一起完成了陶艺入门课程。')
  await btn('保存完成记录').click()
  await visible(q('.trail-entry').filter({ hasText: '入门课程' }))
  await page.getByLabel('显示已停用').check()
  await visible(q('.trail-entry.inactive').filter({ hasText: '我想学陶艺' }))
  await q('.trail-entry').filter({ hasText: '第一只茶杯' }).getByText('接着聊').click()
  assert.match(await input().inputValue(), /草稿保留[\s\S]+第一只茶杯/)
  assert.equal(requests.length, 0)
  console.log('通过 · 称呼冲突核对与撤销、保留停用记录、目标转为共同经历、接着聊只追加草稿')

  await app.close()
  app = undefined
  await launch()
  await btn('编程').click()
  await visible(q('.welcome'))
  await input().fill('想聊聊乌龙茶。')
  await open('下次请求')
  await visible(q('.why-recall').getByText('我喜欢乌龙茶', { exact: true }))
  assert.match(await q('.bond-options').innerText(), /匹配「乌龙茶」/)
  assert.doesNotMatch(await q('.bond-options').innerText(), /小舟|陶艺|茶杯/)
  await btn('记忆').click()
  await size(1260, 890)
  await shot('reasons')
  await close()
  await title('发送').click()
  await btn('带入上下文发送').click()
  await visible(q('.theirs[data-status=done]'))
  assert.equal(requests.length, 1)
  const wire = JSON.stringify(requests[0])
  assert.match(wire, /小林/)
  assert.match(wire, /我喜欢乌龙茶/)
  assert.doesNotMatch(wire, /小舟|陶艺|茶杯|练习日记|匹配「/)
  await open('足迹')
  await q('.trail-entry').filter({ hasText: '第一只茶杯' }).getByText('查看原文').click()
  await visible(q('.found .body').filter({ hasText: '第一只茶杯' }))
  assert.equal((await snapshot()).mode, '陪伴')
  await q('.person').nth(1).click()
  await visible(q('.who').getByText('澄海'))
  await open('足迹')
  assert.equal(await q('.trail-entry').count(), 0)
  assert.doesNotMatch(await q('.bond').innerText(), /第一只茶杯|小林|陶艺/)
  assert.deepEqual(errors, [])
  console.log('通过 · 重启保留、召回理由与 HTTP 正文核对、跨模式回到原文、角色隔离')
} catch (e) {
  if (page && !page.isClosed()) {
    console.error((await q('body').innerText()).slice(-420))
    if (process.env.SU7_SHOTS) await page.screenshot({ path: '.tmp/journey-error.png', scale: 'css' })
  }
  throw e
} finally {
  await app?.close().catch(() => {})
  server.close()
  server.closeAllConnections()
  rmSync(dir, { recursive: true, force: true })
}

// Exercise the application's HTTP stack with a held-open event stream on
// 127.0.0.1. Only the two explicit composer submissions may reach this port.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { launchProfile } from './test-profile.mjs'
import { controls, database, words } from './mix-fixture.mjs'
import { practiceControls } from './practice-fixture.mjs'
import { boardFixture, inputFixture } from './input-fixture.mjs'
import { mailFixture } from './mail-fixture.mjs'

const root = resolve(import.meta.dirname, '..')
const question = '请把本机测试序号甲写在开头。'
const follow = '现在写本机测试序号乙。'
const prefix = '首段已收到，'
const suffix = '同一条回复继续完成。'
const final = '第二条正常回复。'
const requests = []
const failures = []
const packet = (content) =>
  'data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content } }] }) + '\n\n'
const end = (res, text) => res.end(packet(text) + 'data: [DONE]\n\n')
let stream, app
const server = createServer(async (req, res) => {
  try {
    assert.equal(req.method, 'POST')
    assert.equal(req.url, '/v1/chat/completions')
    assert.equal(req.headers.authorization, undefined)
    let raw = ''
    for await (const chunk of req.setEncoding('utf8')) raw += chunk
    const body = JSON.parse(raw)
    assert.doesNotMatch(raw, /旋钮选回复|谢谢提醒，我记下了|稍后回复|回复专用词/u)
    assert.equal(body.stream, true)
    assert.equal(body.model, 'mock-chat')
    const chat = body.messages.filter((m) => m.role !== 'system')
    requests.push(chat)
    assert.equal(chat.at(-1).content, [question, follow][requests.length - 1])
    assert.doesNotMatch(
      raw,
      /试按专用标记|拆成三个步骤|再举一个例子|等会儿继续聊，这一行先留着|输入检查|G-ER\.1|K0[1-9]|按住重报|顺时针|逐项核对|旋钮选信|选信隔离|加班到十点|我想学日语|选信时的私密草稿|小禾|周末学习小组/u,
    )
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store' })
    if (requests.length === 1) {
      stream = res
      res.write(packet(prefix))
    } else end(res, final)
  } catch (error) {
    failures.push(error.message)
    if (!res.headersSent) res.writeHead(400)
    res.end()
  }
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const url = 'http://127.0.0.1:' + server.address().port + '/v1'
mkdirSync(join(root, '.tmp'), { recursive: true })
const dir = mkdtempSync(join(root, '.tmp', 'mix-loopback-'))
try {
  app = await launchProfile(dir)
  await app.evaluate((_, target) => {
    const realFetch = globalThis.fetch
    globalThis.totals = { allowed: 0, blocked: 0 }
    globalThis.fetch = async (input, init) => {
      if (input !== target || init?.method !== 'POST' || init.redirect !== 'manual') {
        globalThis.totals.blocked++
        throw new Error('仅允许本次回环模型')
      }
      globalThis.totals.allowed++
      return realFetch(input, init)
    }
    globalThis.WebSocket = class {
      constructor() {
        globalThis.totals.blocked++
        throw new Error('禁用外部连接')
      }
    }
  }, url + '/chat/completions')
  const page = await app.firstWindow({ timeout: 10000 })
  page.setDefaultTimeout(9000)
  page.on('pageerror', (err) => failures.push(err.message))
  page.on('request', (request) => {
    if (!request.url().startsWith('file:')) failures.push('页面请求外部资源')
  })
  const q = (s) => page.locator(s)
  const visible = (target) => target.waitFor({ state: 'visible' })
  const click = (name) => page.getByRole('button', { name, exact: true }).click()
  const ctx = { app, page, q, visible, click }
  const c = controls(ctx)
  const t = practiceControls(ctx)
  const b = await boardFixture(ctx)
  const input = inputFixture(ctx)
  const check = async (count) => {
    assert.deepEqual(failures, [])
    assert.equal(requests.length, count)
    assert.deepEqual(await app.evaluate(() => globalThis.totals), { allowed: count, blocked: 0 })
  }
  await q('.model').click()
  await click('添加模型服务')
  await click('填入本机模拟配置')
  await page.getByLabel('Base URL').fill(url)
  await click('保存并使用')
  await visible(q('.model').getByText('mock-chat', { exact: true }))
  const service = (await c.state()).service
  assert.notEqual(service, 'demo')
  const ipc = async (cmd) => {
    const r = await page.evaluate((c) => window.companion.social(c), cmd)
    assert.equal(r.error, undefined)
    return r
  }
  const mail = mailFixture({ ...ctx, ipc })
  await c.panel()
  await mail.bind()
  await page.getByTitle('关闭面板', { exact: true }).click()
  await q('aside').waitFor({ state: 'hidden' })
  for (const platform of ['qq', 'weixin']) await ipc({ op: 'demo', platform })
  const letter = await mail.add('选信隔离，周五交接笔记。', 'qq', '小唐', true)
  const before = await c.book()
  let connected = false
  const enter = async () => {
    await c.panel()
    if (!connected) {
      await b.connect()
      await b.enable.check()
      connected = true
    }
    await input.enter()
    await click('逐项核对')
    await b.emit(b.down(1), b.down(1), b.up(1), b.down(2), b.up(2), b.turn(1))
    await input.progress(2)
    await visible(input.root.getByText('提示「K03」，收到「顺时针」。请重试。'))
    await click('信号详情')
    assert.deepEqual(await input.details(), ['0', '1', '0', '0', '0', '0'])
    await input.exit()
    assert.equal(await b.enable.isChecked(), true)
    await b.writes(1)
    await c.list()
    await c.press('从编程新建')
    await c.input().fill('试按专用标记')
    await c.bind(7, '聊天常用语')
    await t.enter()
    await t.key('8')
    await t.key('ArrowDown')
    await t.key('0')
    assert.equal(await t.card(), '拆成三个步骤')
    await t.key('1')
    await t.key('1')
    assert.equal(await t.busy(), '模拟回复中')
    await t.key('2')
    assert.equal(await t.busy(), '已停止')
    await t.key('Control+Enter')
    await t.key('Meta+Enter')
    await t.inside()
  }
  const leave = async () => {
    await t.leave()
    assert.equal(await c.input().inputValue(), '试按专用标记')
    await c.press('取消')
    await c.press('放弃新方案')
    await c.esc()
    await c.closed()
    await page.getByTitle('关闭面板', { exact: true }).click()
    await q('aside').waitFor({ state: 'hidden' })
    assert.equal(await c.draft().inputValue(), words)
    assert.deepEqual(await c.book(), before)
  }
  const selectMail = async (count) => {
    await b.press(8)
    await mail.choice(letter.text)
    await b.press(1)
    await b.press(2)
    await b.press(3)
    await b.emit(b.turn(1), b.turn(-1))
    await mail.choice(letter.text)
    await mail.field.fill('选信隔离')
    await mail.count(1)
    await b.press(0)
    await mail.opened(letter.text)
    await mail.replyFocus()
    const reply = page.getByLabel('回复内容', { exact: true })
    if (count === 0) await reply.fill('选信时的私密草稿')
    assert.equal(await reply.inputValue(), '选信时的私密草稿')
    await click('旋钮选回复')
    const dialog = q('dialog[aria-label="旋钮选回复"]')
    const field = dialog.getByRole('combobox')
    await visible(dialog.locator('mark'))
    assert.equal(await dialog.getByRole('button', { name: '停止生成' }).count(), 0)
    await field.fill('回复专用词')
    await visible(dialog.getByText(/没有匹配项/))
    await field.fill('')
    await visible(dialog.locator('mark'))
    await b.emit(b.turn(-1))
    await b.press(2)
    await b.press(1)
    await b.press(8)
    await visible(dialog.locator('mark').filter({ hasText: '谢谢提醒，我记下了！' }))
    await b.press(0)
    await mail.replyFocus()
    assert.equal(await reply.inputValue(), '选信时的私密草稿谢谢提醒，我记下了！')
    await reply.press('ControlOrMeta+z')
    assert.equal(await reply.inputValue(), '选信时的私密草稿')
    await b.press(5)
    await b.press(1)
    await b.press(2)
    await mail.reader.getByTitle('关闭', { exact: true }).click()
    await mail.reader.waitFor({ state: 'hidden' })
    assert.equal(await c.draft().inputValue(), words)
    assert.ok((await ipc({ op: 'read' })).inbox.letters.every((m) => m.state === 'pending' && !m.working))
    await check(count)
  }
  const silent = async (count) => {
    await c.draft().fill(words)
    const start = await c.state()
    assert.equal(start.service, service)
    await database(ctx, async (_, version) => {
      const v = version()
      await enter()
      await leave()
      await selectMail(count)
      assert.equal(version(), v)
    })
    assert.deepEqual(await c.state(), start)
    await check(count)
  }
  await silent(0)
  await c.draft().fill(question)
  await c.draft().press('Enter')
  await visible(page.getByRole('button', { name: '带入上下文发送', exact: true }))
  await b.press(8)
  assert.equal(await mail.root.count(), 0)
  await check(0)
  await click('带入上下文发送')
  await visible(q('.theirs[data-status=stream]').filter({ hasText: prefix }))
  await check(1)
  assert.deepEqual(requests[0], [{ role: 'user', content: question }])
  await c.draft().fill(words)
  await selectMail(1)
  await enter()
  assert.equal(stream.destroyed, false)
  assert.equal((await c.state()).lines.at(-1).status, 'stream')
  await check(1)
  end(stream, suffix)
  await visible(q('.theirs[data-status=done]').filter({ hasText: prefix + suffix }))
  assert.equal(await t.busy(), '已停止')
  await t.inside()
  await leave()
  await silent(1)
  await c.draft().fill(follow)
  await c.draft().press('Enter')
  await visible(q('.theirs[data-status=done]').filter({ hasText: final }))
  await check(2)
  assert.deepEqual(requests[1], [
    ...requests[0],
    { role: 'assistant', content: prefix + suffix },
    { role: 'user', content: follow },
  ])
  assert.equal((await c.state()).lines.length, 4)
  await b.writes(1)
  console.log(
    '通过 · 模型授权前、回复中与结束后各选信、选回复并撤销。新建、继续和停止未穿透，三条来信、搜索词和社交草稿未进模型，聊天草稿不变',
  )
  console.log(
    '通过 · 同一合成实体在模型授权前、流式回复中、授权后逐项核对。检查继续、停止、重复按住和方向错位，映射状态不变，未上传信号或增加请求',
  )
  console.log(
    '通过 · 连接本机 HTTP 模拟模型，授权前、流式回复中、授权后分别试按。仅两次明确发送产生请求，停止示例未断开原流，下一轮正文只含正常问答，未上传示例、方案名或草稿',
  )
} finally {
  stream?.destroy()
  server.close()
  server.closeAllConnections()
  await app?.close().catch(() => {})
  rmSync(dir, { recursive: true, force: true })
}

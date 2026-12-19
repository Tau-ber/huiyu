// Real model transport to an ephemeral loopback port, synthetic Telegram
// responses inside the hidden application. No platform traffic or real keys.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { launchProfile } from './test-profile.mjs'
import { suggestionFixture, telegramFixture } from './suggestion-fixture.mjs'

const rawLetter = '周日几点见面比较好？'
const answer = '想去公园走走吗？'
const original = '我在图书馆。'
const final = '周日十点可以吗？'
const desktop = '桌面问题，帮我整理今天的笔记。'
const first = '桌面回复的第一段，'
const last = '后半段也写完了。'
const large = '字'.repeat(1620) + '全文结尾'
const calls = [],
  failures = []
const packet = (content) =>
  'data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content } }] }) + '\n\n'
let app, held, desktopStream
const server = createServer(async (req, res) => {
  try {
    assert.equal(req.method, 'POST')
    assert.equal(req.url, '/v1/chat/completions')
    assert.equal(req.headers.authorization, undefined)
    let raw = ''
    for await (const chunk of req.setEncoding('utf8')) raw += chunk
    assert.doesNotMatch(raw, /图书馆|桌面留存|阿远|回环凭据|simulated|周日十点|12344321|668899/)
    const body = JSON.parse(raw)
    assert.equal(body.model, 'mock-chat')
    assert.equal(body.stream, true)
    assert.equal(body.messages.length, 2)
    const [system, question] = body.messages
    assert.equal(system.role, 'system')
    if (question.content === desktop) {
      assert.equal(desktopStream, undefined)
      assert.doesNotMatch(raw, /几点见面|先问一句|话题 9/)
      desktopStream = res
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' })
      res.write(packet(first))
      return
    }
    assert.doesNotMatch(raw, /桌面问题|桌面回复|今天的笔记/)
    assert.match(system.content, /先问一句/)
    assert.deepEqual(question, { role: 'user', content: rawLetter })
    calls.push(body.messages)
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store' })
    if (calls.length === 1) {
      held = res
      res.write(packet('这段不应写入。'))
    } else {
      const text = calls.length === 2 ? large : answer
      res.write(packet(text.slice(0, 3)))
      res.end(packet(text.slice(3)) + 'data: [DONE]\n\n')
    }
  } catch (error) {
    failures.push(error.message)
    if (!res.headersSent) res.writeHead(400)
    res.end()
  }
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const url = 'http://127.0.0.1:' + server.address().port + '/v1'
const root = resolve(import.meta.dirname, '..')
mkdirSync(join(root, '.tmp'), { recursive: true })
const dir = mkdtempSync(join(root, '.tmp', 'suggestion-local-'))
try {
  app = await launchProfile(dir)
  const { recorded, connect } = await telegramFixture(app, url, rawLetter)
  const page = await app.firstWindow()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => failures.push(e.message))
  page.on('request', (r) => {
    if (!r.url().startsWith('file:')) failures.push('页面外部请求')
  })
  const q = (s) => page.locator(s)
  const btn = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => btn(name).click()
  const visible = (el) => el.waitFor({ state: 'visible' })
  const draft = () => page.getByLabel('回复内容', { exact: true })
  const ctx = { app, page, q, click, visible, draft }
  const { m, dialog, review, send, suggestion, output, apply, tone, select, idle, caret } =
    suggestionFixture(ctx)
  const chat = q('.composer textarea')
  await q('.model').click()
  await click('添加模型服务')
  await click('填入本机模拟配置')
  await page.getByLabel('Base URL').fill(url)
  await click('保存并使用')
  await visible(q('.model').getByText('mock-chat', { exact: true }))
  await connect(page)
  await chat.fill(desktop)
  await chat.press('Enter')
  await click('带入上下文发送')
  await visible(q('.theirs[data-status=stream]').filter({ hasText: first }))
  await chat.fill('桌面留存')
  const state = await m.read()
  assert.equal(state.lines.at(-1).status, 'stream')
  await click('社交消息')
  await m.opened(rawLetter)
  await draft().fill(original)
  await select(0, original.length)
  const service = page.getByLabel('拟稿模型')
  assert.equal(await service.inputValue(), 'demo')
  await service.selectOption('service')
  await tone.selectOption('ask')
  const preview = async () => {
    await click('角色拟稿')
    await visible(review)
    assert.ok((await review.innerText()).includes(url))
    assert.match(await review.innerText(), /话题 9/)
    const body = await review.locator('.social-review').textContent()
    assert.doesNotMatch(body, /图书馆|桌面留存|阿远|simulated/)
    return body
  }
  const announced = await preview()
  await click('取消')
  await caret(0, original.length)
  assert.equal((await recorded()).models, 1)
  assert.equal(calls.length, 0)
  await preview()
  await click('确认发给模型')
  await visible(btn('停止拟稿'))
  for (let i = 0; i < 160 && !held; i++) await pause(10)
  assert.deepEqual(failures, [])
  assert.ok(held)
  assert.equal(await draft().inputValue(), original)
  await click('停止拟稿')
  await visible(q('.bot-reply textarea:enabled'))
  assert.equal(await draft().inputValue(), original)
  assert.equal(await dialog.count(), 0)
  assert.equal(desktopStream.destroyed, false)
  assert.equal((await m.read()).lines.at(-1).status, 'stream')
  assert.deepEqual((await recorded()).sent, [])
  console.log('通过 · 模拟 Telegram 私聊，核对取消没有模型请求，停止流式生成后手写原稿不变')

  await draft().fill('')
  await preview()
  await click('确认发给模型')
  await visible(dialog)
  assert.equal(await suggestion.inputValue(), large)
  assert.equal(await output.textContent(), large)
  assert.ok(await apply.isDisabled())
  assert.equal(await draft().inputValue(), '')
  await suggestion.fill('短句')
  await apply.click()
  await idle()
  await caret(2)
  await click('撤销采用')
  await caret(0)
  assert.equal(await draft().inputValue(), '')
  await draft().fill(original)
  await select(0, original.length)
  await preview()
  await click('确认发给模型')
  await visible(dialog)
  assert.equal(await suggestion.inputValue(), answer)
  assert.equal(await draft().inputValue(), original)
  await suggestion.fill(final)
  await apply.click()
  await idle()
  await caret(final.length)
  assert.equal(await draft().inputValue(), final)
  assert.equal(await send.count(), 0)
  assert.equal(calls.length, 3)
  for (const [system, question] of calls)
    assert.equal(announced, '角色与要求\n' + system.content + '\n\n对方\n' + question.content)
  await click('核对回复')
  await visible(send)
  assert.equal(await send.locator('.social-review').textContent(), final)
  await click('取消')
  assert.deepEqual((await recorded()).sent, [])
  await click('核对回复')
  await click('确认发给对方')
  await visible(q('.mine-bot'))
  const f = await recorded()
  assert.equal(f.outbound, 0)
  assert.equal(f.models, 4)
  assert.deepEqual(f.sent, [
    {
      chat_id: 668899,
      text: final,
      reply_parameters: { message_id: 42, allow_sending_without_reply: false },
      message_thread_id: 9,
      link_preview_options: { is_disabled: true },
    },
  ])
  assert.equal(await chat.inputValue(), '桌面留存')
  assert.deepEqual((await m.read()).lines, state.lines)
  assert.equal(desktopStream.destroyed, false)
  desktopStream.end(packet(last) + 'data: [DONE]\n\n')
  await visible(q('.theirs[data-status=done]').filter({ hasText: first + last }))
  const lines = (await m.read()).lines
  assert.deepEqual(
    lines.map((row) => row.content),
    [desktop, first + last],
  )
  assert.equal(await chat.inputValue(), '桌面留存')
  assert.deepEqual(failures, [])
  console.log(
    '通过 · 三次拟稿请求与核对正文逐字一致，超长不截断，修改与采用无额外请求。独立确认后模拟接口仅收到最终内容并引用原话题原消息',
  )
  console.log('通过 · 桌面回复与社交拟稿并发，分别核对，停止拟稿不打断桌面回复。两边原文、草稿和请求隔离')
} finally {
  held?.end()
  desktopStream?.end()
  await app?.close().catch(() => {})
  server.close()
  server.closeAllConnections()
  rmSync(dir, { recursive: true, force: true })
}

import assert from 'node:assert/strict'
import { mailFixture } from './mail-fixture.mjs'

export function suggestionFixture(ctx) {
  const m = mailFixture(ctx)
  const { page, q, click, draft, visible } = ctx
  const dialog = q('dialog[aria-label="对照拟稿"][open]')
  const suggestion = dialog.getByLabel('编辑拟稿')
  const output = dialog.getByLabel('采用后')
  const original = dialog.getByLabel('我的原稿')
  const tone = page.getByLabel('拟稿方式')
  const method = dialog.locator('.suggestion-modes [aria-pressed=true]')
  const status = dialog.getByRole('status')
  const send = q('dialog[aria-label="确认回复对象和内容"]')
  const review = q('dialog[aria-label="核对拟稿范围"]')
  const apply = dialog.getByRole('button', { name: '采用到草稿' })
  const idle = () => dialog.waitFor({ state: 'hidden' })
  const select = (a, z = a) =>
    draft().evaluate(
      (el, [start, end]) => {
        el.focus()
        el.setSelectionRange(start, end)
      },
      [a, z],
    )
  const caret = async (a, z = a) => {
    await m.replyFocus()
    assert.deepEqual(await draft().evaluate((el) => [el.selectionStart, el.selectionEnd]), [a, z])
  }
  const generate = async (style) => {
    if (style) await tone.selectOption(style)
    await click('角色拟稿')
    await visible(review)
    await click('生成本地草稿')
  }
  const compare = async (style) => {
    await generate(style)
    await visible(suggestion)
  }
  const undo = async (a, z = a) => {
    await draft().press('ControlOrMeta+z')
    await caret(a, z)
  }
  return {
    m,
    dialog,
    suggestion,
    output,
    original,
    tone,
    method,
    status,
    send,
    review,
    apply,
    idle,
    select,
    caret,
    generate,
    compare,
    undo,
  }
}

// Install in a disposable test process only. All platform responses are
// synthesized. The sole permitted transport is the test loopback model.
export async function telegramFixture(app, url, rawLetter) {
  assert.match(url, /^http:\/\/127\.0\.0\.1:[0-9]+\/v1$/)
  await app.evaluate(
    (_, [target, text]) => {
      const fetchLoopback = globalThis.fetch
      const f = (globalThis.suggestionHTTP = {
        sent: [],
        outbound: 0,
        models: 0,
        requests: [],
        delivered: false,
      })
      globalThis.WebSocket = class {
        constructor() {
          f.outbound++
          throw Error('禁用外部连接')
        }
      }
      globalThis.fetch = async (input, init) => {
        const u = new URL(input.toString())
        if (input === target && init.method === 'POST' && init.redirect === 'manual') {
          f.models++
          f.requests.push(JSON.parse(init.body).messages)
          return fetchLoopback(input, init)
        }
        if (u.origin === 'https://api.telegram.org' && init.method === 'POST') {
          const ok = (result) => Response.json({ ok: true, result })
          if (u.pathname.endsWith('/getMe')) return ok({ id: 12344321, is_bot: true })
          if (u.pathname.endsWith('/getUpdates')) {
            if (f.delivered)
              return new Promise((_, reject) =>
                init.signal.addEventListener('abort', () => reject(Error('测试结束')), { once: true }),
              )
            f.delivered = true
            return ok([
              {
                update_id: 41,
                message: {
                  message_id: 42,
                  message_thread_id: 9,
                  chat: { type: 'private', id: 668899 },
                  from: { id: 668899, is_bot: false, first_name: '阿远' },
                  text,
                },
              },
            ])
          }
          if (u.pathname.endsWith('/sendMessage')) {
            f.sent.push(JSON.parse(init.body))
            return ok({ message_id: 43, chat: { id: 668899 } })
          }
        }
        f.outbound++
        throw Error('仅允许指定回环端口')
      }
    },
    [url + '/chat/completions', rawLetter],
  )
  return {
    recorded: () => app.evaluate(() => globalThis.suggestionHTTP),
    async connect(page) {
      const result = await page.evaluate(() =>
        window.companion.social({
          op: 'connect',
          platform: 'telegram',
          secret: '12344321:' + 'simulated'.repeat(3),
          remember: false,
        }),
      )
      assert.equal(result.error, undefined)
      await page.waitForFunction(
        async () => (await window.companion.social({ op: 'read' })).inbox.letters.length === 1,
      )
    },
  }
}

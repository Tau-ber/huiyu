// Never contacts Telegram. Both fetch doubles and the HTTP server use made-up IDs and tokens.
import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { telegram } from '../src/main/social/telegram'
import type { BotHooks, Incoming, BotCredential } from '../src/main/social/types'

const secret = '13801428:only_a_dummy_bot_token-no_private_key'
const me = { id: 13801428, is_bot: true, first_name: '测试机器人', username: 'Sample_companion_bot' }
const saved = { secret, id: String(me.id) }
const peer = 880014228822
const chat = { id: peer, type: 'private', first_name: '小舟' }
const msg = {
  message_id: 77,
  from: { id: peer, is_bot: false, first_name: '小舟' },
  date: 1780000044,
  chat,
  text: '早上好！',
}
const update = (update_id: number, extra: object = {}) => ({ update_id, message: { ...msg, ...extra } })
const success = (result: unknown) => ({ ok: true, result })
const sent = { message_id: 79, chat, date: 1780000052, text: '你好，小舟。', from: me }
function client() {
  const stop = new AbortController()
  const ready: BotCredential[] = [],
    inbox: Incoming[] = []
  const hooks: BotHooks = {
    signal: stop.signal,
    ready: (v) => ready.push(v),
    incoming: (v) => inbox.push(v),
    status: () => {},
    qr: () => assert.fail(),
  }
  return { stop, ready, inbox, hooks }
}

test(
  'Telegram 本机 HTTP 核实身份、消费更新、过滤私聊及原话题回复，不发送到任意其他地址',
  { timeout: 6000 },
  async (t) => {
    const h = client()
    const calls: { path: string; method: string; data: unknown; contentType?: string }[] = []
    const updates = [
      update(221, { message_thread_id: 18 }),
      update(221, { message_id: 78, text: '重复更新' }),
      update(222, { chat: { ...chat, type: 'group' } }),
      update(223, { chat: { ...chat, type: 'channel' } }),
      update(224, { from: { ...msg.from, is_bot: true } }),
      update(225, { from: { ...msg.from, id: 1001 } }),
      update(226, { text: undefined, photo: [{}] }),
      update(227, { message_thread_id: '42' }),
      { update_id: 228, edited_message: msg },
      update(229, { text: ' ' }),
      update(230, { message_id: 80, from: { id: peer, is_bot: false }, text: '没有话题' }),
      { update_id: 231, callback_query: {} },
      update(232, { message_thread_id: 0 }),
    ]
    const server = createServer(async (req, res) => {
      let body = ''
      for await (const chunk of req) body += chunk
      calls.push({
        path: req.url!,
        method: req.method!,
        data: JSON.parse(body),
        contentType: req.headers['content-type'],
      })
      const result = req.url?.endsWith('/getMe') ? me : req.url?.endsWith('/getUpdates') ? updates : sent
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(success(result)))
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    assert.ok(address && typeof address === 'object')
    t.after(() => {
      h.stop.abort()
      server.close()
      server.closeAllConnections()
    })
    let release!: () => void
    const waiting = new Promise<void>((resolve) => {
      release = resolve
    })
    let polls = 0
    const api: typeof fetch = async (url, init) => {
      const target = new URL(String(url))
      assert.equal(target.origin, 'https://api.telegram.org')
      assert.equal(init?.redirect, 'error')
      assert.equal(target.search, '')
      if (target.pathname.endsWith('/getUpdates') && ++polls === 2) {
        assert.deepEqual(JSON.parse(String(init?.body)), {
          offset: 233,
          timeout: 25,
          limit: 30,
          allowed_updates: ['message'],
        })
        release()
        await once(init!.signal!, 'abort')
        throw new Error('mock cancelled')
      }
      return fetch('http://127.0.0.1:' + address.port + target.pathname, init)
    }
    const run = telegram({ id: '', secret }, h.hooks, api)
    await Promise.race([run, waiting])
    assert.deepEqual(h.ready, [saved])
    assert.equal(calls.length, 2)
    assert.deepEqual(calls[0].data, {})
    assert.deepEqual(calls[1].data, { offset: 0, timeout: 25, limit: 30, allowed_updates: ['message'] })
    assert.deepEqual(
      h.inbox.map(({ peer, author, text, key, group }) => ({ peer, author, text, key, group })),
      [
        { peer: String(peer), author: '小舟', text: '早上好！', key: '221', group: false },
        { peer: String(peer), author: String(peer), text: '没有话题', key: '230', group: false },
      ],
    )
    assert.deepEqual(
      h.inbox.map((m) => m.thread),
      ['18', undefined],
    )
    const signal = new AbortController().signal
    for (const row of h.inbox) await row.reply(sent.text, signal)
    assert.deepEqual(
      calls.map((c) => c.path),
      ['getMe', 'getUpdates', 'sendMessage', 'sendMessage'].map((method) => '/bot' + secret + '/' + method),
    )
    for (const c of calls) {
      assert.equal(c.method, 'POST')
      assert.equal(c.contentType, 'application/json')
      assert.ok(!JSON.stringify(c.data).includes(secret))
    }
    for (const i of [2, 3])
      assert.deepEqual(calls[i].data, {
        chat_id: peer,
        text: sent.text,
        reply_parameters: { message_id: i === 2 ? 77 : 80, allow_sending_without_reply: false },
        ...(i === 2 ? { message_thread_id: 18 } : {}),
        link_preview_options: { is_disabled: true },
      })
    h.stop.abort()
    await run.catch((e) => assert.ok(!String(e).includes(secret)))
    await assert.rejects(h.inbox[0].reply('连接已断开', signal))
    assert.equal(calls.length, 4)
  },
)

test('Telegram 密钥格式错误、身份不匹配或无效机器人均无法开始轮询', async () => {
  const h = client()
  let count = 0
  const ok = async () => {
    count++
    return Response.json(success(me))
  }
  for (const v of [
    undefined,
    { id: '', secret: '' },
    { id: '', secret: 'wrong' },
    { ...saved, secret: secret + '/getUpdates' },
    { ...saved, secret: secret + '?leak=x' },
  ])
    await assert.rejects(telegram(v, h.hooks, ok), /Token/)
  assert.equal(count, 0)
  for (const account of [{ ...me, is_bot: false }, { ...me, id: 9999 }, {}])
    await assert.rejects(telegram(saved, h.hooks, async () => Response.json(success(account))))
  await assert.rejects(telegram({ ...saved, id: '99999' }, h.hooks, ok))
  assert.equal(count, 1)
  assert.equal(h.ready.length, 0)
})

test('Telegram 拒绝 Webhook 冲突、限流、错误 HTTP 和异常响应，密钥不出现在报错里', async () => {
  for (const [response, reason] of [
    [new Response(secret, { status: 409 }), /Webhook/],
    [new Response(secret, { status: 401 }), /Token/],
    [new Response(secret, { status: 429 }), /频繁/],
    [new Response(secret, { status: 500 }), /Telegram/],
    [Response.json({ ok: false, error_code: 400, description: secret }), /Telegram/],
    [new Response(' '.repeat(2000001) + secret), /Telegram/],
    [new Response(secret), /Telegram/],
    [new Error('https://api.telegram.org/bot' + secret + '/getUpdates'), /Telegram/],
    [Response.json(success([{ update_id: 1.25 }])), /Telegram/],
    [Response.json(success({})), /Telegram/],
  ] as const) {
    const h = client()
    const calls: string[] = []
    await assert.rejects(
      telegram(saved, h.hooks, async (url) => {
        calls.push(new URL(String(url)).pathname.split('/').at(-1)!)
        if (calls.length === 1) return Response.json(success(me))
        if (response instanceof Error) throw response
        return response
      }),
      (e) => {
        assert.ok(e instanceof Error)
        assert.match(e.message, reason)
        assert.ok(!e.message.includes(secret))
        return true
      },
    )
    assert.deepEqual(calls, ['getMe', 'getUpdates'])
    assert.equal(h.inbox.length, 0)
  }
})

test('Telegram 忽略零消息 ID 与令牌回显，断开后不再请求', async () => {
  const h = client()
  let count = 0
  const api: typeof fetch = async () => {
    count++
    if (count === 1) return Response.json(success(me))
    if (count === 2)
      return Response.json(
        success([
          update(1, { message_id: 0 }),
          update(2, { message_id: -1 }),
          update(3, { text: secret }),
          update(4, { from: { ...msg.from, first_name: secret } }),
          update(5),
        ]),
      )
    h.stop.abort()
    return Response.json(success([update(6)]))
  }
  await telegram(saved, h.hooks, api).catch((e) => assert.ok(!String(e).includes(secret)))
  assert.ok(!JSON.stringify(h.inbox).includes(secret))
  assert.deepEqual(
    h.inbox.map((v) => v.key),
    ['5'],
  )
  await assert.rejects(h.inbox[0].reply('停止', new AbortController().signal))
  assert.equal(count, 3)
})

test('Telegram 回复只接受原会话有效消息回执，取消、错误或不明状态不会重发', async () => {
  for (const receipt of [
    success({}),
    success({ ...sent, message_id: 0 }),
    success({ ...sent, chat: { id: 9999 } }),
    { ok: false, description: secret },
    'cancel',
    'secret',
  ]) {
    const h = client()
    const actions: string[] = []
    let reply: Promise<void> | undefined
    h.hooks.incoming = (v) => {
      const cancel = new AbortController()
      if (receipt === 'cancel') cancel.abort()
      reply = v.reply(receipt === 'secret' ? secret : sent.text, cancel.signal)
      void reply.catch(() => {})
    }
    let n = 0
    await assert.rejects(
      telegram(saved, h.hooks, async (url) => {
        const method = new URL(String(url)).pathname.split('/').at(-1)!
        actions.push(method)
        if (method === 'getMe') return Response.json(success(me))
        if (method === 'sendMessage') return Response.json(receipt)
        if (++n === 1) return Response.json(success([update(20)]))
        return new Response(null, { status: 409 })
      }),
      /Webhook/,
    )
    assert.ok(reply)
    await assert.rejects(reply, (e) => !String(e).includes(secret))
    assert.equal(
      actions.filter((x) => x === 'sendMessage').length,
      receipt === 'cancel' || receipt === 'secret' ? 0 : 1,
    )
  }
})

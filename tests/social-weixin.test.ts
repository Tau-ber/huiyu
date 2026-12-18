// Only synthetic profiles and local HTTP. Every connector call injects a transport.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as pause } from 'node:timers/promises'
import { Store } from '../src/main/store'
import { Vault } from '../src/main/vault'
import { SocialHub } from '../src/main/social/hub'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { weixin } from '../src/main/social/weixin'
import type { BotCredential, BotHooks, Incoming } from '../src/main/social/types'

const base = 'https://ilinkai.weixin.qq.com'
const qr = { qrcode: 'mock-qr+/&=?', qrcode_img_content: 'https://liteapp.weixin.qq.com/q/only-an-example' }
const account = {
  ilink_bot_id: 'demo@im.bot',
  ilink_user_id: 'example@im.wechat',
  bot_token: 'fake-weixin-credential',
  baseurl: base,
}
const confirmed = { status: 'confirmed', ...account }
const saved = { id: account.ilink_bot_id, secret: JSON.stringify(account) }
const message = {
  message_id: '1234',
  from_user_id: account.ilink_user_id,
  to_user_id: account.ilink_bot_id,
  message_type: 1,
  message_state: 2,
  context_token: 'private-reply-context',
  item_list: [
    { type: 1, text_item: { text: '第一行' } },
    { type: 1, text_item: { text: '第二行' } },
  ],
}
type Step = object | ((init: RequestInit) => Promise<Response>)
function harness() {
  const channel = new AbortController()
  const ready: BotCredential[] = []
  const qrs: string[] = []
  const labels: string[] = []
  const inbox: Incoming[] = []
  const hook: BotHooks = {
    signal: channel.signal,
    ready: (c) => ready.push(c),
    qr: (content) => qrs.push(content),
    status: (text) => labels.push(text),
    incoming: (v) => inbox.push(v),
  }
  const calls: { url: URL; headers: Headers; body: unknown; init: RequestInit }[] = []
  const delays: number[] = []
  const script = (credential: BotCredential | undefined, ...steps: Step[]) =>
    weixin(credential, hook, {
      pause: async (ms) => {
        delays.push(ms)
      },
      fetch: async (url, init) => {
        calls.push({
          url: new URL(url),
          headers: new Headers(init.headers),
          body: init.body ? JSON.parse(String(init.body)) : undefined,
          init,
        })
        const step = steps.shift()
        if (step === undefined) {
          channel.abort()
          return Response.json({ ret: 0 })
        }
        if (step instanceof Error) throw step
        if (step instanceof Response) return step
        if (typeof step === 'function') return step(init)
        return Response.json(step)
      },
    })
  return { channel, ready, qrs, labels, inbox, hook, calls, delays, script }
}

test('微信本人扫码，刷新过期码、跨机房轮询、手机配对与授权恢复所需字段', async () => {
  const h = harness()
  const pinRetries: boolean[] = []
  h.hook.pin = async (retry) => {
    pinRetries.push(retry)
    return retry ? '091735' : '000412'
  }
  h.hook.ready = (c) => {
    h.ready.push(c)
    h.channel.abort()
  }
  const qr2 = { ...qr, qrcode: 'second', qrcode_img_content: qr.qrcode_img_content + '2' }
  await h.script(
    undefined,
    qr,
    { status: 'expired' },
    qr2,
    { status: 'wait' },
    { status: 'scaned_but_redirect', redirect_host: 'ilinkai2.weixin.qq.com' },
    { status: 'need_verifycode' },
    { status: 'confirmed_but_need_verifycode' },
    { status: 'scaned' },
    confirmed,
  )
  assert.deepEqual(h.qrs, [qr.qrcode_img_content, qr2.qrcode_img_content])
  assert.equal(h.calls.length, 9)
  for (const [i, { url, headers, init, body }] of h.calls.entries()) {
    assert.equal(init.redirect, 'manual')
    assert.equal(init.credentials, 'omit')
    assert.equal(init.cache, 'no-store')
    assert.equal(headers.get('authorization'), null)
    assert.equal(headers.get('ilink-app-id'), 'bot')
    assert.equal(headers.get('ilink-app-clientversion'), '196608')
    assert.equal(url.origin, i >= 5 ? 'https://ilinkai2.weixin.qq.com' : base)
    if (i === 0 || i === 2) {
      assert.equal(url.pathname + url.search, '/ilink/bot/get_bot_qrcode?bot_type=3')
      assert.equal(init.method, 'POST')
      assert.equal(headers.get('AuthorizationType'), 'ilink_bot_token')
      assert.match(Buffer.from(headers.get('X-WECHAT-UIN')!, 'base64').toString(), /^\d{1,10}$/)
      assert.deepEqual(body, { local_token_list: [] })
    } else {
      assert.equal(url.pathname, '/ilink/bot/get_qrcode_status')
      assert.equal(init.method, 'GET')
      assert.equal(headers.get('AuthorizationType'), null)
      assert.equal(headers.get('X-WECHAT-UIN'), null)
      assert.equal(url.searchParams.get('qrcode'), i === 1 ? qr.qrcode : qr2.qrcode)
      assert.equal(url.searchParams.get('verify_code'), i === 6 ? '000412' : i === 7 ? '091735' : null)
    }
  }
  assert.deepEqual(pinRetries, [false, true])
  assert.equal(h.ready.length, 1)
  assert.equal(h.ready[0].id, account.ilink_bot_id)
  assert.deepEqual(JSON.parse(h.ready[0].secret), account)
  assert.doesNotMatch(JSON.stringify(h.labels), /fake-weixin|mock-qr|000412|091735|@im|https:/)
})

test(
  '微信真实回环 HTTP 恢复验证、游标推进及原会话回复，两条 64 位消息独立路由',
  { timeout: 6000 },
  async (t) => {
    const h = harness()
    const same = () => ({ ...message, context_token: 'different-private-reply-context' })
    const calls: { path: string; body: Record<string, any>; auth?: string }[] = []
    const server = createServer(async (req, res) => {
      let body = ''
      for await (const part of req) body += part
      calls.push({ path: req.url!, body: JSON.parse(body), auth: req.headers.authorization })
      res.writeHead(200, { 'Content-Type': 'application/json' })
      if (calls.length === 1) {
        // Deliberately above Number.MAX_SAFE_INTEGER and only one apart.
        const raw = JSON.stringify({
          ret: 0,
          msgs: [message, { ...same(), message_id: '1235' }],
          get_updates_buf: 'cursor-1',
          longpolling_timeout_ms: 35000,
        })
        res.end(raw.replace('"1234"', '9223372036854775805').replace('"1235"', '9223372036854775806'))
      } else if (calls.length === 2)
        res.end(JSON.stringify({ ret: 0, msgs: [], get_updates_buf: 'cursor-2' }))
      else res.end('{"ret":0}')
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const host = server.address()
    assert.ok(host && typeof host === 'object')
    t.after(() => {
      h.channel.abort()
      server.close()
      server.closeAllConnections()
    })
    let count = 0
    let release!: () => void
    const paused = new Promise<void>((resolve) => {
      release = resolve
    })
    const running = weixin(saved, h.hook, {
      fetch: (url, init) => {
        const source = new URL(url)
        assert.equal(source.origin, base)
        return fetch('http://127.0.0.1:' + host.port + source.pathname, init)
      },
      pause: async (_ms, signal) => {
        if (++count === 2) {
          release()
          if (!signal.aborted) await once(signal, 'abort')
        }
      },
    })
    assert.equal(h.ready.length, 0)
    await Promise.race([paused, running])
    assert.equal(h.qrs.length, 0)
    assert.equal(h.ready.length, 1)
    assert.equal(h.inbox.length, 2)
    assert.equal(h.inbox[0].text, '第一行\n第二行')
    assert.equal(h.inbox[0].peer, account.ilink_user_id)
    assert.notEqual(h.inbox[0].key, h.inbox[1].key)
    assert.doesNotMatch(JSON.stringify(h.inbox), /private-reply|fake-weixin|cursor-/)
    assert.equal(calls.length, 2)
    assert.deepEqual(
      calls.map((v) => v.body.get_updates_buf),
      ['', 'cursor-1'],
    )
    const cancel = new AbortController()
    for (const [n, m] of h.inbox.entries()) await m.reply('你好 ' + n, cancel.signal)
    assert.equal(calls.length, 4)
    for (const [i, call] of calls.entries()) {
      assert.equal(call.path, '/ilink/bot/' + (i < 2 ? 'getupdates' : 'sendmessage'))
      assert.equal(call.auth, 'Bearer ' + account.bot_token)
      assert.equal(call.body.base_info.bot_agent, 'SU7-Companion/0.6.0')
      if (i >= 2) {
        const { client_id, ...fields } = call.body.msg
        assert.ok(client_id)
        assert.deepEqual(fields, {
          from_user_id: '',
          to_user_id: message.from_user_id,
          message_type: 2,
          message_state: 2,
          context_token: i === 2 ? message.context_token : same().context_token,
          item_list: [{ type: 1, text_item: { text: '你好 ' + (i - 2) } }],
        })
      }
    }
    assert.notEqual(calls[2].body.msg.client_id, calls[3].body.msg.client_id)
    h.channel.abort()
    await running
    await assert.rejects(h.inbox[0].reply('不能发送', cancel.signal), /取消/)
    assert.equal(calls.length, 4)
  },
)

test('微信不接收其他账号、群、自发、撤回、附件、缺少上下文和回显凭据的消息', async () => {
  const h = harness()
  const msgs = [
    { group_id: 'group' },
    { from_user_id: 'other@im.wechat' },
    { to_user_id: 'other@im.bot' },
    { message_type: 2 },
    { delete_time_ms: 100 },
    { message_state: 1 },
    { context_token: '' },
    { item_list: [{ type: 2, image_item: { url: 'https://example.invalid' } }] },
    { item_list: [{ type: 1, text_item: { text: account.bot_token } }] },
    { item_list: [{ type: 1, text_item: { text: message.context_token } }] },
  ].map((data) => ({ ...message, ...data }))
  await h.script(saved, { ret: 0, msgs: [null, ...msgs, message] }, { ret: 0, msgs: [message] })
  assert.equal(h.ready.length, 1)
  assert.equal(h.inbox.length, 2)
  assert.equal(h.inbox[0].key, h.inbox[1].key)
  assert.equal(h.inbox[0].group, false)
  assert.ok(h.calls.every((c) => c.url.pathname === '/ilink/bot/getupdates'))
})

test('微信绑定只接受可信域名，拒绝带路径、端口、凭据、伪后缀和重定向', async () => {
  for (const redirect_host of [
    'ilinkai.weixin.qq.com.evil.invalid',
    'ilinkai.weixin.qq.com@evil.invalid',
    '127.0.0.1',
    'ilinkai.weixin.qq.com:8443',
    'ilinkai.weixin.qq.com/foo',
  ]) {
    const h = harness()
    await assert.rejects(
      h.script(undefined, qr, { status: 'scaned_but_redirect', redirect_host }),
      /允许范围/,
    )
    assert.equal(h.calls.length, 2)
    assert.equal(h.ready.length, 0)
  }
  for (const baseurl of [
    'http://ilinkai.weixin.qq.com',
    'https://evil.invalid',
    'https://ilinkai.weixin.qq.com?q=x',
  ]) {
    const h = harness()
    await assert.rejects(h.script(undefined, qr, { ...confirmed, baseurl }), /允许范围/)
    assert.equal(h.ready.length, 0)
    const altered = { ...saved, secret: JSON.stringify({ ...account, baseurl }) }
    await assert.rejects(h.script(altered), /登录信息不可用/)
    assert.equal(h.calls.length, 2)
  }
  const h = harness()
  await assert.rejects(h.script(saved, Response.redirect('https://example.invalid')), /响应异常/)
  assert.equal(h.calls.length, 1)
  await assert.rejects(
    h.script(undefined, { ...qr, qrcode_img_content: 'https://example.invalid' }),
    /二维码无效/,
  )
  assert.deepEqual(h.qrs, [])
})

test('微信扫码缺少凭据、反复过期、配对码锁定或无法验证时不显示成功', async () => {
  const h = harness()
  const expired = { status: 'expired' }
  await assert.rejects(h.script(undefined, qr, expired, qr, expired, qr, expired), /多次过期/)
  assert.equal(h.qrs.length, 3)
  await assert.rejects(h.script(undefined, qr, { status: 'verify_code_blocked' }), /错误次数/)
  await assert.rejects(h.script(undefined, qr, { status: 'binded_redirect' }), /已有绑定/)
  await assert.rejects(h.script(undefined, qr, { status: 'need_verifycode' }), /配对数字/)
  for (const field of ['ilink_bot_id', 'bot_token', 'ilink_user_id']) {
    await assert.rejects(h.script(undefined, qr, { ...confirmed, [field]: '' }), /不完整/)
  }
  await assert.rejects(h.script({ ...saved, id: 'wrong' }), /登录信息不可用/)
  assert.deepEqual(h.ready, [])
})

test('微信授权失效、HTTP 失败、非 JSON 与超大响应均不会暴露内容或虚报连接', async () => {
  for (const response of [
    { ret: -14, errmsg: account.bot_token },
    { ret: 0, errcode: -14 },
    { errcode: 19, errmsg: account.bot_token },
    new Response(account.bot_token, { status: 401 }),
    new Response(account.bot_token, { status: 429 }),
    new Response(account.bot_token),
    new Response(' '.repeat(2 * 1024 * 1024) + '{}'),
    {},
    { msgs: {} },
  ]) {
    const h = harness()
    await assert.rejects(h.script(saved, response), (e) => {
      assert.ok(e instanceof Error)
      assert.doesNotMatch(e.message, /fake-weixin|@im|https:/)
      return true
    })
    assert.equal(h.calls.length, 1)
    assert.equal(h.ready.length, 0)
  }
})

test('微信收取暂时失败会按原游标重试，连续故障停止，不回显网络异常', async () => {
  const h = harness()
  const unavailable = new Error('https://invalid.test/?token=' + account.bot_token)
  await assert.rejects(
    h.script(
      saved,
      { ret: 0, msgs: [], get_updates_buf: 'one' },
      unavailable,
      new Response(null, { status: 502 }),
      unavailable,
    ),
    /服务暂时/,
  )
  assert.deepEqual(h.delays, [300, 2000, 4000])
  assert.deepEqual(
    h.calls.map((call) => (call.body as { get_updates_buf: string }).get_updates_buf),
    ['', 'one', 'one', 'one'],
  )
  assert.doesNotMatch(JSON.stringify(h.labels), /https:|fake-weixin/)
  assert.equal(h.ready.length, 1)
})

test('微信断开能结束 PIN 等待、长轮询和迟到回包，取消不保留活动回复', async () => {
  const h = harness()
  h.hook.pin = async () => {
    h.channel.abort()
    return new Promise(() => {})
  }
  await h.script(undefined, qr, { status: 'need_verifycode' })
  assert.equal(h.calls.length, 2)
  assert.equal(h.ready.length, 0)
  const next = harness()
  await next.script(saved, async (init: RequestInit) => {
    next.channel.abort()
    return Response.json({ ret: 0, msgs: [message] })
  })
  assert.ok(next.calls[0].init.signal?.aborted)
  assert.equal(next.ready.length, 0)
  assert.equal(next.inbox.length, 0)
  const fake = harness()
  fake.channel.abort()
  await fake.script(undefined)
  assert.equal(fake.calls.length, 0)
})

test('微信发送只认明确回执，超时或错误不会自动重发，也不会回显敏感信息', async () => {
  for (const result of [
    { ret: 7, errmsg: message.context_token },
    { ret: 0, errcode: 12 },
    {},
    new Error(account.bot_token),
    new Response(null, { status: 500 }),
  ]) {
    const h = harness()
    let reply: Promise<void> | undefined
    const stop = new AbortController()
    h.hook.incoming = (m) => {
      reply = m.reply('单次回复', stop.signal)
      void reply.catch(() => {})
    }
    await h.script(saved, { ret: 0, msgs: [message] }, result)
    assert.ok(reply)
    await assert.rejects(reply, (e) => {
      assert.ok(e instanceof Error)
      assert.doesNotMatch(e.message, /fake-weixin|private-reply|@im|https:/)
      return true
    })
    assert.equal(h.calls.filter((v) => v.url.pathname.endsWith('/sendmessage')).length, 1)
  }
})

test('微信接入社交收件箱，配对和去重后只按一次确认回复，断开可复用凭据', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'su7-wx-'))
  const store = new Store(join(dir, 'sample.sqlite'))
  const disabled = {
    isEncryptionAvailable: () => false,
    getSelectedStorageBackend: () => 'basic_text' as const,
    encryptString: (): never => assert.fail(),
    decryptString: (): never => assert.fail(),
  }
  const replies: unknown[] = []
  let starts = 0,
    scans = 0,
    polls = 0
  const hub = new SocialHub(store, new Vault(dir, disabled), new Vault(join(dir, 'bot'), disabled), {
    qq: async () => assert.fail(),
    telegram: async () => assert.fail(),
    weixin: (current, hooks) =>
      weixin(current, hooks, {
        fetch: async (url, init) => {
          const { pathname, searchParams } = new URL(url)
          switch (pathname) {
            case '/ilink/bot/get_bot_qrcode':
              starts++
              return Response.json(qr)
            case '/ilink/bot/get_qrcode_status':
              scans++
              return Response.json(
                searchParams.get('verify_code') === '029145' ? confirmed : { status: 'need_verifycode' },
              )
            case '/ilink/bot/getupdates':
              return Response.json({ ret: 0, msgs: polls++ ? [] : [message, message] })
            case '/ilink/bot/sendmessage':
              replies.push(JSON.parse(String(init.body)).msg)
              return Response.json({ ret: 0 })
            default:
              return assert.fail('非预期接口')
          }
        },
        pause: async (_ms, signal) => {
          if (!signal.aborted) await once(signal, 'abort')
        },
      }),
  })
  t.after(() => {
    hub.close()
    store.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const platform = 'weixin'
  const link = () => hub.snapshot().links.find((v) => v.platform === platform)!
  async function waitFor(condition: () => boolean) {
    for (let i = 0; i < 200 && !condition(); i++) await pause(5)
    assert.ok(condition())
  }
  assert.equal((await hub.run({ op: 'connect', platform, remember: true })).error, undefined)
  await waitFor(() => link().pin === 'ask')
  assert.equal(link().qr, undefined)
  assert.ok((await hub.run({ op: 'pin', platform, step: 'stale', code: '029145' })).error)
  assert.equal(scans, 1)
  assert.equal(
    (await hub.run({ op: 'pin', platform, step: link().step!, code: '029145' })).error,
    undefined,
  )
  await waitFor(() => hub.snapshot().letters.length === 1)
  const snapshot = hub.snapshot()
  assert.equal(link().phase, 'online')
  assert.equal(link().saved, 'session')
  assert.doesNotMatch(JSON.stringify(snapshot), /029145|fake-weixin|private-reply-context|mock-qr|liteapp/)
  const id = snapshot.letters[0].id
  const review = (await hub.run({ op: 'reply', id, text: '回复示例' })).review!
  assert.equal(review.kind, 'send')
  assert.deepEqual(replies, [])
  assert.equal((await hub.run({ op: 'confirm', id, token: review.token })).error, undefined)
  assert.ok((await hub.run({ op: 'confirm', id, token: review.token })).error)
  assert.equal(replies.length, 1)
  assert.equal(hub.snapshot().letters[0].state, 'sent')
  assert.deepEqual(store.all('SELECT * FROM lines'), [])
  await hub.run({ op: 'disconnect', platform })
  assert.deepEqual(hub.snapshot().letters, [])
  await hub.run({ op: 'restore', platform })
  await waitFor(() => link().phase === 'online')
  assert.equal(starts, 1)
  assert.equal(scans, 2)
  assert.equal(polls, 2)
  await hub.run({ op: 'forget', platform })
  assert.equal(link().saved, 'none')
})

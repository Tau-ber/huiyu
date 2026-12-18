import test, { type TestContext } from 'node:test'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import type { Duplex } from 'node:stream'
import assert from 'node:assert/strict'
import { qq } from '../src/main/social/qq'
import type { Incoming, BotCredential, BotHooks } from '../src/main/social/types'

const cred = { id: '123456789', secret: 'synthetic-secret-for-qq' }
const token = 'synthetic-qq-access'
const origin = 'https://api.bot.qq.com'
const gateway = 'wss://api.bot.qq.com/websocket/'
const hello = { op: 10, d: { heartbeat_interval: 45000 } }
const ready = { op: 0, s: 1, t: 'READY', d: { session_id: 'synthetic-session' } }
const privateMsg = {
  op: 0,
  t: 'C2C_MESSAGE_CREATE',
  s: 2,
  d: {
    id: 'ROBOT1.0_sample',
    author: { user_openid: 'USER01', username: '阿雪' },
    message_scene: { ext: ['auth_token=must-not-leak'] },
    message_type: 0,
    content: ' 想试试做陶艺。 ',
    timestamp: new Date().toISOString(),
  },
}
const groupMsg = {
  op: 0,
  t: 'GROUP_AT_MESSAGE_CREATE',
  s: 3,
  d: {
    ...privateMsg.d,
    group_openid: 'GROUP_9',
    author: { member_openid: 'TEST001', member_nickname: '阿雪' },
  },
}
type Transport = NonNullable<Parameters<typeof qq>[2]>
type Request = { url: string; options: RequestInit }
function setup(t: TestContext) {
  const state = {
    gateway: { url: gateway },
    response: { id: 'REPLY.0' } as object,
    expire: '7200',
    requests: [] as Request[],
    frames: [] as unknown[],
    labels: [] as string[],
    items: [] as Incoming[],
    ready: [] as BotCredential[],
    closed: false,
  }
  const control = new AbortController()
  t.after(() => control.abort())
  const hooks: BotHooks = {
    signal: control.signal,
    status: (s) => state.labels.push(s),
    qr: () => assert.fail(),
    incoming: (m) => state.items.push(m),
    ready: (c) => state.ready.push(c),
  }
  const socket: ReturnType<Transport['open']> = {
    onmessage: null,
    onerror: null,
    onclose: null,
    send: (frame) => state.frames.push(JSON.parse(String(frame))),
    close: () => {
      state.closed = true
    },
  }
  let opened!: (url: string) => void
  const connected = new Promise<string>((r) => (opened = r))
  const net: Transport = {
    async request(url, options) {
      state.requests.push({ url, options })
      if (url.endsWith('/app/getAppAccessToken'))
        return Response.json({ access_token: token, expires_in: state.expire })
      if (url.endsWith('/gateway/bot')) return Response.json(state.gateway)
      return Response.json(state.response)
    },
    open(url) {
      opened(url)
      return socket
    },
  }
  const emit = (payload: unknown) =>
    socket.onmessage?.call(
      socket as WebSocket,
      new MessageEvent('message', { data: JSON.stringify(payload) }),
    )
  const start = () => qq(cred, hooks, net)
  return { state, net, hooks, socket, control, emit, connected, start }
}

test('QQ 依次校验凭据、网关和 READY，单聊与群@只按原地址和原消息 ID 回复', async (t) => {
  const { state, start, connected, emit, control, hooks } = setup(t)
  const running = start()
  assert.equal(await connected, gateway)
  assert.equal(state.requests.length, 2)
  const [auth, discovery] = state.requests
  assert.equal(auth.url, origin + '/app/getAppAccessToken')
  assert.equal(auth.options.method, 'POST')
  assert.deepEqual(JSON.parse(String(auth.options.body)), { appId: cred.id, clientSecret: cred.secret })
  assert.equal(new Headers(auth.options.headers).has('Authorization'), false)
  assert.equal(discovery.url, origin + '/gateway/bot')
  assert.equal(discovery.options.method, 'GET')
  emit(ready)
  emit(hello)
  emit(privateMsg)
  assert.equal(state.ready.length, 0)
  assert.equal(state.items.length, 0)
  assert.deepEqual(state.frames, [
    { op: 2, d: { token: 'QQBot ' + token, intents: 1 << 25, shard: [0, 1], properties: {} } },
  ])
  emit(ready)
  assert.deepEqual(state.ready, [cred])
  emit(privateMsg)
  emit(groupMsg)
  emit({ ...privateMsg, s: 12 })
  assert.equal(state.items.length, 3)
  const [dm, group, replay] = state.items
  assert.equal(dm.key, replay.key)
  assert.notEqual(dm.key, group.key)
  assert.equal(dm.group, false)
  assert.equal(dm.peer, 'USER01')
  assert.equal(group.group, true)
  assert.equal(group.peer, 'GROUP_9')
  assert.equal(group.author, '阿雪 · TEST001')
  assert.equal(dm.text, '想试试做陶艺。')
  assert.doesNotMatch(JSON.stringify([state.items, state.labels]), /synthetic|must-not-leak|ROBOT1/)
  assert.equal(state.requests.length, 2)
  // Even if a view changes, the recipient comes from the validated original.
  group.peer = 'OTHER_GROUP'
  await group.reply('群内答复', hooks.signal)
  await dm.reply('私聊答复', hooks.signal)
  await assert.rejects(group.reply('不该再发', hooks.signal), /已尝试/)
  assert.equal(state.requests.length, 4)
  for (const { options } of state.requests) {
    assert.equal(options.redirect, 'error')
    assert.equal(options.credentials, 'omit')
    if (options !== auth.options)
      assert.equal(new Headers(options.headers).get('Authorization'), 'QQBot ' + token)
  }
  for (const [i, route, body] of [
    [2, 'groups/GROUP_9', '群内答复'],
    [3, 'users/USER01', '私聊答复'],
  ] as const) {
    const { url, options } = state.requests[i]
    assert.equal(url, origin + '/v2/' + route + '/messages')
    assert.equal(options.method, 'POST')
    assert.deepEqual(JSON.parse(String(options.body)), {
      msg_type: 0,
      msg_seq: 1,
      msg_id: privateMsg.d.id,
      content: body,
    })
  }
  control.abort()
  await running
  assert.ok(state.closed)
  await assert.rejects(replay.reply('失效', new AbortController().signal), /断开/)
  assert.equal(state.requests.length, 4)
})

test('QQ 心跳携带最后序号，ACK 丢失后关闭，旧回调和回复权限失效', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
  const { start, connected, emit, state, hooks, socket } = setup(t)
  const running = start()
  await connected
  emit(hello)
  emit(ready)
  emit(privateMsg)
  t.mock.timers.tick(45000)
  assert.deepEqual(state.frames.at(-1), { op: 1, d: 2 })
  emit({ op: 11 })
  emit(groupMsg)
  t.mock.timers.tick(45000)
  assert.deepEqual(state.frames.at(-1), { op: 1, d: 3 })
  const late = socket.onmessage
  t.mock.timers.tick(45000)
  await assert.rejects(running, /心跳超时/)
  late?.call(socket as WebSocket, new MessageEvent('message', { data: JSON.stringify(privateMsg) }))
  assert.equal(state.items.length, 2)
  await assert.rejects(state.items[0].reply('迟到', hooks.signal), /断开/)
  assert.ok(state.closed)
  assert.equal(state.requests.length, 2)
})

test('QQ 丢弃无关事件、伪地址、机器人、自带令牌和空附件，不执行提及或群发标签', async (t) => {
  const { state, connected, emit, start, control, hooks } = setup(t)
  const running = start()
  await connected
  emit(hello)
  emit(ready)
  for (const t of ['GROUP_MESSAGE_CREATE', 'MESSAGE_CREATE', 'INTERACTION_CREATE']) emit({ ...groupMsg, t })
  for (const patch of [
    { author: { user_openid: '../route' } },
    { author: { user_openid: 'bot', bot: true } },
    { timestamp: null },
    { content: '', attachments: [{ url: 'http://127.0.0.1/never-visit' }] },
    { message_type: 3 },
    { content: cred.secret },
    { content: token },
    { id: '' },
  ])
    emit({ ...privateMsg, d: { ...privateMsg.d, ...patch } })
  emit({ ...groupMsg, d: { ...groupMsg.d, group_openid: 'other?path=x' } })
  assert.equal(state.items.length, 0)
  emit(groupMsg)
  for (const text of ['<qqbot-at-everyone />', '<@123>', '   ', cred.secret, token])
    await assert.rejects(state.items[0].reply(text, hooks.signal))
  assert.equal(state.requests.length, 2)
  control.abort()
  await running
})

test('QQ 正式网关白名单和鉴权失败不会把服务器原文或凭据带到错误与状态', async (t) => {
  const { net, hooks, start, state } = setup(t)
  await assert.rejects(qq(undefined, hooks, net), /AppID/)
  await assert.rejects(qq({ ...cred, id: 'abc' }, hooks, net), /AppID/)
  assert.equal(state.requests.length, 0)
  for (const url of [
    'ws://api.bot.qq.com/websocket',
    'wss://api.bot.qq.com@wrong.invalid/websocket',
    'wss://api.bot.qq.com.bad.invalid/websocket',
    gateway + '?key=' + token,
  ]) {
    state.gateway = { url }
    await assert.rejects(start(), /网关地址未通过校验/)
  }
  for (const response of [
    new Response(cred.secret, { status: 302 }),
    Response.json({ code: 1, message: cred.secret }),
    new Response('x'.repeat(140000)),
    new Response(token),
  ]) {
    net.request = async () => response
    await assert.rejects(start(), { message: 'QQ 机器人鉴权失败，请核对 AppID 和 AppSecret。' })
  }
  net.request = async () => {
    throw Error(cred.secret)
  }
  await assert.rejects(start(), { message: 'QQ 机器人鉴权失败，请核对 AppID 和 AppSecret。' })
  assert.doesNotMatch(state.labels.join(''), /synthetic/)
  assert.equal(state.ready.length, 0)
})

test('QQ 原消息超时与令牌刷新，未收到消息 ID 不视为发送成功且不补发', async (t) => {
  const { state, start, connected, emit, control, hooks } = setup(t)
  state.expire = '30'
  state.response = { message: cred.secret }
  const running = start()
  await connected
  emit(hello)
  emit(ready)
  emit({ ...privateMsg, d: { ...privateMsg.d, timestamp: new Date(Date.now() - 3600100).toISOString() } })
  emit(groupMsg)
  await assert.rejects(state.items[0].reply('已过期', hooks.signal), /回复时限/)
  assert.equal(state.requests.length, 2)
  await assert.rejects(state.items[1].reply('未确认', hooks.signal), /未收到 QQ 发送回执/)
  assert.equal(state.requests.length, 4)
  assert.equal(state.requests[2].url, origin + '/app/getAppAccessToken')
  assert.equal(state.requests[3].url, origin + '/v2/groups/GROUP_9/messages')
  assert.equal(state.requests.filter((r) => r.url.endsWith('/messages')).length, 1)
  control.abort()
  await running
})

test('QQ 在鉴权、等待 READY 与发送期间都可取消，断线码映射为固定文案', async (t) => {
  const hang: Transport['request'] = (_, options) =>
    new Promise((_, reject) =>
      options.signal!.addEventListener('abort', () => reject(Error(cred.secret)), { once: true }),
    )
  const early = setup(t)
  early.net.request = hang
  const connecting = early.start()
  early.control.abort()
  await connecting
  const second = setup(t)
  const auth = second.start()
  await second.connected
  second.emit(hello)
  second.socket.onclose?.call(
    second.socket as WebSocket,
    new CloseEvent('close', { code: 4014, reason: cred.secret }),
  )
  await assert.rejects(auth, /订阅权限/)
  assert.deepEqual(second.state.ready, [])
  const third = setup(t)
  const online = third.start()
  await third.connected
  third.emit(hello)
  third.emit(ready)
  third.emit(privateMsg)
  third.net.request = hang
  const pending = third.state.items[0].reply('等待中', third.hooks.signal)
  await Promise.resolve()
  third.control.abort()
  await assert.rejects(pending, /取消/)
  await online
})

test(
  'QQ 本机 HTTP 加 WebSocket 回环，由 Node 原生客户端接收中文后核对回复请求',
  { timeout: 6000 },
  async (t) => {
    // All requests target our own loopback server. Production URL checks stay on.
    const { hooks, control, state } = setup(t)
    let resolve!: (item: Incoming) => void
    const received = new Promise<Incoming>((r) => (resolve = r))
    hooks.incoming = resolve
    const bodies: unknown[] = []
    const server = createServer(async (req, res) => {
      let text = ''
      for await (const chunk of req) text += chunk
      if (text) bodies.push(JSON.parse(text))
      const data =
        req.url === '/app/getAppAccessToken'
          ? { access_token: token, expires_in: '7200' }
          : req.url === '/gateway/bot'
            ? { url: gateway }
            : { id: 'receipt' }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(data))
    })
    function frame(obj: unknown) {
      const payload = Buffer.from(JSON.stringify(obj))
      const n = payload.length
      const header = Buffer.from(n < 126 ? [129, n] : [129, 126, n >> 8, n & 255])
      return Buffer.concat([header, payload])
    }
    let client: Duplex | undefined
    server.on('upgrade', (req, socket) => {
      client = socket
      socket.on('error', () => {})
      const key = createHash('sha1')
        .update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
        .digest('base64')
      socket.write(
        [
          'HTTP/1.1 101 Switching Protocols',
          'Upgrade: websocket',
          'Connection: Upgrade',
          'Sec-WebSocket-Accept: ' + key,
          '',
          '',
        ].join('\r\n'),
      )
      socket.write(frame(hello))
      socket.once('data', () => {
        socket.write(Buffer.concat([frame(ready), frame(privateMsg)]))
        socket.once('data', () => socket.end())
      })
    })
    t.after(() => {
      client?.destroy()
      server.close()
      server.closeAllConnections()
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const addr = server.address()
    assert.ok(addr && typeof addr === 'object')
    const loop = '127.0.0.1:' + addr.port
    const running = qq(cred, hooks, {
      request: (url, opts) => fetch('http://' + loop + new URL(url).pathname, opts),
      open: (url) => new WebSocket('ws://' + loop + new URL(url).pathname),
    })
    const item = await Promise.race([received, running.then(() => assert.fail())])
    assert.equal(item.text, '想试试做陶艺。')
    assert.deepEqual(state.ready, [cred])
    await item.reply('今天试一只茶杯吧。', hooks.signal)
    assert.deepEqual(bodies, [
      { appId: cred.id, clientSecret: cred.secret },
      { msg_type: 0, msg_seq: 1, msg_id: privateMsg.d.id, content: '今天试一只茶杯吧。' },
    ])
    control.abort()
    await running
  },
)

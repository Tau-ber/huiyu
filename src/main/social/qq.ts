import { createHash } from 'node:crypto'
import { ReplyExpired, type BotCredential, type BotHooks } from './types'

const api = 'https://api.bot.qq.com'
const defaultTransport = {
  request: (url: string, options: RequestInit) => fetch(url, options),
  open: (url: string): Pick<WebSocket, 'send' | 'close' | 'onmessage' | 'onerror' | 'onclose'> =>
    new WebSocket(url),
}
type Transport = typeof defaultTransport
type Fields = Record<string, unknown>
class QQError extends Error {}
const authFailed = 'QQ 机器人鉴权失败，请核对 AppID 和 AppSecret。'
const disconnected = 'QQ 机器人已断开，请重新连接。'
const noReceipt = '未收到 QQ 发送回执，请先在 QQ 核对是否已发送。'
const expired = '这条 QQ 消息已超过回复时限，请等对方再发消息。'

function fields(value: unknown): value is Fields {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

// All endpoints and methods are fixed in this module. Never expose platform
// errors, diagnostics, credential values or HTTP bodies in the renderer.
async function apiCall(
  transport: Transport,
  signal: AbortSignal,
  path: string,
  fallback: string,
  token?: string,
  body?: Fields,
) {
  const timeout = AbortSignal.timeout(15000)
  try {
    signal.throwIfAborted()
    const r = await transport.request(api + path, {
      signal: AbortSignal.any([signal, timeout]),
      method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'omit',
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: 'QQBot ' + token } : {}),
      },
    })
    if (!r.ok || r.redirected || !r.body) {
      await r.body?.cancel().catch(() => {})
      if (r.status === 429) throw new QQError('QQ 请求过于频繁，请稍后再试。')
      if (r.status === 401 || r.status === 403)
        throw new QQError('QQ 授权或接口权限不足，请核对机器人配置。')
      throw new QQError(fallback)
    }
    const reader = r.body.getReader()
    const chunks: Uint8Array[] = []
    let bytes = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if ((bytes += value.length) > 128 * 1024) throw new QQError(fallback)
        chunks.push(value)
      }
    } finally {
      await reader.cancel().catch(() => {})
    }
    signal.throwIfAborted()
    const data: unknown = JSON.parse(Buffer.concat(chunks).toString())
    if (!fields(data)) throw new QQError(fallback)
    if (data.code === 304103) throw new ReplyExpired(expired)
    if (data.code != null && data.code !== 0) throw new QQError(fallback)
    return data
  } catch (error) {
    if (signal.aborted) throw new QQError('QQ 操作已取消。')
    if (error instanceof QQError || error instanceof ReplyExpired) throw error
    throw new QQError(fallback)
  }
}

function openId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value)
}

function readMessage(type: unknown, data: unknown) {
  const group = type === 'GROUP_AT_MESSAGE_CREATE'
  if (!group && type !== 'C2C_MESSAGE_CREATE') return
  if (
    !fields(data) ||
    !fields(data.author) ||
    data.author.bot ||
    (data.message_type != null && data.message_type !== 0)
  )
    return
  const sender = group ? data.author.member_openid : data.author.user_openid
  const peer = group ? data.group_openid : sender
  const { id, content, timestamp } = data
  if (!openId(peer) || !openId(sender) || typeof id !== 'string' || !/^[\x21-\x7e]{1,1024}$/.test(id))
    return
  if (typeof content !== 'string' || !content.trim() || typeof timestamp !== 'string') return
  const created = Date.parse(timestamp)
  if (!Number.isFinite(created)) return
  const nickname = group ? (data.author.member_nickname ?? data.author.username) : data.author.username
  const name =
    typeof nickname === 'string'
      ? nickname
          .replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '')
          .trim()
          .slice(0, 40)
      : ''
  // Keep the full sender identity for per-member context isolation within a group.
  const author = name ? name + ' · ' + sender : sender
  const kind = group ? 'groups' : 'users'
  // Ignore message_scene.ext and attachments. Only the original message ID
  // and the OpenID of this conversation may route a passive reply.
  const key = createHash('sha256')
    .update(JSON.stringify([kind, peer, id]))
    .digest('hex')
  const expires = Math.min(created, Date.now()) + 60 * 60 * 1000
  return { id, kind, expires, display: { group, peer, author, key, text: content.trim() } }
}

function closeReason(code: number) {
  if (code === 4013 || code === 4014) return 'QQ 机器人没有单聊和群消息订阅权限，请检查开放平台设置。'
  if (code === 4914) return '这个 QQ 机器人仅能连接沙箱，客户端只支持正式环境。'
  if (code === 4915) return 'QQ 机器人已被平台停用，请检查开放平台状态。'
  if (code === 4008) return 'QQ 请求过于频繁，请稍后再连接。'
  if (code === 4011) return '此机器人需要多分片连接，客户端仅支持单分片。'
  return disconnected
}

export async function qq(
  credential: BotCredential | undefined,
  hooks: BotHooks,
  transport: Transport = defaultTransport,
) {
  if (hooks.signal.aborted) return
  if (
    !credential ||
    typeof credential.id !== 'string' ||
    typeof credential.secret !== 'string' ||
    !/^\d{1,24}$/.test(credential.id) ||
    !/^[\x21-\x7e]{1,4096}$/.test(credential.secret)
  )
    throw new QQError('请填写 QQ 机器人的数字 AppID 和 AppSecret。')
  const { id, secret } = credential
  const lifetime = new AbortController()
  const live = AbortSignal.any([hooks.signal, lifetime.signal])
  let token = '',
    validUntil = 0
  async function getToken(signal: AbortSignal) {
    if (signal.aborted) throw new QQError(disconnected)
    if (Date.now() < validUntil) return token
    const since = Date.now()
    const { access_token, expires_in } = await apiCall(
      transport,
      signal,
      '/app/getAppAccessToken',
      authFailed,
      undefined,
      { appId: id, clientSecret: secret },
    )
    const seconds = Number(expires_in)
    if (
      typeof access_token !== 'string' ||
      !/^[\x21-\x7e]{1,8192}$/.test(access_token) ||
      !Number.isFinite(seconds) ||
      seconds <= 0
    )
      throw new QQError(authFailed)
    token = access_token
    validUntil = since + (Math.min(seconds, 7200) - 45) * 1000
    return token
  }
  function receive(event: Fields) {
    const msg = readMessage(event.t, event.d)
    if (!msg) return
    const { display, kind, id: messageId, expires } = msg
    if (
      [display.author, display.peer, display.text, messageId].some(
        (x) => x.includes(secret) || x.includes(token),
      )
    )
      return
    let attempted = false
    hooks.incoming({
      ...display,
      expiresAt: expires,
      async reply(text, cancel) {
        if (!text.trim() || /<\s*(?:qqbot-|@)/i.test(text))
          throw new QQError('请发送普通文字，移除 QQ 提及或控制标签。')
        if (text.includes(secret) || text.includes(token))
          throw new QQError('发送内容疑似包含机器人凭据，已拦截。')
        if (Date.now() >= expires) throw new ReplyExpired(expired)
        const signal = AbortSignal.any([live, cancel])
        const access = await getToken(signal)
        if (Date.now() >= expires) throw new ReplyExpired(expired)
        if (text.includes(access)) throw new QQError('发送内容疑似包含机器人凭据，已拦截。')
        if (attempted) throw new QQError('本条消息已尝试回复，请先在 QQ 核对结果。')
        attempted = true
        const sent = await apiCall(
          transport,
          signal,
          '/v2/' + kind + '/' + display.peer + '/messages',
          noReceipt,
          access,
          {
            msg_id: messageId,
            msg_seq: 1,
            msg_type: 0,
            content: text,
          },
        )
        if (typeof sent.id !== 'string' || !sent.id.trim()) throw new QQError(noReceipt)
      },
    })
  }
  try {
    hooks.status('正在验证 QQ 机器人')
    const access = await getToken(live)
    const gateway = await apiCall(
      transport,
      live,
      '/gateway/bot',
      '无法获取 QQ 消息网关，请检查机器人权限。',
      access,
    )
    if (fields(gateway.session_start_limit) && gateway.session_start_limit.remaining === 0)
      throw new QQError('QQ 机器人今日连接次数已用完，请稍后再试。')
    if (
      typeof gateway.url !== 'string' ||
      !/^wss:\/\/api\.(?:bot|sgroup)\.qq\.com\/websocket\/?$/.test(gateway.url)
    )
      throw new QQError('QQ 网关地址未通过校验，已中止连接。')
    hooks.status('等待 QQ 网关确认')
    live.throwIfAborted()
    const socket = transport.open(gateway.url)
    await new Promise<void>((resolve, reject) => {
      let sentIdentify = false,
        ready = false,
        awaitingAck = false,
        done = false
      let seq: number | null = null
      let heartbeat: ReturnType<typeof setInterval> | undefined
      const handshake = setTimeout(() => finish('QQ 消息网关连接超时，请重新连接。'), 20000)
      const abort = () => finish()
      function finish(reason?: string) {
        if (done) return
        done = true
        clearTimeout(handshake)
        clearInterval(heartbeat)
        live.removeEventListener('abort', abort)
        lifetime.abort()
        socket.onmessage = socket.onclose = socket.onerror = null
        try {
          socket.close()
        } catch {}
        if (reason) reject(new QQError(reason))
        else resolve()
      }
      function pulse() {
        if (done) return
        if (awaitingAck) return finish('QQ 网关心跳超时，请重新连接。')
        awaitingAck = true
        try {
          socket.send(JSON.stringify({ op: 1, d: seq }))
        } catch {
          finish(disconnected)
        }
      }
      live.addEventListener('abort', abort, { once: true })
      socket.onerror = () => finish(disconnected)
      socket.onclose = (event) => finish(closeReason(event.code))
      socket.onmessage = ({ data }) => {
        if (done || live.aborted) return
        try {
          if (typeof data !== 'string' || data.length > 1024 * 1024)
            return finish('QQ 网关数据异常，请重新连接。')
          const event: unknown = JSON.parse(data)
          if (!fields(event)) return finish(disconnected)
          if (event.op === 10) {
            const ms = fields(event.d) ? event.d.heartbeat_interval : undefined
            if (sentIdentify || typeof ms !== 'number' || !Number.isInteger(ms) || ms < 1000 || ms > 300000)
              return finish(disconnected)
            sentIdentify = true
            heartbeat = setInterval(pulse, ms)
            socket.send(
              JSON.stringify({
                op: 2,
                d: { token: 'QQBot ' + access, intents: 1 << 25, shard: [0, 1], properties: {} },
              }),
            )
          } else if (event.op === 11) awaitingAck = false
          else if (event.op === 7 || event.op === 9) finish(disconnected)
          else if (event.op === 0 && sentIdentify) {
            if (typeof event.s === 'number' && Number.isSafeInteger(event.s)) seq = event.s
            if (event.t === 'READY') {
              if (
                ready ||
                !fields(event.d) ||
                typeof event.d.session_id !== 'string' ||
                !event.d.session_id
              )
                return finish(disconnected)
              clearTimeout(handshake)
              ready = true
              hooks.ready({ id, secret })
            } else if (ready) receive(event)
          }
        } catch {
          finish('QQ 网关数据异常，请重新连接。')
        }
      }
      if (live.aborted) abort()
    })
  } catch (error) {
    if (hooks.signal.aborted) return
    if (error instanceof QQError) throw error
    throw new QQError('无法建立 QQ 机器人连接，请检查网络后重试。')
  } finally {
    lifetime.abort()
  }
}

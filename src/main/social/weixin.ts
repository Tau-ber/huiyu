import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import type { BotCredential, BotHooks, Incoming } from './types'

// Self-binding only. Tencent's documented iLink v3 wire version precedes
// the host name and version. No OpenClaw runtime or profile is accessed.
const origin = 'https://ilinkai.weixin.qq.com'
const baseInfo = { channel_version: '3.0.0/su7-companion-0.6.0', bot_agent: 'SU7-Companion/0.6.0' }
const maxResponse = 2 * 1024 * 1024
const invalid = '微信接口响应异常，请稍后重连。'
const denied = '微信授权已失效，请重新扫码。'
const network = '微信服务暂时无法连接，请检查网络后重试。'
const noReceipt = '未能确认微信是否受理回复，请先在手机上核对。'
class WeixinError extends Error {}
class TemporaryError extends WeixinError {}

type Fields = Record<string, unknown>
type Session = { id: string; host: string; token: string; owner: string }
type Http = (url: string, init: RequestInit) => Promise<Response>
type Pause = (ms: number, signal: AbortSignal) => Promise<void>

function object(value: unknown): value is Fields {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
function identifier(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9_.@:+-]{1,200}$/.test(value)
}
function opaque(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max && /^[!-~]+$/.test(value)
}

// QR polling may move between iLink hosts. Never follow HTTP redirects or
// send a token or PIN to arbitrary URLs (including those read from disk).
function apiHost(input: unknown) {
  if (typeof input !== 'string' || !/^https:\/\/ilinkai[a-z0-9-]{0,24}\.weixin\.qq\.com\/?$/i.test(input))
    throw new WeixinError('微信服务地址不在允许范围内，已停止连接。')
  return new URL(input).origin
}

function session(data: Fields): Session {
  const { ilink_bot_id: id, bot_token: token, ilink_user_id: owner, baseurl } = data
  if (
    !identifier(id) ||
    !opaque(token, 2048) ||
    !identifier(owner) ||
    id === owner ||
    id === token ||
    owner === token
  )
    throw new WeixinError('微信登录凭据不完整，请重新扫码。')
  return { id, host: apiHost(baseurl ?? origin), token, owner }
}

function restore(saved: BotCredential) {
  try {
    const raw = JSON.parse(saved.secret)
    if (!object(raw) || raw.ilink_bot_id !== saved.id) throw Error()
    return session(raw)
  } catch {
    throw new WeixinError('保存的微信登录信息不可用，请重新扫码。')
  }
}

function save({ id, host, token, owner }: Session): BotCredential {
  const secret = JSON.stringify({ ilink_bot_id: id, baseurl: host, bot_token: token, ilink_user_id: owner })
  if (Buffer.byteLength(JSON.stringify({ id, secret })) > 3000) throw new WeixinError(invalid)
  return { id, secret }
}

async function readResponse(response: Response, signal: AbortSignal) {
  const reader = response.body?.getReader()
  if (!reader) throw new WeixinError(invalid)
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      signal.throwIfAborted()
      if (done) break
      size += value.length
      if (size > maxResponse) throw new WeixinError(invalid)
      chunks.push(value)
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  try {
    // iLink numeric IDs may exceed JS's safe integer range.
    const data: unknown = JSON.parse(
      Buffer.concat(chunks).toString('utf8'),
      (key: string, v: unknown, ctx?: { source: string }) =>
        (key === 'message_id' || key === 'seq') && typeof v === 'number' && ctx ? ctx.source : v,
    )
    if (object(data)) return data
  } catch {
    /* never include the raw response or parser exception */
  }
  throw new WeixinError(invalid)
}

async function request(
  http: Http,
  signal: AbortSignal,
  host: string,
  path: string,
  ms: number,
  body?: Fields,
  token?: string,
) {
  const combined = AbortSignal.any([signal, AbortSignal.timeout(ms)])
  const headers: Record<string, string> = {
    'iLink-App-Id': 'bot',
    'iLink-App-ClientVersion': String(3 << 16),
    Accept: 'application/json',
  }
  if (body) {
    headers['Content-Type'] = 'application/json'
    headers.AuthorizationType = 'ilink_bot_token'
    headers['X-WECHAT-UIN'] = Buffer.from(String(randomBytes(4).readUInt32BE())).toString('base64')
  }
  if (token) headers.Authorization = 'Bearer ' + token
  try {
    combined.throwIfAborted()
    const res = await http(host + '/ilink/bot/' + path, {
      method: body ? 'POST' : 'GET',
      signal: combined,
      headers,
      body: body ? JSON.stringify(token ? { ...body, base_info: baseInfo } : body) : undefined,
      redirect: 'manual',
      credentials: 'omit',
      cache: 'no-store',
    })
    if (!res.ok || res.redirected || combined.aborted) {
      await res.body?.cancel().catch(() => {})
      if (res.status === 401 || res.status === 403) throw new WeixinError(denied)
      if (res.status === 429) throw new WeixinError('微信请求过于频繁，请稍后再试。')
      if (res.status >= 500) throw new TemporaryError(network)
      throw new WeixinError(invalid)
    }
    const data = await readResponse(res, combined)
    if (data.ret === -14 || data.errcode === -14) throw new WeixinError(denied)
    if ((data.ret !== undefined && data.ret !== 0) || (data.errcode !== undefined && data.errcode !== 0))
      throw new WeixinError('微信未接受请求，请检查授权状态。')
    return data
  } catch (e) {
    if (e instanceof WeixinError) throw e
    throw new TemporaryError(network)
  }
}

async function getPin(hooks: BotHooks, signal: AbortSignal, retry: boolean) {
  if (!hooks.pin) throw new WeixinError('微信要求输入配对数字，当前连接已取消。')
  signal.throwIfAborted()
  let stop = () => {}
  const cancelled = new Promise<never>((_, reject) => {
    stop = () => reject(new WeixinError('微信配对已取消。'))
    signal.addEventListener('abort', stop, { once: true })
  })
  try {
    const read = hooks.pin
    const pin = await Promise.race([
      cancelled,
      Promise.resolve().then(() => {
        signal.throwIfAborted()
        return read(retry)
      }),
    ])
    if (!/^\d{1,16}$/.test(pin)) throw new WeixinError('请输入手机微信显示的配对数字。')
    return pin
  } finally {
    signal.removeEventListener('abort', stop)
  }
}

async function login(http: Http, pause: Pause, hooks: BotHooks) {
  const timeout = AbortSignal.timeout(480000)
  const signal = AbortSignal.any([hooks.signal, timeout])
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      signal.throwIfAborted()
      hooks.status(attempt ? '二维码已过期，正在刷新…' : '正在获取微信二维码…')
      const { qrcode, qrcode_img_content: qr } = await request(
        http,
        signal,
        origin,
        'get_bot_qrcode?bot_type=3',
        15000,
        { local_token_list: [] },
      )
      signal.throwIfAborted()
      if (
        !opaque(qrcode, 4096) ||
        !opaque(qr, 1600) ||
        !/^(?:https:\/\/(?:[a-z0-9-]+\.)*weixin\.qq\.com\/|liteapp:\/\/|weixin:\/\/)/i.test(qr)
      )
        throw new WeixinError('微信二维码无效，请重新连接。')
      hooks.qr(qr)
      let host = origin
      let pin = ''
      let failures = 0
      while (!signal.aborted) {
        const query = new URLSearchParams({ qrcode })
        if (pin) query.set('verify_code', pin)
        let data: Fields
        try {
          data = await request(http, signal, host, 'get_qrcode_status?' + query, 35000)
          failures = 0
        } catch (e) {
          if (!(e instanceof TemporaryError) || ++failures >= 3) throw e
          await pause(2000, signal)
          continue
        }
        signal.throwIfAborted()
        const state = data.status
        if (state === 'confirmed') return session(data)
        if (state === 'expired') break
        if (state === 'verify_code_blocked') throw new WeixinError('微信配对数字错误次数过多，请稍后再试。')
        if (state === 'binded_redirect')
          throw new WeixinError('微信已有绑定，请使用已保存的连接或在手机上检查绑定。')
        if (typeof state === 'string' && state.includes('need_verifycode')) {
          pin = await getPin(hooks, signal, !!pin)
          continue
        }
        if (state === 'scaned' || state === 'scanned') {
          pin = ''
          hooks.status('已扫码，请在手机微信确认。')
        } else if (state === 'scaned_but_redirect') {
          if (typeof data.redirect_host !== 'string') throw new WeixinError(invalid)
          host = apiHost('https://' + data.redirect_host)
        } else if (state !== 'wait') throw new WeixinError(invalid)
        await pause(750, signal)
      }
    }
    throw new WeixinError('微信二维码已多次过期，请重新连接。')
  } catch (e) {
    if (timeout.aborted) throw new WeixinError('微信扫码超时，请重新连接。')
    throw e
  }
}

function incoming(raw: unknown, auth: Session, http: Http, signal: AbortSignal): Incoming | undefined {
  if (
    !object(raw) ||
    raw.message_type !== 1 ||
    raw.group_id ||
    raw.delete_time_ms ||
    (raw.message_state !== undefined && raw.message_state !== 0 && raw.message_state !== 2)
  )
    return
  const { from_user_id: peer, context_token: context, item_list: items } = raw
  if (
    !identifier(peer) ||
    peer === auth.id ||
    peer !== auth.owner ||
    (raw.to_user_id && raw.to_user_id !== auth.id) ||
    !opaque(context, 16384) ||
    !Array.isArray(items)
  )
    return
  const text = items
    .filter((v) => v?.type === 1 && typeof v.text_item?.text === 'string')
    .map((x) => x.text_item.text)
    .join('\n')
    .trim()
  if (!text || text.includes(auth.token) || text.includes(context)) return
  const event = raw.message_id || raw.client_id || raw.seq || [raw.create_time_ms, text, context]
  const key = createHash('sha256')
    .update(JSON.stringify([auth.id, peer, event]))
    .digest('hex')
  return {
    peer,
    author: peer,
    group: false,
    key,
    text,
    async reply(answer, cancel) {
      const active = AbortSignal.any([signal, cancel])
      if (active.aborted) throw new WeixinError('微信连接或回复已取消。')
      if (!answer.trim() || answer.includes(auth.token) || answer.includes(context))
        throw new WeixinError('请检查微信回复内容。')
      try {
        const data = await request(
          http,
          active,
          auth.host,
          'sendmessage',
          15000,
          {
            msg: {
              from_user_id: '',
              to_user_id: peer,
              client_id: randomUUID(),
              message_type: 2,
              message_state: 2,
              context_token: context,
              item_list: [{ type: 1, text_item: { text: answer } }],
            },
          },
          auth.token,
        )
        if (active.aborted || (data.ret !== 0 && data.errcode !== 0)) throw new WeixinError(noReceipt)
      } catch (e) {
        if (e instanceof WeixinError && !(e instanceof TemporaryError) && e.message !== invalid) throw e
        throw new WeixinError(noReceipt)
      }
    },
  }
}

export async function weixin(
  saved: BotCredential | undefined,
  hooks: BotHooks,
  deps: { fetch?: Http; pause?: Pause } = {},
) {
  const http = deps.fetch ?? fetch
  const pause: Pause = deps.pause ?? ((ms, signal) => sleep(ms, undefined, { signal }))
  const lifetime = new AbortController()
  const signal = AbortSignal.any([hooks.signal, lifetime.signal])
  try {
    signal.throwIfAborted()
    const auth = saved ? restore(saved) : await login(http, pause, hooks)
    signal.throwIfAborted()
    let ready = !saved
    if (ready) hooks.ready(save(auth))
    else hooks.status('正在验证微信连接，可能需要约 40 秒…')
    let cursor = ''
    let timeout = 40000
    let failures = 0
    while (!signal.aborted) {
      let data: Fields
      try {
        data = await request(
          http,
          signal,
          auth.host,
          'getupdates',
          timeout,
          { get_updates_buf: cursor },
          auth.token,
        )
      } catch (e) {
        if (signal.aborted || !(e instanceof TemporaryError) || ++failures >= 3) throw e
        hooks.status('微信连接暂时中断，正在重试…')
        await pause(2000 * failures, signal)
        continue
      }
      signal.throwIfAborted()
      if (
        (data.msgs !== undefined && !Array.isArray(data.msgs)) ||
        (data.ret !== 0 &&
          data.errcode !== 0 &&
          !Array.isArray(data.msgs) &&
          typeof data.get_updates_buf !== 'string')
      )
        throw new WeixinError(invalid)
      if (!ready) {
        hooks.ready(save(auth))
        ready = true
      } else if (failures) hooks.status('微信已连接')
      failures = 0
      for (const raw of data.msgs ?? []) {
        signal.throwIfAborted()
        const message = incoming(raw, auth, http, signal)
        if (message) hooks.incoming(message)
      }
      if (typeof data.get_updates_buf === 'string' && data.get_updates_buf) cursor = data.get_updates_buf
      const hint = data.longpolling_timeout_ms
      if (typeof hint === 'number' && Number.isInteger(hint) && hint > 0)
        timeout = Math.min(90000, Math.max(15000, hint + 5000))
      if (!signal.aborted) await pause(300, signal)
    }
  } catch (e) {
    if (hooks.signal.aborted) return
    throw e instanceof WeixinError ? e : new WeixinError('微信连接已中止，请稍后重试。')
  } finally {
    lifetime.abort()
  }
}

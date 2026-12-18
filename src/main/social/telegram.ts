import type { BotCredential, BotHooks } from './types'
import { setTimeout as sleep } from 'node:timers/promises'

type Packet = Record<string, unknown>
function object(value: unknown): Packet {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Packet) : {}
}
class Problem extends Error {}
const invalid = 'Telegram 未能验证身份，请检查 Bot Token 和网络。'
const failed = 'Telegram 未确认请求，请检查网络或重新连接。'
async function read(res: Response) {
  const reader = res.body?.getReader()
  if (!reader) throw new Problem(failed)
  let n = 0
  const data: Uint8Array[] = []
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if ((n += value.length) > 2_000_000) throw new Problem(failed)
      data.push(value)
    }
    return object(JSON.parse(Buffer.concat(data).toString('utf8')))
  } finally {
    await reader.cancel().catch(() => {})
  }
}

export async function telegram(
  credential: BotCredential | undefined,
  hooks: BotHooks,
  request: typeof fetch = fetch,
) {
  const secret = credential?.secret ?? ''
  if (!/^[0-9]{4,18}:[A-Za-z0-9_-]{20,160}$/.test(secret))
    throw new Error('请填写完整的 Telegram Bot Token。')
  const { signal } = hooks
  async function call(method: 'getMe' | 'getUpdates' | 'sendMessage', body: Packet, extra?: AbortSignal) {
    const combined = AbortSignal.any([
      signal,
      AbortSignal.timeout(method === 'getUpdates' ? 40_000 : 15_000),
      ...(extra ? [extra] : []),
    ])
    try {
      combined.throwIfAborted()
      const res = await request('https://api.telegram.org/bot' + secret + '/' + method, {
        method: 'POST',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: combined,
      })
      if (!res.ok) {
        await res.body?.cancel().catch(() => {})
        if (res.status === 409) throw new Problem('该机器人正由其他轮询或 Webhook 使用，请换用专用机器人。')
        if (res.status === 401 || res.status === 404) throw new Problem(invalid)
        if (res.status === 429) throw new Problem('Telegram 请求过于频繁，请稍后再试。')
        throw new Problem(failed)
      }
      const packet = await read(res)
      combined.throwIfAborted()
      if (packet.ok !== true) throw new Problem(failed)
      return packet.result
    } catch (e) {
      if (e instanceof Problem) throw e
      throw new Problem(failed)
    }
  }
  const me = object(await call('getMe', {}))
  if (
    (credential?.id && credential.id !== String(me.id)) ||
    me.is_bot !== true ||
    !Number.isSafeInteger(me.id) ||
    String(me.id) !== secret.split(':')[0]
  )
    throw new Error(invalid)
  hooks.ready({ id: String(me.id), secret })
  let offset = 0
  while (!signal.aborted) {
    const updates = await call('getUpdates', {
      offset,
      timeout: 25,
      limit: 30,
      allowed_updates: ['message'],
    })
    if (!Array.isArray(updates)) throw new Error(failed)
    for (const entry of updates) {
      if (signal.aborted) return
      const update = object(entry),
        msg = object(update.message)
      const id = update.update_id
      if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 0) throw new Error(failed)
      if (id < offset) continue
      offset = id + 1
      const chat = object(msg.chat),
        from = object(msg.from)
      const peer = chat.id,
        mid = msg.message_id
      if (
        chat.type !== 'private' ||
        !Number.isSafeInteger(peer) ||
        Number(peer) <= 0 ||
        peer !== from.id ||
        from.is_bot !== false ||
        !Number.isSafeInteger(mid) ||
        Number(mid) <= 0 ||
        typeof msg.text !== 'string' ||
        !msg.text.trim() ||
        msg.text.includes(secret) ||
        (typeof from.first_name === 'string' && from.first_name.includes(secret))
      )
        continue
      if (
        msg.message_thread_id !== undefined &&
        (!Number.isSafeInteger(msg.message_thread_id) || Number(msg.message_thread_id) <= 0)
      )
        continue
      const thread = msg.message_thread_id
      hooks.incoming({
        key: String(id),
        peer: String(peer),
        ...(thread === undefined ? {} : { thread: String(thread) }),
        author: typeof from.first_name === 'string' ? from.first_name : String(peer),
        group: false,
        text: msg.text,
        reply: async (text, stop) => {
          if (text.includes(secret)) throw new Error(failed)
          const result = object(
            await call(
              'sendMessage',
              {
                chat_id: peer,
                text,
                reply_parameters: { message_id: mid, allow_sending_without_reply: false },
                ...(thread === undefined ? {} : { message_thread_id: thread }),
                link_preview_options: { is_disabled: true },
              },
              stop,
            ),
          )
          if (
            object(result.chat).id !== peer ||
            !Number.isSafeInteger(result.message_id) ||
            Number(result.message_id) <= 0
          )
            throw new Error(failed)
        },
      })
    }
    if (!updates.length) await sleep(450, undefined, { signal })
  }
}

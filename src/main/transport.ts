import { demoReply } from '../shared/demo'
export { demoReply }
import { setTimeout as wait } from 'node:timers/promises'

export interface Message {
  role: 'user' | 'system' | 'assistant'
  content: string
}
interface Connection {
  baseUrl: string
  model: string
  key?: string
}
type Emit = (text: string) => void

// Only explicit, local error text may travel to the renderer. HTTP bodies and
// thrown fetch/JSON errors can include credentials or private prompts.
class ServiceError extends Error {}

export function validateBaseUrl(raw: string): string {
  const value = raw.trim()
  if (!/^https?:\/\//i.test(value) || /[?#\\\s\x00-\x1f\x7f]/.test(value) || value.length > 2048)
    throw new ServiceError('请输入完整的服务地址，请勿包含空格、查询参数或片段。')
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new ServiceError('服务地址无效。')
  }
  if (url.username || url.password) throw new ServiceError('请勿把账号或密钥写在服务地址中。')
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    throw new ServiceError('远程服务必须使用 HTTPS。本机服务可使用 http://127.0.0.1。')
  const normalized = url.href.replace(/\/+$/, '')
  if (normalized.endsWith('/chat/completions'))
    throw new ServiceError('Base URL 请填到服务根路径（如 /v1），应用会自动追加 /chat/completions。')
  return normalized
}

export function validateKey(key: string): string {
  const value = key.trim()
  if (value.length > 4096 || /[^\x21-\x7e]/.test(value))
    throw new ServiceError('密钥格式无效，请检查空格和换行。')
  return value
}

function httpError(code: number) {
  if (code === 401 || code === 403) return new ServiceError(`认证失败（${code}），请检查密钥和模型权限。`)
  if (code === 429) return new ServiceError('请求受限（429），请稍后重试或检查配额。')
  if (code >= 300 && code < 400) return new ServiceError('已拒绝重定向，请核对并填写最终服务地址。')
  return new ServiceError(`服务请求失败（HTTP ${code}），请检查地址和模型 ID。`)
}

// Even a server echoing the Authorization value across deltas mustn't put it
// in chat history. Hold back just a possible prefix, never the entire stream.
function protectedEmitter(key: string, emit: Emit) {
  let pending = ''
  return (text: string, final = false) => {
    if (!key) {
      if (text) emit(text)
      return
    }
    const part = (pending + text).replaceAll(key, '[密钥已隐藏]')
    let n = final ? 0 : Math.min(key.length - 1, part.length)
    while (n && !part.endsWith(key.slice(0, n))) n--
    pending = part.slice(part.length - n)
    if (part.length > n) emit(part.slice(0, part.length - n))
  }
}

const malformed = () => new ServiceError('服务未返回兼容的 Chat Completions 文本，请核对模型与地址。')
const tooLarge = () => new ServiceError('回复过长，已停止接收。请缩小问题范围后重试。')

// An SSE event ends at a blank line. Chunk boundaries, UTF-8 characters,
// CR/LF pairs and JSON fields are independent of one another.
async function readReply(response: Response, signal: AbortSignal, emit: Emit, activity: () => void) {
  if (!response.body) throw malformed()
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const json = response.headers.get('content-type')?.includes('application/json')
  let bytes = 0,
    length = 0,
    buffer = '',
    afterCR = false,
    complete = false
  const fields: string[] = []
  function accept(data: string) {
    let value
    try {
      value = JSON.parse(data)
    } catch {
      throw malformed()
    }
    if (value?.error) throw new ServiceError('服务在生成时返回错误，请检查模型、额度和上下文长度。')
    const choice = value?.choices?.[0]
    if (!choice && Array.isArray(value?.choices) && !value.choices.length) return
    if (!choice) throw malformed()
    const text = json ? choice.message?.content : choice.delta?.content
    if (typeof text === 'string' && text) {
      length += text.length
      if (length > 512 * 1024) throw tooLarge()
      emit(text)
    }
    if (choice.finish_reason != null) complete = true
  }
  try {
    outer: while (true) {
      const { value, done } = await reader.read()
      signal.throwIfAborted()
      if (done) break
      activity()
      bytes += value.byteLength
      if (bytes > 8 * 1024 * 1024) throw tooLarge()
      const text = decoder.decode(value, { stream: true })
      if (json) {
        buffer += text
        continue
      }
      for (const char of text) {
        const crlf = afterCR && char === '\n'
        afterCR = char === '\r'
        if (crlf) continue
        if (!afterCR && char !== '\n') {
          buffer += char
          if (buffer.length > 1024 * 1024) throw tooLarge()
          continue
        }
        if (buffer.startsWith('data:')) fields.push(buffer.slice(5).replace(/^ /, ''))
        if (!buffer && fields.length) {
          signal.throwIfAborted()
          const data = fields.join('\n').trim()
          fields.length = 0
          if (data === '[DONE]') {
            complete = true
            break outer
          }
          if (data) accept(data)
        }
        buffer = ''
      }
    }
    if (json) {
      accept(buffer + decoder.decode())
      complete = true
    }
    if (!complete) throw new ServiceError('连接中断，未收到完整回复。请重试。')
    if (!length) throw malformed()
  } finally {
    await reader.cancel().catch(() => {})
  }
}

export async function streamChat(
  config: Connection,
  messages: Message[],
  signal: AbortSignal,
  onChunk: Emit,
  timeoutMs = 90_000,
): Promise<void> {
  const url = validateBaseUrl(config.baseUrl) + '/chat/completions'
  const key = validateKey(config.key ?? '')
  const model = config.model.trim()
  if (!model) throw new ServiceError('请填写模型 ID。')
  const timeout = new AbortController()
  const combined = AbortSignal.any([signal, timeout.signal])
  const timer = setTimeout(() => timeout.abort(), timeoutMs)
  const emit = protectedEmitter(key, onChunk)
  try {
    const response = await fetch(url, {
      method: 'POST',
      redirect: 'manual',
      signal: combined,
      credentials: 'omit',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        ...(key ? { Authorization: 'Bearer ' + key } : {}),
      },
      body: JSON.stringify({
        model,
        stream: true,
        messages: messages.map(({ role, content }) => ({ role, content })),
      }),
    })
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      throw httpError(response.status)
    }
    await readReply(response, combined, emit, () => timer.refresh())
    combined.throwIfAborted()
    emit('', true)
  } catch (err) {
    if (signal.aborted) throw new DOMException('已停止', 'AbortError')
    if (timeout.signal.aborted) throw new ServiceError('等待服务响应超时，请稍后重试。')
    if (err instanceof ServiceError) throw err
    throw new ServiceError('无法连接服务或连接中断，请检查网络和服务地址。')
  } finally {
    clearTimeout(timer)
  }
}

export async function streamDemo(messages: Message[], signal: AbortSignal, onChunk: Emit): Promise<void> {
  const chars = Array.from(demoReply(messages))
  for (let i = 0; i < chars.length; i += 2) {
    await wait(i ? 42 : 180, undefined, { signal })
    signal.throwIfAborted()
    onChunk(chars.slice(i, i + 2).join(''))
  }
}

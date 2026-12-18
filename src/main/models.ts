import { validateBaseUrl, validateKey } from './transport'
import { check } from './store'

export function validModel(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    !!id &&
    id.length <= 160 &&
    !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(id)
  )
}

// Explicit action only. No auto-discovery on startup, no private conversation in this request.
export async function listModels(address: string, credential: string | undefined, signal: AbortSignal) {
  const key = validateKey(credential ?? '')
  const url = validateBaseUrl(address) + '/models'
  const timeout = AbortSignal.timeout(12000)
  const denied = '无法读取模型列表。可手动填写模型 ID。'
  let response
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json', ...(key ? { Authorization: 'Bearer ' + key } : {}) },
      signal: AbortSignal.any([signal, timeout]),
      redirect: 'manual',
      credentials: 'omit',
    })
  } catch {
    throw Error(timeout.aborted ? '获取模型列表超时。' : denied)
  }
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => {})
    throw Error(
      response.status >= 300 && response.status < 400
        ? '地址返回了重定向，请确认最终地址。'
        : 'HTTP ' + response.status + ' · ' + denied,
    )
  }
  const reader = response.body.getReader()
  try {
    const bytes: Uint8Array[] = []
    let size = 0
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.length
      check(size <= 1024 * 1024)
      bytes.push(value)
    }
    const { data } = JSON.parse(Buffer.concat(bytes).toString())
    check(Array.isArray(data))
    const names: string[] = []
    for (const item of data) {
      const name = typeof item?.id === 'string' ? item.id.trim() : null
      if (validModel(name) && (!key || !name.includes(key))) names.push(name)
    }
    check(names.length)
    return [...new Set(names)].slice(0, 500)
  } catch {
    throw Error(denied)
  } finally {
    await reader.cancel().catch(() => {})
  }
}

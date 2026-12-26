import { urgentWindow, botName, type Letter, type Platform } from './social'
export const statusLabel = {
  all: '全部状态',
  pending: '待回复',
  soon: '即将到期',
  sent: '已回复',
  unknown: '待核实',
  reviewed: '已核实',
  expired: '已过期',
  draft: '有草稿',
  clearable: '可清理',
}
export interface Filters {
  platform: Platform | 'all'
  query: string
  status: keyof typeof statusLabel
  urgentFirst: boolean
  only?: string
}
export const defaults: Filters = { platform: 'all', query: '', status: 'all', urgentFirst: false }
export { urgentWindow }
export function expired(m: Letter, now: number) {
  return !!m.expired || (m.state === 'pending' && m.expiresAt !== undefined && m.expiresAt <= now)
}
export const pending = (m: Letter, now: number) => m.state === 'pending' && !expired(m, now)
export function soon(m: Letter, now: number) {
  return (
    m.platform === 'qq' && pending(m, now) && m.expiresAt !== undefined && m.expiresAt - now <= urgentWindow
  )
}
export function canClear(m: Letter) {
  return m.state === 'sent' || m.state === 'reviewed' || (m.state === 'pending' && !!m.expired)
}
export function conversation(a: Letter, b: Letter) {
  return (
    a.platform === b.platform &&
    a.demo === b.demo &&
    a.group === b.group &&
    a.peer === b.peer &&
    a.thread === b.thread
  )
}
function norm(s: string) {
  return s.normalize('NFKC').toLowerCase().trim()
}
export function resultList(
  letters: Letter[],
  filter: Filters,
  drafts: Record<string, string>,
  now: number,
) {
  const { only, platform, status } = filter
  const anchor = only && letters.find((m) => m.id === only)
  // A vanished anchor must not silently broaden a filter during bulk actions.
  if (only && !anchor) return []
  const q = norm(filter.query)
  const result = letters.filter((m) => {
    if ((platform !== 'all' && m.platform !== platform) || (anchor && !conversation(m, anchor)))
      return false
    if (status === 'expired' && !(m.state === 'pending' && expired(m, now))) return false
    if (status === 'clearable' && !canClear(m)) return false
    if (status === 'draft' && !(pending(m, now) && drafts[m.id]?.trim())) return false
    if ((status === 'soon' && !soon(m, now)) || (status === 'pending' && !pending(m, now))) return false
    if ((status === 'unknown' || status === 'sent' || status === 'reviewed') && m.state !== status)
      return false
    return (
      !q ||
      [m.author, m.peer, m.text, m.answer, m.attempt, m.thread, botName[m.platform]].some(
        (v) => v && norm(v).includes(q),
      )
    )
  })
  if (filter.urgentFirst) {
    const rank = (m: Letter) =>
      !pending(m, now) ? Number.MAX_VALUE : (m.expiresAt ?? Number.MAX_SAFE_INTEGER)
    result.sort((a, b) => rank(a) - rank(b))
  }
  return result
}
export function nextPending(list: Letter[], current: string, now: number) {
  const index = list.findIndex((m) => m.id === current)
  for (let i = 1; i <= list.length; i++) {
    const m = list[(index + i) % list.length]
    if (m.id !== current && pending(m, now) && !m.working) return m
  }
}
export function remaining(ms: number) {
  if (ms <= 0) return '已到期'
  if (ms <= 60000) return '剩 ' + Math.ceil(ms / 1000) + ' 秒'
  return '剩 ' + Math.ceil(ms / 60000) + ' 分钟'
}

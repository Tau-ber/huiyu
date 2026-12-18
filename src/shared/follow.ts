import type { State } from './api'
import { fixedReason } from './priority'
import type { Decision } from './recall'

export type Topic = { reply: string; id: string; depth: number }
export type UseDetail = {
  reply: string
  turns: number
  preferences: boolean
  count: number
  items: { id: string; kind: 'fixed' | 'matching' | 'carried' | 'all' | 'selected' }[]
}
export const linkLimit = 32

// Full-string allowlist. A new subject, a pasted quote, exclusions or a
// multi-clause message must not pull an earlier topic into a request.
export function followUp(query: string) {
  if (query.length > 48) return false
  const q = query
    .normalize('NFKC')
    .trim()
    .replace(/[.。!?！？，,、…]+$/u, '')
  return /^(?:那|那么|所以)?(?:继续(?:说|讲|聊|吧|呢)?|然后呢|后来呢|之后呢|上次呢|接下来呢|下一步呢?|怎么办呢?|怎么做呢?|为什么(?:呢|呀)?|再说一点|详细说说|展开说说|举个例子|换一个(?:试试|呢)?|再来一个|还有呢|还有吗|刚才那个呢|它呢|这个呢|那个呢|再讲讲|说下去|怎么继续|怎么开始|能举个例子吗)$/.test(
    q,
  )
}

export function followCandidate(s: State, query: string) {
  const ref = s.topic
  if (!ref || ref.depth >= 2 || s.limit === 0 || !s.bond.settings.selective || !followUp(query)) return
  const room = s.rooms.find((r) => r.id === s.room)
  const last = s.lines.at(-1)
  if (
    !room?.follow ||
    room.omitMemory ||
    s.people.find((p) => p.id === s.person)?.paused !== false ||
    last?.id !== ref.reply ||
    last.role !== 'assistant' ||
    last.status !== 'done'
  )
    return
  return ref
}

export type Explained = Decision & { carried?: boolean }
export function withTopic(s: State, query: string, rows: Decision[]): Explained[] {
  const ref = followCandidate(s, query)
  if (!ref || rows.some((r) => r.included && !fixedReason(r.memory, s.bond.settings))) return rows
  const i = rows.findIndex((x) => x.memory.id === ref.id)
  const row = rows[i]
  if (
    !row ||
    row.included ||
    !row.memory.enabled ||
    row.memory.pinned ||
    row.memory.category === '称呼' ||
    row.reason !== '没有匹配'
  )
    return rows
  const next: Explained[] = rows.slice()
  next.splice(i, 1)
  next.splice(
    rows.findIndex((x) => !x.included),
    0,
    { memory: row.memory, included: true, reason: '接续上一轮', carried: true },
  )
  return next
}

import type { Memory } from './api'

// Conservative local hints. Conflicting records are never retired without
// an explicit choice, and disabled records can always be re-enabled.
type Fact = Pick<Memory, 'text' | 'category'> & { id?: string }
export type PriorFact = Pick<Memory, 'id' | 'text' | 'category'>

function like(text: string) {
  const match = text
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .match(
      /^我(?:现在|已经|最近|很|最|比较)?(不再喜欢|不喜欢|讨厌|喜欢|偏爱)\s*(.{1,60}?)(?:了)?[。.!！\s]*$/u,
    )
  if (!match || /[，,；;？?]|但是|不过|而且/.test(match[2])) return
  return { target: match[2].replace(/\s+/g, ''), negative: /^(不|讨厌)/.test(match[1]) }
}

export function conflicts(fact: Fact, saved: Memory[]) {
  const value = like(fact.text)
  return saved.filter((m) => {
    if (!m.enabled || m.id === fact.id || m.category !== fact.category) return false
    if (m.category === '称呼') return true
    if (!value || m.category !== '喜好') return false
    const other = like(m.text)
    return other && other.target === value.target && value.negative !== other.negative
  })
}

export function priorFact({ id, text, category }: Memory): PriorFact {
  return { id, text, category }
}

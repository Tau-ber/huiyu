import type { Line, Memory } from './api'

// These local hints never edit the bytes presented for approval or sent to the model.
function folded(text: string) {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\p{Z}\s\p{Cf}]+/gu, '')
}

// Prefer a concrete value over the label of the fact. A label alone (e.g. a
// question about a project name) does not establish that the value is present.
const valuePrefix =
  /(?:称呼我为?|叫我|我叫|喊我|名叫|名字叫?|昵称|外号|小名|网名|代号|编号|账号|邮箱|电话|住址|地址|密码|暗号|住在|搬到|就读于|就职于|任职于|毕业于|来自|出生在|喜欢|偏爱|想学|正在学|讨厌|不能吃|不吃|过敏原|最爱|是|为|叫)(?:是|为|叫|做|作|在)?\s*[:：]?\s*([a-z0-9\p{Script=Han}]{2,})/gu
const common =
  /(?:我们|你们|他们|自己|一起|朋友|时候|现在|最近|以前|以后|当时|之前|之后|这次|那个|这个|非常|已经|每次|平时|一直|正在|经常|一般|每天|每周|每年|上周|本周|下周|上月|下月|周末|今天|明天|昨天|喜欢|偏爱|习惯|目标|计划|准备|希望|开始|完成|学习|工作|项目|公司|名字|称呼|地址|电话|记住|记得|我|你|他|她|的|吗|呢|了|是|在|与|和|想|请|把|就|会|从|到|对|为|叫|用|去|很|最|要|有|不|都|只|也|没|吃|喝|坐|看|听|买|读|学|而|给|于|能|让|被|个|还|得|更|着|过(?!敏|滤|程|期))/u

// Scan only the excluded fact for fragments, never tokenize the whole chat.
// Short common words on their own are too ambiguous. Keep quoted values,
// labels, Latin identifiers, numeric strings and distinctive Chinese phrases.
function clues(text: string) {
  const raw = text.normalize('NFKC').toLowerCase()
  const strong = new Set<string>()
  const short = new Set<string>()
  for (const m of raw.matchAll(/[“「『《"'【]([^”」』》"'】\n]{2,48})[”」』》"'】]/gu)) {
    const term = folded(m[1])
    if (term.length >= 2) strong.add(term)
  }
  for (const m of raw.matchAll(valuePrefix)) {
    const value = m[1].split(
      /(?:因为|所以|但是|后来|的|了|并|而且|还|也|和|以后|之前|之后|每天|每周)/u,
      1,
    )[0]
    if (value.length >= 2) strong.add(value)
  }
  for (const word of raw.match(/[a-z][a-z0-9]{2,}|\d{3,}/g) ?? []) {
    if (!['com', 'net', 'org', 'www', 'http', 'https', 'the', 'and', 'for', 'with', 'that'].includes(word))
      strong.add(word)
  }
  for (const phrase of raw.match(/\p{Script=Han}+/gu) ?? []) {
    for (const part of phrase.split(common)) {
      if (part.length === 2) short.add(part)
      // Keep contiguous fragments, not arbitrary combinations across words.
      for (let i = 0; i + 3 <= part.length; i++) strong.add(part.slice(i, i + 3))
    }
  }
  return { strong, short }
}

type Input = { memories: Memory[]; history: Line[]; system: string }
export type Overlap = {
  hits: Map<string, ('user' | 'assistant')[]>
  question: boolean
  system: boolean
  incomplete: boolean
}

// Only compare explicitly omitted entries from this preview. Never load unrelated
// conversations or inactive memories. A bounded scan must announce any truncation.
export function overlaps(preview: { memories: Memory[]; text: string }, outgoing: Input): Overlap {
  const hits: Overlap['hits'] = new Map()
  const result = { hits, question: false, system: false, incomplete: false }
  if (preview.memories.length === outgoing.memories.length) return result
  const included = new Set(outgoing.memories.map((m) => m.id))
  const source = new Set<string>()
  const phrases = new Set<string>()
  const fragments = new Set<string>()
  const groups: Set<string>[] = []
  let clueBudget = 32_000
  for (const m of preview.memories) {
    if (included.has(m.id)) continue
    if (m.source) source.add(m.source.line)
    const full = folded(m.text)
    if (full) phrases.add(full)
    clueBudget -= m.text.length
    if (clueBudget < 0) {
      result.incomplete = true
      continue
    }
    const { strong, short } = clues(m.text)
    for (const term of strong) fragments.add(term)
    if (short.size > 1) groups.push(short)
  }
  let remaining = 32_000_000
  function matches(text: string) {
    if (remaining < 0 || !phrases.size) return false
    const haystack = folded(text)
    const found = (keys: Set<string>, required: number) => {
      for (const key of keys) {
        if (key.length > haystack.length) continue
        remaining -= haystack.length
        if (remaining < 0) {
          result.incomplete = true
          return false
        }
        if (haystack.includes(key) && --required === 0) return true
      }
      return false
    }
    return found(phrases, 1) || found(fragments, 1) || groups.some((group) => found(group, 2))
  }
  result.question = matches(preview.text)
  result.system = matches(outgoing.system)
  outgoing.history.forEach((line, i, lines) => {
    if (!source.has(line.id) && !matches(line.content)) return
    const turn = lines[i - (i % 2)].id
    hits.set(turn, [...(hits.get(turn) ?? []), line.role])
  })
  return result
}

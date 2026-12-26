import { pending, soon } from './inbox'
import { botName, type Letter, type Platform } from './social'

export const mailTags = {
  all: '全部待办',
  draft: '有草稿',
  soon: '即将到期',
  unknown: '待核实',
}
export type MailFilter = { platform: Platform | 'all'; tag: keyof typeof mailTags; query: string }
export const allMail: MailFilter = { platform: 'all', tag: 'all', query: '' }

// Deliberately exclude attempted replies, draft bodies, connection data and
// history. A dial selection can only describe a letter already in the inbox.
export type MailIdentity = Pick<
  Letter,
  'id' | 'platform' | 'demo' | 'author' | 'peer' | 'thread' | 'group' | 'text' | 'at' | 'expiresAt'
>
export type MailItem = MailIdentity &
  Pick<Letter, 'arrival'> & { unknown: boolean; draft: boolean; soon: boolean }

function normalize(s: string) {
  return s.normalize('NFKC').toLowerCase().trim()
}

export function mailItems(letters: Letter[], drafts: Record<string, string>, now: number) {
  const items: MailItem[] = []
  for (const m of letters) {
    const unknown = m.state === 'unknown'
    if ((!unknown && !pending(m, now)) || m.working) continue
    const { id, platform, demo, author, peer, thread, group, text, at, expiresAt } = m
    items.push({
      id,
      ...(m.arrival !== undefined && { arrival: m.arrival }),
      platform,
      demo,
      author,
      peer,
      thread,
      group,
      text,
      at,
      expiresAt,
      unknown,
      draft: !unknown && !!drafts[id]?.trim(),
      soon: soon(m, now),
    })
  }
  return items
}

export function mailChoices(items: MailItem[], filter: MailFilter) {
  const query = normalize(filter.query)
  const counts = { all: 0, draft: 0, soon: 0, unknown: 0 }
  const rows: MailItem[] = []
  for (const item of items) {
    const { platform, author, peer, thread, text, unknown } = item
    if (filter.platform !== 'all' && platform !== filter.platform) continue
    if (
      query &&
      ![author, peer, thread, botName[platform], text].some((v) => v && normalize(v).includes(query))
    )
      continue
    counts.all++
    if (item.draft) counts.draft++
    if (item.soon) counts.soon++
    if (unknown) counts.unknown++
    if (filter.tag === 'all' || item[filter.tag]) rows.push(item)
  }
  // Preserve arrival order within each equal-priority group. Never sort the
  // shared inbox in place; the underlying reader has its own ordering.
  const rank = (m: MailItem) => (m.soon ? 0 : m.unknown ? 1 : m.draft ? 2 : 3)
  rows.sort((a, b) => rank(a) - rank(b) || (a.soon && b.soon ? a.expiresAt! - b.expiresAt! : 0))
  return { rows, counts }
}

// Stable under reordering, new mail, newly urgent status and edits to drafts.
// A removed, replaced, expired or reclassified letter requires a new choice.
export function sameIdentity(a: MailIdentity, b: MailIdentity) {
  return (
    a.id === b.id &&
    a.platform === b.platform &&
    a.demo === b.demo &&
    a.at === b.at &&
    a.author === b.author &&
    a.peer === b.peer &&
    a.thread === b.thread &&
    a.group === b.group &&
    a.text === b.text &&
    a.expiresAt === b.expiresAt
  )
}

// The shelf lives in the current window only. List markers and the editor must
// agree on the owner even if an inbox refresh reuses an id for another letter.
export type ReplyDrafts = Record<string, { owner: MailIdentity; value: string }>

export function visibleDrafts(letters: Letter[], saved: ReplyDrafts, now: number) {
  const drafts: Record<string, string> = {}
  for (const m of letters) {
    const entry = saved[m.id]
    if (entry?.value && pending(m, now) && sameIdentity(entry.owner, m)) drafts[m.id] = entry.value
  }
  return drafts
}

export function sameMail(a: MailItem, b: MailItem) {
  return a.unknown === b.unknown && sameIdentity(a, b)
}

// A dial reply belongs to one letter, even when new mail reorders the list.
// Re-evaluate both timestamps on confirmation, including after a laptop wakes.
export function sameReply(original: Letter, current: Letter | undefined, now: number) {
  return (
    !!current &&
    !original.working &&
    !current.working &&
    pending(original, now) &&
    pending(current, now) &&
    sameIdentity(original, current)
  )
}

export function replyRecipient(m: Letter) {
  return [
    botName[m.platform],
    m.demo && '本地模拟',
    m.group ? '群聊 ' + m.peer : '私聊',
    m.author,
    !m.group && m.peer !== m.author && m.peer,
    m.thread && '话题 ' + m.thread,
    m.arrival !== undefined && '#' + m.arrival,
  ]
    .filter(Boolean)
    .join(' · ')
}

export function stepMail(rows: MailItem[], last: MailItem | null, delta: -1 | 1) {
  if (!rows.length) return null
  const index = last ? rows.findIndex((m) => sameMail(m, last)) : -1
  if (index < 0) return rows[delta > 0 ? 0 : rows.length - 1]
  return rows[(index + delta + rows.length) % rows.length]
}

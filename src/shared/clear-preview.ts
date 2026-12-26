import { canClear, resultList, type Filters } from './inbox'
import { sameIdentity } from './mail-dial'
import { inboxLimit, type Inbox, type Letter, type Platform } from './social'

// Ignore traffic counters. A different account or connection is a different context.
function connection(box: Inbox, platform: Platform) {
  const link = box.links.find((l) => l.platform === platform)
  return link && { phase: link.phase, account: link.account, start: link.stats?.startedAt }
}

function sameConnection(initial: ReturnType<typeof connection>, current: ReturnType<typeof connection>) {
  return (
    !!initial &&
    !!current &&
    initial.phase === current.phase &&
    initial.account === current.account &&
    initial.start === current.start
  )
}

function sameRecord(m: Letter, current: Letter) {
  return (
    sameIdentity(m, current) &&
    current.state === m.state &&
    current.working === m.working &&
    current.expired === m.expired &&
    current.answer === m.answer &&
    current.attempt === m.attempt &&
    current.attemptedAt === m.attemptedAt &&
    current.outcome === m.outcome &&
    current.reviewedAt === m.reviewedAt
  )
}

// Unlike batch cleanup, explicitly deleting one letter can also retire an
// unsent draft or an uncertain attempt. Both must match what was shown.
export function discardPreview(box: Inbox, m: Letter, draft: string) {
  return { letter: { ...m }, link: connection(box, m.platform), draft }
}
export type DiscardPreview = ReturnType<typeof discardPreview>

export function canConfirmDiscard(preview: DiscardPreview, box: Inbox, draft: string) {
  const { letter, link } = preview
  const rows = box.letters.filter((m) => m.id === letter.id)
  return (
    letter.state !== 'sending' &&
    draft === preview.draft &&
    rows.length === 1 &&
    sameRecord(letter, rows[0]) &&
    sameConnection(link, connection(box, letter.platform))
  )
}

export function clearPreview(box: Inbox, filter: Filters, letters: Letter[]) {
  const anchor = filter.only ? box.letters.find((m) => m.id === filter.only) : undefined
  const platforms = new Set(letters.map((m) => m.platform))
  return {
    filter: { ...filter },
    anchor: anchor && { ...anchor },
    letters: letters.map((m) => ({ ...m })),
    links: Array.from(platforms, (p) => [p, connection(box, p)] as const),
  }
}

export type ClearPreview = ReturnType<typeof clearPreview>

// The original subset must still match. Unrelated arrivals and newly handled
// letters do not belong to this preview, even if they match the same filter.
export function canConfirmClear(
  preview: ClearPreview,
  box: Inbox,
  filter: Filters,
  blocked: ReadonlySet<string>,
) {
  const { letters, filter: before, anchor } = preview
  if (
    !letters.length ||
    letters.length > inboxLimit ||
    before.only !== filter.only ||
    before.platform !== filter.platform ||
    before.query !== filter.query ||
    before.status !== filter.status ||
    before.urgentFirst !== filter.urgentFirst
  )
    return false
  for (const [platform, initial] of preview.links) {
    if (!sameConnection(initial, connection(box, platform))) return false
  }
  const rows = new Map(box.letters.map((m) => [m.id, m]))
  if (rows.size !== box.letters.length) return false
  // Clearable rows never match draft or pending filters.
  const inScope = new Set(resultList(box.letters, filter, {}, Date.now()))
  if (before.only) {
    const current = rows.get(before.only)
    if (!anchor || !current || blocked.has(before.only) || !sameIdentity(anchor, current)) return false
  }
  for (const m of letters) {
    const current = rows.get(m.id)
    if (
      !current ||
      !inScope.has(current) ||
      blocked.has(m.id) ||
      !canClear(current) ||
      current.working ||
      !sameRecord(m, current)
    )
      return false
    rows.delete(m.id)
  }
  return true
}

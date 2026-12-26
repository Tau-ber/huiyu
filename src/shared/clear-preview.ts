import { canClear, resultList, type Filters } from './inbox'
import { sameIdentity } from './mail-dial'
import { inboxLimit, type Inbox, type Letter, type Platform } from './social'

// Ignore traffic counters. A different account or connection is a different context.
function connection(box: Inbox, platform: Platform) {
  const link = box.links.find((l) => l.platform === platform)
  return link && { phase: link.phase, account: link.account, start: link.stats?.startedAt }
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
    const link = connection(box, platform)
    if (
      !initial ||
      !link ||
      initial.phase !== link.phase ||
      initial.account !== link.account ||
      initial.start !== link.start
    )
      return false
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
      !sameIdentity(m, current) ||
      current.state !== m.state ||
      current.expired !== m.expired ||
      current.answer !== m.answer ||
      current.attempt !== m.attempt ||
      current.attemptedAt !== m.attemptedAt ||
      current.outcome !== m.outcome ||
      current.reviewedAt !== m.reviewedAt
    )
      return false
    rows.delete(m.id)
  }
  return true
}

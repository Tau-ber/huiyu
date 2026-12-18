import { inboxLimit, platforms, type Inbox, type Letter, type Platform } from './social'
import { canClear, defaults, pending, resultList, type Filters } from './inbox'

export const views = ['pending', 'soon', 'draft', 'unknown', 'clearable'] as const
export type View = (typeof views)[number]

export function backlogFilter(platform: Platform, status: View): Filters {
  return { ...defaults, platform, status, urgentFirst: status === 'soon' }
}

// Never trim a draft here. Even whitespace-only work is protected from bulk removal.
export function removable(m: Letter, drafts: Record<string, string>, now: number) {
  return pending(m, now) && !m.working && !m.attempt && !drafts[m.id]
}

export function backlog(box: Inbox, drafts: Record<string, string>, now: number) {
  const { letters } = box
  const free = Math.max(0, inboxLimit - letters.length)
  const clearable = letters.filter(canClear).length
  // Use the inbox's existing filters so each number opens exactly those messages.
  const rows = platforms.map((platform) => ({
    platform,
    cells: views.map((status) => {
      const filter = backlogFilter(platform, status)
      const matches = resultList(letters, filter, drafts, now)
      return { filter, status, count: matches.length, first: matches[0] }
    }),
  }))
  // Snapshots are newest first. Ties within the same millisecond keep arrival order.
  const waiting = letters
    .filter((m) => pending(m, now) && !m.working)
    .reverse()
    .sort((a, b) => a.at - b.at)
  const expiring = waiting
    .filter((m) => m.expiresAt !== undefined)
    .sort((a, b) => a.expiresAt! - b.expiresAt!)
  const candidates = waiting.filter((m) => removable(m, drafts, now))
  return {
    free,
    clearable,
    rows,
    oldest: waiting[0],
    earliest: expiring[0],
    demo: candidates.filter((m) => m.demo),
    live: candidates.filter((m) => !m.demo),
  }
}

// A confirmation remains tied to the exact inbox revision and chosen IDs.
// Neither a new arrival nor a newly unlocked item is ever added implicitly.
export function canConfirmRemoval(
  box: Inbox,
  drafts: Record<string, string>,
  now: number,
  selection: { ids: string[]; version: number; demo: boolean },
) {
  const { ids, version, demo } = selection
  if (box.version !== version || !ids.length || ids.length > inboxLimit || new Set(ids).size !== ids.length)
    return false
  const valid = new Set(
    box.letters.filter((m) => m.demo === demo && removable(m, drafts, now)).map((m) => m.id),
  )
  return Array.from(ids).every((id) => valid.has(id))
}

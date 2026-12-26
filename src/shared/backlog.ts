import {
  inboxLimit,
  matchesRemovalVersion,
  platforms,
  type Inbox,
  type Letter,
  type Platform,
} from './social'
import { canClear, defaults, pending, resultList, type Filters } from './inbox'
import { sameIdentity } from './mail-dial'

export const views = ['pending', 'soon', 'draft', 'unknown', 'clearable'] as const
export type View = (typeof views)[number]

export function backlogFilter(platform: Platform, status: View): Filters {
  return { ...defaults, platform, status, urgentFirst: status === 'soon' }
}

// Never trim a draft here. Even whitespace-only work is protected from bulk removal.
export function removable(m: Letter, drafts: Record<string, string>, now: number) {
  return pending(m, now) && !m.working && !m.attempt && !drafts[m.id]
}

// An ambiguous local ID cannot be addressed safely by the removal command.
function eligible(box: Inbox, drafts: Record<string, string>, now: number, blocked?: ReadonlySet<string>) {
  const counts = new Map<string, number>()
  for (const m of box.letters) counts.set(m.id, (counts.get(m.id) ?? 0) + 1)
  return box.letters.filter(
    (m) =>
      counts.get(m.id) === 1 &&
      !blocked?.has(m.id) &&
      removable(m, drafts, now) &&
      box.links.some((link) => link.platform === m.platform && link.phase === (m.demo ? 'demo' : 'online')),
  )
}

export function backlog(
  box: Inbox,
  drafts: Record<string, string>,
  now: number,
  blocked?: ReadonlySet<string>,
) {
  const { letters } = box
  const free = Math.max(0, inboxLimit - letters.length)
  const handled = letters.filter(canClear)
  const clearable = handled.length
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
  const allowed = new Set(eligible(box, drafts, now, blocked))
  const candidates = waiting.filter((m) => allowed.has(m))
  return {
    free,
    clearable,
    // The hub replaces the oldest eligible row, regardless of filter or deadline.
    replacements: free ? [] : handled.slice(-3).reverse(),
    rows,
    oldest: waiting[0],
    earliest: expiring[0],
    demo: candidates.filter((m) => m.demo),
    live: candidates.filter((m) => !m.demo),
  }
}

export type RemovalReview = { version: number; demo: boolean; letters: Letter[] }

// Derive the IDs to send from the very same rows shown on the review screen.
export function canConfirmRemoval(
  box: Inbox,
  drafts: Record<string, string>,
  now: number,
  selection: RemovalReview,
  blocked?: ReadonlySet<string>,
) {
  const { letters, version, demo } = selection
  if (
    !matchesRemovalVersion(version, box.version, box.removalVersion) ||
    !letters.length ||
    letters.length > inboxLimit
  )
    return false
  const valid = new Map(eligible(box, drafts, now, blocked).map((m) => [m.id, m]))
  for (const original of letters) {
    const current = original && valid.get(original.id)
    if (!current || current.demo !== demo || !sameIdentity(original, current)) return false
    valid.delete(current.id)
  }
  return true
}

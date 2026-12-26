export const platforms = ['qq', 'weixin', 'telegram'] as const
export type Platform = (typeof platforms)[number]
export const botName = { qq: 'QQ', weixin: '微信', telegram: 'Telegram' }
export const sampleActors = ['小禾', '阿远', '小唐'] as const
export const socialLimit = 1600
export const draftTones = {
  natural: '跟随角色',
  short: '简短',
  warm: '体贴',
  ask: '先问一句',
} as const
export type DraftTone = keyof typeof draftTones
export const inboxLimit = 60
export const urgentWindow = 600_000
export const reviewOutcomes = { seen: '看到回复', missing: '暂未看到' } as const
export type ReviewOutcome = keyof typeof reviewOutcomes
export interface LinkStats {
  startedAt: number
  readyAt?: number
  lastReceivedAt?: number
  lastSentAt?: number
  failedAt?: number
  received: number
  sent: number
  discarded: number
  replayed: number
}
export interface LinkView {
  stats?: LinkStats
  platform: Platform
  phase: 'off' | 'connecting' | 'online' | 'error' | 'demo'
  status: string
  saved: 'session' | 'saved' | 'none' | 'unavailable'
  account?: string
  qr?: string
  pin?: 'ask' | 'retry'
  step?: string
}
export interface Letter {
  id: string
  // In-memory display order only. No platform identifier or persistent counter.
  arrival?: number
  at: number
  platform: Platform
  demo: boolean
  author: string
  peer: string
  thread?: string
  group: boolean
  text: string
  state: 'pending' | 'sending' | 'sent' | 'unknown' | 'reviewed'
  answer?: string
  // Attempts remain separate from acknowledged replies, even after manual review.
  attempt?: string
  attemptedAt?: number
  outcome?: ReviewOutcome
  reviewedAt?: number
  working?: boolean
  expired?: boolean
  expiresAt?: number
}
// A reconnect preview must be refreshed if an uncertain reply has been
// reviewed since that preview opened. All other rows are immutable after loss.
export function replacementId(m: Letter) {
  return m.state === 'reviewed' ? m.id + '/' + m.outcome : m.id
}
// Only ignored deliveries and replay counters may advance between these versions.
// This exception is specific to the reviewed batch of unanswered letters.
export function matchesRemovalVersion(selected: number, current: number, lastChange = current) {
  return Number.isSafeInteger(selected) && lastChange <= selected && selected <= current
}
export interface Inbox {
  version: number
  removalVersion?: number
  capacity?: { rejected: number; replaced: number }
  links: LinkView[]
  letters: Letter[]
  discarded: number
  discardedByPlatform?: Record<Platform, number>
  replayed: number
}
export interface ReviewBot {
  token: string
  kind: 'draft' | 'send'
  title: string
  body: string
  detail: string
}
export type SocialCommand =
  | { op: 'read' }
  | { op: 'clearDone'; ids: string[]; version: number }
  | { op: 'discardPending'; ids: string[]; version: number }
  | { op: 'demoDrop' | 'disconnect' | 'forget'; platform: Platform }
  | { op: 'demo' | 'restore'; platform: Platform; replaceIds?: string[] }
  | {
      op: 'example'
      platform: Platform
      text: string
      group?: boolean
      actor?: (typeof sampleActors)[number]
    }
  | {
      op: 'connect'
      platform: Platform
      id?: string
      secret?: string
      remember: boolean
      replaceIds?: string[]
    }
  | { op: 'pin'; platform: 'weixin'; step: string; code: string }
  | { op: 'discard'; id: string; version: number }
  | { op: 'cancel'; id: string }
  | { op: 'draft'; id: string; history: boolean; local: boolean; tone?: DraftTone }
  | { op: 'reply'; id: string; text: string; simulateUnknown?: boolean }
  | { op: 'reviewReply'; id: string; checked: true; outcome: ReviewOutcome }
  | { op: 'confirm'; id: string; token: string }
export interface SocialResult {
  inbox: Inbox
  review?: ReviewBot
  draft?: string
  error?: string
}
export type PlatformCount = {
  pending: number
  unknown: number
  urgent: number
  discarded: number
  errors: number
  online: number
  demo: number
}
export type ReminderChanges = Record<Platform, Record<'soon' | 'pending' | 'unknown', number>>
export type SocialCount = {
  changes?: ReminderChanges
  pending: number
  online: number
  demo: number
  version: number
  urgent?: number
  unknown?: number
  errors?: number
  full?: boolean
  discarded?: number
  byPlatform?: Record<Platform, PlatformCount>
}

// The badge and the initial read use the same arithmetic. The main process
// does not have to fetch a credential status or clone the inbox to update it.
type CountsInput = Pick<Inbox, 'letters' | 'version' | 'discarded' | 'discardedByPlatform'> & {
  links: { phase: LinkView['phase']; platform?: Platform }[]
}
export function socialCount(
  { version, letters, links, discarded, discardedByPlatform }: CountsInput,
  now = Date.now(),
): SocialCount {
  const empty = (p: Platform): PlatformCount => ({
    pending: 0,
    unknown: 0,
    urgent: 0,
    errors: 0,
    online: 0,
    demo: 0,
    discarded: discardedByPlatform?.[p] ?? 0,
  })
  const byPlatform = { qq: empty('qq'), weixin: empty('weixin'), telegram: empty('telegram') }
  for (const { platform, phase } of links) {
    if (!platform) continue
    const row = byPlatform[platform]
    if (phase === 'error') row.errors++
    if (phase === 'online') row.online++
    if (phase === 'demo') row.demo++
  }
  let pending = 0,
    urgent = 0,
    unknown = 0
  let full = letters.length >= inboxLimit
  for (const m of letters) {
    const counts = byPlatform[m.platform]
    if (m.state === 'unknown') {
      unknown++
      counts.unknown++
    }
    if (m.state === 'sent' || m.state === 'reviewed') full = false
    if (m.state !== 'pending') continue
    if (m.expired || (m.expiresAt !== undefined && m.expiresAt <= now)) {
      full = false
      continue
    }
    pending++
    counts.pending++
    if (m.platform === 'qq' && m.expiresAt !== undefined && m.expiresAt - now <= urgentWindow) {
      urgent++
      counts.urgent++
    }
  }
  return {
    version,
    pending,
    urgent,
    unknown,
    full,
    discarded,
    online: links.filter((l) => l.phase === 'online').length,
    demo: links.filter((l) => l.phase === 'demo').length,
    errors: links.filter((l) => l.phase === 'error').length,
    byPlatform,
  }
}

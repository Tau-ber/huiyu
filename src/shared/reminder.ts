import { socialCount, botName, platforms, type Platform, type Inbox, type SocialCount } from './social'
export type Destination = 'all' | 'unknown' | 'soon' | 'pending' | 'errors' | 'full' | 'discarded'
type Notice = { kind: Exclude<Destination, 'all'>; label: string; action: string; platform?: Platform }

export function noticeKey({ kind, platform, label }: Notice, { changes }: SocialCount) {
  if (kind === 'full' && changes) {
    return (
      label +
      '/' +
      (platform ? [platform] : platforms)
        .map((p) => changes[p].pending + ':' + changes[p].unknown)
        .join('/')
    )
  }
  if (!changes || (kind !== 'soon' && kind !== 'pending' && kind !== 'unknown')) return label
  const scopes = platform ? [platform] : platforms
  return label + '/' + scopes.map((p) => changes[p][kind]).join('/')
}

// Only counters are delivered to the home screen, even if the inbox contains
// private message text. Dismissing one issue must not hide other categories.
export function reminders(c: SocialCount) {
  const list: Notice[] = []
  const demo = c.demo > 0 && c.online === 0 ? '本地模拟 · ' : ''
  if (c.unknown) list.push({ kind: 'unknown', label: c.unknown + ' 条回复待核实', action: '去核实' })
  if (c.urgent)
    list.push({ kind: 'soon', label: demo + c.urgent + ' 条 QQ 来信即将到期', action: '优先处理' })
  if (c.full) list.push({ kind: 'full', label: '收件箱已满，新来信可能被忽略', action: '处理来信' })
  if (c.errors) list.push({ kind: 'errors', label: c.errors + ' 个社交平台连接中断', action: '查看诊断' })
  if (c.discarded)
    list.push({ kind: 'discarded', label: '本次运行已忽略 ' + c.discarded + ' 次投递', action: '查看诊断' })
  if (c.pending && !c.urgent && !c.full)
    list.push({ kind: 'pending', label: demo + c.pending + ' 条社交消息待回复', action: '打开收件箱' })
  return list
}

export type QuietUntil = number | 'session' | null
export const periods = [15, 60, 'session'] as const
export type Period = (typeof periods)[number]
export function quietUntil(period: Period, now: number): QuietUntil {
  return period === 'session' ? period : now + period * 60000
}

// Re-evaluate the absolute deadline on wake or a clock adjustment. No ticking
// is necessary for a session mute or when reminders are enabled.
export function quietDelay(until: QuietUntil, now: number) {
  return typeof until === 'number' ? Math.min(60000, Math.max(0, until - now)) : null
}
export function quietLabel(until: QuietUntil) {
  if (until === null) return '提醒已开启'
  if (until === 'session') return '免打扰至退出应用'
  return '免打扰至 ' + new Date(until).toLocaleTimeString('zh-CN', { hour12: false })
}

export type QuietScope = 'all' | Platform
export type QuietTimes = Record<QuietScope, QuietUntil>
export const quietScopes: QuietScope[] = ['all', ...platforms]
export const unmuted: QuietTimes = { all: null, qq: null, weixin: null, telegram: null }

// The global timer layers over the individual timers. Ending either layer
// must not extend, cancel or restart the other deadlines.
export function due(times: QuietTimes, now: number) {
  let next = times
  for (const p of quietScopes) {
    const until = times[p]
    if (typeof until === 'number' && until <= now) next = { ...next, [p]: null }
  }
  return next
}
export function nextDelay(times: QuietTimes, now: number) {
  const delays = quietScopes.map((p) => quietDelay(times[p], now)).filter((n) => n !== null)
  return delays.length ? Math.min(...delays) : null
}
export function homeReminders(original: SocialCount, times: QuietTimes) {
  const enabled = times.all === null ? platforms.filter((p) => times[p] === null) : []
  if (enabled.length === platforms.length)
    return { count: original, active: reminders(original), paused: false, partial: false }
  const count = {
    pending: 0,
    unknown: 0,
    urgent: 0,
    errors: 0,
    discarded: 0,
    online: 0,
    demo: 0,
    full: false,
    version: original.version,
  }
  const active: Notice[] = []
  if (!enabled.length || !original.byPlatform) return { count, active, paused: true, partial: false }
  // A partially muted badge is a sum of enabled platforms. Action buttons
  // always target one visible platform, even if a muted inbox row is newer.
  for (const p of enabled) {
    const row = original.byPlatform[p]
    count.pending += row.pending
    count.unknown += row.unknown
    count.urgent += row.urgent
    count.discarded += row.discarded
    count.errors += row.errors
    count.demo += row.demo
    count.online += row.online
    if (row.pending || row.unknown) count.full = !!original.full
  }
  for (const item of reminders(count)) {
    const { kind } = item
    for (const p of enabled) {
      const row = original.byPlatform[p]
      const prefix = (row.demo ? '本地模拟 · ' : '') + botName[p]
      let label = ''
      if (kind === 'unknown' && row.unknown) label = prefix + ' · ' + row.unknown + ' 条回复待核实'
      if (kind === 'soon' && row.urgent) label = prefix + ' · ' + row.urgent + ' 条来信即将到期'
      if (kind === 'full' && (row.pending || row.unknown))
        label = '收件箱已满，请处理 ' + botName[p] + ' 来信'
      if (kind === 'errors' && row.errors) label = botName[p] + ' 连接中断'
      if (kind === 'discarded' && row.discarded)
        label = botName[p] + ' · 本次运行已忽略 ' + row.discarded + ' 次投递'
      if (kind === 'pending' && row.pending) label = prefix + ' · ' + row.pending + ' 条来信待回复'
      if (label) active.push({ ...item, platform: p, label })
    }
  }
  return { count, active, paused: false, partial: true }
}

// Freeze only the displayed notice and its scope, never a sender or message.
// A wake or a change to a muted platform need not invalidate this target.
export type NoticeTarget = { key: string; version: number; times: QuietTimes }
// A delayed badge and a delayed inbox can agree on an old version after wake.
// Check pending too: two messages can expire as two others become urgent.
export function noticeTimeChanged(fresh: SocialCount, box: Inbox, now: number) {
  const live = socialCount(box, now)
  return live.pending !== fresh.pending || live.urgent !== fresh.urgent
}

export function matchesNotice(target: NoticeTarget, fresh: SocialCount, box: Inbox, now: number) {
  if (fresh.version < target.version || fresh.version !== box.version || !fresh.changes) return false
  const times = due(target.times, now)
  const live = socialCount(box, now)
  const current = homeReminders(live, times)
  return current.active.some((item) => {
    if (noticeKey(item, fresh) !== target.key) return false
    // Two QQ letters can trade places in the urgent window in transit.
    // A still identical urgent count must not mask one expired pending row.
    return item.kind !== 'soon' || fresh.byPlatform?.qq.pending === live.byPlatform?.qq.pending
  })
}

// Keep only category flags and counts. Never pass through an account, status
// string, original letter, draft, or reply in a reminder.
export function platformReminders(box: Inbox, now: number) {
  const counts = socialCount(box, now).byPlatform!
  return box.links.flatMap((link) => {
    const { pending, unknown, urgent, errors } = counts[link.platform]
    const discarded = box.discardedByPlatform?.[link.platform] ?? link.stats?.discarded ?? 0
    if (!(pending || unknown || errors || discarded)) return []
    return [
      {
        platform: link.platform,
        demo: link.phase === 'demo' || (link.phase === 'error' && link.status.startsWith('模拟连接已中断')),
        pending,
        unknown,
        urgent,
        interrupted: !!errors,
        discarded,
      },
    ]
  })
}

import type { Letter, ReminderChanges, SocialCount } from '../../shared/social'
import { pending, soon } from '../../shared/inbox'

// A notice can change owners without changing its label or count. Compare
// membership only in this hub. Send numeric revisions, never the IDs.
export function reminderChanges() {
  const previous = new Map<string, { ids: string[]; revision: number }>()
  return (letters: Letter[], now: number, version: number): ReminderChanges => {
    const forPlatform = (p: Letter['platform']) => {
      const rows = letters.filter((m) => m.platform === p)
      function revision(kind: string, include: (m: Letter) => boolean) {
        const key = p + '/' + kind
        const ids = rows.filter(include).map((m) => m.id)
        const last = previous.get(key)
        if (last && last.ids.length === ids.length && last.ids.every((id, i) => id === ids[i]))
          return last.revision
        previous.set(key, { ids, revision: version })
        return version
      }
      return {
        soon: revision('soon', (m) => soon(m, now)),
        pending: revision('pending', (m) => pending(m, now)),
        unknown: revision('unknown', (m) => m.state === 'unknown'),
      }
    }
    return { qq: forPlatform('qq'), weixin: forPlatform('weixin'), telegram: forPlatform('telegram') }
  }
}

// Only badge counts and revisions cross the window boundary. The authoritative
// inbox is always read from the hub. Never queue one window event per packet.
export function inboxUpdates(deliver: (count: SocialCount) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let latest: SocialCount | undefined
  return {
    push(count: SocialCount) {
      latest = count
      if (timer) return
      timer = setTimeout(() => {
        timer = undefined
        const current = latest
        latest = undefined
        if (current) deliver(current)
      }, 40)
    },
    close() {
      clearTimeout(timer)
      timer = undefined
      latest = undefined
    },
  }
}

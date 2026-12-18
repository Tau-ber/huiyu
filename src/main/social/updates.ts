import type { SocialCount } from '../../shared/social'

// Only badge counts and a revision cross the window boundary. The authoritative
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

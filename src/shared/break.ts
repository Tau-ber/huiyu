const period = 120 * 60_000
const idle = 15 * 60_000
export type BreakEvent = 'start' | 'activity' | 'tick' | 'dismiss'

// An in-memory clock, shared by the companion conversations in one window.
// It receives time and presence only, never keystrokes, text or user identifiers.
export class CompanionTime {
  private checked = 0
  private lastUse?: number
  private running = false
  private duration = 0
  private dismissed = 0

  update(now: number, present: boolean, event: BreakEvent = 'tick') {
    if (now < this.checked || (this.lastUse !== undefined && now - this.lastUse >= idle)) {
      this.duration = this.dismissed = 0
      this.lastUse = undefined
    } else if (this.running) {
      this.duration += now - this.checked
    }
    this.checked = now
    if (event === 'start' || (event === 'activity' && present && this.lastUse !== undefined))
      this.lastUse = now
    this.running = present && this.lastUse !== undefined

    const milestone = Math.floor(this.duration / period)
    if (event === 'dismiss') this.dismissed = milestone
    return {
      hours: present && milestone > this.dismissed ? milestone * 2 : 0,
      delay:
        this.lastUse === undefined
          ? undefined
          : Math.min(
              this.lastUse + idle - now,
              this.running ? period - (this.duration % period) : Infinity,
            ),
    }
  }
}

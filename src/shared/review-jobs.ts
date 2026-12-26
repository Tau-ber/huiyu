import type { Inbox, Letter, ReviewOutcome } from './social'

type Owner = Pick<Letter, 'id' | 'platform' | 'attemptedAt' | 'state'>
type Job = Pick<Owner, 'platform' | 'attemptedAt'> & { status: ReviewOutcome | 'failed' }

// Keep only a transient reference to the attempt. No peer, text or error payload.
export class ReviewJobs {
  private jobs = new Map<string, Job>()
  private version = -1

  status(m: Owner) {
    const job = this.jobs.get(m.id)
    if (m.state === 'unknown' && job && job.platform === m.platform && job.attemptedAt === m.attemptedAt)
      return job.status
  }

  label(m: Owner) {
    const status = this.status(m)
    return status === 'failed' ? '保存失败' : status ? '保存中' : '待核实'
  }

  // Used on explicit entry only. Never redirect an already open letter.
  first<T extends { id: string }>(rows: T[]) {
    return (
      rows.find((m) => {
        const job = this.jobs.get(m.id)
        return !job || job.status === 'failed'
      }) ?? rows[0]
    )
  }

  observe({ letters, version }: Pick<Inbox, 'letters' | 'version'>) {
    // A save from a closed mailbox may return after its replacement was read.
    if (version < this.version) return false
    this.version = version
    const size = this.jobs.size
    for (const id of this.jobs.keys()) {
      const row = letters.find((m) => m.id === id)
      if (!row || !this.status(row)) this.jobs.delete(id)
    }
    return size !== this.jobs.size
  }

  begin(m: Owner, choice: ReviewOutcome) {
    const { id, platform, attemptedAt } = m
    const previous = this.status(m)
    if (m.state !== 'unknown' || (previous && previous !== 'failed')) return
    const job: Job = { platform, attemptedAt, status: choice }
    this.jobs.set(id, job)
    return (saved: boolean) => {
      if (this.jobs.get(id) !== job) return
      if (saved) this.jobs.delete(id)
      else this.jobs.set(id, { platform, attemptedAt, status: 'failed' })
    }
  }
}

import { createContext, useContext, useReducer, useState, type ReactNode } from 'react'
import type { Inbox, Letter, ReviewOutcome, SocialResult } from '../shared/social'
import { ReviewJobs } from '../shared/review-jobs'

const Saves = createContext<{
  jobs: ReviewJobs
  observe: (box: Inbox) => void
  run: (m: Letter, choice: ReviewOutcome, submit: () => Promise<SocialResult | undefined>) => Promise<void>
}>(null!)

// The inbox can close or change selection while either platform is saving.
export function ReviewSaves({ children }: { children: ReactNode }) {
  const [jobs] = useState(() => new ReviewJobs())
  const [, refresh] = useReducer((n: number) => n + 1, 0)
  function observe(box: Inbox) {
    if (jobs.observe(box)) refresh()
  }
  async function run(m: Letter, choice: ReviewOutcome, submit: () => Promise<SocialResult | undefined>) {
    const finish = jobs.begin(m, choice)
    if (!finish) return
    refresh()
    let saved = false
    try {
      saved = !!(await submit())
    } finally {
      finish(saved)
      refresh()
    }
  }
  return <Saves.Provider value={{ jobs, observe, run }}>{children}</Saves.Provider>
}

export function useReviewSaves() {
  return useContext(Saves)
}

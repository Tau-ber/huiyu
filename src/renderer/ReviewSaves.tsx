import { createContext, useContext, useRef, useState, type ReactNode } from 'react'
import type { ReviewOutcome } from '../shared/social'

type Saving = ReadonlyMap<string, ReviewOutcome>
const Saves = createContext<{
  pending: Saving
  run: (id: string, choice: ReviewOutcome, submit: () => Promise<unknown>) => Promise<void>
}>(null!)

// Outlive a letter and the mailbox. Never retain the text, attempt or reply.
export function ReviewSaves({ children }: { children: ReactNode }) {
  const active = useRef(new Map<string, ReviewOutcome>())
  const [pending, update] = useState<Saving>(() => new Map())
  async function run(id: string, choice: ReviewOutcome, submit: () => Promise<unknown>) {
    // React may still be rendering the first click when another one arrives.
    const jobs = active.current
    if (jobs.has(id)) return
    jobs.set(id, choice)
    update(new Map(jobs))
    try {
      await submit()
    } finally {
      jobs.delete(id)
      update(new Map(jobs))
    }
  }
  return <Saves.Provider value={{ pending, run }}>{children}</Saves.Provider>
}

export function useReviewSaves() {
  return useContext(Saves)
}

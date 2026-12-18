import { createContext } from 'react'
import type { QuietTimes, QuietScope, Period } from '../shared/reminder'

export const QuietContext = createContext<{
  open: boolean
  show: () => void
  close: (jump?: boolean) => void
  times: QuietTimes
  set: (scope: QuietScope, period: Period | null) => void
}>(null!)

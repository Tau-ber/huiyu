import type { Memory } from './api'
import type { BondSettings } from './bond'

// If a pinned name belongs to both groups the narrower scope wins.
export function fixedReason(
  memory: Memory,
  settings: BondSettings,
  category = memory.category,
): '置顶' | '称呼' | '' {
  if (
    settings.selective &&
    ((category === '称呼' && settings.nameOnDemand) || (memory.pinned && settings.pinOnDemand))
  )
    return ''
  return memory.pinned ? '置顶' : category === '称呼' ? '称呼' : ''
}

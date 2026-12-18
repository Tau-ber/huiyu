import type { LayoutPair } from './layout-compare'
import { dialPosition } from './layout-copy'
import {
  dialLabel,
  labels,
  layoutNameKey,
  layoutNameLimit,
  type Layout,
  type LayoutMixEdit,
  type LayoutName,
  type NamedLayout,
} from './layouts'

export const mixPositions = Array.from({ length: dialPosition + 1 }, (_, i) => i)
export const positionLabel = (i: number) => (i === dialPosition ? '旋钮' : 'K0' + (i + 1))
export const bindingLabel = (layout: Layout, i: number) =>
  i === dialPosition ? dialLabel(layout.dial) : labels[layout.mapping[i]]
const binding = (layout: Layout, i: number) => (i === dialPosition ? layout.dial : layout.mapping[i])

// Always derive the attribution from the result. Undo, swaps and hand edits
// can return a position to either source without a second history to sync.
export function mixRows([a, b]: LayoutPair, layout: Layout) {
  return mixPositions.map((index) => {
    const left = binding(a, index)
    const right = binding(b, index)
    const value = binding(layout, index)
    const origin = value === left ? (left === right ? 'both' : 'A') : value === right ? 'B' : 'custom'
    return { index, different: left !== right, origin } as const
  })
}

export function mixEdit(pair: LayoutPair, name: string, draft: Layout): LayoutMixEdit {
  const cmd: LayoutMixEdit = {
    action: 'mix',
    id: pair[0].id,
    other: pair[1].id,
    name: name.trim(),
    fromB: [],
    changes: [],
  }
  for (const { index, origin } of mixRows(pair, draft)) {
    if (origin === 'B') cmd.fromB.push(index)
    if (origin !== 'custom') continue
    if (index === dialPosition) cmd.dial = draft.dial
    else cmd.changes.push({ index, action: draft.mapping[index] })
  }
  return cmd
}

export function currentPair(book: { items: NamedLayout[] }, [a, b]: LayoutPair): LayoutPair | undefined {
  const left = book.items.find((item) => item.id === a.id)
  const right = book.items.find((item) => item.id === b.id)
  if (left && right && left.id !== right.id) return [left, right]
}

// Reserve space for both names and any suffix. A combined name should not
// turn into a truncated copy of the first one, even with long emoji.
export function mixName([a, b]: LayoutPair, saved: LayoutName[]) {
  const used = new Set([...saved, a, b].map(({ name }) => layoutNameKey(name)))
  const segments = new Intl.Segmenter('zh', { granularity: 'grapheme' })
  const size = (s: string) => Array.from(s).length
  function short(name: string, limit: number, fallback: string) {
    if (size(name) <= limit) return name
    const parts = Array.from(segments.segment(name), (s) => s.segment)
    const last = parts.pop()!
    const tail = size(last) < limit - 1 ? last : ''
    let start = ''
    for (const part of parts) {
      if (size(start + part + tail) + 1 > limit) break
      start += part
    }
    return start ? start.trimEnd() + '…' + tail : fallback
  }
  for (let i = 1; ; i++) {
    const suffix = i === 1 ? '' : '（' + i + '）'
    const limit = layoutNameLimit - 3 - size(suffix)
    const left = Math.max(Math.floor(limit / 2), limit - size(b.name))
    const first = short(a.name, left, 'A')
    const candidate = first + ' + ' + short(b.name, limit - size(first), 'B') + suffix
    if (!used.has(layoutNameKey(candidate))) return candidate
  }
}

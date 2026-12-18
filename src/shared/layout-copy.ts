import type { Action } from '../device'
import {
  availableName,
  layoutNameKey,
  layoutNameLimit,
  sameLayout,
  type Layout,
  type LayoutCopyEdit,
  type LayoutName,
  type LayoutPreset,
  type LayoutPresetEdit,
  type NamedLayout,
} from './layouts'

export function copyName(original: string, saved: LayoutName[]) {
  const used = new Set(saved.map(({ name }) => layoutNameKey(name)))
  used.add(layoutNameKey(original))
  const base = original.replace(/（副本(?: \d+)?）$/u, '').trimEnd() || original
  const segments = new Intl.Segmenter('zh', { granularity: 'grapheme' })
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? '（副本）' : '（副本 ' + n + '）'
    let prefix = ''
    for (const { segment } of segments.segment(base)) {
      if (Array.from(prefix + segment + suffix).length > layoutNameLimit) break
      prefix += segment
    }
    const name = prefix.trimEnd() + suffix
    if (!used.has(layoutNameKey(name))) return name
  }
}

// These snapshots live only in the open editor. The device's one-step
// restore point and the name input's native undo stack are separate.
type Step = { layout: Layout; position: number }
export type CopyDraft = Step & { past: Step[]; future: Step[] }
export const dialPosition = 9
export const undoLimit = 100
export function startCopy(source: Layout): CopyDraft {
  return {
    layout: { mapping: source.mapping.slice(), dial: source.dial },
    position: 0,
    past: [],
    future: [],
  }
}

export type DraftAction =
  | { type: 'select'; position: number }
  | { type: 'take'; position: number; source: Layout }
  | { type: 'bind'; action: Action }
  | { type: 'dial'; value: Layout['dial'] }
  | { type: 'swap'; other: number }
  | { type: 'restore'; original: Layout }
  | { type: 'undo' | 'redo' }

export function editCopy(draft: CopyDraft, change: DraftAction): CopyDraft {
  const { position, layout, past, future } = draft
  if (change.type === 'take') {
    const i = change.position
    if (!Number.isInteger(i) || i < 0 || i > dialPosition) return draft
    return editCopy(
      editCopy(draft, { type: 'select', position: i }),
      i === dialPosition
        ? { type: 'dial', value: change.source.dial }
        : { type: 'bind', action: change.source.mapping[i] },
    )
  }
  if (change.type === 'select') {
    const next = change.position
    return Number.isInteger(next) && next >= 0 && next <= dialPosition && next !== position
      ? { ...draft, position: next }
      : draft
  }
  if (change.type === 'undo' || change.type === 'redo') {
    const undo = change.type === 'undo'
    const step = (undo ? past : future).at(-1)
    if (!step) return draft
    const current = { layout, position: step.position }
    return {
      ...step,
      past: undo ? past.slice(0, -1) : [...past, current],
      future: undo ? [...future, current] : future.slice(0, -1),
    }
  }
  let next: Layout
  if (change.type === 'bind' && position !== dialPosition)
    next = { ...layout, mapping: layout.mapping.with(position, change.action) }
  else if (change.type === 'dial' && position === dialPosition) next = { ...layout, dial: change.value }
  else if (change.type === 'swap') {
    const other = change.other
    if (position === dialPosition || !Number.isInteger(other) || other < 0 || other >= dialPosition)
      return draft
    const mapping = layout.mapping.slice()
    mapping[position] = layout.mapping[other]
    mapping[other] = layout.mapping[position]
    next = { ...layout, mapping }
  } else if (change.type === 'restore') next = startCopy(change.original).layout
  else return draft
  if (sameLayout(layout, next)) return draft
  return {
    layout: next,
    position,
    past: [...past, { position, layout }].slice(-undoLimit),
    future: [],
  }
}

function edits(source: Layout, name: string, draft: Layout) {
  return {
    name: name.trim(),
    changes: draft.mapping.flatMap((action, index) =>
      source.mapping[index] === action ? [] : [{ index, action }],
    ),
    ...(source.dial === draft.dial ? {} : { dial: draft.dial }),
  }
}

export function copyEdit(source: NamedLayout, name: string, draft: Layout): LayoutCopyEdit {
  return { action: 'copy', id: source.id, ...edits(source, name, draft) }
}

export function presetName(source: LayoutPreset, saved: LayoutName[]) {
  return availableName('我的' + source.name, new Set(saved.map(({ name }) => layoutNameKey(name))))
}

export function presetEdit(source: LayoutPreset, name: string, draft: Layout): LayoutPresetEdit {
  return { action: 'fromPreset', preset: source.name, ...edits(source, name, draft) }
}

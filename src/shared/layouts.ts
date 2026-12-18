import { presets, type Action } from '../device'

export type Layout = { mapping: Action[]; dial: 'room' | 'person' }
export type LayoutPreset = (typeof presets)[number]
export type LayoutName = { id: string; name: string }
export type NamedLayout = Layout & LayoutName
export type LayoutBook = {
  revision: string
  current: Layout
  previous?: Layout
  items: NamedLayout[]
  // Local shortcuts refer to saved layouts by id. Their order is independent
  // of the library and the portable file format.
  pinned: string[]
  damaged: LayoutName[]
}
export type LayoutSource =
  { type: 'preset'; name: string } | { type: 'saved'; id: string } | { type: 'previous' }
export type LayoutPinEdit =
  | { action: 'pin'; id: string }
  | { action: 'unpin'; id: string }
  | { action: 'replacePin'; id: string; instead: string }
  | { action: 'swapPins' }
type DraftFields = {
  name: string
  changes: { index: number; action: Action }[]
  dial?: Layout['dial']
}
export type LayoutCopyEdit = DraftFields & { action: 'copy'; id: string }
export type LayoutPresetEdit = DraftFields & { action: 'fromPreset'; preset: string }
// Position 0..8 denotes a key, 9 denotes the dial. Other edits are only
// needed for actions which match neither saved source.
export type LayoutMixEdit = DraftFields & {
  action: 'mix'
  id: string
  other: string
  fromB: number[]
}
export type LayoutDraftEdit = LayoutCopyEdit | LayoutPresetEdit | LayoutMixEdit
export type LayoutEdit =
  | LayoutPinEdit
  | LayoutDraftEdit
  | { action: 'save'; name: string; pin?: boolean }
  | { action: 'rename'; id: string; name: string }
  | { action: 'replace' | 'delete'; id: string }
  | { action: 'switch'; source: LayoutSource }
export type LayoutCommand = { op: 'layouts' } & ({ action: 'list' } | (LayoutEdit & { revision: string }))
export const layoutLimit = 16
export const layoutPinLimit = 2
export const layoutNameLimit = 24
export const labels: Record<Action, string> = {
  continue: '继续',
  stop: '停止',
  new: '新会话',
  mode: '切换模式',
  memory: '记忆',
  ask: '快速提问',
  resume: '续聊清单',
  phrases: '聊天常用语',
  inbox: '旋钮选信',
  prev: '上一项',
  next: '下一项',
  confirm: '确认',
  none: '留空',
}
export function dialLabel(value: Layout['dial']) {
  return value === 'person' ? '选择角色' : '选择会话'
}
export function layoutKey({ mapping, dial }: Layout) {
  return JSON.stringify([mapping, dial])
}
export function sameLayout(a: Layout, b: Layout) {
  return (
    a.dial === b.dial &&
    a.mapping.length === b.mapping.length &&
    a.mapping.every((key, i) => key === b.mapping[i])
  )
}
export function differences(before: Layout, after: Layout) {
  const rows = before.mapping.flatMap((a, i) =>
    a === after.mapping[i]
      ? []
      : [{ key: 'K0' + (i + 1), before: labels[a], after: labels[after.mapping[i]] }],
  )
  if (before.dial !== after.dial)
    rows.push({ key: '旋钮', before: dialLabel(before.dial), after: dialLabel(after.dial) })
  return rows
}
export function resolveLayout(book: LayoutBook, source: LayoutSource): Layout | undefined {
  if (source?.type === 'previous') return book.previous
  if (source?.type === 'saved') return book.items.find((item) => item.id === source.id)
  if (source?.type === 'preset') return presets.find((item) => item.name === source.name)
}
export function layoutNameKey(name: string) {
  return name
    .normalize('NFKC')
    .replace(/\p{Default_Ignorable_Code_Point}/gu, '')
    .trim()
    .replace(/\s+/gu, ' ')
    .toLowerCase()
}
export function availableName(original: string, reserved: Set<string>) {
  if (!reserved.has(layoutNameKey(original))) return original
  for (let i = 2; ; i++) {
    const suffix = '（' + i + '）'
    const prefix = Array.from(original)
      .slice(0, layoutNameLimit - Array.from(suffix).length)
      .join('')
      .trimEnd()
    const candidate = prefix + suffix
    if (!reserved.has(layoutNameKey(candidate))) return candidate
  }
}

export function savedNames(book: LayoutBook) {
  return [...book.items, ...book.damaged]
}
export function pinnedLayouts(book: LayoutBook) {
  return book.pinned.flatMap((id) => book.items.find((item) => item.id === id) ?? [])
}
export function nameProblem(raw: string, saved: LayoutName[], except?: string) {
  if (typeof raw !== 'string' || !raw.trim()) return '请填写方案名称。'
  if (Array.from(raw.trim()).length > layoutNameLimit) return '方案名称最多 24 个字符。'
  if (/[\p{Cc}\p{Cs}\p{Cf}\p{Zl}\p{Zp}]/u.test(raw)) return '名称中含有不可见的控制字符。'
  const key = layoutNameKey(raw)
  if (!key.replace(/[\p{Default_Ignorable_Code_Point}\p{M}\s\u2800]/gu, '')) return '请填写可见的方案名称。'
  if (presets.some((item) => layoutNameKey(item.name) === key)) return '这是内置方案的名称，请换一个。'
  if (saved.some((item) => item.id !== except && layoutNameKey(item.name) === key))
    return '已保存同名方案，请换一个名称。'
}

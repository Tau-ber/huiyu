import {
  layoutNameKey,
  availableName,
  nameProblem,
  sameLayout,
  savedNames,
  type Layout,
  type LayoutBook,
  type LayoutName,
} from './layouts'

export type PortableLayout = Layout & { name: string }
export type LayoutPreview = { token: string; entries: PortableLayout[] }
export type ImportChoice = { index: number; name: string }
export type LayoutFileCommand = { op: 'layoutFile' } & (
  | { action: 'export'; revision: string; ids: string[] }
  | { action: 'preview'; revision: string }
  | { action: 'import'; revision: string; token: string; choices: ImportChoice[] }
  | { action: 'cancel'; token: string }
)

export type ImportKind = 'new' | 'same' | 'name' | 'keys'
export type ImportRow = { kind: ImportKind; name: string; match?: string; reference: Layout }
// Reserve the entire incoming namespace before generating any suggestions so
// a local collision cannot steal the name of a later non-conflicting entry.
export function importRows(book: LayoutBook, entries: PortableLayout[]): ImportRow[] {
  const existing = savedNames(book)
  const reserved = new Set([...existing, ...entries].map((item) => layoutNameKey(item.name)))
  return entries.map((entry) => {
    const sameName = existing.find((item) => layoutNameKey(item.name) === layoutNameKey(entry.name))
    const local = sameName && book.items.find((item) => item.id === sameName.id)
    const sameKeys = book.items.find((item) => sameLayout(item, entry))
    const name = sameName ? availableName(entry.name, reserved) : entry.name
    reserved.add(layoutNameKey(name))
    return {
      kind: sameName ? (local && sameLayout(local, entry) ? 'same' : 'name') : sameKeys ? 'keys' : 'new',
      match: sameName?.name ?? sameKeys?.name,
      name,
      reference: local ?? book.current,
    }
  })
}

export function choiceProblem(choice: ImportChoice, saved: LayoutName[], choices: ImportChoice[]) {
  const problem = nameProblem(choice.name, saved)
  if (problem) return problem
  if (
    choices.some(
      (other) => other.index !== choice.index && layoutNameKey(other.name) === layoutNameKey(choice.name),
    )
  )
    return '已选方案中有重名，请换一个名称。'
}

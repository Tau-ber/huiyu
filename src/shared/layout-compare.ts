import { differences, layoutNameKey, pinnedLayouts, type LayoutBook, type NamedLayout } from './layouts'

// Compare two distinct saved ids from the same in-memory snapshot. Neither
// the working layout nor a damaged/previous record is a candidate.
export type LayoutPair = readonly [NamedLayout, NamedLayout]

export function firstPair(book: LayoutBook): LayoutPair | undefined {
  const pins = pinnedLayouts(book)
  const first = pins[0] ?? book.items[0]
  if (!first) return
  const second =
    pins.find((entry) => entry.id !== first.id) ?? book.items.find((entry) => entry.id !== first.id)
  if (second) return [first, second]
}

export function compareOptions(book: LayoutBook, opposite: NamedLayout, search: string) {
  const query = layoutNameKey(search)
  return book.items
    .filter((item) => item.id !== opposite.id && layoutNameKey(item.name).includes(query))
    .map((item) => ({
      item,
      count: differences(item, opposite).length,
      pinned: book.pinned.includes(item.id),
    }))
}

import { guessCategory } from './bond'
import { noteConflictKeys } from './changes'
import { memoryKey } from './memory-key'
import { noteProblem, type Note, type NotePosition, type parseNotes } from './notes'

type Row = Pick<Note, 'original' | 'text'>

type Rows = ReturnType<typeof parseNotes>['notes']

// A review may contain just a slice of the files. Keep unchecked edits and
// apply file-wide source changes even to lines outside the review.
export function remainingNotes(rows: Rows, reviewed: Rows, saved: { position: NotePosition }[]) {
  const drafts = new Map(reviewed.map((r) => [r.fileIndex + ':' + r.line, r]))
  const origins = new Map(reviewed.map((r) => [r.fileIndex, r.source]))
  const done = new Set(saved.map(({ position: p }) => p.fileNumber - 1 + ':' + p.line))
  const remaining: Rows = []
  for (const row of rows) {
    const key = row.fileIndex + ':' + row.line
    if (done.has(key)) continue
    const current = drafts.get(key) ?? row
    const source = origins.get(row.fileIndex)
    remaining.push(source && current.source !== source ? { ...current, source } : current)
  }
  return remaining
}

function keys(row: Row) {
  const original = memoryKey(row.original)
  if (row.text === row.original) return [original]
  if (noteProblem(row.text)) return []
  const edited = memoryKey(row.text)
  return edited === original ? [original] : [original, edited]
}

// Appends never renumber existing rows. Only invalidate previously selected
// lines that now have a direct match in one of the new files.
export function keepAfterAppend(rows: Row[], picked: Set<number>, added: Row[]) {
  const keep = new Set(picked)
  if (!keep.size) return keep
  const prior = new Map<string, number>()
  for (const i of keep) for (const key of keys(rows[i])) prior.set(key, i)
  for (const row of added) {
    const hit = prior.get(memoryKey(row.original))
    if (hit !== undefined) keep.delete(hit)
  }
  return keep
}

function buckets({ text }: Row) {
  return noteConflictKeys({ text, category: guessCategory(text) })
}

// One bucket per normalized key, not one list per matching pair. Only the
// already edited rows may bridge two buckets. Walk each bucket at most once.
export function indexNotes<T extends Row>(rows: T[]) {
  const groups = new Map<string, number[]>()
  const pending = new Map<string, number[]>()
  const all = rows.map((row, i) => {
    const ids = keys(row)
    const pair = ids.length && buckets(row)
    if (pair) {
      const group = pending.get(pair.own)
      if (group) group.push(i)
      else pending.set(pair.own, [i])
    }
    for (const key of ids) {
      const group = groups.get(key)
      if (group) group.push(i)
      else groups.set(key, [i])
    }
    return ids
  })
  function related(i: number) {
    const seen = new Set<string>()
    const result = new Set([i])
    for (const index of result)
      for (const id of all[index]) {
        if (seen.has(id)) continue
        seen.add(id)
        for (const j of groups.get(id)!) result.add(j)
      }
    return [...result].sort((a, b) => a - b)
  }
  function duplicates(i: number) {
    return all[i].some((key) => groups.get(key)!.length > 1)
  }
  function replacements(i: number, selected: Set<number>) {
    return [...selected].filter((j) => i !== j && all[i].some((key) => all[j].includes(key)))
  }
  // The active page (or draft) gets its own checks. Exclude all of its
  // originals so edits cannot conflict with stale copies.
  function outside(active: number[]) {
    const skip = new Set(active)
    return (row: Row) => {
      const pair = buckets(row)
      const group = pair && pending.get(pair.other)
      if (!group) return
      const ids = keys(row)
      if (!ids.length) return
      for (const i of group) {
        if (!skip.has(i) && !all[i].some((key) => ids.includes(key))) return rows[i]
      }
    }
  }
  return { related, duplicates, replacements, outside }
}

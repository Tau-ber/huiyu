import type { Mode } from './api'

export const markLimit = 80
export const noteLimit = 240
type Turn = { room: string; line: string }
export type ResumeEntry = Turn & {
  title: string
  mode: Mode
  question: string
  answer: string
  time: number
}
export type MarkRef = Turn & { revision: string }
export type SavedTurn = ResumeEntry & MarkRef & { note: string; position: number }
export type ResumeBook = { recent: ResumeEntry[]; saved: SavedTurn[] }
export type ResumeCommand = { op: 'resume'; person: string } & (
  | { action: 'list' }
  | (Turn & { action: 'save'; note: string; revision?: string })
  | (MarkRef & { action: 'revise'; note: string })
  | (MarkRef & { action: 'remove' })
  | { action: 'removeMany'; items: MarkRef[] }
  | (Turn & { action: 'open'; revision?: string })
)

// Keep groups in last-edited order. Use message order within each room even
// if the clock changed or two questions were sent in the same millisecond.
export function groupSaved(rows: SavedTurn[]) {
  const rooms = new Map<string, SavedTurn[]>()
  for (const row of rows) {
    const group = rooms.get(row.room)
    if (group) group.push(row)
    else rooms.set(row.room, [row])
  }
  return Array.from(rooms.values(), (group) => group.sort((a, b) => a.position - b.position))
}

export function appendNote(draft: string, note: string) {
  if (!note || draft === note || draft.endsWith('\n\n' + note)) return draft
  const next = draft ? draft + '\n\n' + note : note
  return next.length <= 100000 ? next : undefined
}

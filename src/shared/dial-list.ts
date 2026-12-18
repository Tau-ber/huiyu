import type { Mode } from './api'
import { phraseMatch, samples } from './phrase-book'
import type { Phrase, PhraseScope } from './phrases'
import type { ResumeBook, ResumeEntry, SavedTurn } from './resume'

export type DialChoice = {
  label: string
  title: string
  text: string
  turn?: ResumeEntry | SavedTurn
}

export function phraseChoices(saved: Phrase[], mode: Mode, scope: PhraseScope): DialChoice[] {
  return [
    ...saved.map(({ title, text, pinned }) => ({ title, text, label: pinned ? '置顶' : '我的' })),
    ...samples(scope, mode).map((item) => ({
      ...item,
      label: scope === 'reply' ? '内置回复' : mode + '示例',
    })),
  ]
}

export function resumeChoices(book: ResumeBook): DialChoice[] {
  const seen = new Set(book.saved.map((row) => row.line))
  const choices: (SavedTurn | ResumeEntry)[] = [
    ...book.saved,
    ...book.recent.filter((row) => !seen.has(row.line)),
  ]
  return choices.map((turn) => ({
    turn,
    title: turn.question,
    text: ('note' in turn && turn.note) || turn.answer || turn.title,
    label: turn.mode + ('note' in turn ? ' · 留存' : ' · 最近'),
  }))
}

export function filterChoices(rows: DialChoice[], query: string) {
  if (!query.trim()) return rows
  const matches = phraseMatch(query)
  return rows.filter(({ title, text, turn }) =>
    matches({ title, text: turn ? [text, turn.answer, turn.title].join('\n') : text }),
  )
}

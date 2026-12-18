export const phraseLimit = 60
export const phraseTitleLimit = 28
export const phraseTextLimit = 1600

export type PhraseScope = 'chat' | 'reply'
export type Phrase = {
  id: string
  revision: string
  title: string
  text: string
  pinned: boolean
}

export type PhraseCommand = { op: 'phrases'; person: string; scope: PhraseScope } & (
  | { action: 'list' }
  | { action: 'source'; source: string }
  | { action: 'copy'; source: string; items: Pick<Phrase, 'id' | 'revision'>[] }
  | { action: 'save'; id?: string; revision?: string; title: string; text: string; pinned: boolean }
  | { action: 'delete'; id: string; revision: string }
)

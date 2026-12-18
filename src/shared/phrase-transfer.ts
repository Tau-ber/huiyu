import { phraseLimit, type Phrase, type PhraseScope } from './phrases'

export type PortablePhrase = Pick<Phrase, 'title' | 'text' | 'pinned'> & { scope: PhraseScope }
export type Conflict = 'title' | 'text' | null

// Compare within one use only. Imported batches are also checked against
// themselves so duplicates can never silently replace an earlier entry.
export function assessTransfer(existing: PortablePhrase[], incoming: PortablePhrase[]) {
  const free = { chat: phraseLimit, reply: phraseLimit }
  const index = () => ({ titles: new Set<string>(), texts: new Set<string>() })
  const seen = { chat: index(), reply: index() }
  function record(item: PortablePhrase): Conflict {
    const { titles, texts } = seen[item.scope]
    const title = item.title.trim().normalize('NFKC').toLowerCase()
    const conflict = titles.has(title) ? 'title' : texts.has(item.text) ? 'text' : null
    titles.add(title)
    texts.add(item.text)
    return conflict
  }
  for (const row of existing) {
    record(row)
    free[row.scope]--
  }
  return { conflicts: incoming.map(record), free }
}

import { randomUUID } from 'node:crypto'
import {
  phraseLimit,
  phraseTextLimit,
  phraseTitleLimit,
  type Phrase,
  type PhraseCommand,
} from '../shared/phrases'
import { assessTransfer } from '../shared/phrase-transfer'
import { check, type Store } from './store'

export function initPhrases(store: Store) {
  store.db.exec(`
    CREATE TABLE IF NOT EXISTS phrases(
      seq INTEGER PRIMARY KEY,
      id TEXT NOT NULL UNIQUE,
      person TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
      scope TEXT NOT NULL CHECK(scope IN ('chat','reply')),
      revision TEXT NOT NULL,
      title TEXT NOT NULL,
      text TEXT NOT NULL,
      pinned INTEGER NOT NULL CHECK(pinned IN (0,1))
    );
    CREATE INDEX IF NOT EXISTS phrases_owner ON phrases(person,scope,pinned DESC,seq DESC);
  `)
}

export function validatePhraseField(value: unknown, title: boolean) {
  const limit = title ? phraseTitleLimit : phraseTextLimit
  const field = title ? '标题' : '正文'
  check(typeof value === 'string' && value.length <= limit, field + '最多 ' + limit + ' 个字符。')
  check(/[^\s\p{Default_Ignorable_Code_Point}]/u.test(value), '请填写常用语' + field + '。')
  const result = title ? value : value.replace(/\r\n?/g, '\n')
  // Preserve indentation, newlines and joined emoji in the inserted text.
  const single = title ? result : result.replace(/[\n\t]/g, '')
  check(!/[\p{Cc}\p{Cs}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(single), field + '含有不支持的字符。')
  return title ? result.trim() : result
}

function titleKey(title: string) {
  return title.normalize('NFKC').toLowerCase()
}

function copySelected(
  store: Store,
  { person, scope, items }: Extract<PhraseCommand, { action: 'copy' }>,
  existing: Phrase[],
  source: Phrase[],
) {
  check(Array.isArray(items) && items.length && items.length <= phraseLimit, '请选择要复制的常用语。')
  const selected = new Map<string, string>()
  for (const item of items) {
    check(
      item &&
        typeof item === 'object' &&
        !Array.isArray(item) &&
        Object.keys(item).length === 2 &&
        typeof item.id === 'string' &&
        typeof item.revision === 'string',
      '所选条目无效，请重新选择。',
    )
    check(!selected.has(item.id), '请勿重复选择常用语。')
    selected.set(item.id, item.revision)
  }
  // Copy the current database rows in source order. The editor only submits references.
  const incoming = source.filter((row) => selected.get(row.id) === row.revision)
  check(incoming.length === selected.size, '所选常用语已变化，请重新读取后再试。')
  const withScope = (row: Phrase) => ({ ...row, scope })
  const { conflicts, free } = assessTransfer(existing.map(withScope), incoming.map(withScope))
  check(!conflicts.some(Boolean), '常用语标题或正文重复，未复制任何条目。')
  check(incoming.length <= free[scope], '每种用途最多保存 ' + phraseLimit + ' 条常用语，未复制任何条目。')
  const insert = store.db.prepare(
    'INSERT INTO phrases(id,person,scope,revision,title,text,pinned) VALUES(?,?,?,?,?,?,?)',
  )
  // Lists are sorted by descending sequence number within each pin group.
  for (const row of incoming.reverse()) {
    insert.run(randomUUID(), person, scope, randomUUID(), row.title, row.text, +row.pinned)
  }
}

// This list belongs exclusively to the requesting editor. Never append it to State.
export function phrases(store: Store, command: PhraseCommand): Phrase[] {
  const { scope, person } = command
  check(person === store.profile.person, '角色已切换，请重新打开常用语。')
  check(scope === 'chat' || scope === 'reply', '请选择有效的常用语用途。')
  const list = (owner = person) =>
    store
      .all<Omit<Phrase, 'pinned'> & { pinned: number }>(
        `SELECT id,revision,title,text,pinned FROM phrases
       WHERE person=? AND scope=? ORDER BY pinned DESC,seq DESC`,
        owner,
        scope,
      )
      .map((row) => ({ ...row, pinned: !!row.pinned }))
  if (command.action === 'list') return list()
  const sourceRows = (source: string) => {
    check(typeof source === 'string' && source !== person, '请选择其他角色。')
    check(store.db.prepare('SELECT 1 FROM people WHERE id=?').get(source), '来源角色已不存在，请重新选择。')
    return list(source)
  }
  if (command.action === 'source') return sourceRows(command.source)
  if (command.action === 'copy') {
    return store.transaction(() => {
      copySelected(store, command, list(), sourceRows(command.source))
      return list()
    })
  }
  check(command.action === 'delete' || command.action === 'save', '不支持此常用语操作。')
  return store.transaction(() => {
    const rows = list()
    const { id, revision } = command
    if (command.action === 'delete' || id !== undefined || revision !== undefined) {
      check(
        rows.some((row) => row.id === id && row.revision === revision),
        '常用语已变化，请重新打开后再试。',
      )
    } else {
      check(rows.length < phraseLimit, '每个角色每种用途最多保存 ' + phraseLimit + ' 条常用语。')
    }
    if (command.action === 'delete') {
      store.run('DELETE FROM phrases WHERE id=?', command.id)
    } else {
      const title = validatePhraseField(command.title, true)
      const text = validatePhraseField(command.text, false)
      check(typeof command.pinned === 'boolean', '请选择是否置顶。')
      const others = rows.filter((row) => row.id !== id)
      const key = titleKey(title)
      check(!others.some((row) => titleKey(row.title) === key), '已有相同标题的常用语。')
      check(!others.some((row) => row.text === text), '已保存过相同的正文。')
      // A replacement keeps the public ID and receives a new sequence number.
      // Edits stay ordered even when the clock moves backwards or timestamps tie.
      store.run(
        'INSERT OR REPLACE INTO phrases(id,person,scope,revision,title,text,pinned) VALUES(?,?,?,?,?,?,?)',
        id ?? randomUUID(),
        person,
        scope,
        randomUUID(),
        title,
        text,
        +command.pinned,
      )
    }
    return list()
  })
}

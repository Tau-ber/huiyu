import { randomUUID } from 'node:crypto'
import {
  maxNoteBytes,
  maxNoteFiles,
  maxNotes,
  noteProblem,
  sameNoteConflict,
  sources,
  validDay,
  type NoteCommand,
  type NoteCheck,
} from '../shared/notes'
import { guessCategory } from '../shared/bond'
import { conflicts, indexNoteConflicts } from '../shared/changes'
import { getMemories, memoryHash } from './bond'
import { check, type Store } from './store'

// Deliberately separate from chat suggestions. Undo never suppresses a future
// suggestion, deletes a source message or disables a previous memory.
export function importNotes(s: Store, c: NoteCommand) {
  const { person } = s.profile
  check(c.person === person, '角色已切换，请重新选择笔记。')
  if (c.op === 'undoNoteSelection') {
    const { batch, ids } = c
    check(typeof batch === 'string' && batch.length === 36)
    check(Array.isArray(ids) && ids.length > 0 && ids.length <= maxNotes, '请先选择本批要撤销的记忆。')
    for (const id of ids) check(typeof id === 'string' && id.length === 36)
    check(new Set(ids).size === ids.length, '请勿重复选择。')
    // Bind the exact reviewed identities. Any stale or protected row rolls back the entire selection.
    return s.transaction(
      () => {
        const removed = s.run(
          `DELETE FROM memories WHERE person=? AND enabled=0
           AND id IN (SELECT i.id FROM note_imports i JOIN memory_meta m ON m.id=i.id
             WHERE i.batch=? AND i.changed=0 AND m.pinned=0 AND i.id IN (${ids.map(() => '?').join(',')}))`,
          person,
          batch,
          ...ids,
        ).changes
        check(removed === ids.length, '所选记忆已变化，未撤销任何条目。请重新核对。')
        return { message: '已撤销所选 ' + removed + ' 条，其他记忆已保留。' }
      },
      { saveSettings: false },
    )
  }
  if (c.op === 'undoNotes') {
    check(!('ids' in c), '请使用按条撤销。')
    const batch = c.batch
    check(typeof batch === 'string' && batch.length === 36)
    return s.transaction(
      () => {
        const removed = s.run(
          `DELETE FROM memories WHERE person=? AND id IN
        (SELECT id FROM note_imports WHERE batch=? AND changed=0)`,
          person,
          batch,
        ).changes
        check(removed, '没有可撤销的原始条目。')
        return { message: '已撤销 ' + removed + ' 条，改动过的记忆已保留。' }
      },
      { saveSettings: false },
    )
  }
  const { source, notes, priorBatches = [], reviewHistory = false } = c
  check(typeof reviewHistory === 'boolean')
  check(
    sources.includes(source) && Array.isArray(notes) && notes.length > 0 && notes.length <= maxNotes,
    '请检查笔记来源和数量。',
  )
  check(
    Array.isArray(priorBatches) &&
      priorBatches.length <= 20000 &&
      priorBatches.every((id) => typeof id === 'string' && id.length === 36),
    '请重新核对导入批次。',
  )
  const prior = new Set(priorBatches)
  function review() {
    const saved = getMemories(s)
    const seen = new Set(saved.map((m) => memoryHash(m.text)))
    for (const { hash } of s.all<{ hash: string }>(
      `SELECT i.original AS hash FROM note_imports i
       JOIN memories m ON i.id=m.id WHERE m.person=?`,
      person,
    ))
      seen.add(hash)
    const local = s.db.prepare(`SELECT 1 FROM bond_ignored WHERE person=? AND hash=?
      UNION ALL SELECT 1 FROM bond_candidates WHERE person=? AND hash=? LIMIT 1`)
    const preview: NoteCheck[] = []
    // Legacy callers compare enabled memories and explicitly named batches.
    // The import UI also checks surviving local imports, after enabled facts.
    const localImports = saved.filter((m) => !m.enabled && m.importBatch)
    const findConflict = indexNoteConflicts(
      reviewHistory
        ? [
            ...saved.filter((m) => m.enabled),
            ...localImports.filter((m) => prior.has(m.importBatch!.id)),
            ...localImports.filter((m) => !prior.has(m.importBatch!.id)),
          ]
        : saved.filter((m) => m.enabled || (m.importBatch && prior.has(m.importBatch.id))),
    )
    const available: { index: number; keys: string[]; text: string; category: string }[] = []
    for (const [index, item] of notes.entries()) {
      check(
        item &&
          typeof item.text === 'string' &&
          typeof item.original === 'string' &&
          typeof item.day === 'string',
      )
      check(!item.day || validDay(item.day), '日期无效。')
      check(item.source === undefined || sources.includes(item.source), '来源无效。')
      const p = item.position
      // Older clients omit the entire pair. A nonempty line requires at least one byte.
      if (p !== undefined)
        check(
          p &&
            Number.isInteger(p.fileNumber) &&
            p.fileNumber >= 1 &&
            p.fileNumber <= maxNoteFiles &&
            Number.isInteger(p.line) &&
            p.line >= 1 &&
            p.line <= maxNoteBytes,
          '笔记位置无效，请重新选择文件。',
        )
      const text = item.text.trim(),
        category = guessCategory(text)
      let blocked = noteProblem(item.original) || noteProblem(item.text)
      if (blocked) {
        preview.push({ blocked })
        continue
      }
      const keys = [memoryHash(text), memoryHash(item.original)]
      for (const key of keys) {
        if (seen.has(key)) blocked = '已经保存'
        else if (local.get(person, key, person, key)) blocked = '已有候选或曾被忽略'
        if (blocked) break
      }
      if (blocked) {
        preview.push({ blocked })
        continue
      }
      const existing = findConflict({ text, category })
      const issue: NoteCheck = existing ? { conflict: existing.text } : {}
      if (existing && reviewHistory) {
        const { id, text, enabled, origin, importBatch } = existing
        issue.existing = { id, text, enabled, origin, importBatch }
      }
      preview.push(issue)
      // Compare only eligible rows. No row owns a key until the user chooses it.
      for (const other of available) {
        if (keys.some((key) => other.keys.includes(key))) {
          ;(preview[index].duplicates ??= []).push(other.index)
          ;(preview[other.index].duplicates ??= []).push(index)
        } else if (
          (category === '称呼' || category === '喜好') &&
          conflicts({ text, category }, [{ ...other, id: '', enabled: true }]).length
        ) {
          preview[index].conflict ??= other.text
          preview[other.index].conflict ??= text
          ;(preview[index].conflictRows ??= []).push(other.index)
          ;(preview[other.index].conflictRows ??= []).push(index)
        }
      }
      available.push({ index, keys, text, category })
    }
    return { preview, total: saved.length }
  }
  if (c.op === 'checkNotes') return { noteChecks: review().preview }
  check(c.op === 'importNotes')
  return s.transaction(
    () => {
      const { preview, total } = review()
      check(!preview.some((x) => x.blocked || x.duplicates), '笔记有重复或内容已变化，请重新核对。')
      if (reviewHistory)
        check(
          preview.every((issue, i) => sameNoteConflict(issue.existing, notes[i].checkedAgainst)),
          '已有记忆发生变化，请重新核对笔记后再导入。',
        )
      check(total + notes.length <= 20000, '导入后将超出角色记忆容量。')
      const batch = randomUUID(),
        at = Date.now()
      const add = s.db.prepare('INSERT INTO memories(id,person,text,enabled) VALUES(?,?,?,0)')
      const meta = s.db.prepare(
        'INSERT INTO memory_meta(id,category,pinned,updated,origin) VALUES(?,?,0,?,?)',
      )
      const track = s.db.prepare('INSERT INTO note_imports(id,batch,at,original) VALUES(?,?,?,?)')
      const locate = s.db.prepare('INSERT INTO note_positions(id,file_number,physical_line) VALUES(?,?,?)')
      for (const n of notes) {
        const id = randomUUID(),
          text = n.text.trim()
        add.run(id, person, text)
        meta.run(id, guessCategory(text), at, (n.source ?? source) + (n.day ? ' · ' + n.day : ''))
        track.run(id, batch, at, memoryHash(n.original))
        if (n.position) locate.run(id, n.position.fileNumber, n.position.line)
      }
      return { importedBatch: batch, message: '已导入 ' + notes.length + ' 条，默认停用。' }
    },
    { saveSettings: false },
  )
}

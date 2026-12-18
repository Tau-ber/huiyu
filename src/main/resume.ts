import { randomUUID } from 'node:crypto'
import type { Result } from '../shared/api'
import {
  markLimit,
  noteLimit,
  type MarkRef,
  type ResumeBook,
  type ResumeCommand,
  type ResumeEntry,
  type SavedTurn,
} from '../shared/resume'
import { check, type Store } from './store'
import { jump } from './timeline'

// References only. Read the current answer, including any successful retry,
// in the original room. Do not keep a second copy of the conversation.
const excerpts = `r.id room, r.mode, r.title, q.id line, q.time,
    substr(q.content,1,120) question,
    coalesce((SELECT CASE WHEN a.role='assistant' AND a.status='done' THEN substr(a.content,1,120) END
      FROM lines a INDEXED BY line_room WHERE a.room=q.room AND a.rowid>q.rowid
      ORDER BY a.rowid LIMIT 1),'') answer`

function book(s: Store): ResumeBook {
  const recent = s.all<ResumeEntry>(
    `SELECT ` +
      excerpts +
      ` FROM rooms r JOIN lines q ON q.rowid=(
       SELECT rowid FROM lines INDEXED BY line_room WHERE room=r.id AND role='user' ORDER BY rowid DESC LIMIT 1)
     WHERE r.person=? ORDER BY q.time DESC, q.rowid DESC LIMIT 12`,
    s.profile.person,
  )
  const saved = s.all<SavedTurn>(
    `SELECT ` +
      excerpts +
      `, m.note, m.revision, row_number() OVER (PARTITION BY q.room ORDER BY q.rowid) position
     FROM resume_marks m CROSS JOIN lines q ON q.id=m.line JOIN rooms r ON r.id=q.room
     WHERE r.person=? ORDER BY m.seq DESC`,
    s.profile.person,
  )
  return { recent, saved }
}

const changed = '续聊标记已变化，请重新打开。'

function erase(s: Store, items: MarkRef[]) {
  check(Array.isArray(items) && items.length > 0 && items.length <= markLimit, '请选择要移除的标记。')
  const remove = s.db.prepare(`DELETE FROM resume_marks WHERE line=? AND revision=? AND EXISTS (
    SELECT 1 FROM lines q JOIN rooms r ON q.room=r.id
    WHERE q.id=resume_marks.line AND q.role='user' AND r.id=? AND r.person=?)`)
  // Each mark must be the exact version the user reviewed. A missing,
  // repeated or modified row rolls back all earlier writes in the batch.
  for (const item of items) {
    check(
      item &&
        typeof item.line === 'string' &&
        typeof item.room === 'string' &&
        typeof item.revision === 'string',
      changed,
    )
    check(remove.run(item.line, item.revision, item.room, s.profile.person).changes === 1, changed)
  }
}

export function resume(
  s: Store,
  c: ResumeCommand,
  streaming: boolean,
): Pick<Result, 'resume' | 'page' | 'focus'> {
  check(c.person === s.profile.person, '角色已切换，请重新打开续聊清单。')
  if (c.action === 'list') return { resume: book(s) }
  if (c.action === 'remove' || c.action === 'removeMany') {
    return s.transaction(() => {
      erase(s, c.action === 'remove' ? [c] : c.items)
      return { resume: book(s) }
    })
  }
  check(c.action === 'open' || c.action === 'save' || c.action === 'revise', '不支持此续聊操作。')
  const { room, line, revision } = c
  check(typeof room === 'string' && typeof line === 'string')
  return s.transaction(() => {
    const [turn] = s.all<{ revision: string | null }>(
      `SELECT m.revision FROM lines q JOIN rooms r ON q.room=r.id LEFT JOIN resume_marks m ON m.line=q.id
       WHERE r.person=? AND r.id=? AND q.id=? AND q.role='user'`,
      c.person,
      room,
      line,
    )
    check(turn, '原提问已不存在。')
    if (c.action !== 'open' || revision !== undefined) {
      check((turn.revision ?? undefined) === revision && (c.action === 'save' || turn.revision), changed)
    }
    if (c.action === 'open') {
      check(!streaming, '请等当前回复结束后再续聊。')
      return { page: jump(s, room, line), focus: line }
    }
    if (c.action === 'save') check(room === s.profile.room, '会话已切换，请重新选择提问。')
    check(typeof c.note === 'string' && c.note.length <= noteLimit, '便签最多 ' + noteLimit + ' 个字符。')
    const note = c.note.replace(/\r\n?/g, '\n').trim()
    check(!/[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(note.replace(/[\n\t]/g, '')), '便签含有不支持的字符。')
    if (!turn.revision) {
      const [{ n }] = s.all<{ n: number }>(
        `SELECT count(*) n FROM resume_marks m CROSS JOIN lines q ON q.id=m.line
          JOIN rooms r ON r.id=q.room WHERE r.person=?`,
        c.person,
      )
      check(n < markLimit, '每个角色最多留存 ' + markLimit + ' 轮，请先移除一条。')
    }
    s.run('INSERT OR REPLACE INTO resume_marks(line,note,revision) VALUES(?,?,?)', line, note, randomUUID())
    return { resume: book(s) }
  })
}

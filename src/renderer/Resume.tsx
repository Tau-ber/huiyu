import { useEffect, useRef, useState } from 'react'
import {
  ArrowBendUpLeft,
  ArrowUpRight,
  Flag,
  Trash,
  PencilSimple,
  CaretDown,
  CaretRight,
  ListBullets,
  Checks,
} from '@phosphor-icons/react'
import type { Line } from '../shared/api'
import {
  appendNote,
  groupSaved,
  noteLimit,
  type MarkRef,
  type ResumeBook,
  type ResumeEntry,
  type SavedTurn,
} from '../shared/resume'
import { Modal, useApp } from './ui'
import type { Location } from './Search'
import './resume.css'

function useBook() {
  const { s, run } = useApp()
  const [book, setBook] = useState<ResumeBook>()
  const [error, fail] = useState('')
  const [busy, lock] = useState(false)
  const person = s.person
  const streaming = s.lines.at(-1)?.status === 'stream'
  useEffect(() => {
    let ignore = false
    run({ op: 'resume', person, action: 'list' }).then((r) => {
      if (!ignore) {
        setBook(r.resume)
        fail(r.error || '')
      }
    })
    return () => {
      ignore = true
    }
  }, [person, streaming])
  return { book, setBook, busy, lock, error, fail, person, streaming }
}

export function MarkDialog({ line, close }: { line: Line; close: () => void }) {
  const { s, run, toast } = useApp()
  const { book, person, busy, lock, error, fail } = useBook()
  const previous = book?.saved.find((row) => row.line === line.id)
  const [input, write] = useState<string>()
  const note = input ?? previous?.note ?? ''
  async function save() {
    if (!book || busy) return
    lock(true)
    const result = await run({
      op: 'resume',
      person,
      action: 'save',
      room: s.room,
      line: line.id,
      revision: previous?.revision,
      note,
    })
    lock(false)
    if (result.error) return fail(result.error)
    close()
    toast(previous ? '续聊便签已更新。' : '已留存。下次从会话记录旁的「续聊」打开。')
  }
  return (
    <Modal title={previous ? '编辑续聊便签' : '留到下次'} close={() => !busy && close()}>
      <div className="resume-origin">{line.content.slice(0, 240)}</div>
      <label>
        <span className="row spread">
          下次想接着聊什么？
          <small>
            {note.length} / {noteLimit}
          </small>
        </span>
        <textarea
          aria-label="续聊便签"
          rows={4}
          autoFocus
          readOnly={!book || busy}
          value={note}
          maxLength={noteLimit}
          placeholder="可以留空，只记下这一轮的位置"
          onChange={(e) => write(e.target.value)}
        />
      </label>
      <small>便签只存在本机，不会自动发给模型。删除原会话时一并移除。</small>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="row end">
        <button disabled={busy} onClick={close}>
          取消
        </button>
        <button className="primary" disabled={!book || busy} onClick={save}>
          {previous ? '保存修改' : '保存到续聊'}
        </button>
      </div>
    </Modal>
  )
}

type Props = {
  drafts: Record<string, string>
  close: () => void
  locate: (where: Location, draft?: string) => void
}
const date = new Intl.DateTimeFormat('zh-CN', {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})
export default function Resume({ drafts, close, locate }: Props) {
  const { s, run, confirm, toast } = useApp()
  const { book, setBook, person, busy, lock, error, fail, streaming } = useBook()
  const [saved, view] = useState(false)
  const [query, search] = useState('')
  const [mode, filter] = useState('')
  const [grouped, group] = useState(false)
  const [folded, fold] = useState(new Set<string>())
  const [editing, edit] = useState<{ item: SavedTurn; note: string }>()
  const [picked, pick] = useState<MarkRef[]>()
  const [feedback, report] = useState('')
  const list = useRef<HTMLDivElement>(null)
  const frozen = busy || !!editing || !!picked
  const owner = s.people.find((p) => p.id === person)!
  const term = query.trim().normalize('NFKC').toLowerCase()
  const rows: (ResumeEntry | SavedTurn)[] = saved ? book?.saved || [] : book?.recent || []
  const visible = rows.filter(
    (row) =>
      (!mode || row.mode === mode) &&
      [row.title, row.question, row.answer, 'note' in row ? row.note : ''].some((t) =>
        t.normalize('NFKC').toLowerCase().includes(term),
      ),
  )
  const marks = visible.filter((item): item is SavedTurn => 'revision' in item)
  const groups = grouped && saved ? groupSaved(marks) : undefined
  const selectable = groups ? groups.filter((items) => !folded.has(items[0].room)).flat() : marks
  function reset() {
    fold(new Set())
    report('')
    fail('')
  }
  function focusRow(line: string) {
    requestAnimationFrame(() => {
      const target = Array.from(list.current?.querySelectorAll<HTMLElement>('[data-turn]') || []).find(
        (el) => el.dataset.turn === line,
      )
      if (target) {
        target.scrollIntoView({ block: 'nearest' })
        target.querySelector<HTMLElement>('textarea,.resume-edit')?.focus({ preventScroll: true })
      }
    })
  }
  function cancelEdit() {
    if (editing) focusRow(editing.item.line)
    edit(undefined)
    fail('')
  }
  function dismiss() {
    if (busy) return
    if (editing) return cancelEdit()
    if (picked) return pick(undefined)
    close()
  }
  function startEdit(item: SavedTurn) {
    edit({ item, note: item.note })
    report('')
    fail('')
    focusRow(item.line)
  }
  async function revise() {
    if (!editing || busy) return
    lock(true)
    const { room, line, revision } = editing.item
    const result = await run({
      op: 'resume',
      action: 'revise',
      person,
      room,
      line,
      revision,
      note: editing.note,
    })
    lock(false)
    if (!result.resume) return fail(result.error || '请重新打开清单。')
    setBook(result.resume)
    cancelEdit()
    report('便签已保存')
  }
  function choose(items: SavedTurn[]) {
    pick(items.map(({ line, revision, room }) => ({ line, revision, room })))
  }
  function toggle(item: SavedTurn, checked: boolean) {
    const { room, line, revision } = item
    pick((old) =>
      checked ? [...(old || []), { room, line, revision }] : old?.filter((entry) => entry.line !== line),
    )
  }
  function removeBatch() {
    if (!picked?.length || busy) return
    const items = picked
    confirm(
      '移除选中的 ' + items.length + ' 个续聊标记和对应便签？原对话、草稿和记忆会保留。',
      async () => {
        lock(true)
        const result = await run({ op: 'resume', action: 'removeMany', person, items })
        lock(false)
        if (!result.resume) return fail(result.error || '移除失败，标记已保留。')
        setBook(result.resume)
        pick(undefined)
        reset()
        report('已移除 ' + items.length + ' 个标记')
      },
    )
  }
  async function visit(item: ResumeEntry | SavedTurn, carry = false) {
    if (busy || streaming) return
    report('')
    const { room, line } = item
    const next = carry && 'note' in item ? appendNote(drafts[room] || '', item.note) : undefined
    if (carry && next === undefined) return fail('原会话草稿过长，请先回到原文整理草稿。')
    lock(true)
    const result = await run({
      op: 'resume',
      action: 'open',
      person,
      room,
      line,
      revision: 'revision' in item ? item.revision : undefined,
    })
    lock(false)
    if (!result.page) return fail(result.error || '请重新打开续聊清单。')
    locate({ ...result.page, focus: result.focus }, next)
    if (carry) toast('便签已在原会话草稿中，编辑后可手动发送。')
  }
  function remove({ room, line, revision }: SavedTurn) {
    confirm('移除这轮的续聊标记和便签？原对话和草稿会保留。', async () => {
      lock(true)
      const result = await run({ op: 'resume', person, action: 'remove', room, line, revision })
      lock(false)
      if (result.resume) setBook(result.resume)
      report(result.resume ? '已移除 1 个标记' : '')
      fail(result.error || '')
    })
  }
  function entry(row: ResumeEntry | SavedTurn) {
    const mark = 'note' in row ? row : undefined
    const inline = editing?.item.line === row.line ? editing : undefined
    const checked = !!picked?.some((item) => item.line === row.line)
    return (
      <section className={'resume-row' + (checked ? ' picked' : '')} data-turn={row.line} key={row.line}>
        <div className="row">
          {picked && mark && (
            <input
              type="checkbox"
              aria-label={'选择 ' + row.question}
              checked={checked}
              disabled={busy}
              onChange={(e) => toggle(mark, e.target.checked)}
            />
          )}
          {groups ? (
            <strong className="grow clip" title={row.question}>
              {row.question}
            </strong>
          ) : (
            <>
              <small className="resume-mode">{row.mode}</small>
              <strong className="grow clip" title={row.title}>
                {row.title +
                  (Array.from(row.title).length === 30 &&
                  row.question.length > row.title.length &&
                  row.question.startsWith(row.title)
                    ? '…'
                    : '')}
              </strong>
              {!!drafts[row.room]?.trim() && <small className="resume-draft">有草稿</small>}
            </>
          )}
          <small>{date.format(row.time)}</small>
        </div>
        {!groups && (row.title !== row.question || !row.answer) && (
          <p className="clip">我 · {row.question}</p>
        )}
        {row.answer && (
          <p className="clip">
            {owner.name} · {row.answer}
          </p>
        )}
        {inline ? (
          <form
            className="resume-inline"
            onSubmit={(event) => {
              event.preventDefault()
              void revise()
            }}
          >
            <label>
              <textarea
                aria-label="编辑清单便签"
                rows={3}
                maxLength={noteLimit}
                value={inline.note}
                placeholder="留空可只保留位置"
                readOnly={busy}
                onChange={(e) => edit({ ...inline, note: e.target.value })}
              />
            </label>
            <div className="row">
              <small className="grow">
                {inline.note.length} / {noteLimit}
              </small>
              <button type="button" onClick={cancelEdit} disabled={busy}>
                取消
              </button>
              <button
                className="primary"
                type="submit"
                disabled={busy || inline.note.trim() === inline.item.note}
              >
                保存便签
              </button>
            </div>
          </form>
        ) : (
          <>
            {mark?.note && <div className="resume-note">{mark.note}</div>}
            {!picked && (
              <div className="row resume-actions">
                {mark && (
                  <>
                    <button
                      className="resume-remove"
                      aria-label="移除标记"
                      title="移除标记和便签"
                      disabled={frozen}
                      onClick={() => remove(mark)}
                    >
                      <Trash />
                    </button>
                    <button className="resume-edit" onClick={() => startEdit(mark)} disabled={frozen}>
                      <PencilSimple />
                      {mark.note ? '编辑便签' : '写便签'}
                    </button>
                  </>
                )}
                <span className="grow" />
                <button className="resume-open" disabled={frozen || streaming} onClick={() => visit(row)}>
                  {saved ? '回到原文' : '打开会话'}
                  <ArrowUpRight />
                </button>
                {mark?.note && (
                  <button
                    className="primary"
                    disabled={frozen || streaming}
                    onClick={() => visit(mark, true)}
                  >
                    <ArrowBendUpLeft />
                    带上便签
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </section>
    )
  }
  return (
    <Modal
      title="续聊清单"
      close={dismiss}
      actions={<span className="clip resume-owner">{owner.name}</span>}
    >
      <div className="row resume-tabs">
        <button
          aria-pressed={!saved}
          disabled={frozen}
          onClick={() => {
            view(false)
            reset()
          }}
        >
          最近会话
        </button>
        <button
          aria-pressed={saved}
          disabled={frozen}
          onClick={() => {
            view(true)
            reset()
          }}
        >
          <Flag weight={saved ? 'fill' : 'regular'} />
          留到下次{book && <span aria-hidden>{book.saved.length}</span>}
        </button>
        {saved && (
          <div className="row end grow resume-tools">
            <button
              aria-pressed={grouped}
              disabled={frozen}
              onClick={() => {
                group(!grouped)
                reset()
              }}
            >
              <ListBullets />
              按会话分组
            </button>
            <button
              disabled={frozen || !selectable.length}
              onClick={() => {
                report('')
                fail('')
                pick([])
              }}
            >
              <Checks />
              整理
            </button>
          </div>
        )}
      </div>
      <div className="row resume-filter">
        <input
          className="grow"
          type="search"
          aria-label="搜索续聊"
          autoFocus
          maxLength={100}
          disabled={frozen}
          placeholder={saved ? '搜索标题、对话片段或便签' : '搜索最近 12 个会话的标题和片段'}
          value={query}
          onChange={(e) => {
            search(e.target.value)
            reset()
          }}
        />
        <select
          aria-label="续聊模式"
          value={mode}
          disabled={frozen}
          onChange={(e) => {
            filter(e.target.value)
            reset()
          }}
        >
          <option value="">全部模式</option>
          <option>陪伴</option>
          <option>编程</option>
        </select>
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="resume-list" ref={list} key={JSON.stringify([saved, grouped, mode, term, !!picked])}>
        {!visible.length && (
          <p className="resume-empty">
            {!book
              ? error
                ? ''
                : '读取中…'
              : mode || term
                ? '没有匹配的对话，换个词或模式试试。'
                : saved
                  ? '在自己的提问下点「留到下次」，就能从这里回到那一轮。'
                  : '与' + owner.name + '聊上几句后，最近的会话会出现在这里。'}
          </p>
        )}
        {groups
          ? groups.map((items) => {
              const { room, mode, title } = items[0]
              const collapsed = folded.has(room)
              return (
                <div key={room} className="resume-group">
                  <button
                    className="resume-heading"
                    aria-expanded={!collapsed}
                    disabled={frozen}
                    onClick={() => {
                      const next = new Set(folded)
                      if (collapsed) next.delete(room)
                      else next.add(room)
                      fold(next)
                    }}
                  >
                    {collapsed ? <CaretRight /> : <CaretDown />}
                    <small className="resume-mode">{mode}</small>
                    <strong className="clip grow" title={title}>
                      {title}
                    </strong>
                    {!!drafts[room]?.trim() && <small className="resume-draft">有草稿</small>}
                    <small>{items.length} 条</small>
                  </button>
                  {!collapsed && items.map(entry)}
                </div>
              )
            })
          : visible.map(entry)}
      </div>
      {picked ? (
        <div className="row resume-batch">
          <button
            disabled={busy}
            onClick={() => choose(picked.length === selectable.length ? [] : selectable)}
          >
            {picked.length === selectable.length ? '取消全选' : '全选这 ' + selectable.length + ' 条'}
          </button>
          <span className="grow" />
          <button disabled={busy} onClick={() => pick(undefined)}>
            退出整理
          </button>
          <button className="danger" disabled={busy || !picked.length} onClick={removeBatch}>
            移除所选（{picked.length}）
          </button>
        </div>
      ) : (
        <small role="status" className={feedback ? 'resume-feedback' : ''}>
          {editing
            ? '只修改本机便签，留空可以保留位置。'
            : feedback ||
              (streaming
                ? '正在回复，结束后可打开其他会话。'
                : saved
                  ? '「带上便签」会追加到原会话草稿，发送前可以修改。'
                  : '按最近提问排序。打开后会定位到原会话的最后一轮。')}
        </small>
      )}
    </Modal>
  )
}

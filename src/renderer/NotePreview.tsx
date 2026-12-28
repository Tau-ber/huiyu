import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  acceptsNote,
  notePositionLabel,
  sameNoteConflict,
  sources,
  type Note,
  type NotePosition,
  type NoteCheck,
  type NoteSource,
  type parseNotes,
} from '../shared/notes'

export type PreviewData = ReturnType<typeof parseNotes> & { priorBatches?: string[] }
export type Submission = {
  notes: (Note & { position: NotePosition })[]
  reviewed: PreviewData['notes']
}
export interface PreviewProps {
  data: PreviewData
  update: (rows: PreviewProps['data']['notes']) => void
  person: string
  source: NoteSource
  busy: boolean
  warn: (message: string) => void
  reset: () => void
  submit: (selection: Submission) => void
}

type Choice = { picked: Set<number>; notice: string }
const empty = (): Choice => ({ picked: new Set(), notice: '' })

export function useNoteChoice() {
  return useState(empty)
}
export type AppendProps = {
  append: (checking: boolean) => ReactNode
  selection: ReturnType<typeof useNoteChoice>
}

// Include the whole chain for comparison, but switching a checkbox replaces
// only direct matches. An edit can bridge two otherwise independent originals.
function related(index: number, checks: NoteCheck[]) {
  const rows = new Set([index])
  for (const i of rows) for (const j of checks[i].duplicates ?? []) rows.add(j)
  return rows
}

type Row = PreviewData['notes'][number]
type Outside = (row: Row) => Row | undefined
type PreviewCheck = NoteCheck & { peer?: Row }
type Review = { notes: Note[]; checks: PreviewCheck[]; person: string }

// Keep local evidence out of IPC. conflictRows always indexes the current
// slice, never the whole import. Source changes apply to a whole file.
export function withPeers(checks: NoteCheck[], rows: Row[], outside?: Outside): PreviewCheck[] {
  const sourcesByFile = new Map(rows.map((r) => [r.fileIndex, r.source]))
  return checks.map((issue, i) => {
    if (issue.blocked) return issue
    const j = issue.conflictRows?.[0]
    const other = j === undefined ? outside?.(rows[i]) : rows[j]
    if (!other) return issue
    const peer = { ...other, source: sourcesByFile.get(other.fileIndex) ?? other.source }
    return { ...issue, peer, conflict: issue.conflict ?? peer.text.trim() }
  })
}

// Rows only grow by appending. An unchanged first warning can hide another
// conflicting row, so compare the affected texts as well as the visible hint.
function needsReview(i: number, next: Review, prior?: Review) {
  const issue = next.checks[i]
  if (!issue.conflict) return false
  if (
    !prior ||
    prior.notes[i]?.text !== next.notes[i].text ||
    prior.checks[i]?.conflict !== issue.conflict ||
    prior.checks[i]?.peer?.text !== issue.peer?.text ||
    !sameNoteConflict(prior.checks[i]?.existing, issue.existing)
  )
    return true
  return issue.conflictRows?.some(
    (j) => prior.notes[j]?.text !== next.notes[j].text || !prior.checks[i].conflictRows?.includes(j),
  )
}

function reconcile(old: Choice, next: Review, prior?: Review): Choice {
  const { checks } = next
  const previousCount = prior?.notes.length ?? 0
  const picked = new Set(old.picked)
  let conflicts = 0
  for (const i of old.picked) {
    const issue = checks[i]
    if (issue.blocked || issue.duplicates?.some((j) => j >= previousCount || old.picked.has(j))) {
      picked.delete(i)
    } else if (needsReview(i, next, prior)) {
      picked.delete(i)
      conflicts++
    }
  }
  const removed = old.picked.size - picked.size
  const appended = previousCount > 0 && checks.length > previousCount
  if (!removed) return appended ? { picked, notice: '已追加笔记，请核对来源并勾选。' } : old
  if (!previousCount)
    return { picked, notice: '合并核对后，可能冲突、重复或不可用的条目已取消勾选，请复核。' }
  if (removed === conflicts) {
    const action = appended ? '追加' : '改写'
    return { picked, notice: `${action}后发现冲突，已取消 ${removed} 条勾选。请重新勾选要保留的条目。` }
  }
  return {
    picked,
    notice: appended
      ? '追加后发现重复或冲突，已取消相关勾选，请重新核对。'
      : '改写后部分勾选重复、冲突或不可用，已取消这些勾选，请重新核对。',
  }
}

export function NoteConflict({ issue, id }: { issue: PreviewCheck; id: string }) {
  const old = issue.existing
  const peer = issue.peer
  const batch = old?.importBatch
  return (
    <div className="note-warning" id={id}>
      <small className="note-conflict">可能冲突 · {issue.conflict}</small>
      {old && (
        <small>
          已有记忆 · {old.enabled ? '已启用' : '已停用'}
          {batch?.changed && ' · 已改动'}
          {batch && (
            <>
              {' '}
              · {old.origin} · {notePositionLabel(batch.position)}
              <br />
              导入于 {new Date(batch.at).toLocaleString('zh-CN', { hour12: false })} ·{' '}
            </>
          )}
          {!batch && ' · '}单独勾选可另存，旧项不变。
        </small>
      )}
      {peer && (
        <small>
          同批待核 · {peer.source} · 文件 {peer.fileIndex + 1} · 第 {peer.line} 行{old && ' · ' + peer.text}
        </small>
      )}
    </div>
  )
}

export function NotePreview({
  data,
  update,
  append,
  returnToList,
  selection,
  baseline,
  outside,
  person,
  source,
  busy,
  warn,
  reset,
  submit,
}: PreviewProps &
  (
    | (AppendProps & { returnToList?: never; baseline?: never; outside?: never })
    | {
        append?: never
        selection?: never
        baseline: PreviewProps['data']['notes']
        outside: Outside
        returnToList: (selection: Set<number>) => void
      }
  )) {
  const rows = data.notes
  const [review, check] = useState<Review>()
  const draftChoice = useState(() =>
    returnToList ? { picked: new Set(rows.keys()), notice: '' } : empty(),
  )
  const [{ picked, notice }, choose] = selection ?? draftChoice
  const [view, show] = useState<'all' | 'files' | number>('all')
  const back = useRef('')
  const files = new Map<number, (typeof rows)[number]>()
  for (const row of rows) if (!files.has(row.fileIndex)) files.set(row.fileIndex, row)
  const mixed = new Set(rows.map((r) => r.source ?? source)).size > 1

  // Checks need no location. Never forward the file name, even on confirmation.
  const notes = useMemo(
    () =>
      rows.map(({ original, text, day, source: origin }) => ({
        original,
        text,
        day,
        source: origin ?? source,
      })),
    [rows, source],
  )

  const checks = review?.notes === notes && review.person === person ? review.checks : undefined
  const comparing = typeof view === 'number' && checks ? related(view, checks) : undefined
  useEffect(() => {
    if (checks) return
    let live = true
    const id = setTimeout(async () => {
      try {
        const result = await window.companion.run({
          op: 'checkNotes',
          reviewHistory: true,
          person,
          source,
          notes,
          priorBatches: data.priorBatches,
        })
        if (!live) return
        const current = result.noteChecks
        if (!current || current.length !== notes.length) {
          warn(result.error || '核对失败，请重新选择。')
          return
        }
        const next = { notes, checks: withPeers(current, rows, outside), person }
        check(next)
        choose((old) => reconcile(old, next, review?.person === person ? review : undefined))
      } catch {
        if (live) warn('核对失败，请重新选择。')
      }
    }, 120)
    return () => {
      live = false
      clearTimeout(id)
    }
  }, [checks, review, notes, rows, outside, source, person, warn, choose, data.priorBatches])

  function change(next: typeof rows) {
    warn('')
    update(next)
  }

  function setSource(index: number, next: NoteSource) {
    choose((old) => ({
      picked: new Set([...old.picked].filter((i) => rows[i].fileIndex !== index)),
      notice: '文件 ' + (index + 1) + ' 来源已变更，请重新勾选该文件的条目。',
    }))
    change(rows.map((r) => (r.fileIndex === index ? { ...r, source: next } : r)))
  }

  function toggle(i: number, enabled: boolean) {
    if (!checks || checks[i].blocked) return
    choose((old) => {
      const next = new Set(old.picked)
      if (!enabled) {
        next.delete(i)
        return { picked: next, notice: '' }
      }
      const replaced = checks[i].duplicates?.filter((j) => next.delete(j)) ?? []
      next.add(i)
      return {
        picked: next,
        notice: replaced.length
          ? '已改选第 ' + (i + 1) + ' 条，取消了 ' + replaced.length + ' 条重复项。'
          : '',
      }
    })
  }

  function inspect(target: 'files' | number, from: HTMLButtonElement) {
    back.current = from.id
    show(target)
  }
  function finish() {
    show('all')
    const id = back.current
    if (id) requestAnimationFrame(() => document.getElementById(id)?.focus())
  }

  const automatic = checks?.flatMap((c, i) => (c.blocked || c.conflict || c.duplicates ? [] : [i])) ?? []
  const selected = notes.flatMap((note, i) =>
    picked.has(i) && checks && !checks[i].blocked
      ? [
          {
            ...note,
            checkedAgainst: checks[i].existing,
            position: { fileNumber: rows[i].fileIndex + 1, line: rows[i].line },
          },
        ]
      : [],
  )
  if (view === 'files')
    return <NoteFiles files={files} source={source} setSource={setSource} finish={finish} />

  return (
    <>
      <div className="row spread note-tools-line">
        <strong>
          {comparing
            ? '对照重复笔记 · ' + comparing.size + ' 条'
            : (mixed ? '多个来源' : notes[0].source) + ' · ' + rows.length + ' 条待核对'}
        </strong>
        {comparing ? (
          <small>勾选另一条即可改选</small>
        ) : (
          <div className="row">
            <button id="note-origins" disabled={busy} onClick={(e) => inspect('files', e.currentTarget)}>
              文件来源
            </button>
            <button
              disabled={busy || !checks || (!picked.size && !automatic.length)}
              onClick={() => choose(picked.size ? empty() : { picked: new Set(automatic), notice: '' })}
            >
              {picked.size ? '清空选择' : '选择无冲突项'}
            </button>
          </div>
        )}
      </div>
      <div className="note-scroll" data-comparing={!!comparing} aria-label="笔记预览" aria-busy={!checks}>
        {rows.map((item, i) => {
          if (comparing && !comparing.has(i)) return null
          const issue = checks?.[i]
          const peers = issue?.duplicates
          const matches = peers?.filter((j) => picked.has(j)) ?? []
          const label = 'note-meta-' + i
          return (
            <div key={i} className="note-row" data-picked={picked.has(i)}>
              <label className="row">
                <input
                  type="checkbox"
                  aria-label={'选择第 ' + (i + 1) + ' 条'}
                  aria-describedby={
                    label + ' ' + label + '-day' + (issue?.conflict ? ' note-conflict-' + i : '')
                  }
                  checked={picked.has(i)}
                  disabled={busy || !issue || !!issue.blocked}
                  onChange={(e) => toggle(i, e.target.checked)}
                />
                <span className="clip grow" title={item.file}>
                  {item.file}
                </span>
                <small id={label + '-day'}>
                  {item.text !== item.original ? '已编辑 · ' : ''}
                  {item.day || '日期未知'}
                </small>
              </label>
              <small id={label} className="note-location">
                第 {i + 1} 条 · {notes[i].source} · 文件 {item.fileIndex + 1} · 第 {item.line} 行
              </small>
              {comparing ? (
                <div className="note-copy">{item.text}</div>
              ) : (
                <textarea
                  aria-label={'第 ' + (i + 1) + ' 条内容'}
                  disabled={busy}
                  rows={2}
                  maxLength={2000}
                  value={item.text}
                  onChange={(e) => {
                    const text = e.target.value
                    choose((old) => ({ ...old, notice: '' }))
                    change(rows.map((row, j) => (j === i ? { ...row, text } : row)))
                  }}
                />
              )}
              {comparing && item.text !== item.original && <small>原文 · {item.original}</small>}
              {issue?.blocked && <small>{issue.blocked} · 将跳过</small>}
              {issue?.conflict && <NoteConflict issue={issue} id={'note-conflict-' + i} />}
              {peers && (
                <div className="row spread note-match">
                  <small>
                    本批重复 ·{' '}
                    {picked.has(i)
                      ? '已选此条'
                      : matches.length
                        ? '改选将替换第 ' + matches.map((j) => j + 1).join('、') + ' 条'
                        : '与第 ' +
                          peers
                            .slice(0, 3)
                            .map((j) => j + 1)
                            .join('、') +
                          ' 条' +
                          (peers.length > 3 ? '等' : '') +
                          ' 重复'}
                  </small>
                  {!comparing && (
                    <button
                      id={'note-compare-' + i}
                      disabled={busy}
                      aria-label={'对照第 ' + (i + 1) + ' 条的重复项'}
                      onClick={(e) => inspect(i, e.currentTarget)}
                    >
                      对照来源
                    </button>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>
      <small role="status">
        {notice ||
          (checks?.some((c) => c.duplicates)
            ? '批量选择会跳过重复项。请勾选要保留的来源，导入后默认停用。'
            : '只保存勾选项，默认停用，不覆盖原记忆。')}
        {data.skipped ? '已略过 ' + data.skipped + ' 行链接、标记或不支持的内容。' : ''}
      </small>
      <div className="row end">
        {comparing ? (
          <>
            <small>
              本组已选 {[...comparing].filter((i) => picked.has(i)).length} 条 · 全批 {picked.size} 条
            </small>
            <button className="primary" autoFocus onClick={finish}>
              完成对照
            </button>
          </>
        ) : (
          <>
            {returnToList ? (
              <button disabled={busy} onClick={() => returnToList(picked)}>
                {rows.some((n, i) => n.text !== baseline[i].text) ? '放弃改写，返回分段' : '返回分段'}
              </button>
            ) : (
              <>
                {append(!checks)}
                <button id="note-replace" disabled={busy} onClick={reset}>
                  重新选择
                </button>
              </>
            )}
            <button
              className="primary"
              disabled={busy || !selected.length}
              onClick={() => submit({ notes: selected, reviewed: rows })}
            >
              确认导入 {selected.length} 条
            </button>
          </>
        )}
      </div>
    </>
  )
}

export function NoteFiles({
  files,
  source,
  setSource,
  finish,
}: {
  files: Map<number, PreviewProps['data']['notes'][number]>
  source: NoteSource
  setSource: (id: number, next: NoteSource) => void
  finish: () => void
}) {
  return (
    <>
      <strong>按文件指定来源</strong>
      <div className="note-scroll">
        {[...files].map(([index, item]) => (
          <label key={index} className="row note-row note-file">
            <span className="note-file-info">
              <span className="clip" title={item.file}>
                文件 {index + 1} · {item.file}
              </span>
              <small className="clip">
                首条 · {item.day || '日期未知'} · {item.text}
              </small>
            </span>
            <select
              aria-label={'文件 ' + (index + 1) + ' 的来源'}
              value={item.source ?? source}
              onChange={(e) => {
                const next = e.target.value as NoteSource
                if (sources.includes(next) && acceptsNote(next, item.file)) setSource(index, next)
              }}
            >
              {sources.map((s) => (
                <option key={s} disabled={!acceptsNote(s, item.file)}>
                  {s}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <small>更改来源会保留改稿，取消该文件的勾选。已保存的记忆不变。</small>
      <div className="row end">
        <button className="primary" autoFocus onClick={finish}>
          返回预览
        </button>
      </div>
    </>
  )
}

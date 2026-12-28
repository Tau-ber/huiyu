import { useEffect, useMemo, useRef, useState } from 'react'
import { indexNotes } from '../shared/note-index'
import { maxNotes, type NoteCheck, type NoteSource } from '../shared/notes'
import {
  NotePreview,
  NoteFiles,
  NoteConflict,
  withPeers,
  type PreviewProps,
  type AppendProps,
} from './NotePreview'

type Props = PreviewProps & AppendProps & { count: number }
type Rows = Props['data']['notes']

function jumpToEnd(list: HTMLDivElement) {
  list.scrollTop = list.scrollHeight
  const row = list.lastElementChild
  if (row instanceof HTMLElement) (row.querySelector<HTMLInputElement>('input:enabled') ?? row).focus()
}

export function NoteSegments(props: Props) {
  const { data, source, person, warn, reset, busy, selection, append, count, update, submit } = props
  const [{ picked: selected, notice }, choose] = selection
  const rows = data.notes
  const index = useMemo(() => indexNotes(rows), [rows])
  const files = useMemo(() => {
    const result = new Map<number, Rows[number]>()
    for (const row of rows) if (!result.has(row.fileIndex)) result.set(row.fileIndex, row)
    return result
  }, [rows])
  const [byFile, filter] = useState(-1)
  const [sources, showSources] = useState(false)
  const multiple = count > 1
  const [query, search] = useState('')
  const [page, turn] = useState(0)
  const [compare, inspect] = useState<number>()
  const [part, flip] = useState(0)
  const report = (notice: string) => choose((old) => ({ ...old, notice }))
  const [draft, edit] = useState<Rows>()
  const [review, checked] = useState<{ page: number[]; checks: NoteCheck[] }>()
  const scroll = useRef<HTMLDivElement>(null)
  const destination = useRef<number | undefined>(undefined)
  const [last, focusLast] = useState(false)
  const matches = useMemo(() => {
    if (compare !== undefined) return index.related(compare)
    const term = query.trim().toLowerCase()
    const ids: number[] = []
    rows.forEach((r, i) => {
      if (byFile >= 0 && r.fileIndex !== byFile) return
      if (
        !term ||
        r.day.includes(term) ||
        r.text.toLowerCase().includes(term) ||
        (r.original !== r.text && r.original.toLowerCase().includes(term))
      )
        ids.push(i)
    })
    return ids
  }, [query, compare, byFile, index, rows])
  const comparing = compare !== undefined
  const offset = (comparing ? part : page) * maxNotes
  const visible = useMemo(() => matches.slice(offset, offset + maxNotes), [matches, offset])
  const checks = useMemo(
    () =>
      review?.page === visible
        ? withPeers(
            review.checks,
            visible.map((i) => rows[i]),
            index.outside(visible),
          )
        : undefined,
    [review, visible, rows, index],
  )
  const ordered = useMemo(() => [...selected].sort((a, b) => a - b), [selected])
  const outside = useMemo(() => index.outside(ordered), [index, ordered])

  // The main process only sees the visible slice, then the explicit selection.
  useEffect(() => {
    if (draft || sources || !visible.length) return
    let live = true
    const timer = setTimeout(async () => {
      try {
        const notes = visible.map((i) => {
          const { text, original, day } = rows[i]
          return { text, original, day, source: rows[i].source ?? source }
        })
        const r = await window.companion.run({
          op: 'checkNotes',
          reviewHistory: true,
          person,
          source,
          notes,
          priorBatches: data.priorBatches,
        })
        if (!live) return
        if (r.noteChecks?.length !== notes.length) return warn(r.error || '核对失败，请重新选择。')
        checked({ page: visible, checks: r.noteChecks })
      } catch {
        if (live) warn('核对失败，请重新选择。')
      }
    }, 100)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [visible, draft, sources, rows, person, source, warn, data.priorBatches])

  useEffect(() => {
    const list = scroll.current
    if (!list) return
    list.scrollTop = last ? list.scrollHeight : 0
    if (!checks) return
    if (destination.current !== undefined) {
      document.getElementById('group-' + destination.current)?.focus()
      destination.current = undefined
    } else if (last) jumpToEnd(list)
  }, [visible, checks, last, draft])

  function move(index: number, end = false) {
    warn('')
    report('')
    focusLast(end)
    if (comparing) flip(index)
    else turn(index)
    if (end && last && scroll.current && checks) jumpToEnd(scroll.current)
  }
  function toggle(i: number) {
    const next = new Set(selected)
    const replaced = index.replacements(i, selected)
    if (!next.delete(i)) {
      for (const j of replaced) next.delete(j)
      next.add(i)
    }
    if (next.size > maxNotes) return report('一次最多 120 条，请先取消一条。')
    choose({
      picked: next,
      notice: replaced.length
        ? '已改选第 ' + (i + 1) + ' 条，替换第 ' + replaced.map((j) => j + 1).join('、') + ' 条。'
        : '',
    })
  }

  function setSource(id: number, next: NoteSource) {
    update(rows.map((r) => (r.fileIndex === id ? { ...r, source: next } : r)))
    choose({
      picked: new Set(ordered.filter((i) => rows[i].fileIndex !== id)),
      notice: '文件 ' + (id + 1) + ' 来源已变更，请重新勾选该文件的条目。',
    })
  }

  if (sources)
    return (
      <NoteFiles
        files={files}
        source={source}
        setSource={setSource}
        finish={() => {
          showSources(false)
          requestAnimationFrame(() => document.getElementById('note-origins')?.focus())
        }}
      />
    )
  if (draft)
    return (
      <NotePreview
        source={source}
        person={person}
        warn={warn}
        reset={reset}
        busy={busy}
        submit={submit}
        baseline={ordered.map((i) => rows[i])}
        outside={outside}
        data={{ ...data, notes: draft }}
        update={edit}
        returnToList={(kept) => {
          // Source is a property of the file, even for rows outside this draft.
          const changed = new Map<number, NoteSource>()
          draft.forEach((r, j) => {
            if (r.source !== rows[ordered[j]].source) changed.set(r.fileIndex, r.source ?? source)
          })
          if (changed.size)
            update(
              rows.map((r) => (changed.has(r.fileIndex) ? { ...r, source: changed.get(r.fileIndex) } : r)),
            )
          choose({
            picked: new Set([...kept].map((j) => ordered[j])),
            notice: '已返回分段，保留来源和本次勾选。',
          })
          checked(undefined)
          warn('')
          edit(undefined)
        }}
      />
    )

  const eligible = visible.filter(
    (i, j) =>
      checks && !checks[j].blocked && !checks[j].conflict && !index.duplicates(i) && !selected.has(i),
  )
  const total = matches.length
  const end = offset + visible.length
  return (
    <>
      <div className="row spread note-segment-source">
        {multiple ? (
          comparing ? (
            <strong>对照范围 · 全部 {files.size} 份文件</strong>
          ) : (
            <select
              aria-label="筛选文件"
              value={byFile}
              disabled={busy}
              onChange={(e) => {
                filter(Number(e.target.value))
                move(0)
              }}
            >
              <option value={-1}>全部 {files.size} 份文件</option>
              {[...files].map(([id, r]) => (
                <option key={id} value={id}>
                  文件 {id + 1} · {r.source ?? source} · {r.file}
                </option>
              ))}
            </select>
          )
        ) : (
          <strong className="clip" title={rows[0].file}>
            {rows[0].source ?? source} · {rows[0].file}
          </strong>
        )}
        <small>
          共 {rows.length} 条{data.skipped ? ' · 另过滤 ' + data.skipped + ' 行' : ''}
        </small>
        {!comparing && (
          <button
            id="note-origins"
            disabled={busy}
            onClick={() => {
              warn('')
              focusLast(false)
              showSources(true)
            }}
          >
            文件来源
          </button>
        )}
        <button
          disabled={busy || !selected.size}
          onClick={() => {
            choose({ picked: new Set(), notice: '已清空各段勾选。' })
          }}
        >
          清空选择
        </button>
      </div>
      {comparing ? (
        <div className="row spread">
          <strong>对照重复笔记 · {total} 条</strong>
          <button
            autoFocus
            onClick={() => {
              destination.current = compare
              inspect(undefined)
              focusLast(false)
            }}
          >
            完成对照
          </button>
        </div>
      ) : (
        <div className="row note-segment-search">
          <input
            type="search"
            placeholder="查找正文或日期"
            aria-label="查找正文或日期"
            value={query}
            onChange={(e) => {
              search(e.target.value)
              move(0)
            }}
          />
          <button
            title={
              selected.size + eligible.length > maxNotes
                ? '本段可选数超出剩余额度，请逐条勾选'
                : '跳过重复项和可能与同批笔记或已有记忆冲突的条目'
            }
            disabled={busy || !eligible.length || selected.size + eligible.length > maxNotes}
            onClick={() => {
              choose({
                picked: new Set([...selected, ...eligible]),
                notice: '已选本段 ' + eligible.length + ' 条，跳过重复和提示冲突的条目。',
              })
            }}
          >
            选本段无冲突项
          </button>
        </div>
      )}
      <div className="row spread note-pager">
        <small aria-live="polite">
          {total
            ? (comparing || byFile >= 0 || query.trim() ? '匹配 ' : '第 ') +
              (offset + 1) +
              '–' +
              end +
              ' / ' +
              total +
              ' 条'
            : '没有匹配的笔记'}
        </small>
        <div className="row">
          <button disabled={!offset} onClick={() => move(0)}>
            首段
          </button>
          <button disabled={!offset} onClick={() => move(offset / maxNotes - 1)}>
            上一段
          </button>
          <button disabled={end >= total} onClick={() => move(end / maxNotes)}>
            下一段
          </button>
          <button disabled={!total} onClick={() => move(Math.floor((total - 1) / maxNotes), true)}>
            末条
          </button>
        </div>
      </div>
      <div
        className="note-scroll note-segments"
        data-comparing={comparing}
        ref={scroll}
        aria-label="分段预览"
        aria-busy={!!total && !checks}
      >
        {visible.map((i, j) => {
          const r = rows[i],
            replaced = index.replacements(i, selected),
            issue = checks?.[j]
          return (
            <div
              className="note-row"
              key={i}
              data-picked={selected.has(i)}
              tabIndex={-1}
              role="group"
              aria-label={
                issue?.blocked ? '第 ' + (i + 1) + ' 条 · ' + issue.blocked + '，将跳过' : undefined
              }
            >
              <label className="row">
                <input
                  type="checkbox"
                  aria-label={'选择第 ' + (i + 1) + ' 条'}
                  aria-describedby={
                    'body-' +
                    i +
                    ' meta-' +
                    i +
                    (multiple ? ' file-' + i : '') +
                    (issue?.conflict ? ' note-conflict-' + i : '')
                  }
                  disabled={busy || !issue || !!issue.blocked}
                  checked={selected.has(i)}
                  onChange={() => toggle(i)}
                />
                <small id={'meta-' + i}>
                  第 {i + 1} 条 · 第 {r.line} 行 · {r.day || '日期未知'}
                </small>
              </label>
              {multiple && (
                <small className="note-location" id={'file-' + i}>
                  {r.source ?? source} · 文件 {r.fileIndex + 1} · {r.file}
                </small>
              )}
              <div className="note-copy" id={'body-' + i}>
                {r.text}
              </div>
              {r.text !== r.original && (
                <div className="row spread note-match">
                  <small>已编辑 · 原文 {r.original}</small>
                  {!comparing && (
                    <button
                      disabled={busy}
                      onClick={() => {
                        update(rows.map((n, j) => (j === i ? { ...n, text: n.original } : n)))
                        const picked = new Set(selected)
                        picked.delete(i)
                        move(0)
                        choose({ picked, notice: '已恢复原文，请重新勾选。' })
                      }}
                    >
                      恢复原文
                    </button>
                  )}
                </div>
              )}
              {issue?.blocked && <small>{issue.blocked} · 将跳过</small>}
              {issue?.conflict && <NoteConflict issue={issue} id={'note-conflict-' + i} />}
              {index.duplicates(i) && (
                <div className="row spread note-match">
                  <small>
                    {selected.has(i)
                      ? '已选此条'
                      : replaced.length
                        ? '改选将替换第 ' + replaced.map((j) => j + 1).join('、') + ' 条'
                        : '有重复的原文或改稿'}
                  </small>
                  {!comparing && (
                    <button
                      disabled={busy}
                      id={'group-' + i}
                      aria-label={'对照第 ' + (i + 1) + ' 条的重复项'}
                      onClick={() => {
                        inspect(i)
                        flip(0)
                        focusLast(false)
                        report('')
                      }}
                    >
                      {multiple ? '对照来源' : '对照日期'}
                    </button>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>
      <small role="status">{notice || '跨段保留勾选。下一步可改写和核对，确认导入前不会保存。'}</small>
      <div className="row end">
        {!comparing && append(!!total && !checks)}
        <button id="note-replace" onClick={reset} disabled={busy}>
          重新选择
        </button>
        <button
          className="primary"
          disabled={busy || !selected.size}
          onClick={() => {
            warn('')
            edit(ordered.map((i) => rows[i]))
          }}
        >
          核对已选 {selected.size} / {maxNotes}
        </button>
      </div>
    </>
  )
}

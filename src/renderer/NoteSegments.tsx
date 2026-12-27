import { useEffect, useMemo, useRef, useState } from 'react'
import { memoryKey } from '../shared/memory-key'
import { maxNotes, type NoteCheck } from '../shared/notes'
import { NotePreview, type PreviewProps } from './NotePreview'

type Props = Omit<PreviewProps, 'update'>
type Rows = Props['data']['notes']

// Index the immutable originals once. Even a file full of identical lines
// needs just one bucket, never a pairwise list of every duplicate.
function indexNotes(rows: Rows) {
  const groups = new Map<string, number[]>()
  const keys = rows.map(({ original }, i) => {
    const key = memoryKey(original)
    const list = groups.get(key)
    if (list) list.push(i)
    else groups.set(key, [i])
    return key
  })
  return { groups, keys }
}

function jumpToEnd(list: HTMLDivElement) {
  list.scrollTop = list.scrollHeight
  const row = list.lastElementChild
  if (row instanceof HTMLElement) (row.querySelector<HTMLInputElement>('input:enabled') ?? row).focus()
}

export function NoteSegments(props: Props) {
  const { data, source, person, warn, reset, busy } = props
  const rows = data.notes
  const { groups, keys } = useMemo(() => indexNotes(rows), [rows])
  const [selected, pick] = useState(new Map<string, number>())
  const [query, search] = useState('')
  const [page, turn] = useState(0)
  const [compare, inspect] = useState<number>()
  const [part, flip] = useState(0)
  const [notice, report] = useState('')
  const [draft, edit] = useState<Rows>()
  const [review, checked] = useState<{ page: number[]; checks: NoteCheck[] }>()
  const scroll = useRef<HTMLDivElement>(null)
  const destination = useRef<number | undefined>(undefined)
  const [last, focusLast] = useState(false)
  const matches = useMemo(() => {
    if (compare !== undefined) return groups.get(keys[compare])!
    const term = query.trim().toLowerCase()
    const ids: number[] = []
    rows.forEach((r, i) => {
      if (!term || r.day.includes(term) || r.text.toLowerCase().includes(term)) ids.push(i)
    })
    return ids
  }, [query, compare, keys, groups, rows])
  const comparing = compare !== undefined
  const offset = (comparing ? part : page) * maxNotes
  const visible = useMemo(() => matches.slice(offset, offset + maxNotes), [matches, offset])
  const checks = review?.page === visible ? review.checks : undefined
  const ordered = [...selected.values()].sort((a, b) => a - b)

  // The main process only sees the visible slice, then the explicit selection.
  useEffect(() => {
    if (draft || !visible.length) return
    let live = true
    const timer = setTimeout(async () => {
      try {
        const notes = visible.map((i) => {
          const { text, original, day } = rows[i]
          return { text, original, day }
        })
        const r = await window.companion.run({ op: 'checkNotes', person, source, notes })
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
  }, [visible, draft, rows, person, source, warn])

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
    const next = new Map(selected)
    const key = keys[i]
    const previous = next.get(key)
    if (previous === i) next.delete(key)
    else next.set(key, i)
    if (next.size > maxNotes) return report('一次最多 120 条，请先取消一条。')
    pick(next)
    report(
      previous !== undefined && previous !== i
        ? '已改选第 ' + (i + 1) + ' 条，替换第 ' + (previous + 1) + ' 条。'
        : '',
    )
  }

  if (draft)
    return (
      <NotePreview
        {...props}
        data={{ notes: draft, skipped: 0 }}
        update={edit}
        returnToList={(kept) => {
          pick(new Map([...kept].map((j) => [keys[ordered[j]], ordered[j]])))
          checked(undefined)
          warn('')
          report('已返回原文，保留本次勾选。')
          edit(undefined)
        }}
      />
    )

  const eligible = visible.filter(
    (i, j) =>
      checks &&
      !checks[j].blocked &&
      !checks[j].conflict &&
      groups.get(keys[i])!.length === 1 &&
      !selected.has(keys[i]),
  )
  const total = matches.length
  const end = offset + visible.length
  return (
    <>
      <div className="row spread note-segment-source">
        <strong className="clip" title={rows[0].file}>
          {source} · {rows[0].file}
        </strong>
        <small>
          共 {rows.length} 条{data.skipped ? ' · 另过滤 ' + data.skipped + ' 行' : ''}
        </small>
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
                : '跳过全文重复和本段提示冲突的条目'
            }
            disabled={!eligible.length || selected.size + eligible.length > maxNotes}
            onClick={() => {
              const next = new Map(selected)
              for (const i of eligible) next.set(keys[i], i)
              pick(next)
              report('已选本段 ' + eligible.length + ' 条，跳过重复和提示冲突的条目。')
            }}
          >
            选本段无冲突项
          </button>
        </div>
      )}
      <div className="row spread note-pager">
        <small aria-live="polite">
          {total
            ? (comparing || query.trim() ? '匹配 ' : '第 ') +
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
        ref={scroll}
        aria-label="分段预览"
        aria-busy={!!total && !checks}
      >
        {visible.map((i, j) => {
          const r = rows[i],
            key = keys[i],
            count = groups.get(key)!.length,
            chosen = selected.get(key),
            issue = checks?.[j]
          return (
            <div
              className="note-row"
              key={i}
              data-picked={chosen === i}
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
                  aria-describedby={'body-' + i + ' meta-' + i}
                  disabled={!issue || !!issue.blocked}
                  checked={chosen === i}
                  onChange={() => toggle(i)}
                />
                <small id={'meta-' + i}>
                  第 {i + 1} 条 · 第 {r.line} 行 · {r.day || '日期未知'}
                </small>
              </label>
              <div className="note-copy" id={'body-' + i}>
                {r.text}
              </div>
              {issue?.blocked && <small>{issue.blocked} · 将跳过</small>}
              {issue?.conflict && <small className="note-conflict">可能冲突 · {issue.conflict}</small>}
              {count > 1 && (
                <div className="row spread note-match">
                  <small>
                    {chosen === undefined
                      ? '全文共 ' + count + ' 条重复'
                      : chosen === i
                        ? '已选此条'
                        : '改选将替换第 ' + (chosen + 1) + ' 条'}
                  </small>
                  {!comparing && (
                    <button
                      id={'group-' + i}
                      aria-label={'对照第 ' + (i + 1) + ' 条的重复项'}
                      onClick={() => {
                        inspect(i)
                        flip(0)
                        focusLast(false)
                        report('')
                      }}
                    >
                      对照日期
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
        <button onClick={reset} disabled={busy}>
          重新选择
        </button>
        <button
          disabled={!selected.size}
          onClick={() => {
            pick(new Map())
            report('已清空各段勾选。')
          }}
        >
          清空选择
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

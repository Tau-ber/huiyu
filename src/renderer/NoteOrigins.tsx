import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { Memory } from '../shared/api'
import {
  originGroups,
  maxNoteFiles,
  validOriginLine,
  maxNoteBytes,
  notePositionLabel,
  sources,
  type NoteTarget,
  type OriginQuery,
} from '../shared/notes'
import { useApp } from './ui'

const scopes = [
  ['all', '全部'],
  ['enabled', '已启用'],
  ['disabled', '已停用'],
  ['included', '下次带入'],
] as const
type Scope = (typeof scopes)[number][0]
type Search = { query: OriginQuery; scope: Scope; page: number }
export type OriginTarget = NoteTarget & { search?: Search }
export type Locate = { onLocate: (target: OriginTarget) => boolean }
type ListActions = Locate & { close: () => void; disabled?: boolean; current?: string }

export function OriginList({
  rows,
  current,
  search,
  empty,
  disabled,
  onLocate,
  close,
}: ListActions & {
  rows: Memory[]
  search?: Search
  empty: string
}) {
  const { s } = useApp()
  const prefix = useId()
  const active = useRef<HTMLLIElement>(null)
  useEffect(() => {
    const frame = requestAnimationFrame(() => active.current?.scrollIntoView({ block: 'center' }))
    return () => cancelAnimationFrame(frame)
  }, [current, rows])
  return (
    <ul className="note-origins" aria-label={search ? '跨批查找结果' : '本批记忆来源'} tabIndex={0}>
      {rows.map((m) => {
        const batch = m.importBatch!
        return (
          <li key={m.id} ref={m.id === current ? active : undefined} aria-current={m.id === current}>
            <small>
              {m.id === current && '当前条目 · '}
              {m.origin} · {notePositionLabel(batch.position)}
              {batch.changed && ' · 已改动'}
            </small>
            <div id={prefix + m.id}>{m.text}</div>
            {search && (
              <span className="note-imported">
                导入于 {new Date(batch.at).toLocaleString('zh-CN', { hour12: false })}
              </span>
            )}
            <span className="note-locate">
              {m.enabled ? '已启用' : '已停用'}
              <button
                disabled={disabled}
                aria-describedby={prefix + m.id}
                onClick={() => {
                  if (onLocate({ person: s.person, batch: batch.id, id: m.id, search })) close()
                }}
              >
                定位记忆
              </button>
            </span>
          </li>
        )
      })}
      {!rows.length && <li>{empty}</li>}
    </ul>
  )
}

const blank: OriginQuery = { source: '', day: '', file: '', line: '' }
const pageSize = 20

export function OriginSearch({
  initial,
  preview,
  ...actions
}: ListActions & { initial?: Search; preview: ReadonlySet<string> }) {
  const { s } = useApp()
  const [query, setQuery] = useState(initial?.query ?? blank)
  const [scope, setScope] = useState<Scope>(initial?.scope ?? 'all')
  const groups = useMemo(() => originGroups(s.memories, query, preview), [s.memories, query, preview])
  const matches = groups[scope]
  const [page, setPage] = useState(() => {
    const found = matches.findIndex((m) => m.id === actions.current)
    // A disabled item can disappear from the selected scope. Keep the page,
    // without treating a different item at the old position as the current one.
    return found < 0 ? (initial?.page ?? 0) : Math.floor(found / pageSize)
  })
  const last = Math.max(0, Math.ceil(matches.length / pageSize) - 1)
  const index = Math.min(page, last)
  const rows = useMemo(() => matches.slice(index * pageSize, (index + 1) * pageSize), [matches, index])
  function update(fields: Partial<OriginQuery>, nextScope = scope) {
    setQuery({ ...query, ...fields })
    setScope(nextScope)
    setPage(0)
  }
  const invalid = !validOriginLine(query.line)
  return (
    <>
      <div className="note-origin-fields">
        <label>
          工具来源
          <select value={query.source} onChange={(e) => update({ source: e.target.value })}>
            <option value="">全部来源</option>
            {sources.map((source) => (
              <option key={source}>{source}</option>
            ))}
          </select>
        </label>
        <label>
          笔记日期
          <input type="date" value={query.day} onChange={(e) => update({ day: e.target.value })} />
        </label>
        <label>
          本批文件
          <select value={query.file} onChange={(e) => update({ file: e.target.value })}>
            <option value="">全部序号</option>
            {Array.from({ length: maxNoteFiles }, (_, i) => (
              <option key={i} value={i + 1}>
                文件 {i + 1}
              </option>
            ))}
          </select>
        </label>
        <label>
          原行号
          <input
            inputMode="numeric"
            placeholder="不限"
            aria-invalid={!!invalid}
            value={query.line}
            onChange={(e) => update({ line: e.target.value.trim() })}
          />
        </label>
      </div>
      <div className="note-scopes" role="group" aria-label="按导入记忆状态筛选">
        {scopes.map(([key, label]) => (
          <button key={key} aria-pressed={scope === key} onClick={() => update({}, key)}>
            {label} {groups[key].length}
          </button>
        ))}
      </div>
      <div className="row spread note-pager">
        <small role="status">
          {matches.length} 条{last > 0 && ' · 第 ' + (index + 1) + ' / ' + (last + 1) + ' 页'}
        </small>
        <div className="row">
          {last > 0 && (
            <>
              <button disabled={!index} onClick={() => setPage(index - 1)}>
                上一页
              </button>
              <button disabled={index === last} onClick={() => setPage(index + 1)}>
                下一页
              </button>
            </>
          )}
          <button onClick={() => update(blank, 'all')}>清除条件</button>
        </div>
      </div>
      <OriginList
        key={JSON.stringify([index, query, scope])}
        {...actions}
        search={{ query, scope, page: index }}
        rows={rows}
        empty={
          invalid
            ? '请输入 1 到 ' + maxNoteBytes + ' 之间的整数行号。'
            : '没有匹配的导入记忆，请调整查找条件。'
        }
      />
      <small>「下次带入」按当前草稿预览。要停用某条，请定位后取消勾选「启用此记忆」。</small>
    </>
  )
}

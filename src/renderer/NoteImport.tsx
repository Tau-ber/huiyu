import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { FileArrowUp, ArrowCounterClockwise, Files } from '@phosphor-icons/react'
import {
  acceptsNote,
  examples,
  parseNotes,
  sources,
  type NoteSource,
  type NoteCheck,
} from '../shared/notes'
import { Modal, useApp } from './ui'
import './note-import.css'

export function NoteImport() {
  const [open, show] = useState(false)
  return (
    <>
      <button className="outline" onClick={() => show(true)}>
        <FileArrowUp />
        导入笔记
      </button>
      {open && createPortal(<NoteDialog close={() => show(false)} />, document.body)}
    </>
  )
}

type Selection = ReturnType<typeof parseNotes>
function NoteDialog({ close }: { close: () => void }) {
  const { s, run } = useApp()
  const person = s.person
  const role = s.people.find((p) => p.id === person)!
  const file = useRef<HTMLInputElement>(null)
  const [source, change] = useState<NoteSource>('Codex')
  const [data, preview] = useState<Selection>()
  const [checks, check] = useState<NoteCheck[]>()
  const [picked, pick] = useState(new Set<number>())
  const [problem, warn] = useState('')
  const [message, report] = useState('')
  const [busy, work] = useState(false)
  const [undo, ask] = useState('')
  const [history, showHistory] = useState(false)
  const lock = useRef(false)
  const batches = useMemo(() => {
    const rows = new Map<
      string,
      { at: number; name: string; available: number; changed: number; sample: string }
    >()
    for (const m of s.memories) {
      const b = m.importBatch
      if (!b) continue
      const group = rows.get(b.id) ?? {
        at: b.at,
        name: m.origin!.split(' · ')[0],
        available: 0,
        changed: 0,
        sample: m.text,
      }
      if (b.changed) group.changed++
      else {
        group.available++
        group.sample = m.text
      }
      rows.set(b.id, group)
    }
    return Array.from(rows).reverse()
  }, [s.memories])
  function reset() {
    preview(undefined)
    check(undefined)
    pick(new Set())
    warn('')
    report('')
    ask('')
  }
  async function load(files: File[]) {
    if (!files.length || busy) return
    reset()
    work(true)
    try {
      if (files.length > 20 || files.reduce((total, f) => total + f.size, 0) > 512 * 1024)
        throw Error('一次最多 20 份笔记，合计 512 KB。')
      if (!files.every((f) => acceptsNote(source, f.name)))
        throw Error('请检查来源和文件名。不支持规则文件或会话日志。')
      const input = []
      for (const f of files) {
        try {
          input.push({
            name: f.name,
            body: new TextDecoder('utf-8', { fatal: true }).decode(await f.arrayBuffer()),
          })
        } catch {
          throw Error('无法读取，请选择 UTF-8 文本笔记。')
        }
      }
      const parsed = parseNotes(source, input)
      if (!parsed.notes.length) throw Error('没有可预览的正文。请直接选择主题笔记，链接不会自动打开。')
      preview(parsed)
    } catch (e) {
      warn(e instanceof Error ? e.message : '读取失败，请重试。')
    } finally {
      work(false)
    }
  }
  // Never attach filenames or the unselected file body to a saved memory.
  const notes = useMemo(
    () => data?.notes.map(({ original, text, day }) => ({ original, text, day })),
    [data],
  )
  useEffect(() => {
    if (!notes) return
    let live = true
    const id = setTimeout(async () => {
      try {
        const result = await window.companion.run({ op: 'checkNotes', person, source, notes })
        if (!live) return
        if (!result.noteChecks) {
          warn(result.error || '核对失败，请重新选择。')
          return
        }
        const current = result.noteChecks
        check(current)
        pick((old) => new Set([...old].filter((i) => !current[i].blocked)))
      } catch {
        if (live) warn('核对失败，请重新选择。')
      }
    }, 120)
    return () => {
      live = false
      clearTimeout(id)
    }
  }, [notes, source, person])
  function edit(index: number, text: string) {
    if (!data) return
    check(undefined)
    warn('')
    preview({ ...data, notes: data.notes.map((row, i) => (i === index ? { ...row, text } : row)) })
  }
  const selected = notes?.filter((_, i) => picked.has(i) && checks && !checks[i].blocked) ?? []
  async function submit(batch?: string) {
    if (lock.current || busy || (!batch && !selected.length)) return
    lock.current = true
    work(true)
    try {
      const r = await run(
        batch ? { op: 'undoNotes', person, batch } : { op: 'importNotes', person, source, notes: selected },
      )
      if (r.error) {
        warn(r.error)
        return
      }
      reset()
      report(r.message ?? '已保存。')
      showHistory(true)
    } finally {
      lock.current = false
      work(false)
    }
  }
  return (
    <Modal
      title="导入记忆笔记"
      close={() => {
        if (!busy) close()
      }}
      stepBackOnEscape
    >
      <div className="row spread note-role">
        <strong className="clip" title={role.name}>
          当前角色 · {role.name}
        </strong>
        {!data && (
          <button
            disabled={busy}
            onClick={() => {
              reset()
              showHistory(!history)
            }}
          >
            {history ? '继续导入' : '导入记录'}
            {!history && ' · ' + batches.length}
          </button>
        )}
      </div>
      {message && (
        <div className="note-success" role="status">
          {message}
        </div>
      )}
      {problem && (
        <div role="alert" className="error">
          {problem}
        </div>
      )}
      {history ? (
        <div className="note-scroll">
          <small>
            撤销只移除本批未改动的条目。编辑、置顶或切换启用状态后会保留。记录仅在这台设备上可用。
          </small>
          {!batches.length && <p className="note-empty">这个角色还没有保留的导入记录。</p>}
          {batches.map(([id, b]) => (
            <div className="note-row" key={id}>
              <div className="row spread">
                <strong>{b.name}</strong>
                <small>{new Date(b.at).toLocaleString('zh-CN', { hour12: false })}</small>
              </div>
              <p className="clip">{b.sample}</p>
              <div className="row spread">
                <small>
                  可撤销 {b.available} 条 · 已改动 {b.changed} 条
                </small>
                {id !== undo && b.available > 0 && (
                  <button disabled={busy} onClick={() => ask(id)}>
                    <ArrowCounterClockwise />
                    撤销这批
                  </button>
                )}
              </div>
              {id === undo && (
                <>
                  <ol className="note-removals" aria-label="将移除的记忆">
                    {s.memories
                      .filter((m) => m.importBatch?.id === id && !m.importBatch.changed)
                      .map((m) => (
                        <li key={m.id}>{m.text}</li>
                      ))}
                  </ol>
                  <div className="row end">
                    <button disabled={busy} onClick={() => ask('')}>
                      返回
                    </button>
                    <button className="outline" disabled={busy} onClick={() => submit(id)}>
                      确认撤销 {b.available} 条
                    </button>
                  </div>
                </>
              )}
            </div>
          ))}
        </div>
      ) : data ? (
        <>
          <div className="row spread">
            <strong>
              {source} · {data.notes.length} 条待核对
            </strong>
            <button
              disabled={!checks || busy || (!picked.size && checks.every((c) => c.blocked || c.conflict))}
              onClick={() =>
                pick(
                  picked.size
                    ? new Set()
                    : new Set(checks?.flatMap((c, i) => (c.blocked || c.conflict ? [] : [i]))),
                )
              }
            >
              {picked.size ? '清空选择' : '选择无冲突项'}
            </button>
          </div>
          <div className="note-scroll" aria-label="笔记预览" aria-busy={!checks}>
            {data.notes.map((item, i) => {
              const issue = checks?.[i]
              return (
                <div key={i} className="note-row" data-picked={picked.has(i)}>
                  <label className="row">
                    <input
                      type="checkbox"
                      aria-label={'选择第 ' + (i + 1) + ' 条'}
                      checked={picked.has(i)}
                      disabled={busy || !issue || !!issue.blocked}
                      onChange={(e) => {
                        const next = new Set(picked)
                        if (e.target.checked) next.add(i)
                        else next.delete(i)
                        pick(next)
                      }}
                    />
                    <span className="clip grow" title={item.file}>
                      {item.file}
                    </span>
                    <small>
                      {item.text !== item.original ? '已编辑 · ' : ''}
                      {item.day || '日期未知'}
                    </small>
                  </label>
                  <textarea
                    aria-label={'第 ' + (i + 1) + ' 条内容'}
                    disabled={busy}
                    rows={2}
                    maxLength={2000}
                    value={item.text}
                    onChange={(e) => edit(i, e.target.value)}
                  />
                  {issue?.blocked && <small>{issue.blocked} · 将跳过</small>}
                  {issue?.conflict && <small className="note-conflict">可能冲突 · {issue.conflict}</small>}
                </div>
              )
            })}
          </div>
          <small>
            只保存勾选项，默认停用，不覆盖原记忆。
            {data.skipped ? '已略过 ' + data.skipped + ' 行链接、标记或不支持的内容。' : ''}
          </small>
          <div className="row end">
            <button disabled={busy} onClick={reset}>
              重新选择
            </button>
            <button className="primary" disabled={busy || !selected.length} onClick={() => submit()}>
              确认导入 {selected.length} 条
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="note-sources" role="group" aria-label="笔记来源">
            {sources.map((name) => (
              <button
                key={name}
                aria-pressed={source === name}
                disabled={busy}
                onClick={() => {
                  reset()
                  change(name)
                }}
              >
                {name}
              </button>
            ))}
          </div>
          <input
            ref={file}
            type="file"
            hidden
            aria-label="记忆笔记文件"
            multiple
            accept=".md,.txt"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? [])
              e.target.value = ''
              void load(files)
            }}
          />
          <div className="note-picker">
            <Files size={32} />
            <p>{examples[source]}</p>
            <button className="primary" disabled={busy} onClick={() => file.current?.click()}>
              {busy ? '读取中…' : '选择本地文件'}
            </button>
            <small>UTF-8 · 最多 20 份，合计 512 KB · 120 条</small>
          </div>
          <small>
            每行正文作为一条候选，仅在本机预览。请逐条核对并移除敏感信息。导入后需手动启用才会用于对话。要更换角色，请先关闭窗口，在左侧选择角色。
          </small>
        </>
      )}
      {(!data || history) && (
        <div className="row end">
          <button className="outline" disabled={busy} onClick={close}>
            {history ? '完成' : '取消'}
          </button>
        </div>
      )}
    </Modal>
  )
}

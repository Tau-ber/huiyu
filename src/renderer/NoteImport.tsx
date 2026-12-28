import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowCounterClockwise, Files } from '@phosphor-icons/react'
import {
  acceptsNote,
  examples,
  maxNoteBytes,
  maxNoteFiles,
  maxNotes,
  NoteFileError,
  notePositionLabel,
  type Batch,
  type NoteUndo,
  parseNotes,
  sources,
  type NoteSource,
} from '../shared/notes'
import { Modal, useApp } from './ui'
import { NoteSegments } from './NoteSegments'
import { NotePreview, useNoteChoice, type PreviewData, type Submission } from './NotePreview'
import { keepAfterAppend, remainingNotes } from '../shared/note-index'
import { OriginList, OriginSearch, type OriginTarget, type Locate } from './NoteOrigins'
import './note-import.css'

function BatchOrigins({
  id,
  current,
  onLocate,
  close,
  disabled,
}: Locate & { id: string; current?: string; close: () => void; disabled?: boolean }) {
  const { s } = useApp()
  const [search, setSearch] = useState('')
  const query = search.trim().toLowerCase()
  const rows = useMemo(() => s.memories.filter((m) => m.importBatch?.id === id), [s.memories, id])
  const matches = query
    ? rows.filter((m) =>
        [m.text, m.origin, notePositionLabel(m.importBatch?.position)].some((value) =>
          value?.toLowerCase().includes(query),
        ),
      )
    : rows
  return (
    <>
      {(rows.length > 8 || search) && (
        <div className="row note-find">
          <input
            type="search"
            aria-label="查找本批记忆"
            placeholder="查找正文、来源或行号"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <small role="status">
            {matches.length} / {rows.length} 条
          </small>
        </div>
      )}
      <OriginList
        rows={matches}
        current={current}
        disabled={disabled}
        onLocate={onLocate}
        close={close}
        empty={rows.length ? '本批没有匹配的记忆。' : '本批记忆已移除。'}
      />
    </>
  )
}

export function NoteBatchLink({ batch, current, onLocate }: Locate & { batch: Batch; current: string }) {
  const [open, show] = useState(false)
  return (
    <>
      <button className="bond-link" onClick={() => show(true)}>
        查看本批
      </button>
      {open &&
        createPortal(
          <Modal title="本批来源" close={() => show(false)}>
            <small>
              导入于 {new Date(batch.at).toLocaleString('zh-CN', { hour12: false })} ·
              仅显示本批仍保留的记忆
            </small>
            <BatchOrigins id={batch.id} current={current} onLocate={onLocate} close={() => show(false)} />
            <small>文件按本次选择和追加的顺序编号。行号指向导入时的笔记，列表显示当前正文。</small>
          </Modal>,
          document.body,
        )}
    </>
  )
}

type ImportProps = Locate & { resume?: OriginTarget; included: ReadonlySet<string>; close: () => void }

function PickUndo({
  batch,
  busy,
  cancel,
  submit,
}: {
  batch: string
  busy: boolean
  cancel: () => void
  submit: (action: NoteUndo) => void
}) {
  const { s } = useApp()
  // Keep the reviewed list stable. The main process rechecks every ID at commit.
  const [rows] = useState(() => s.memories.filter((m) => m.importBatch?.id === batch))
  const [picked, setPicked] = useState<string[]>([])
  const [review, setReview] = useState(false)
  const selected = rows.filter((m) => picked.includes(m.id))
  const at = rows[0]?.importBatch?.at
  return (
    <>
      <div className="row spread">
        <strong>{review ? '核对将撤销的记忆' : '按条撤销'}</strong>
        <small>
          {at && new Date(at).toLocaleString('zh-CN', { hour12: false })} · 本批 {rows.length} 条
        </small>
      </div>
      <small>
        {review
          ? `仅移除下列 ${selected.length} 条，保留本批其他 ${rows.length - selected.length} 条。撤销后可以重新导入。`
          : '只勾选要移除的记忆。改动过的条目受保护，可返回「查看来源」定位处理。'}
      </small>
      <div
        className="note-scroll note-undo"
        key={review ? 'review' : 'pick'}
        role="group"
        aria-label={review ? '将撤销的所选记忆' : '选择要撤销的记忆'}
      >
        {(review ? selected : rows).map((m) => {
          const info = m.importBatch!
          const protectedRow = info.changed || m.enabled || m.pinned
          const description = (
            <span>
              <small>
                {m.origin} · {notePositionLabel(info.position)} · {m.enabled ? '已启用' : '已停用'}
                {m.pinned && ' · 已置顶'}
                {info.changed && ' · 已改动'}
              </small>
              {m.text}
            </span>
          )
          return review ? (
            <div key={m.id}>{description}</div>
          ) : (
            <label key={m.id}>
              <input
                type="checkbox"
                checked={picked.includes(m.id)}
                disabled={busy || protectedRow}
                onChange={() =>
                  setPicked((old) =>
                    old.includes(m.id) ? old.filter((id) => id !== m.id) : [...old, m.id],
                  )
                }
              />
              {description}
              {protectedRow && <small>保留</small>}
            </label>
          )
        })}
      </div>
      <div className="row spread">
        <button disabled={busy} onClick={cancel}>
          取消撤销
        </button>
        {review ? (
          <>
            <button
              className="outline"
              disabled={busy}
              // Don't place a destructive action under the previous step's button.
              onClick={() => submit({ op: 'undoNoteSelection', batch, ids: selected.map((m) => m.id) })}
            >
              确认撤销所选 {selected.length} 条
            </button>
            <button disabled={busy} onClick={() => setReview(false)}>
              返回选择
            </button>
          </>
        ) : (
          <button className="primary" disabled={busy || !picked.length} onClick={() => setReview(true)}>
            核对所选 {picked.length} 条
          </button>
        )}
      </div>
    </>
  )
}

export function NoteImport(props: ImportProps) {
  return createPortal(<NoteDialog {...props} />, document.body)
}

type Selection = PreviewData & { count: number; bytes: number }
function NoteDialog({ close, onLocate, resume, included }: ImportProps) {
  const { s, run } = useApp()
  const person = s.person
  const role = s.people.find((p) => p.id === person)!
  const file = useRef<HTMLInputElement>(null)
  const [source, change] = useState<NoteSource>('Codex')
  const [appendSource, setAppendSource] = useState<NoteSource>()
  const incoming = appendSource ?? source
  const picker = useRef<HTMLSelectElement>(null)
  const [data, preview] = useState<Selection>()
  const selection = useNoteChoice()
  const choose = selection[1]
  // The working preview owns its edits until the replacement has parsed successfully.
  const [replacement, setReplacement] = useState<{ source: NoteSource; problem: string }>()
  const [revision, setRevision] = useState(0)
  const picking = replacement?.source ?? source
  const [problem, warn] = useState('')
  const error = replacement ? replacement.problem : problem
  const [message, report] = useState('')
  const [busy, work] = useState(false)
  const [undo, ask] = useState('')
  const [partial, pickBatch] = useState('')
  const [expanded, expand] = useState('')
  // A read-only visit from the chooser keeps the preview mounted. A write
  // always enters normal history so continuing will run fresh conflict checks.
  const [history, showHistory] = useState<boolean | 'peek'>(!!resume)
  const [lookup, setLookup] = useState(!!resume?.search)
  const lock = useRef(false)
  const batches = useMemo(() => {
    const rows = new Map<
      string,
      { at: number; names: Set<string>; available: number; changed: number; sample: string }
    >()
    for (const m of s.memories) {
      const b = m.importBatch
      if (!b) continue
      const group = rows.get(b.id) ?? {
        at: b.at,
        names: new Set<string>(),
        available: 0,
        changed: 0,
        sample: m.text,
      }
      group.names.add(m.origin!.split(' · ')[0])
      if (b.changed) group.changed++
      else {
        group.available++
        group.sample = m.text
      }
      rows.set(b.id, group)
    }
    return Array.from(rows).reverse()
  }, [s.memories])
  function clearFeedback() {
    pickBatch('')
    setLookup(false)
    expand('')
    warn('')
    report('')
    ask('')
  }
  function reset(next?: Selection) {
    clearFeedback()
    preview(next)
    setAppendSource(undefined)
    choose({ picked: new Set(), notice: '' })
  }
  function replace() {
    setReplacement({ source, problem: '' })
  }
  function cancelReplacement() {
    setReplacement(undefined)
    requestAnimationFrame(() => document.getElementById(history ? 'note-other' : 'note-replace')?.focus())
  }
  useEffect(() => {
    const input = file.current!
    // A native picker cancellation belongs to the file input, not the enclosing dialog.
    function cancel(event: Event) {
      event.stopPropagation()
      if (replacement && !busy) cancelReplacement()
    }
    input.addEventListener('cancel', cancel)
    return () => input.removeEventListener('cancel', cancel)
  }, [replacement, busy])
  function append(checking: boolean) {
    if (data?.count === maxNoteFiles) return <small className="note-append">已选满 {maxNoteFiles} 份</small>
    return (
      <div className="row note-append">
        <label className="row">
          追加来源
          <select
            ref={picker}
            aria-label="追加来源"
            disabled={busy}
            value={incoming}
            onChange={(e) => {
              setAppendSource(e.target.value as NoteSource)
              warn('')
            }}
          >
            {sources.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
        <button disabled={busy || checking} onClick={() => file.current?.click()}>
          追加文件
        </button>
      </div>
    )
  }
  async function load(files: File[], origin: NoteSource) {
    if (busy) return
    if (!files.length) {
      if (replacement) cancelReplacement()
      return
    }
    const previous = replacement ? undefined : data
    const setLoadProblem = (message: string) => {
      if (replacement) setReplacement({ source: origin, problem: message })
      else warn(message)
    }
    setLoadProblem('')
    work(true)
    try {
      const offset = previous?.count ?? 0
      const count = offset + files.length
      const bytes = files.reduce((total, f) => total + f.size, previous?.bytes ?? 0)
      if (count > maxNoteFiles || bytes > maxNoteBytes) throw Error('一次最多 20 份笔记，合计 512 KB。')
      const invalid = files.findIndex((f) => !acceptsNote(origin, f.name))
      if (invalid >= 0) {
        const hint =
          origin === 'OpenClaw'
            ? 'OpenClaw 只接受 MEMORY.md 或日期日记。'
            : `${origin} 请选择可读笔记，避开规则文件和会话日志。`
        throw new NoteFileError(
          invalid,
          hint + (previous ? '请核对追加来源和文件名。' : '请核对来源和文件名。'),
        )
      }
      const input = []
      for (const [index, f] of files.entries()) {
        try {
          input.push({
            name: f.name,
            body: new TextDecoder('utf-8', { fatal: true }).decode(await f.arrayBuffer()),
          })
        } catch {
          throw new NoteFileError(index, '无法读取，请选择 UTF-8 文本笔记。')
        }
      }
      const parsed = parseNotes(origin, input)
      if (!parsed.notes.length && parsed.feedbackFiles)
        throw Error(`已跳过 ${parsed.feedbackFiles} 份反馈笔记，没有可预览的正文。`)
      if (!parsed.notes.length && parsed.ruleLines)
        throw Error(`所选文件已排除规则章节中的 ${parsed.ruleLines} 行，没有可预览的正文。`)
      if (!parsed.notes.length) throw Error('没有可预览的正文。请直接选择主题笔记，链接不会自动打开。')
      if (replacement) {
        reset({ ...parsed, count, bytes })
        change(origin)
        setReplacement(undefined)
        setRevision((n) => n + 1)
        showHistory(false)
        requestAnimationFrame(() => document.getElementById('note-origins')?.focus())
        return
      }
      const notes = [
        ...(data?.notes ?? []),
        ...parsed.notes.map((row) => ({ ...row, fileIndex: row.fileIndex + offset })),
      ]
      if (data && notes.length > maxNotes) {
        choose((old) => {
          const picked = keepAfterAppend(data.notes, old.picked, parsed.notes)
          const notice =
            picked.size === old.picked.size
              ? `已追加 ${origin} 笔记，原勾选保留。可切换文件或清空搜索查看。`
              : '追加后发现重复，已取消相关勾选，请重新核对。'
          return { picked, notice }
        })
      }
      preview({
        count,
        bytes,
        notes,
        priorBatches: data?.priorBatches,
        skipped: (data?.skipped ?? 0) + parsed.skipped,
        ruleLines: (data?.ruleLines ?? 0) + parsed.ruleLines,
        feedbackFiles: (data?.feedbackFiles ?? 0) + parsed.feedbackFiles,
      })
    } catch (e) {
      if (replacement) requestAnimationFrame(() => document.getElementById('note-select')?.focus())
      if (e instanceof NoteFileError) {
        const which = files.length > 1 ? `本次第 ${e.fileIndex + 1} 份 · ` : ''
        const retry = previous
          ? '原预览已保留，请重选本次文件。'
          : files.length > 1
            ? '本次所选文件均未加入。'
            : ''
        setLoadProblem(which + e.message + retry)
      } else setLoadProblem(e instanceof Error ? e.message : '读取失败，请重试。')
    } finally {
      work(false)
      if (previous)
        requestAnimationFrame(() => (picker.current ?? document.getElementById('note-origins'))?.focus())
    }
  }
  async function submit(action: Submission | NoteUndo) {
    if (lock.current || busy) return
    if ('notes' in action && (!data || !action.notes.length)) return
    lock.current = true
    work(true)
    try {
      // Only the selected rows cross IPC. The working draft stays in this dialog.
      const r = await run(
        'batch' in action
          ? { ...action, person }
          : {
              op: 'importNotes',
              reviewHistory: true,
              person,
              source,
              notes: action.notes,
              priorBatches: data?.priorBatches,
            },
      )
      if (r.error) {
        warn(r.error)
        return
      }
      clearFeedback()
      // Undo may leave edited rows. The next check reads surviving rows by batch.
      if ('notes' in action && data && r.importedBatch) {
        const notes = remainingNotes(data.notes, action.reviewed, action.notes)
        if (notes.length) {
          preview({ ...data, notes, priorBatches: [...(data.priorBatches ?? []), r.importedBatch] })
          choose({ picked: new Set(), notice: '' })
        } else reset()
      } else if ('notes' in action) reset()
      report(r.message ?? '已保存。')
      showHistory(true)
    } finally {
      lock.current = false
      work(false)
    }
  }
  function previewProps(current: Selection) {
    return {
      data: current,
      update: (notes: Selection['notes']) => preview({ ...current, notes }),
      selection,
      append,
      source,
      person,
      busy,
      warn,
      reset: replace,
      submit,
    }
  }
  const actions = {
    disabled: busy || !!undo || !!data,
    close,
    onLocate: (target: OriginTarget) => !lock.current && !busy && !undo && !data && onLocate(target),
  }
  const guard = data && <small>还有 {data.notes.length} 条待核对。请先继续核对，完成后再定位记忆。</small>
  return (
    <Modal
      title="导入记忆笔记"
      close={() => {
        if (busy) return
        if (replacement) cancelReplacement()
        else if (partial) clearFeedback()
        else if (lookup) setLookup(false)
        else close()
      }}
      stepBackOnEscape
    >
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
          void load(files, replacement?.source ?? incoming)
        }}
      />
      <div className="row spread note-role">
        <strong className="clip grow" title={role.name}>
          当前角色 · {role.name}
        </strong>
        {!replacement && !history && data && (data.ruleLines > 0 || data.feedbackFiles > 0) && (
          <small className="note-rules" role="status">
            {[
              data.feedbackFiles && `已跳过 ${data.feedbackFiles} 份反馈笔记`,
              data.ruleLines && `已排除规则章节中的 ${data.ruleLines} 行`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </small>
        )}
        {!replacement && history && !partial && batches.length > 0 && (
          <button disabled={busy || !!undo} onClick={() => setLookup(!lookup)}>
            {lookup ? '返回批次' : '跨批查找'}
          </button>
        )}
        {!partial && !lookup && (!data || history || replacement) && (
          <button
            id={history && data && !replacement ? 'note-other' : undefined}
            disabled={busy || !!undo}
            onClick={() => {
              if (replacement) {
                setReplacement(undefined)
                if (!history) showHistory('peek')
              } else if (history && data) replace()
              else {
                reset()
                showHistory(!history)
              }
            }}
          >
            {history && !replacement ? (data ? '另选文件' : '继续导入') : '导入记录 · ' + batches.length}
          </button>
        )}
      </div>
      {!replacement && message && (
        <div className="note-success" role="status">
          {message}
        </div>
      )}
      {error && (
        <div role="alert" className="error">
          {error}
        </div>
      )}
      {partial ? (
        <PickUndo batch={partial} busy={busy} cancel={clearFeedback} submit={submit} />
      ) : lookup ? (
        <div className="note-scroll note-lookup">
          {guard}
          <OriginSearch initial={resume?.search} current={resume?.id} preview={included} {...actions} />
        </div>
      ) : history && !replacement ? (
        <div className="note-scroll">
          <small>
            撤销只移除本批未改动的条目。编辑、置顶或切换启用状态后会保留。记录仅在这台设备上可用。
          </small>
          {!batches.length && <p className="note-empty">这个角色还没有保留的导入记录。</p>}
          {batches.map(([id, b]) => (
            <div className="note-row" key={id}>
              <div className="row spread">
                <strong>{[...b.names].join('、')}</strong>
                <small>{new Date(b.at).toLocaleString('zh-CN', { hour12: false })}</small>
              </div>
              {expanded !== id && <p className="clip">{b.sample}</p>}
              <div className="row wrap">
                <small className="grow">
                  可撤销 {b.available} 条 · 已改动 {b.changed} 条
                </small>
                {id !== undo && (
                  <button
                    disabled={busy}
                    aria-expanded={expanded === id}
                    onClick={() => expand(expanded === id ? '' : id)}
                  >
                    {expanded === id ? '收起来源' : '查看来源'}
                  </button>
                )}
                {!data && !undo && b.available > 0 && (
                  <button
                    disabled={busy}
                    onClick={() => {
                      clearFeedback()
                      pickBatch(id)
                    }}
                  >
                    按条撤销
                  </button>
                )}
                {id !== undo && b.available > 0 && (
                  <button
                    disabled={busy}
                    onClick={() => {
                      expand('')
                      ask(id)
                    }}
                  >
                    <ArrowCounterClockwise />
                    撤销这批
                  </button>
                )}
              </div>
              {expanded === id && (
                <>
                  {guard}
                  <BatchOrigins id={id} {...actions} />
                </>
              )}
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
                    <button
                      className="outline"
                      disabled={busy}
                      onClick={() => submit({ op: 'undoNotes', batch: id })}
                    >
                      确认撤销 {b.available} 条
                    </button>
                  </div>
                </>
              )}
            </div>
          ))}
        </div>
      ) : null}
      {history !== true && data && (
        <div key={revision} className="note-work" hidden={!!replacement || !!history}>
          {data.notes.length > maxNotes ? (
            <NoteSegments count={data.count} {...previewProps(data)} />
          ) : (
            <NotePreview {...previewProps(data)} />
          )}
        </div>
      )}
      {((!history && !data) || replacement) && (
        <>
          <div className="note-sources" role="group" aria-label="笔记来源">
            {sources.map((name) => (
              <button
                key={name}
                aria-pressed={picking === name}
                disabled={busy}
                onClick={() => {
                  if (replacement) setReplacement({ source: name, problem: '' })
                  else {
                    reset()
                    change(name)
                  }
                }}
              >
                {name}
              </button>
            ))}
          </div>
          <div className="note-picker">
            <Files size={32} />
            <p>{examples[picking]}</p>
            <button
              className="primary"
              id="note-select"
              autoFocus={!!replacement}
              disabled={busy}
              onClick={() => file.current?.click()}
            >
              {busy ? '读取中…' : '选择本地文件'}
            </button>
            <small>UTF-8 · 最多 20 份，合计 512 KB · 每批最多导入 120 条</small>
          </div>
          {replacement && data ? (
            <small className="note-replace-hint" role="status">
              原预览还有 {data.notes.length} 条待核对。成功读入新笔记后才会替换原预览。已确认的记忆不变。
            </small>
          ) : (
            <small>
              每行正文一条，合计超过 120
              条可分段挑选。仅在本机预览，可按文件指定来源。确认后本机保留文件序号和原行号，不保存文件名或路径。请移除敏感信息，导入后需手动启用才会用于对话。要更换角色，请先关闭窗口，在左侧选择角色。
            </small>
          )}
        </>
      )}
      {replacement ? (
        <div className="row end">
          <button
            className="danger note-discard"
            disabled={busy}
            onClick={close}
            title="放弃本次未确认的笔记并关闭"
          >
            取消导入
          </button>
          <button className="outline" disabled={busy} onClick={cancelReplacement}>
            取消更换
          </button>
        </div>
      ) : (
        !partial &&
        (!data || history) && (
          <div className="row end">
            {history && data && <small className="grow">点「完成」会放弃未确认的内容。</small>}
            <button className="outline" disabled={busy} onClick={close}>
              {history ? '完成' : '取消'}
            </button>
            {history && data && (
              <button
                className="primary"
                disabled={busy || !!undo}
                onClick={() => {
                  clearFeedback()
                  showHistory(false)
                }}
              >
                继续核对 {data.notes.length} 条
              </button>
            )}
          </div>
        )
      )}
    </Modal>
  )
}

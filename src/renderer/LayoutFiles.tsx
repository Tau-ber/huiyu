import { useEffect, useRef, useState } from 'react'
import { Check, DownloadSimple, FileArrowUp, WarningCircle } from '@phosphor-icons/react'
import { choiceProblem, importRows, type LayoutPreview, type ImportChoice } from '../shared/layout-file'
import {
  dialLabel,
  differences,
  layoutLimit,
  layoutNameLimit,
  savedNames,
  type LayoutBook,
} from '../shared/layouts'
import { Diagram } from './LayoutDiagram'
import { Modal, useApp } from './ui'
import './layout-files.css'

export type FileView = { mode: 'export' } | { mode: 'import'; preview: LayoutPreview }
type Props = { book: LayoutBook; view: FileView; done: (next: LayoutBook, message: string) => void }
const tags = { new: '新方案', name: '本机有同名', same: '同名且键位相同', keys: '已有相同键位' }

export function LayoutFiles({ book, view, done }: Props) {
  const { run } = useApp()
  const preview = view.mode === 'import' ? view.preview : undefined
  const entries = preview?.entries ?? book.items
  const [rows] = useState(() => (preview ? importRows(book, preview.entries) : []))
  const [names, setNames] = useState(() => rows.map((row) => row.name))
  const [active, select] = useState(0)
  const [checked, setChecked] = useState<number[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(false)
  const [compare, setCompare] = useState(false)
  const guard = useRef(false)
  const detail = useRef<HTMLElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)

  const entry = entries[active]
  const row = rows[active]
  const reference = row?.reference ?? book.current
  const toLocal = reference !== book.current
  const changes = differences(reference, entry)
  const original = toLocal ? '本机同名方案' : '当前键位'
  const saved = savedNames(book)
  const capacity = preview ? Math.max(0, layoutLimit - saved.length) : entries.length
  const full = checked.length >= capacity
  const picked = checked.includes(active)
  const available = entries.flatMap((_, idx) => (!preview || rows[idx].kind === 'new' ? [idx] : []))
  const choices: ImportChoice[] = preview ? checked.map((index) => ({ index, name: names[index] })) : []
  const issues = choices
    .map((choice) => ({ index: choice.index, reason: choiceProblem(choice, saved, choices) }))
    .filter((item) => item.reason)
  const issue = issues.find((item) => item.index === active)
  const fresh = available.filter((i) => !checked.includes(i))
  const notice = preview
    ? capacity === 0
      ? '方案已满，仍可预览。请先返回删除不需要的方案。'
      : full
        ? '已达本机容量，可取消勾选后重新选择。'
        : '只新增副本，当前键位和恢复点保持不变。'
    : checked.some((i) => entries[i].mapping.includes('inbox'))
      ? '含「旋钮选信」，请用 v0.24 或更新版导入。明文文件不含来信。'
      : '明文 JSON 只包含方案名、九键动作与旋钮范围。'
  useEffect(() => {
    if (detail.current) detail.current.scrollTop = 0
  }, [active])

  function show(index: number) {
    if (guard.current) return
    select(index)
    setCompare(false)
  }
  function toggle(index: number) {
    if (guard.current || refresh) return
    show(index)
    setError('')
    setChecked((items) =>
      items.includes(index)
        ? items.filter((n) => n !== index)
        : items.length < capacity
          ? [...items, index]
          : items,
    )
  }
  function chooseMany() {
    if (guard.current || refresh) return
    const adding = fresh.slice(0, capacity - checked.length)
    if (!adding.length) return
    setError('')
    setChecked([...checked, ...adding])
    show(adding[0])
    reveal(adding[0])
  }
  function reveal(index: number) {
    list.current?.children[index]?.scrollIntoView({ block: 'nearest' })
  }
  function findIssue() {
    const index = issues[0].index
    show(index)
    reveal(index)
    requestAnimationFrame(() => input.current?.focus())
  }
  async function back() {
    if (guard.current) return
    guard.current = true
    setBusy(true)
    if (preview) await run({ op: 'layoutFile', action: 'cancel', token: preview.token })
    const latest = await run({ op: 'layouts', action: 'list' })
    done(latest.layouts || book, '')
  }
  async function confirm() {
    if (guard.current || refresh || !checked.length || issues.length) return
    guard.current = true
    setError('')
    setBusy(true)
    const result = await run(
      preview
        ? { op: 'layoutFile', action: 'import', token: preview.token, revision: book.revision, choices }
        : {
            op: 'layoutFile',
            action: 'export',
            revision: book.revision,
            ids: checked.map((i) => book.items[i].id),
          },
    )
    guard.current = false
    setBusy(false)
    if (result.error) {
      setError(result.error)
      setRefresh(!!result.layoutRefresh)
      return
    }
    // A cancelled save sheet keeps all selections for retry.
    if (result.layoutCount === undefined) return
    done(
      result.layouts ?? book,
      preview
        ? '已新增 ' + result.layoutCount + ' 套，当前键位未变。'
        : '已导出 ' + result.layoutCount + ' 套键位方案。',
    )
  }

  return (
    <Modal
      stepBackOnEscape
      title={preview ? '导入键位方案' : '导出键位方案'}
      close={() => void back()}
      actions={
        <small>{preview ? '本机还可新增 ' + capacity + ' 套' : '已保存 ' + entries.length + ' 套'}</small>
      }
    >
      <div className="row spread layout-file-tools">
        <small>
          {preview
            ? '文件中有 ' + entries.length + ' 套，' + available.length + ' 套为新方案'
            : '勾选要带走的方案，点击名称查看键位'}
        </small>
        <div className="row">
          <button onClick={chooseMany} disabled={busy || refresh || full || !fresh.length}>
            {preview ? '勾选新方案' : '全选'}
          </button>
          <button
            onClick={() => {
              setChecked([])
              setError('')
            }}
            disabled={busy || refresh || !checked.length}
          >
            清空勾选
          </button>
        </div>
      </div>
      <div className="layout-file">
        <div className="layout-file-list" ref={list} role="group" aria-label="选择方案">
          {entries.map((item, i) => {
            const marked = checked.includes(i)
            const warning = issues.some((problem) => problem.index === i)
            const summary = preview ? tags[rows[i].kind] : dialLabel(item.dial)
            return (
              <div key={i} className="file-option" data-current={i === active} data-warning={warning}>
                <input
                  type="checkbox"
                  aria-label={'勾选 ' + item.name}
                  disabled={busy || refresh || (!marked && full)}
                  checked={marked}
                  onChange={() => toggle(i)}
                />
                <button
                  aria-label={'查看 ' + item.name}
                  aria-pressed={i === active}
                  disabled={busy}
                  onClick={() => show(i)}
                >
                  <strong>{item.name}</strong>
                  <small>
                    {warning
                      ? '需要改名'
                      : marked && preview && names[i].trim() !== item.name
                        ? '存为 ' + names[i].trim()
                        : summary}
                  </small>
                </button>
              </div>
            )
          })}
        </div>
        <section ref={detail} className="layout-file-detail" aria-label="键位预览">
          <div className="row spread">
            <strong>{entry.name}</strong>
            {preview && (
              <span className="layout-file-tag" data-conflict={row.kind !== 'new'}>
                {tags[row.kind]}
              </span>
            )}
          </div>
          {preview && row.kind === 'keys' && <small>与本机「{row.match}」键位一致，可跳过或另存。</small>}
          {preview && row.kind === 'same' && <small>本机已经有这一套，可跳过或用新名称另存。</small>}
          {preview && row.kind === 'name' && <small>已为副本建议新名称，原方案会保留。</small>}
          {preview && (
            <div className="layout-file-name">
              <label>
                另存为
                <input
                  key={active}
                  ref={input}
                  aria-label="另存为"
                  maxLength={2 * layoutNameLimit + 2}
                  value={names[active]}
                  disabled={busy || refresh}
                  autoComplete="off"
                  aria-invalid={!!issue}
                  onChange={(e) => {
                    setNames(names.with(active, e.target.value))
                    setError('')
                  }}
                />
              </label>
              {issue && (
                <small className="error" role="alert">
                  {issue.reason}
                </small>
              )}
            </div>
          )}
          <div className="row spread layout-file-compare">
            <small>
              {changes.length
                ? '与' + original + '有 ' + changes.length + ' 处不同'
                : '与' + original + '一致'}
            </small>
            {changes.length > 0 && (
              <button aria-pressed={compare} onClick={() => setCompare(!compare)}>
                {compare ? '看全部键位' : '看差异'}
              </button>
            )}
          </div>
          {compare && changes.length > 0 ? (
            <table className="layout-diff">
              <thead>
                <tr>
                  <th>位置</th>
                  <th>{toLocal ? '本机同名' : '当前'}</th>
                  <th>{preview ? '文件中' : '待导出'}</th>
                </tr>
              </thead>
              <tbody>
                {changes.map((change) => (
                  <tr key={change.key}>
                    <th scope="row">{change.key}</th>
                    <td>{change.before}</td>
                    <td>{change.after}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Diagram layout={entry} compare={reference} />
          )}
          {entry.mapping.slice(7).some((a) => a !== 'none') && (
            <small className="layout-file-note">这套方案占用了离线工作台使用的按键。</small>
          )}
          {preview && !entry.mapping.includes('stop') && (
            <small className="layout-file-note">没有绑定停止键，仍可在聊天窗口停止回复。</small>
          )}
          {preview && (
            <button
              className="layout-file-mark"
              aria-pressed={picked}
              disabled={busy || refresh || (!picked && full)}
              onClick={() => toggle(active)}
            >
              {picked && <Check />}
              {picked ? '已勾选，点击取消' : '勾选这一套'}
            </button>
          )}
        </section>
      </div>
      <div className="layout-file-footer">
        {error ? (
          <span className="error" role="alert">
            {error}
          </span>
        ) : issues.length ? (
          <button className="danger" onClick={findIssue}>
            <WarningCircle />
            {issues.length} 套需要改名，去修改
          </button>
        ) : (
          <small>{notice}</small>
        )}
        <div className="row spread">
          <strong aria-live="polite">已选 {checked.length} 套</strong>
          <div className="row">
            <button disabled={busy} onClick={() => void back()}>
              {refresh ? '返回并刷新' : '取消'}
            </button>
            <button
              className="primary"
              disabled={busy || refresh || !checked.length || !!issues.length}
              onClick={() => void confirm()}
            >
              {preview ? (
                <>
                  <FileArrowUp />
                  导入所选
                </>
              ) : (
                <>
                  <DownloadSimple />
                  导出所选
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  )
}

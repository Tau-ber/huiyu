import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  Columns,
  Copy,
  FileArrowUp,
  DownloadSimple,
  ArrowUUpLeft,
  FloppyDisk,
  FolderSimple,
  PencilSimple,
  Plus,
  PushPin,
  Trash,
} from '@phosphor-icons/react'
import { presets } from '../device'
import { firstPair } from '../shared/layout-compare'
import {
  dialLabel,
  differences,
  layoutKey,
  layoutLimit,
  layoutNameLimit,
  layoutPinLimit,
  nameProblem,
  resolveLayout,
  sameLayout,
  savedNames,
  type LayoutName,
  type LayoutBook,
  type LayoutEdit,
  type LayoutDraftEdit,
  type LayoutPreset,
  type LayoutSource,
  type NamedLayout,
} from '../shared/layouts'
import { Diagram, Comparison } from './LayoutDiagram'
import { LayoutCompare, type ComparisonPair } from './LayoutCompare'
import { LayoutCopy } from './LayoutCopy'
import { LayoutPracticeButton } from './LayoutPractice'
import { LayoutStarters } from './LayoutStarters'
import { LayoutFiles, type FileView } from './LayoutFiles'
import { PinnedLayouts, PinManager, PinReplacement } from './LayoutPins'
import { Modal, useApp } from './ui'
import './key-layouts.css'

type View =
  | { action: 'list' | 'save' }
  | { action: 'compare'; pair: ComparisonPair }
  | { action: 'new'; preset: LayoutPreset; fromPreview: boolean }
  | { action: 'copy' | 'rename' | 'replace' | 'replacePin'; item: NamedLayout }
  | { action: 'delete'; item: LayoutName }
  | { action: 'switch'; source: LayoutSource }
type Panel = { book: LayoutBook; view: View }

export function useKeyLayouts(onOpen: () => void) {
  const { s, run, toast } = useApp()
  const [book, setBook] = useState<LayoutBook>()
  const [failed, setFailed] = useState(false)
  const [panel, setPanel] = useState<Panel>()
  const panelTrigger = useRef<HTMLButtonElement | null>(null)
  useLayoutEffect(() => {
    if (panel || !panelTrigger.current) return
    panelTrigger.current.focus({ preventScroll: true })
    panelTrigger.current = null
  }, [panel])
  const [retry, refresh] = useState(0)
  const signature = layoutKey(s)
  useEffect(() => {
    let closed = false
    setFailed(false)
    void run({ op: 'layouts', action: 'list' }).then((result) => {
      if (!closed) {
        setBook(result.layouts)
        setFailed(!result.layouts)
      }
    })
    return () => {
      closed = true
    }
  }, [signature, retry])
  const ready = book && sameLayout(book.current, s) ? book : undefined
  const preset = presets.find((item) => sameLayout(item, s))
  const matching = ready?.items.filter((item) => sameLayout(item, s)) || []
  const match = matching.length === 1 && !ready?.pinned.includes(matching[0].id) ? matching[0] : undefined
  const count = ready ? savedNames(ready).length : 0
  function show(view: View) {
    if (!ready) return toast('正在读取方案，请稍后重试。')
    onOpen()
    setPanel({ book: ready, view })
  }
  function preview(source: LayoutSource, trigger?: HTMLButtonElement) {
    if (!ready) return
    const target = resolveLayout(ready, source)
    if (!trigger && target && sameLayout(s, target)) return toast('当前键位与旋钮已经一致。')
    if (trigger) panelTrigger.current = trigger
    show({ action: 'switch', source })
  }
  return {
    open: !!panel,
    restoreDefault: () => preview({ type: 'preset', name: presets[0].name }),
    ready: !!ready,
    controls: (
      <div className="layout-controls">
        <div className="row spread">
          <strong className="clip" title={match?.name}>
            {matching.length > 1
              ? matching.length + ' 套匹配'
              : match?.name || (preset || matching.length ? '按键方案' : '自定义方案')}
          </strong>
          <div className="su7-presets" role="group" aria-label="按键方案">
            {presets.map((item) => (
              <button
                key={item.name}
                aria-pressed={item === preset}
                disabled={!ready}
                title={item.name + '方案 · 旋钮' + dialLabel(item.dial)}
                onClick={(event) => preview({ type: 'preset', name: item.name }, event.currentTarget)}
              >
                {item.name}
              </button>
            ))}
          </div>
        </div>
        {ready && (
          <PinnedLayouts
            book={ready}
            view={(item) => show({ action: 'switch', source: { type: 'saved', id: item.id } })}
            compare={(button) => {
              const pair = firstPair(ready)
              if (!pair) return
              panelTrigger.current = button
              show({ action: 'compare', pair })
            }}
          />
        )}
        {failed ? (
          <button className="error" onClick={() => refresh((n) => n + 1)}>
            重新读取方案
          </button>
        ) : (
          <div className="row spread layout-tools">
            <button
              onClick={(event) => {
                panelTrigger.current = event.currentTarget
                show({ action: 'list' })
              }}
              disabled={!ready}
              aria-label="我的方案"
            >
              <FolderSimple /> 我的方案{count ? <span>{count}</span> : null}
            </button>
            <button
              disabled={!ready || count >= layoutLimit}
              title={
                count >= layoutLimit
                  ? '已存满 16 套，请先在「我的方案」中删除一个。'
                  : '保存当前九键和旋钮范围'
              }
              onClick={() => show({ action: 'save' })}
            >
              <FloppyDisk /> 保存当前
            </button>
            <button
              disabled={!ready?.previous}
              title={ready?.previous ? '查看上次修改前的键位和旋钮' : '修改键位或旋钮后即可恢复'}
              onClick={() => preview({ type: 'previous' })}
            >
              <ArrowUUpLeft /> 恢复上次
            </button>
          </div>
        )}
        {panel && <LayoutDialog initial={panel} close={() => setPanel(undefined)} update={setBook} />}
      </div>
    ),
  }
}

function LayoutDialog({
  initial,
  close,
  update,
}: {
  initial: Panel
  close: () => void
  update: (b: LayoutBook) => void
}) {
  const { run, toast, s } = useApp()
  const [book, setBook] = useState(initial.book)
  const [view, setView] = useState(initial.view)
  const [files, setFiles] = useState<FileView>()
  const [fileError, setFileError] = useState('')
  const [name, setName] = useState('')
  const [pinOnSave, setPinOnSave] = useState(false)
  const [instead, setInstead] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const compareButton = useRef<HTMLButtonElement>(null)
  const listPosition = useRef<number | undefined>(undefined)
  const returnToRow = useRef<string | undefined>(undefined)
  const returnToStarter = useRef<string | undefined>(undefined)
  const newButton = useRef<HTMLButtonElement>(null)
  const [copied, setCopied] = useState<{
    source: NamedLayout | LayoutPreset
    second?: NamedLayout
    id: string
  }>()
  const returnToSecond = useRef(false)
  const locked = useRef(false)
  const [fromList, setFromList] = useState(initial.view.action === 'list')
  const isList = view.action === 'list'
  const naming = view.action === 'save' || view.action === 'rename'
  const replacing = view.action === 'replace'
  const removing = view.action === 'delete'
  const switching = view.action === 'switch'
  const item = 'item' in view ? view.item : undefined
  const source = switching ? view.source : undefined
  const template = source?.type === 'preset' ? presets.find((item) => item.name === source.name) : undefined
  const saved = source?.type === 'saved' ? book.items.find((x) => x.id === source.id) : undefined
  const target = source && resolveLayout(book, source)
  const restore = source?.type === 'previous'
  const label =
    saved?.name || (source?.type === 'preset' ? source.name : restore ? '上次修改前' : item?.name)
  const identical = !!target && sameLayout(book.current, target)
  const names = savedNames(book)
  const full = names.length >= layoutLimit
  const pinsFull = book.pinned.length >= layoutPinLimit
  const problem =
    naming &&
    (view.action === 'save' && full
      ? '方案已满，请先在「我的方案」中删除一个。'
      : nameProblem(name, names, item?.id))
  const conflict = error || (!sameLayout(book.current, s) ? '当前键位已变化，请刷新后重新核对。' : '')
  const title = {
    list: '我的方案',
    compare: '对比方案',
    new: '新建方案',
    copy: '编辑副本',
    save: '保存当前方案',
    rename: '重命名方案',
    delete: '删除方案',
    replace: '用当前键位更新方案',
    replacePin: '替换固定位置',
    switch: restore ? '恢复上次设置' : identical ? '查看方案' : '切换方案',
  }[view.action]
  const button = {
    list: '',
    compare: '',
    new: '',
    copy: '',
    save: '保存方案',
    rename: '确认改名',
    delete: '确认删除',
    replace: '确认更新',
    replacePin: '确认替换',
    switch: restore ? '确认恢复' : '应用方案',
  }[view.action]

  useEffect(() => {
    if (returnToStarter.current) {
      const trigger =
        view.action === 'switch'
          ? newButton.current
          : Array.from(body.current?.querySelectorAll<HTMLButtonElement>('[data-preset]') ?? []).find(
              (el) => el.dataset.preset === returnToStarter.current,
            )
      returnToStarter.current = undefined
      listPosition.current = undefined
      if (trigger && !trigger.disabled) {
        trigger.focus({ preventScroll: true })
        trigger.scrollIntoView({ block: 'nearest' })
        return
      }
    }
    if (view.action === 'list' && (listPosition.current !== undefined || returnToRow.current)) {
      if (body.current) body.current.scrollTop = listPosition.current ?? 0
      listPosition.current = undefined
      const row = Array.from(body.current?.querySelectorAll<HTMLElement>('[data-layout-id]') ?? []).find(
        (entry) => entry.dataset.layoutId === returnToRow.current,
      )
      returnToRow.current = undefined
      const button =
        row?.querySelectorAll<HTMLButtonElement>('.layout-copy-compare')[returnToSecond.current ? 1 : 0] ??
        row?.querySelector<HTMLButtonElement>('.layout-copy:not(:disabled)') ??
        compareButton.current
      returnToSecond.current = false
      button?.focus({ preventScroll: true })
      row?.scrollIntoView({ block: 'nearest' })
      return
    }
    if (body.current) body.current.scrollTop = 0
    const firstStarter = body.current?.querySelector<HTMLButtonElement>(
      '.layout-starters[data-empty=true] button:enabled',
    )
    if (input.current) {
      input.current.focus()
      input.current.select()
    } else (firstStarter ?? body.current)?.focus({ preventScroll: true })
  }, [view])

  function go(next: View, message = '') {
    if (locked.current) return
    // A stale direct preview can also enter the library via “刷新方案”.
    if (next.action === 'list') setFromList(true)
    setName(next.action === 'rename' ? next.item.name : '')
    setInstead('')
    setPinOnSave(false)
    setError('')
    setFileError('')
    setNotice(message)
    setView(next)
  }
  function back() {
    if (locked.current) return
    if (fromList && !isList) go({ action: 'list' })
    else close()
  }
  async function perform(edit?: Exclude<LayoutEdit, LayoutDraftEdit>) {
    if (locked.current) return
    locked.current = true
    setBusy(true)
    // Freeze the revision from the moment the dialog opened. Do not silently
    // rebase a confirmation on top of new keys or a renamed entry.
    const result = await run(
      edit ? { op: 'layouts', revision: book.revision, ...edit } : { op: 'layouts', action: 'list' },
    )
    locked.current = false
    setBusy(false)
    if (!result.layouts) {
      setError(result.error || '方案读取失败，请刷新后重试。')
      return
    }
    update(result.layouts)
    setBook(result.layouts)
    if (!edit || edit.action === 'replace' || edit.action === 'delete') setCopied(undefined)
    // Leave the list in place for one-click operations. In particular, pinning
    // the last item in a full library shouldn't scroll back to the first.
    if (edit && (edit.action === 'pin' || edit.action === 'unpin' || edit.action === 'swapPins')) {
      setNotice('')
      setFileError('')
      return
    }
    const message = !edit
      ? '已刷新，请重新选择。'
      : {
          save: pinOnSave ? '方案已保存并固定到设备面板' : '方案已保存',
          rename: '已修改名称',
          delete: '方案已删除，当前设置保留',
          replace: '已更新保存的键位',
          replacePin: '已替换固定位置，原方案仍在列表中。',
          switch: restore ? '已恢复上次设置' : '已应用「' + label + '」',
        }[edit.action]
    if (!edit || (fromList && edit.action !== 'switch')) go({ action: 'list' }, message)
    else {
      close()
      toast(message)
    }
  }
  async function chooseFile() {
    if (locked.current) return
    locked.current = true
    setBusy(true)
    setNotice('')
    setFileError('')
    const result = await run({ op: 'layoutFile', action: 'preview', revision: book.revision })
    locked.current = false
    setBusy(false)
    if (result.error) {
      setFileError(result.error)
      if (body.current) body.current.scrollTop = 0
    } else if (result.layoutPreview) setFiles({ mode: 'import', preview: result.layoutPreview })
  }
  function returnToList(next: LayoutBook, message: string) {
    setFiles(undefined)
    setBook(next)
    update(next)
    go({ action: 'list' }, message)
  }
  if (files) return <LayoutFiles book={book} view={files} done={returnToList} />
  if (view.action === 'compare')
    return (
      <LayoutCompare
        book={book}
        initial={view.pair}
        close={back}
        fromList={fromList}
        finishMix={(next, result) => {
          if (result === 'compare') {
            setBook(next)
            update(next)
            return
          }
          returnToSecond.current = false
          if (result === 'list') {
            setCopied(undefined)
            returnToRow.current = undefined
            listPosition.current = undefined
            return returnToList(next, '已刷新，请重新选择。')
          }
          setCopied({ source: result.pair[0], second: result.pair[1], id: result.id })
          returnToRow.current = result.id
          returnToList(next, '')
        }}
      />
    )
  if (view.action === 'copy' || view.action === 'new') {
    const source = view.action === 'new' ? view.preset : view.item
    return (
      <LayoutCopy
        book={book}
        source={source}
        done={(next, added) => {
          if (added) {
            setCopied({ source, id: added })
            returnToRow.current = added
          } else if (view.action === 'new') {
            returnToStarter.current = source.name
            if (view.fromPreview && savedNames(next).length < layoutLimit) {
              setBook(next)
              update(next)
              go({ action: 'switch', source: { type: 'preset', name: source.name } })
              return
            }
          } else {
            returnToRow.current = view.item.id
          }
          returnToList(next, '')
        }}
      />
    )
  }
  function confirm() {
    if (problem || conflict || identical || busy) return
    if (view.action === 'save') return perform({ action: 'save', name, pin: pinOnSave })
    if (view.action === 'replacePin' && instead)
      return perform({ action: 'replacePin', id: view.item.id, instead })
    if (view.action === 'switch') return perform(view)
    if (view.action === 'rename') return perform({ action: 'rename', id: view.item.id, name })
    if (view.action === 'replace' || view.action === 'delete')
      return perform({ action: view.action, id: view.item.id })
  }
  return (
    <Modal
      stepBackOnEscape
      title={title}
      close={back}
      actions={
        isList ? (
          <div className="row layout-file-actions">
            <small>
              {names.length} / {layoutLimit} · 本机
            </small>
            <button
              ref={compareButton}
              disabled={busy || !!conflict || book.items.length < 2}
              aria-label="对比方案"
              title={book.items.length < 2 ? '至少需要两套可用方案' : '对比两套已存方案'}
              onClick={() => {
                const pair = firstPair(book)
                if (!pair || locked.current) return
                listPosition.current = body.current?.scrollTop
                go({ action: 'compare', pair })
              }}
            >
              <Columns />
              对比
            </button>
            <button
              disabled={busy || !!conflict}
              aria-label="导入方案"
              title="从 JSON 文件导入"
              onClick={() => void chooseFile()}
            >
              <FileArrowUp />
              导入
            </button>
            <button
              disabled={busy || !!conflict || !book.items.length}
              aria-label="导出方案"
              title={book.items.length ? '导出已保存的键位方案' : '请先保存一套方案'}
              onClick={() => setFiles({ mode: 'export' })}
            >
              <DownloadSimple />
              导出
            </button>
          </div>
        ) : target ? (
          <>
            <LayoutPracticeButton
              name={label || '当前键位'}
              layout={target}
              disabled={busy || !!conflict}
            />
            {template && (
              <button
                ref={newButton}
                className="layout-start-preset"
                disabled={busy || !!conflict || full}
                title={
                  full
                    ? '已存满 16 套，请先在「我的方案」腾出一个位置'
                    : '基于「' + template.name + '」编辑新方案，当前键位不变'
                }
                onClick={() => go({ action: 'new', preset: template, fromPreview: true })}
              >
                <Plus aria-hidden /> 以此新建
              </button>
            )}
          </>
        ) : null
      }
    >
      {isList && book.items.length > 0 && (
        <PinManager book={book} disabled={!!conflict} edit={(edit) => void perform(edit)} />
      )}
      <div className="layout-body" tabIndex={-1} ref={body} aria-busy={busy}>
        {isList && (
          <>
            {fileError && (
              <div className="row spread layout-file-alert">
                <span className="error" role="alert">
                  {fileError}
                </span>
                <button disabled={busy} onClick={() => void perform()}>
                  刷新方案
                </button>
              </div>
            )}
            {notice && (
              <div className="layout-notice" role="status">
                {notice}
              </div>
            )}
            <LayoutStarters
              empty={!names.length}
              full={full}
              disabled={busy || !!conflict}
              start={(preset) => go({ action: 'new', preset, fromPreview: false })}
            />
            {book.damaged.map((entry) => (
              <div className="layout-entry" key={entry.id} role="group" aria-label={entry.name}>
                <strong>{entry.name}</strong>
                <div className="row spread">
                  <small className="error">数据损坏，无法应用。其他方案可正常使用。</small>
                  <button
                    className="danger"
                    onClick={() => go({ action: 'delete', item: entry })}
                    title="删除"
                  >
                    <Trash />
                  </button>
                </div>
              </div>
            ))}
            {book.items.map((entry) => {
              const same = sameLayout(book.current, entry)
              const pinned = book.pinned.includes(entry.id)
              const base = entry.id === copied?.id ? copied.source : undefined
              const original = base && 'id' in base ? book.items.find((item) => item.id === base.id) : base
              const secondId = base && copied?.second?.id
              const second = secondId ? book.items.find((item) => item.id === secondId) : undefined
              return (
                <div
                  className="layout-entry"
                  data-layout-id={entry.id}
                  key={entry.id}
                  role="group"
                  aria-label={entry.name}
                >
                  <div className="row spread">
                    <strong>{entry.name}</strong>
                    <small>
                      {same ? '与当前一致' : differences(book.current, entry).length + ' 处不同'}
                    </small>
                  </div>
                  <div className="row spread">
                    <small>{dialLabel(entry.dial)}</small>
                    <div className="row">
                      <button
                        className="layout-copy"
                        title={full ? '已存满 16 套，请先腾出一个位置' : '复制并编辑这套键位'}
                        disabled={busy || !!conflict || full}
                        onClick={() => {
                          listPosition.current = body.current?.scrollTop
                          go({ action: 'copy', item: entry })
                        }}
                      >
                        <Copy aria-hidden />
                        复制
                      </button>
                      <button
                        className="layout-pin-toggle"
                        aria-pressed={pinned}
                        title={pinned ? '取消固定' : pinsFull ? '选择要替换的固定位置' : '固定到设备面板'}
                        disabled={!!conflict}
                        onClick={() => {
                          if (!pinned && pinsFull) go({ action: 'replacePin', item: entry })
                          else void perform({ action: pinned ? 'unpin' : 'pin', id: entry.id })
                        }}
                      >
                        <PushPin weight={pinned ? 'fill' : 'regular'} />
                        {pinned ? '已固定' : '固定'}
                      </button>
                      <button onClick={() => go({ action: 'rename', item: entry })} title="重命名">
                        <PencilSimple />
                      </button>
                      <button
                        className="danger"
                        onClick={() => go({ action: 'delete', item: entry })}
                        title="删除"
                      >
                        <Trash />
                      </button>
                      <button
                        disabled={same}
                        onClick={() => go({ action: 'replace', item: entry })}
                        title="用当前键位更新此方案"
                      >
                        更新
                      </button>
                      <button
                        className="outline"
                        onClick={() => go({ action: 'switch', source: { type: 'saved', id: entry.id } })}
                      >
                        {same ? '查看方案' : '预览切换'}
                      </button>
                    </div>
                  </div>
                  {original && (
                    <div className="layout-copy-result row spread">
                      <span role="status">
                        {second ? '组合方案' : 'id' in original ? '副本' : '新方案'}已保存，当前键位不变
                      </span>
                      <div className="row">
                        {(second ? [original, second] : [original]).map((start, i) => (
                          <button
                            key={i}
                            className="layout-copy-compare"
                            title={'对比「' + start.name + '」和「' + entry.name + '」'}
                            disabled={busy || !!conflict}
                            onClick={() => {
                              listPosition.current = body.current?.scrollTop
                              returnToRow.current = entry.id
                              returnToSecond.current = i === 1
                              go({ action: 'compare', pair: [start, entry] })
                            }}
                          >
                            <Columns aria-hidden />
                            {second
                              ? i === 0
                                ? '对比 A'
                                : '对比 B'
                              : 'id' in start
                                ? '对比原件'
                                : '对比内置方案'}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </>
        )}
        {naming && (
          <>
            <label className="layout-name">
              方案名称
              <input
                ref={input}
                placeholder="例如　写代码、晚间聊天"
                maxLength={2 * layoutNameLimit + 2}
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                    e.preventDefault()
                    void confirm()
                  }
                }}
                aria-label="方案名称"
                aria-invalid={!!(problem && name)}
                autoComplete="off"
              />
            </label>
            <div className="row spread layout-counter">
              {problem && (name || full) ? (
                <small role="alert" className="error">
                  {problem}
                </small>
              ) : (
                <small>同一台电脑上的角色共用这些方案。</small>
              )}
              <small>
                {Array.from(name.trim()).length} / {layoutNameLimit}
              </small>
            </div>
            {view.action === 'save' && (
              <>
                <Diagram layout={book.current} />
                <label className="row layout-pin-save">
                  <input
                    type="checkbox"
                    aria-label="同时固定到设备面板"
                    disabled={busy || pinsFull}
                    checked={pinOnSave}
                    onChange={(e) => setPinOnSave(e.target.checked)}
                  />
                  同时固定到设备面板
                  {pinsFull && <small>位置已满，可在「我的方案」中替换</small>}
                </label>
              </>
            )}
          </>
        )}
        {!naming && !isList && <strong className="layout-target">{label}</strong>}
        {removing && (
          <p>
            {book.pinned.includes(view.item.id)
              ? '删除这套方案后，设备面板上的固定入口也会移除。'
              : '只删除这个名称和保存的键位。'}
            当前设置与上次设置都会保留。
          </p>
        )}
        {view.action === 'replacePin' && (
          <PinReplacement book={book} selected={instead} select={setInstead} />
        )}
        {view.action === 'replace' && <Comparison before={view.item} after={book.current} mode="replace" />}
        {target && <Comparison before={book.current} after={target} />}
      </div>
      {conflict ? (
        <div className="row spread">
          <span role="alert" className="error">
            {conflict}
          </span>
          <button className="outline" disabled={busy} onClick={() => void perform()}>
            刷新方案
          </button>
        </div>
      ) : (
        <div className="row spread layout-foot">
          <small>
            {isList
              ? full
                ? '已达到保存上限。'
                : !names.length
                  ? '新建不会切换当前键位。'
                  : book.items.length === 1
                    ? '再保存或导入一套，可对比两套已存方案。'
                    : '修改键位后，已存方案保持原样。'
              : view.action === 'replacePin'
                ? '保留原方案，当前键位不变。'
                : replacing
                  ? '更新会覆盖已存方案，不能撤销。'
                  : switching
                    ? identical
                      ? '与当前设置一致。'
                      : restore
                        ? '再次恢复可切回当前设置。'
                        : '仅更改九键和旋钮，可恢复上次设置。'
                    : removing
                      ? '删除后无法恢复此方案。'
                      : view.action === 'save'
                        ? '只保存九键映射和旋钮范围。'
                        : ''}
          </small>
          <div className="row">
            {!isList && (
              <button onClick={back} disabled={busy}>
                {identical ? '返回' : '取消'}
              </button>
            )}
            {isList ? (
              <button className="primary" disabled={busy || full} onClick={() => go({ action: 'save' })}>
                <FloppyDisk /> 保存当前
              </button>
            ) : (
              !identical && (
                <button
                  className={removing ? 'outline danger' : 'primary'}
                  onClick={() => void confirm()}
                  disabled={
                    busy ||
                    !!problem ||
                    (view.action === 'replacePin' && !instead) ||
                    (view.action === 'rename' && name.trim() === item?.name)
                  }
                >
                  {button}
                </button>
              )
            )}
          </div>
        </div>
      )}
    </Modal>
  )
}

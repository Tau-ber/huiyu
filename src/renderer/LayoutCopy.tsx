import { useEffect, useLayoutEffect, useReducer, useRef, useState, type KeyboardEvent } from 'react'
import {
  ArrowRight,
  ArrowUUpLeft,
  ArrowUUpRight,
  FloppyDisk,
  ListBullets,
  PencilSimple,
  SquaresFour,
} from '@phosphor-icons/react'
import { copyName, copyEdit, editCopy, presetName, presetEdit, startCopy } from '../shared/layout-copy'
import type { LayoutPair } from '../shared/layout-compare'
import { currentPair, mixEdit, mixName } from '../shared/layout-mix'
import {
  differences,
  layoutLimit,
  layoutNameLimit,
  nameProblem,
  sameLayout,
  savedNames,
  type LayoutBook,
  type LayoutPreset,
  type NamedLayout,
} from '../shared/layouts'
import { CopyBoard } from './CopyBoard'
import { MixPicker, MixReview, MixSummary } from './LayoutMix'
import { LayoutPracticeButton } from './LayoutPractice'
import { Comparison } from './LayoutDiagram'
import { Modal, useApp } from './ui'
import './layout-copy.css'

type Props = {
  book: LayoutBook
  source: NamedLayout | LayoutPreset
  other?: NamedLayout
  done: (book: LayoutBook, added?: string) => void
}

export function LayoutCopy({ book: initial, source, other, done }: Props) {
  const { run, s } = useApp()
  const preset = !('id' in source)
  const sources: LayoutPair | undefined = !preset && other ? [source, other] : undefined
  const creating = preset || !!sources
  const subject = creating ? '新方案' : '副本'
  const origin = preset ? '内置方案' : '原方案'
  const nameLabel = creating ? '方案名称' : '副本名称'
  const saveLabel = creating ? '保存方案' : '保存副本'
  const [book, setBook] = useState(initial)
  const [draft, dispatch] = useReducer(editCopy, source, startCopy)
  const [suggested] = useState(() =>
    sources
      ? mixName(sources, savedNames(initial))
      : preset
        ? presetName(source, savedNames(initial))
        : copyName(source.name, savedNames(initial)),
  )
  const [name, setName] = useState(suggested)
  const [view, setView] = useState<'edit' | 'source' | 'current'>('edit')
  const review = view !== 'edit'
  const [manual, setManual] = useState(false)
  const [swapping, setSwapping] = useState(false)
  const [discard, setDiscard] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const lock = useRef(false)
  const input = useRef<HTMLInputElement>(null)
  const keep = useRef<HTMLButtonElement>(null)
  const wrapper = useRef<HTMLDivElement>(null)
  const moveFocus = useRef(false)
  const original = preset ? source : book.items.find((item) => item.id === source.id)
  const current = sources && currentPair(book, sources)
  const stable =
    !!original &&
    sameLayout(original, source) &&
    (!sources || (!!current && sameLayout(current[1], sources[1])))
  const pair = stable && current ? current : sources
  const names = savedNames(book)
  const count = differences(source, draft.layout).length
  const problem = nameProblem(name, names)
  const unavailable = !stable || names.length >= layoutLimit
  const conflict =
    error ||
    (!stable
      ? sources
        ? '来源键位已变化或删除，请重新选择。'
        : '原方案已被修改或删除，请返回列表重新选择。'
      : names.length >= layoutLimit
        ? '方案已满，请先腾出一个位置。'
        : !sameLayout(book.current, s)
          ? '当前键位已变化，请刷新后再核对。'
          : '')
  const dirty = !!count || name !== suggested
  function focusChoice() {
    const node = wrapper.current
    const currentRow = node?.querySelector<HTMLElement>(
      '.mix-rows [data-position="' + draft.position + '"] button[tabindex="0"]',
    )
    const target =
      currentRow ??
      node?.querySelector<HTMLElement>(
        '.mix-rows button[tabindex="0"],.copy-pad [aria-pressed=true],.copy-review',
      ) ??
      node?.querySelector<HTMLElement>('.mix-pad button[tabindex="0"]')
    target?.focus()
  }
  function selectMode(next: boolean, index = draft.position) {
    if (swapping || busy) return
    dispatch({ type: 'select', position: index })
    if (manual === next) return focusChoice()
    moveFocus.current = true
    setManual(next)
  }
  useLayoutEffect(() => {
    // A toolbar action may disable its own button. Restore focus before
    // Chromium's next frame can drop it outside the open dialog.
    const active = document.activeElement
    if (
      moveFocus.current ||
      (wrapper.current?.closest('dialog[open]') &&
        (active === document.body || active?.matches('button:disabled')))
    ) {
      moveFocus.current = false
      focusChoice()
    }
  }, [manual, draft])
  useEffect(() => {
    if (discard) keep.current?.focus()
    else if (review) wrapper.current?.querySelector<HTMLElement>('.copy-review')?.focus()
    else {
      input.current?.focus()
      input.current?.select()
    }
  }, [discard, review])
  function leave() {
    if (lock.current) return
    if (dirty) setDiscard(true)
    else done(book)
  }
  function back() {
    if (lock.current) return
    if (discard) setDiscard(false)
    else if (swapping) setSwapping(false)
    else if (review) setView('edit')
    else if (manual) selectMode(false)
    else leave()
  }
  async function submit(refresh = false) {
    if (lock.current || discard || swapping || (!refresh && (problem || conflict))) return
    lock.current = true
    setBusy(true)
    setNotice('')
    const result = await run(
      refresh
        ? { op: 'layouts', action: 'list' }
        : {
            op: 'layouts',
            revision: book.revision,
            ...(sources
              ? mixEdit(sources, name, draft.layout)
              : preset
                ? presetEdit(source, name, draft.layout)
                : copyEdit(source, name, draft.layout)),
          },
    )
    lock.current = false
    setBusy(false)
    if (!result.layouts) {
      setError(result.error || '无法保存' + subject + '，请刷新方案后重试。')
      return
    }
    const next = result.layouts
    if (refresh) {
      setBook(next)
      setError('')
      setNotice('已刷新并保留编辑，请再次核对。')
    } else done(next, next.items.at(-1)!.id)
  }
  function shortcuts(e: KeyboardEvent<HTMLDivElement>) {
    if (discard || swapping || busy || e.nativeEvent.isComposing || e.keyCode === 229 || e.altKey) return
    if (!e.ctrlKey && !e.metaKey) return
    if (e.key === 'Enter') {
      e.preventDefault()
      if (!e.repeat) void submit()
    } else if (!review && e.target !== input.current) {
      const key = e.key.toLowerCase()
      if (key === 'z' || key === 'y') {
        e.preventDefault()
        dispatch({ type: e.shiftKey || key === 'y' ? 'redo' : 'undo' })
      }
    }
  }
  return (
    <Modal
      stepBackOnEscape
      title={
        discard
          ? sources
            ? '放弃组合？'
            : creating
              ? '放弃新方案？'
              : '放弃这个副本？'
          : sources
            ? '组合新方案'
            : preset
              ? '新建方案'
              : '编辑副本'
      }
      close={back}
      actions={
        !discard && (
          <div className="row copy-tools" onKeyDown={shortcuts}>
            {review && (
              <button
                disabled={busy || !count}
                onClick={() => {
                  dispatch({ type: 'restore', original: source })
                  setView('edit')
                }}
                title={'将所有键位和旋钮恢复为' + (pair ? '方案 A' : origin) + '，可撤销'}
              >
                <ArrowUUpLeft aria-hidden />
                {pair ? '全用 A' : '全部还原'}
              </button>
            )}
            {!review && (
              <>
                <button
                  title="撤销修改"
                  disabled={busy || swapping || !draft.past.length}
                  onClick={() => dispatch({ type: 'undo' })}
                >
                  <ArrowUUpLeft aria-hidden />
                  撤销
                </button>
                <button
                  title="重做修改"
                  disabled={busy || swapping || !draft.future.length}
                  onClick={() => dispatch({ type: 'redo' })}
                >
                  <ArrowUUpRight aria-hidden />
                  重做
                </button>
              </>
            )}
            <LayoutPracticeButton editing name={name} layout={draft.layout} disabled={busy || swapping} />
            <button
              className="copy-toggle"
              aria-pressed={review}
              onClick={() => setView(review ? 'edit' : 'source')}
              disabled={busy || swapping}
            >
              {review ? (
                <>
                  <SquaresFour aria-hidden />
                  返回编辑
                </>
              ) : (
                <>
                  <ListBullets aria-hidden />
                  {pair ? '核对组合' : '查看差异'}
                </>
              )}
            </button>
          </div>
        )
      }
    >
      {discard ? (
        <div className="copy-discard">
          <p>
            {pair
              ? '组合还没保存。放弃后，两套来源方案和正在使用的键位都会保留。'
              : preset
                ? '从「' + source.name + '」开始的编辑还没保存。放弃后，内置方案和当前键位保持不变。'
                : '对「' + source.name + '」副本的修改还没保存。放弃后，原方案和当前键位都会保留。'}
          </p>
          <div className="row">
            <button onClick={() => done(book)} className="danger">
              放弃{pair ? '组合' : subject}
            </button>
            <button ref={keep} className="primary" onClick={back}>
              继续编辑
            </button>
          </div>
        </div>
      ) : (
        <div
          className="layout-copy-dialog"
          data-mix={!!pair}
          ref={wrapper}
          aria-busy={busy}
          onKeyDown={shortcuts}
        >
          <div className="copy-identity">
            {pair ? (
              review ? (
                <div className="mix-mode" role="group" aria-label="核对方式">
                  <button
                    disabled={busy}
                    aria-pressed={view === 'source'}
                    onClick={() => setView('source')}
                  >
                    对照来源
                  </button>
                  <button
                    disabled={busy}
                    aria-pressed={view === 'current'}
                    onClick={() => setView('current')}
                  >
                    对比当前
                  </button>
                </div>
              ) : (
                <div className="mix-mode" role="group" aria-label="组合方式">
                  <button
                    disabled={busy || swapping}
                    aria-pressed={!manual}
                    onClick={() => selectMode(false)}
                  >
                    逐项选用
                  </button>
                  <button
                    disabled={busy || swapping}
                    aria-pressed={manual}
                    onClick={() => selectMode(true)}
                  >
                    自由改键
                  </button>
                </div>
              )
            ) : (
              <>
                <div>
                  <small>{origin}</small>
                  <strong>{stable && original ? original.name : source.name}</strong>
                </div>
                <ArrowRight aria-hidden />
              </>
            )}
            {review ? (
              <button
                className="copy-preview-name"
                aria-label={'编辑' + nameLabel}
                onClick={() => setView('edit')}
              >
                <small>{subject}</small>
                <strong>{name.trim() || '请填写方案名称'}</strong>
                <PencilSimple aria-hidden />
              </button>
            ) : (
              <label>
                <span>{nameLabel}</span>
                <input
                  ref={input}
                  value={name}
                  title={name}
                  aria-label={nameLabel}
                  autoComplete="off"
                  disabled={busy}
                  aria-invalid={!!problem}
                  maxLength={2 * layoutNameLimit + 2}
                  onChange={(e) => {
                    setName(e.target.value)
                    setNotice('')
                  }}
                  onKeyDown={(e) => {
                    if (
                      e.key === 'Enter' &&
                      !e.ctrlKey &&
                      !e.metaKey &&
                      !e.nativeEvent.isComposing &&
                      e.keyCode !== 229
                    ) {
                      e.preventDefault()
                      focusChoice()
                    }
                  }}
                />
                <small>
                  {Array.from(name.trim()).length} / {layoutNameLimit}
                </small>
              </label>
            )}
          </div>
          {review ? (
            <div
              key={view}
              className="copy-review"
              role="region"
              aria-label={view === 'current' ? '新方案与当前键位的差异' : subject + '修改明细'}
              tabIndex={0}
            >
              {pair ? (
                view === 'current' ? (
                  <>
                    {sameLayout(book.current, draft.layout) && (
                      <p>九键和旋钮与当前设置相同，可以另存为独立方案。</p>
                    )}
                    <Comparison before={book.current} after={draft.layout} mode="mix" />
                  </>
                ) : (
                  <MixReview pair={pair} layout={draft.layout} current={book.current} />
                )
              ) : (
                <>
                  {!count && (
                    <p>
                      九键和旋钮与{origin}相同，可以另存为独立{subject}。
                    </p>
                  )}
                  <Comparison before={source} after={draft.layout} mode={preset ? 'preset' : 'copy'} />
                </>
              )}
            </div>
          ) : (
            <div className="copy-content" inert={busy}>
              {pair && !manual ? (
                <MixPicker
                  pair={pair}
                  draft={draft}
                  current={book.current}
                  showCurrent={() => setView('current')}
                  dispatch={(action) => {
                    if (action.type === 'restore') moveFocus.current = true
                    dispatch(action)
                  }}
                  edit={(i) => selectMode(true, i)}
                />
              ) : (
                <CopyBoard
                  source={source}
                  combining={!!pair}
                  subject={subject}
                  draft={draft}
                  dispatch={dispatch}
                  swapping={swapping}
                  setSwapping={setSwapping}
                />
              )}
            </div>
          )}
          <div className="copy-footer row spread">
            {conflict ? (
              <div className="copy-error row">
                <span className="error" role="alert">
                  {conflict}
                </span>
                <button
                  className="outline"
                  disabled={busy || swapping}
                  onClick={unavailable ? leave : () => void submit(true)}
                >
                  {unavailable ? '返回列表' : '刷新方案'}
                </button>
              </div>
            ) : problem ? (
              <small className="error" role="alert">
                {problem}
              </small>
            ) : (
              <div role="status" className="copy-summary">
                {pair ? (
                  <MixSummary pair={pair} layout={draft.layout} />
                ) : (
                  <strong>{count ? count + ' 处修改' : '与' + origin + '一致'}</strong>
                )}
                <small>
                  {notice ||
                    (pair
                      ? '保存不切换键位'
                      : preset
                        ? '保存后，当前键位保持不变'
                        : '另存后，当前键位保持不变')}
                </small>
              </div>
            )}
            <div className="row">
              <button disabled={busy} onClick={back}>
                {review || swapping ? '返回' : manual ? '返回选用' : '取消'}
              </button>
              <button
                className="primary"
                disabled={busy || swapping || !!conflict || !!problem}
                onClick={() => void submit()}
                title={saveLabel + '（⌘ / Ctrl + Enter）'}
              >
                <FloppyDisk aria-hidden />
                {busy ? '处理中…' : saveLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </Modal>
  )
}

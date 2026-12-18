import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowClockwise,
  ArrowCounterClockwise,
  Check,
  HandTap,
  Keyboard,
  Stop,
  X,
} from '@phosphor-icons/react'
import { dialLabel, labels, type Layout } from '../shared/layouts'
import { practice, readPractice, startPractice, type TrialInput } from '../shared/layout-practice'
import './layout-practice.css'

type Sample = { layout: Layout; name: string }
type EntryProps = Sample & { disabled: boolean; editing?: boolean }

export function LayoutPracticeButton({ layout, name, disabled, editing }: EntryProps) {
  const [sample, open] = useState<Sample>()
  const trigger = useRef<HTMLButtonElement>(null)
  const scroll = useRef<{ node: HTMLElement; top: number }[] | undefined>(undefined)
  function enter() {
    // The editor stays mounted. Resizing a large window can clamp even an
    // inert table's scrollTop to zero, so remember the original offsets.
    const parent = trigger.current?.closest('dialog')
    const lists = parent?.querySelectorAll<HTMLElement>('.copy-content,.copy-review,.mix-rows,.layout-body')
    scroll.current = Array.from(lists ?? [], (node) => ({ node, top: node.scrollTop }))
    open({ name: name.trim() || '未命名方案', layout: { mapping: [...layout.mapping], dial: layout.dial } })
  }
  useLayoutEffect(() => {
    if (sample || !scroll.current) return
    trigger.current?.focus({ preventScroll: true })
    for (const { node, top } of scroll.current) node.scrollTop = top
    scroll.current = undefined
  }, [sample])
  const goBack = () => open(undefined)
  return (
    <>
      <button
        type="button"
        ref={trigger}
        className="practice-open"
        aria-haspopup="dialog"
        aria-expanded={!!sample}
        title="用示例内容试按，不会改变正在使用的键位"
        disabled={disabled}
        onClick={enter}
      >
        <HandTap aria-hidden />
        试按
      </button>
      {sample &&
        createPortal(<LayoutPractice {...sample} close={goBack} editing={editing} />, document.body)}
    </>
  )
}

// A separate native modal keeps the editor inert without remounting its
// fields or scrolling a long comparison table back to the top. React portals
// still bubble key events, so handle shortcuts inside this boundary.
function LayoutPractice({
  layout,
  name,
  close,
  editing,
}: Sample & { close: () => void; editing?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const knob = useRef<HTMLButtonElement>(null)
  const [state, update] = useState(startPractice)
  const { active, person, candidate, scope, items, mail } = readPractice(state, layout)
  const { menu, last } = state
  const input = state.focus === 'ask' || state.focus === 'draft'
  const showQuestion = active.running && !input
  const selected = last?.type === 'key' ? last.index : -1
  const caption =
    last?.type === 'key'
      ? slot(selected) + ' · ' + labels[layout.mapping[selected]]
      : last?.type === 'turn'
        ? last.delta === 1
          ? '旋钮 · 顺时针'
          : '旋钮 · 逆时针'
        : last?.type === 'knob'
          ? '旋钮 · 按下'
          : last?.type === 'finish'
            ? '模拟完成'
            : last?.type === 'escape'
              ? '已取消'
              : '等待试按'
  const run = (event: TrialInput) => update((previous) => practice(previous, layout, event))
  function back() {
    if (state.menu || candidate || mail) run({ type: 'escape' })
    else close()
  }
  function keys(e: KeyboardEvent<HTMLDialogElement>) {
    e.stopPropagation()
    const key = e.key
    if (e.nativeEvent.isComposing || e.keyCode === 229 || e.altKey || e.metaKey || e.ctrlKey) {
      if (key === 'Enter' || key === 'Escape' || key === ' ') e.preventDefault()
      return
    }
    if (key === 'Escape') {
      e.preventDefault()
      if (!e.repeat) back()
      return
    }
    if (e.repeat && (key === 'Enter' || key === ' ')) {
      e.preventDefault()
      return
    }
    if (e.shiftKey) return
    if (/^[0-9]$/.test(key)) {
      e.preventDefault()
      if (!e.repeat) run(key === '0' ? { type: 'knob' } : { type: 'key', index: Number(key) - 1 })
    } else if (['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'].includes(key)) {
      e.preventDefault()
      run({ type: 'turn', delta: key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 1 })
    }
  }
  useLayoutEffect(() => {
    const root = dialog.current!
    const button = knob.current!
    root.showModal()
    button.focus({ preventScroll: true })
    let sum = 0,
      lastTime = 0
    function wheel(e: WheelEvent) {
      if (e.ctrlKey || !e.deltaY) return
      e.preventDefault()
      if (e.timeStamp - lastTime > 160 || sum * e.deltaY < 0) sum = 0
      lastTime = e.timeStamp
      sum += e.deltaY * (e.deltaMode === 0 ? 1 : 40)
      if (Math.abs(sum) >= 35) {
        run({ type: 'turn', delta: sum > 0 ? 1 : -1 })
        sum = 0
      }
    }
    button.addEventListener('wheel', wheel, { passive: false })
    return () => {
      button.removeEventListener('wheel', wheel)
      root.close()
    }
  }, [])
  function slot(i: number) {
    return 'K0' + (i + 1)
  }
  return (
    <dialog
      className="layout-practice"
      aria-label="试按键位"
      aria-describedby="practice-boundary"
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault()
        e.stopPropagation()
        back()
      }}
      onKeyDown={keys}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="row practice-head">
        <h2>试按键位</h2>
        <strong>{name}</strong>
        <button type="button" className="practice-reset" onClick={() => run({ type: 'reset' })}>
          <ArrowCounterClockwise aria-hidden />
          重新试按
        </button>
        <button type="button" title="退出试按" aria-label="退出试按" onClick={close}>
          <X aria-hidden />
        </button>
      </div>
      <div className="practice-body">
        <div className="practice-left">
          <div className="practice-pad" role="group" aria-label="试按九键">
            {layout.mapping.map((action, i) => (
              <button
                type="button"
                key={i}
                data-key={i + 1}
                data-last={i === selected}
                data-empty={action === 'none'}
                title={'按 ' + (i + 1) + ' 试用「' + labels[action] + '」'}
                aria-label={slot(i) + ' ' + labels[action]}
                onClick={() => run({ type: 'key', index: i })}
              >
                <small>{slot(i)}</small>
                <strong>{labels[action]}</strong>
              </button>
            ))}
          </div>
          <div className="practice-dial" role="group" aria-label="试按旋钮">
            <div>
              <small>旋钮</small>
              <strong>{dialLabel(layout.dial)}</strong>
            </div>
            <button
              title="逆时针旋转"
              aria-label="逆时针旋转"
              data-last={last?.type === 'turn' && last.delta === -1}
              onClick={() => run({ type: 'turn', delta: -1 })}
            >
              <ArrowCounterClockwise aria-hidden />
            </button>
            <button
              className="practice-knob"
              aria-label="按下旋钮"
              title="滚轮或方向键预选，按下确认"
              ref={knob}
              data-last={last?.type === 'knob'}
              onClick={() => run({ type: 'knob' })}
            >
              <i aria-hidden style={{ transform: 'rotate(' + state.turns * 24 + 'deg)' }} />
              <span>确认</span>
            </button>
            <button
              title="顺时针旋转"
              aria-label="顺时针旋转"
              data-last={last?.type === 'turn' && last.delta === 1}
              onClick={() => run({ type: 'turn', delta: 1 })}
            >
              <ArrowClockwise aria-hidden />
            </button>
          </div>
        </div>
        <div className="practice-right">
          <div
            className="practice-screen"
            role="region"
            aria-label="示例屏幕"
            aria-live="polite"
            aria-atomic="true"
          >
            <div className="row spread practice-top">
              <span>示例 · {state.mode}</span>
              <span className="practice-busy" data-running={active.running}>
                {active.running
                  ? '模拟回复中'
                  : active.outcome === 'stopped'
                    ? '已停止'
                    : active.outcome === 'done'
                      ? '模拟完成'
                      : '空闲'}
              </span>
            </div>
            <div className="practice-context row">
              <strong>{person}</strong>
              <span>{active.title}</span>
            </div>
            {menu ? (
              <div className="practice-menu">
                <small>
                  {menu.kind === 'phrases' && mail ? mail.from + ' · 选回复' : labels[menu.kind]}
                </small>
                {items.map((text, i) => (
                  <div key={text} data-choice={i === menu.index}>
                    {text}
                    {i === menu.index && <Check aria-label="已选" weight="bold" />}
                  </div>
                ))}
              </div>
            ) : candidate ? (
              <div className="practice-card practice-candidate">
                <small>预选{scope}</small>
                <strong>{candidate}</strong>
              </div>
            ) : mail ? (
              <div className="practice-card">
                <small>
                  {mail.from} · {mail.draft ? '示例回复草稿' : '示例来信'}
                </small>
                <strong>{mail.draft || mail.text}</strong>
              </div>
            ) : state.focus === 'memory' ? (
              <div className="practice-card">
                <small>示例记忆</small>
                <strong>偏好简明回答</strong>
              </div>
            ) : (
              <div className="practice-card" data-input={input}>
                <small>
                  {showQuestion
                    ? '示例提问'
                    : state.focus === 'ask'
                      ? '快速提问 · 示例输入框'
                      : active.draft.startsWith('…')
                        ? '示例草稿 · 末尾'
                        : '示例草稿'}
                </small>
                <strong>{showQuestion ? '继续' : active.draft || '还没有输入内容'}</strong>
              </div>
            )}
          </div>
          <div className="practice-feedback">
            <div className="row spread">
              <strong role="status" aria-atomic="true">
                {caption}
              </strong>
              {active.running && (
                <button
                  onClick={() => {
                    run({ type: 'finish' })
                    knob.current?.focus()
                  }}
                >
                  <Stop weight="fill" aria-hidden />
                  结束模拟
                </button>
              )}
            </div>
            <p aria-live="polite">{state.message}</p>
          </div>
        </div>
      </div>
      <div className="practice-foot row spread">
        <div>
          <strong id="practice-boundary">仅用示例内容，不发消息，不改当前键位。</strong>
          <small>
            <Keyboard aria-hidden />
            数字 1–9 试键，方向键旋转，0 确认
          </small>
        </div>
        <button type="button" className="primary" onClick={close}>
          {editing ? '返回编辑器' : '返回预览'}
        </button>
      </div>
    </dialog>
  )
}

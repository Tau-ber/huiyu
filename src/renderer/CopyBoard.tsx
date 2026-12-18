import { useEffect, useRef, useState, type KeyboardEvent, type Dispatch } from 'react'
import {
  ArrowRight,
  ArrowUUpLeft,
  ArrowsLeftRight,
  BookOpenText,
  Brain,
  CaretLeft,
  CaretRight,
  ChatCircleDots,
  Check,
  CheckCircle,
  Code,
  EnvelopeOpen,
  MinusCircle,
  PlusCircle,
  Quotes,
  StopCircle,
  Users,
} from '@phosphor-icons/react'
import { actions, type Action } from '../device'
import { dialPosition, type CopyDraft, type DraftAction } from '../shared/layout-copy'
import { positionLabel as slot } from '../shared/layout-mix'
import { dialLabel, labels, type Layout } from '../shared/layouts'

const icons = {
  continue: ChatCircleDots,
  stop: StopCircle,
  new: PlusCircle,
  prev: CaretLeft,
  next: CaretRight,
  confirm: CheckCircle,
  mode: ArrowsLeftRight,
  memory: Brain,
  ask: Code,
  phrases: Quotes,
  resume: BookOpenText,
  inbox: EnvelopeOpen,
  none: MinusCircle,
}

// The diagrams and palettes are confined to the dialog. Arrow navigation
// stays local. Only a click, Space, or Enter on a choice assigns an action.
export function navigate(e: KeyboardEvent<HTMLElement>, columns: number, select?: (index: number) => void) {
  if (e.altKey || e.ctrlKey || e.metaKey || e.nativeEvent.isComposing || e.keyCode === 229) return
  const buttons = Array.from(e.currentTarget.querySelectorAll('button'))
  const i = buttons.findIndex((button) => button === e.target)
  if (i < 0) return
  const end = buttons.length - 1
  let next = i
  switch (e.key) {
    case 'Home':
      next = 0
      break
    case 'End':
      next = end
      break
    case 'ArrowLeft':
      next = Math.max(0, i - 1)
      break
    case 'ArrowRight':
      next = Math.min(end, i + 1)
      break
    case 'ArrowUp':
      next = i >= columns ? i - columns : i
      break
    case 'ArrowDown':
      next = Math.min(end, i + columns)
      break
    default:
      return
  }
  e.preventDefault()
  select?.(next)
  buttons[next].focus()
}

export function CopyBoard({
  source,
  subject,
  draft,
  dispatch,
  swapping,
  setSwapping,
  combining,
}: {
  source: Layout
  subject: string
  draft: CopyDraft
  dispatch: Dispatch<DraftAction>
  swapping: boolean
  setSwapping: (active: boolean) => void
  combining?: boolean
}) {
  const [other, setOther] = useState<number>()
  const pad = useRef<HTMLDivElement>(null)
  const { layout, position } = draft
  const dial = position === dialPosition
  const raw = dial ? dialLabel(source.dial) : labels[source.mapping[position]]
  const current = dial ? dialLabel(layout.dial) : labels[layout.mapping[position]]
  const choose = (i: number) => dispatch({ type: 'select', position: i })
  const canSwap = (i: number) => i < dialPosition && layout.mapping[i] !== layout.mapping[position]
  function pick(i: number) {
    if (!swapping) choose(i)
    else if (canSwap(i)) {
      dispatch({ type: 'swap', other: i })
      setSwapping(false)
    }
  }
  const priorSwap = useRef(false)
  useEffect(() => {
    if (swapping || priorSwap.current) {
      setOther(undefined)
      pad.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus()
    }
    priorSwap.current = swapping
  }, [swapping])
  const bind = (action: Action) => dispatch({ type: 'bind', action })
  const target = (value: 'room' | 'person') => dispatch({ type: 'dial', value })
  const hint = swapping
    ? '单击另一枚按键对调，Esc 取消。'
    : dial
      ? '旋转预选，按下后才会切换。'
      : position >= 7 && layout.mapping[position] !== 'none'
        ? '离线工作台也使用这个位置。'
        : layout.mapping[position] === 'continue'
          ? '应用后，按此键会发送「继续」。'
          : !layout.mapping.includes('stop') && source.mapping.includes('stop')
            ? subject + '中已没有停止键。'
            : '选左侧位置，再指定动作。'
  return (
    <div className="copy-editor">
      <div className="copy-keyboard">
        <div className="copy-heading row spread">
          <strong>九键与旋钮</strong>
          <button
            className="copy-revert"
            aria-pressed={swapping}
            title={dial ? '旋钮只支持更换预选范围' : '选择另一枚按键，互换两个位置的动作'}
            disabled={dial || !layout.mapping.some((_, i) => canSwap(i))}
            onClick={() => setSwapping(!swapping)}
          >
            <ArrowsLeftRight aria-hidden />
            {swapping ? '取消对调' : '对调按键'}
          </button>
        </div>
        <div
          className="copy-pad"
          ref={pad}
          data-swapping={swapping}
          role="group"
          aria-label={subject + '键位'}
          onKeyDown={(e) => navigate(e, 3, swapping ? undefined : choose)}
        >
          {[...layout.mapping.map((a) => labels[a]), dialLabel(layout.dial)].map((action, i) => {
            const old = i === dialPosition ? dialLabel(source.dial) : labels[source.mapping[i]]
            const changed = old !== action
            return (
              <button
                key={i}
                data-changed={changed}
                aria-pressed={position === i}
                aria-label={slot(i) + ' ' + action}
                title={changed ? '原为「' + old + '」' : action}
                aria-disabled={swapping && !canSwap(i)}
                data-target={swapping && other === i && canSwap(i)}
                onFocus={() => {
                  if (swapping) setOther(i)
                }}
                onPointerEnter={() => {
                  if (swapping) setOther(i)
                }}
                tabIndex={position === i ? 0 : -1}
                onClick={() => pick(i)}
              >
                <small>{slot(i)}</small>
                <strong>{action}</strong>
              </button>
            )
          })}
        </div>
      </div>
      {swapping ? (
        <div className="copy-swap" role="status">
          <div className="copy-heading row">
            <strong>选择左侧另一枚按键</strong>
          </div>
          <div className="copy-swap-preview">
            <ArrowsLeftRight aria-hidden />
            {other !== undefined && canSwap(other) ? (
              <>
                <strong>对调后的动作</strong>
                <div className="row">
                  <span>{slot(position)}</span>
                  {current}
                  <ArrowRight aria-hidden />
                  <strong>{labels[layout.mapping[other]]}</strong>
                </div>
                <div className="row">
                  <span>{slot(other)}</span>
                  {labels[layout.mapping[other]]}
                  <ArrowRight aria-hidden />
                  <strong>{current}</strong>
                </div>
              </>
            ) : (
              <>
                <strong>
                  {slot(position)} · {current}
                </strong>
                <small>
                  {other !== undefined && other !== position
                    ? other === dialPosition
                      ? '按键不能和旋钮对调。'
                      : '这两枚键的动作已相同。'
                    : '选中另一枚键，即可互换两处动作。'}
                </small>
              </>
            )}
            <small>可以一次撤销这两处修改。</small>
          </div>
        </div>
      ) : (
        <div className="copy-bindings">
          <div className="copy-heading row spread">
            <div className="row">
              <strong>{slot(position)}</strong>
              <small>
                {combining ? 'A 为' : '原为'}
                {raw}
              </small>
            </div>
            <button
              className="copy-revert"
              disabled={raw === current}
              onClick={() => (dial ? target(source.dial) : bind(source.mapping[position]))}
            >
              <ArrowUUpLeft aria-hidden />
              {combining ? '用 A 的动作' : '还原此处'}
            </button>
          </div>
          {dial ? (
            <div
              className="copy-dials"
              role="group"
              aria-label={subject + '旋钮范围'}
              onKeyDown={(e) => navigate(e, 1)}
            >
              {(['person', 'room'] as const).map((value) => {
                const Icon = value === 'person' ? Users : ChatCircleDots
                return (
                  <button
                    key={value}
                    aria-label={dialLabel(value)}
                    aria-pressed={layout.dial === value}
                    onClick={() => target(value)}
                  >
                    <Icon aria-hidden />
                    <span>
                      <strong>{dialLabel(value)}</strong>
                      <small>
                        {value === 'person' ? '在本机角色之间切换' : '在当前角色和模式下切换会话'}
                      </small>
                    </span>
                    {layout.dial === value && <Check aria-hidden weight="bold" />}
                  </button>
                )
              })}
              <small>以上范围只在应用{subject}后生效。</small>
            </div>
          ) : (
            <div
              className="copy-options"
              role="group"
              aria-label={'为 ' + slot(position) + ' 指定动作'}
              onKeyDown={(e) => navigate(e, 3)}
            >
              {actions.map((a) => {
                const Icon = icons[a]
                const active = layout.mapping[position] === a
                return (
                  <button key={a} aria-pressed={active} tabIndex={active ? 0 : -1} onClick={() => bind(a)}>
                    <Icon aria-hidden />
                    {labels[a]}
                  </button>
                )
              })}
            </div>
          )}
        </div>
      )}
      <div className="copy-context row" role="status">
        <strong>{slot(position)}</strong>
        <span>
          {raw === current ? (
            current
          ) : (
            <>
              {raw} <ArrowRight aria-hidden /> {current}
            </>
          )}
        </span>
        <small>{hint}</small>
      </div>
    </div>
  )
}

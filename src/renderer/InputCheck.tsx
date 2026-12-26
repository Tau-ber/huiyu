import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowClockwise,
  ArrowCounterClockwise,
  Check,
  ClipboardText,
  RadioButton,
  Info,
  Pulse,
  X,
} from '@phosphor-icons/react'
import type { Device, DeviceState } from '../device'
import { reasons } from '../device/check-record'
import { InputRecord } from './InputRecord'
import {
  checks,
  checkProgress,
  checkSignal,
  displayCount,
  ExampleInputs,
  postpone,
  resumeCheck,
  startCheck,
  toggleGuide,
  type InputCheck,
} from '../device/input-check'
import type { FilterReason, InputSignal } from '../device/protocol'
import { dialLabel, labels, type Layout } from '../shared/layouts'
import './input-check.css'

type Source = { physical: boolean; enabled: boolean; layout: Layout }
export function InputCheckButton({
  device,
  hw,
  mapping,
  dial,
  onOpen,
}: Layout & {
  device: Device
  hw: DeviceState
  onOpen: () => void
}) {
  const [source, setSource] = useState<Source>()
  const trigger = useRef<HTMLButtonElement>(null)
  const physical = hw.status === 'connected'
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="input-check-open"
        aria-haspopup="dialog"
        aria-expanded={!!source}
        disabled={hw.status === 'connecting'}
        title={physical ? '检查九键和旋钮，暂时停用本机映射' : '未连接实体键盘，使用模拟演示'}
        onClick={() => {
          onOpen()
          setSource({ physical, enabled: hw.enabled, layout: { mapping: [...mapping], dial } })
        }}
      >
        输入检查
      </button>
      {source &&
        createPortal(
          <CheckDialog
            device={device}
            {...source}
            close={() => setSource(undefined)}
            trigger={trigger.current}
          />,
          document.body,
        )}
    </>
  )
}

function nextStep(state: InputCheck, index: number, physical: boolean) {
  const held = state.spots.findIndex((s) => s.phase !== 'idle')
  if (held >= 0) return '请松开' + (held === 10 ? '旋钮' : ' ' + checks[held])
  if (index < 0 && state.guide?.active) return physical ? '12 项均与提示一致' : '12 项模拟核对完成'
  if (index < 0) return physical ? '12 项均收到信号' : '12 项模拟完成'
  if (!physical) return '点一下「' + checks[index] + '」'
  if (index === 10) return '按下并松开旋钮'
  if (index === 9 || index === 11) return checks[index] + '转一格'
  return '按下并松开 ' + checks[index]
}

function guidance(state: InputCheck, physical: boolean, lost: boolean) {
  if (lost) return '本轮已结束。返回设备面板重新连接。'
  const held = state.spots.find((s) => s.phase !== 'idle')
  const guide = state.guide?.active ? state.guide : undefined
  if (held?.phase === 'prior' || guide?.warning === 'retry')
    return held ? '这次按压不完整，松开后请再按一次。' : '这次按压不完整，请重新操作。'
  if (guide?.warning === 'mixed') return '检测到同时操作，请每次只测一项。'
  if (guide && typeof guide.warning === 'number')
    return '提示「' + checks[guide.target] + '」，收到「' + checks[guide.warning] + '」。请重试。'
  if (held) return '收到松开信号后才计一次。'
  if (checkProgress(state).next < 0)
    return !physical
      ? '演示结果只适用于本次模拟。'
      : guide
        ? '切回自由检查可查看每项的实际次数。'
        : '可继续逐个复测，次数会累加。'
  if (guide) return '按高亮位置依次操作，跳过的项目会再提示。'
  return physical ? '可任意顺序操作，留空键同样能检测。' : '也可按 1–9，← → 旋转，0 按下。'
}

function spotLabel(phase: string, count: number, verified: boolean, guided: boolean, lost: boolean) {
  if (phase !== 'idle') return lost ? '未松开' : '按住'
  if (guided) return verified ? '已核对' : '待核对'
  return count ? displayCount(count) + ' 次' : '待测'
}

function signalLabel(state: InputCheck) {
  const { last, issue } = state
  if (issue) return issue === 'gap' ? '序号不连续' : reasons[issue] + ' · 已忽略'
  if (!last) return '等待输入'
  const name = last.index === 10 ? '旋钮' : checks[last.index]
  const edge = { down: '按下', up: '松开', turn: '一格', prior: '松开未计次' }[last.edge]
  return name + ' · ' + edge
}

function CheckDialog({
  device,
  physical,
  enabled,
  layout,
  close,
  trigger,
}: Source & {
  device: Device
  close(): void
  trigger: HTMLButtonElement | null
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const session = useRef<ReturnType<Device['inspect']>>(undefined)
  const example = useRef<ExampleInputs | undefined>(undefined)
  const keys = useRef(new Map<string, number>())
  const [state, update] = useState(() => startCheck())
  const [model, setModel] = useState('')
  const [lost, setLost] = useState(false)
  const [details, setDetails] = useState(false)
  const [record, showRecord] = useState(false)
  const recordTrigger = useRef<HTMLButtonElement | null>(null)
  useLayoutEffect(() => {
    if (!record && recordTrigger.current) {
      recordTrigger.current.focus({ preventScroll: true })
      recordTrigger.current = null
    }
  }, [record])
  const { done, next, ignored } = checkProgress(state)
  const guide = state.guide?.active ? state.guide : undefined
  const held = state.spots.some((spot) => spot.phase !== 'idle')

  useLayoutEffect(() => {
    const root = dialog.current!
    const pressedKeys = keys.current
    function cancelKeys() {
      if (!pressedKeys.size) return
      pressedKeys.clear()
      example.current = new ExampleInputs()
      update((s) => resumeCheck(s, []))
    }
    function resume() {
      if (document.hidden || !session.current) return
      const pressed = session.current.held()
      update((old) => resumeCheck(old, pressed))
    }
    if (physical) {
      const link = device.inspect({
        sample: (event) => update((old) => checkSignal(old, event)),
        disconnected: () => {
          session.current = undefined
          setLost(true)
        },
      })
      if (!link) setLost(true)
      else {
        session.current = link
        setModel(link.model)
        update(startCheck(link.held()))
        document.addEventListener('visibilitychange', resume)
      }
    } else {
      example.current = new ExampleInputs()
      window.addEventListener('blur', cancelKeys)
      document.addEventListener('visibilitychange', cancelKeys)
    }
    root.showModal()
    root.querySelector('h2')?.focus({ preventScroll: true })
    return () => {
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('blur', cancelKeys)
      document.removeEventListener('visibilitychange', cancelKeys)
      pressedKeys.clear()
      session.current?.close()
      session.current = undefined
      example.current = undefined
      root.close()
      trigger?.focus({ preventScroll: true })
    }
  }, [physical, device, trigger])

  function mock(events: InputSignal[] = []) {
    if (!physical && events.length) update((old) => events.reduce(checkSignal, old))
  }
  function reset() {
    if (lost) return
    if (!physical) example.current = new ExampleInputs()
    keys.current.clear()
    const initial = startCheck(session.current?.held())
    update(guide ? toggleGuide(initial) : initial)
    setDetails(false)
  }
  function back() {
    if (details) setDetails(false)
    else close()
  }
  function key(e: KeyboardEvent<HTMLDialogElement>) {
    e.stopPropagation()
    // The preview owns keydown, but a simulated press begun before opening
    // it must still receive its keyup in release().
    if (record || e.isDefaultPrevented()) return
    if (e.nativeEvent.isComposing || e.keyCode === 229 || e.altKey || e.metaKey || e.ctrlKey) {
      if (['Enter', 'Escape', ' '].includes(e.key)) e.preventDefault()
      return
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      if (!e.repeat) back()
      return
    }
    if (e.repeat && ['Enter', ' '].includes(e.key)) e.preventDefault()
    if (physical || e.shiftKey || document.hidden) return
    const index =
      e.key === 'ArrowLeft'
        ? 9
        : e.key === 'ArrowRight'
          ? 11
          : e.key === '0'
            ? 10
            : /^[1-9]$/.test(e.key)
              ? Number(e.key) - 1
              : -1
    if (index >= 0) {
      e.preventDefault()
      if (e.repeat || keys.current.has(e.code || e.key)) return
      const start = example.current?.edge(index, true)
      if (start?.length && index !== 9 && index !== 11) keys.current.set(e.code || e.key, index)
      mock(start)
    }
  }
  function release(e: KeyboardEvent<HTMLDialogElement>) {
    e.stopPropagation()
    const code = e.code || e.key
    const index = keys.current.get(code)
    if (index === undefined) return
    keys.current.delete(code)
    mock(example.current?.edge(index, false))
  }
  function binding(i: number) {
    if (i < 9) return labels[layout.mapping[i]]
    return i === 10 ? '确认' : dialLabel(layout.dial)
  }
  const explanation = guidance(state, physical, lost)
  const latest = state.last
  const count = latest && displayCount(state.spots[latest.index].count)
  return (
    <dialog
      className="input-check"
      ref={dialog}
      aria-label="输入检查"
      aria-describedby="check-scope"
      onKeyDown={key}
      onKeyUp={release}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return
        e.preventDefault()
        back()
      }}
    >
      <div className="check-head row">
        <h2 tabIndex={-1}>输入检查</h2>
        <span data-physical={physical} data-lost={lost}>
          {lost ? '实体已断开' : physical ? '实体 · ' + model : '模拟演示'}
        </span>
        <div className="check-mode row" role="group" aria-label="检查方式">
          <button type="button" aria-pressed={!guide} onClick={() => guide && update(toggleGuide)}>
            自由检查
          </button>
          <button
            type="button"
            aria-pressed={!!guide}
            disabled={lost && !state.guide}
            onClick={() => !guide && update(toggleGuide)}
          >
            逐项核对
          </button>
        </div>
        <button type="button" disabled={lost} onClick={reset}>
          <ArrowCounterClockwise aria-hidden />
          重新检查
        </button>
        <button type="button" aria-label="关闭输入检查" title="关闭" onClick={close}>
          <X aria-hidden />
        </button>
      </div>
      <div className="check-body">
        <div className="check-board" role="group" aria-label={physical ? '实体输入记录' : '模拟九键和旋钮'}>
          {checks.map((name, i) => {
            const spot = state.spots[i]
            const Icon =
              i === 9 ? ArrowCounterClockwise : i === 10 ? RadioButton : i === 11 ? ArrowClockwise : null
            const verified = guide ? guide.passed[i] : spot.count > 0
            const label = spotLabel(spot.phase, spot.count, verified, !!guide, lost)
            const props = {
              className: 'check-spot',
              'data-slot': i,
              'data-phase': spot.phase,
              'data-done': verified,
              'data-mismatch': guide?.warning === i,
              'data-next': next === i && !lost,
              'aria-label': [name, binding(i), label].join(' '),
            }
            const face = (
              <>
                <span>
                  {Icon && <Icon aria-hidden />}
                  {name}
                </span>
                {i < 9 && <strong>{binding(i)}</strong>}
                <small>
                  {verified && spot.phase === 'idle' && <Check weight="bold" aria-hidden />}
                  {label}
                </small>
              </>
            )
            return physical ? (
              <div key={name} role="group" {...props}>
                {face}
              </div>
            ) : (
              <button type="button" key={name} {...props} onClick={() => mock(example.current?.tap(i))}>
                {face}
              </button>
            )
          })}
        </div>
        <div className="check-readout">
          <div className="check-progress" aria-live="polite" aria-atomic="true">
            <div className="row spread">
              <span>
                {lost ? '断开前' : ''}
                {guide ? '已核对' : physical ? '已测' : '已模拟'}
              </span>
              {/* Keep keyboard focus through a complete press/release. Removing or
                  natively disabling a focused button can send keyup to the body. */}
              {guide && !lost && (
                <button
                  type="button"
                  className="check-later"
                  aria-disabled={held || done >= 11}
                  tabIndex={held || done >= 11 ? -1 : 0}
                  onClick={() => update(postpone)}
                >
                  稍后再测
                </button>
              )}
              <strong>{done} / 12</strong>
            </div>
            <progress max={12} value={done} aria-label="检查进度" />
            <h3>{lost ? '连接中断' : nextStep(state, next, physical)}</h3>
            <p data-warning={!lost && guide?.warning !== undefined}>{explanation}</p>
          </div>
          {details ? (
            <div className="check-stats" aria-label="信号详情" role="group">
              {(Object.keys(reasons) as FilterReason[]).map((reason) => (
                <div className="row spread" key={reason}>
                  <span>{reasons[reason]}</span>
                  <b>{displayCount(state.ignored[reason])}</b>
                </div>
              ))}
              <div className="row spread">
                <span>序号跳变</span>
                <b>{displayCount(state.gaps)}</b>
              </div>
              <small>跳变按次记录，不推断丢失的按键。</small>
            </div>
          ) : (
            <div className="check-latest">
              <small>
                <Pulse aria-hidden /> 最近信号
              </small>
              <strong role="status">{signalLabel(state)}</strong>
              <small>
                {state.issue
                  ? '查看信号详情可核对次数'
                  : latest
                    ? (binding(latest.index) === '留空'
                        ? '本机未绑定动作'
                        : '本机映射 · ' + binding(latest.index)) +
                      ' · 共 ' +
                      count +
                      (latest.edge === 'turn' ? ' 格' : ' 次')
                    : '键号下方显示当前映射'}
              </small>
            </div>
          )}
          <div className="check-tools row spread">
            <button type="button" onClick={() => setDetails(!details)} aria-expanded={details}>
              <Info aria-hidden />
              {details ? '返回信号' : '信号详情'}
            </button>
            <small>
              忽略 {displayCount(ignored)} · 跳变 {displayCount(state.gaps)}
            </small>
          </div>
        </div>
      </div>
      <div className="check-foot row">
        <div id="check-scope" className="grow">
          <strong>
            {lost
              ? '本轮已结束，可复制断开前的记录。'
              : physical
                ? enabled
                  ? '本机映射已暂停，退出后恢复。'
                  : '本机映射未启用，退出后仍关闭。'
                : '未连接实体键盘，仅模拟输入。'}
          </strong>
          <small>
            {physical
              ? '仅检查 SU7 厂商信号，系统键盘输出仍可能生效。'
              : '不会执行映射、发送消息或改变设置。'}
          </small>
        </div>
        <button
          type="button"
          className="check-record-open"
          aria-haspopup="dialog"
          aria-expanded={record}
          onClick={(event) => {
            recordTrigger.current = event.currentTarget
            showRecord(true)
          }}
        >
          <ClipboardText aria-hidden />
          本轮记录
        </button>
        {!physical && (
          <button
            className="check-repeat"
            type="button"
            disabled={!state.tracking}
            title="重复提交上一条模拟信号，观察去重结果"
            onClick={() => mock(example.current?.repeat())}
          >
            模拟重报
          </button>
        )}
        <button className="primary" type="button" onClick={close}>
          结束检查
        </button>
      </div>
      {record && (
        <InputRecord
          state={state}
          physical={physical}
          model={model}
          lost={lost}
          close={() => showRecord(false)}
        />
      )}
    </dialog>
  )
}

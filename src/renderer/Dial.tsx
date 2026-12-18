import { useEffect, useRef } from 'react'
import { ArrowClockwise, ArrowCounterClockwise } from '@phosphor-icons/react'
import type { Device, Control } from '../device'
import { useApp } from './ui'

// Resizing a window or a multiline preview can move a selected option
// outside the viewport without changing the list index.
export function keepDialSelectionVisible(viewport?: Element | null, target?: Element | null) {
  if (!viewport || !target) return
  const follow = () => target.scrollIntoView({ block: 'nearest' })
  const observer = new ResizeObserver(follow)
  observer.observe(viewport)
  follow()
  return () => observer.disconnect()
}

export function Dial({
  device,
  pulse,
  angle,
  picker = false,
  disabled = false,
}: {
  device: Device
  pulse?: Control
  angle: number
  picker?: boolean
  disabled?: boolean
}) {
  const { s, run } = useApp()
  const knob = useRef<HTMLButtonElement>(null)
  const drag = useRef({ y: 0, moved: false })
  useEffect(() => {
    const button = knob.current!
    if (!s.virtual || disabled) return
    // Native, non-passive wheel listener only on the dial. Small trackpad deltas
    // accumulate into one detent, and a large delta is capped at one per event.
    let last = 0,
      sum = 0
    function wheel(event: WheelEvent) {
      if (!event.deltaY || event.ctrlKey) return
      event.preventDefault()
      if (event.timeStamp - last > 160 || sum * event.deltaY < 0) sum = 0
      last = event.timeStamp
      sum += event.deltaY * (event.deltaMode === 0 ? 1 : 40)
      if (Math.abs(sum) >= 35) {
        device.turn(sum > 0 ? 1 : -1)
        sum = 0
      }
    }
    button.addEventListener('wheel', wheel, { passive: false })
    return () => button.removeEventListener('wheel', wheel)
  }, [device, s.virtual, disabled])
  return (
    <div className="row spread knob">
      {!picker && (
        <select
          aria-label="旋钮预选范围"
          value={s.dial}
          onChange={(e) => run({ op: 'dial', dial: e.target.value as 'person' | 'room' })}
        >
          <option value="person">选择角色</option>
          <option value="room">选择会话</option>
        </select>
      )}
      <button
        title="逆时针旋转"
        data-lit={pulse === 'left'}
        disabled={!s.virtual || disabled}
        onClick={() => device.turn(-1)}
      >
        <ArrowCounterClockwise />
      </button>
      <button
        ref={knob}
        className="dial"
        title="按下旋钮"
        aria-label="按下旋钮"
        aria-description="滚轮、上下拖动或方向键预选，点击或按回车确认"
        data-lit={pulse === 'knob'}
        disabled={!s.virtual || disabled}
        onClick={(e) => {
          if (!e.detail || !drag.current.moved) device.press()
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey) return
          if (['ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight'].includes(e.key)) {
            e.preventDefault()
            device.turn(e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 1)
          }
        }}
        onPointerDown={(e) => {
          if (e.button !== 0 || !e.isPrimary) return
          drag.current = { y: e.clientY, moved: false }
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId) || !s.virtual || disabled) return
          const dy = e.clientY - drag.current.y
          if (Math.abs(dy) < 13) return
          drag.current = { y: e.clientY, moved: true }
          device.turn(dy > 0 ? 1 : -1)
        }}
      >
        <span aria-hidden style={{ transform: 'rotate(' + angle + 'deg)' }} />
        确认
      </button>
      <button
        title="顺时针旋转"
        data-lit={pulse === 'right'}
        disabled={!s.virtual || disabled}
        onClick={() => device.turn(1)}
      >
        <ArrowClockwise />
      </button>
    </div>
  )
}

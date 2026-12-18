import { useEffect, useRef, useState } from 'react'
import { Coffee, X } from '@phosphor-icons/react'
import { CompanionTime, type BreakEvent } from '../shared/break'
import { useApp } from './ui'
import './break.css'

export function CompanionBreak() {
  const { s } = useApp()
  const [clock] = useState(() => new CompanionTime())
  const [hours, setHours] = useState(0)
  const dismiss = useRef(() => {})
  const companion = s.mode === '陪伴'
  const reply = s.lines.at(-1)
  const generation = companion && reply?.status === 'stream' ? reply.id : undefined

  useEffect(() => {
    let timer = 0
    function tick(event: BreakEvent = 'tick') {
      window.clearTimeout(timer)
      const present = companion && !document.hidden && document.hasFocus()
      const state = clock.update(Date.now(), present, event)
      setHours(state.hours)
      if (state.delay !== undefined) timer = window.setTimeout(refresh, state.delay)
    }
    function refresh() {
      tick()
    }
    function activity(event: Event) {
      if (event.target instanceof Element && event.target.closest('main .feed, main .composer'))
        tick('activity')
    }
    dismiss.current = () => tick('dismiss')
    tick(generation ? 'start' : 'tick')
    window.addEventListener('focus', refresh)
    window.addEventListener('blur', refresh)
    document.addEventListener('visibilitychange', refresh)
    const actions = ['input', 'pointerdown', 'wheel'] as const
    for (const action of actions) document.addEventListener(action, activity, { passive: true })
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('blur', refresh)
      document.removeEventListener('visibilitychange', refresh)
      for (const action of actions) document.removeEventListener(action, activity)
    }
  }, [clock, companion, generation])

  if (!companion || !hours) return null
  return (
    <div className="companion-break row" role="status" aria-live="polite">
      <Coffee weight="duotone" aria-hidden />
      <span className="grow">
        已连续使用陪伴模式 {hours} 小时。
        {s.service === 'demo' ? '当前是本地模拟角色' : '你正在与 AI 角色互动'}，休息一下吧。
      </span>
      <button title="关闭时长提醒" onClick={() => dismiss.current()}>
        <X />
      </button>
    </div>
  )
}

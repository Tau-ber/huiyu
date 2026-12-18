import './seek.css'
import { useState } from 'react'
import { CalendarDots, Hash } from '@phosphor-icons/react'
import type { Location } from './Search'
import { Modal, useApp } from './ui'

export function Seek({ close, locate }: { close: () => void; locate: (l: Location) => void }) {
  const { s, run } = useApp()
  const total = (s.earlier + s.lines.length) / 2
  const [round, setRound] = useState('')
  const [day, setDay] = useState('')
  const [failure, setFailure] = useState('')
  const [pending, setPending] = useState(false)
  async function go(target: { round: number } | { date: string }) {
    if (pending) return
    setPending(true)
    const r = await run({ op: 'seek', room: s.room, target })
    setPending(false)
    if (!r.page) {
      setFailure(r.error ?? '无法定位到这一轮。')
      return
    }
    locate({ ...r.page, focus: r.focus })
    close()
  }
  return (
    <Modal title="定位本会话" close={close}>
      <div className="seek-summary">
        <strong>{s.rooms.find((r) => r.id === s.room)?.title}</strong>
        <small>共 {total} 轮 · 包含已停止和失败的提问</small>
      </div>
      <form
        className="row seek-line"
        onSubmit={(e) => {
          e.preventDefault()
          if (day) void go({ date: day })
        }}
      >
        <label className="grow">
          <span>
            <CalendarDots /> 按提问日期
          </span>
          <input
            type="date"
            aria-label="提问日期"
            value={day}
            onChange={(e) => {
              setDay(e.target.value)
              setFailure('')
            }}
          />
        </label>
        <button className="outline" disabled={!day || pending}>
          定位当天
        </button>
      </form>
      <form
        className="row seek-line"
        onSubmit={(e) => {
          e.preventDefault()
          if (round) void go({ round: Number(round) })
        }}
      >
        <label className="grow">
          <span>
            <Hash /> 按轮次
          </span>
          <input
            type="number"
            aria-label="对话轮次"
            min={1}
            max={total}
            step="1"
            value={round}
            placeholder={'1 至 ' + total}
            onChange={(e) => {
              setRound(e.target.value)
              setFailure('')
            }}
          />
        </label>
        <button className="outline" disabled={!round || pending}>
          定位轮次
        </button>
      </form>
      {failure && (
        <small role="alert" className="error">
          {failure}
        </small>
      )}
      <div className="row spread">
        <small>按本机日期定位当天第一条提问。</small>
        <button className="bond-link" disabled={pending} onClick={() => go({ round: 1 })}>
          查看第一轮
        </button>
      </div>
    </Modal>
  )
}

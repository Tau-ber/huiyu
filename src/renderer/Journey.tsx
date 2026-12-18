import { useState } from 'react'
import {
  ArrowSquareOut,
  CheckCircle,
  Flag,
  Footprints,
  PencilSimple,
  Plus,
  ChatTeardropText,
} from '@phosphor-icons/react'
import type { Memory } from '../shared/api'
import { useApp } from './ui'
import './journey.css'

export type Source = { room: string; line: string }
export type Seed = { text: string; line: string }
type Actions = {
  edit: (m: Memory) => void
  add: (category: string) => void
  finish: (goal: Memory) => void
  write: (memory: Memory) => void
  jump: (where: Source) => void
}

export function SourceLink({ memory, jump }: Pick<Actions, 'jump'> & { memory: Memory }) {
  const ref = memory.source
  if (!ref) return null
  const label = ref.mode + ' · ' + ref.title + ' · ' + new Date(ref.time).toLocaleString('zh-CN')
  return (
    <button type="button" className="source-link" title={label} onClick={() => jump(ref)}>
      <ArrowSquareOut />
      查看原文
    </button>
  )
}

function month(time?: number) {
  return time ? new Date(time).toLocaleDateString('zh-CN', { year: 'numeric', month: 'long' }) : '早期记录'
}
export function Journey({ edit, add, finish, write, jump }: Actions) {
  const { s } = useApp()
  const [filter, setFilter] = useState('')
  const [inactive, setInactive] = useState(false)
  const [limit, setLimit] = useState(24)
  const owner = s.people.find((p) => p.id === s.person)!
  const blocked = owner.paused || s.rooms.find((r) => r.id === s.room)?.omitMemory
  const items = s.memories.filter((m) => m.category === '目标' || m.category === '共同经历')
  const entries = items
    .filter((m) => (!filter || m.category === filter) && (inactive || m.enabled))
    .sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0))
  return (
    <>
      <div className="trail-head">
        <div className="row">
          <Footprints weight="duotone" />
          <h3>和{owner.name}的足迹</h3>
        </div>
        <p>把想做的事写成目标。完成后，记下你们一起做了什么。</p>
        <div className="row">
          <button className="primary" onClick={() => add('目标')}>
            <Plus />
            写下目标
          </button>
          <button className="outline" onClick={() => add('共同经历')}>
            <Plus />
            记一件事
          </button>
        </div>
      </div>
      <div className="row spread trail-filter">
        <select
          aria-label="足迹类型"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value)
            setLimit(24)
          }}
        >
          <option value="">全部足迹</option>
          <option>目标</option>
          <option>共同经历</option>
        </select>
        <label className="check">
          <input type="checkbox" checked={inactive} onChange={(e) => setInactive(e.target.checked)} />
          显示已停用
        </label>
      </div>
      {!entries.length && (
        <p className="bond-empty">
          {!items.length ? '这里会保留你确认的目标与共同经历。' : '没有符合条件的记录。'}
        </p>
      )}
      {entries.length > 0 && (
        <div className="trail">
          {entries.slice(0, limit).map((m, i) => {
            const goal = m.category === '目标'
            return (
              <div key={m.id}>
                {(!i || month(m.updated) !== month(entries[i - 1].updated)) && <h3>{month(m.updated)}</h3>}
                <div className={'trail-entry' + (!m.enabled ? ' inactive' : '')}>
                  <div className="row">
                    <span className={'trail-dot ' + (goal ? 'goal' : '')}>
                      {goal ? <Flag weight="fill" /> : <CheckCircle weight="fill" />}
                    </span>
                    <small className="grow">
                      {m.updated ? new Date(m.updated).getDate() + ' 日 · ' : ''}
                      {m.category}
                      {m.enabled ? '' : ' · 已停用'}
                    </small>
                    <button title="编辑足迹" onClick={() => edit(m)}>
                      <PencilSimple />
                    </button>
                  </div>
                  <p className="raw">{m.text}</p>
                  <div className="row wrap">
                    {m.enabled && goal && <button onClick={() => finish(m)}>记为完成</button>}
                    {m.enabled && !blocked && (
                      <button onClick={() => write(m)} title="填入当前会话的草稿，不会直接发出">
                        <ChatTeardropText />
                        接着聊
                      </button>
                    )}
                    <SourceLink memory={m} jump={jump} />
                  </div>
                </div>
              </div>
            )
          })}
          {entries.length > limit && (
            <button className="bond-link" onClick={() => setLimit((n) => n + 24)}>
              查看更多足迹
            </button>
          )}
        </div>
      )}
      <small>
        日期按记录或修改时间排列。
        {blocked ? '当前已暂停使用记忆。' : '「接着聊」会把文字加到当前草稿，发送前可以编辑。'}
      </small>
    </>
  )
}

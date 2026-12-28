import { useState } from 'react'
import { BookBookmark, LinkSimpleHorizontal, X, ArrowBendDownRight } from '@phosphor-icons/react'
import { recallPlan } from '../shared/bond'
import { followCandidate, linkLimit, type UseDetail } from '../shared/follow'
import type { Line, Memory } from '../shared/api'
import { noteOrigin, notePositionLabel } from '../shared/notes'
import { Modal, useApp } from './ui'
import './follow.css'

const kindLabel = {
  fixed: '称呼或置顶',
  matching: '本轮匹配',
  carried: '接续上一轮',
  all: '全部启用',
  selected: '手动选择',
}

function importLabel(m: Memory, batches: Map<string, number>) {
  const batch = m.importBatch
  if (!noteOrigin(m.origin) && !batch) return
  const origin = noteOrigin(m.origin) ? m.origin : '未记录工具来源'
  if (!batch) return origin + ' · 无本机批次 · 未记录原位置'
  const time = new Date(batch.at).toLocaleString('zh-CN', { hour12: false })
  return `${origin} · ${notePositionLabel(batch.position)}\n批次 ${batches.get(batch.id)} · 导入于 ${time}`
}

export function TurnInfo({ line }: { line: Line }) {
  const { s, run, open, confirm, toast } = useApp()
  const [record, show] = useState<{ data: UseDetail; version: number }>()
  if (!line.recorded || line.role !== 'assistant' || line.status !== 'done') return null
  async function load() {
    const r = await run({ op: 'turnUse', room: s.room, reply: line.id })
    if (r.use) show({ data: r.use, version: r.state.version })
  }
  const trigger = (
    <button title="查看本轮带入的历史、记忆和偏好" onClick={load}>
      <BookBookmark />
      本轮带入
    </button>
  )
  if (!record) return trigger
  const { data, version } = record
  const current = new Map<string, Memory>()
  // Local numbers distinguish even same-second imports. Navigation uses the original IDs.
  const batches = new Map<string, number>()
  for (const m of s.memories) {
    current.set(m.id, m)
    const id = m.importBatch?.id
    if (id && !batches.has(id)) batches.set(id, batches.size + 1)
  }
  const active = data.items.filter((it) => current.get(it.id)?.enabled)
  return (
    <>
      {trigger}
      {version !== s.version ? (
        <Modal title="本轮带入" close={() => show(undefined)}>
          <p>当前资料已更新，请重新核对本轮记录。</p>
          <button onClick={load}>重新核对</button>
        </Modal>
      ) : (
        <Modal title="本轮带入" close={() => show(undefined)}>
          <section className="use-summary">
            <strong className="clip">{line.model}</strong>
            <span>
              {data.turns} 轮历史 · {data.count} 条记忆 · {data.preferences ? '包含' : '未带入'}相处偏好
            </span>
          </section>
          {active.length > 0 && (
            <div className="used-list">
              {active.map((item) => {
                const m = current.get(item.id)!
                const source = importLabel(m, batches)
                const batch = m.importBatch
                return (
                  <div key={item.id} className="used-row">
                    <div className="row spread">
                      <small className="bond-on">{kindLabel[item.kind]}</small>
                      <button
                        onClick={() =>
                          confirm(
                            (source ? source.replace('\n', ' · ') + '。' : '') +
                              '停用这条长期记忆？之后不再自动带入，原聊天中的文字仍然保留。',
                            async () => {
                              const r = await run({
                                op: 'disableTurnMemory',
                                room: s.room,
                                reply: line.id,
                                id: m.id,
                                person: s.person,
                              })
                              if (r.use) {
                                show({ data: r.use, version: r.state.version })
                                toast('已停用。可在记忆面板重新启用。')
                              }
                            },
                          )
                        }
                      >
                        停用记忆
                      </button>
                    </div>
                    <p className="raw">{m.text}</p>
                    {source && (
                      <div className="used-origin">
                        <small>{source}</small>
                        {batch && (
                          <button
                            onClick={() => {
                              show(undefined)
                              open('memory', { person: s.person, batch: batch.id, id: m.id })
                            }}
                          >
                            定位记忆
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
          {data.count === 0 && <p>这次没有带入长期记忆。</p>}
          {active.length < Math.min(data.count, linkLimit) && (
            <small>部分记忆已修改、停用或删除，原文不再显示。</small>
          )}
          {data.count > linkLimit && <small>只保留前 {linkLimit} 条记忆的关联。</small>}
          <small>
            记录的是客户端当时提供的内容范围，无法确认模型实际采用了哪条。历史与提问中可能也有相关文字。
          </small>
          <div className="row end">
            <button className="outline" onClick={() => show(undefined)}>
              关闭记录
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}

export function CarryHint({ draft }: { draft: string }) {
  const { s, run, open } = useApp()
  const ref = followCandidate(s, draft)
  const m = ref && recallPlan(s, draft).rows.find((r) => r.carried)?.memory
  if (!ref || !m) return null
  return (
    <div className="carry-hint row">
      <button className="grow" title="查看下次请求的记忆" onClick={() => open('context')}>
        <ArrowBendDownRight weight="bold" />
        <b>接续上一轮</b>
        <span className="clip">{m.text}</span>
      </button>
      <button
        title="结束这段记忆的接续，原历史仍保留"
        onClick={() => run({ op: 'dropTopic', room: s.room, reply: ref.reply })}
      >
        <X />
        不接续
      </button>
    </div>
  )
}

export function FollowSetting() {
  const { s, run } = useApp()
  const room = s.rooms.find((r) => r.id === s.room)!
  return (
    <div className="follow-setting stack">
      <label className="check">
        <input
          type="checkbox"
          checked={!!room.follow}
          onChange={(e) => run({ op: 'follow', room: s.room, value: e.target.checked })}
        />
        追问时接续上一轮记忆
      </label>
      <small>
        <LinkSimpleHorizontal />{' '}
        只在本会话生效。从下一次匹配开始，遇到「继续」「为什么」等短问，可沿用唯一匹配的普通记忆，最多两轮。称呼和置顶项不接续。聊天历史仍按下方设置带入。
      </small>
      {s.limit === 0 && <small>上下文为 0 轮时不会接续。</small>}
    </div>
  )
}

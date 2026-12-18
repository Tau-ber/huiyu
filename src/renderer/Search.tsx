import { useEffect, useRef, useState } from 'react'
import { MagnifyingGlass, ChatCircle, ArrowUpRight } from '@phosphor-icons/react'
import { Modal, useApp } from './ui'
import type { Hit, Mode, Page } from '../shared/api'
export type Location = Page & { focus?: string }
const scopes = { title: '标题', user: '我的提问', assistant: '角色回复' }
function highlight(value: string, term: string) {
  if (!term) return value
  const start = value.toLowerCase().indexOf(term.toLowerCase())
  if (start < 0) return value
  return (
    <>
      {value.slice(0, start)}
      <mark>{value.slice(start, start + term.length)}</mark>
      {value.slice(start + term.length)}
    </>
  )
}

export function Search({ close, locate }: { close: () => void; locate: (location: Location) => void }) {
  const { s, run } = useApp()
  const [query, setQuery] = useState('')
  const [mode, changeMode] = useState<Mode | ''>('')
  const [scope, filter] = useState<Hit['role'] | ''>('')
  const [index, select] = useState(0)
  const [result, setResult] = useState<{ key: string; hits: Hit[] }>()
  const owner = s.people.find((p) => p.id === s.person)!
  const term = query.trim()
  const key = JSON.stringify([term, s.person, mode, scope])
  const hits = result?.key === key ? result.hits : undefined
  const active = useRef<HTMLButtonElement>(null)
  const lock = useRef(false)
  useEffect(() => {
    select(0)
    if (!term) return
    let ignored = false
    const timer = setTimeout(async () => {
      const result = await run({
        op: 'search',
        person: s.person,
        query: term,
        mode: mode || undefined,
        scope: scope || undefined,
      })
      if (!ignored) setResult({ key, hits: result.hits ?? [] })
    }, 180)
    return () => {
      ignored = true
      clearTimeout(timer)
    }
  }, [key])
  useEffect(() => {
    active.current?.scrollIntoView({ block: 'nearest' })
  }, [index, hits])
  async function choose(h: Hit) {
    if (lock.current) return
    lock.current = true
    const r = await run({ op: 'jump', person: s.person, room: h.room, line: h.line ?? undefined })
    lock.current = false
    if (r.page) {
      locate({ ...r.page, focus: h.line ?? undefined })
      close()
    }
  }
  const list = term
    ? (hits ?? [])
    : s.rooms
        .slice(0, 6)
        .map((r): Hit => ({
          room: r.id,
          title: r.title,
          role: 'title',
          time: r.touched,
          mode: s.mode,
          line: null,
          excerpt: '',
        }))
  return (
    <Modal title="搜索会话" close={close}>
      <label className="row search-input">
        <MagnifyingGlass />
        <input
          autoFocus
          type="search"
          placeholder={'搜索「' + owner.name + '」的陪伴与编程记录'}
          aria-label="关键词"
          maxLength={100}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229 || !list.length) return
            if (e.key === 'Enter' && list[index]) void choose(list[index])
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              select((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length)
            }
          }}
        />
      </label>
      {term && (
        <div className="row search-filters">
          <select
            aria-label="筛选模式"
            value={mode}
            onChange={(e) => changeMode(e.target.value as Mode | '')}
          >
            <option value="">全部模式</option>
            <option>陪伴</option>
            <option>编程</option>
          </select>
          <select
            aria-label="搜索范围"
            value={scope}
            onChange={(e) => filter(e.target.value as Hit['role'] | '')}
          >
            <option value="">全部内容</option>
            {Object.entries(scopes).map(([k, v]) => (
              <option value={k} key={k}>
                {v}
              </option>
            ))}
          </select>
          <small className="grow">
            {!hits
              ? '搜索中…'
              : !hits.length
                ? '没有匹配项'
                : hits.length === 60
                  ? '最近 60 项'
                  : hits.length + ' 个结果'}
          </small>
        </div>
      )}
      <small>{!term ? '当前模式的最近会话' : '仅在本机查找'}　↑ ↓ 选择　Enter 打开</small>
      <div className="search-results">
        {list.map((h, i) => (
          <button
            ref={i === index ? active : null}
            data-chosen={i === index}
            onClick={() => choose(h)}
            key={h.line || h.room}
          >
            <ChatCircle />
            <span className="grow">
              <b className="clip">{highlight(h.title, term)}</b>
              {h.line && (
                <span className="excerpt">
                  {h.role === 'assistant' ? owner.name : '我'}　{highlight(h.excerpt, term)}
                </span>
              )}
              <small>
                {h.mode}　{new Date(h.time).toLocaleString('zh-CN', { hour12: false })}
              </small>
            </span>
            <ArrowUpRight />
          </button>
        ))}
      </div>
    </Modal>
  )
}

import { useState } from 'react'
import { ChatCircleText, BookBookmark, MagnifyingGlass } from '@phosphor-icons/react'
import type { Review, Selection } from '../shared/api'
import type { Overlap } from '../shared/overlap'

function toggle(ids: string[], id: string) {
  return ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]
}

type Props = {
  review: Review
  scope: Selection
  update: (selection: Selection) => void
  name: string
  custom: boolean
  overlap: Overlap
}

export function ScopePicker({ review, scope, update, name, custom, overlap }: Props) {
  const pairs = review.history.filter((l) => l.role === 'user')
  const [phase, choose] = useState<'turns' | 'memories'>(
    (custom && pairs.length) || !review.memories.length ? 'turns' : 'memories',
  )
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(50)
  const history = phase === 'turns'
  const term = query.trim().toLowerCase()
  const list = history ? pairs : review.memories
  const indices = list
    .map((_, i) => i)
    .filter(
      (i) =>
        !term ||
        (history
          ? pairs[i].content.toLowerCase().includes(term) ||
            review.history[2 * i + 1].content.toLowerCase().includes(term)
          : review.memories[i].text.toLowerCase().includes(term)),
    )
  const visible = new Set(indices.map((i) => list[i].id))
  const selected = new Set(scope[phase])
  const all = indices.length > 0 && indices.every((i) => selected.has(list[i].id))
  function switchTo(part: typeof phase) {
    choose(part)
    setQuery('')
    setLimit(50)
  }
  return (
    <div className="choose-context">
      <div className="row spread pick-tabs">
        <button aria-pressed={history} onClick={() => switchTo('turns')}>
          <ChatCircleText />
          历史 {scope.turns.length}/{pairs.length}
        </button>
        <button aria-pressed={!history} onClick={() => switchTo('memories')}>
          <BookBookmark />
          记忆 {scope.memories.length}/{review.memories.length}
        </button>
        <div className="grow" />
        <button
          disabled={!indices.length}
          onClick={() =>
            update({
              ...scope,
              [phase]: all
                ? scope[phase].filter((id) => !visible.has(id))
                : [...new Set([...scope[phase], ...visible])],
            })
          }
        >
          {all ? '清空' : '全选'}
          {term && '匹配项'}
        </button>
      </div>
      {(history ? !!pairs.length : list.length > 6) && (
        <label className="row scope-query">
          <MagnifyingGlass />
          <input
            type="search"
            aria-label={history ? '搜索本轮问答' : '搜索本轮记忆'}
            placeholder={history ? '查找提问或回答中的文字' : '查找记忆中的文字'}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setLimit(50)
            }}
          />
          {term && <small>{indices.length} 项</small>}
        </label>
      )}
      <div className="choices" key={phase}>
        {indices.slice(0, limit).map((i) => {
          const row = list[i]
          const check = (
            <input
              type="checkbox"
              aria-label={
                custom
                  ? history
                    ? '选择第 ' + (i + 1) + ' 轮'
                    : '选择第 ' + (i + 1) + ' 条记忆'
                  : history
                    ? '本轮带入第 ' + (i + 1) + ' 轮问答'
                    : '本轮带入' + review.memories[i].text
              }
              checked={selected.has(row.id)}
              onChange={() => update({ ...scope, [phase]: toggle(scope[phase], row.id) })}
            />
          )
          if (history) {
            const hits = overlap.hits.get(row.id)
            return (
              <div key={row.id} className="pick-entry">
                <label className="check">
                  {check}
                  <span className="clip grow">{pairs[i].content}</span>
                  {hits && (
                    <small className="scope-hit">
                      {hits.length === 2 ? '双方' : hits[0] === 'user' ? '提问' : '回答'}可能相关
                    </small>
                  )}
                </label>
                <details>
                  <summary>查看完整问答</summary>
                  <p className="raw">我　{pairs[i].content}</p>
                  <p className="raw">
                    {name}　{review.history[i * 2 + 1].content}
                  </p>
                </details>
              </div>
            )
          }
          const m = review.memories[i]
          return (
            <label key={row.id} className="pick-entry check">
              {check}
              <span>
                <small className={selected.has(row.id) ? 'bond-on' : ''}>
                  {m.category} · {selected.has(row.id) ? review.reasons[i] : '本次不带入'}
                </small>
                <span className="raw" style={{ display: 'block' }}>
                  {m.text}
                </span>
              </span>
            </label>
          )
        })}
        {indices.length > limit && (
          <button className="outline" onClick={() => setLimit(limit + 50)}>
            再显示 50 项
          </button>
        )}
        {!indices.length && (
          <small>
            {term ? '没有匹配项。' : history ? '本次没有可选的完整问答。' : '本次没有可选的长期记忆。'}
          </small>
        )}
      </div>
      {review.preference && (
        <label className="check include-traits">
          <input
            type="checkbox"
            checked={scope.preference}
            onChange={(e) => update({ ...scope, preference: e.target.checked })}
          />
          带入相处偏好
        </label>
      )}
    </div>
  )
}

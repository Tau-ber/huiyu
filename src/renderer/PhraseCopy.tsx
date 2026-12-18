import { useEffect, useState } from 'react'
import { MagnifyingGlass, PushPin } from '@phosphor-icons/react'
import type { Person } from '../shared/api'
import { phraseMatch } from '../shared/phrase-book'
import { assessTransfer } from '../shared/phrase-transfer'
import type { Phrase, PhraseScope } from '../shared/phrases'
import { useApp } from './ui'

type Props = {
  scope: PhraseScope
  saved: Phrase[]
  busy: boolean
  wait: (value: boolean) => void
  cancel: () => void
  reload: (next: Phrase[]) => void
  complete: (next: Phrase[], count: number) => void
}

// Duplicate names are allowed. The position matches the order in the sidebar.
export function roleLabel(people: Person[], id: string) {
  const index = people.findIndex((p) => p.id === id)
  const { name } = people[index]
  return people.some((p) => p.name === name && p.id !== id) ? '第 ' + (index + 1) + ' 位 · ' + name : name
}

export function PhraseCopy({ scope, saved, busy, wait, cancel, reload, complete }: Props) {
  const { s, run } = useApp()
  const { person, people } = s
  const [source, select] = useState('')
  const [sourceRows, load] = useState<Phrase[]>()
  const [revision, refresh] = useState(0)
  const [query, search] = useState('')
  const [picked, choose] = useState<string[]>([])
  const [review, setReview] = useState(false)
  const [error, fail] = useState('')
  const name = scope === 'chat' ? '聊天常用语' : '社交常用回复'
  const origin = { op: 'phrases', scope, person } as const
  function reset(next: string) {
    select(next)
    load(undefined)
    search('')
    choose([])
    setReview(false)
    fail('')
  }

  useEffect(() => {
    if (!source) return
    let active = true
    async function read() {
      const [from, target] = await Promise.all([
        run({ ...origin, action: 'source', source }),
        run({ ...origin, action: 'list' }),
      ])
      if (!active) return
      if (!from.phrases || !target.phrases || from.error || target.error) {
        fail(from.error || target.error || '读取常用语失败。')
        return
      }
      reload(target.phrases)
      load(from.phrases)
    }
    void read()
    return () => {
      active = false
    }
  }, [source, person, scope, revision])

  const withScope = (row: Phrase) => ({ ...row, scope })
  const rows = sourceRows ?? []
  const { conflicts, free } = assessTransfer(saved.map(withScope), rows.map(withScope))
  const left = free[scope] - picked.length
  const match = phraseMatch(query)
  const visible = rows
    .map((row, i) => ({ row, conflict: conflicts[i] }))
    .filter(({ row }) => (review ? picked.includes(row.id) : match(row)))
  const available = visible.filter((item) => !item.conflict).map(({ row }) => row.id)
  const checked = available.filter((id) => picked.includes(id)).length
  const notEnough = available.length - checked > left
  const locked = busy || !!error
  function toggle(ids: string[], checked: boolean) {
    const next = checked ? [...new Set([...picked, ...ids])] : picked.filter((id) => !ids.includes(id))
    if (next.length > free[scope]) return
    choose(next)
    if (!next.length) setReview(false)
  }
  async function copy() {
    if (locked || !picked.length) return
    const items = rows
      .filter((item) => picked.includes(item.id))
      .map(({ id, revision }) => ({ id, revision }))
    wait(true)
    const result = await run({ ...origin, action: 'copy', source, items })
    wait(false)
    if (result.error || !result.phrases) return fail(result.error ?? '复制未完成，请重新读取。')
    complete(result.phrases, items.length)
  }
  return (
    <>
      <div className="row phrase-copy-source">
        <select
          autoFocus
          aria-label="来源角色"
          value={source}
          disabled={busy}
          onChange={(e) => reset(e.target.value)}
        >
          <option value="">选择来源角色</option>
          {people
            .filter((p) => p.id !== person)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {roleLabel(people, p.id)}
              </option>
            ))}
        </select>
        <div className="phrase-find grow row">
          <MagnifyingGlass aria-hidden />
          <input
            aria-label="搜索来源常用语"
            placeholder="搜索标题或正文"
            maxLength={100}
            value={review ? '' : query}
            disabled={!sourceRows || locked || review}
            onChange={(e) => search(e.target.value)}
          />
        </div>
      </div>
      <div className="phrase-copy-summary row">
        <strong>{name}</strong>
        <small className="grow">{!left ? '容量已满' : '还可添加 ' + left + ' 条'}</small>
        <label className="check">
          <input
            type="checkbox"
            checked={review}
            disabled={locked || !picked.length}
            onChange={(e) => setReview(e.target.checked)}
          />
          仅看已选
        </label>
        <label
          className="check"
          title={notEnough ? '剩余位置不足，请逐条勾选' : '只选择当前列表中可复制的条目'}
        >
          <input
            type="checkbox"
            aria-label="全选可用项"
            checked={checked > 0 && checked === available.length}
            ref={(box) => {
              if (box) box.indeterminate = checked > 0 && checked < available.length
            }}
            disabled={locked || !available.length || notEnough || review}
            onChange={(e) => toggle(available, e.target.checked)}
          />
          全选可用项
        </label>
      </div>
      <div className="phrase-copy-list" key={JSON.stringify([source, query, review])}>
        {visible.length === 0 && (
          <p className="phrase-none">
            {!source
              ? '先选择来源角色，查看对方保存的' + name + '。'
              : !sourceRows
                ? error
                  ? ''
                  : '正在读取…'
                : !rows.length
                  ? '该角色还没有保存' + name + '。'
                  : '没有找到匹配的常用语。'}
          </p>
        )}
        {visible.map(({ row, conflict }) => {
          const selected = picked.includes(row.id)
          const reason =
            conflict === 'title'
              ? '标题相同'
              : conflict === 'text'
                ? '正文相同'
                : !left && !selected
                  ? '容量已满'
                  : ''
          return (
            <label key={row.id} className="phrase-copy-item">
              <input
                type="checkbox"
                aria-label={'选择 ' + row.title}
                aria-describedby={reason ? 'copy-reason-' + row.id : undefined}
                checked={selected}
                disabled={locked || !!reason}
                onChange={(e) => toggle([row.id], e.target.checked)}
              />
              <span className="grow">
                <strong>{row.title}</strong>
                {row.pinned && (
                  <small>
                    <PushPin weight="fill" aria-hidden /> 置顶
                  </small>
                )}
                <span>{row.text}</span>
              </span>
              {reason && <small id={'copy-reason-' + row.id}>{reason}</small>}
            </label>
          )
        })}
      </div>
      {error && (
        <div className="row phrase-copy-error">
          <p className="grow error" role="alert">
            {error}
          </p>
          <button
            className="outline"
            disabled={busy}
            onClick={() => {
              reset(source)
              refresh((value) => value + 1)
            }}
          >
            重新读取
          </button>
        </div>
      )}
      <div className="row phrase-copy-actions">
        <div className="grow">
          <strong role="status">已选 {picked.length} 条</strong>
          <small>{notEnough && left > 0 ? '位置不足，请逐条勾选。' : '保留置顶，复制后两边独立。'}</small>
        </div>
        <button disabled={busy} onClick={cancel}>
          取消
        </button>
        <button className="primary" disabled={locked || !picked.length} onClick={copy}>
          {busy ? '正在复制…' : '确认复制'}
        </button>
      </div>
    </>
  )
}

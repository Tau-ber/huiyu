import { useEffect, useState } from 'react'
import { PushPin } from '@phosphor-icons/react'
import { assessTransfer, type PortablePhrase } from '../shared/phrase-transfer'
import type { PhraseScope } from '../shared/phrases'
import { Modal, useApp } from './ui'

const scopes: PhraseScope[] = ['chat', 'reply']
const names = { chat: '聊天常用语', reply: '社交常用回复' }

function useSavedPhrases() {
  const {
    s: { person },
    run,
  } = useApp()
  const [saved, setSaved] = useState<PortablePhrase[] | null>()
  useEffect(() => {
    let active = true
    async function load() {
      const lists = await Promise.all(
        scopes.map(async (scope) => {
          const result = await run({ op: 'phrases', action: 'list', person, scope })
          return result.phrases?.map(({ title, text, pinned }) => ({ scope, title, text, pinned }))
        }),
      )
      if (active) setSaved(lists.every(Boolean) ? lists.flatMap((list) => list ?? []) : null)
    }
    void load()
    return () => {
      active = false
    }
  }, [person])
  return saved
}

export function ExportOptions({
  selected,
  change,
  busy,
}: {
  selected: PhraseScope[]
  change: (scopes: PhraseScope[]) => void
  busy: boolean
}) {
  const saved = useSavedPhrases()
  return (
    <fieldset disabled={busy} className="transfer-export">
      <legend>附加常用语（可选）</legend>
      <div className="row wrap">
        {scopes.map((scope) => {
          const count = saved?.filter((p) => p.scope === scope).length
          return (
            <label className="check" key={scope}>
              <input
                type="checkbox"
                aria-label={names[scope]}
                disabled={!count}
                checked={selected.includes(scope)}
                onChange={(e) =>
                  change(e.target.checked ? [...selected, scope] : selected.filter((s) => s !== scope))
                }
              />
              {names[scope]} <small>{count === undefined ? '—' : count + ' 条'}</small>
            </label>
          )
        })}
      </div>
      {saved === null ? (
        <small role="alert" className="error">
          未能读取常用语。要附加常用语，请取消后重试。
        </small>
      ) : (
        <small>附加常用语后，需使用 v0.12 或更新版本恢复。</small>
      )}
    </fieldset>
  )
}

function PhraseContent({ phrase }: { phrase: PortablePhrase }) {
  return (
    <span className="transfer-content grow">
      <strong>{phrase.title}</strong>
      {phrase.pinned && (
        <small>
          <PushPin weight="fill" aria-hidden />
          置顶
        </small>
      )}
      <span>{phrase.text}</span>
    </span>
  )
}

export function PhrasePreview({ phrases }: { phrases: PortablePhrase[] }) {
  return (
    <details>
      <summary>
        查看常用语 ·{' '}
        {scopes
          .map((scope) => names[scope] + ' ' + phrases.filter((p) => p.scope === scope).length + ' 条')
          .join(' · ')}
      </summary>
      <div className="transfer-preview">
        {scopes.map((scope) => {
          const rows = phrases.filter((p) => p.scope === scope)
          return (
            rows.length > 0 && (
              <div key={scope}>
                <h3>{names[scope]}</h3>
                {rows.map((phrase, index) => (
                  <PhraseContent key={index} phrase={phrase} />
                ))}
              </div>
            )
          )
        })}
      </div>
    </details>
  )
}

export function Transfer({
  source,
  target,
  incoming,
  busy,
  back,
  merge,
}: {
  source: string
  target: string
  incoming: PortablePhrase[]
  busy: boolean
  back: () => void
  merge: (indices: number[]) => void
}) {
  const saved = useSavedPhrases()
  const [chosen, choose] = useState<number[]>([])
  const assessment = saved && assessTransfer(saved, incoming)
  function toggle(indices: number[], checked: boolean) {
    choose((current) =>
      checked ? [...new Set([...current, ...indices])] : current.filter((i) => !indices.includes(i)),
    )
  }
  return (
    <Modal title="只导入常用语" close={back}>
      <div className="transfer-heading">
        <p>
          来源 <strong>{source}</strong>　→　当前角色 <strong>{target}</strong>
        </p>
        <small>仅添加勾选的内容，保留置顶状态。不会新建角色、改动私聊、切换会话或模型。</small>
      </div>
      {assessment ? (
        <div className="transfer-list">
          {scopes.map((scope) => {
            // Indices refer to the original backup, even if uses are interleaved.
            const rows = incoming
              .map((phrase, index) => ({ phrase, index }))
              .filter((row) => row.phrase.scope === scope)
            if (!rows.length) return null
            const available = rows.map((row) => row.index).filter((i) => !assessment.conflicts[i])
            const picked = available.filter((i) => chosen.includes(i)).length
            const capacity = assessment.free[scope]
            const full = picked >= capacity
            const insufficient = available.length > capacity
            return (
              <fieldset key={scope} disabled={busy} aria-label={names[scope]}>
                <div className="row spread wrap transfer-group">
                  <strong>{names[scope]}</strong>
                  <small className="grow">
                    已选 {picked} 条 · 可再添加 {capacity - picked} 条
                    {insufficient && (capacity ? '，请逐条选择' : '，容量已满')}
                  </small>
                  <label className="check">
                    <input
                      type="checkbox"
                      aria-label={'全选' + names[scope]}
                      checked={picked > 0 && picked === available.length}
                      ref={(box) => {
                        if (box)
                          box.indeterminate = picked > 0 && picked < available.length && !insufficient
                      }}
                      disabled={insufficient || !available.length}
                      onChange={(e) => toggle(available, e.target.checked)}
                    />
                    全选可用项
                  </label>
                </div>
                {rows.map(({ phrase, index }) => {
                  const checked = chosen.includes(index)
                  const conflict = assessment.conflicts[index]
                  const reason =
                    conflict === 'title'
                      ? '标题相同'
                      : conflict === 'text'
                        ? '正文相同'
                        : full && !checked
                          ? '容量已满'
                          : ''
                  return (
                    <label className="transfer-choice" key={index}>
                      <input
                        type="checkbox"
                        aria-label={names[scope] + ' ' + phrase.title}
                        aria-describedby={reason ? 'blocked-' + index : undefined}
                        checked={checked}
                        disabled={!!reason}
                        onChange={(e) => toggle([index], e.target.checked)}
                      />
                      <PhraseContent phrase={phrase} />
                      {reason && <small id={'blocked-' + index}>{reason}</small>}
                    </label>
                  )
                })}
              </fieldset>
            )
          })}
        </div>
      ) : saved === null ? (
        <p className="error" role="alert">
          未能读取当前角色的常用语，请返回预览后重试。
        </p>
      ) : (
        <p role="status">正在核对常用语…</p>
      )}
      <div className="row end wrap">
        <small role="status" className="grow">
          已选 {chosen.length} / {incoming.length} 条
        </small>
        <button disabled={busy} onClick={back}>
          返回预览
        </button>
        <button disabled={busy || !chosen.length} className="primary" onClick={() => merge(chosen)}>
          {busy ? '正在导入…' : '确认导入常用语'}
        </button>
      </div>
    </Modal>
  )
}

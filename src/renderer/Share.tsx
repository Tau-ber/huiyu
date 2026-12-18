import { useMemo, useState } from 'react'
import { SlidersHorizontal, ArrowLeft, ShieldCheck, CaretDown, CaretUp } from '@phosphor-icons/react'
import { chosen, type Consent, type Review, type Selection } from '../shared/api'
import { overlaps } from '../shared/overlap'
import { Modal, useApp } from './ui'
import { History } from './Panels'
import { ScopePicker } from './ScopePicker'
import './scope.css'

const empty = (): Selection => ({ turns: [], memories: [], preference: false })

export function Share({
  review,
  busy,
  previous,
  close,
  accept,
}: {
  review: Review
  busy: boolean
  previous?: Consent['choice']
  close: () => void
  accept: (consent: Consent) => void
}) {
  const { s } = useApp()
  const who = s.people.find((p) => p.id === s.person)!
  // Never carry a once-only selection across revisions, retries, or into a copied conversation.
  const minimal = review.minimalOnRetry || !!previous
  const [custom, setCustom] = useState(previous === 'pick')
  const [expanded, expand] = useState(false)
  const [pick, setPick] = useState(empty)
  const [once, setOnce] = useState<Selection>(() => ({
    turns: minimal ? [] : review.history.filter((l) => l.role === 'user').map((l) => l.id),
    memories: minimal || review.omitOnRetry ? [] : review.memories.map((m) => m.id),
    preference: !minimal && !review.omitOnRetry && !!review.preference,
  }))
  const scope = custom ? pick : once
  const [beforeSkip, remember] = useState<Pick<Selection, 'memories' | 'preference'>>()
  const [beforeHistory, rememberHistory] = useState<string[]>()
  function update(next: Selection) {
    if (custom) return setPick(next)
    if (next.memories !== once.memories || next.preference !== once.preference) remember(undefined)
    if (next.turns !== once.turns) rememberHistory(undefined)
    setOnce(next)
  }
  const { preference, memories, history, token } = review
  const hasFacts = !!(memories.length || preference)
  const hasOptions = !!history.length || hasFacts
  function toggleHistory(off: boolean) {
    if (off) {
      rememberHistory(once.turns)
      setOnce({ ...once, turns: [] })
    } else {
      const turns = beforeHistory ?? history.filter((line) => line.role === 'user').map((line) => line.id)
      setOnce({ ...once, turns })
      rememberHistory(undefined)
    }
  }
  const skip = hasFacts && !once.memories.length && !once.preference
  function toggleSkip(off: boolean) {
    if (off) {
      remember({ memories: once.memories, preference: once.preference })
      setOnce({ ...once, memories: [], preference: false })
    } else {
      const restored = beforeSkip ?? { memories: memories.map((m) => m.id), preference: !!preference }
      setOnce({ ...once, ...restored })
      remember(undefined)
    }
  }
  const limited =
    minimal ||
    once.turns.length * 2 !== history.length ||
    once.memories.length !== memories.length ||
    !!preference !== once.preference
  const current = useMemo(() => chosen(review, scope), [review, scope])
  const carry = current.memories.find((m) => m.id === review.carry)
  const overlap = useMemo(() => overlaps(review, current), [review, current])
  const warn = !!(overlap.hits.size || overlap.question || overlap.system || overlap.incomplete)
  const limitedAction = review.branch ? '在新分支发送' : '留在本会话发送'
  function send() {
    if (custom) return accept({ token, choice: 'pick', selection: scope })
    if (!limited) return accept({ token, choice: 'include' })
    if (!minimal && skip && current.history.length === history.length)
      return accept({ token, choice: 'historyOnly' })
    accept({ token, choice: 'once', selection: scope })
  }
  return (
    <Modal title="确认发给模型的内容" close={close}>
      <div className="send-destination">
        <div className="row spread">
          <strong title={review.model}>{review.model}</strong>
          <small title={who.name}>
            {who.name} · {s.mode}
          </small>
        </div>
        <div className="raw address">
          {s.service === 'demo' ? '本地模拟，不连接网络' : review.baseUrl + '/chat/completions'}
        </div>
      </div>
      <div className="send-content">
        {previous && (
          <p role="alert" className="notice">
            内容已经变化，已取消勾选。请重新核对本次发送范围。
          </p>
        )}
        {review.omitOnRetry && !custom && !previous && (
          <p role="status" className="notice">
            {review.minimalOnRetry
              ? '上次只发送了部分内容。重试默认不带历史、记忆和偏好。'
              : '上一次未带入记忆和相处偏好，请核对重试范围。'}
          </p>
        )}
        <details>
          <summary>本次消息</summary>
          <p className="raw">{review.text}</p>
        </details>
        {!custom && hasOptions && (
          <div className="row spread scope-top">
            <button aria-expanded={expanded} onClick={() => expand(!expanded)}>
              {expanded ? <CaretUp /> : <CaretDown />}
              {expanded ? '收起本轮范围' : '调整本轮范围'}
            </button>
            {!!history.length && (
              <label className="check once-option">
                <input
                  type="checkbox"
                  checked={!once.turns.length}
                  onChange={(e) => toggleHistory(e.target.checked)}
                />
                本次不带历史
              </label>
            )}
            {hasFacts && (
              <label className="check once-option">
                <input type="checkbox" checked={skip} onChange={(e) => toggleSkip(e.target.checked)} />
                本次不带记忆和相处偏好
              </label>
            )}
          </div>
        )}
        {(custom || expanded) && (
          <ScopePicker
            key={custom ? 'pick' : 'once'}
            {...{ review, scope, update, custom, overlap }}
            name={who.name}
          />
        )}
        {carry && !custom && <p className="carry-note">接续上一轮 · {carry.text}</p>}
        <History lines={current.history} />
        <details>
          <summary>人格与长期记忆 · {current.memories.length} 条</summary>
          <p className="raw">{current.system}</p>
        </details>
      </div>
      <div className="send-choice">
        {warn && (
          <div className="overlap-alert" role="status">
            {!!overlap.hits.size && (
              <div className="row spread">
                <span>{overlap.hits.size} 轮问答与已排除的记忆同源或有相似文字</span>
                <button
                  disabled={busy}
                  onClick={() =>
                    update({ ...scope, turns: scope.turns.filter((id) => !overlap.hits.has(id)) })
                  }
                >
                  排除相关问答
                </button>
              </div>
            )}
            {(overlap.question || overlap.system) && (
              <div>
                {[overlap.question && '本次消息', overlap.system && '人格或保留的资料']
                  .filter(Boolean)
                  .join('和')}
                中可能仍有相同内容。
              </div>
            )}
            {overlap.incomplete && <div>内容较多，部分文字未检查。请手动核对。</div>}
          </div>
        )}
        <div className="row spread share-summary">
          {(hasOptions || custom) && (
            <button
              disabled={busy}
              title={custom ? '返回之前的本轮范围' : '另开会话，只复制挑选的问答'}
              onClick={() => {
                if (!custom) setPick(empty())
                setCustom(!custom)
              }}
            >
              {custom ? (
                <>
                  <ArrowLeft />
                  返回常规发送
                </>
              ) : (
                <>
                  <SlidersHorizontal />
                  挑选历史和记忆
                </>
              )}
            </button>
          )}
          {hasOptions && (
            <span aria-live="polite">
              {current.history.length / 2} 轮历史 · {current.memories.length} 条记忆 ·{' '}
              {scope.preference ? '带' : '无'}偏好
            </span>
          )}
        </div>
        <small>
          <ShieldCheck />
          {custom
            ? '另开会话，只复制选中的问答。记忆和偏好只带入本次，之后默认关闭。'
            : limited
              ? '仅本轮排除，下轮可能再次发送。打开历史和人格可核对原文。'
              : '新会话只发送基础人设、模式和本次消息。带入上下文会包含上方列出的内容。'}
        </small>
        {(custom || limited) && <small>相似文字可能无关，改写也可能漏掉。敏感内容请核对原文。</small>}
      </div>
      <div className="row wrap end share-actions">
        <button autoFocus disabled={busy} onClick={close}>
          取消
        </button>
        {!custom && (
          <button disabled={busy} className="outline" onClick={() => accept({ token, choice: 'new' })}>
            新会话发送
          </button>
        )}
        <button disabled={busy} className="primary" onClick={send}>
          {custom ? '仅带所选，新会话发送' : limited ? limitedAction : '带入上下文发送'}
        </button>
      </div>
    </Modal>
  )
}

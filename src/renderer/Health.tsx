import { MailNumber } from './MailNumber'
import { useRef, useState } from 'react'
import { WarningCircle, CheckCircle, ArrowRight, Plugs, Pulse, LockSimple } from '@phosphor-icons/react'
import {
  botName,
  inboxLimit,
  reviewOutcomes,
  replacementId,
  type Inbox,
  type Platform,
  type Letter,
} from '../shared/social'
import { diagnosis } from '../shared/diagnosis'
import { pending } from '../shared/inbox'
import { Modal } from './ui'
import './health.css'

function time(n?: number) {
  if (n === undefined) return '—'
  return new Date(n).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
}

export function Health({
  box,
  initial,
  now,
  close,
  configure,
  inspect,
}: {
  box: Inbox
  initial: Platform
  now: number
  close: () => void
  configure: (p: Platform) => void
  inspect: (p: Platform, unknown: boolean) => void
}) {
  const [p, set] = useState(initial)
  const l = box.links.find((x) => x.platform === p)!
  const stats = l.stats
  const rows = box.letters.filter((m) => m.platform === p)
  const todo = rows.filter((m) => pending(m, now)).length
  const unknown = rows.filter((m) => m.state === 'unknown').length
  const reviewed = rows.filter((m) => m.state === 'reviewed').length
  const [name, guide] = diagnosis(l)
  const Icon =
    l.phase === 'error'
      ? WarningCircle
      : l.phase === 'online'
        ? CheckCircle
        : l.phase === 'demo'
          ? Pulse
          : Plugs
  return (
    <Modal title="连接诊断" close={close}>
      <div className="health-switch row" role="group" aria-label="诊断平台">
        {box.links.map((link) => (
          <button key={link.platform} aria-pressed={link.platform === p} onClick={() => set(link.platform)}>
            <i className={'link-dot ' + link.phase} />
            {botName[link.platform]}
          </button>
        ))}
      </div>
      <div className={'health-tip row ' + l.phase}>
        <Icon weight="fill" />
        <div>
          <strong>{name}</strong>
          <p>{guide}</p>
        </div>
      </div>
      <section className="health-history">
        <div className="row spread">
          <strong>本次连接</strong>
          <small>
            {rows.length} 条在箱 · {todo} 待回复 · {unknown} 待核实
            {reviewed > 0 && ' · ' + reviewed + ' 本机已核实'}
          </small>
        </div>
        <div className="health-counts">
          {[
            ['收到', stats?.received],
            ['已回复', stats?.sent],
            ['忽略次数', stats?.discarded],
            ['拦截重投', stats?.replayed],
          ].map(([label, value]) => (
            <span key={label}>
              <b>{value ?? '—'}</b>
              <small>{label}</small>
            </span>
          ))}
        </div>
        <dl>
          <dt>发起连接</dt>
          <dd>{time(stats?.startedAt)}</dd>
          <dt>连接就绪</dt>
          <dd>{time(stats?.readyAt)}</dd>
          <dt>最近收信</dt>
          <dd>{time(stats?.lastReceivedAt)}</dd>
          <dt>最近回复</dt>
          <dd>{time(stats?.lastSentAt)}</dd>
          {stats?.failedAt !== undefined && (
            <>
              <dt>连接中断</dt>
              <dd>{time(stats.failedAt)}</dd>
            </>
          )}
        </dl>
      </section>
      <small className="health-scope">
        {reviewed > 0 && '人工核实不计入已回复。'}
        <LockSimple /> 仅查看本机记录，不发起请求。三个平台共用 {inboxLimit} 条容量，本次运行已忽略{' '}
        {box.discarded} 次投递，已拦截 {box.replayed} 次重投。
      </small>
      <div className="row end">
        {rows.length > 0 && (
          <button onClick={() => inspect(p, !!unknown)}>{unknown ? '查看待核实' : '查看来信'}</button>
        )}
        <button className="primary" onClick={() => configure(p)}>
          平台设置
          <ArrowRight />
        </button>
      </div>
    </Modal>
  )
}

export function Replacement({
  platform,
  letters,
  current,
  action,
  cancel,
  proceed,
}: {
  platform: Platform
  letters: Letter[]
  current: Letter[]
  action: 'connect' | 'restore' | 'demo'
  cancel: () => void
  proceed: () => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const submitting = useRef(false)
  const unknown = letters.filter((l) => l.state === 'unknown')
  const keys = new Set(current.map(replacementId))
  const stale = letters.length !== current.length || letters.some((l) => !keys.has(replacementId(l)))
  const back = () => {
    if (!submitting.current) cancel()
  }
  async function submit() {
    if (stale || submitting.current) return
    submitting.current = true
    setBusy(true)
    await proceed()
  }
  return (
    <Modal title="重新连接前核对" close={back} stepBackOnEscape>
      <p>
        开始{action === 'demo' ? '本地模拟' : '连接'}会清空 {botName[platform]} 的 {letters.length}{' '}
        条本机来信和回复。即使连接失败也无法恢复。其他平台不受影响。
      </p>
      {!!unknown.length && (
        <div className="review-unknown">
          <WarningCircle /> 有 {unknown.length} 条回复待核实，
          {unknown.every((m) => m.demo) ? '请先核对模拟内容。' : '请先到原平台查看。'}客户端不会补发。
        </div>
      )}
      <div className="replace-list">
        {letters.map((m) => (
          <div key={m.id}>
            <div className="row spread">
              <strong className="clip">{m.author}</strong>
              <small className={m.state === 'unknown' ? 'urgent' : ''}>
                {m.state === 'reviewed' && m.outcome
                  ? '本机核实 · ' + reviewOutcomes[m.outcome]
                  : m.state === 'unknown'
                    ? '待核实'
                    : m.state === 'sent'
                      ? '已回复'
                      : '已失效'}
              </small>
            </div>
            <small>
              {m.group ? '群聊' : '私聊'} · {m.peer}
              {m.thread ? ' · 话题 ' + m.thread : ''} · {time(m.at)} <MailNumber value={m.arrival} />
            </small>
            <p>{m.text}</p>
            {m.answer && <p>回复 · {m.answer}</p>}
            {m.attempt && <p>尝试发送 · {m.attempt}</p>}
          </div>
        ))}
      </div>
      <div className="row end">
        <button autoFocus disabled={busy} onClick={back}>
          {stale && !busy ? '返回设置' : '取消'}
        </button>
        {stale && !busy ? (
          <small role="alert">来信或核实结果已变化，请返回设置重新确认。</small>
        ) : (
          <button disabled={busy} className="outline danger" onClick={submit}>
            {busy ? '正在提交…' : action === 'demo' ? '清空并模拟' : '清空并连接'}
          </button>
        )}
      </div>
    </Modal>
  )
}

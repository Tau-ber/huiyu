import { useContext, useState } from 'react'
import { createPortal } from 'react-dom'
import { BellSimple, BellSimpleSlash, Check, WarningCircle } from '@phosphor-icons/react'
import { type Inbox, type Platform, botName, socialCount } from '../shared/social'
import { periods, platformReminders, quietLabel, quietScopes, type QuietScope } from '../shared/reminder'
import { Modal } from './ui'
import { QuietContext } from './QuietContext'
import './quiet.css'

export function Quiet({
  box,
  now,
  inspect,
  diagnose,
}: {
  box: Inbox
  now: number
  inspect: (p: Platform, unknown: boolean, state?: 'pending' | 'soon') => void
  diagnose: (p: Platform) => void
}) {
  const { open, show, close, times, set } = useContext(QuietContext)
  const [scope, select] = useState<QuietScope>('all')
  const until = times[scope]
  const paused = until !== null
  const muted = quietScopes.filter((p) => p !== 'all' && times[p] !== null).length
  const allMuted = muted === quietScopes.length - 1
  const global = times.all !== null
  const Icon = global || muted ? BellSimpleSlash : BellSimple
  const rows = open ? platformReminders(box, now) : []
  const full = open && socialCount(box, now).full
  return (
    <>
      <button
        className="open-quiet"
        aria-label="提醒与免打扰"
        title="提醒与免打扰"
        aria-expanded={open}
        onClick={() => {
          select('all')
          show()
        }}
      >
        <Icon />
        {global || allMuted ? '免打扰中' : muted ? '部分免打扰' : '提醒'}
      </button>
      {open &&
        createPortal(
          <Modal title="提醒与免打扰" close={() => close()}>
            <div className="quiet-scopes" role="group" aria-label="选择提醒范围">
              {quietScopes.map((p) => {
                const label = p === 'all' ? '全部平台' : botName[p]
                return (
                  <button
                    key={p}
                    aria-label={label + '提醒'}
                    title={label + ' · ' + quietLabel(times[p])}
                    aria-pressed={p === scope}
                    onClick={() => select(p)}
                  >
                    {label}
                    {times[p] !== null && <BellSimpleSlash aria-label="已暂停" weight="fill" />}
                  </button>
                )
              })}
            </div>
            <section className="quiet-settings">
              <div className="row">
                {paused || (scope === 'all' && !!muted) ? (
                  <BellSimpleSlash weight="fill" />
                ) : (
                  <BellSimple weight="fill" />
                )}
                <strong className="grow" role="status">
                  {scope === 'all'
                    ? !global && muted
                      ? allMuted
                        ? '各平台均已单独暂停'
                        : '部分平台已单独暂停'
                      : quietLabel(until)
                    : botName[scope] + ' · ' + (paused ? quietLabel(until) : '未单独暂停')}
                </strong>
                {paused && <button onClick={() => set(scope, null)}>恢复提醒</button>}
              </div>
              <div className="quiet-choices row" role="group" aria-label="暂停社交提醒">
                {periods.map((p) => (
                  <button key={p} onClick={() => set(scope, p)}>
                    {p === 'session' ? '直到退出' : p === 60 ? '1 小时' : '15 分钟'}
                  </button>
                ))}
              </div>
              <small>
                {scope === 'all'
                  ? '暂停全部提醒不会更改单个平台的计时。'
                  : global
                    ? '全部平台已暂停，两项均恢复后才会提醒。'
                    : '仅暂停 ' + botName[scope] + ' 的主窗口提醒。'}
                仍会收信，回复时限照常。退出后重置。
              </small>
            </section>
            <div className="row spread">
              <strong>当前待办</strong>
              <small>点击查看各平台的消息或诊断</small>
            </div>
            {(full || !!box.discarded) && (
              <div className="quiet-warning row">
                <WarningCircle />
                <span>
                  {[full && '收件箱已满', !!box.discarded && '本次运行已忽略 ' + box.discarded + ' 条来信']
                    .filter(Boolean)
                    .join(' · ')}
                  ，请到原平台核对。
                </span>
              </div>
            )}
            <section className="quiet-platforms" aria-label="各平台待办">
              {!rows.length && (
                <small className="row">
                  <Check />
                  当前连接没有待办
                </small>
              )}
              {rows.map(({ platform: p, demo, pending, unknown, urgent, interrupted, discarded }) => {
                const name = botName[p]
                const view = (status: 'unknown' | 'pending' | 'soon') => {
                  close(true)
                  inspect(p, status === 'unknown', status === 'unknown' ? undefined : status)
                }
                return (
                  <div key={p} role="group" aria-label={name} className="row">
                    <strong>
                      {name}
                      {demo && <small>本地模拟</small>}
                    </strong>
                    <div className="row wrap end">
                      {!!unknown && (
                        <button className="alert" onClick={() => view('unknown')}>
                          {unknown} 待核实
                        </button>
                      )}
                      {pending > urgent && (
                        <button onClick={() => view('pending')}>{pending} 待回复</button>
                      )}
                      {!!urgent && (
                        <button className="alert" onClick={() => view('soon')}>
                          {pending > urgent ? '其中 ' : ''}
                          {urgent} 即将到期
                        </button>
                      )}
                      {(interrupted || !!discarded) && (
                        <button
                          className="alert"
                          onClick={() => {
                            close(true)
                            diagnose(p)
                          }}
                        >
                          {[interrupted && '连接中断', !!discarded && '累计忽略 ' + discarded + ' 条']
                            .filter(Boolean)
                            .join(' · ')}
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </section>
          </Modal>,
          document.body,
        )}
    </>
  )
}

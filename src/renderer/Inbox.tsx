import { MailNumber } from './MailNumber'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  Alarm,
  ArrowRight,
  ChatsCircle,
  ClockCountdown,
  Check,
  MagnifyingGlass,
  Trash,
  X,
} from '@phosphor-icons/react'
import {
  botName,
  inboxLimit,
  platforms,
  reviewOutcomes,
  type Letter,
  type Inbox,
  type Platform,
} from '../shared/social'
import {
  canClear,
  defaults,
  expired,
  pending,
  remaining,
  soon,
  statusLabel,
  type Filters,
} from '../shared/inbox'
import {
  canConfirmClear,
  canConfirmDiscard,
  clearPreview,
  type ClearPreview,
  type DiscardPreview,
} from '../shared/clear-preview'
import { Modal } from './ui'
import { Backlog } from './Backlog'
import { useReviewSaves } from './ReviewSaves'
import './inbox.css'

export function useNow(letters?: Letter[]) {
  const [time, update] = useState(() => Date.now())
  useEffect(() => {
    // On wake the last deadline may already have elapsed. Refresh the time
    // once even when there is no active deadline left to schedule.
    if (!letters?.some((l) => l.expiresAt && l.state === 'pending')) return
    let timer = 0
    const tick = () => {
      const current = Date.now()
      update(current)
      const waits = letters.flatMap((l) =>
        l.state === 'pending' && l.expiresAt && l.expiresAt > current && !l.expired
          ? [l.expiresAt - current]
          : [],
      )
      if (waits.length)
        timer = window.setTimeout(
          tick,
          Math.min(...waits.map((n) => (n <= 60000 ? n % 1000 || 1000 : n % 60000 || 60000))) + 10,
        )
    }
    tick()
    return () => window.clearTimeout(timer)
  }, [letters])
  return time
}

export function Deadline({ m, now }: { m: Letter; now: number }) {
  if (m.expiresAt === undefined || m.state !== 'pending' || expired(m, now)) return null
  return (
    <small
      className={'reply-time' + (soon(m, now) ? ' urgent' : '')}
      title={'回复截止 ' + new Date(m.expiresAt).toLocaleString('zh-CN', { hour12: false })}
    >
      <ClockCountdown />
      {remaining(m.expiresAt - now)}
    </small>
  )
}

function unavailableReason(m: Letter, now: number) {
  return m.expiresAt !== undefined && m.expiresAt <= now ? '已过期' : '已失效'
}

function Status({ m, now, draft }: { m: Letter; now: number; draft?: string }) {
  const { jobs } = useReviewSaves()
  if (m.state === 'unknown') return <small className="urgent">{jobs.label(m)}</small>
  if (m.state === 'sending') return <small>发送中</small>
  if (m.state === 'sent') return <small>{m.demo ? '已模拟' : '已受理'}</small>
  if (m.state === 'reviewed') return <small>已核实</small>
  if (expired(m, now)) return <small>{unavailableReason(m, now)}</small>
  if (soon(m, now)) return <Deadline m={m} now={now} />
  return <small className="bot-online">{m.working ? '拟稿中' : draft?.trim() ? '草稿' : '待回复'}</small>
}
type Props = {
  box: Inbox
  now: number
  drafts: Record<string, string>
  current?: Letter
  filter: Filters
  list: Letter[]
  onSelect: (m: Letter) => void
  change: (f: Filters) => void
  clear: (ids: string[], version: number) => Promise<boolean>
  readInbox: (current?: () => boolean) => Promise<Inbox>
  blockedIds: ReadonlySet<string>
  discardPending: (ids: string[], version: number) => Promise<boolean>
}
export function InboxList({
  box,
  now,
  current,
  filter,
  list,
  drafts,
  onSelect,
  change,
  clear,
  readInbox,
  blockedIds,
  discardPending,
}: Props) {
  const [backlog, showBacklog] = useState(false)
  const [confirm, setConfirm] = useState<ClearPreview>()
  const scroll = useRef<HTMLDivElement>(null)
  const eligible = list.filter((m) => canClear(m) && !m.working && !blockedIds.has(m.id))
  const anchor = filter.only && box.letters.find((m) => m.id === filter.only)
  const restricted = !!(filter.query || filter.platform !== 'all' || filter.only || filter.status !== 'all')
  const pendingCount = list.filter((m) => pending(m, now)).length
  const reset = () => change(defaults)
  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0
  }, [filter])
  useEffect(() => {
    if (backlog) return
    scroll.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' })
  }, [current?.id, filter.only, backlog])
  return (
    <>
      <div className="inbox-heading row">
        <strong>收件箱</strong>
        <small className="grow">
          {list.length} 条{pendingCount ? ' · ' + pendingCount + ' 待回复' : ''}
        </small>
        <button
          className="sort-inbox"
          aria-pressed={filter.urgentFirst}
          title="优先显示最早到期的待回复消息"
          onClick={() => change({ ...filter, urgentFirst: !filter.urgentFirst })}
        >
          <Alarm />
          到期优先
        </button>
      </div>
      <div className="social-filters">
        <div className="mail-search row">
          <MagnifyingGlass />
          <input
            placeholder="找人、来信或回复"
            aria-label="搜索社交消息"
            value={filter.query}
            maxLength={100}
            onChange={(e) => change({ ...filter, query: e.target.value })}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'Escape' && filter.query) {
                e.preventDefault()
                change({ ...filter, query: '' })
              }
              if (e.key === 'Enter' && list[0]) {
                e.preventDefault()
                onSelect(list[0])
              }
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                scroll.current?.querySelector('button')?.focus()
              }
            }}
          />
          {filter.query && (
            <button title="清除搜索" onClick={() => change({ ...filter, query: '' })}>
              <X />
            </button>
          )}
        </div>
        <div className="row mail-pickers">
          <select
            aria-label="筛选平台"
            value={filter.platform}
            onChange={(e) =>
              change({ ...filter, only: undefined, platform: e.target.value as Platform | 'all' })
            }
          >
            <option value="all">全部平台</option>
            {platforms.map((p) => (
              <option key={p} value={p}>
                {botName[p]}
              </option>
            ))}
          </select>
          <select
            aria-label="筛选状态"
            value={filter.status}
            onChange={(e) => change({ ...filter, status: e.target.value as Filters['status'] })}
          >
            {Object.entries(statusLabel).map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
        </div>
        {filter.only && (
          <button
            className="mail-thread"
            title="解除会话筛选"
            onClick={() => change({ ...filter, only: undefined, platform: 'all' })}
          >
            <ChatsCircle />
            <span className="grow clip">
              {anchor
                ? (anchor.group ? anchor.peer : anchor.author) +
                  (anchor.thread ? ' · 话题 ' + anchor.thread : '')
                : '原来信已移除'}
            </span>
            <X />
          </button>
        )}
      </div>
      <div className="letter-list" ref={scroll}>
        {list.length === 0 ? (
          <div className="no-mail">
            <small className="social-empty">
              {restricted ? '没有符合条件的消息。' : '连接后，发给机器人的文字会出现在这里。'}
            </small>
          </div>
        ) : (
          list.map((m, index) => (
            <button
              className="letter"
              key={m.id}
              aria-pressed={current?.id === m.id}
              onClick={() => onSelect(m)}
              onKeyDown={(e) => {
                if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return
                e.preventDefault()
                scroll.current
                  ?.querySelectorAll<HTMLButtonElement>('.letter')
                  [index + (e.key === 'ArrowDown' ? 1 : -1)]?.focus()
              }}
            >
              <span className="row">
                <strong className="clip grow" title={m.author}>
                  {m.author}
                </strong>
                <MailNumber value={m.arrival} />
                <Status m={m} now={now} draft={drafts[m.id]} />
              </span>
              <small className="clip">
                <span className={'mail-dot ' + m.platform} />
                {botName[m.platform]}
                {m.group ? ' 群聊' : ' 私聊'}
                {m.demo ? ' 模拟' : ''}
                {m.thread ? ' · ' + m.thread : ''} ·{' '}
                {m.state === 'reviewed' && m.outcome && reviewOutcomes[m.outcome] + ' · '}
                {m.text}
              </small>
            </button>
          ))
        )}
      </div>
      <div className="mail-bottom row">
        <button className="open-backlog" onClick={() => showBacklog(true)}>
          处理积压
        </button>
        {restricted ? (
          <button onClick={reset}>重置筛选</button>
        ) : (
          <small>
            {box.letters.length} / {inboxLimit}
          </small>
        )}
        <span className="grow" />
        <button
          className="clear-done"
          disabled={!eligible.length}
          title="只清理当前列表中已回复、已核实、已过期或已失效的来信"
          onClick={() => setConfirm(clearPreview(box, filter, eligible))}
        >
          <Trash />
          清理已处理{eligible.length ? ' ' + eligible.length : ''}
        </button>
      </div>
      {backlog && (
        <Backlog
          box={box}
          now={now}
          drafts={drafts}
          close={() => showBacklog(false)}
          jump={(choice, m) => {
            showBacklog(false)
            change(choice)
            onSelect(m)
          }}
          readInbox={readInbox}
          blockedIds={blockedIds}
          discardPending={discardPending}
        />
      )}
      {confirm && (
        <ClearDialog
          preview={confirm}
          box={box}
          filter={filter}
          blockedIds={blockedIds}
          readInbox={readInbox}
          clear={clear}
          close={() => setConfirm(undefined)}
        />
      )}
    </>
  )
}
export function ThreadActions({
  m,
  now,
  only,
  toggle,
  advance,
}: {
  m: Letter
  now: number
  only: boolean
  toggle: () => void
  advance?: () => void
}) {
  return (
    <div className="row mail-actions">
      <button onClick={toggle} aria-pressed={only}>
        {only ? <Check /> : <ChatsCircle />}
        {only ? '显示全部会话' : '只看此会话'}
      </button>
      <span className="grow" />
      <Deadline m={m} now={now} />
      <button title="在筛选结果中查找下一条待回复来信" onClick={advance} disabled={!advance}>
        下一条待回复
        <ArrowRight />
      </button>
    </div>
  )
}

type ClearProps = Pick<Props, 'box' | 'filter' | 'blockedIds' | 'readInbox' | 'clear'> & {
  preview: ClearPreview
  close: () => void
}

function ClearDialog({ preview, box, filter, blockedIds, readInbox, clear, close }: ClearProps) {
  return (
    <RemovalDialog
      box={box}
      readInbox={readInbox}
      close={close}
      letters={preview.letters}
      matches={(latest) => canConfirmClear(preview, latest, filter, blockedIds)}
      commit={(version) =>
        clear(
          preview.letters.map((m) => m.id),
          version,
        )
      }
    />
  )
}

type RemovalProps = Pick<ClearProps, 'box' | 'readInbox' | 'close'> & {
  letters: Letter[]
  single?: DiscardPreview
  matches: (box: Inbox) => boolean
  commit: (version: number, current: () => boolean) => Promise<boolean>
}

export function DiscardDialog({
  preview,
  draft,
  ...props
}: Omit<RemovalProps, 'letters' | 'single' | 'matches'> & {
  preview: DiscardPreview
  draft: string
}) {
  return (
    <RemovalDialog
      {...props}
      single={preview}
      letters={[preview.letter]}
      matches={(latest) => canConfirmDiscard(preview, latest, draft)}
    />
  )
}

function RemovalDialog({ box, readInbox, close, letters, single, matches, commit }: RemovalProps) {
  const [notice, warn] = useState('')
  const [phase, show] = useState<'ready' | 'reading' | 'writing'>('ready')
  const job = useRef<'reading' | 'writing' | undefined>(undefined)
  const valid = matches(box)
  const action = single ? '删除' : '清理'
  const now = Date.now()
  const stale = single
    ? '来信、连接、草稿或核实结果已变化。请返回收件箱重新核对。'
    : '来信、连接、核实结果或筛选已变化。请返回收件箱重新核对清单。'
  const unconfirmed = action + '未确认，请返回收件箱查看剩余来信。'
  function stop(message: string) {
    job.current = undefined
    show('ready')
    warn(message)
  }
  // Latch invalidation even if an earlier filter or row later returns.
  useLayoutEffect(() => {
    if (!valid && job.current !== 'writing') stop(stale)
  }, [valid])
  useLayoutEffect(
    () => () => {
      job.current = undefined
    },
    [],
  )
  function cancel() {
    if (job.current === 'writing') return
    job.current = undefined
    close()
  }
  async function submit() {
    if (job.current || notice || !valid) return
    job.current = 'reading'
    show('reading')
    const current = () => job.current === 'reading'
    try {
      const fresh = await readInbox(current)
      if (!current()) return
      if (!matches(fresh)) return stop(stale)
      job.current = 'writing'
      show('writing')
      const writing = () => job.current === 'writing'
      const ok = await commit(fresh.version, writing)
      if (!writing()) return
      if (ok) close()
      else stop(unconfirmed)
    } catch {
      if (current()) stop('未能读取最新来信，未提交' + action + '。请返回收件箱重新核对。')
      else if (job.current === 'writing') stop(unconfirmed)
    }
  }
  return (
    <Modal title={single ? '删除这条来信？' : '清理已处理的来信？'} close={cancel} stepBackOnEscape>
      {single ? (
        <>
          <p>只删除本机的来信和回复记录。平台上的原消息不会被撤回。</p>
          {single.letter.state === 'unknown' && (
            <p className="urgent">这条回复仍待核实。删除后无法在这里查看尝试发送的内容。</p>
          )}
          {single.draft && <p className="urgent">这封信的未发送草稿也会删除，无法恢复。</p>}
          {single.letter.working && <p className="urgent">删除会停止这封信的拟稿。</p>}
        </>
      ) : (
        <p>
          将从本机移除下列 {letters.length}{' '}
          条来信及回复。待回复、发送中和待核实的来信会保留。平台上的消息不受影响。
        </p>
      )}
      <div className="clear-preview">
        {letters.map((m) => (
          <div key={m.id}>
            <strong>
              {botName[m.platform]} · {m.author}
            </strong>
            <small>
              {m.group ? ' 群聊 ' : ' 私聊 '}
              {m.demo ? ' 模拟 ' : ''}
              {m.state === 'reviewed' && m.outcome
                ? '本机核实 · ' + reviewOutcomes[m.outcome]
                : m.state === 'sent'
                  ? '已回复'
                  : m.state === 'unknown'
                    ? '待核实'
                    : expired(m, now)
                      ? unavailableReason(m, now)
                      : '待回复'}
            </small>
            {(m.group || m.peer !== m.author || m.thread) && (
              <small className="clear-address">
                {m.group ? '原群' : '私聊'} · {m.peer}
                {m.thread && ' · 话题 ' + m.thread}
              </small>
            )}
            <small>
              <MailNumber value={m.arrival} /> {new Date(m.at).toLocaleString('zh-CN', { hour12: false })}
            </small>
            <p>{m.text}</p>
            {single?.draft && <p>未发送草稿 · {single.draft}</p>}
            {m.answer && <p>回复 · {m.answer}</p>}
            {m.attempt && <p>尝试发送 · {m.attempt}</p>}
          </div>
        ))}
      </div>

      {notice && (
        <p role="alert" className="notice">
          {notice}
        </p>
      )}
      <div className="row end">
        <button autoFocus disabled={phase === 'writing'} onClick={cancel}>
          {notice ? '返回收件箱' : '取消'}
        </button>
        {!notice && (
          <button className="outline danger" disabled={phase !== 'ready' || !valid} onClick={submit}>
            {phase === 'reading'
              ? '正在核对…'
              : phase === 'writing'
                ? '正在' + action + '…'
                : '确认' + action}
          </button>
        )}
      </div>
    </Modal>
  )
}

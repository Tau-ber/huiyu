import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  lazy,
  Suspense,
  type Ref,
} from 'react'
import type { Action, Device } from '../device'
import { createPortal } from 'react-dom'
import { BellSimple, BellSimpleSlash, ChatsCircle, X } from '@phosphor-icons/react'
import type { Platform, SocialCount } from '../shared/social'
import type { ReplyDrafts } from '../shared/mail-dial'
import {
  due,
  nextDelay,
  quietLabel,
  quietUntil,
  homeReminders,
  noticeKey,
  unmuted,
  type Destination,
  type NoticeTarget,
} from '../shared/reminder'
import { QuietContext } from './QuietContext'
import { ReviewSaves } from './ReviewSaves'
const Mailbox = lazy(() => import('./Social'))
export type MailControl = {
  start(): void
  opened(): boolean
  input(action: Action): void
}
export function SocialEntry({
  target,
  device,
  control,
}: {
  target: HTMLElement | null
  device: Device
  control: Ref<MailControl>
}) {
  const [drafts, write] = useState<ReplyDrafts>({})
  const [open, show] = useState<{
    kind: Destination
    platform?: Platform
    dial?: boolean
    target?: NoticeTarget
  }>()
  const handle = useRef<(action: Action) => void>(null)
  const starting = useRef(false)
  useLayoutEffect(() => {
    starting.current = false
  }, [open])
  useImperativeHandle(control, () => ({
    opened: () => !!open || starting.current,
    input: (action) => handle.current?.(action),
    start: () => {
      if (open || starting.current) return
      // Block other actions even when several HID events arrive before the
      // first render or while the mailbox module is loading.
      starting.current = true
      show({ kind: 'all', dial: true })
    },
  }))
  const [totals, update] = useState<SocialCount>({ pending: 0, demo: 0, online: 0, version: 0 })
  const updateIfNew = useCallback((n: SocialCount) => {
    update((prev) =>
      n.version > prev.version || (!prev.byPlatform && n.version === prev.version) ? n : prev,
    )
  }, [])
  const [dismissed, dismiss] = useState<string[]>([])
  const [settings, manage] = useState<'home' | 'inbox'>()
  const [times, mute] = useState(unmuted)
  const { active, count, paused, partial } = useMemo(() => homeReminders(totals, times), [totals, times])
  const notices = useMemo(
    () => active.map((item) => ({ ...item, key: noticeKey(item, totals) })),
    [active, totals],
  )
  const notice = notices.find((item) => !dismissed.includes(item.key))
  useEffect(() => {
    if (nextDelay(times, Date.now()) === null) return
    let timer = 0
    let disposed = false
    let reading = false
    let again = false
    const check = () => {
      window.clearTimeout(timer)
      if (reading) {
        again = true
        return
      }
      const now = Date.now()
      const delay = nextDelay(times, now)
      if (delay !== 0) {
        if (delay !== null) timer = window.setTimeout(check, delay)
        return
      }
      // A visible window may beat the resume event and its delayed push.
      // Keep the old mute in place until we can render the fresh badge with it.
      reading = true
      void window.companion
        .socialBadge()
        .then(async (recovered) => {
          if (disposed) return
          // The restore response itself can have been held across a reconnect
          // before the batched push arrives. Recheck after that response.
          const fresh = await window.companion.socialBadge()
          if (disposed) return
          reading = false
          const at = Date.now()
          // Even the second response can cross an expiry or the start of
          // the ten-minute warning while its newer push is still queued.
          if (
            again ||
            at < now ||
            (fresh.validFrom !== undefined && at < fresh.validFrom) ||
            (fresh.validUntil !== undefined && at >= fresh.validUntil) ||
            fresh.version < Math.max(totals.version, recovered.version)
          ) {
            again = false
            timer = window.setTimeout(check, 100)
            return
          }
          updateIfNew(fresh)
          mute((previous) => (previous === times ? due(previous, at) : previous))
        })
        .catch(() => {
          if (disposed) return
          reading = false
          timer = window.setTimeout(check, 1000)
        })
    }
    check()
    window.addEventListener('focus', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      disposed = true
      window.clearTimeout(timer)
      window.removeEventListener('focus', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [times, totals.version, updateIfNew])
  useEffect(() => {
    dismiss((previous) =>
      previous.every((key) => notices.some((item) => item.key === key))
        ? previous
        : previous.filter((key) => notices.some((item) => item.key === key)),
    )
  }, [notices])
  useEffect(() => {
    const off = window.companion.onSocial(updateIfNew)
    void window.companion
      .socialBadge()
      .then(updateIfNew)
      .catch(() => {})
    return off
  }, [updateIfNew])
  return (
    <ReviewSaves>
      <button
        onClick={() => show({ kind: 'all' })}
        aria-label="社交消息"
        title={
          times.all !== null
            ? quietLabel(times.all)
            : paused
              ? '各平台均已暂停提醒'
              : partial
                ? '部分平台免打扰，仅显示其他平台计数'
                : notice?.label
        }
      >
        {paused || partial ? <BellSimpleSlash /> : <ChatsCircle />}
        社交消息
        <span className="grow" />
        {paused ? (
          <small>免打扰</small>
        ) : count.pending > 0 ? (
          <small className={'social-unread' + (count.full || count.urgent ? ' important' : '')}>
            {count.pending} 待回复
          </small>
        ) : count.unknown ? (
          <small className="important">{count.unknown} 待核实</small>
        ) : count.errors ? (
          <small className="important">连接异常</small>
        ) : partial ? (
          <small>部分免打扰</small>
        ) : count.online ? (
          <small className="live">{count.online} 已连接</small>
        ) : count.demo ? (
          <small>本地模拟</small>
        ) : null}
      </button>
      {target &&
        !open &&
        notice &&
        createPortal(
          <div key={notice.key} className={'mail-notice row ' + notice.kind} role="status">
            <button
              title="查看全部提醒与免打扰"
              aria-label="查看全部提醒与免打扰"
              onClick={() => {
                manage('home')
                show({ kind: 'all' })
              }}
            >
              <BellSimple weight="fill" />
              {active.length > 1 && active.length + (partial ? ' 项' : ' 类')}
            </button>
            <span className="grow clip">{notice.label}</span>
            <button
              onClick={() => {
                if (starting.current) return
                starting.current = true
                show({
                  kind: notice.kind,
                  platform: notice.platform,
                  target: { key: notice.key, version: totals.version, times },
                })
              }}
            >
              {notice.action}
            </button>
            <button
              title="隐藏这条提醒，待办变化后再提示"
              aria-label="隐藏社交提醒"
              onClick={() => dismiss((previous) => [...previous, notice.key])}
            >
              <X />
            </button>
          </div>,
          target,
        )}
      {open &&
        createPortal(
          <Suspense fallback={null}>
            <QuietContext.Provider
              value={{
                open: !!settings,
                show: () => manage('inbox'),
                close: (jump) => {
                  if (settings === 'home' && !jump) show(undefined)
                  manage(undefined)
                },
                // The settings reflect the user's choice immediately. Only the
                // home badge waits for a fresh count before displaying it.
                times: due(times, Date.now()),
                set: (scope, period) => {
                  dismiss([])
                  const now = Date.now()
                  mute((previous) => ({
                    ...previous,
                    [scope]: period === null ? 0 : quietUntil(period, now),
                  }))
                },
              }}
            >
              <Mailbox
                device={device}
                control={handle}
                direct={open.dial}
                destination={open.kind}
                initialPlatform={open.platform}
                notice={open.target}
                updateBadge={updateIfNew}
                drafts={drafts}
                write={write}
                close={() => {
                  manage(undefined)
                  show(undefined)
                }}
                version={totals.version}
              />
            </QuietContext.Provider>
          </Suspense>,
          document.body,
        )}
    </ReviewSaves>
  )
}

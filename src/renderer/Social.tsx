import { MailNumber } from './MailNumber'
import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react'
import { createPortal } from 'react-dom'
import type { Action, Device } from '../device'
import {
  mailItems,
  mailChoices,
  sameIdentity,
  sameMail,
  sameReply,
  visibleDrafts,
  replyRecipient,
  type ReplyDrafts,
  type MailFilter,
  type MailIdentity,
  type MailItem,
} from '../shared/mail-dial'
import { draftPreview } from '../shared/reply-suggestion'
import { MailDial, Mark } from './MailDial'
import { QRCodeSVG } from 'qrcode.react'
import {
  EnvelopeOpen,
  LockSimple,
  PaperPlaneTilt,
  Plus,
  Pulse,
  Plugs,
  QrCode,
  Trash,
  PencilSimpleLine,
  ArrowCounterClockwise,
  CheckCircle,
  MagnifyingGlass,
} from '@phosphor-icons/react'
import {
  botName,
  draftTones,
  type DraftTone,
  socialCount,
  socialLimit,
  sampleActors,
  replacementId,
  reviewOutcomes,
  inboxLimit,
  type Inbox,
  type Letter,
  type LinkView,
  type Platform,
  type ReviewOutcome,
  type SocialCommand,
  type SocialCount,
  type SocialResult,
} from '../shared/social'
import { Modal, Seal, useApp } from './ui'
import './social.css'
import { Health, Replacement } from './Health'
import { Quiet } from './Quiet'
import { PhraseButton, type DialDraft } from './Phrases'
import { ReplyDial, type ReplyControls, type ReplyInput } from './ReplyDial'
import { useReviewSaves } from './ReviewSaves'
import { ReplySuggestion, type DraftRequest, type DraftOffer } from './ReplySuggestion'
import { matchesNotice, noticeTimeChanged, type NoticeTarget, type Destination } from '../shared/reminder'
import { defaults, expired, nextPending, pending, resultList, type Filters } from '../shared/inbox'
import { discardPreview, type DiscardPreview } from '../shared/clear-preview'
import { DiscardDialog, InboxList, ThreadActions, Deadline, useNow } from './Inbox'

const titles = { qq: 'QQ 机器人', weixin: '微信 ClawBot', telegram: 'Telegram Bot' }
const notes = {
  qq: '在 QQ 开放平台创建机器人，开启单聊或群聊 @ 事件。使用正式环境的应用凭据，不能填写个人 QQ 号和密码。',
  weixin:
    '仅接收配对本人发给 ClawBot 的文字。请用支持此功能的手机微信扫码，在手机上核实并确认。不会读取好友或其他聊天。',
  telegram:
    '使用 @BotFather 创建的专用机器人，仅收私聊文字。连接后会消费机器人的更新，请勿与其他应用或 Webhook 共用。',
}
type Act = (
  command: SocialCommand,
  current?: () => boolean,
  draftOwner?: Letter,
) => Promise<SocialResult | undefined>

export default function Mailbox({
  device,
  control,
  direct,
  destination,
  initialPlatform,
  notice,
  updateBadge,
  close,
  version,
  drafts: saved,
  write,
}: {
  device: Device
  control: Ref<(action: Action) => void>
  direct?: boolean
  destination: Destination
  initialPlatform?: Platform
  notice?: NoticeTarget
  updateBadge: (n: SocialCount) => void
  close: () => void
  version: number
  drafts: ReplyDrafts
  write: React.Dispatch<React.SetStateAction<ReplyDrafts>>
}) {
  const saves = useReviewSaves()
  const [box, setBox] = useState<Inbox>()
  const newest = useRef<Inbox>(undefined)
  const notified = useRef(version)
  useLayoutEffect(() => {
    notified.current = version
  }, [version])
  const [dial, setDial] = useState<'direct' | 'nested' | undefined>(direct ? 'direct' : undefined)
  const opening = useRef(false)
  function openDial() {
    opening.current = true
    setDial('nested')
  }
  useLayoutEffect(() => {
    opening.current = false
  }, [dial])
  const dialInput = useRef<(action: Action) => void>(null)
  const replyInput = useRef<ReplyInput>(null)
  const [retry, refresh] = useState(0)
  const composing = useRef(false)
  const [focusRequest, focusReply] = useState<{ id: string }>()
  const [error, fail] = useState('')
  const [active, select] = useState<Platform>('qq')
  const [opened, focus] = useState<string>()
  const [owners, remember] = useState(() => new Map<string, MailIdentity>())
  const [filter, change] = useState<Filters>({
    ...defaults,
    platform: initialPlatform ?? 'all',
    status:
      destination === 'unknown' || destination === 'soon' || destination === 'pending'
        ? destination
        : 'all',
    urgentFirst: destination === 'soon' || destination === 'full',
  })
  const [health, diagnose] = useState<Platform>()
  const now = useNow(box?.letters)
  const drafts = useMemo(() => visibleDrafts(box?.letters ?? [], saved, now), [box, saved, now])
  useEffect(() => {
    if (!box) return
    const rows = new Map(box.letters.map((m) => [m.id, m]))
    write((old) => {
      const entries = Object.entries(old)
      const keep = entries.filter(([id, draft]) => {
        const m = rows.get(id)
        // A status on a different letter cannot retire the original draft.
        return m && (!sameIdentity(draft.owner, m) || (m.state === 'pending' && !m.expired))
      })
      return keep.length === entries.length ? old : Object.fromEntries(keep)
    })
  }, [box, write])
  const first = useRef(!direct)
  const apply = (b: Inbox, checked?: { badge: SocialCount; time: number }) => {
    if (newest.current && newest.current.version > b.version) return
    newest.current = b
    saves.observe(b)
    // Re-selecting a changed row must not make it the owner of the old editor.
    // Forget removed rows and retain at most the current inbox's identities.
    remember(
      (old) =>
        new Map(
          b.letters.map((m) => [m.id, old.get(m.id) ?? (saved[m.id]?.value ? saved[m.id].owner : m)]),
        ),
    )
    setBox(b)
    if (first.current) {
      first.current = false
      // Keep the notice and its destination on the same side of the deadline.
      const time = checked?.time ?? Date.now()
      if (notice && (!checked || !matchesNotice(notice, checked.badge, b, time))) {
        select(initialPlatform ?? b.links.find((l) => l.phase !== 'off')?.platform ?? 'qq')
        fail('这条提醒已变化，请在列表中重新选择。')
        return
      }
      const issue =
        destination === 'errors'
          ? b.links.find((l) => l.phase === 'error')
          : destination === 'discarded'
            ? b.links.find((l) => b.discardedByPlatform?.[l.platform] || l.stats?.discarded)
            : undefined
      if (destination === 'errors' || destination === 'discarded') {
        const p =
          initialPlatform ?? issue?.platform ?? b.links.find((l) => l.phase !== 'off')?.platform ?? 'qq'
        select(p)
        diagnose(p)
        return
      }
      const candidates = resultList(b.letters, filter, visibleDrafts(b.letters, saved, time), time)
      const start =
        destination === 'unknown' ? saves.jobs.first(candidates) : candidates.find((x) => pending(x, time))
      if (start) {
        focus(start.id)
        select(start.platform)
      } else select(initialPlatform ?? b.links.find((l) => l.phase !== 'off')?.platform ?? 'qq')
    }
  }
  useEffect(() => {
    if (newest.current && newest.current.version >= version) return
    let alive = true
    async function read(recheck = true): Promise<void> {
      const r = await window.companion.social({ op: 'read' })
      if (!alive) return
      if (r.error) throw new Error()
      let checked: { badge: SocialCount; time: number } | undefined
      if (notice && first.current) {
        // The first read can cross a reconnect. Match it to a subsequent
        // badge, even when the replacement has the same title and count.
        const fresh = await window.companion.socialBadge()
        if (!alive || !first.current) return
        if (fresh.version < Math.max(notified.current, r.inbox.version)) throw new Error()
        const time = Date.now()
        // The old list and badge may both predate sleep. Read the pair once
        // more before displaying either, without waiting for a pushed count.
        if (recheck && fresh.version === r.inbox.version && noticeTimeChanged(fresh, r.inbox, time))
          return read(false)
        updateBadge(fresh)
        if (fresh.version > r.inbox.version) {
          // A newer badge triggers a fresh list read, never show the old one.
          if (fresh.version === version) refresh((v) => v + 1)
          return
        }
        checked = { badge: fresh, time }
      }
      if (!newest.current) fail('')
      apply(r.inbox, checked)
    }
    void read().catch(() => {
      if (alive) fail('未能读取社交消息。')
    })
    return () => {
      alive = false
    }
  }, [version, retry, notice, updateBadge])
  const message = box?.letters.find((m) => m.id === opened)
  const conflicts = new Set<string>()
  for (const m of box?.letters ?? []) {
    const owner = owners.get(m.id)
    if (owner && !sameIdentity(owner, m)) conflicts.add(m.id)
  }
  const changed = message && conflicts.has(message.id)
  const protectedIds = new Set(conflicts)
  for (const m of box?.letters ?? []) {
    if (saved[m.id]?.value && (m.state !== 'pending' || m.expired)) protectedIds.add(m.id)
  }
  const visit = useRef(0)
  useLayoutEffect(() => {
    visit.current++
  }, [opened, changed])
  const act: Act = async (command, current, draftOwner) => {
    const start = visit.current
    // A disconnected send can settle after the user has already recorded an
    // outcome. Keep the authoritative inbox, not the obsolete call to review.
    const sendStillRelevant = () => {
      if (command.op !== 'confirm' || draftOwner) return true
      const row = newest.current?.letters.find((m) => m.id === command.id)
      return !!row && row.state !== 'reviewed' && !saves.jobs.status(row)
    }
    const relevant = () =>
      visit.current === start &&
      sendStillRelevant() &&
      (!current || current()) &&
      (!draftOwner ||
        sameReply(
          draftOwner,
          newest.current?.letters.find((m) => m.id === draftOwner.id),
          Date.now(),
        ))
    fail('')
    try {
      const reply = await window.companion.social(command)
      apply(reply.inbox)
      // A disconnected letter can still be on screen when a draft finishes.
      // Keep the inbox update, but drop obsolete previews and errors.
      if (draftOwner && !relevant()) return
      if (reply.error) {
        if (command.op !== 'reviewReply' && relevant()) fail(reply.error)
        return
      }
      return reply
    } catch {
      if (command.op !== 'reviewReply' && relevant()) fail('请检查连接后重试。')
    }
  }
  const link = box?.links.find((l) => l.platform === active)
  const clean = () => {
    fail('')
    focusReply(undefined)
    focus(undefined)
  }
  function view(m: Letter) {
    fail('')
    focusReply(undefined)
    select(m.platform)
    focus(m.id)
  }
  const list = resultList(box?.letters ?? [], filter, drafts, now)
  const next = message && nextPending(list, message.id, now)
  const jump = (m: Letter) => {
    change(defaults)
    view(m)
  }
  const clear = async (op: 'clearDone' | 'discardPending', ids: string[], version: number) => {
    if (ids.some((id) => !!saved[id]?.value)) {
      fail('有来信已写入草稿，请重新选择。')
      return false
    }
    const result = await act({ op, ids, version })
    if (!result) return false
    if (filter.only && ids.includes(filter.only)) change(defaults)
    if (opened && ids.includes(opened)) clean()
    return true
  }
  const counts = box && socialCount(box, now)
  function explore(p: Platform, unknown: boolean, state?: 'pending' | 'soon') {
    if (!box) return
    diagnose(undefined)
    const choice: Filters = {
      ...defaults,
      platform: p,
      status: unknown ? 'unknown' : (state ?? 'all'),
      urgentFirst: state === 'soon',
    }
    change(choice)
    const rows = resultList(box.letters, choice, drafts, Date.now())
    const first = unknown ? saves.jobs.first(rows) : rows[0]
    clean()
    select(p)
    if (first) view(first)
  }
  const closeBox = () => {
    if (message?.working) void act({ op: 'cancel', id: message.id })
    for (const l of box?.links ?? [])
      if (l.phase === 'connecting') void act({ op: 'disconnect', platform: l.platform })
    close()
  }
  const choices = useMemo(
    () => (dial && box ? mailItems(box.letters, drafts, now) : []),
    [dial, box, drafts, now],
  )
  const enabled = !!box && !message?.working && message?.state !== 'sending'
  useImperativeHandle(control, () => (action: Action) => {
    if (document.hidden || composing.current || opening.current) return
    const dialogs = document.querySelectorAll('dialog[open]')
    if (dial) {
      if (dialogs.length === (dial === 'nested' ? 2 : 1)) dialInput.current?.(action)
      return
    }
    if (replyInput.current?.(action)) return
    if (
      action === 'inbox' &&
      enabled &&
      dialogs.length === 1 &&
      dialogs[0].getAttribute('aria-label') === '社交消息'
    )
      openDial()
  })
  async function readInbox(current?: () => boolean) {
    // Confirmation is a read, never a draft, acknowledgement or send.
    const result = await window.companion.social({ op: 'read' })
    if (result.error || (current && !current())) throw Error()
    apply(result.inbox)
    const latest = newest.current!
    if (latest.version < notified.current) throw new Error()
    return latest
  }
  async function verify(item: MailItem, scope: MailFilter) {
    const latest = await readInbox()
    const time = Date.now()
    const current = visibleDrafts(latest.letters, saved, time)
    const candidates = mailChoices(mailItems(latest.letters, current, time), scope)
    if (!candidates.rows.some((m) => sameMail(item, m))) return
    return latest.letters.find((m) => m.id === item.id)
  }
  const chooser = dial && (
    <MailDial
      items={choices}
      reviewLabel={(id) => {
        const letter = box?.letters.find((m) => m.id === id)
        return letter ? saves.jobs.label(letter) : '待核实'
      }}
      loading={!box}
      error={error}
      initial={dial === 'nested' ? message?.id : undefined}
      now={now}
      device={device}
      control={dialInput}
      verify={verify}
      inbox={dial === 'direct' ? () => setDial(undefined) : undefined}
      reload={() => {
        fail('')
        refresh((v) => v + 1)
      }}
      close={() => (dial === 'direct' ? close() : setDial(undefined))}
      read={(letter) => {
        if (
          !resultList(newest.current?.letters ?? [], filter, drafts, Date.now()).some(
            (m) => m.id === letter.id,
          )
        )
          change(defaults)
        view(letter)
        focusReply({ id: letter.id })
        setDial(undefined)
      }}
    />
  )
  if (dial === 'direct') return chooser
  return (
    <Modal
      title="社交消息"
      close={closeBox}
      actions={
        box && (
          <div className="health-actions row">
            <button
              className="open-mail-dial"
              disabled={!enabled}
              onClick={openDial}
              title="从全部待回复和待核实来信中选择"
              aria-haspopup="dialog"
            >
              <EnvelopeOpen />
              旋钮选信
            </button>
            {counts?.full && <small className="urgent">收件箱已满</small>}
            {!!counts?.unknown && (
              <button
                className="urgent"
                onClick={() => {
                  const first = saves.jobs.first(box.letters.filter((m) => m.state === 'unknown'))
                  if (first) {
                    change({ ...defaults, status: 'unknown' })
                    view(first)
                  }
                }}
              >
                {counts.unknown} 待核实
              </button>
            )}
            {!!counts?.urgent && (
              <button
                className="urgent"
                onClick={() => {
                  const choice: Filters = { ...defaults, status: 'soon', urgentFirst: true }
                  const first = resultList(box.letters, choice, drafts, Date.now())[0]
                  if (first) {
                    change(choice)
                    view(first)
                  }
                }}
              >
                {counts.urgent} 即将到期
              </button>
            )}
            <Quiet box={box} now={now} inspect={explore} diagnose={diagnose} />
            <button
              className="open-health"
              onClick={() => diagnose(box.links.find((l) => l.phase === 'error')?.platform ?? active)}
            >
              <Pulse />
              连接诊断
            </button>
          </div>
        )
      }
    >
      {box && link && (
        <div
          className="social-body"
          onCompositionStartCapture={() => {
            composing.current = true
          }}
          onCompositionEndCapture={() => {
            composing.current = false
          }}
          onBlurCapture={() => {
            composing.current = false
          }}
        >
          <div className="social-nav">
            <div className="platform-switch" role="group" aria-label="平台连接">
              {box.links.map((l) => (
                <button
                  key={l.platform}
                  className="bot-item"
                  aria-pressed={!message && active === l.platform}
                  onClick={() => {
                    clean()
                    select(l.platform)
                  }}
                  title={titles[l.platform] + ' · ' + l.status}
                  aria-label={titles[l.platform]}
                >
                  <Mark p={l.platform} />
                  <strong>{botName[l.platform]}</strong>
                  <small className={'clip bot-' + l.phase}>
                    {l.phase === 'error'
                      ? '连接异常'
                      : l.phase === 'connecting'
                        ? '连接中'
                        : l.phase === 'off' && l.saved === 'saved'
                          ? '已保存'
                          : l.phase === 'online'
                            ? '已连接'
                            : l.status}
                  </small>
                </button>
              ))}
            </div>
            <InboxList
              box={box}
              now={now}
              drafts={drafts}
              current={message}
              filter={filter}
              list={list}
              change={change}
              onSelect={view}
              clear={(ids, version) => clear('clearDone', ids, version)}
              readInbox={readInbox}
              blockedIds={protectedIds}
              discardPending={(ids, version) => clear('discardPending', ids, version)}
            />
          </div>
          <div className="social-content" key={message?.id ?? active}>
            {error && (
              <p className="social-error" role="alert">
                {error}
              </p>
            )}
            {opened && !message && (
              <div className="outside-filter row" role="status">
                当前来信已移除，请从收件箱重新选择。
              </div>
            )}
            {message && !list.some((l) => l.id === message.id) && (
              <div className="outside-filter row" role="status">
                <span className="grow">当前来信不在筛选结果中</span>
                <button onClick={() => change(defaults)}>显示全部</button>
              </div>
            )}
            {message && changed ? (
              <div className="stack letter-view">
                <strong className="bot-title">{replyRecipient(message)}</strong>
                <p role="alert">原信信息已变化。为避免回复给其他人，已暂停编辑。</p>
                {!saved[message.id]?.value && (
                  <small>如果复核后仍无法编辑，请关闭「社交消息」再打开，重新确认来信对象。</small>
                )}
                <button onClick={() => void act({ op: 'read' })}>重新核对来信</button>
              </div>
            ) : message ? (
              <ReadLetter
                key={message.id}
                device={device}
                replyControl={replyInput}
                readInbox={readInbox}
                focusRequest={focusRequest}
                focused={() => focusReply(undefined)}
                m={message}
                now={now}
                only={!!filter.only}
                toggle={() =>
                  change(
                    filter.only ? defaults : { ...defaults, platform: message.platform, only: message.id },
                  )
                }
                advance={next ? () => view(next) : undefined}
                act={act}
                box={box}
                discard={async (version, current) => {
                  const id = message.id
                  if (!(await act({ op: 'discard', id, version }, current))) return false
                  // A notification may already have removed this row. Never clear
                  // a later selection or write an empty draft over another owner.
                  focus((old) => (old === id ? undefined : old))
                  change((old) => (old.only === id ? { ...old, only: undefined, platform: 'all' } : old))
                  return true
                }}
                draft={drafts[message.id] ?? ''}
                setDraft={(value) =>
                  write((prev) => ({ ...prev, [message.id]: { owner: message, value } }))
                }
              />
            ) : (
              <Connect
                key={active}
                link={link}
                act={act}
                show={(m) => {
                  const latest = newest.current
                  const row = latest?.letters.find((l) => sameIdentity(l, m))
                  if (
                    row &&
                    pending(row, Date.now()) &&
                    latest?.links.some((l) => l.platform === row.platform && l.phase === 'demo')
                  )
                    jump(row)
                }}
                letters={box.letters.filter((m) => m.platform === active)}
                inspect={() => explore(active, false)}
              />
            )}
          </div>
        </div>
      )}
      {chooser && createPortal(chooser, document.body)}
      {box && health && (
        <Health
          box={box}
          now={now}
          initial={health}
          close={() => diagnose(undefined)}
          configure={(p) => {
            diagnose(undefined)
            clean()
            select(p)
          }}
          inspect={explore}
        />
      )}
      {!box && <p>{error || '正在读取…'}</p>}
      <small className="social-foot">
        <LockSimple /> 来信仅在本次运行保留，最多 {inboxLimit}{' '}
        条。断开会清空该平台来信。关闭此页会取消配对，已连接的平台继续接收。
        {box?.replayed ? ' 已拦截 ' + box.replayed + ' 次重复来信。' : ''}
        {box?.discarded ? ' 已忽略 ' + box.discarded + ' 次超限或无效投递。' : ''}
      </small>
    </Modal>
  )
}

function Connect({
  link,
  act,
  show,
  letters,
  inspect,
}: {
  link: LinkView
  act: Act
  show: (m: Letter) => void
  letters: Letter[]
  inspect: () => void
}) {
  const p = link.platform
  const [id, setId] = useState('')
  const [secret, setSecret] = useState('')
  const [code, setCode] = useState('')
  const [example, edit] = useState('')
  const [group, toGroup] = useState(false)
  const [actor, setActor] = useState<(typeof sampleActors)[number]>('小禾')
  const [remember, save] = useState(false)
  const [ask, confirm] = useState<'forget' | 'disconnect' | 'demoDrop'>()
  type Action = 'connect' | 'demo' | 'restore'
  const [replacement, replace] = useState<{ action: Action; letters: Letter[] }>()
  // Reconnect notifications may arrive before the original action resolves.
  // A later visit or connection must retain its own selection.
  const request = useRef(0)
  function invalidate() {
    request.current++
  }
  useLayoutEffect(() => invalidate, [])
  useEffect(() => {
    if (link.phase !== 'error') replace(undefined)
    if (link.phase !== 'connecting') setCode('')
  }, [link.phase])
  const active = ['online', 'demo'].includes(link.phase)
  const saved = link.saved !== 'none'
  const demo = link.phase === 'demo'
  async function start(action: Action, replaceIds?: string[]) {
    const task = ++request.current
    const current = () => task === request.current
    if (link.phase === 'error' && letters.length && replaceIds === undefined) {
      replace({ action, letters })
      return
    }
    const r = await act(
      action === 'connect'
        ? { op: 'connect', platform: p, id: id.trim(), secret: secret.trim(), remember, replaceIds }
        : { op: action, platform: p, replaceIds },
      current,
    )
    if (!current()) return
    replace(undefined)
    if (!r) return
    setSecret('')
    if (action === 'demo') {
      const m = r.inbox.letters.find((l) => l.platform === p && l.demo)
      if (m) show(m)
    }
  }
  async function simulate() {
    const task = ++request.current
    const current = () => task === request.current
    const r = await act({ op: 'example', platform: p, text: example, group, actor }, current)
    if (!current()) return
    const m = r?.inbox.letters.find((l) => l.platform === p && l.demo)
    if (m) show(m)
  }
  return (
    <div className="social-form stack" onChangeCapture={demo ? invalidate : undefined}>
      <div className="row bot-title">
        <Mark p={p} />
        <div className="grow">
          <h2>{titles[p]}</h2>
          <small className={'bot-' + link.phase} role="status">
            {link.status}
          </small>
        </div>
      </div>
      {replacement && link.phase === 'error' && (
        <Replacement
          current={letters}
          platform={p}
          letters={replacement.letters}
          action={replacement.action}
          cancel={() => replace(undefined)}
          proceed={() => start(replacement.action, replacement.letters.map(replacementId))}
        />
      )}
      {link.phase === 'error' && letters.length > 0 && (
        <div className="old-mail row">
          <small className="grow">仍有 {letters.length} 条旧来信，重新连接前请核对。</small>
          <button onClick={inspect}>查看来信</button>
        </div>
      )}
      {!active && link.phase !== 'connecting' && (
        <>
          <p>{notes[p]}</p>
          {saved ? (
            <div className="stack">
              <small>
                {link.saved === 'unavailable'
                  ? '凭据不可用，请移除后重新连接。'
                  : link.saved === 'saved'
                    ? '凭据由本机系统加密保存。启动时不会自动连接。'
                    : '凭据仅在本次运行有效。'}
              </small>
              <div className="row wrap">
                <button
                  className="primary"
                  disabled={link.saved === 'unavailable'}
                  onClick={() => start('restore')}
                >
                  使用已保存的凭据连接
                </button>
                <button className="danger" onClick={() => confirm('forget')}>
                  移除凭据
                </button>
              </div>
            </div>
          ) : (
            <>
              {p === 'qq' && (
                <label>
                  AppID
                  <input
                    value={id}
                    onChange={(e) => setId(e.target.value)}
                    autoComplete="off"
                    inputMode="numeric"
                    maxLength={24}
                    placeholder="QQ 机器人应用 ID"
                  />
                </label>
              )}
              {p !== 'weixin' && (
                <label>
                  {p === 'qq' ? 'AppSecret' : 'Bot Token'}
                  <input
                    value={secret}
                    onChange={(e) => setSecret(e.target.value)}
                    maxLength={512}
                    type="password"
                    autoComplete="off"
                    placeholder={p === 'qq' ? 'QQ 机器人应用密钥' : 'Telegram 机器人令牌'}
                  />
                </label>
              )}
              <label className="check">
                <input type="checkbox" checked={remember} onChange={(e) => save(e.target.checked)} />
                在本机加密保存凭据，下次手动连接
              </label>
              <button
                className="primary bot-connect"
                disabled={p !== 'weixin' && (!secret.trim() || (p === 'qq' && !id.trim()))}
                onClick={() => start('connect')}
              >
                {p === 'weixin' ? (
                  <>
                    <QrCode />
                    获取配对二维码
                  </>
                ) : (
                  '连接 ' + botName[p]
                )}
              </button>
            </>
          )}
          <div className="social-sample row">
            <div className="grow">
              <strong>先体验收发</strong>
              <small>使用虚构来信，不联网</small>
            </div>
            <button className="outline" onClick={() => start('demo')}>
              本地模拟
            </button>
          </div>
        </>
      )}
      {link.phase === 'connecting' && (
        <>
          {link.qr && (
            <div className="social-qr">
              <QRCodeSVG value={link.qr} size={196} level="M" marginSize={4} title="微信配对二维码" />
              <small>请勿分享配对码或截图。</small>
            </div>
          )}
          {link.pin && p === 'weixin' && (
            <>
              <label>
                {link.pin === 'retry' ? '上次数字不匹配，请重新输入' : '请输入手机微信显示的配对数字'}
                <input
                  autoComplete="off"
                  type="password"
                  inputMode="numeric"
                  maxLength={16}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                />
              </label>
              <button
                className="primary"
                disabled={!code}
                onClick={() => {
                  void act({ op: 'pin', code, platform: p, step: link.step! })
                  setCode('')
                }}
              >
                核对配对数字
              </button>
            </>
          )}
          <button className="outline" onClick={() => act({ op: 'disconnect', platform: p })}>
            取消连接
          </button>
        </>
      )}
      {active && (
        <>
          {demo ? (
            <>
              <p>模拟环境只在本机收发，不使用真实凭据。可以再写一条对方发来的消息。</p>
              {p !== 'weixin' && (
                <label>
                  模拟发信人
                  <select value={actor} onChange={(e) => setActor(e.target.value as typeof actor)}>
                    {sampleActors.map((a) => (
                      <option key={a}>{a}</option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                模拟来信
                <textarea
                  value={example}
                  onChange={(e) => edit(e.target.value)}
                  rows={3}
                  maxLength={8192}
                  placeholder="继续"
                />
              </label>
              {p === 'qq' && (
                <label className="check">
                  <input type="checkbox" checked={group} onChange={(e) => toGroup(e.target.checked)} />
                  模拟群聊 @
                </label>
              )}
              <button className="primary" disabled={!example.trim()} onClick={simulate}>
                <Plus />
                添加来信
              </button>
            </>
          ) : (
            <>
              <p>机器人 ID　{link.account}</p>
              <small>
                {link.saved === 'saved'
                  ? '凭据已由本机系统加密保存。'
                  : link.saved === 'session'
                    ? '系统加密不可用，凭据仅在本次运行保留。'
                    : '断开后下次连接需重新授权。'}
              </small>
              <p>
                {p === 'qq'
                  ? '等候单聊和群聊 @ 文字。请在收到原消息的 60 分钟内回复。'
                  : p === 'weixin'
                    ? '请用刚配对的微信给 ClawBot 发一条文字。'
                    : '请给机器人发一条私聊文字。'}
              </p>
              <small>不会自动发给模型或回复对方。请在左侧选择来信。</small>
            </>
          )}
          <div className="row bot-termination" onClickCapture={invalidate}>
            {demo && (
              <button className="outline" onClick={() => confirm('demoDrop')}>
                <Plugs />
                模拟断线
              </button>
            )}
            <button className="outline danger" onClick={() => confirm('disconnect')}>
              {demo ? '结束模拟' : '断开连接'}
            </button>
          </div>
        </>
      )}
      {ask === 'demoDrop' && (
        <Modal title="模拟连接中断" close={() => confirm(undefined)} stepBackOnEscape>
          <p>仅中断 {botName[p]} 的本地模拟。现有来信会保留供核对，未发草稿会清空，旧消息无法继续回复。</p>
          <div className="row end">
            <button autoFocus onClick={() => confirm(undefined)}>
              取消
            </button>
            <button
              className="outline danger"
              onClick={() => {
                void act({ op: 'demoDrop', platform: p })
                confirm(undefined)
              }}
            >
              确认模拟断线
            </button>
          </div>
        </Modal>
      )}
      {ask && ask !== 'demoDrop' && (
        <Modal
          title={ask === 'disconnect' ? '断开并清空来信' : '移除已保存的凭据'}
          close={() => confirm(undefined)}
        >
          <p>
            {botName[p]} 的本地来信和草稿将清空。
            {ask === 'forget' ? '本机保存的凭据将删除，平台上的授权需自行撤销。' : '已发出的消息无法撤回。'}
          </p>
          <div className="row end">
            <button onClick={() => confirm(undefined)}>取消</button>
            <button
              className="outline danger"
              onClick={() => {
                void act({ op: ask, platform: p })
                confirm(undefined)
              }}
            >
              确认{ask === 'forget' ? '移除' : '断开'}
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}

function ReadLetter({
  device,
  replyControl,
  readInbox,
  focusRequest,
  focused,
  m,
  now,
  only,
  toggle,
  advance,
  act,
  box,
  discard,
  draft,
  setDraft,
}: ReplyControls & {
  m: Letter
  now: number
  focusRequest?: { id: string }
  focused(): void
  only: boolean
  toggle: () => void
  advance?: () => void
  act: Act
  box: Inbox
  discard: (version: number, current: () => boolean) => Promise<boolean>
  draft: string
  setDraft: (value: string) => void
}) {
  const { s } = useApp()
  const who = s.people.find((a) => a.id === s.person)!
  const service = s.services.find((a) => a.id === s.service)!
  const [review, setReview] = useState<SocialResult['review'] & { request?: DraftRequest }>()
  const [tone, chooseTone] = useState<DraftTone>('natural')
  const [offer, show] = useState<DraftOffer>()
  const [warning, warn] = useState('')
  const phraseInput = useRef<ReplyInput>(null)
  const compareInput = useRef<ReplyInput>(null)
  const restore = useRef<DraftRequest['before'] | undefined>(undefined)
  const command = useRef<symbol | undefined>(undefined)
  const [canUndo, setCanUndo] = useState(false)
  const [history, lookBack] = useState(false)
  const [local, offline] = useState(true)
  const [simulateUnknown, simulate] = useState(false)
  const editor = useRef<DialDraft>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const [remove, ask] = useState<DiscardPreview>()
  const [busy, wait] = useState(false)
  const enabled = m.state === 'pending' && !expired(m, now)
  const profile = JSON.stringify([s.person, s.room, s.service, s.mode])
  const valid =
    offer &&
    offer.profile === profile &&
    draft === offer.before.value &&
    sameReply(offer.letter, m, Date.now())
  useImperativeHandle(replyControl, () => (action) => {
    if (offer) {
      if (valid) compareInput.current?.(action)
      return true
    }
    if (busy || command.current) return true
    return phraseInput.current?.(action) ?? false
  })
  useLayoutEffect(() => {
    if (offer && !valid) {
      show(undefined)
      warn('原信、角色或草稿已变化，未采用拟稿。')
      return
    }
    if (!offer && !busy && !m.working && restore.current) {
      const before = restore.current
      restore.current = undefined
      if (!document.hidden && document.querySelectorAll('dialog[open]').length === 1)
        editor.current?.focus(before)
    }
  }, [offer, valid, busy, m.working, review])
  useLayoutEffect(() => {
    // Chromium starts an existing textarea at offset zero after a letter
    // remount. Continue at the end until the user chooses a different range.
    const field = input.current
    if (field && document.activeElement !== field)
      field.setSelectionRange(field.value.length, field.value.length)
  }, [m.id, enabled])
  useEffect(() => {
    if (!focusRequest || focusRequest.id !== m.id) return
    // Let the modal mount or restore the parent after closing its child.
    const key = requestAnimationFrame(() => {
      focused()
      if (document.hidden || document.querySelectorAll('dialog[open]').length !== 1) return
      if (document.activeElement?.matches('input, textarea, select, [contenteditable]')) return
      const field = input.current
      if (field && !field.disabled) {
        field.focus()
        field.setSelectionRange(field.value.length, field.value.length)
      } else {
        const receipt = content.current?.querySelector<HTMLElement>('.letter-check')
        receipt?.focus({ preventScroll: true })
        receipt?.scrollIntoView({ block: 'start' })
      }
    })
    return () => cancelAnimationFrame(key)
  }, [focusRequest, m.id])
  const send = review?.kind === 'send'
  const address = m.group ? '群聊 · ' + m.peer : m.author === m.peer ? '私聊' : '私聊 · ' + m.peer
  const offlineOnly = m.demo || s.service === 'demo'
  const cancel = () => {
    command.current = undefined
    wait(false)
    restore.current = review?.request?.before
    setReview(undefined)
    void act({ op: 'cancel', id: m.id })
  }
  // A wake notification can trail the user's first keystroke or confirmation.
  function stillPending() {
    if (pending(m, Date.now())) return true
    setReview(undefined)
    void act({ op: 'read' })
    return false
  }
  function editDraft(value: string) {
    if (stillPending()) setDraft(value)
  }
  async function execute(c: SocialCommand, request?: DraftRequest) {
    if (busy || command.current || offer || !stillPending()) return
    const job = Symbol()
    command.current = job
    warn('')
    wait(true)
    const r = await act(c, () => command.current === job, request?.letter)
    if (command.current !== job) return
    command.current = undefined
    wait(false)
    if (r?.review) setReview({ ...r.review, request })
    const latest = r?.inbox.letters.find((l) => l.id === m.id)
    if (r?.draft !== undefined && request && review) {
      if (!sameReply(request.letter, latest, Date.now())) {
        warn('原信已变化，未采用拟稿。')
        return
      }
      show({ ...request, suggestion: r.draft.replace(/\r\n?/g, '\n'), source: review.title })
    }
    if (latest?.state === 'sent') setDraft('')
  }
  function startDraft() {
    const before = editor.current?.read()
    if (!before || !sameReply(m, m, Date.now())) return
    void execute(
      { op: 'draft', id: m.id, local: offlineOnly || local, history, tone },
      { before, letter: m, profile, tone, name: who.name },
    )
  }
  // Empty replies keep their one-step workflow. A space or newline counts as
  // existing text. Oversized results must be shortened explicitly in the editor.
  const quick =
    valid && !offer.before.value && !draftPreview(offer.before, offer.suggestion, 'replace').issue
  const [compareEmpty, compare] = useState(false)
  useLayoutEffect(() => {
    if (!offer) return compare(false)
    if (!quick || compareEmpty) return
    if (
      !editor.current ||
      document.hidden ||
      document.querySelectorAll('dialog[open]').length !== 1 ||
      editor.current.adopt(offer.before, offer.suggestion, offer.before)
    ) {
      compare(true)
      return
    }
    show(undefined)
  }, [offer, quick, compareEmpty])
  useLayoutEffect(
    () => () => {
      command.current = undefined
      void window.companion.social({ op: 'cancel', id: m.id }).catch(() => {})
    },
    [m.id],
  )
  return (
    <div className="stack letter-view" ref={content}>
      <div className="row bot-title">
        <Mark p={m.platform} />
        <div className="grow">
          <strong className="clip" title={m.author}>
            {m.author}
          </strong>
          <small className="clip" title={address + (m.thread ? ' · 话题 ' + m.thread : '')}>
            {botName[m.platform]}
            {m.demo ? ' · 本地模拟' : ''} · {address}
            {m.thread ? ' · 话题 ' + m.thread : ''}
          </small>
        </div>
        <small>
          <MailNumber value={m.arrival} />{' '}
          {new Date(m.at).toLocaleTimeString('zh-CN', {
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
          })}
        </small>
        <button
          title="删除来信"
          disabled={m.state === 'sending'}
          onClick={() => ask(discardPreview(box, m, draft))}
        >
          <Trash />
        </button>
      </div>
      <ThreadActions m={m} now={now} only={only} toggle={toggle} advance={advance} />
      <p className="bot-bubble">{m.text}</p>
      {enabled && (
        <>
          <div className="stack bot-reply">
            <div className="row wrap reply-tools">
              <Seal p={who} />
              <strong className="grow clip" title={who.name}>
                {who.name}
              </strong>
              {offlineOnly ? (
                <small>本地模拟</small>
              ) : (
                <select
                  value={local ? 'demo' : 'service'}
                  aria-label="拟稿模型"
                  onChange={(e) => offline(e.target.value === 'demo')}
                  disabled={busy}
                >
                  <option value="demo">本地模拟</option>
                  <option value="service">
                    {service.name} · {service.model}
                  </option>
                </select>
              )}
              <PhraseButton
                scope="reply"
                dialDraft={editor}
                canUndoSuggestion={setCanUndo}
                target={m.id}
                input={input}
                value={draft}
                write={editDraft}
                disabled={busy || !!m.working}
              />
              <ReplyDial
                device={device}
                replyControl={phraseInput}
                readInbox={readInbox}
                editor={editor}
                input={input}
                letter={m}
                disabled={busy || !!m.working || !!review || !!offer || !!remove}
              />
              {m.working ? (
                <button className="outline danger" onClick={cancel}>
                  停止拟稿
                </button>
              ) : (
                <button className="outline" disabled={busy} onClick={startDraft}>
                  <PencilSimpleLine />
                  角色拟稿
                </button>
              )}
            </div>
            <div className="row wrap draft-choice">
              <select
                aria-label="拟稿方式"
                value={tone}
                disabled={busy || m.working}
                onChange={(e) => chooseTone(e.target.value as DraftTone)}
              >
                {Object.entries(draftTones).map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
              {!m.group && (
                <label className="check">
                  <input
                    type="checkbox"
                    disabled={busy || m.working}
                    checked={history}
                    onChange={(e) => lookBack(e.target.checked)}
                  />
                  拟稿时带入与此人的最近 3 轮已回复消息
                </label>
              )}
            </div>
            <small>拟稿使用角色人设和来信，不带入手写草稿、桌面私聊、长期记忆或相处偏好。</small>
            {warning && (
              <small className="error" role="alert">
                {warning}
              </small>
            )}
            <textarea
              ref={input}
              aria-label="回复内容"
              rows={4}
              value={draft}
              placeholder="直接写回复，或先让角色拟稿…"
              disabled={busy || m.working}
              onChange={(e) => editDraft(e.target.value)}
            />
            <div className="row spread wrap reply-actions">
              <small className={draft.length > socialLimit ? 'error' : ''}>
                {draft.length} / {socialLimit}
              </small>
              {canUndo && (
                <button
                  className="undo-suggestion"
                  disabled={busy || m.working}
                  onClick={() => editor.current?.undoSuggestion()}
                >
                  <ArrowCounterClockwise />
                  撤销采用
                </button>
              )}
              {m.demo && (
                <label className="check mock-unknown">
                  <input
                    type="checkbox"
                    checked={simulateUnknown}
                    disabled={busy || m.working}
                    onChange={(e) => simulate(e.target.checked)}
                  />
                  模拟无回执
                </label>
              )}
              <button
                className="primary"
                disabled={busy || m.working || !draft.trim() || draft.length > socialLimit}
                onClick={() => execute({ op: 'reply', id: m.id, text: draft, simulateUnknown })}
              >
                <PaperPlaneTilt />
                核对回复
              </button>
            </div>
          </div>
          {m.group && <small>这是群内消息，回复会发到原群。</small>}
        </>
      )}
      {m.state === 'sending' && <small>正在等待平台确认，请勿重复发送。</small>}
      {m.state === 'sent' && (
        <>
          <p className="bot-bubble mine-bot">{m.answer}</p>
          <small className="row end bot-online">
            <CheckCircle />
            {m.demo ? '已模拟回复 · 未联网' : '平台已受理 · 不代表对方已读'}
          </small>
        </>
      )}
      {(m.state === 'unknown' || m.state === 'reviewed') && <LetterCheck m={m} act={act} />}
      {expired(m, now) && m.state === 'pending' && (
        <small>
          {m.expiresAt !== undefined && m.expiresAt <= now
            ? '这条来信已超过回复时限，请等对方发来新消息。'
            : '原连接已失效。请重新连接并等待新的消息。'}
        </small>
      )}
      {offer &&
        valid &&
        (!quick || compareEmpty) &&
        createPortal(
          <ReplySuggestion
            offer={offer}
            device={device}
            replyControl={compareInput}
            readInbox={readInbox}
            editor={editor}
            close={(keep) => {
              if (keep) restore.current = offer.before
              show(undefined)
            }}
          />,
          document.body,
        )}
      {review && enabled && (
        <Modal title={send ? '确认回复对象和内容' : '核对拟稿范围'} close={cancel}>
          <strong>{review.title}</strong>
          {review.request && (
            <small className="social-notes">
              {review.request.name} · {draftTones[review.request.tone]}
              <br />
              {replyRecipient(review.request.letter)}
            </small>
          )}
          <Deadline m={m} now={now} />
          {send && (
            <div className="review-peer">
              <small>回复 {m.author} 的来信</small> <MailNumber value={m.arrival} />
              <p>{m.text}</p>
            </div>
          )}
          <p className="social-review">{review.body}</p>
          <small className="social-notes">
            {review.detail}
            {!send && draft ? ' 手写草稿不会发给模型。生成后可对照再采用。' : ''}
          </small>
          <div className="row end">
            <button autoFocus onClick={cancel}>
              取消
            </button>
            <button
              className="primary"
              disabled={busy}
              onClick={() => {
                setReview(undefined)
                void execute({ op: 'confirm', token: review.token, id: m.id }, review.request)
              }}
            >
              {send
                ? m.demo
                  ? simulateUnknown
                    ? '确认模拟无回执'
                    : '确认模拟回复'
                  : '确认发给对方'
                : offlineOnly || local
                  ? '生成本地草稿'
                  : '确认发给模型'}
            </button>
          </div>
        </Modal>
      )}
      {remove && (
        <DiscardDialog
          preview={remove}
          draft={draft}
          box={box}
          readInbox={readInbox}
          commit={discard}
          close={() => ask(undefined)}
        />
      )}
    </div>
  )
}

function LetterCheck({ m, act }: { m: Letter; act: Act }) {
  const [open, show] = useState(false)
  const [choice, choose] = useState<ReviewOutcome>()
  const [checked, check] = useState(false)
  const saves = useReviewSaves()
  const state = saves.jobs.status(m)
  const saving = state !== 'failed' && state
  const localTime = (n?: number) =>
    n === undefined ? '' : new Date(n).toLocaleString('zh-CN', { hour12: false })
  const reviewed = m.state === 'reviewed'
  const close = () => {
    show(false)
    choose(undefined)
    check(false)
  }
  const save = () => {
    if (!choice || !checked || saving || reviewed) return
    close()
    void saves.run(m, choice, () => act({ op: 'reviewReply', id: m.id, checked: true, outcome: choice }))
  }
  return (
    <section tabIndex={-1} className={'letter-check' + (reviewed ? ' reviewed' : '')}>
      <div className="row spread">
        <strong>{reviewed && m.outcome ? '本机核实 · ' + reviewOutcomes[m.outcome] : '回复待核实'}</strong>
        <small>{m.demo ? '本地模拟' : '未收到平台回执'}</small>
      </div>
      <small>
        <MailNumber value={m.arrival} /> 尝试发送于 {localTime(m.attemptedAt)}
      </small>
      <p className="attempt-text">{m.attempt}</p>
      {reviewed ? (
        <small>于 {localTime(m.reviewedAt)} 人工记录。仅在本机标记，不计入已回复，不会重发。</small>
      ) : saving ? (
        <p role="status">正在保存「{reviewOutcomes[saving]}」，可以先查看其他来信。</p>
      ) : (
        <>
          {state === 'failed' && (
            <p className="social-error" role="alert">
              未能保存这条核实结果。请核对原尝试，重新选择并勾选后再保存。
            </p>
          )}
          <p>
            {m.demo
              ? '在这里演练核实流程，没有联系真实用户。'
              : '请先到原平台核对。对方可能已收到回复，客户端不会重发。'}
          </p>
          <button className="outline" onClick={() => show(true)}>
            <MagnifyingGlass />
            记录核实结果
          </button>
        </>
      )}
      {open && !reviewed && !saving && (
        <Modal title="记录核实结果" close={close} stepBackOnEscape>
          <div className="attempt-detail">
            <strong>
              {botName[m.platform]}
              {m.demo ? ' · 本地模拟' : ''} · {m.group ? '群聊' : '私聊'} · {m.peer}
              {m.thread ? ' · 话题 ' + m.thread : ''}
            </strong>
            <p>
              {m.author}　{m.text}
            </p>
            <small>
              <MailNumber value={m.arrival} /> 尝试发送于 {localTime(m.attemptedAt)}
            </small>
            <p className="attempt-text">{m.attempt}</p>
          </div>
          <div role="radiogroup" aria-label="核实结果" className="row check-options">
            {(['seen', 'missing'] as const).map((value) => (
              <label className="check" key={value}>
                <input
                  type="radio"
                  name="review-outcome"
                  checked={choice === value}
                  onChange={() => choose(value)}
                />
                {reviewOutcomes[value]}
              </label>
            ))}
          </div>
          <small>
            {choice === 'missing' ? '暂未看到也可能已送达。' : ''}
            此标记仅在本机本次运行有效，不会重发，也不会计入已回复。保存后无法改写，来信可被清理或在满箱时自动移除。
          </small>
          <label className="check">
            <input type="checkbox" checked={checked} onChange={(e) => check(e.target.checked)} />
            {m.demo ? '我已核对模拟内容' : '我已在原平台核对这条回复'}
          </label>
          <div className="row end">
            <button autoFocus onClick={close}>
              取消
            </button>
            <button className="primary" disabled={!checked || !choice || !!saving} onClick={save}>
              保存到本机
            </button>
          </div>
        </Modal>
      )}
    </section>
  )
}

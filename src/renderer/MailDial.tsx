import { MailNumber } from './MailNumber'
import {
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type Ref,
} from 'react'
import {
  ArrowRight,
  CaretDown,
  CaretUp,
  ChatCircleDots,
  CheckCircle,
  EnvelopeOpen,
  MagnifyingGlass,
  TelegramLogo,
  WechatLogo,
  X,
} from '@phosphor-icons/react'
import type { Action, Device } from '../device'
import {
  allMail,
  mailChoices,
  mailTags,
  sameMail,
  stepMail,
  type MailItem,
  type MailFilter,
} from '../shared/mail-dial'
import { botName, platforms, type Platform, type Letter } from '../shared/social'
import { remaining } from '../shared/inbox'
import { Dial, keepDialSelectionVisible } from './Dial'
import { useApp } from './ui'
import { useReviewSaves } from './ReviewSaves'
import './mail-dial.css'

const icons = { qq: ChatCircleDots, weixin: WechatLogo, telegram: TelegramLogo }
export function Mark({ p }: { p: Platform }) {
  const Icon = icons[p]
  return (
    <span aria-hidden className={'bot-mark ' + p}>
      <Icon weight="fill" />
    </span>
  )
}

type Props = {
  items: MailItem[]
  reviewLabel(id: string): string
  initial?: string
  now: number
  device: Device
  control: Ref<(action: Action) => void>
  loading: boolean
  error: string
  reload(): void
  close(): void
  inbox?: () => void
  verify(item: MailItem, filter: MailFilter): Promise<Letter | undefined>
  read(letter: Letter): void
}
const stamp = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
const tags = Object.keys(mailTags) as (keyof typeof mailTags)[]
const changed = '这封来信已不在当前清单，请重新选择。'

function hint(item: MailItem, now: number) {
  if (item.soon) return remaining(item.expiresAt! - now)
  if (item.draft) return '有草稿'
  return stamp.format(item.at)
}

function excerpt(item: MailItem) {
  // The full text stays searchable and available in the preview, including
  // the end of an 8,192-character message. Keep listbox names short.
  const text = Array.from(item.text.slice(0, 96)).slice(0, 48).join('').replace(/\s+/gu, ' ')
  return [
    botName[item.platform],
    item.group ? '群聊' : '私聊',
    item.demo && '模拟',
    item.group && item.peer,
    text,
  ]
    .filter(Boolean)
    .join(' · ')
}

export function MailDial({
  initial,
  items,
  reviewLabel,
  now,
  control,
  device,
  loading,
  error,
  reload,
  close,
  inbox,
  verify,
  read,
}: Props) {
  const { s } = useApp()
  const { jobs } = useReviewSaves()
  const modal = useRef<HTMLDialogElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const composing = useRef(false)
  const alive = useRef(false)
  const busy = useRef(false)
  const [waiting, wait] = useState(false)
  const [problem, warn] = useState('')
  const [angle, turn] = useState(0)
  const [scope, filter] = useState(allMail)
  const { rows, counts } = useMemo(() => mailChoices(items, scope), [items, scope])
  // Undefined requests the initial choice. Null means a previously selected
  // letter has disappeared. Never substitute its neighbour on a refresh.
  const [selection, select] = useState<MailItem | null>()
  const cursor = useRef<MailItem | null>(null)
  const index = selection ? rows.findIndex((m) => sameMail(m, selection)) : -1
  const active = rows[index]
  function pick(item: MailItem | null) {
    cursor.current = item
    select(item)
    warn('')
  }
  useLayoutEffect(() => {
    alive.current = true
    const dialog = modal.current!
    dialog.showModal()
    search.current?.focus()
    return () => {
      alive.current = false
      dialog.close()
    }
  }, [])
  useLayoutEffect(() => {
    if (selection === undefined && rows.length) {
      const first = scope.tag === 'unknown' ? jobs.first(rows) : rows[0]
      pick((scope === allMail && rows.find((m) => m.id === initial)) || first)
    } else if (selection && !active) {
      pick(null)
      warn(changed)
    } else if (active) {
      cursor.current = active
    }
  }, [rows, index, selection, initial, scope, jobs])
  useLayoutEffect(() => {
    const area = list.current
    return keepDialSelectionVisible(area, area?.children[index])
  }, [index, active?.id])
  useLayoutEffect(() => {
    const preview = modal.current?.querySelector('.mail-dial-text')
    if (preview) preview.scrollTop = 0
  }, [active?.id])

  function change(next: MailFilter) {
    if (busy.current) return
    filter(next)
    cursor.current = null
    select(undefined)
    warn('')
  }
  function dismiss() {
    alive.current = false
    close()
  }
  async function confirm() {
    const target = cursor.current
    if (!target || !alive.current || busy.current || composing.current || document.hidden) return
    busy.current = true
    wait(true)
    warn('')
    try {
      const found = await verify(target, scope)
      if (!alive.current) return
      if (!found || !cursor.current || !sameMail(cursor.current, target)) {
        pick(null)
        warn(changed)
      } else if (
        !document.hidden &&
        modal.current?.matches(':modal') &&
        document.querySelectorAll('dialog[open]').length === (inbox ? 1 : 2)
      ) {
        alive.current = false
        read(found)
      } else warn('窗口状态已变化，请再次核对。')
    } catch {
      if (alive.current) warn('未能核对来信，请重试。')
    } finally {
      if (alive.current) {
        busy.current = false
        wait(false)
      }
    }
  }
  function navigate(action: Action) {
    if (!alive.current || composing.current || document.hidden) return
    if (action === 'inbox') return dismiss()
    if (busy.current) return
    if (action === 'confirm') return void confirm()
    if (!rows.length || (action !== 'prev' && action !== 'next')) return
    const delta = action === 'next' ? 1 : -1
    turn((n) => n + delta * 24)
    pick(stepMail(rows, cursor.current, delta))
  }
  useImperativeHandle(control, () => navigate)
  function keys(e: KeyboardEvent<HTMLDialogElement>) {
    e.stopPropagation()
    if (e.defaultPrevented) return
    if (e.nativeEvent.isComposing || e.keyCode === 229 || composing.current) {
      if (e.key === 'Escape') e.preventDefault()
      return
    }
    if (e.altKey || e.metaKey || e.ctrlKey) {
      if (['Escape', 'Enter', ' '].includes(e.key)) e.preventDefault()
      return
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      if (!e.repeat) dismiss()
      return
    }
    if (e.repeat && (e.key === 'Enter' || (e.key === ' ' && e.target !== search.current)))
      e.preventDefault()
    if (e.target instanceof HTMLSelectElement || waiting || e.shiftKey) return
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      if (e.target !== search.current) list.current?.focus({ preventScroll: true })
      navigate(e.key === 'ArrowDown' ? 'next' : 'prev')
    } else if (
      (e.target === search.current || list.current?.contains(e.target as Node)) &&
      e.key === 'Enter'
    ) {
      e.preventDefault()
      if (!e.repeat) navigate('confirm')
    } else if (
      list.current?.contains(e.target as Node) &&
      (e.key === 'Home' || e.key === 'End') &&
      rows.length
    ) {
      e.preventDefault()
      pick(rows[e.key === 'Home' ? 0 : rows.length - 1])
    }
  }
  const issue = loading && error ? '读取收件箱失败。' : problem
  const filtered = scope.tag !== 'all' || scope.platform !== 'all' || !!scope.query.trim()
  return (
    <dialog
      ref={modal}
      className="mail-dial"
      aria-label="旋钮选信"
      aria-describedby="mail-dial-help"
      onCancel={(e) => {
        e.preventDefault()
        e.stopPropagation()
        if (!composing.current) dismiss()
      }}
      onKeyDown={keys}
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
      <div className="row mail-dial-head">
        <h2>旋钮选信</h2>
        <small className="grow">从全部平台的待办中选择</small>
        <button type="button" aria-label="关闭选信" title="关闭选信" onClick={dismiss}>
          <X />
        </button>
      </div>
      <div className="row mail-dial-filter">
        <div className="row grow">
          <MagnifyingGlass />
          <input
            ref={search}
            type="search"
            className="grow"
            value={scope.query}
            maxLength={100}
            placeholder="搜索发件人、群聊或来信"
            aria-label="搜索待办来信"
            readOnly={waiting}
            onChange={(e) => change({ ...scope, query: e.target.value })}
          />
        </div>
        <select
          value={scope.platform}
          disabled={waiting}
          aria-label="选信平台"
          onChange={(e) => change({ ...scope, platform: e.target.value as MailFilter['platform'] })}
        >
          <option value="all">全部平台</option>
          {platforms.map((p) => (
            <option value={p} key={p}>
              {botName[p]}
            </option>
          ))}
        </select>
      </div>
      <div className="row mail-dial-tabs" role="group" aria-label="选信范围">
        {tags.map((tag) => (
          <button
            type="button"
            key={tag}
            aria-pressed={tag === scope.tag}
            disabled={waiting}
            onClick={() => change({ ...scope, tag })}
          >
            {mailTags[tag]}
            <span>{counts[tag]}</span>
          </button>
        ))}
        <small className="grow">{index >= 0 ? index + 1 + ' / ' + rows.length : ''}</small>
      </div>
      <div className="mail-dial-body">
        {rows.length ? (
          <>
            <div
              className="mail-dial-list"
              ref={list}
              role="listbox"
              tabIndex={0}
              aria-label="选择来信"
              aria-activedescendant={index >= 0 ? 'mail-option-' + index : undefined}
            >
              {rows.map((item, i) => (
                <button
                  key={item.id}
                  role="option"
                  id={'mail-option-' + i}
                  type="button"
                  aria-selected={index === i}
                  disabled={waiting}
                  tabIndex={-1}
                  onClick={() => {
                    pick(item)
                    list.current?.focus({ preventScroll: true })
                  }}
                >
                  <Mark p={item.platform} />
                  <span className="grow">
                    <span className="row">
                      <strong className="clip grow" title={item.author}>
                        {item.author}
                      </strong>
                      <MailNumber value={item.arrival} />
                      <small className={item.soon || item.unknown ? 'attention' : ''}>
                        {item.unknown ? reviewLabel(item.id) : hint(item, now)}
                      </small>
                    </span>
                    <small className="clip">{excerpt(item)}</small>
                  </span>
                </button>
              ))}
            </div>
            <section className="mail-dial-preview" aria-label="来信预览" aria-live="polite">
              {active ? (
                <>
                  <div className="row">
                    <Mark p={active.platform} />
                    <div className="grow">
                      <strong className="clip" title={active.author}>
                        {active.author}
                      </strong>
                      <small className="clip">
                        {botName[active.platform]} · {active.demo ? '本地模拟' : '已接入'} ·{' '}
                        {active.group ? '群聊' : '私聊'}
                      </small>
                    </div>
                    {active.draft && <small className="mail-draft">有草稿</small>}
                  </div>
                  <div className="mail-dial-text" tabIndex={0} key={active.id}>
                    {(active.group || active.peer !== active.author || active.thread) && (
                      <small>
                        {active.group ? '群聊' : '私聊'} · {active.peer}
                        {active.thread ? ' · 话题 ' + active.thread : ''}
                      </small>
                    )}
                    <p>{active.text}</p>
                  </div>
                  <div className="row spread mail-dial-state">
                    <small className={active.unknown || active.soon ? 'attention' : ''}>
                      {active.unknown
                        ? active.demo
                          ? '模拟无回执 · ' + reviewLabel(active.id)
                          : reviewLabel(active.id) + ' · 请先查看原平台'
                        : active.expiresAt !== undefined
                          ? '回复时间' + remaining(active.expiresAt - now)
                          : '待回复'}
                    </small>
                    <small>
                      <MailNumber value={active.arrival} /> {stamp.format(active.at)}
                    </small>
                  </div>
                </>
              ) : (
                <div className="mail-dial-empty">请选择一封来信</div>
              )}
            </section>
          </>
        ) : (
          <div className="mail-dial-empty">
            {loading || filtered ? <EnvelopeOpen /> : <CheckCircle />}
            <strong>
              {loading
                ? error
                  ? '无法读取来信'
                  : '正在读取本机收件箱…'
                : filtered
                  ? '没有符合条件的来信'
                  : '暂无待办来信'}
            </strong>
            {loading ? (
              error && <button onClick={reload}>重新读取</button>
            ) : filtered ? (
              <button onClick={() => change(allMail)}>重置选信条件</button>
            ) : inbox ? (
              <button onClick={inbox}>
                打开社交消息 <ArrowRight />
              </button>
            ) : (
              <small>连接平台或开启本地模拟后，可以在这里选信。</small>
            )}
          </div>
        )}
      </div>
      <div className="row mail-dial-foot">
        {s.virtual ? (
          <Dial device={device} angle={angle} picker disabled={waiting || !rows.length} />
        ) : (
          <div className="row">
            <button
              aria-label="上一封来信"
              disabled={!rows.length || waiting}
              onClick={() => navigate('prev')}
            >
              <CaretUp />
            </button>
            <button
              aria-label="下一封来信"
              disabled={!rows.length || waiting}
              onClick={() => navigate('next')}
            >
              <CaretDown />
            </button>
          </div>
        )}
        <div className="grow" id="mail-dial-help">
          {issue ? (
            <strong className="attention" role="alert">
              {issue}
            </strong>
          ) : (
            <strong>转动旋钮或按 ↑ ↓ 选择，回车打开</strong>
          )}
          <small>只打开来信，不会拟稿或发送。</small>
        </div>
        <button className="primary" disabled={!active || waiting} onClick={() => void confirm()}>
          {waiting ? '核对中…' : active?.unknown ? '查看待核实回复' : '打开来信'}
          <ArrowRight />
        </button>
      </div>
    </dialog>
  )
}

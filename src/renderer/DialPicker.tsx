import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react'
import { CaretRight, MagnifyingGlass } from '@phosphor-icons/react'
import type { Device, Action } from '../device'
import { phraseChoices, filterChoices, resumeChoices, type DialChoice } from '../shared/dial-list'
import { insertText, type DraftRange } from '../shared/phrase-book'
import { socialLimit } from '../shared/social'
import type { Location } from './Search'
import { Dial, keepDialSelectionVisible } from './Dial'
import { Modal, useApp } from './ui'
import './dial-picker.css'

export type PickerSession = { room: string; person: string } & (
  { kind: 'phrases'; before: DraftRange } | { kind: 'resume' }
)
export type PickerInput = (action: Action) => void
export type ReplySession = Extract<PickerSession, { kind: 'phrases' }> & { replyTo: string }

const stamp = new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})

type Props = {
  device: Device
  control: Ref<PickerInput>
  close: () => void
  insert: (before: DraftRange, text: string) => string | undefined | Promise<string | undefined>
} & ({ session: PickerSession; jump: (target: Location) => void } | { session: ReplySession; jump?: never })

export default function DialPicker({ session, device, control, close, jump, insert }: Props) {
  const { s, run } = useApp()
  const { kind, person } = session
  const owner = s.people.find((p) => p.id === person)
  const phrases = kind === 'phrases'
  const reply = 'replyTo' in session
  const scope = reply ? 'reply' : 'chat'
  const title = reply ? '旋钮选回复' : phrases ? '聊天常用语' : '续聊清单'
  const [all, load] = useState<DialChoice[]>()
  const [error, fail] = useState('')
  const [query, search] = useState('')
  const rows = useMemo(() => filterChoices(all || [], query), [all, query])
  const [index, highlight] = useState(0)
  const cursor = useRef(0)
  const previous = useRef({ rows, query })
  const [angle, turn] = useState(0)
  const [pending, lock] = useState(false)
  const busy = useRef(false)
  const composing = useRef(false)
  const field = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const insertion = useRef<HTMLElement>(null)
  const generating = s.lines.at(-1)?.status === 'stream'
  const streaming = !phrases && generating
  const active = rows[index]
  const replace = phrases && session.before.end !== session.before.start
  const label = phrases ? (replace ? '替换选区' : '插入草稿') : '回到原文'
  const preview = reply && active ? insertText(session.before, active.text, socialLimit) : undefined
  const problem = error || preview?.error
  useLayoutEffect(() => {
    const mark = insertion.current
    return keepDialSelectionVisible(mark?.closest('.dial-detail'), mark)
  }, [active, query])
  useEffect(() => {
    let cancelled = false
    const result = phrases
      ? run({ op: 'phrases', action: 'list', scope, person })
      : run({ op: 'resume', action: 'list', person })
    void result.then((r) => {
      if (cancelled) return
      if (r.error || r.state.person !== person || r.state.room !== session.room)
        return fail(r.error || '会话已切换，请重新打开。')
      if (phrases && r.phrases) load(phraseChoices(r.phrases, s.mode, scope))
      else if (!phrases && r.resume) load(resumeChoices(r.resume))
      else fail('读取失败，请重新打开。')
    })
    return () => {
      cancelled = true
    }
  }, [session, streaming])
  useEffect(() => {
    field.current?.focus()
  }, [])
  useLayoutEffect(() => {
    // A completed answer can introduce a new search match above the selected
    // question. Keep the highlighted question, not its previous result offset.
    const last = previous.current
    previous.current = { rows, query }
    if (last.rows === rows || last.query !== query) return
    const line = last.rows[cursor.current]?.turn?.line
    if (line)
      move(
        Math.max(
          0,
          rows.findIndex((item) => item.turn?.line === line),
        ),
      )
  }, [rows, query])
  useLayoutEffect(() => {
    const area = list.current
    return keepDialSelectionVisible(area, area?.children[index])
  }, [index, rows])
  function move(to: number) {
    cursor.current = to
    highlight(to)
    if (all) fail('')
  }
  async function confirm() {
    const choice = rows[cursor.current]
    if (!choice || busy.current || composing.current || streaming || document.hidden) return
    busy.current = true
    if (session.kind === 'phrases') {
      // Multiple detents and a press may arrive in one report batch. Always
      // verify the live cursor, not the preview from the last React render.
      if (reply) {
        const checked = insertText(session.before, choice.text, socialLimit)
        if (checked.error) {
          busy.current = false
          fail(checked.error)
          return
        }
        fail('')
        lock(true)
      }
      const issue = await insert(session.before, choice.text)
      if (issue) {
        busy.current = false
        lock(false)
        fail(issue)
      }
      return
    }
    const turn = choice.turn!
    lock(true)
    const result = await run({
      op: 'resume',
      action: 'open',
      person,
      room: turn.room,
      line: turn.line,
      revision: 'revision' in turn ? turn.revision : undefined,
    })
    if (jump && result.page && result.focus === turn.line && result.page.room === turn.room)
      return jump({ ...result.page, focus: turn.line })
    busy.current = false
    lock(false)
    fail(result.error || '无法定位原提问，请重新打开。')
  }
  function dismiss() {
    if ((!busy.current || reply) && !composing.current) close()
  }
  function navigate(a: Action) {
    if (composing.current) return
    if (a === kind) return dismiss()
    if (busy.current) return
    if (a === 'confirm') return void confirm()
    if (!rows.length || (a !== 'prev' && a !== 'next')) return
    const delta = a === 'prev' ? -1 : 1
    turn((v) => v + 24 * delta)
    move((cursor.current + delta + rows.length) % rows.length)
  }
  useImperativeHandle(control, () => navigate)
  return (
    <Modal title={title} close={dismiss} actions={<span className="clip dial-owner">{owner?.name}</span>}>
      <div
        className={reply ? 'dial-picker reply-picker' : 'dial-picker'}
        onKeyDown={(e) => {
          if (
            e.nativeEvent.isComposing ||
            composing.current ||
            e.keyCode === 229 ||
            e.ctrlKey ||
            e.metaKey ||
            e.altKey ||
            e.shiftKey ||
            e.defaultPrevented
          )
            return
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            dismiss()
          } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault()
            navigate(e.key === 'ArrowUp' ? 'prev' : 'next')
          } else if (e.key === 'Enter' && e.target === field.current) {
            e.preventDefault()
            if (!e.repeat) navigate('confirm')
          }
        }}
      >
        {reply && (
          <div className="row dial-recipient">
            <span className="clip grow" title={session.replyTo}>
              {session.replyTo}
            </span>
            {preview?.value !== undefined && (
              <small>
                {preview.value.length} / {socialLimit}
              </small>
            )}
          </div>
        )}
        <div className="row dial-filter">
          <MagnifyingGlass aria-hidden />
          <input
            type="search"
            ref={field}
            role="combobox"
            aria-label={reply ? '搜索常用回复' : phrases ? '搜索聊天常用语' : '搜索续聊'}
            aria-controls="dial-options"
            aria-expanded="true"
            aria-autocomplete="list"
            aria-activedescendant={active && 'dial-item-' + index}
            className="grow"
            maxLength={100}
            value={query}
            readOnly={pending}
            placeholder={phrases ? '搜索标题或正文' : '搜索提问、会话或便签'}
            onChange={(e) => {
              search(e.target.value)
              move(0)
            }}
            onCompositionStart={() => (composing.current = true)}
            onCompositionEnd={() => (composing.current = false)}
            onBlur={() => (composing.current = false)}
          />
          <small>{active ? index + 1 + ' / ' + rows.length : '0'}</small>
        </div>
        <div className="dial-results" id="dial-options" role="listbox" aria-label="旋钮预选" ref={list}>
          {rows.map((row, i) => (
            <button
              className="dial-choice"
              role="option"
              type="button"
              id={'dial-item-' + i}
              key={i}
              aria-selected={i === index}
              disabled={pending}
              tabIndex={-1}
              onClick={() => {
                move(i)
                field.current?.focus({ preventScroll: true })
              }}
            >
              <span className="grow">
                <span className="row">
                  <small>{row.label}</small>
                  <strong className="grow clip">{row.title}</strong>
                  {row.turn && <small>{stamp.format(row.turn.time)}</small>}
                </span>
                <span className="dial-summary clip">{row.text}</span>
              </span>
              <CaretRight aria-hidden weight="bold" />
            </button>
          ))}
        </div>
        {!active && (
          <p className="dial-empty" role="status">
            {error ||
              (!all
                ? '读取中…'
                : query
                  ? '没有匹配项，换个词试试。'
                  : '聊过几句，或在提问下点「留到下次」，就能从这里续聊。')}
          </p>
        )}
        {active && (
          <div className="dial-detail" key={index + ':' + query} tabIndex={0}>
            {reply && preview?.value !== undefined ? (
              <div aria-label="插入后的草稿">
                {session.before.value.slice(0, session.before.start)}
                <mark ref={insertion}>{active.text}</mark>
                {session.before.value.slice(session.before.end)}
              </div>
            ) : active.turn ? (
              <>
                {active.turn.title !== active.turn.question && <strong>{active.turn.title}</strong>}
                <p>我 · {active.turn.question}</p>
                {'note' in active.turn && active.turn.note && <p>便签 · {active.turn.note}</p>}
                {active.turn.answer && (
                  <p>
                    {owner?.name} · {active.turn.answer}
                  </p>
                )}
              </>
            ) : (
              active.text
            )}
          </div>
        )}
        <small className={active && problem ? 'error' : ''} role="status">
          {(active && problem) ||
            (reply
              ? pending
                ? '正在核对原信…'
                : '按下旋钮' + label + '，不会发送。'
              : streaming
                ? '正在回复，结束后可回到原文。'
                : phrases
                  ? '转动预选，按下' + label + '。发送前还可以修改。'
                  : '转动预选，按下回到原提问。保留两边草稿。')}
        </small>
        <div className="row spread dial-footer">
          {s.virtual ? (
            <div className="su7-device">
              <Dial device={device} angle={angle} picker disabled={pending} />
            </div>
          ) : (
            <small>↑ ↓ 预选　回车确认</small>
          )}
          <div className="row">
            {generating && !reply && (
              <button className="danger" disabled={pending} onClick={() => void run({ op: 'stop' })}>
                停止生成
              </button>
            )}
            <button disabled={pending && !reply} onClick={dismiss}>
              取消
            </button>
            <button
              className="primary"
              disabled={pending || !active || streaming || !!preview?.error}
              onClick={() => void confirm()}
            >
              {label}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  )
}

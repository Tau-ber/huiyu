import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { Check, ArrowCounterClockwise, CaretRight } from '@phosphor-icons/react'
import { draftEdits, draftPreview } from '../shared/reply-suggestion'
import { replyRecipient, sameReply } from '../shared/mail-dial'
import type { DraftRange } from '../shared/phrase-book'
import { draftTones, socialLimit, type DraftTone, type Letter } from '../shared/social'
import { Modal, useApp } from './ui'
import { Dial, keepDialSelectionVisible } from './Dial'
import type { ReplyControls } from './ReplyDial'
import type { DialDraft } from './Phrases'
import './reply-suggestion.css'

export type DraftRequest = {
  before: DraftRange
  letter: Letter
  profile: string
  tone: DraftTone
  name: string
}
export type DraftOffer = DraftRequest & { suggestion: string; source: string }

function active() {
  const dialogs = document.querySelectorAll('dialog[open]')
  return !document.hidden && dialogs.length === 2 && !!dialogs[1].querySelector('.compare-draft')
}

export function ReplySuggestion({
  offer,
  editor,
  device,
  replyControl,
  readInbox,
  close,
}: ReplyControls & {
  offer: DraftOffer
  editor: RefObject<DialDraft | null>
  close: (keep: boolean) => void
}) {
  const { s } = useApp()
  const { before, letter, suggestion } = offer
  const choices = draftEdits(before)
  const [proposed, write] = useState(suggestion)
  const [index, select] = useState(0)
  const [angle, turn] = useState(0)
  const [error, fail] = useState('')
  const [pending, wait] = useState(false)
  const busy = useRef(false)
  const disposed = useRef(false)
  const composing = useRef(false)
  const cursor = useRef(0)
  const original = useRef<HTMLDivElement>(null)
  const output = useRef<HTMLDivElement>(null)
  const modes = useRef<HTMLDivElement>(null)
  const { range, addition, length, issue } = draftPreview(before, proposed, choices[index].id)
  const recipient = replyRecipient(letter)
  const source = offer.name + ' · ' + draftTones[offer.tone] + ' · ' + offer.source
  useLayoutEffect(() => {
    disposed.current = false
    return () => {
      disposed.current = true
    }
  }, [])
  useEffect(() => {
    modes.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus({ preventScroll: true })
    return keepDialSelectionVisible(original.current, original.current?.querySelector('mark'))
  }, [])
  useEffect(() => keepDialSelectionVisible(output.current, output.current?.querySelector('mark')), [index])

  function keep() {
    if (composing.current || disposed.current) return
    disposed.current = true
    close(true)
  }

  async function adopt() {
    if (busy.current || disposed.current || composing.current || !active()) return
    // The knob can turn and press in the same hardware report batch.
    const result = draftPreview(before, proposed, choices[cursor.current].id)
    if (result.issue) return
    busy.current = true
    wait(true)
    fail('')
    try {
      const latest = await readInbox(() => !disposed.current)
      if (disposed.current) return
      if (!active()) return fail('窗口状态已变化，请再次核对。')
      if (
        !sameReply(
          letter,
          latest.letters.find((m) => m.id === letter.id),
          Date.now(),
        )
      )
        return fail('原信已变化，请重新打开。')
      if (!editor.current) return fail('回复框不可用，请重新打开。')
      const problem = editor.current.adopt(before, result.addition, result.range)
      if (problem) return fail(problem)
      disposed.current = true
      close(false)
    } catch {
      if (!disposed.current) fail('暂时无法核对原信，请重试。')
    } finally {
      busy.current = false
      if (!disposed.current) wait(false)
    }
  }
  function move(i: number) {
    if (busy.current || disposed.current || composing.current || !active()) return
    cursor.current = i
    select(i)
    fail('')
  }
  function step(delta: number) {
    if (busy.current || disposed.current || composing.current || !active()) return
    move((cursor.current + delta + choices.length) % choices.length)
    turn((angle) => angle + delta * 24)
  }
  useImperativeHandle(replyControl, () => (action) => {
    if (action === 'confirm') void adopt()
    if (action === 'prev' || action === 'next') step(action === 'prev' ? -1 : 1)
    return true
  })
  return (
    <Modal
      title="对照拟稿"
      close={keep}
      stepBackOnEscape
      actions={
        <span className="clip suggestion-source" title={source}>
          {source}
        </span>
      }
    >
      <div
        className="compare-draft"
        onKeyDown={(e) => {
          if (
            e.nativeEvent.isComposing ||
            composing.current ||
            e.keyCode === 229 ||
            e.altKey ||
            e.metaKey ||
            e.ctrlKey ||
            e.shiftKey ||
            e.defaultPrevented ||
            !modes.current?.contains(e.target as Node)
          )
            return
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault()
            step(e.key === 'ArrowLeft' ? -1 : 1)
            modes.current?.querySelectorAll('button')[cursor.current]?.focus()
          } else if (e.key === 'Enter') {
            e.preventDefault()
            if (!e.repeat) void adopt()
          }
        }}
      >
        <div className="clip suggestion-to" title={recipient}>
          {recipient}
        </div>
        <div className="suggestion-columns">
          <div>
            <div className="row spread">
              <strong>我的原稿</strong>
              <small>{before.value.length} 字</small>
            </div>
            <div className="suggestion-text" ref={original} tabIndex={0} aria-label="我的原稿">
              {before.value ? (
                <>
                  {before.value.slice(0, before.start)}
                  <mark>{before.value.slice(before.start, before.end)}</mark>
                  {before.value.slice(before.end)}
                </>
              ) : (
                <small>空白草稿</small>
              )}
            </div>
          </div>
          <div>
            <div className="row spread">
              <strong>角色拟稿</strong>
              <button
                className="suggestion-reset"
                disabled={pending || proposed === suggestion}
                onClick={() => {
                  write(suggestion)
                  fail('')
                }}
              >
                <ArrowCounterClockwise />
                还原拟稿
              </button>
            </div>
            <textarea
              aria-label="编辑拟稿"
              className="suggestion-text"
              value={proposed}
              readOnly={pending}
              placeholder="在这里修改拟稿…"
              onChange={(e) => {
                if (!busy.current) {
                  write(e.target.value)
                  fail('')
                }
              }}
              onCompositionStart={() => {
                composing.current = true
              }}
              onCompositionEnd={() => {
                composing.current = false
              }}
              onBlur={() => {
                composing.current = false
              }}
            />
          </div>
        </div>
        <div className="row suggestion-modes" role="group" aria-label="采用方式" ref={modes}>
          {choices.map(({ id, label }, i) => (
            <button
              key={id}
              aria-pressed={i === index}
              tabIndex={i === index ? 0 : -1}
              disabled={pending}
              onClick={() => move(i)}
            >
              {i === index && <Check weight="bold" />} {label}
            </button>
          ))}
        </div>
        <div className="row spread suggestion-count">
          <strong>采用后</strong>
          <small className={length > socialLimit ? 'error' : ''}>
            {length} / {socialLimit}
          </small>
        </div>
        <div className="suggestion-text suggestion-preview" tabIndex={0} ref={output} aria-label="采用后">
          {range.value.slice(0, range.start)}
          <mark>{addition}</mark>
          {range.value.slice(range.end)}
        </div>
        <small className={error || issue ? 'error' : ''} role="status">
          {error || issue || (pending ? '正在核对原信…' : '只改草稿，可撤销。要发给对方，请再核对回复。')}
        </small>
        <div className="row spread suggestion-footer">
          {s.virtual ? (
            <div className="su7-device">
              <Dial device={device} angle={angle} picker disabled={pending} />
            </div>
          ) : (
            <small>← → 选择，回车采用，Esc 保留原稿</small>
          )}
          <div className="row">
            <button onClick={keep}>保留原稿</button>
            <button className="primary" disabled={!!issue || pending} onClick={() => void adopt()}>
              采用到草稿
              <CaretRight weight="bold" />
            </button>
          </div>
        </div>
      </div>
    </Modal>
  )
}

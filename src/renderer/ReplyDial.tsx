import { useImperativeHandle, useLayoutEffect, useRef, useState, type Ref, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { ArrowClockwise } from '@phosphor-icons/react'
import type { Action, Device } from '../device'
import { replyRecipient, sameReply } from '../shared/mail-dial'
import type { Inbox, Letter } from '../shared/social'
import type { DialDraft } from './Phrases'
import DialPicker, { type PickerInput, type ReplySession } from './DialPicker'
import { useApp } from './ui'

export type ReplyInput = (action: Action) => boolean
export type ReplyControls = {
  device: Device
  replyControl: Ref<ReplyInput>
  readInbox: (current?: () => boolean) => Promise<Inbox>
}
type Props = ReplyControls & {
  editor: RefObject<DialDraft | null>
  input: RefObject<HTMLTextAreaElement | null>
  letter: Letter
  disabled: boolean
}

type Selection = ReplySession & { letter: Letter }

function inReader() {
  const dialogs = document.querySelectorAll('dialog[open]')
  return dialogs.length === 1 && dialogs[0].getAttribute('aria-label') === '社交消息'
}

function inPicker() {
  const dialogs = document.querySelectorAll('dialog[open]')
  return dialogs.length === 2 && !!dialogs[1].querySelector('.reply-picker')
}

export function ReplyDial({ device, replyControl, readInbox, editor, input, letter, disabled }: Props) {
  const { s } = useApp()
  const [selection, show] = useState<Selection>()
  // Handle several reports in the same batch, and invalidate a pending read
  // immediately when cancelled, including on a second visit to this letter.
  const active = useRef<Selection | undefined>(undefined)
  const picker = useRef<PickerInput>(null)
  const restore = useRef(false)
  const valid =
    selection &&
    !disabled &&
    selection.person === s.person &&
    selection.room === s.room &&
    sameReply(selection.letter, letter, Date.now())
  useLayoutEffect(
    () => () => {
      active.current = undefined
    },
    [],
  )
  useLayoutEffect(() => {
    if (selection && !valid) {
      active.current = undefined
      show(undefined)
    }
    if (!selection && restore.current) {
      restore.current = false
      if (!document.hidden && inReader()) editor.current?.focus()
    }
  }, [selection, valid, editor])

  function open() {
    if (
      document.hidden ||
      active.current ||
      disabled ||
      !inReader() ||
      !sameReply(letter, letter, Date.now())
    )
      return
    const before = editor.current?.read()
    if (!before) return
    active.current = {
      kind: 'phrases',
      before,
      person: s.person,
      room: s.room,
      letter,
      replyTo: replyRecipient(letter),
    }
    show(active.current)
  }
  function close() {
    active.current = undefined
    restore.current = true
    show(undefined)
  }
  useImperativeHandle(replyControl, () => (action) => {
    if (selection || active.current) {
      if (valid && selection === active.current && inPicker()) picker.current?.(action)
      return true
    }
    if (action !== 'phrases' || document.activeElement !== input.current) return false
    open()
    return true
  })
  return (
    <>
      <button
        className="open-reply-dial"
        disabled={disabled}
        onClick={open}
        title="转动预选，按下只插入回复草稿"
        aria-haspopup="dialog"
      >
        <ArrowClockwise aria-hidden />
        旋钮选回复
      </button>
      {selection &&
        valid &&
        createPortal(
          <DialPicker
            session={selection}
            device={device}
            control={picker}
            close={close}
            insert={async (before, text) => {
              const original = selection.letter
              let latest: Letter | undefined
              try {
                latest = (await readInbox()).letters.find((m) => m.id === original.id)
              } catch {
                return '暂时无法核对原信，请重试。'
              }
              if (active.current !== selection || document.hidden || !inPicker())
                return '窗口状态已变化，请再次核对。'
              if (!sameReply(original, latest, Date.now())) return '原信已变化，请重新打开。'
              if (!editor.current) return '回复框不可用，请重新打开。'
              const issue = editor.current.insert(before, text)
              if (issue) return issue
              active.current = undefined
              show(undefined)
            }}
          />,
          document.body,
        )}
    </>
  )
}

import {
  lazy,
  Suspense,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'
import { Textbox } from '@phosphor-icons/react'
import { insertText, type DraftRange } from '../shared/phrase-book'
import type { PhraseScope } from '../shared/phrases'
import { socialLimit } from '../shared/social'
import { useApp } from './ui'

const PhraseList = lazy(() => import('./PhraseList'))
export type DialDraft = {
  read: () => DraftRange | undefined
  insert: (before: DraftRange, text: string) => string | undefined
  adopt: (before: DraftRange, text: string, where: DraftRange) => string | undefined
  undoSuggestion: () => void
  focus: (selection?: DraftRange) => void
}
type Props = {
  dialDraft?: RefObject<DialDraft | null>
  scope: PhraseScope
  target: string
  input: RefObject<HTMLTextAreaElement | null>
  value: string
  write: (text: string) => void
  disabled?: boolean
  canUndoSuggestion?: (canUndo: boolean) => void
}
export function PhraseButton(props: Props) {
  const { s } = useApp()
  return <Trigger {...props} key={JSON.stringify([props.scope, s.person, props.target])} />
}

function Trigger({ scope, input, value, write, disabled, dialDraft, canUndoSuggestion }: Props) {
  const [range, select] = useState<DraftRange>()
  const pending = useRef<DraftRange | undefined>(undefined)
  const undo = useRef<{ before: DraftRange; after: string; suggestion?: boolean } | undefined>(undefined)
  function read() {
    const el = input.current
    if (el && !disabled && !el.disabled && !range && el.value === value)
      return { value, start: el.selectionStart, end: el.selectionEnd, direction: el.selectionDirection }
  }
  function show() {
    select(read())
  }
  function insert(before: DraftRange, text: string, where: DraftRange, suggestion: boolean) {
    if (where.value !== before.value || read()?.value !== before.value) return '草稿已变化，请重新打开。'
    const next = insertText(where, text, scope === 'reply' ? socialLimit : 100000)
    if (next.error !== undefined) return next.error
    undo.current = { before, after: next.value, suggestion }
    put(next, true)
  }
  function revert() {
    if (!undo.current || read()?.value !== undo.current.after) return
    put(undo.current.before)
    undo.current = undefined
    canUndoSuggestion?.(false)
  }
  useImperativeHandle(dialDraft, () => ({
    read,
    focus: (selection) => {
      if (selection) restoreSelection(selection)
      else input.current?.focus({ preventScroll: true })
    },
    insert: (before, text) => insert(before, text, before, false),
    adopt: (before, text, where) => insert(before, text, where, true),
    undoSuggestion() {
      if (undo.current?.suggestion) revert()
    },
  }))
  function put(next: DraftRange, closingDial = false) {
    // Undo of an identical replacement only restores the range. React
    // may skip this render because neither the text nor the modal changed.
    if (!range && !closingDial && value === next.value) return restoreSelection(next)
    pending.current = next
    select(undefined)
    write(next.value)
  }
  function restoreSelection(next: DraftRange) {
    const el = input.current
    if (el && el.value === next.value && !el.disabled) {
      el.focus()
      el.setSelectionRange(next.start, next.end, next.direction)
    }
  }
  // Restore the caret during the same commit as the controlled textarea.
  // A delayed callback could replace a user's next selection.
  useLayoutEffect(() => {
    const next = pending.current
    pending.current = undefined
    if (!range && next) restoreSelection(next)
  })
  // A parent may fill an empty draft during its layout effect. Discard old
  // undo state before that write, never from the previous passive effect.
  useLayoutEffect(() => {
    if (undo.current?.after !== value) undo.current = undefined
    canUndoSuggestion?.(!!undo.current?.suggestion)
  })
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        disabled ||
        range ||
        e.target !== input.current ||
        e.defaultPrevented ||
        e.isComposing ||
        e.keyCode === 229 ||
        !(e.ctrlKey || e.metaKey) ||
        e.shiftKey ||
        e.altKey
      )
        return
      if (e.key === '/') {
        e.preventDefault()
        show()
      } else if (e.key.toLowerCase() === 'z' && undo.current && undo.current.after === value) {
        e.preventDefault()
        revert()
      }
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [value, input, range, disabled, write])
  return (
    <>
      <button
        className="phrase-trigger"
        type="button"
        title="常用语 (⌘ / 或 Ctrl /)"
        aria-label="常用语"
        onClick={show}
        disabled={disabled}
      >
        <Textbox aria-hidden />
        <span>常用语</span>
      </button>
      {range &&
        !disabled &&
        createPortal(
          <Suspense fallback={null}>
            <PhraseList
              scope={scope}
              range={range}
              current={value}
              close={() => select(undefined)}
              insert={(next) => {
                undo.current = { before: range, after: next.value }
                put(next)
              }}
            />
          </Suspense>,
          document.body,
        )}
    </>
  )
}

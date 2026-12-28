import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react'
import { X } from '@phosphor-icons/react'
import type { Card } from '../shared/personas'
import type { Command, Result, State } from '../shared/api'
import type { NoteTarget } from '../shared/notes'

export type Panel = 'person' | 'create' | 'memory' | 'services' | 'add' | 'device' | 'archive' | 'context'
export type UI = {
  s: State
  run: (c: Command) => Promise<Result>
  open: (p?: Panel, target?: NoteTarget) => void
  toast: (text: string) => void
  confirm: (message: string, action: () => void) => void
}
export const AppContext = createContext<UI>(null!)
export const useApp = () => useContext(AppContext)
export function Seal({ p, big = false }: { p: Card; big?: boolean }) {
  const { s } = useApp()
  const image = 'id' in p && typeof p.id === 'string' ? s.appearances[p.id]?.avatarUrl : null
  return (
    <span aria-hidden className={'seal ' + p.avatar + (big ? ' big' : '')}>
      {image ? (
        <img src={image} alt="" draggable={false} />
      ) : p.name === '澄海' ? (
        '澄'
      ) : (
        Array.from(p.name).at(-1) || '新'
      )}
    </span>
  )
}
export function Modal({
  title,
  close,
  stepBackOnEscape = false,
  actions,
  children,
}: {
  title: string
  close: () => void
  stepBackOnEscape?: boolean
  actions?: ReactNode
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = ref.current!
    element.showModal()
    return () => element.close()
  }, [])
  return (
    <dialog
      aria-label={title}
      ref={ref}
      onKeyDown={(e) => {
        // For a multi-step dialog Escape may mean "go back", not "close".
        // Chromium can make a second native cancel event non-cancelable.
        if (!stepBackOnEscape || e.defaultPrevented || e.key !== 'Escape') return
        e.preventDefault()
        if (!e.repeat && !e.nativeEvent.isComposing && e.keyCode !== 229) close()
      }}
      onCancel={(e) => {
        e.preventDefault()
        if (stepBackOnEscape) e.stopPropagation()
        close()
      }}
    >
      <div className="row spread">
        <h2 className="grow">{title}</h2>
        {actions}
        <button title="关闭" onClick={close}>
          <X />
        </button>
      </div>
      {children}
    </dialog>
  )
}

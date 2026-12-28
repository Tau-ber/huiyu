import { SocialEntry, type MailControl } from './SocialEntry'
import { displayName } from '../shared/brand'
import { CompanionBreak } from './CompanionBreak'
import { Seek } from './Seek'
import type { Seed } from './Journey'
import type { NoteTarget } from '../shared/notes'
import { Search, type Location } from './Search'
import { createRoot } from 'react-dom/client'
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  BookBookmark,
  CalendarDots,
  CaretDown,
  ChatCircle,
  PushPin,
  GitBranch,
  ChatTeardropText,
  Check,
  Code,
  DotsThree,
  FishSimple,
  Keyboard,
  MagnifyingGlass,
  PencilSimpleLine,
  Plus,
  SidebarSimple,
  SlidersHorizontal,
  Trash,
  X,
} from '@phosphor-icons/react'
import { Device, deviceLabel, type DeviceState, type Action } from '../device'
import type { Command, Result, Review, Room, Send, State, Update } from '../shared/api'
import { AppContext, Modal, Seal, type Panel } from './ui'
import { Chat } from './Chat'
import type { DialDraft } from './Phrases'
import type { PickerInput, PickerSession } from './DialPicker'
import { PersonPanel, Services } from './Panels'
import { Share } from './Share'
import './style.css'
import './upgrade.css'
import './control.css'

document.title = displayName
const BondPanel = lazy(() => import('./BondPanel').then((m) => ({ default: m.BondPanel })))
const ArchivePanel = lazy(() => import('./Archive').then((m) => ({ default: m.ArchivePanel })))
const Resume = lazy(() => import('./Resume'))
const DevicePanel = lazy(() => import('./DevicePanel').then((m) => ({ default: m.DevicePanel })))
const DialPicker = lazy(() => import('./DialPicker'))
const titles: Record<Panel, string> = {
  person: '角色设置',
  archive: '外观与备份',
  create: '添加角色',
  services: '模型服务',
  add: '模型服务',
  memory: '长期记忆',
  context: '长期记忆',
  device: 'SU7 设备',
}
function Root() {
  const [state, setState] = useState<State>()
  const [warning, setWarning] = useState<string>()
  const [failed, setFailed] = useState(false)
  const apply = (s: Update) =>
    setState((old) => {
      if (old && old.version >= s.version) return old
      if (!('row' in s)) return s
      const last = old?.lines.at(-1)
      if (!old || old.room !== s.room || last?.id !== s.row || last.status !== 'stream') return old
      return {
        ...old,
        version: s.version,
        lines: [...old.lines.slice(0, -1), { ...last, content: s.content }],
      }
    })
  useEffect(() => {
    const unsub = window.companion.listen(apply)
    window.companion
      .run({ op: 'read' })
      .then((r) => {
        setWarning(r.message)
        apply(r.state)
      })
      .catch(() => setFailed(true))
    return unsub
  }, [])
  return state ? (
    <App s={state} apply={apply} warning={warning} />
  ) : (
    <p>{failed ? '无法加载本地数据，请重启客户端。' : '正在加载…'}</p>
  )
}
function App({ s, apply, warning }: { warning?: string; s: State; apply: (s: State) => void }) {
  const p = s.people.find((a) => a.id === s.person)!
  const [searching, setSearching] = useState(false)
  const [resuming, setResuming] = useState(false)
  const [location, locate] = useState<Location>()
  const [wake, setWake] = useState(0)
  const [panel, setPanel] = useState<Panel>()
  const [serial, setSerial] = useState(0)
  const [memory, setMemory] = useState<Seed | NoteTarget>()
  const [seeking, setSeeking] = useState(false)
  const [reminderTarget, setReminderTarget] = useState<HTMLDivElement | null>(null)
  const [collapsed, collapse] = useState(false)
  const [room, setRoom] = useState<Room>()
  const [title, setTitle] = useState('')
  const [notice, setNotice] = useState('')
  const [review, setReview] = useState<{ command: Send; data: Review; fromDraft?: boolean }>()
  const [confirming, setConfirm] = useState<{ message: string; action: () => void }>()
  const [hw, setHardware] = useState<DeviceState>({ status: 'offline', enabled: false, error: '' })
  const [preview, showPreview] = useState<string>()
  // A turn and the confirming press can arrive before React paints the next option.
  const pendingChoice = useRef<string | undefined>(undefined)
  function setPreview(id: string | undefined) {
    pendingChoice.current = id
    showPreview(id)
  }
  const [picker, setPicker] = useState<PickerSession>()
  const pickerInput = useRef<PickerInput>(null)
  const mail = useRef<MailControl>(null)
  const dialDraft = useRef<DialDraft>(null)
  const composing = useRef(false)
  const focusRoom = useRef<string | null>(null)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const lastToast = useRef(0)
  const actionRef = useRef<(a: Action) => void>(() => {})
  const [device] = useState(() => new Device((a) => actionRef.current(a), setHardware))
  const toast = (text: string) => {
    window.clearTimeout(lastToast.current)
    setNotice(text)
    lastToast.current = window.setTimeout(() => setNotice(''), 3800)
  }
  useEffect(() => {
    if (warning) toast(warning)
  }, [warning])
  useEffect(
    () =>
      window.companion.onWake(() => {
        if (!mail.current?.opened() && !document.querySelector('dialog[open]')) {
          setPanel((current) => (current === 'device' ? undefined : current))
          setWake((i) => i + 1)
        }
      }),
    [],
  )
  function open(next?: Panel, initial?: Seed | NoteTarget) {
    setPanel(next)
    setMemory(initial)
    setSerial((i) => i + 1)
  }
  function confirm(message: string, action: () => void) {
    setConfirm({ message, action })
  }
  useEffect(
    () => () => {
      device.dispose()
      window.clearTimeout(lastToast.current)
    },
    [device],
  )
  useLayoutEffect(() => device.setMapping(s.mapping), [s.mapping, device])
  useLayoutEffect(() => {
    if (picker && (picker.room !== s.room || picker.person !== s.person)) setPicker(undefined)
    if (!picker && focusRoom.current) {
      if (focusRoom.current === s.room) dialDraft.current?.focus()
      focusRoom.current = null
    }
  }, [picker, s.room, s.person])
  useLayoutEffect(() => {
    // A new input source must not confirm the previous source's selection.
    setPreview(undefined)
    if (!hw.enabled && !s.virtual) setPicker(undefined)
  }, [hw.enabled, s.virtual])
  useLayoutEffect(() => {
    setPreview(undefined)
    locate((old) => (old?.room === s.room ? old : undefined))
  }, [s.room, s.dial, s.mapping.join(',')])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        picker ||
        mail.current?.opened() ||
        composing.current ||
        e.isComposing ||
        e.keyCode === 229
      )
        return
      if (
        (e.ctrlKey || e.metaKey) &&
        e.shiftKey &&
        e.key.toLowerCase() === 'o' &&
        !document.querySelector('dialog[open]')
      ) {
        e.preventDefault()
        setResuming(true)
        return
      }
      if (
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === 'f' &&
        !document.querySelector('dialog[open]')
      ) {
        e.preventDefault()
        setSearching(true)
        return
      }
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) {
        if (preview) setPreview(undefined)
        else open()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [preview, picker])
  async function run(command: Command): Promise<Result> {
    try {
      const r = await window.companion.run(command)
      apply(r.state)
      if (r.error || r.message) toast((r.error || r.message)!)
      return r
    } catch {
      const error = '后台操作失败，请重新打开应用。'
      toast(error)
      return { state: s, error }
    }
  }
  async function submit(command: Send, fromDraft?: boolean) {
    if (busy || s.lines.at(-1)?.status === 'stream') return
    setBusy(true)
    const r = await run(command)
    setBusy(false)
    if (r.review) {
      setReview({ command, data: r.review, fromDraft })
      return
    }
    setReview(undefined)
    if (!r.error && r.sent) locate(undefined)
    if (!r.error && fromDraft && r.sent)
      setDrafts((old) => (old[command.room] === command.text ? { ...old, [command.room]: '' } : old))
  }
  function send(text: string, retry?: string, fromDraft?: boolean, branch?: string, inspect?: boolean) {
    return submit({ op: 'send', room: s.room, service: s.service, text, retry, branch, inspect }, fromDraft)
  }
  const options = s.dial === 'person' ? s.people : s.rooms
  const candidate = options.find((a) => a.id === preview)
  const caption = candidate && ('name' in candidate ? candidate.name : candidate.title)
  function select(op: 'room' | 'person', id: string) {
    if (panel !== 'device') open()
    setPreview(undefined)
    locate(undefined)
    if (s[op] !== id) void run({ op, id })
  }
  function action(a: Action) {
    if (
      room ||
      review ||
      confirming ||
      searching ||
      resuming ||
      seeking ||
      picker ||
      document.querySelector('dialog[open]')
    )
      return
    if (a === 'inbox') {
      if (busy) return
      setPreview(undefined)
      mail.current?.start()
      return
    }
    if (a === 'phrases' || a === 'resume') {
      if (busy) return
      const target = { person: s.person, room: s.room }
      setPreview(undefined)
      if (a === 'resume') setPicker({ ...target, kind: a })
      else {
        const before = dialDraft.current?.read()
        if (before) setPicker({ ...target, kind: a, before })
      }
      return
    }
    if (a === 'ask') {
      open()
      setWake((i) => i + 1)
      return
    }
    if (a === 'continue') void send('继续')
    if (a === 'stop') void run({ op: 'stop' })
    // Discard the old choice before a room change goes through IPC.
    if (a === 'new' || a === 'mode') setPreview(undefined)
    if (a === 'new') {
      if (panel !== 'device') open()
      void run({ op: 'new' })
    }
    if (a === 'memory') open(panel === 'memory' || panel === 'context' ? undefined : 'memory')
    if (a === 'mode') {
      if (panel !== 'device') open()
      void run({ op: 'mode', mode: s.mode === '陪伴' ? '编程' : '陪伴' })
    }
    if (a === 'prev' || a === 'next') {
      const current = pendingChoice.current ?? s[s.dial]
      const i = options.findIndex((item) => item.id === current)
      setPreview(options[(i + (a === 'prev' ? -1 : 1) + options.length) % options.length].id)
    }
    if (a === 'confirm') {
      const id = pendingChoice.current
      if (id && options.some((item) => item.id === id)) select(s.dial, id)
    }
  }
  actionRef.current = (a) => {
    if (composing.current && a !== 'stop') return
    if (mail.current?.opened()) {
      mail.current.input(a)
      return
    }
    if (picker) {
      if (picker.person !== s.person || picker.room !== s.room) return
      const dialogs = document.querySelectorAll('dialog[open]')
      if (dialogs.length !== 1 || !dialogs[0].querySelector('.dial-picker')) return
      if (a === 'stop') void run({ op: 'stop' })
      else pickerInput.current?.(a)
      return
    }
    if (!panel || panel === 'device') action(a)
    else if (a === 'stop') action('stop')
  }
  const deviceStatus = deviceLabel(hw, s.virtual)
  const changeMode = () => action('mode')
  return (
    <AppContext.Provider value={{ s, run, open, toast, confirm }}>
      <div className={'app' + (collapsed ? ' collapsed' : '') + (panel ? ' expanded' : '')}>
        <nav hidden={collapsed}>
          <div className="brand row">
            <div className="logo">
              <FishSimple weight="fill" />
            </div>
            {displayName}
          </div>
          <div className="navtitle row spread">
            我的角色
            <button title="添加角色" onClick={() => open('create')}>
              <Plus />
            </button>
          </div>
          <div className="persons">
            {s.people.map((a) => (
              <button
                key={a.id}
                onClick={() => (a.id === s.person ? open('person') : select('person', a.id))}
                className={'person ' + (s.person === a.id ? 'active' : '')}
                title={a.name}
              >
                <Seal p={a} />
                <span className="grow">
                  <strong className="clip">{a.name}</strong>
                  <small className="clip">{a.subtitle}</small>
                </span>
                {a.id === s.person && <Check weight="bold" />}
              </button>
            ))}
          </div>
          <hr />
          <div className="navtitle row spread">
            会话记录
            <span className="grow" />
            <button
              className="resume-trigger"
              title="打开续聊清单 (⌘ / Ctrl + Shift + O)"
              onClick={() => setResuming(true)}
            >
              续聊
            </button>
            <button title="搜索会话" onClick={() => setSearching(true)}>
              <MagnifyingGlass />
            </button>
            <button title="新建会话" onClick={() => action('new')}>
              <PencilSimpleLine />
            </button>
          </div>
          <div className="rooms grow">
            {s.rooms.map((c) => (
              <div className={'room row ' + (s.room === c.id ? 'current' : '')} key={c.id}>
                <button className="grow" title={c.title} onClick={() => select('room', c.id)}>
                  {c.pinned ? (
                    <PushPin weight="fill" color="var(--green)" aria-label="已置顶" />
                  ) : c.parent ? (
                    <GitBranch aria-label="源自其他会话" />
                  ) : (
                    <ChatCircle />
                  )}
                  <span className="clip">{c.title}</span>
                  {drafts[c.id]?.trim() && c.id !== s.room && <small className="draft-mark">草稿</small>}
                </button>
                <button
                  title="会话选项"
                  onClick={() => {
                    setRoom(c)
                    setTitle(c.title)
                  }}
                >
                  <DotsThree weight="bold" />
                </button>
              </div>
            ))}
          </div>
          <div className="navfoot">
            <SocialEntry target={reminderTarget} device={device} control={mail} />
            <button onClick={() => open('services')}>
              <SlidersHorizontal />
              模型服务
            </button>
            <button onClick={() => open('device')}>
              <Keyboard />
              SU7 设备
              <span className="grow" />
              <small className={deviceStatus === '未连接' ? '' : 'live'}>{deviceStatus}</small>
            </button>
          </div>
        </nav>
        <main
          className={s.appearances[p.id]?.backgroundUrl ? 'has-photo' : ''}
          onCompositionStartCapture={() => (composing.current = true)}
          onCompositionEndCapture={() => (composing.current = false)}
          onBlurCapture={() => (composing.current = false)}
        >
          {s.appearances[p.id]?.backgroundUrl && (
            <img alt="" className="wallpaper" draggable={false} src={s.appearances[p.id].backgroundUrl} />
          )}
          <header className="row">
            <button title="切换侧栏" onClick={() => collapse(!collapsed)}>
              <SidebarSimple />
            </button>
            <button className="who" title="角色设置" onClick={() => open('person')}>
              <span className="clip">{p.name}</span>
              <CaretDown />
            </button>
            <div className="modes row">
              <button aria-pressed={s.mode === '陪伴'} onClick={() => s.mode !== '陪伴' && changeMode()}>
                <ChatTeardropText />
                陪伴
              </button>
              <button aria-pressed={s.mode === '编程'} onClick={() => s.mode !== '编程' && changeMode()}>
                <Code />
                编程
              </button>
            </div>
            {!!s.lines.length && (
              <button className="seek-trigger" title="按日期或轮次定位" onClick={() => setSeeking(true)}>
                <CalendarDots />
                <span>定位</span>
              </button>
            )}
            <button className="memorybtn" title="长期记忆" onClick={() => action('memory')}>
              <BookBookmark />
              <span>记忆</span>
              {s.bond.candidates.length ? (
                <small className="pending" title="待确认记忆">
                  {s.bond.candidates.length}
                </small>
              ) : s.memories.length ? (
                <small>{s.memories.length}</small>
              ) : null}
            </button>
            {collapsed && (
              <button title={'SU7 设备 · ' + deviceStatus} onClick={() => open('device')}>
                <Keyboard />
              </button>
            )}
          </header>
          <div className="social-alerts" ref={setReminderTarget} />
          <CompanionBreak />
          {caption && (
            <div className="preview row">
              预选{s.dial === 'person' ? '角色' : '会话'}
              <strong className="clip">{caption}</strong>
              <button onClick={() => action('confirm')}>
                确认
                <ArrowRight />
              </button>
              <button title="取消预选" onClick={() => setPreview(undefined)}>
                <X />
              </button>
            </div>
          )}
          <Chat
            dialDraft={dialDraft}
            location={location?.room === s.room ? location : undefined}
            locate={locate}
            wake={wake}
            action={action}
            send={send}
            remember={(text, line) => open('memory', { text, line })}
            draft={drafts[s.room] || ''}
            setDraft={(text) => setDrafts((old) => ({ ...old, [s.room]: text }))}
          />
        </main>
        {panel && (
          <>
            <div className="scrim" onClick={() => open()} />
            <aside>
              <div className="row spread paneTitle">
                <h2>{titles[panel]}</h2>
                <button title="关闭面板" onClick={() => open()}>
                  <X />
                </button>
              </div>
              <div className="pane" key={serial + '-' + s.person}>
                {(panel === 'create' || panel === 'person') && <PersonPanel create={panel === 'create'} />}
                {(panel === 'services' || panel === 'add') && <Services add={panel === 'add'} />}
                {panel === 'archive' && (
                  <Suspense fallback={<small>正在读取备份设置…</small>}>
                    <ArchivePanel />
                  </Suspense>
                )}
                {(panel === 'memory' || panel === 'context') && (
                  <Suspense fallback={<small>正在读取记忆…</small>}>
                    <BondPanel
                      locate={(target) => {
                        open()
                        locate(target)
                      }}
                      write={(m) => {
                        const text =
                          (drafts[s.room]?.trim() ? drafts[s.room] + '\n\n' : '') +
                          '想接着聊聊这件事。\n' +
                          m.text +
                          '\n'
                        if (text.length > 100000) {
                          toast('草稿过长，请先缩短内容。')
                          return
                        }
                        setDrafts((old) => ({ ...old, [s.room]: text }))
                        open()
                        requestAnimationFrame(() =>
                          document.querySelector<HTMLTextAreaElement>('.composer textarea')?.focus(),
                        )
                      }}
                      preview={panel === 'context'}
                      initial={memory}
                      query={drafts[s.room] || ''}
                    />
                  </Suspense>
                )}
                {panel === 'device' && (
                  <Suspense fallback={<small>正在读取设备设置…</small>}>
                    <DevicePanel
                      device={device}
                      hw={hw}
                      preview={caption}
                      cancelPreview={() => setPreview(undefined)}
                    />
                  </Suspense>
                )}
              </div>
            </aside>
          </>
        )}
        {picker && picker.room === s.room && picker.person === s.person && (
          <Suspense fallback={null}>
            <DialPicker
              session={picker}
              device={device}
              control={pickerInput}
              close={() => {
                if (!panel) focusRoom.current = s.room
                setPicker(undefined)
              }}
              jump={(target) => {
                focusRoom.current = target.room
                open()
                locate(target)
                setPicker(undefined)
              }}
              insert={(before, text) => {
                const draft = dialDraft.current
                if (!draft) return '输入框不可用，请重新打开。'
                const problem = draft.insert(before, text)
                if (problem) return problem
                open()
                setPicker(undefined)
              }}
            />
          </Suspense>
        )}
        {seeking && (
          <Seek
            key={s.room}
            close={() => setSeeking(false)}
            locate={(target) => {
              open()
              locate(target)
            }}
          />
        )}
        {resuming && (
          <Suspense fallback={null}>
            <Resume
              key={s.person}
              drafts={drafts}
              close={() => setResuming(false)}
              locate={(target, draft) => {
                open()
                locate(target)
                setResuming(false)
                if (draft !== undefined) {
                  setDrafts((old) => ({ ...old, [target.room]: draft }))
                  requestAnimationFrame(() =>
                    document
                      .querySelector<HTMLTextAreaElement>('.composer textarea')
                      ?.focus({ preventScroll: true }),
                  )
                }
              }}
            />
          </Suspense>
        )}
        {searching && (
          <Search
            close={() => setSearching(false)}
            locate={(target) => {
              open()
              locate(target)
            }}
          />
        )}
        {room && (
          <Modal title="管理会话" close={() => setRoom(undefined)}>
            <label>
              会话名称
              <input autoFocus value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} />
            </label>
            <button
              className="pin-room"
              onClick={async () => {
                const result = await run({ op: 'pin', id: room.id, value: !room.pinned })
                if (!result.error) setRoom(undefined)
              }}
            >
              <PushPin weight={room.pinned ? 'fill' : 'regular'} />
              {room.pinned ? '取消置顶' : '置顶会话'}
            </button>
            <div className="row spread">
              <button
                className="danger"
                onClick={() =>
                  confirm('删除这段会话及全部消息？已保存的记忆和其他会话中的副本会保留。', () => {
                    setRoom(undefined)
                    void run({ op: 'deleteRoom', id: room.id }).then((result) => {
                      if (!result.error)
                        setDrafts((prev) => {
                          const next = { ...prev }
                          delete next[room.id]
                          return next
                        })
                    })
                  })
                }
              >
                <Trash />
                删除会话
              </button>
              <button
                className="primary"
                disabled={!title.trim()}
                onClick={() => {
                  setRoom(undefined)
                  void run({ op: 'rename', id: room.id, title })
                }}
              >
                保存名称
              </button>
            </div>
          </Modal>
        )}
        {confirming && (
          <Modal title="请确认" close={() => setConfirm(undefined)}>
            <p>{confirming.message}</p>
            <div className="row end">
              <button autoFocus onClick={() => setConfirm(undefined)}>
                取消
              </button>
              <button
                className="primary"
                onClick={() => {
                  setConfirm(undefined)
                  confirming.action()
                }}
              >
                确认
              </button>
            </div>
          </Modal>
        )}
        {review && (
          <Share
            key={review.data.token}
            review={review.data}
            previous={review.command.consent?.choice}
            close={() => setReview(undefined)}
            busy={busy}
            accept={(consent) => void submit({ ...review.command, consent }, review.fromDraft)}
          />
        )}
        {notice && (
          <div className="toast" role="status">
            {notice}
          </div>
        )}
      </div>
    </AppContext.Provider>
  )
}
createRoot(document.getElementById('root')!).render(<Root />)

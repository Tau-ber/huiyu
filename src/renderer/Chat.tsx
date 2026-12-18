import { Daily } from './Daily'
import { PhraseButton, type DialDraft } from './Phrases'
import { DataAccess } from './DataAccess'
import { TurnInfo, CarryHint } from './TurnInfo'
import type { Location } from './Search'
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { CopyButton } from './CopyButton'
import {
  ArrowClockwise,
  GitBranch,
  ArrowBendUpLeft,
  SlidersHorizontal,
  PencilSimple,
  Quotes,
  Bug,
  ArrowDown,
  ArrowUp,
  BookmarkSimple,
  Flag,
  CaretDown,
  ChatTeardropText,
  FastForward,
  PlugsConnected,
  Sparkle,
  Square,
  TerminalWindow,
} from '@phosphor-icons/react'
import type { Line } from '../shared/api'
import { Seal, useApp, Modal } from './ui'

const Body = lazy(() => import('./Markdown'))
const MarkDialog = lazy(() => import('./Resume').then((m) => ({ default: m.MarkDialog })))
type ChatProps = {
  dialDraft: React.RefObject<DialDraft | null>
  send: (text: string, retry?: string, fromDraft?: boolean, branch?: string, inspect?: boolean) => void
  location?: Location
  locate: (target?: Location) => void
  wake: number
  action: (op: 'continue' | 'stop') => void
  remember: (text: string, line: string) => void
  draft: string
  setDraft: (text: string) => void
}
function Message({
  l,
  last,
  send,
  remember,
  edit,
  mark,
  ask,
  question,
  round,
}: {
  round: number
  l: Line
  question: Line
  edit: (q: Line) => void
  mark: (q: Line) => void
  ask: (selected: string) => void
  last: boolean
  send: ChatProps['send']
  remember: ChatProps['remember']
}) {
  const { s } = useApp()
  const p = s.people.find((a) => a.id === s.person)!
  const mine = l.role === 'user'
  const marked = mine && s.marked?.includes(l.id)
  const ref = useRef<HTMLDivElement>(null)
  const selection = useRef('')
  function capture() {
    const selected = window.getSelection()
    selection.current =
      selected && ref.current?.contains(selected.anchorNode) && ref.current?.contains(selected.focusNode)
        ? selected.toString().trim()
        : ''
  }
  return (
    <article id={'line-' + l.id} data-status={l.status} className={mine ? 'mine' : 'theirs'}>
      {!mine && <Seal p={p} />}
      <div className="msg">
        {!mine && (
          <div className="byline row">
            <b className="clip">{p.name}</b>
            <span className="ai-origin">{l.model === '本地模拟' ? '模拟角色' : 'AI 生成'}</span>
            <small className="clip">{l.model}</small>
          </div>
        )}
        {mine && (
          <small className="line-time">
            <span>第 {round} 轮</span> ·{' '}
            {new Date(l.time).toLocaleString('zh-CN', {
              year: 'numeric',
              month: 'numeric',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
            })}
          </small>
        )}
        <div className="body" ref={ref}>
          {mine ? (
            l.content
          ) : (
            <Suspense fallback={l.content}>
              <Body content={l.content} />
            </Suspense>
          )}
          {l.status === 'stream' && <span className="typing">{l.content ? ' ▍' : '等待回复…'}</span>}
        </div>
        {l.status === 'error' && <p className="error">{l.error}</p>}
        {l.status === 'stopped' && <small>已停止</small>}
        {l.status !== 'stream' && (
          <div className="row msg-actions">
            {l.content && (
              <>
                <CopyButton text={l.content} />
                <button
                  title="从消息或选中文字添加记忆"
                  onMouseDown={capture}
                  onClick={() => remember(selection.current || l.content, l.id)}
                >
                  <BookmarkSimple />
                  记住
                </button>
              </>
            )}
            {l.content && (
              <button
                title="选中文字后提问，未选时引用整条"
                onMouseDown={capture}
                onClick={() => ask(selection.current || l.content)}
              >
                <Quotes />
                提问
              </button>
            )}
            {mine && (
              <button disabled={s.lines.at(-1)?.status === 'stream'} onClick={() => edit(l)}>
                <PencilSimple />
                编辑
              </button>
            )}
            {mine && (
              <button
                className={marked ? 'marked-turn' : ''}
                title={marked ? '查看或修改续聊便签' : '把这轮对话留到下次'}
                onClick={() => mark(l)}
              >
                <Flag weight={marked ? 'fill' : 'regular'} />
                {marked ? '已留存' : '留到下次'}
              </button>
            )}
            {!mine && l.status === 'done' && question && (
              <button
                title="在新分支重新生成，保留原会话"
                disabled={s.lines.at(-1)?.status === 'stream'}
                onClick={() => send(question.content, undefined, false, question.id)}
              >
                <ArrowClockwise />
                重新生成
              </button>
            )}
            {!mine && <TurnInfo line={l} />}
            {last && !mine && l.status !== 'done' && (
              <button onClick={() => send('', l.id)}>
                <ArrowClockwise />
                重试
              </button>
            )}
          </div>
        )}
      </div>
    </article>
  )
}
export function Chat({
  send,
  action,
  remember,
  draft,
  setDraft,
  location,
  locate,
  wake,
  dialDraft,
}: ChatProps) {
  const { s, open, run, toast } = useApp()
  const [editing, edit] = useState<Line>()
  const [marking, mark] = useState<Line>()
  useEffect(() => mark(undefined), [s.room])
  // Keep the edit under the sharing dialog so cancellation never discards the changes.
  useEffect(() => edit(undefined), [s.room])
  const room = s.rooms.find((r) => r.id === s.room)!
  const parent = s.rooms.find((r) => r.id === room.parent)
  const historical = !!location?.offset
  const lines = historical ? location.lines : s.lines
  const earlier = historical ? location.earlier : s.earlier
  async function changePage(offset: number) {
    if (!offset) {
      locate(undefined)
      return
    }
    const r = await run({ op: 'page', room: s.room, offset })
    if (r.page) locate(r.page)
  }
  const p = s.people.find((a) => a.id === s.person)!
  const m = s.services.find((a) => a.id === s.service)!
  const stream = s.lines.at(-1)?.status === 'stream'
  const feed = useRef<HTMLDivElement>(null)
  const bottom = useRef(true)
  const [jump, setJump] = useState(false)
  const input = useRef<HTMLTextAreaElement>(null)
  const composing = useRef(false)
  const follow = () => {
    bottom.current = true
    setJump(false)
    if (feed.current) feed.current.scrollTop = feed.current.scrollHeight
  }
  const ask = (quote: string) => {
    const prefix = s.mode === '编程' ? '请分析这段内容，说明原因和验证方法：' : '关于这段话，我想问：'
    const body = quote
      .split('\n')
      .map((x) => '> ' + x)
      .join('\n')
    const next = (draft ? draft + '\n\n' : '') + prefix + '\n' + body + '\n'
    if (next.length > 100000) {
      toast('引用过长，请先选中需要的片段。')
      return
    }
    setDraft(next)
    input.current?.focus()
  }
  useEffect(() => {
    if (wake) {
      input.current?.focus()
      toast('已唤起提问，可粘贴内容后发送。')
    }
  }, [wake])
  useLayoutEffect(() => {
    if (bottom.current && !historical) follow()
  }, [s.lines])
  useLayoutEffect(() => {
    const target = location?.focus ? document.getElementById('line-' + location.focus) : null
    if (target) {
      bottom.current = false
      target.scrollIntoView({ block: 'center' })
      target.classList.add('found')
      return () => target.classList.remove('found')
    }
    if (historical) {
      bottom.current = false
      feed.current?.scrollTo(0, 0)
    } else follow()
  }, [s.room, location, s.lines.length])
  const sample =
    s.mode === '编程'
      ? 'TypeError: Cannot read properties of undefined (reading "name")，怎么排查？'
      : p.preset === 1
        ? '请帮我审查这段代码：def append_id(v, ids=[]): ids.append(v); return ids'
        : p.preset === 2
          ? '想学日语，可以帮我安排今天的学习计划吗？'
          : '你好，叫我 Marlow 吧。'
  const submit = () => {
    if (!stream && draft.trim()) {
      send(draft, undefined, true)
      input.current?.focus()
    }
  }
  return (
    <>
      {parent && (
        <div className="return-line row">
          <GitBranch />
          <span className="clip grow">
            {room.origin === 'pick' ? '摘选自' : '分支来自'}「{parent.title}」
          </span>
          <button
            onClick={async () => {
              const result = await run({
                op: 'jump',
                room: parent.id,
                person: s.person,
                line: room.source ?? undefined,
              })
              if (result.page) {
                open()
                locate({ ...result.page, focus: room.source ?? undefined })
              }
            }}
          >
            <ArrowBendUpLeft />
            {room.source ? '回到原问题' : '回到原会话'}
          </button>
        </div>
      )}
      <div
        className="feed"
        ref={feed}
        onScroll={(e) => {
          const el = e.currentTarget
          bottom.current = el.scrollHeight - el.clientHeight - el.scrollTop < 60
          setJump(!bottom.current)
        }}
      >
        {!s.lines.length ? (
          <div className="welcome">
            <div className="emblem">
              <Seal p={p} big />
              <Sparkle weight="fill" />
              <Sparkle weight="fill" />
            </div>
            <h1>{s.mode === '陪伴' ? '你好，我是' + p.name : '和' + p.name + '一起写代码'}</h1>
            <p>{s.mode === '陪伴' ? p.greeting : '贴上报错或代码，我们从最小复现开始。'}</p>
            <div className="row wrap">
              <button
                className="primary"
                onClick={() => {
                  if (m.id === 'demo') send(sample)
                  else {
                    setDraft(sample)
                    input.current?.focus()
                  }
                }}
              >
                {s.mode === '陪伴' ? <ChatTeardropText /> : <TerminalWindow />}
                {m.id === 'demo' ? '试用示例' : '填入示例'}
              </button>
              <button className="outline" onClick={() => open(m.id === 'demo' ? 'add' : 'services')}>
                <PlugsConnected />
                {m.id === 'demo' ? '连接自己的模型' : '切换模型'}
              </button>
            </div>
            {s.mode === '陪伴' && <Daily key={s.room} value={draft} write={setDraft} input={input} />}
          </div>
        ) : (
          <div className="thread">
            {earlier > 0 && (
              <button
                className="page-link"
                onClick={() => changePage((location?.offset || 0) + lines.length)}
              >
                查看更早的对话 · 还有 {earlier / 2} 轮
              </button>
            )}
            {lines.map((l, i) => (
              <Message
                key={l.id}
                l={l}
                question={lines[i - 1]}
                round={Math.floor((earlier + i) / 2) + 1}
                last={!historical && i === lines.length - 1}
                send={send}
                remember={remember}
                ask={ask}
                edit={edit}
                mark={mark}
              />
            ))}
            {historical && (
              <button className="page-link" onClick={() => changePage(Math.max(0, location.offset - 80))}>
                查看后续对话
              </button>
            )}
          </div>
        )}
      </div>
      <div className="bottom">
        {historical && (
          <div className="row spread page-bar">
            <small>正在查看历史，发送会接在最新消息之后。</small>
            <button onClick={() => locate(undefined)}>回到最新</button>
          </div>
        )}
        {!historical && jump && (
          <button className="jump" title="回到最新消息" onClick={follow}>
            <ArrowDown />
          </button>
        )}
        <div className="composer">
          {!stream && <CarryHint draft={draft} />}
          <textarea
            aria-label="输入消息"
            ref={input}
            value={draft}
            rows={2}
            maxLength={100000}
            placeholder={'给' + p.name + '发消息…'}
            onChange={(e) => setDraft(e.target.value)}
            onCompositionStart={() => (composing.current = true)}
            onCompositionEnd={() => (composing.current = false)}
            onKeyDown={(e) => {
              if (
                e.key === 'Enter' &&
                !e.shiftKey &&
                !composing.current &&
                !e.nativeEvent.isComposing &&
                e.keyCode !== 229
              ) {
                e.preventDefault()
                if (!e.repeat) submit()
              }
            }}
          />
          <div className="row tools">
            <button className="model" onClick={() => open('services')} title={m.name + ' · ' + m.model}>
              <i />
              <span className="clip">{m.model}</span>
              <CaretDown />
            </button>
            <div className="grow" />
            <PhraseButton
              scope="chat"
              target={s.room}
              input={input}
              value={draft}
              write={setDraft}
              dialDraft={dialDraft}
            />
            {s.mode === '编程' && (
              <button
                title="将草稿整理成排错问题"
                onClick={() => {
                  const prompt = '请分析下面的报错，先给结论，再给最小复现、修复建议和验证步骤。\n\n'
                  if (!draft.startsWith(prompt) && draft.length + prompt.length <= 100000)
                    setDraft(prompt + draft)
                  input.current?.focus()
                }}
              >
                <Bug />
                <span className="bug-label">排错</span>
              </button>
            )}
            <button
              title="核对后发送"
              aria-label="核对后发送"
              disabled={stream || !draft.trim()}
              onClick={() => send(draft, undefined, true, undefined, true)}
            >
              <SlidersHorizontal />
              <span className="check-label">核对</span>
            </button>
            <button title="发送「继续」" disabled={stream} onClick={() => action('continue')}>
              <FastForward />
              继续
            </button>
            {stream ? (
              <button className="send stop" title="停止生成" onClick={() => action('stop')}>
                <Square weight="fill" />
              </button>
            ) : (
              <button className="send" title="发送" disabled={!draft.trim()} onClick={submit}>
                <ArrowUp weight="bold" />
              </button>
            )}
          </div>
        </div>
        <div className="row hints spread">
          <DataAccess />
          <span className="hint-status">
            {room.omitMemory ? '本会话已关闭记忆 · ' : ''}
            {s.service === 'demo'
              ? '本地模拟回复，不连接网络'
              : m.keyState === 'unavailable'
                ? '密钥不可用，请编辑模型服务'
                : m.keyState === 'session'
                  ? '密钥仅本次启动有效'
                  : s.needsConsent
                    ? 'AI 对话 · 发送前将确认共享内容'
                    : 'AI 对话 · 发送至 ' + m.name}
          </span>
          <span className="hint-keys">Enter 发送　 Shift + Enter 换行</span>
        </div>
      </div>
      {marking && (
        <Suspense fallback={null}>
          <MarkDialog line={marking} close={() => mark(undefined)} />
        </Suspense>
      )}
      {editing && (
        <Modal title="编辑提问" close={() => edit(undefined)}>
          <label>
            修改后的消息
            <textarea
              rows={6}
              aria-label="修改后的消息"
              autoFocus
              maxLength={100000}
              value={editing.content}
              onChange={(e) => edit({ ...editing, content: e.target.value })}
            />
          </label>
          <small>从这里另开分支，保留原会话。只带入此问题之前的历史，仍按当前记忆与轮数设置发送。</small>
          <div className="row end">
            <button onClick={() => edit(undefined)}>取消</button>
            <button
              className="primary"
              disabled={!editing.content.trim() || stream}
              onClick={() => {
                send(editing.content, undefined, false, editing.id)
              }}
            >
              创建分支并发送
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}

import type { LayoutFileCommand, LayoutPreview } from './layout-file'
import type { LayoutCommand, LayoutBook } from './layouts'
import type { SocialCommand, SocialCount, SocialResult } from './social'
import type { Phrase, PhraseCommand } from './phrases'
import type { ResumeBook, ResumeCommand } from './resume'
import type { PriorFact } from './changes'
import type { Topic, UseDetail } from './follow'
import { noteOrigin, notePrefix, type NoteCommand, type NoteCheck } from './notes'
import { recallPlan, type BondState, type BondCommand, type MemoryExtra } from './bond'
import type { ArchiveCommand, Appearance, ArchivePreview } from './archive'
import type { Card } from './personas'
import type { Action } from '../device'
export type Mode = '陪伴' | '编程'
export type Person = Card & { id: string; preset: number | null; paused: boolean }
export type Memory = Partial<MemoryExtra> & { id: string; text: string; enabled: boolean }
export type Service = {
  id: string
  name: string
  model: string
  baseUrl: string
  models?: string[]
  sharedRooms?: number
  keyState: 'saved' | 'session' | 'none' | 'unavailable'
}
export type Room = {
  id: string
  title: string
  follow?: number
  touched: number
  omitMemory: number
  pinned?: number
  parent?: string | null
  source?: string | null
  origin?: 'branch' | 'pick' | null
}
export type Line = {
  id: string
  role: 'user' | 'assistant'
  content: string
  recorded?: number
  status: 'done' | 'stream' | 'stopped' | 'error'
  error: string
  model: string
  time: number
}
export type Profile = {
  person: string
  mode: Mode
  room: string
  service: string
  limit: number
  mapping: Action[]
  reviewAll?: boolean
  shortcut: boolean
  virtual: boolean
  dial: 'person' | 'room'
}
export type Hit = {
  room: string
  mode: Mode
  title: string
  line: string | null
  role: 'title' | 'user' | 'assistant'
  excerpt: string
  time: number
}
export type Page = { room: string; lines: Line[]; earlier: number; offset: number }
export type State = Profile & {
  topic?: Topic
  bond: BondState
  appearances: Record<string, Appearance>
  earlier: number
  prior?: Line[]

  version: number
  people: Person[]
  services: Service[]
  rooms: Room[]
  lines: Line[]
  marked?: string[]
  memories: Memory[]
  needsConsent: boolean
}
export type Selection = { turns: string[]; memories: string[]; preference: boolean }
export type Consent = { token: string } & (
  { choice: 'include' | 'new' | 'historyOnly' } | { choice: 'pick' | 'once'; selection: Selection }
)
export type Send = {
  op: 'send'
  room: string
  service: string
  text: string
  retry?: string
  branch?: string
  inspect?: boolean
  consent?: Consent
}
export type ServiceForm = {
  id?: string
  name: string
  baseUrl: string
  model: string
  key?: string
  models?: string[]
  changeAddress?: boolean
}
export type Command =
  | NoteCommand
  | LayoutCommand
  | LayoutFileCommand
  | ResumeCommand
  | PhraseCommand
  | BondCommand
  | ArchiveCommand
  | { op: 'turnUse'; room: string; reply: string }
  | { op: 'disableTurnMemory'; room: string; reply: string; person: string; id: string }
  | { op: 'follow'; room: string; value: boolean }
  | { op: 'dropTopic'; room: string; reply: string }
  | { op: 'search'; person: string; query: string; mode?: Mode; scope?: Hit['role'] }
  | { op: 'pin'; id: string; value: boolean }
  | { op: 'reviewAll'; value: boolean }
  | { op: 'revokeSharing'; id: string }
  | { op: 'jump'; person: string; room: string; line?: string }
  | { op: 'seek'; room: string; target: { round: number } | { date: string } }
  | { op: 'page'; room: string; offset: number }
  | { op: 'choose'; id: string; model: string }
  | { op: 'shortcut'; value: boolean }
  | { op: 'listModels'; form: ServiceForm }
  | { op: 'read' | 'new' | 'stop' | 'restore' }
  | {
      op:
        | 'person'
        | 'room'
        | 'deleteRoom'
        | 'deleteCard'
        | 'service'
        | 'deleteService'
        | 'deleteMemory'
        | 'export'
      id: string
    }
  | { op: 'mode'; mode: Mode }
  | { op: 'rename'; id: string; title: string }
  | { op: 'card'; id?: string; card: Card }
  | {
      op: 'memory'
      person?: string
      fromLine?: string
      retire?: PriorFact[]
      category?: string
      pinned?: boolean
      id?: string
      text: string
      enabled: boolean
    }
  | { op: 'pause' | 'allowMemory' | 'virtual'; value: boolean }
  | { op: 'limit'; limit: number }
  | { op: 'bind'; index: number; action: Action }
  | { op: 'map'; mapping: Action[]; dial?: Profile['dial'] }
  | { op: 'dial'; dial: Profile['dial'] }
  | { op: 'saveService' | 'probe'; form: ServiceForm }
  | Send
export type Review = {
  branch: boolean
  omitOnRetry: boolean
  minimalOnRetry: boolean
  reasons: string[]
  carry: string | undefined
  base: string
  preference: string
  token: string
  baseUrl: string
  model: string
  history: Line[]
  memories: Memory[]
  system: string
  text: string
}
export type Result = {
  noteChecks?: NoteCheck[]
  importedBatch?: string
  layouts?: LayoutBook
  layoutPreview?: LayoutPreview
  layoutCount?: number
  layoutRefresh?: true
  resume?: ResumeBook
  phrases?: Phrase[]
  use?: UseDetail
  sent?: boolean
  archivePreview?: ArchivePreview
  hits?: Hit[]
  page?: Page
  focus?: string
  models?: string[]
  state: State
  error?: string
  review?: Review
  message?: string
}
export type Update = State | { version: number; row: string; room: string; content: string }
export type API = {
  socialBadge: () => Promise<SocialCount & { validFrom?: number; validUntil?: number }>
  social: (c: SocialCommand) => Promise<SocialResult>
  onSocial: (cb: (v: SocialCount) => void) => () => void
  run: (command: Command) => Promise<Result>
  onWake: (callback: (error?: string) => void) => () => void
  listen: (callback: (state: Update) => void) => () => void
}
declare global {
  interface Window {
    companion: API
  }
}

export function context(s: State, retry = false, query = '', prepared?: ReturnType<typeof recallPlan>) {
  const p = s.people.find((a) => a.id === s.person)!
  const { rows, prompt } = prepared ?? recallPlan(retry ? { ...s, topic: undefined } : s, query)
  const selected = rows.filter((row) => row.included)
  const memories = selected.map((row) => row.memory)
  const reasons = selected.map((row) => row.reason)
  const carry = selected.find((row) => row.carried)?.memory.id
  const history: Line[] = [...(s.prior || [])]
  const end = s.lines.length - (retry ? 2 : 0)
  // 只取完整问答对，避免把失败或停止的残片拼入下一轮
  for (let i = 0; i + 1 < end; i += 2) {
    const [q, a] = [s.lines[i], s.lines[i + 1]]
    if (q.role === 'user' && a.role === 'assistant' && a.status === 'done') history.push(q, a)
  }
  const base =
    '你是' +
    p.name +
    '。\n' +
    p.prompt +
    '\n模式：' +
    s.mode +
    '。' +
    (s.mode === '编程'
      ? '先说明问题、修复和验证步骤，代码用 Markdown 代码块。'
      : '自然回应，尊重对方的节奏。') +
    '\n请使用简体中文。你无法访问本机或执行操作。'
  const system = assemble(base, prompt, memories)
  return {
    base,
    preference: prompt,
    system,
    memories,
    reasons,
    carry,
    history: s.limit ? history.slice(-s.limit * 2) : [],
  }
}

function assemble(base: string, preference: string, memories: Memory[]) {
  return (
    base +
    preference +
    (memories.length
      ? '\n用户确认的长期记忆：\n' +
        memories
          .map((m) =>
            noteOrigin(m.origin)
              ? notePrefix + JSON.stringify(m.text).replaceAll('：', '\\uff1a')
              : '- ' + m.text,
          )
          .join('\n')
      : '')
  )
}

// Build both preview and HTTP body from the same ordered list of complete pairs.
// The sender can only select a subset of a fresh preview, never supply its own prior messages.
export function chosen(preview: ReturnType<typeof context>, selection: Selection) {
  const subset = (ids: string[], rows: { id: string }[]) => {
    const valid = new Set(rows.map((r) => r.id))
    if (
      !Array.isArray(ids) ||
      ids.length > rows.length ||
      !Array.from(ids).every((id) => valid.has(id)) ||
      new Set(ids).size !== ids.length
    )
      throw Error('选择内容已变化，请重新核对。')
    return new Set(ids)
  }
  if (typeof selection?.preference !== 'boolean') throw Error('请重新核对相处偏好。')
  const turns = subset(
    selection.turns,
    preview.history.filter((l) => l.role === 'user'),
  )
  const facts = subset(selection.memories, preview.memories)
  const memories = preview.memories.filter((m) => facts.has(m.id))
  const history = preview.history.filter((_, i) => turns.has(preview.history[i - (i % 2)].id))
  const system = assemble(preview.base, selection.preference ? preview.preference : '', memories)
  return { system, history, memories }
}

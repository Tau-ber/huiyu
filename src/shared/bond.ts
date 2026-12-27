import type { PriorFact } from './changes'
import type { Memory, State, Mode } from './api'

export const categories = ['称呼', '喜好', '目标', '习惯', '工作与学习', '共同经历', '其他']
export const stages = ['自动', '初见', '渐渐熟悉', '默契搭档', '老朋友']

export type MemoryExtra = {
  category: string
  pinned: boolean
  updated: number
  origin: string
  importBatch?: import('./notes').Batch
  source?: {
    line: string
    room: string
    title: string
    mode: Mode
    time: number
    role: 'user' | 'assistant'
  }
}
export type Candidate = {
  id: string
  line: string
  text: string
  category: string
  created: number
  source: string
  room: string
}
export type BondSettings = {
  warmth: number
  detail: number
  initiative: number
  relationship: string
  shareRelationship: boolean
  selective: boolean
  nameOnDemand?: boolean
  pinOnDemand?: boolean
  maxRecall: number
  suggestions: boolean
}
export type BondState = {
  settings: BondSettings
  candidates: Candidate[]
  relationship: string
  conversations: number
  days: number
  firstAt: number
}
export type BondCommand = { op: 'bond'; person: string } & (
  | { action: 'settings'; patch: Partial<BondSettings> }
  | { action: 'dismiss'; id: string }
  | { action: 'confirm'; retire?: PriorFact[]; id: string; text: string; category: string; pinned: boolean }
)

export const defaultSettings: BondSettings = {
  warmth: 3,
  detail: 3,
  initiative: 3,
  relationship: '自动',
  shareRelationship: false,
  selective: false,
  maxRecall: 4,
  suggestions: true,
}

export function validateSettings(raw: unknown): BondSettings {
  const s = raw as BondSettings
  if (
    !s ||
    typeof s !== 'object' ||
    Array.isArray(s) ||
    Object.keys(s).some(
      (k) => !Object.hasOwn(defaultSettings, k) && k !== 'nameOnDemand' && k !== 'pinOnDemand',
    ) ||
    ('nameOnDemand' in s && typeof s.nameOnDemand !== 'boolean') ||
    ('pinOnDemand' in s && typeof s.pinOnDemand !== 'boolean') ||
    ![s.warmth, s.detail, s.initiative].every((v) => Number.isInteger(v) && v >= 1 && v <= 5) ||
    !Number.isInteger(s.maxRecall) ||
    s.maxRecall < 1 ||
    s.maxRecall > 12 ||
    !stages.includes(s.relationship) ||
    ![s.shareRelationship, s.selective, s.suggestions].every((v) => typeof v === 'boolean')
  )
    throw Error('相处设置无效，请检查选项。')
  const { nameOnDemand, pinOnDemand, ...base } = s
  return { ...base, ...(nameOnDemand ? { nameOnDemand } : {}), ...(pinOnDemand ? { pinOnDemand } : {}) }
}

export function guessCategory(text: string): string {
  if (/一起|我们曾|我们完成|共同|咱们|上次和你/.test(text)) return '共同经历'
  if (/叫我|我叫|称呼我|我的名字|我的昵称/.test(text)) return '称呼'
  if (/目标|计划|打算|想学|希望能|准备参加/.test(text)) return '目标'
  if (/喜欢|偏爱|偏好|爱吃|讨厌|不爱|不吃/.test(text)) return '喜好'
  if (/习惯|每天|每周|通常|总是/.test(text)) return '习惯'
  if (/工作|上班|在学|专业|项目|开发|编程|工程师|程序员|学生|老师/.test(text)) return '工作与学习'
  return '其他'
}

export function stageFor(days: number, rounds: number, milestones: number) {
  if (days >= 14 && milestones >= 2) return stages[4]
  if (days >= 4 || (rounds >= 5 && milestones > 0)) return stages[3]
  if (days >= 2 || rounds >= 3 || milestones > 0) return stages[2]
  return stages[1]
}

export const traits = {
  warmth: { label: '语气', levels: ['冷静克制', '稍显克制', '按人设', '温暖自然', '温暖俏皮'] },
  detail: { label: '篇幅', levels: ['只讲重点', '简明扼要', '按人设', '多举例子', '详细分步'] },
  initiative: { label: '引导', levels: ['不主动追问', '少追问', '按人设', '适当追问', '主动建议下一步'] },
}
export type Trait = keyof typeof traits

export function tone(settings: BondSettings, relationship: string) {
  const hints = (Object.keys(traits) as Trait[])
    .filter((k) => settings[k] !== 3)
    .map((k) => traits[k].label + '偏好为' + traits[k].levels[settings[k] - 1])
  if (settings.shareRelationship) hints.push('相处阶段为' + relationship)
  if (!hints.length) return ''
  return '\n相处偏好：' + hints.join('，') + '。尊重用户的节奏与边界，不虚构共同经历。'
}

// Match adjacent words locally, retaining one decision path for UI and transport.
import { decisions } from './recall'
import { withTopic, type Explained } from './follow'

export function recallPlan(s: State, query: string) {
  const owner = s.people.find((p) => p.id === s.person)
  const room = s.rooms.find((r) => r.id === s.room)
  const blocked =
    !owner || !room
      ? '会话不可用'
      : owner.paused
        ? '角色记忆已暂停'
        : room.omitMemory
          ? '此会话未启用记忆'
          : ''
  return {
    rows: withTopic(s, query, decisions(s.memories, s.bond.settings, query, blocked, guessCategory)),
    prompt: blocked ? '' : tone(s.bond.settings, s.bond.relationship),
  }
}

export function explainRecall(s: State, query = ''): Explained[] {
  return recallPlan(s, query).rows
}

export function recall(s: State, query = ''): { memories: Memory[]; prompt: string } {
  const { rows, prompt } = recallPlan(s, query)
  return { memories: rows.filter((row) => row.included).map((row) => row.memory), prompt }
}

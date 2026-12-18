import type { Message } from '../main/transport'
import { demoReply } from './demo'
import { defaultSettings, tone, type Trait, type BondSettings } from './bond'

export type Voice = Pick<BondSettings, Trait>
export const voices: Record<string, Voice> = {
  耐心倾听: { warmth: 4, detail: 2, initiative: 1 },
  简短直接: { warmth: 2, detail: 1, initiative: 2 },
  分步指导: { warmth: 3, detail: 5, initiative: 5 },
}
export const exercises = [
  { label: '下班以后', text: '今天加班到十点，有点累。', mode: '陪伴' },
  { label: '学习计划', text: '我想学日语。', mode: '陪伴' },
  { label: '代码排错', text: 'JS 里 [10, 2].sort() 怎么还是原样？', mode: '编程' },
] as const

// No access to the conversation, service, user memory or persistence. Only
// fixed scenarios and the current sliders go into the local rule simulator.
export function audition(
  name: string,
  voice: Voice,
  example: (typeof exercises)[number],
  replies: string[],
) {
  const { warmth, detail, initiative } = voice
  const preference = tone({ ...defaultSettings, warmth, detail, initiative }, '')
  const messages: Message[] = [
    {
      role: 'system',
      content:
        '你是' +
        name +
        '。\n模式：' +
        example.mode +
        '。\n请使用简体中文。你无法访问本机或执行操作。' +
        preference,
    },
  ]
  return [example.text, ...replies].map((text) => {
    messages.push({ role: 'user', content: text })
    const answer = demoReply(messages)
    messages.push({ role: 'assistant', content: answer })
    return { text, answer }
  })
}

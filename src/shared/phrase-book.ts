import type { Mode } from './api'
import type { Phrase, PhraseScope } from './phrases'

type Sample = Pick<Phrase, 'title' | 'text'>
const chat: Sample[] = [
  { title: '帮我理一理', text: '我想把事情说一遍。请先听我讲，等我说完再帮我理清头绪。' },
  { title: '拆成小步', text: '把这件事拆成几个小步骤，先给我一个今天花十分钟就能做完的动作。' },
  { title: '陪我复习', text: '陪我复习一下刚才的内容吧。一次只问一个问题，等我回答后再给提示。' },
  { title: '换个角度', text: '如果换个角度看这件事，我可能忽略了什么？' },
]
const coding: Sample[] = [
  {
    title: '检查边界',
    text: '帮我检查这段代码的边界条件。请给出能触发问题的最小输入、预期结果和实际结果。',
  },
  { title: '读懂报错', text: '请从调用栈里找出第一个值得检查的位置，解释可能原因，再列出验证步骤。' },
  { title: '补测试', text: '请按现有测试风格补上正常、异常和边界用例，并说明每个断言的作用。' },
  { title: '评审改动', text: '请按影响大小评审这段改动。每个问题都标明依据、修复方式和验证方法。' },
]
const replies: Sample[] = [
  { title: '稍后回复', text: '收到，我晚点仔细看完再回复你。' },
  { title: '约个时间', text: '你哪天方便？给我两个时间段吧，我对一下日程。' },
  { title: '确认细节', text: '方便把具体时间和地点也发我一下吗？' },
  { title: '请补充信息', text: '能把当时的操作步骤和完整报错发来吗？记得先遮住账号等个人信息。' },
  { title: '谢谢提醒', text: '谢谢提醒，我记下了！' },
]
export function samples(scope: PhraseScope, mode: Mode): readonly Sample[] {
  return scope === 'reply' ? replies : mode === '编程' ? coding : chat
}

export function phraseMatch(query: string) {
  const words = query.normalize('NFKC').toLowerCase().split(/\s+/u).filter(Boolean)
  return ({ title, text }: Sample) => {
    const haystack = (title + '\n' + text).normalize('NFKC').toLowerCase()
    return words.every((word) => haystack.includes(word))
  }
}

export type DraftRange = {
  value: string
  start: number
  end: number
  direction?: 'backward' | 'forward' | 'none'
}
export function insertText(range: DraftRange, text: string, limit: number) {
  const { value, start, end } = range
  const insidePair = (pos: number) =>
    /[\ud800-\udbff]/.test(value.charAt(pos - 1)) && /[\udc00-\udfff]/.test(value.charAt(pos))
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    start > end ||
    end > value.length ||
    insidePair(start) ||
    insidePair(end)
  )
    return { error: '请重新选择插入位置。' } as const
  if (value.length - (end - start) + text.length > limit)
    return { error: '插入后超过 ' + limit + ' 字，请先缩短草稿或短语。' } as const
  const caret = start + text.length
  return { value: value.slice(0, start) + text + value.slice(end), start: caret, end: caret } as const
}

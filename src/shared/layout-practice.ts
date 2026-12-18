// This state machine depends on a layout and an explicit input only. No live
// profile, chat state, device, clock or IPC is needed to rehearse a binding.
import type { Action } from '../device'
import type { Layout } from './layouts'

type Mode = '陪伴' | '编程'
type List = 'phrases' | 'resume' | 'inbox'
type SampleRoom = { title: string; draft: string; running: boolean; outcome?: 'done' | 'stopped' }
type Shelf = { index: number; rooms: SampleRoom[] }
export type TrialInput =
  | { type: 'key'; index: number }
  | { type: 'turn'; delta: -1 | 1 }
  | { type: 'knob' }
  | { type: 'escape' }
  | { type: 'finish' }
  | { type: 'reset' }
export type Practice = {
  person: number
  mode: Mode
  shelves: Record<string, Shelf>
  preview?: number
  menu?: { kind: List; index: number }
  focus?: 'ask' | 'draft' | 'memory' | 'inbox'
  letter?: number
  replyDrafts: string[]
  last?: TrialInput
  message: string
  turns: number
  created: number
}

const people = ['白龙星遥', '澄海', '小满']
const phrases = ['帮我梳理思路', '拆成三个步骤', '再举一个例子']
// These are fixed samples. Opening a practice layout must never read the inbox.
const correspondents = ['QQ · 小禾', '微信 · 阿远', 'Telegram · 小唐']
const letters = ['周末去图书馆吗？', '这本书你读到哪了？', '跑步路线发我看看？']
const replies = ['我晚点回你。', '明天方便吗？', '谢谢提醒！']
// Only a short tail of synthetic text is needed for the two-line display.
function appendPhrase(draft: string, text: string) {
  const chars = Array.from(draft + text)
  return chars.length > 24 ? '…' + chars.slice(-24).join('') : chars.join('')
}
const waitToResume = '回复中可以浏览。停止或结束模拟后再确认。'
const topics = {
  陪伴: ['周末计划', '读书笔记', '今日小结'],
  编程: ['接口设计', '单元测试', '查看日志'],
}
const room = (title: string): SampleRoom => ({ title, draft: '', running: false })
const shelfKey = (state: Practice) => state.person + state.mode

export function startPractice(): Practice {
  const shelves: Practice['shelves'] = {}
  for (const [i] of people.entries())
    for (const mode of ['陪伴', '编程'] as const)
      shelves[i + mode] = { index: 0, rooms: topics[mode].map(room) }
  return {
    person: 0,
    mode: '陪伴',
    shelves,
    replyDrafts: letters.map(() => ''),
    turns: 0,
    created: 0,
    message: '点左边的按键，或转动旋钮看看效果。',
  }
}
export function readPractice(state: Practice, layout: Layout) {
  const shelf = state.shelves[shelfKey(state)]
  const active = shelf.rooms[shelf.index]
  const byRole = layout.dial === 'person'
  const options = byRole ? people : shelf.rooms.map((item) => item.title)
  const index = byRole ? state.person : shelf.index
  const items =
    state.menu?.kind === 'inbox'
      ? correspondents
      : state.menu?.kind === 'phrases'
        ? state.focus === 'inbox'
          ? replies
          : phrases
        : topics[state.mode]
  return {
    mail:
      state.focus === 'inbox' && state.letter !== undefined
        ? {
            from: correspondents[state.letter],
            text: letters[state.letter],
            draft: state.replyDrafts[state.letter],
          }
        : undefined,
    person: people[state.person],
    active,
    options,
    index,
    items,
    scope: byRole ? '角色' : '会话',
    candidate: state.preview === undefined ? undefined : options[state.preview],
  }
}
function saveShelf(state: Practice, shelf: Shelf): Practice {
  return { ...state, shelves: { ...state.shelves, [shelfKey(state)]: shelf } }
}
function updateRoom(state: Practice, patch: Partial<SampleRoom>) {
  const shelf = state.shelves[shelfKey(state)]
  return saveShelf(state, {
    ...shelf,
    rooms: shelf.rooms.with(shelf.index, { ...shelf.rooms[shelf.index], ...patch }),
  })
}
function resolvedAction(layout: Layout, event: TrialInput): Action | undefined {
  if (event.type === 'key' && Number.isInteger(event.index) && event.index >= 0 && event.index < 9)
    return layout.mapping[event.index]
  if (event.type === 'knob') return 'confirm'
  if (event.type === 'turn') {
    if (event.delta === -1) return 'prev'
    if (event.delta === 1) return 'next'
  }
}

export function practice(state: Practice, layout: Layout, event: TrialInput): Practice {
  if (event.type === 'reset') return startPractice()
  const { person, active, options, index, items, scope, candidate } = readPractice(state, layout)
  const shelf = state.shelves[shelfKey(state)]
  const base = { ...state, last: event }
  const message = (message: string, next: Practice = base): Practice => ({ ...next, message })
  // Match the single active generation in the chat engine. Moving a
  // selection is harmless. Committing a different chat ends the old reply.
  const leave = (from: Practice) =>
    active.running ? updateRoom(from, { running: false, outcome: 'stopped' }) : from
  if (event.type === 'escape') {
    if (state.menu) return message('已收起清单。', { ...base, menu: undefined })
    if (state.focus === 'inbox')
      return message('已返回示例聊天，来信草稿仍在。', { ...base, focus: undefined, letter: undefined })
    if (candidate) return message('已取消预选，仍在原来的' + scope + '。', { ...base, preview: undefined })
    return state
  }
  if (event.type === 'finish') {
    if (!active.running) return state
    return message('这次示例回复已结束。', updateRoom(base, { running: false, outcome: 'done' }))
  }
  const action = resolvedAction(layout, event)
  if (!action) return state
  const menu = state.menu
  if (action === 'none') return message('这个位置留空，按下不会执行动作。')
  if (state.focus === 'inbox' && state.letter !== undefined) {
    if (!menu) {
      if (action === 'phrases' || action === 'inbox')
        return message(action === 'phrases' ? '转动选回复，按下只写入示例草稿。' : '转动选信，按下打开。', {
          ...base,
          menu: { kind: action, index: action === 'inbox' ? state.letter : 0 },
        })
      return message('来信中不执行聊天操作，Esc 返回。')
    }
    if (action === 'stop') return message('来信中不会中断聊天，Esc 返回。')
    if (menu.kind === 'phrases' && action === 'confirm') {
      const i = state.letter
      return message('已插入示例回复，不会发送。Esc 返回聊天。', {
        ...base,
        menu: undefined,
        replyDrafts: state.replyDrafts.with(i, appendPhrase(state.replyDrafts[i], items[menu.index])),
      })
    }
  }
  if (action === 'prev' || action === 'next') {
    const delta = action === 'next' ? 1 : -1
    const length = menu ? items.length : options.length
    const origin = menu ? menu.index : (state.preview ?? index)
    const target = (origin + delta + length) % length
    const turns = event.type === 'turn' ? state.turns + delta : state.turns
    if (menu)
      return message(menu.kind === 'resume' && active.running ? waitToResume : '按下旋钮确认，Esc 取消。', {
        ...base,
        turns,
        menu: { ...menu, index: target },
      })
    return message(
      active.running && target !== index
        ? '确认切换会停止示例回复，Esc 取消。'
        : '只预选' + scope + '。按下旋钮确认，Esc 取消。',
      { ...base, turns, preview: target },
    )
  }
  if (action === 'stop') {
    if (menu?.kind === 'inbox') return message('选信时不会中断回复，Esc 返回。')
    if (!active.running) return message('这个示例会话没有正在生成的回复。')
    return message('已停止示例回复，草稿仍在。', updateRoom(base, { running: false, outcome: 'stopped' }))
  }
  if (action === 'confirm') {
    const done = { ...base, menu: undefined, preview: undefined, focus: undefined }
    if (menu) {
      const text = items[menu.index]
      if (menu.kind === 'inbox') {
        const key = layout.mapping.indexOf('phrases') + 1
        return message(key ? '按 K0' + key + ' 选回复，Esc 返回聊天。' : '仅打开示例来信，Esc 返回聊天。', {
          ...done,
          focus: 'inbox',
          letter: menu.index,
        })
      }
      if (menu.kind === 'phrases') {
        return message(
          '常用语已插入示例草稿，不会发送。',
          updateRoom({ ...done, focus: 'draft' }, { draft: appendPhrase(active.draft, text) }),
        )
      }
      // DialPicker keeps the selected topic during streaming but defers the jump.
      if (active.running) return message(waitToResume)
      const target = shelf.rooms.findIndex((r) => r.title === text)
      return message('已定位到示例话题「' + text + '」。', saveShelf(done, { ...shelf, index: target }))
    }
    if (state.preview === undefined) return message('先转动旋钮预选' + scope + '，再按下确认。')
    const selected = state.preview
    const switching = selected !== index
    const from = switching ? leave(done) : done
    const next =
      layout.dial === 'person'
        ? { ...from, person: selected }
        : saveShelf(from, { ...from.shelves[shelfKey(from)], index: selected })
    return message(
      (switching ? '已切到' : '仍在') +
        '示例' +
        scope +
        '「' +
        candidate +
        '」。' +
        (active.running && switching ? '原回复已停止。' : ''),
      next,
    )
  }
  if (menu) {
    return action === menu.kind
      ? message('已收起清单。', { ...base, menu: undefined })
      : message('先确认或退出当前清单，再试其他按键。')
  }
  const ready = { ...base, preview: undefined, focus: undefined }
  switch (action) {
    case 'continue':
      if (active.running) return message('示例回复进行中，再按不会排队。')
      return message(
        '仅模拟「继续」。可试按停止或点「结束模拟」。',
        updateRoom(ready, { running: true, outcome: undefined }),
      )
    case 'new': {
      const n = state.created + 1
      // Keep the three built-in examples and at most three extra rooms per
      // person and mode. The resume list always refers to the original topics.
      const from = leave(ready)
      const prior = from.shelves[shelfKey(from)].rooms
      const fixed = topics[state.mode].length
      const extra = prior.slice(0, -fixed).slice(0, 2)
      const rooms = [room('新会话 ' + n), ...extra, ...prior.slice(-fixed)]
      return message(
        active.running ? '已停止示例回复，打开空白会话。' : '打开了一个空白的示例会话。',
        saveShelf({ ...from, created: n }, { index: 0, rooms }),
      )
    }
    case 'mode': {
      const mode = state.mode === '陪伴' ? '编程' : '陪伴'
      return message(
        '切到「' + mode + '」模式，' + (active.running ? '原示例回复已停止。' : '示例会话列表随之切换。'),
        { ...leave(ready), mode },
      )
    }
    case 'memory':
      return state.focus === 'memory'
        ? message('已收起示例记忆。', ready)
        : message('这里会打开「' + person + '」的记忆面板。', { ...ready, focus: 'memory' })
    case 'ask':
      return message('快速提问会把焦点带回输入框，保留草稿。', { ...ready, focus: 'ask' })
    case 'phrases':
    case 'resume':
    case 'inbox':
      return message(action === 'resume' && active.running ? waitToResume : '转动旋钮选一项，按下确认。', {
        ...ready,
        menu: { kind: action, index: 0 },
      })
  }
}

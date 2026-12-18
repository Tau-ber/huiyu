import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildSync } from 'esbuild'
import { actions, defaultMapping, presets, type Action } from '../src/device'
import {
  practice,
  readPractice,
  startPractice,
  type Practice,
  type TrialInput,
} from '../src/shared/layout-practice'
import type { Layout } from '../src/shared/layouts'

const key = (n: number): TrialInput => ({ type: 'key', index: n - 1 })
const turn = (delta: -1 | 1): TrialInput => ({ type: 'turn', delta })
const knob: TrialInput = { type: 'knob' }
const escape: TrialInput = { type: 'escape' }
const reset: TrialInput = { type: 'reset' }
const finish: TrialInput = { type: 'finish' }
const layout: Layout = { mapping: defaultMapping.with(7, 'resume').with(8, 'phrases'), dial: 'person' }
const initial = startPractice()
const run = (l: Layout, ...inputs: TrialInput[]) =>
  inputs.reduce((s, e) => practice(s, l, e), startPractice())
const pressed = (state: Practice, action: Action, l = layout) =>
  practice(state, { ...l, mapping: l.mapping.with(0, action) }, key(1))
const view = (state: Practice, l = layout) => readPractice(state, l)

test('旋钮选信试按固定展示三封示例，确认、取消、停止均不改变聊天、草稿或正在生成的示例', () => {
  const l = { ...layout, mapping: layout.mapping.with(7, 'inbox') }
  const running = run(l, key(9), knob, key(1))
  const menu = practice(running, l, key(8))
  assert.deepEqual(view(menu, l).items, ['QQ · 小禾', '微信 · 阿远', 'Telegram · 小唐'])
  assert.equal(practice(menu, l, key(8)).menu, undefined)
  assert.equal(practice(menu, l, escape).menu, undefined)
  for (const [index, text] of ['周末去图书馆吗？', '这本书你读到哪了？', '跑步路线发我看看？'].entries()) {
    let state = menu
    for (let i = 0; i < index; i++) state = practice(state, l, turn(1))
    for (const i of [1, 2, 3, 7, 9]) state = practice(state, l, key(i))
    assert.equal(state.menu?.index, index)
    const result = practice(state, l, index === 1 ? key(5) : knob)
    assert.equal(view(result, l).mail?.text, text)
    assert.equal(view(result, l).active.running, true)
    assert.deepEqual(result.shelves, running.shelves)
    assert.equal(result.menu, undefined)
    assert.equal(view(practice(result, l, reset), l).mail, undefined)
  }
})

test('试按从选信进入独立回复，继续、停止和模式不穿透，确认只改原信草稿', () => {
  const l = { ...layout, mapping: layout.mapping.with(7, 'inbox') }
  const reading = run(l, key(9), knob, key(1), key(8), knob)
  assert.match(reading.message, /K09/)
  const menu = practice(reading, l, key(9))
  assert.deepEqual(view(menu, l).items, ['我晚点回你。', '明天方便吗？', '谢谢提醒！'])
  for (const back of [escape, key(9)]) {
    const closed = practice(menu, l, back)
    assert.equal(view(closed, l).mail?.draft, '')
    assert.equal(closed.menu, undefined)
  }
  for (const input of [key(1), key(2), key(3), key(7), key(8)]) {
    assert.ok(view(practice(menu, l, input), l).active.running)
    assert.deepEqual(practice(menu, l, input).menu, menu.menu)
  }
  const events = [key(9), knob, key(1), key(8), knob, key(9), turn(1), key(5)]
  const chosen = run(l, ...events)
  assert.equal(view(chosen, l).mail?.draft, '明天方便吗？')
  assert.deepEqual(chosen.shelves, reading.shelves)
  assert.equal(view(chosen, l).active.draft, '帮我梳理思路')
  const next = [...events, key(8), turn(1), knob, key(9), turn(-1), knob]
  assert.deepEqual(run(l, ...next).replyDrafts, ['明天方便吗？', '谢谢提醒！', ''])
  const back = run(l, ...next, key(8), turn(-1), knob)
  assert.equal(view(back, l).mail?.draft, '明天方便吗？')
  assert.equal(view(practice(back, l, escape), l).mail, undefined)
  assert.deepEqual(practice(back, l, reset), initial)
})

test('试按回复跟随实际映射位置，重复插入有界，切换示例来信不读聊天草稿', () => {
  for (let i = 0; i < 9; i++) {
    const j = (i + 1) % 9
    const l = { ...layout, mapping: defaultMapping.with(j, 'inbox').with(i, 'phrases') }
    let state = run(l, key(j + 1), turn(-1), knob)
    assert.match(state.message, new RegExp('K0' + (i + 1)))
    for (let round = 0; round < 32; round++) state = practice(practice(state, l, key(i + 1)), l, knob)
    assert.equal(state.replyDrafts[0], '')
    assert.equal(state.replyDrafts[1], '')
    assert.ok(Array.from(state.replyDrafts[2]).length <= 25)
    assert.equal(view(state, l).active.draft, '')
  }
})

test('试按只接受键位与输入，界面和状态模块不访问聊天、设备、网络、存储或计时器', () => {
  for (const path of ['src/shared/layout-practice.ts', 'src/renderer/LayoutPractice.tsx']) {
    const source = readFileSync(path, 'utf8')
    // Inspect executable code so comments about resizing the window don't
    // look like references to the renderer's global API.
    const { outputFiles, metafile } = buildSync({
      stdin: { contents: source, loader: 'tsx' },
      bundle: true,
      treeShaking: false,
      write: false,
      format: 'esm',
      external: ['*'],
      metafile: true,
      legalComments: 'none',
      tsconfigRaw: { compilerOptions: { verbatimModuleSyntax: true } },
    })
    const code = outputFiles[0].text
    assert.doesNotMatch(
      code,
      /\b(?:window|globalThis|companion|useApp|ipcRenderer|XMLHttpRequest|navigator|fetch|WebSocket|openExternal|localStorage|sessionStorage|indexedDB|setTimeout|setInterval|Date|randomUUID|require|eval)\b|\bimport\s*\(/,
    )
    const allowed = path.includes('/shared/')
      ? []
      : [
          'react',
          'react-dom',
          '@phosphor-icons/react',
          '../shared/layouts',
          '../shared/layout-practice',
          './layout-practice.css',
        ]
    const modules = Object.values(metafile.inputs).flatMap((input) => input.imports.map((i) => i.path))
    assert.deepEqual(modules.sort(), allowed.sort())
    assert.doesNotMatch(source, /from ['"](?:node:|electron|.*\/main\/)/)
    if (path.includes('/shared/'))
      assert.ok(
        source
          .split('\n')
          .filter((r) => r.startsWith('import '))
          .every((r) => r.startsWith('import type ')),
      )
  }
  assert.equal(view(initial).person, '白龙星遥')
  assert.equal(view(initial).active.title, '周末计划')
  assert.equal(view(initial).active.draft, '')
  assert.equal(initial.preview, undefined)
  assert.equal(initial.menu, undefined)
  assert.notEqual(startPractice().shelves, initial.shelves)
})

test('九个位置、十三种动作、两种旋钮范围共 234 种输入，操作只取自传入方案，其他位置和原状态不变', () => {
  let total = 0
  for (const dial of ['person', 'room'] as const) {
    for (const action of actions) {
      const expected = pressed(initial, action, { ...layout, dial })
      for (let i = 0; i < 9; i++) {
        const l: Layout = {
          dial,
          mapping: Array<Action>(9)
            .fill(action === 'continue' ? 'stop' : 'continue')
            .with(i, action),
        }
        const prev = structuredClone(l)
        const next = practice(initial, l, key(i + 1))
        assert.deepEqual(next, { ...expected, last: key(i + 1) })
        assert.deepEqual(l, prev)
        assert.deepEqual(initial, startPractice())
        assert.deepEqual(practice(next, l, reset), startPractice())
        total++
      }
    }
  }
  assert.equal(total, 234)
})

test('预选和确认遵循方案的角色或会话范围，按键与旋钮一致，循环可逆，取消不切换', () => {
  for (const dial of ['person', 'room'] as const) {
    const l = { ...layout, dial }
    for (const [event, index, name] of [
      [turn(-1), 2, 'prev'],
      [turn(1), 1, 'next'],
    ] as const) {
      const s = practice(initial, l, event)
      assert.equal(s.preview, index)
      assert.equal(view(s, l).index, 0)
      assert.equal(view(s, l).candidate, view(initial, l).options[index])
      assert.equal(pressed(initial, name, l).preview, index)
      assert.deepEqual(view(practice(s, l, escape), l), view(initial, l))
      const changed = practice(s, l, knob)
      assert.equal(view(changed, l).index, index)
      assert.equal(changed.preview, undefined)
      assert.deepEqual(view(pressed(s, 'confirm', l), l), view(changed, l))
      assert.equal(view(changed, l).person === view(initial, l).person, dial === 'room')
      assert.equal(view(changed, l).active.title === view(initial, l).active.title, dial === 'person')
    }
    assert.equal(run(l, turn(1), turn(1), turn(1)).preview, 0)
    assert.equal(run(l, turn(-1), turn(1)).turns, 0)
    assert.equal(run(l, knob).preview, undefined)
  }
})

test('模拟继续不重复发起，停止只作用于当前示例会话。没有停止键也可以结束模拟', () => {
  const first = pressed(initial, 'continue')
  assert.equal(view(first).active.running, true)
  const again = pressed(first, 'continue')
  assert.equal(again.shelves, first.shelves)
  assert.match(again.message, /排队/)
  const stopped = pressed(again, 'stop')
  assert.equal(view(stopped).active.outcome, 'stopped')
  assert.equal(view(stopped).active.running, false)
  assert.equal(pressed(stopped, 'stop').shelves, stopped.shelves)
  assert.equal(practice(stopped, layout, finish), stopped)
  const person2 = pressed(pressed(first, 'next'), 'confirm')
  assert.equal(view(person2).active.running, false)
  const back = pressed(pressed(pressed(person2, 'stop'), 'prev'), 'confirm')
  assert.equal(view(back).active.running, false)
  assert.equal(view(back).active.outcome, 'stopped')
  const noStop = { ...layout, mapping: layout.mapping.with(1, 'none') }
  assert.equal(view(run(noStop, key(1), finish)).active.outcome, 'done')
})

test('预选、取消和确认原项保留示例回复，实际切换角色、会话、模式或新建才停止', () => {
  for (const dial of ['person', 'room'] as const) {
    const l = { ...layout, dial }
    const generating = run(l, key(9), knob, key(1))
    const pick = practice(generating, l, turn(1))
    assert.match(pick.message, /确认切换会停止/)
    assert.equal(view(pick, l).active.running, true)
    assert.equal(view(practice(pick, l, escape), l).active.running, true)
    assert.equal(view(practice(practice(pick, l, turn(-1)), l, knob), l).active.running, true)
    const changed = practice(pick, l, knob)
    const original = practice(practice(changed, l, turn(-1)), l, knob)
    const toggled = pressed(pressed(generating, 'mode', l), 'mode', l)
    const room = pressed(generating, 'new', l)
    const resumed = pressed(pressed(room, 'resume', l), 'confirm', l)
    for (const back of [original, toggled, resumed]) {
      assert.equal(view(back, l).active.outcome, 'stopped')
      assert.equal(view(back, l).active.draft, '帮我梳理思路')
      assert.equal(view(back, l).active.running, false)
    }
  }
})

test('常用语和续聊清单临时接管旋钮，确认仅改变示例草稿或示例会话，再按同键或 Esc 取消', () => {
  for (const kind of ['phrases', 'resume'] as const) {
    const open = pressed(pressed(initial, 'next'), kind)
    assert.equal(open.preview, undefined)
    assert.deepEqual(open.menu, { kind, index: 0 })
    assert.equal(pressed(open, kind).menu, undefined)
    assert.equal(practice(open, layout, escape).menu, undefined)
    assert.deepEqual(view(pressed(open, 'continue')), view(open))
    const last = practice(open, layout, turn(-1))
    assert.equal(last.menu?.index, 2)
    assert.equal(pressed(last, 'next').menu?.index, 0)
    const result = practice(last, layout, knob)
    assert.equal(result.menu, undefined)
    assert.equal(result.person, initial.person)
    if (kind === 'phrases') {
      assert.equal(view(result).active.draft, '再举一个例子')
      assert.equal(result.focus, 'draft')
      assert.equal(view(result).active.title, '周末计划')
    } else {
      assert.equal(view(result).active.title, '今日小结')
      assert.equal(view(result).active.draft, '')
    }
  }
})

test('试按与续聊窗口保持一致，生成时只浏览，按键或旋钮确认均须等当前回复结束', () => {
  const reading = run(layout, key(1), key(8), turn(1))
  assert.deepEqual(reading.menu, { kind: 'resume', index: 1 })
  assert.match(reading.message, /停止或结束模拟/)
  for (const confirm of [key(5), knob]) {
    const blocked = practice(reading, layout, confirm)
    assert.equal(blocked.menu, reading.menu)
    assert.equal(blocked.shelves, reading.shelves)
    assert.equal(view(blocked).active.title, '周末计划')
    assert.equal(view(blocked).active.running, true)
    for (const end of [key(2), finish]) {
      const finished = practice(blocked, layout, end)
      assert.equal(finished.menu, reading.menu)
      assert.equal(view(finished).active.running, false)
      assert.equal(view(practice(finished, layout, confirm)).active.title, '读书笔记')
    }
  }
})

test('生成中仍可连续插入常用语，确认不跳转也不发送，长草稿只保留示例末尾', () => {
  let s = run(layout, key(1), key(9), knob, key(9), turn(1), knob)
  assert.equal(view(s).active.draft, '帮我梳理思路拆成三个步骤')
  assert.equal(view(s).active.running, true)
  assert.equal(s.focus, 'draft')
  for (let i = 0; i < 1000; i++) s = practice(pressed(s, 'phrases'), layout, knob)
  assert.equal(view(s).active.draft, '…' + '帮我梳理思路'.repeat(4))
  assert.equal(view(s).active.running, true)
  assert.equal(view(pressed(s, 'stop')).active.draft, view(s).active.draft)
  assert.equal(view(practice(s, layout, reset)).active.draft, '')
})

test('示例会话、模式与角色各自保存试按草稿，切换、提问、查看记忆均不串写', () => {
  let s = run(layout, key(9), turn(1), knob)
  assert.equal(view(s).active.draft, '拆成三个步骤')
  s = pressed(s, 'ask')
  assert.equal(s.focus, 'ask')
  assert.equal(view(s).active.draft, '拆成三个步骤')
  s = pressed(s, 'memory')
  assert.equal(s.focus, 'memory')
  assert.equal(pressed(s, 'memory').focus, undefined)
  s = pressed(s, 'mode')
  assert.equal(s.mode, '编程')
  assert.equal(view(s).active.title, '接口设计')
  assert.equal(view(s).active.draft, '')
  s = pressed(s, 'mode')
  assert.equal(view(s).active.draft, '拆成三个步骤')
  s = pressed(pressed(s, 'next'), 'confirm')
  assert.equal(view(s).active.draft, '')
  s = pressed(pressed(s, 'prev'), 'confirm')
  assert.equal(view(s).active.draft, '拆成三个步骤')
  s = pressed(s, 'new')
  assert.equal(view(s).active.title, '新会话 1')
  assert.equal(view(s).active.draft, '')
  s = pressed(pressed(s, 'resume'), 'confirm')
  assert.equal(view(s).active.draft, '拆成三个步骤')
  assert.equal(pressed(s, 'none').shelves, s.shelves)
})

test('按键输入边界和无效方向不执行动作，重置清空全部示例内容且不保留来源名称或编号', () => {
  const s = run(layout, turn(-1), knob, key(1))
  for (const index of [-1, 9, 1.1, NaN, Infinity, '2', null, undefined])
    assert.equal(practice(s, layout, { type: 'key', index } as TrialInput), s)
  for (const delta of [0, 2, -2, 1.1, '1', null])
    assert.equal(practice(s, layout, { type: 'turn', delta } as TrialInput), s)
  assert.equal(practice(s, layout, { type: 'unknown' } as unknown as TrialInput), s)
  const extra = { ...layout, id: '忽略编号', name: '项目代号A-348' }
  const next = run(extra, key(9), turn(-1), knob, key(1))
  assert.doesNotMatch(JSON.stringify(next), /项目代号A-348|忽略编号/)
  assert.deepEqual(practice(next, extra, reset), initial)
})

test('重复试按新会话有界，保留三个初始示例。轮换预选与续聊总能回到现有项目', () => {
  const l = { ...layout, dial: 'room' as const }
  let s = startPractice()
  for (let i = 1; i <= 1000; i++) {
    s = pressed(s, 'new', l)
    const row = view(s, l)
    assert.equal(row.active.title, '新会话 ' + i)
    assert.ok(row.options.length <= 6)
    assert.equal(row.index, 0)
  }
  assert.equal(view(s, l).options.length, 6)
  assert.deepEqual(view(s, l).options, [
    '新会话 1000',
    '新会话 999',
    '新会话 998',
    '周末计划',
    '读书笔记',
    '今日小结',
  ])
  const next = practice(s, l, turn(1))
  assert.equal(view(next, l).candidate, '新会话 999')
  assert.equal(view(practice(next, l, knob), l).active.title, '新会话 999')
  assert.equal(view(pressed(pressed(s, 'resume', l), 'confirm', l), l).active.title, '周末计划')
  assert.deepEqual(practice(s, l, reset), initial)
})

test('固定种子的三万次多方案试按保持选择有效，模拟器状态有界，重放一致', () => {
  let seed = 98461
  const random = (n: number) => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed % n
  }
  const cmds = [...Array.from({ length: 9 }, (_, i) => key(i + 1)), turn(1), turn(-1), knob, escape, finish]
  const layouts = [
    ...presets,
    layout,
    { ...layout, dial: 'room' as const },
    {
      ...layout,
      mapping: [
        'mode',
        'continue',
        'memory',
        'ask',
        'stop',
        'new',
        'phrases',
        'resume',
        'none',
      ] as Action[],
    },
  ]
  const before = structuredClone(layouts)
  for (const l of layouts) {
    let s = startPractice()
    const inputs = Array.from({ length: 5000 }, () => cmds[random(cmds.length)])
    for (const event of inputs) {
      s = practice(s, l, event)
      const { active, index, options, items, candidate } = view(s, l)
      assert.ok(active && index >= 0 && index < options.length)
      assert.ok(!s.menu || items[s.menu.index])
      assert.ok(s.preview === undefined || candidate)
      assert.ok(!s.menu || s.preview === undefined)
      assert.ok(!active.running || active.outcome === undefined)
      assert.equal(
        Object.values(s.shelves).reduce((n, item) => n + item.rooms.filter((r) => r.running).length, 0),
        Number(active.running),
      )
      assert.equal(Object.keys(s.shelves).length, 6)
      assert.ok(options.length <= 6)
    }
    assert.deepEqual(s, run(l, ...inputs))
  }
  assert.equal(layouts.length, 6)
  assert.deepEqual(layouts, before)
  assert.deepEqual(initial, startPractice())
})

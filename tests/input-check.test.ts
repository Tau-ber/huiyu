import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { checkRecord } from '../src/device/check-record'
import { Reports, type InputSignal } from '../src/device/protocol'
import {
  checkProgress,
  checkSignal,
  checks,
  displayCount,
  ExampleInputs,
  postpone,
  resumeCheck,
  startCheck,
  toggleGuide,
} from '../src/device/input-check'

function report(n: number, kind: number, key: number, value: number) {
  // Nonzero byte offset catches accidental use of the entire backing buffer.
  const view = new DataView(new ArrayBuffer(73), 7, 64)
  new Uint8Array(view.buffer, 7).set([83, 85, 55, 1, 128, 0, 0, 0, kind, key, value])
  view.setUint32(12, n, true)
  return view
}

test('逐项核对的 12 个提示与 12 种实际输入交叉验证，132 种错位均留在原项', () => {
  for (let expected = 0; expected < 12; expected++)
    for (let seen = 0; seen < 12; seen++) {
      const example = new ExampleInputs()
      let state = toggleGuide(startCheck())
      for (let i = 0; i < expected; i++) state = postpone(state)
      assert.equal(checkProgress(state).next, expected)
      state = example.tap(seen).reduce(checkSignal, state)
      assert.equal(checkProgress(state).done, expected === seen ? 1 : 0)
      assert.equal(checkProgress(state).next, expected === seen ? (expected + 1) % 12 : expected)
      assert.equal(state.guide?.warning, expected === seen ? undefined : seen)
      state = toggleGuide(state)
      assert.equal(state.spots[seen].count, 1)
      assert.equal(checkProgress(state).done, 1)
      state = toggleGuide(state)
      if (expected !== seen) state = example.tap(expected).reduce(checkSignal, state)
      assert.equal(checkProgress(state).done, 1)
      assert.equal(state.guide?.passed[expected], true)
    }
})

test('全部 4,096 种暂跳组合都能回到未核对项，补测不遗漏，也不会从已测项抵扣', () => {
  for (let mask = 0; mask < 4096; mask++) {
    const example = new ExampleInputs()
    let s = toggleGuide(startCheck())
    const left: number[] = []
    for (let i = 0; i < 12; i++) {
      assert.equal(checkProgress(s).next, i)
      if (mask & (1 << i)) {
        left.push(i)
        s = postpone(s)
      } else s = example.tap(i).reduce(checkSignal, s)
    }
    assert.equal(checkProgress(s).done, 12 - left.length)
    for (const i of left) {
      assert.equal(checkProgress(s).next, i)
      s = example.tap(i).reduce(checkSignal, s)
    }
    assert.deepEqual(checkProgress(s), { done: 12, next: -1, ignored: 0 })
    assert.equal(s.guide?.passed.every(Boolean), true)
    assert.equal(postpone(s), s)
    assert.deepEqual(
      s.spots.map((x) => x.count),
      Array(12).fill(1),
    )
  }
})

test('核对时多键、按住旋转、隐藏、切模式和异常间隔不能凑成一次成功，重报不重复计次', () => {
  const sim = new ExampleInputs()
  let s = toggleGuide(startCheck())
  const push = (rows: InputSignal[]) => {
    s = rows.reduce(checkSignal, s)
  }
  push(sim.edge(0, true))
  assert.equal(postpone(s), s)
  assert.deepEqual(sim.tap(0), [])
  push(sim.edge(1, true))
  push(sim.edge(0, false))
  push(sim.edge(1, false))
  assert.equal(s.guide?.warning, 'mixed')
  push(sim.edge(0, true))
  push(sim.tap(11))
  push(sim.edge(0, false))
  assert.equal(s.guide?.warning, 'mixed')
  push(sim.edge(0, true))
  s = resumeCheck(s, [1])
  push(sim.edge(0, false))
  assert.equal(s.guide?.warning, 'retry')
  push(sim.edge(0, true))
  s = toggleGuide(toggleGuide(s))
  push(sim.edge(0, false))
  assert.equal(s.guide?.warning, 'retry')
  push(sim.edge(0, true))
  push([{ type: 'ignored', reason: 'held', gap: true }])
  push(sim.edge(0, false))
  assert.equal(s.guide?.warning, 'retry')
  assert.equal(checkProgress(s).done, 0)
  push(sim.edge(0, true))
  push(sim.repeat())
  push(sim.edge(0, false))
  push(sim.repeat())
  assert.deepEqual(checkProgress(s), { done: 1, next: 1, ignored: 3 })
  assert.equal(s.spots[0].count, 4)
  assert.equal(s.guide?.warning, undefined)
})

test('输入检查的演示只使用独立解码器，依次模拟 12 项及重复信号，重复不增加进度', () => {
  const demo = new ExampleInputs()
  assert.deepEqual(demo.repeat(), [])
  for (const i of [NaN, -1, 12, Infinity, 0.5]) assert.deepEqual(demo.tap(i), [])
  let state = startCheck()
  assert.deepEqual(checkProgress(state), { done: 0, next: 0, ignored: 0 })
  for (let i = 0; i < 12; i++) {
    const events = demo.tap(i)
    if (i === 9 || i === 11)
      assert.deepEqual(events, [{ type: 'turn', turn: i === 9 ? -1 : 1, gap: false }])
    else
      assert.deepEqual(
        events,
        ['down', 'up'].map((type) => ({ type, key: i === 10 ? 0 : i + 1, gap: false })),
      )
    const before = structuredClone(state)
    const next = events.reduce(checkSignal, state)
    assert.deepEqual(state, before)
    state = demo.repeat().reduce(checkSignal, next)
    assert.equal(state.spots[i].count, 1)
    assert.equal(state.issue, 'duplicate')
    assert.deepEqual(checkProgress(state), { done: i + 1, next: i === 11 ? -1 : i + 1, ignored: i + 1 })
  }
  assert.equal(checks.length, 12)
  assert.deepEqual(new ExampleInputs().repeat(), [])
  assert.deepEqual(
    state.spots.map((s) => s.count),
    Array(12).fill(1),
  )
})

test('诊断区分重复序号、按住重报、单独松开、倒序与格式错误，正常的序号回卷顺序连续', () => {
  const decoder = new Reports()
  let s = startCheck()
  const input = (n: number, k: number, i: number, v: number) => {
    s = checkSignal(s, decoder.read(0, report(n, k, i, v)))
  }
  input(0xfffffffe, 1, 9, 1)
  const down = decoder.pressedKeys()
  assert.deepEqual(down, [9])
  down.length = 0
  assert.equal(s.spots[8].phase, 'down')
  assert.equal(checkProgress(s).done, 0)
  input(0xfffffffe, 1, 9, 0)
  input(0xffffffff, 1, 9, 1)
  input(0, 3, 0, -1)
  input(0x80000000, 1, 9, 0)
  input(1, 1, 9, 0)
  input(2, 1, 9, 0)
  input(3, 2, 1, 1)
  input(3, 3, 0, 1)
  assert.deepEqual(decoder.pressedKeys(), [])
  assert.equal(s.gaps, 0)
  assert.deepEqual(s.ignored, { invalid: 1, held: 1, older: 1, unpaired: 1, duplicate: 1 })
  assert.deepEqual(
    s.spots.map((s) => s.count),
    [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 0, 1],
  )
  assert.deepEqual(checkProgress(s), { done: 3, next: 0, ignored: 5 })
})

test('10 个触点同按、交错释放、两方向旋转均独立配对，按住时优先提示松开', () => {
  const d = new Reports()
  let s = startCheck()
  let n = 10
  const push = (k: number, v: number) => (s = checkSignal(s, d.read(0, report(n++, k ? 1 : 2, k, v))))
  for (let k = 9; k >= 0; k--) push(k, 1)
  assert.deepEqual(checkProgress(s), { done: 0, next: 0, ignored: 0 })
  assert.equal(s.spots.filter((s) => s.phase === 'down').length, 10)
  for (const turn of [1, -1]) s = checkSignal(s, d.read(0, report(n++, 3, 0, turn)))
  assert.deepEqual(checkProgress(s), { done: 2, next: 0, ignored: 0 })
  for (const k of [0, 3, 4, 1, 2, 6, 7, 9, 5, 8]) push(k, 0)
  assert.deepEqual(checkProgress(s), { done: 12, next: -1, ignored: 0 })
  push(3, 1)
  assert.equal(checkProgress(s).next, 2)
  push(3, 0)
  assert.equal(s.spots[2].count, 2)
})

test('进入、重测、短暂隐藏时不继承按压，松开不能补成一次完整输入', () => {
  const d = new Reports()
  d.read(0, report(1, 1, 1, 1))
  let s = startCheck(d.pressedKeys())
  assert.equal(s.spots[0].phase, 'prior')
  s = checkSignal(s, d.read(0, report(3, 1, 1, 0)))
  assert.equal(s.last?.edge, 'prior')
  assert.equal(s.gaps, 0)
  s = checkSignal(s, d.read(0, report(4, 2, 0, 1)))
  s = startCheck(d.pressedKeys())
  s = checkSignal(s, d.read(0, report(5, 2, 0, 0)))
  s = checkSignal(s, d.read(0, report(6, 3, 0, -1)))
  s = checkSignal(s, d.read(0, report(7, 1, 8, 1)))
  d.read(0, report(8, 1, 7, 1))
  s = resumeCheck(s, d.pressedKeys())
  for (const [i, k] of [8, 7].entries()) s = checkSignal(s, d.read(0, report(9 + i, 1, k, 0)))
  assert.deepEqual(checkProgress(s), { done: 1, next: 0, ignored: 0 })
  assert.equal(s.spots[9].count, 1)
  assert.deepEqual(d.pressedKeys(), [])
})

test('序号跳变放弃未完成的配对，已有结果保留，下一次完整按压可正常计数', () => {
  const d = new Reports()
  let s = startCheck()
  for (const [n, k, v] of [
    [80, 2, 1],
    [81, 2, 0],
    [82, 1, 1],
    [83, 2, 1],
    [85, 1, 0],
    [86, 2, 0],
  ]) {
    s = checkSignal(s, d.read(0, report(n, 1, k, v)))
  }
  assert.equal(s.gaps, 1)
  assert.equal(s.spots[0].count, 0)
  assert.equal(s.spots[1].count, 1)
  assert.deepEqual(checkProgress(s), { done: 1, next: 0, ignored: 0 })
  s = checkSignal(s, d.read(0, report(88, 1, 1, 1)))
  s = checkSignal(s, d.read(0, report(89, 1, 1, 0)))
  assert.equal(s.gaps, 2)
  assert.deepEqual(checkProgress(s), { done: 2, next: 2, ignored: 0 })
})

test('回卷漏帧后收到按住重报，按键和旋钮均须重新配对，已核对项保留', () => {
  const d = new Reports()
  let s = toggleGuide(startCheck())
  const push = (n: number, key: number, value: number) => {
    s = checkSignal(s, d.read(0, report(n, key === 0 ? 2 : 1, key, value)))
  }
  push(0xfffffffc, 1, 1)
  push(0xfffffffd, 1, 0)
  push(0xfffffffe, 2, 1)
  push(0xffffffff, 0, 1)
  assert.deepEqual(checkProgress(s), { done: 1, next: 1, ignored: 0 })

  push(1, 2, 1) // 跳过序号 0，重报虽被忽略，间隔仍须生效。
  assert.equal(s.issue, 'gap')
  assert.equal(s.ignored.held, 1)
  assert.equal(s.spots[1].phase, 'prior')
  assert.equal(s.spots[10].phase, 'prior')
  push(2, 0, 0)
  push(3, 2, 0)
  assert.deepEqual(d.pressedKeys(), [])
  assert.deepEqual(s.spots[1], { count: 0, phase: 'idle' })
  assert.deepEqual(s.spots[10], { count: 0, phase: 'idle' })
  assert.equal(s.spots[0].count, 1)
  assert.equal(s.guide?.passed[0], true)
  assert.deepEqual(checkProgress(s), { done: 1, next: 1, ignored: 1 })

  push(4, 2, 1)
  push(5, 2, 0)
  assert.deepEqual(checkProgress(s), { done: 2, next: 2, ignored: 1 })
  for (let i = 2; i < 10; i++) s = postpone(s)
  push(6, 0, 1)
  push(7, 0, 0)
  assert.equal(s.spots[1].count, 1)
  assert.equal(s.spots[10].count, 1)
  assert.equal(s.gaps, 1)
  assert.deepEqual(checkProgress(s), { done: 3, next: 11, ignored: 1 })
})

test('所有 256 个键号、256 个取值和 4 类事件逐一核对，含非法长度与头部，不污染有效序号', () => {
  let recognized = 0
  for (const kind of [0, 1, 2, 3])
    for (let key = 0; key <= 255; key++)
      for (let value = 0; value <= 255; value++) {
        const fields = report(1, kind, key, value)
        const valid =
          kind === 3
            ? key === 0 && [1, 255].includes(value)
            : value <= 1 && ((kind === 1 && key >= 1 && key <= 9) || (kind === 2 && key === 0))
        const parsed = new Reports().read(0, fields)
        assert.equal(parsed.type !== 'ignored' || parsed.reason !== 'invalid', valid)
        if (valid) recognized++
      }
  assert.equal(recognized, 22)
  const d = new Reports()
  const invalid = { type: 'ignored', reason: 'invalid', gap: false }
  for (let i = 0; i < 8; i++) {
    const data = report(1, 1, 1, 1)
    data.setUint8(i, data.getUint8(i) ^ 1)
    assert.deepEqual(d.read(0, data), invalid)
  }
  for (const len of [0, 1, 12, 16, 63, 65, 128])
    assert.deepEqual(d.read(0, new DataView(new ArrayBuffer(len))), invalid)
  for (let id = 1; id < 256; id++) assert.deepEqual(d.read(id, report(1, 1, 1, 1)), invalid)
  assert.deepEqual(d.read(0, report(1, 1, 1, 1)), { type: 'down', key: 1, gap: false })
})

test('连续 60,000 次输入只保存计数与最近一项，超大计数不会挤出界面', () => {
  let state = startCheck()
  const sequence: InputSignal[] = [
    { type: 'turn', turn: 1, gap: false },
    { type: 'ignored', reason: 'held', gap: true },
    { type: 'down', key: 2, gap: false },
    { type: 'up', key: 2, gap: false },
  ]
  for (let i = 0; i < 60000; i++) state = checkSignal(state, sequence[i % sequence.length])
  assert.deepEqual(checkProgress(state), { done: 2, next: 0, ignored: 10000 })
  assert.equal(displayCount(9999), '9999')
  for (const n of [state.spots[1].count, state.spots[11].count, state.gaps, state.ignored.held]) {
    assert.equal(n, 10000)
    assert.equal(displayCount(n), '9999+')
  }
  assert.ok(JSON.stringify(state).length < 800)
  assert.doesNotMatch(JSON.stringify(state), /序号|sequence|buffer|device|reportId|payload|timestamp/i)
})

test('记录区分覆盖与按提示核对，保留零号错位、暂停与未松开状态', () => {
  const source = { physical: false, model: 'Rev D', lost: false, platform: 'Win32', version: '0.27.0' }
  const example = new ExampleInputs()
  let s = startCheck()
  for (let i = 0; i < 12; i++) s = example.tap(i).reduce(checkSignal, s)
  const free = checkRecord(s, source)
  assert.match(free, /Windows.*\n模拟演示.*\n输入覆盖 12\/12\n逐项核对未开始/)
  assert.doesNotMatch(free, /Rev D|实体输入/)
  s = postpone(toggleGuide(s))
  s = example.tap(0).reduce(checkSignal, s)
  assert.match(checkRecord(s, source), /提示 K02，收到 K01/)
  s = example.tap(1).reduce(checkSignal, s)
  s = example.edge(7, true).reduce(checkSignal, toggleGuide(s))
  const paused = checkRecord(s, source)
  assert.match(paused, /逐项核对 1\/12（已暂停）\n待核对 · K01、K03/)
  assert.match(paused, /未松开 · K08/)
  assert.match(paused, /K01 2　K02 2　K03 1/)
})

const demo = { physical: false, model: '', lost: false, platform: 'Win32', version: '0.27.0' }

test('逐项纠正按原提示判定，暂跳、暂停、自由按对和按住均不能代替复测', () => {
  const sim = new ExampleInputs()
  let s = toggleGuide(startCheck())
  const tap = (i: number) => {
    s = sim.tap(i).reduce(checkSignal, s)
  }
  tap(0)
  tap(2)
  const before = s
  tap(2)
  s = toggleGuide(s)
  tap(1)
  s = postpone(toggleGuide(resumeCheck(s, [])))
  tap(0)
  tap(2)
  const partial = checkRecord(s, demo)
  assert.match(partial, /错位复核 · 已纠正 1 项，待复测 1 项/)
  assert.match(partial, /提示 K02，收到 K03 · K02 待复测/)
  assert.match(partial, /提示 K03，收到 K01 · K03 已纠正/)
  for (let i = 3; i < 12; i++) tap(i)
  s = sim.edge(1, true).reduce(checkSignal, s)
  assert.match(checkRecord(s, demo), /K02 待复测/)
  s = sim.edge(1, false).reduce(checkSignal, s)
  assert.match(checkRecord(s, demo), /逐项核对 12\/12\n错位复核 · 已纠正 2 项，待复测 0 项/)
  assert.match(checkRecord(before, demo), /已纠正 0 项，待复测 1 项\n提示 K02，收到 K03 · K02 待复测/)
})

test('同轮 132 种错位各重复两次，按原提示合并为 12 行，按固定位置排序', () => {
  const sim = new ExampleInputs()
  let s = toggleGuide(startCheck())
  const expected = checks.map((name, i) => {
    for (let j = checks.length - 1; j >= 0; j--) {
      if (j === i) continue
      for (let repeat = 0; repeat < 2; repeat++) s = sim.tap(j).reduce(checkSignal, s)
    }
    s = sim.tap(i).reduce(checkSignal, s)
    const seen = checks.filter((x) => x !== name).join('、')
    return `提示 ${name}，收到 ${seen} · ${name} 已纠正`
  })
  const text = checkRecord(s, demo)
  assert.match(text, /错位复核 · 已纠正 12 项，待复测 0 项/)
  assert.deepEqual(
    text.split('\n').filter((line) => line.startsWith('提示 ')),
    expected,
  )
  assert.ok(s.spots.every((spot) => spot.count === 23))
})

test('即时错键提示与完整错位分开，混按、跨模式、隐藏和跳变的松开不留错位', () => {
  const sim = new ExampleInputs()
  let s = toggleGuide(startCheck())
  for (const reason of ['mixed', 'toggle', 'hidden', 'gap']) {
    s = sim.edge(2, true).reduce(checkSignal, s)
    assert.match(checkRecord(s, demo), /按住中 · 提示 K01，收到 K03/)
    assert.doesNotMatch(checkRecord(s, demo), /错位复核/)
    if (reason === 'mixed') s = sim.tap(11).reduce(checkSignal, s)
    if (reason === 'toggle') s = toggleGuide(toggleGuide(s))
    if (reason === 'hidden') s = resumeCheck(s, [3])
    if (reason === 'gap') s = checkSignal(s, { type: 'ignored', reason: 'held', gap: true })
    s = sim.edge(2, false).reduce(checkSignal, s)
    assert.doesNotMatch(checkRecord(s, demo), /错位复核|收到 K03/)
  }
  for (let i = 0; i < 12; i++) s = sim.tap(i).reduce(checkSignal, s)
  assert.equal(checkProgress(s).done, 12)
  assert.doesNotMatch(checkRecord(s, demo), /错位复核|已纠正|待复测/)
})

test('记录只带固定来源与聚合计数，断开后可复核，型号与系统信息不透传', () => {
  const s = startCheck([0])
  s.ignored.invalid = s.gaps = s.spots[8].count = 10000
  const source = { physical: true, model: 'G-ER.1', lost: true, platform: 'MacIntel', version: '0.27.0' }
  const before = structuredClone(s)
  const text = checkRecord(s, source)
  assert.deepEqual(s, before)
  assert.match(text, /v0\.27\.0 · macOS.*\n实体输入 · G-ER\.1（已断开/)
  assert.match(text, /未松开 · 按下旋钮/)
  assert.match(text, /K09 9999\+/)
  assert.match(text, /格式不符 9999\+　序号跳变 9999\+/)
  const extra = { ...source, platform: 'Win32-private', model: 'private', version: '1.0.0-private' }
  const safe = checkRecord(s, extra)
  assert.doesNotMatch(safe, /private/)
  assert.match(safe, /版本未知 · Windows.*\n实体输入 · 型号未确认/)
})

test('检查面板和模拟输入不依赖模型、凭据、存储、USB 写入或其他应用数据', () => {
  for (const path of [
    'src/device/input-check.ts',
    'src/device/check-record.ts',
    'src/renderer/InputCheck.tsx',
    'src/renderer/InputRecord.tsx',
  ]) {
    const preview = path.endsWith('/InputRecord.tsx')
    let source = readFileSync(path, 'utf8')
    if (preview) {
      // The preview can read the OS family and write its displayed text, never read the clipboard.
      assert.equal(source.match(/navigator\./g)?.length, 2)
      source = source
        .replace('navigator.platform', '')
        .replace('navigator.clipboard.writeText(snapshot)', '')
    }
    assert.doesNotMatch(
      source,
      /window\.(?!(?:add|remove)EventListener\('blur')|fetch\(|new WebSocket|sendFeatureReport|navigator\.|localStorage|indexedDB|console\.|\.virtualKey\(|\.enable\(|\.connect\(|\.setMapping\(|useApp\(/,
    )
    for (const m of source.matchAll(/from '([^']+)'/g))
      assert.ok(
        [
          './protocol',
          '../device',
          '../device/protocol',
          '../shared/layouts',
          '../device/input-check',
          '../device/check-record',
          ...(path.endsWith('/InputCheck.tsx') ? ['./InputRecord'] : []),
          ...(path.endsWith('/check-record.ts') ? ['./input-check'] : []),
          ...(preview ? ['./ui', '../../package.json'] : []),
          'react',
          'react-dom',
          '@phosphor-icons/react',
        ].includes(m[1]),
        m[1],
      )
  }
})

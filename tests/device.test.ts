import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import type { BrowserWindow, Session } from 'electron'
import { Device, presets, defaultMapping, type DeviceState, type Action } from '../src/device/index'
import { installHid } from '../src/device/permissions'
import type { Port, Hid, InputSignal } from '../src/device/protocol'

class FakePort extends EventTarget implements Port {
  productName = 'SU7 G-ER.1 Engineering'
  vendorId = 0xcafe
  productId = 0x4006
  collections = [
    {
      usagePage: 0xff00,
      usage: 1,
      inputReports: [{ reportId: 0, items: [{ reportCount: 64, reportSize: 8 }] }],
      featureReports: [{ reportId: 0, items: [{ reportCount: 64, reportSize: 8 }] }],
    },
  ]
  opened = false
  writes: Uint8Array[] = []
  mutate = (_reply: Uint8Array) => {}
  beforeReply = async () => {}
  leadingZero = true
  async open() {
    this.opened = true
  }
  async close() {
    this.opened = false
  }
  async sendFeatureReport(id: number, bytes: Uint8Array) {
    assert.equal(id, 0)
    assert.equal(this.opened, true)
    assert.equal(bytes.length, 64)
    assert.deepEqual([...bytes.slice(0, 6)], [83, 85, 55, 1, 1, 0])
    assert.ok(bytes[6] || bytes[7])
    assert.equal(
      bytes.subarray(8).some((b) => b !== 0),
      false,
    )
    this.writes.push(bytes.slice())
  }
  async receiveFeatureReport(id: number) {
    assert.equal(id, 0)
    const reply = this.writes.at(-1)!.slice()
    reply.set([...Buffer.from('SU7-GER1'), 9, 1, 5], 8)
    this.mutate(reply)
    await this.beforeReply()
    const frame = Uint8Array.from([99, ...(this.leadingZero ? [0] : []), ...reply, 99])
    return new DataView(frame.buffer, 1, frame.length - 2)
  }
  input(seq: number, kind: number, key: number, value: number, reportId = 0, size = 64) {
    const data = new DataView(new ArrayBuffer(size + 4), 2, size)
    new Uint8Array(data.buffer, 2).set([83, 85, 55, 1, 128, 0, 0, 0, kind, key, value])
    data.setUint32(12, seq, true)
    this.dispatchEvent(Object.assign(new Event('inputreport'), { device: this, reportId, data }))
  }
}

function setup() {
  const port = new FakePort()
  const hid: Hid = Object.assign(new EventTarget(), {
    async requestDevice({ filters }: Parameters<Hid['requestDevice']>[0]) {
      assert.deepEqual(
        filters.map((f) => [f.vendorId, f.productId, f.usagePage, f.usage]),
        [
          [0xcafe, 0x4006, 0xff00, 1],
          [0xcafe, 0x4004, 0xff00, 1],
        ],
      )
      return [port]
    },
  })
  const state: DeviceState = { status: 'offline', enabled: false, error: '' }
  const actions: Action[] = []
  const device = new Device(
    (a) => actions.push(a),
    (s) => Object.assign(state, s),
    hid,
  )
  const unplug = () => hid.dispatchEvent(Object.assign(new Event('disconnect'), { device: port }))
  return { port, device, hid, state, actions, unplug }
}

test('检查只接受本次已验证设备，拒绝未连接、正在验证、错误身份和重复打开', async () => {
  const { device, port, actions, state } = setup()
  const received: InputSignal[] = []
  const observer = { sample: (s: InputSignal) => received.push(s), disconnected: () => assert.fail() }
  assert.equal(device.inspect(observer), undefined)
  port.mutate = (reply) => {
    reply[5] = 8
  }
  const pending = device.connect()
  assert.equal(device.inspect(observer), undefined)
  await pending
  assert.equal(device.inspect(observer), undefined)
  port.mutate = () => {}
  await device.connect()
  const session = device.inspect(observer)!
  assert.equal(session.model, 'G-ER.1')
  assert.equal(device.inspect(observer), undefined)
  device.enable(true)
  assert.equal(state.enabled, false)
  // Report dispatched by a different port, even if it claims the same model.
  const other = new FakePort()
  await other.open()
  port.dispatchEvent(
    Object.assign(new Event('inputreport'), {
      device: other,
      reportId: 0,
      data: new DataView(new ArrayBuffer(64)),
    }),
  )
  assert.equal(received.length, 0)
  port.input(2, 1, 8, 1)
  port.input(3, 1, 8, 0)
  port.input(4, 1, 9, 1)
  port.input(5, 1, 9, 0)
  port.input(6, 3, 0, -1)
  port.input(7, 3, 0, 1)
  port.input(8, 2, 0, 1)
  port.input(9, 2, 0, 0)
  assert.deepEqual(
    received.map((s) => s.type),
    ['down', 'up', 'down', 'up', 'turn', 'turn', 'down', 'up'],
  )
  assert.deepEqual(actions, [])
  assert.equal(port.writes.length, 2)
  session.close()
  port.input(10, 1, 1, 1)
  assert.equal(received.length, 8)
  assert.deepEqual(actions, [])
  device.dispose()
  assert.equal(device.inspect(observer), undefined)
})

test('映射已启用时，输入检查独占报文，期间无虚拟、面板或实际动作，退出时按住不补发', async () => {
  const { device, port, actions, state } = setup()
  const lights: unknown[] = []
  device.observe((k) => lights.push(k))
  device.setMapping(defaultMapping.with(8, 'continue'))
  await device.connect()
  device.enable(true)
  const events: InputSignal[] = []
  const check = device.inspect({ sample: (e) => events.push(e), disconnected: () => assert.fail() })!
  port.input(0xfffffffe, 1, 9, 1)
  port.input(0xffffffff, 1, 9, 1)
  port.input(0, 1, 9, 1)
  port.input(0, 1, 9, 0)
  port.input(1, 3, 0, 1)
  device.virtualKey(0)
  device.turn(-1)
  device.press()
  assert.deepEqual(check.held(), [9])
  assert.deepEqual(
    events.map((e) => (e.type === 'ignored' ? e.reason : e.type)),
    ['down', 'held', 'held', 'duplicate', 'turn'],
  )
  assert.deepEqual(actions, [])
  assert.deepEqual(lights, [])
  check.close()
  check.close()
  assert.deepEqual(check.held(), [])
  port.input(2, 1, 9, 1)
  port.input(3, 1, 9, 0)
  assert.equal(state.enabled, true)
  assert.deepEqual(actions, [])
  port.input(4, 1, 9, 1)
  port.input(5, 1, 9, 0)
  assert.deepEqual(actions, ['continue'])
  assert.deepEqual(lights, [8])
  assert.equal(port.writes.length, 1)
  assert.equal(events.length, 5)
  device.dispose()
})

test('实体检查断开后冻结，旧检查句柄不能结束重新连接后的新检查', async () => {
  const { device, port, actions, state, unplug } = setup()
  port.productName = 'SU7 Rev D Engineering'
  port.productId = 0x4004
  port.mutate = (r) => r.set([...Buffer.from('SU7-RevD'), 9, 1, 3], 8)
  const data: InputSignal[] = []
  let ended = 0
  const listener = {
    sample: (s: InputSignal) => data.push(s),
    disconnected: () => {
      ended++
    },
  }
  await device.connect()
  device.enable(true)
  const old = device.inspect(listener)!
  assert.equal(old.model, 'Rev D')
  port.input(120, 1, 1, 1)
  assert.deepEqual(old.held(), [1])
  unplug()
  assert.equal(ended, 1)
  assert.equal(state.enabled, false)
  port.input(121, 1, 1, 0)
  assert.deepEqual(old.held(), [])
  await device.connect()
  assert.equal(state.enabled, false)
  device.enable(true)
  const fresh = device.inspect(listener)!
  old.close()
  port.input(1, 2, 0, 1)
  assert.deepEqual(fresh.held(), [0])
  assert.deepEqual(
    data.map((e) => e.type),
    ['down', 'down'],
  )
  assert.deepEqual(actions, [])
  device.enable(false)
  assert.equal(state.enabled, false)
  device.disconnect()
  unplug()
  fresh.close()
  assert.equal(ended, 2)
  assert.equal(port.writes.length, 2)
  device.dispose()
})

test('检查窗口隐藏时只更新物理按下状态，不计数，不在恢复后执行旧动作', async (t) => {
  const desc = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const doc = { hidden: false }
  Object.defineProperty(globalThis, 'document', { value: doc, configurable: true })
  t.after(() => {
    if (desc) Object.defineProperty(globalThis, 'document', desc)
    else Reflect.deleteProperty(globalThis, 'document')
  })
  const { device, port, actions } = setup()
  await device.connect()
  device.enable(true)
  const samples: InputSignal[] = []
  const session = device.inspect({ sample: (m) => samples.push(m), disconnected: () => assert.fail() })!
  doc.hidden = true
  port.input(0, 1, 2, 1)
  port.input(1, 1, 2, 0)
  port.input(2, 1, 1, 1)
  port.input(3, 3, 0, 1)
  assert.deepEqual(samples, [])
  assert.deepEqual(session.held(), [1])
  doc.hidden = false
  session.close()
  port.input(4, 1, 1, 1)
  port.input(5, 1, 1, 0)
  assert.deepEqual(actions, [])
  port.input(6, 1, 1, 1)
  assert.deepEqual(actions, ['continue'])
  device.dispose()
})

test('虚拟九键、旋转及按压使用同一映射，K08/K09 默认留空', () => {
  const { device, actions } = setup()
  defaultMapping.forEach((_, i) => device.virtualKey(i))
  device.turn(-1)
  device.turn(1)
  device.press()
  assert.deepEqual(actions, [
    'continue',
    'stop',
    'new',
    'prev',
    'confirm',
    'next',
    'mode',
    'prev',
    'next',
    'confirm',
  ])
  device.setMapping(['none', 'stop', 'new', 'prev', 'confirm', 'next', 'mode', 'memory', 'continue'])
  device.virtualKey(0)
  device.virtualKey(7)
  device.virtualKey(8)
  assert.deepEqual(actions.slice(-2), ['memory', 'continue'])
  device.dispose()
  device.press()
  assert.equal(actions.length, 12)
})

test('续聊清单与聊天常用语仅在改绑后生效，旧方案和旋钮动作保持不变', () => {
  const { device, actions } = setup()
  for (const preset of presets) {
    assert.ok(!preset.mapping.includes('resume') && !preset.mapping.includes('phrases'))
  }
  const keys = defaultMapping.with(2, 'resume').with(6, 'phrases')
  device.setMapping(keys)
  keys[2] = 'continue'
  device.setMapping(['stop', 'phrases']) // Incomplete assignments must not replace the saved map.
  device.virtualKey(2)
  device.turn(1)
  device.press()
  device.virtualKey(6)
  device.virtualKey(3)
  device.virtualKey(4)
  assert.deepEqual(actions, ['resume', 'next', 'confirm', 'phrases', 'prev', 'confirm'])
  device.setMapping(defaultMapping)
  for (const i of [0, 1, 2, 6, 7, 8]) device.virtualKey(i)
  assert.deepEqual(actions.slice(6), ['continue', 'stop', 'new', 'mode'])
  device.dispose()
})

test('合成报文触发清单、常用语和旋钮动作，屏蔽未启用、按住重报、重复和过期输入', async () => {
  const { port, device, actions, unplug, state } = setup()
  device.setMapping(defaultMapping.with(2, 'resume').with(6, 'phrases'))
  await device.connect()
  port.input(1, 1, 3, 1)
  device.enable(true)
  port.input(2, 1, 3, 1) // Held before enabling.
  port.input(3, 1, 3, 0)
  port.input(4, 1, 3, 1)
  port.input(4, 1, 3, 1)
  port.input(5, 1, 3, 0)
  port.input(6, 3, 0, 1)
  port.input(7, 2, 0, 1)
  port.input(8, 2, 0, 1)
  port.input(9, 2, 0, 0)
  port.input(6, 1, 7, 1)
  device.enable(false)
  port.input(10, 1, 7, 1)
  port.input(11, 1, 7, 0)
  assert.deepEqual(actions, ['resume', 'next', 'confirm'])
  unplug()
  port.input(12, 1, 7, 1)
  await device.connect()
  assert.equal(state.enabled, false)
  port.input(1, 1, 7, 1)
  port.input(2, 1, 7, 0)
  device.enable(true)
  port.input(3, 1, 7, 1)
  port.input(4, 1, 7, 0)
  port.input(5, 3, 0, -1)
  port.input(6, 2, 0, 1)
  assert.deepEqual(actions, ['resume', 'next', 'confirm', 'phrases', 'prev', 'confirm'])
  assert.deepEqual(
    port.writes.map((frame) => frame[4]),
    [1, 1],
  )
  device.dispose()
})

test('真实传输适配器在合成 RB 报文上显式启用，按下只触发一次，旋钮预选后确认', async () => {
  const { device, port, state, actions } = setup()
  await device.connect()
  assert.deepEqual(state, { status: 'connected', enabled: false, error: '' })
  port.input(1, 1, 1, 1)
  port.input(2, 1, 1, 0)
  device.enable(true)
  port.input(3, 1, 1, 1)
  port.input(3, 1, 1, 1)
  port.input(4, 1, 1, 1) // still held
  port.input(5, 1, 1, 0)
  port.input(3, 1, 1, 1) // delayed replay
  port.input(6, 1, 2, 1)
  port.input(7, 1, 2, 0)
  port.input(8, 3, 0, 1)
  port.input(8, 3, 0, 1)
  port.input(9, 3, 0, -1)
  port.input(10, 2, 0, 1)
  port.input(11, 2, 0, 0)
  device.setMapping(['memory', ...defaultMapping.slice(1)])
  port.input(12, 1, 1, 1)
  assert.deepEqual(actions, ['continue', 'stop', 'next', 'prev', 'confirm', 'memory'])
  assert.deepEqual(
    port.writes.map((w) => w[4]),
    [1],
  )
  device.dispose()
})

test('拒绝标准键盘、损坏报文和越界键，32 位序号回卷不重复', async () => {
  const { device, port, actions } = setup()
  await device.connect()
  device.enable(true)
  port.input(1, 1, 1, 1, 1)
  port.input(1, 1, 1, 1, 0, 17)
  port.input(1, 1, 1, 1, 0, 63)
  port.input(1, 1, 1, 2)
  port.input(1, 1, 0, 1)
  port.input(1, 1, 10, 1)
  port.input(1, 2, 1, 1)
  port.input(1, 3, 0, 2)
  port.input(0xffffffff, 3, 0, 1)
  port.input(0, 3, 0, 1)
  port.input(0xffffffff, 3, 0, 1)
  assert.deepEqual(actions, ['next', 'next'])
  device.dispose()
})

test('拔线清除授权，虚拟操作独立可用；手动重连后单次按下只有一次动作', async () => {
  const { device, port, actions, state, unplug } = setup()
  for (let i = 0; i < 3; i++) {
    await Promise.all([device.connect(), device.connect()])
    assert.equal(state.enabled, false)
    device.enable(true)
    port.input(1, 1, 1, 1)
    unplug()
    assert.equal(state.status, 'offline')
    assert.equal(state.enabled, false)
    assert.equal(port.opened, false)
    port.input(2, 1, 2, 1)
    device.virtualKey(2)
  }
  assert.deepEqual(actions, ['continue', 'new', 'continue', 'new', 'continue', 'new'])
  assert.equal(port.writes.length, 3)
})

test('错误产品、厂商、集合、Feature 或 IN 报告均不打开', async () => {
  const changes: ((d: FakePort) => void)[] = [
    (d) => (d.productId = 0x4005),
    (d) => (d.vendorId = 1),
    (d) => (d.productName = 'SU7 Rev D Engineering'),
    (d) => (d.collections[0].usagePage = 1),
    (d) => (d.collections[0].featureReports[0].reportId = 2),
    (d) => (d.collections[0].inputReports[0].items[0].reportCount = 17),
  ]
  for (const change of changes) {
    const { port, device, state } = setup()
    change(port)
    await device.connect()
    assert.equal(state.status, 'offline')
    assert.ok(state.error)
    assert.equal(port.writes.length, 0)
  }
})

test('错误型号、版本、能力、事务、状态及 AUDIO_BUSY=8 均不显示成功', async () => {
  for (const offset of [0, 3, 4, 6, 8, 16, 17, 18, 5]) {
    const { port, device, state } = setup()
    port.mutate = (reply) => {
      reply[offset] = offset === 5 ? 8 : reply[offset] ^ 1
    }
    await device.connect()
    assert.equal(state.status, 'offline')
    assert.ok(state.error)
    if (offset === 5) assert.match(state.error, /AUDIO_BUSY/)
    assert.equal(port.opened, false)
  }
})

test('Rev D 工程固件的独立能力与无前导零 64 字节响应', async () => {
  const { port, device, state } = setup()
  port.productId = 0x4004
  port.productName = 'SU7 Rev D Engineering'
  port.leadingZero = false
  port.mutate = (reply) => reply.set([...Buffer.from('SU7-RevD'), 9, 1, 3], 8)
  await device.connect()
  assert.equal(state.status, 'connected')
  device.dispose()
})

test('取消或系统拒绝授权后不接收实体按键，仍可用虚拟设备', async () => {
  const { hid, device, state, actions, port } = setup()
  hid.requestDevice = async () => []
  await device.connect()
  assert.equal(state.status, 'offline')
  hid.requestDevice = async () => {
    throw new DOMException('拒绝', 'NotAllowedError')
  }
  await device.connect()
  device.enable(true)
  port.input(1, 1, 1, 1)
  device.virtualKey(0)
  assert.deepEqual(actions, ['continue'])
  assert.match(state.error, /授权/)
  assert.equal(port.writes.length, 0)
})

test('拔线后旧身份确认不能激活新连接或误关已重连的同一对象', async () => {
  const { port, device, state, actions, unplug } = setup()
  let notify!: () => void, release!: () => void
  const started = new Promise<void>((resolve) => {
    notify = resolve
  })
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  port.beforeReply = () => {
    notify()
    return pending
  }
  const old = device.connect()
  await started
  assert.equal(state.status, 'connecting')
  device.enable(true)
  port.input(1, 1, 1, 1)
  unplug()
  await old
  port.beforeReply = async () => {}
  await device.connect()
  device.enable(true)
  release()
  await new Promise((resolve) => setImmediate(resolve))
  port.input(1, 1, 1, 1)
  assert.equal(state.status, 'connected')
  assert.deepEqual(actions, ['continue'])
  device.dispose()
})

test('Electron 只允许本地主窗口经选择器授权已知设备，拒绝跨窗口、媒体和非目标设备', async () => {
  let check!: NonNullable<Parameters<Session['setPermissionCheckHandler']>[0]>
  let request!: NonNullable<Parameters<Session['setPermissionRequestHandler']>[0]>
  const session = Object.assign(new EventEmitter(), {
    setPermissionCheckHandler(fn: typeof check) {
      check = fn
    },
    setPermissionRequestHandler(fn: typeof request) {
      request = fn
    },
  })
  const mainFrame = { url: 'file:///dist/index.html' }
  const win = Object.assign(new EventEmitter(), {
    webContents: { session, mainFrame, getURL: () => mainFrame.url, isDestroyed: () => false },
  }) as unknown as BrowserWindow
  const real = {
    deviceId: 'target',
    name: 'SU7 G-ER.1 Engineering',
    vendorId: 0xcafe,
    productId: 0x4006,
    collections: [{ usagePage: 0xff00, usage: 1 }],
  }
  const others = [
    { ...real, deviceId: 'wrong', productId: 0x4005 },
    { ...real, collections: [] },
  ]
  const seen: string[] = []
  let answer: string | undefined
  installHid(win, mainFrame.url, async (_, list) => {
    seen.push(...list.map((d) => d.deviceId))
    return answer
  })
  const details = { isMainFrame: true, requestingUrl: mainFrame.url }
  assert.equal(check(win.webContents, 'hid', 'file://', details), true)
  assert.equal(check(null, 'hid', 'file://', details), false)
  assert.equal(check(win.webContents, 'hid', 'file://', { ...details, isMainFrame: false }), false)
  assert.equal(check(win.webContents, 'media', 'file://', details), false)
  assert.equal(
    check(win.webContents, 'hid', 'https://example.com', {
      ...details,
      requestingUrl: 'https://example.com/',
    }),
    false,
  )
  request(win.webContents, 'media', (grant) => assert.equal(grant, false), details)
  function select(frame: unknown, deviceList: object[]) {
    return new Promise((resolve) =>
      session.emit('select-hid-device', { preventDefault() {} }, { frame, deviceList }, resolve),
    )
  }
  assert.equal(await select(null, [real]), undefined)
  assert.equal(await select(mainFrame, others), undefined)
  assert.equal(await select(mainFrame, [...others, real]), undefined)
  answer = 'target'
  assert.equal(await select(mainFrame, [...others, real]), 'target')
  mainFrame.url = 'file:///unexpected.html'
  assert.equal(await select(mainFrame, [real]), undefined)
  assert.deepEqual(seen, ['target', 'target'])
  win.emit('closed')
  assert.equal(session.listenerCount('select-hid-device'), 0)
})

test('未收到身份回执时超时关闭，迟到的回执不会使状态恢复为成功', async () => {
  const { device, port, state } = setup()
  let release!: () => void
  port.beforeReply = () =>
    new Promise<void>((resolve) => {
      release = resolve
    })
  await device.connect()
  assert.equal(state.status, 'offline')
  assert.match(state.error, /超时/)
  assert.equal(port.opened, false)
  release()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(state.status, 'offline')
  device.dispose()
})

test('编程与日常方案保留兼容键，快速提问不触发继续，虚拟与实体共用观察回调', async () => {
  const { port, device, actions } = setup()
  const lit: (number | string)[] = []
  const remove = device.observe((control) => lit.push(control))
  for (const preset of presets) {
    assert.equal(preset.mapping.length, 9)
    assert.deepEqual(preset.mapping.slice(7), ['none', 'none'])
  }
  const code = presets.find((p) => p.name === '编程')!
  assert.equal(code.dial, 'room')
  device.setMapping(code.mapping)
  device.virtualKey(2)
  device.virtualKey(7)
  device.turn(-1)
  device.press()
  await device.connect()
  device.enable(true)
  port.input(1, 1, 3, 1)
  port.input(2, 1, 3, 0)
  const day = presets.find((p) => p.name === '日常')!
  assert.equal(day.dial, 'person')
  device.setMapping(day.mapping)
  port.input(3, 1, 7, 1)
  remove()
  device.turn(1)
  assert.deepEqual(lit, [2, 'left', 'knob', 2, 6])
  assert.deepEqual(actions, ['ask', 'prev', 'confirm', 'ask', 'memory', 'next'])
  device.dispose()
})

import { compatible, filters, identify, Reports, type Hid, type InputSignal, type Port } from './protocol'

export const actions = [
  'continue',
  'stop',
  'new',
  'prev',
  'confirm',
  'next',
  'mode',
  'memory',
  'ask',
  'resume',
  'phrases',
  'inbox',
  'none',
] as const
export type Action = (typeof actions)[number]
export const defaultMapping: Action[] = [
  'continue',
  'stop',
  'new',
  'prev',
  'confirm',
  'next',
  'mode',
  'none',
  'none',
]
// Changing profiles never changes conversation mode or enables the USB mapping.
export const presets: { name: string; dial: 'person' | 'room'; mapping: Action[] }[] = [
  { name: '默认', dial: 'person', mapping: defaultMapping },
  {
    name: '日常',
    dial: 'person',
    mapping: ['continue', 'stop', 'new', 'prev', 'confirm', 'next', 'memory', 'none', 'none'],
  },
  {
    name: '编程',
    dial: 'room',
    mapping: ['continue', 'stop', 'ask', 'prev', 'confirm', 'next', 'new', 'none', 'none'],
  },
]
export interface DeviceState {
  status: 'offline' | 'connecting' | 'connected'
  enabled: boolean
  error: string
}

export function deviceLabel(hw: DeviceState, virtual: boolean) {
  if (hw.status === 'connected') return '实体已验证'
  if (hw.status === 'connecting') return '验证中'
  return virtual ? '虚拟设备' : '未连接'
}

export type Control = number | 'left' | 'right' | 'knob'
type Input = Event & { device: Port; reportId: number; data: DataView }
type Inspection = { sample(signal: InputSignal): void; disconnected(): void }

// Deliberately no keydown/globalShortcut listener. Only vendor reports can trigger
// physical actions. The application decides which current chat accepts each action.
export class Device {
  private mapping = defaultMapping.slice()
  private state: DeviceState = { status: 'offline', enabled: false, error: '' }
  private session?: AbortController
  private port?: Port
  private reports = new Reports()
  private inspection?: Inspection
  private disposed = false
  private readonly observers = new Set<(key: Control) => void>()

  constructor(
    private readonly onAction: (action: Action) => void,
    private readonly onState: (state: DeviceState) => void,
    private readonly hid = (globalThis.navigator as Navigator & { hid?: Hid })?.hid,
  ) {}

  setMapping(mapping: readonly Action[]) {
    if (mapping.length === 9 && Array.from(mapping).every((a) => actions.includes(a))) {
      this.mapping = mapping.slice()
    }
  }

  // Only the control identifier reaches the panel, never USB reports or chat content.
  observe(listener: (key: Control) => void) {
    this.observers.add(listener)
    return () => {
      this.observers.delete(listener)
    }
  }

  // Exclusive, temporary routing for one verified connection. Keep the
  // decoder running so a key held across the boundary never fires on exit.
  inspect(listener: Inspection) {
    const port = this.port
    if (this.disposed || this.inspection || this.state.status !== 'connected' || !port?.opened) return
    const current = (this.inspection = { sample: listener.sample, disconnected: listener.disconnected })
    return {
      model: port.productId === 0x4006 ? 'G-ER.1' : 'Rev D',
      held: () => (this.inspection === current ? this.reports.pressedKeys() : []),
      close: () => {
        if (this.inspection === current) this.inspection = undefined
      },
    }
  }

  private fire(action: Action, key: Control) {
    if (this.disposed || this.inspection || !action || action === 'none') return
    this.observers.forEach((listener) => listener(key))
    this.onAction(action)
  }

  virtualKey(index: number) {
    this.fire(this.mapping[index], index)
  }
  turn(dir: -1 | 1) {
    this.fire(dir === 1 ? 'next' : 'prev', dir === 1 ? 'right' : 'left')
  }
  press() {
    this.fire('confirm', 'knob')
  }

  private publish(state: DeviceState) {
    this.state = state
    if (!this.disposed) this.onState({ ...state })
  }

  enable(enabled: boolean) {
    if (this.state.status === 'connected' && (!enabled || !this.inspection))
      this.publish({ ...this.state, enabled })
  }

  private readonly input = (event: Event) => {
    const { device, reportId, data } = event as Input
    if (device !== this.port || !device.opened || this.state.status !== 'connected') return
    const step = this.reports.read(reportId, data)
    if (globalThis.document?.hidden) return
    if (this.inspection) return this.inspection.sample(step)
    if (!this.state.enabled || step.type === 'ignored' || step.type === 'up') return
    if (step.type === 'turn') this.turn(step.turn)
    else if (step.key === 0) this.press()
    else this.virtualKey(step.key - 1)
  }

  private readonly unplugged = (event: Event) => {
    if ((event as Input).device === this.port) this.drop('SU7 已拔出，重新连接后请再次启用映射。')
  }

  private drop(error: string) {
    const inspection = this.inspection
    this.inspection = undefined
    this.session?.abort()
    this.session = undefined
    this.hid?.removeEventListener('disconnect', this.unplugged)
    const port = this.port
    this.port = undefined
    port?.removeEventListener('inputreport', this.input)
    if (port?.opened) void port.close().catch(() => {})
    this.publish({ status: 'offline', enabled: false, error })
    if (!this.disposed) inspection?.disconnected()
  }

  async connect(): Promise<void> {
    if (this.disposed || this.session) return
    if (!this.hid) return this.drop('当前环境不支持 WebHID。')
    const session = (this.session = new AbortController())
    this.publish({ status: 'connecting', enabled: false, error: '' })
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const choices = await this.hid.requestDevice({ filters })
      if (session.signal.aborted) return
      const candidates = choices.filter(compatible)
      if (candidates.length !== 1) return this.drop('未授权或未找到唯一兼容的 SU7 接口，请检查连接后重试。')
      const port = (this.port = candidates[0])
      this.hid.addEventListener('disconnect', this.unplugged)
      // Start the timeout only after the user has finished choosing a device.
      const handshake = async () => {
        await port.open()
        if (session.signal.aborted) {
          if (this.port !== port && port.opened) await port.close()
          return
        }
        await identify(port, session.signal)
      }
      await Promise.race([
        handshake(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('SU7 身份确认超时，请重新连接。')), 3000)
          session.signal.addEventListener('abort', () => reject(session.signal.reason), { once: true })
        }),
      ])
      if (session.signal.aborted) return
      if (!port.opened) return this.drop('设备已断开，请重新连接。')
      this.reports = new Reports()
      port.addEventListener('inputreport', this.input)
      this.publish({ status: 'connected', enabled: false, error: '' })
    } catch (error) {
      if (!session.signal.aborted) {
        this.drop(
          error instanceof Error && error.name === 'Error'
            ? error.message
            : '无法访问 SU7，请检查系统授权或设备是否正被其他工具占用。',
        )
      }
    } finally {
      clearTimeout(timer)
    }
  }

  disconnect() {
    this.drop('')
  }

  dispose() {
    this.observers.clear()
    this.disposed = true
    this.disconnect()
  }
}

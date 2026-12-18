// Based on the G-ER.1-RB configurator/usb.js and protocol/hid/su7_feature.c.
// Only identity queries are sent. There is no generic output or save command.
const boards = [
  { productId: 0x4006, name: 'SU7 G-ER.1 Engineering', identity: 'SU7-GER1' },
  { productId: 0x4004, name: 'SU7 Rev D Engineering', identity: 'SU7-RevD' },
]
export const filters = boards.map(({ productId }) => ({
  vendorId: 0xcafe,
  productId,
  usagePage: 0xff00,
  usage: 1,
}))
export function board(vendorId: number, productId: number, name: string) {
  return boards.find((b) => vendorId === 0xcafe && b.productId === productId && b.name === name)
}

interface Report {
  reportId: number
  items: { reportSize: number; reportCount: number }[]
}
interface Collection {
  usagePage: number
  usage: number
  inputReports: Report[]
  featureReports: Report[]
}
export interface Port extends EventTarget {
  vendorId: number
  productId: number
  productName: string
  collections: Collection[]
  opened: boolean
  open(): Promise<void>
  close(): Promise<void>
  sendFeatureReport(reportId: number, data: Uint8Array): Promise<void>
  receiveFeatureReport(reportId: number): Promise<DataView>
}
export interface Hid extends EventTarget {
  requestDevice(options: { filters: typeof filters }): Promise<Port[]>
}

function fixedWidth(reports: Report[]) {
  return reports?.some(
    (r) => r.reportId === 0 && r.items?.reduce((sum, i) => sum + i.reportSize * i.reportCount, 0) === 512,
  )
}
export function compatible(d: Port) {
  return (
    !!board(d.vendorId, d.productId, d.productName) &&
    d.collections.some(
      (c) =>
        c.usagePage === 0xff00 &&
        c.usage === 1 &&
        fixedWidth(c.featureReports) &&
        fixedWidth(c.inputReports),
    )
  )
}

const prefix = [0x53, 0x55, 0x37, 1]
const starts = (bytes: Uint8Array, head: number[]) => head.every((b, i) => bytes[i] === b)
const status = [
  '',
  '报文格式无效',
  '协议版本不兼容',
  '设备不支持此操作',
  '配置无效',
  '运行配置已变化',
  '设备无法确认写入',
  '设备彩屏未就绪',
  '音频接口使用中（AUDIO_BUSY），未确认操作',
]

export async function identify(d: Port, signal: AbortSignal) {
  const expected = board(d.vendorId, d.productId, d.productName)
  if (!expected || !compatible(d)) throw new Error('SU7 设备描述符不匹配。')
  const seq = crypto.getRandomValues(new Uint16Array(1))[0] || 1
  const frame = new Uint8Array(64)
  frame.set([...prefix, 1, 0, seq & 255, seq >> 8])
  signal.throwIfAborted()
  await d.sendFeatureReport(0, frame)
  signal.throwIfAborted()
  const data = await d.receiveFeatureReport(0)
  signal.throwIfAborted()
  // Some host stacks expose the leading zero for unnumbered Feature reports.
  let bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  if (bytes.length === 65 && bytes[0] === 0) bytes = bytes.subarray(1)
  if (
    bytes.length !== 64 ||
    !starts(bytes, [...prefix, 1]) ||
    bytes[6] !== frame[6] ||
    bytes[7] !== frame[7]
  )
    throw new Error('设备回执与身份请求不匹配。')
  if (bytes[5]) throw new Error(status[bytes[5]] || '设备拒绝了身份请求。')
  const identity = new TextDecoder().decode(bytes.subarray(8, 16))
  if (
    identity !== expected.identity ||
    bytes[16] !== 9 ||
    bytes[17] !== 1 ||
    (identity === 'SU7-GER1' ? bytes[18] !== 5 : bytes[18] > 3)
  ) {
    throw new Error('型号、键数、配置版本或设备能力不兼容。')
  }
}

// Keep control edges available to the local input check. Sequence numbers,
// buffers and device identifiers never have to leave this decoder.
export type FilterReason = 'invalid' | 'duplicate' | 'older' | 'held' | 'unpaired'
export type InputSignal = { gap: boolean } & (
  | { type: 'down' | 'up'; key: number }
  | { type: 'turn'; turn: -1 | 1 }
  | { type: 'ignored'; reason: FilterReason }
)
const ignored = (reason: FilterReason, gap = false): InputSignal => ({ type: 'ignored', reason, gap })

// One instance per successful handshake. Unsigned subtraction allows 0xffffffff → 0.
export class Reports {
  private last?: number
  private held = new Set<number>()

  pressedKeys() {
    return [...this.held]
  }

  read(reportId: number, data: DataView): InputSignal {
    if (reportId !== 0 || data.byteLength !== 64) return ignored('invalid')
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    if (!starts(bytes, [...prefix, 0x80, 0, 0, 0])) return ignored('invalid')
    const kind = bytes[8],
      key = bytes[9],
      value = data.getInt8(10)
    const turn = kind === 3 && key === 0 && (value === 1 || value === -1)
    const press =
      ((kind === 1 && key >= 1 && key <= 9) || (kind === 2 && key === 0)) && (value === 1 || value === 0)
    if (!turn && !press) return ignored('invalid')
    const seq = data.getUint32(12, true)
    let gap = false
    if (this.last !== undefined) {
      const delta = (seq - this.last) >>> 0
      if (!delta) return ignored('duplicate')
      if (delta >= 0x80000000) return ignored('older')
      gap = delta > 1
    }
    this.last = seq
    if (turn) return { type: 'turn', turn: value, gap }
    if (!value) {
      if (!this.held.delete(key)) return ignored('unpaired', gap)
      return { type: 'up', key, gap }
    }
    if (this.held.has(key)) return ignored('held', gap)
    this.held.add(key)
    return { type: 'down', key, gap } // Knob press = 0. Physical keys = 1..9.
  }
}

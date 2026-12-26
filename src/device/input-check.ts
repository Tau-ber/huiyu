import { Reports, type FilterReason, type InputSignal } from './protocol'

// UI order matches the nine keys and the three controls under them.
export const checks = [
  'K01',
  'K02',
  'K03',
  'K04',
  'K05',
  'K06',
  'K07',
  'K08',
  'K09',
  '逆时针',
  '按下旋钮',
  '顺时针',
] as const
const position = (key: number) => (key === 0 ? 10 : key - 1)
type Phase = 'idle' | 'down' | 'prior'
type Spot = { count: number; phase: Phase }
type Guide = {
  active: boolean
  passed: boolean[]
  // One 12-bit set per prompt, without input order or repeat counts.
  mismatches: number[]
  target: number
  pressing: boolean
  warning?: number | 'mixed' | 'retry'
}
export type InputCheck = {
  spots: Spot[]
  ignored: Record<FilterReason, number>
  gaps: number
  tracking: boolean
  last?: { index: number; edge: 'down' | 'up' | 'turn' | 'prior' }
  issue?: FilterReason | 'gap'
  guide?: Guide
}
const idle = (): Spot => ({ count: 0, phase: 'idle' })
const increment = (n: number) => Math.min(n + 1, 10000)
export const displayCount = (n: number) => (n >= 10000 ? '9999+' : String(n))

export function startCheck(pressed: number[] = []): InputCheck {
  return resumeCheck(
    {
      spots: checks.map(idle),
      ignored: { duplicate: 0, older: 0, held: 0, invalid: 0, unpaired: 0 },
      gaps: 0,
      tracking: false,
    },
    pressed,
  )
}

// A release must not complete a press that started outside this visible check.
export function resumeCheck(state: InputCheck, pressed: number[]): InputCheck {
  const held = new Set(pressed.map(position))
  return {
    ...state,
    tracking: false,
    last: undefined,
    issue: undefined,
    guide: state.guide && { ...state.guide, pressing: false, warning: undefined },
    spots: state.spots.map(({ count }, i) => ({ count, phase: held.has(i) ? 'prior' : 'idle' })),
  }
}

// Raw counts are independent of a prompted check. In particular a swapped
// pair of keys could have perfect raw counts but never match either prompt.
export function toggleGuide(state: InputCheck): InputCheck {
  const old = state.guide
  const guide: Guide = {
    active: !old?.active,
    passed: old?.passed ?? checks.map(() => false),
    mismatches: old?.mismatches ?? checks.map(() => 0),
    target: old?.target ?? 0,
    pressing: false,
  }
  return { ...state, guide }
}

function advance(guide: Guide, passed: boolean[]) {
  const start = guide.target
  let target = -1
  for (let n = 1; n <= checks.length; n++) {
    const i = (start + n) % checks.length
    if (!passed[i]) {
      target = i
      break
    }
  }
  return { ...guide, passed, target, pressing: false, warning: undefined }
}

export function postpone(state: InputCheck): InputCheck {
  const guide = state.guide
  if (!guide?.active || guide.target < 0 || state.spots.some((s) => s.phase !== 'idle')) return state
  if (guide.passed.filter(Boolean).length >= checks.length - 1) return state
  return { ...state, guide: advance(guide, guide.passed) }
}

// An input must begin and end on the same prompt, without another held
// key. A turn takes one report. Neither skipping nor toggling grants credit.
function checkTarget(state: InputCheck, index: number, edge: 'down' | 'up' | 'turn' | 'prior') {
  const guide = state.guide
  if (!guide?.active || guide.target < 0) return guide
  const releasing = edge === 'up' || edge === 'prior'
  const other = state.spots.some((s, i) => s.phase !== 'idle' && !(releasing && i === index))
  if (other || (releasing && guide.warning === 'mixed'))
    return { ...guide, pressing: false, warning: 'mixed' as const }
  if (edge === 'prior') return { ...guide, pressing: false, warning: 'retry' as const }
  if (index !== guide.target) {
    // Show a held key immediately. Only record a complete attempt on this prompt.
    if (edge === 'down') return { ...guide, pressing: false, warning: index }
    if (edge === 'up' && guide.warning !== index)
      return { ...guide, pressing: false, warning: 'retry' as const }
    const { mismatches, target } = guide
    return {
      ...guide,
      pressing: false,
      warning: index,
      mismatches: mismatches.with(target, mismatches[target] | (1 << index)),
    }
  }
  if (edge === 'down') return { ...guide, pressing: true, warning: undefined }
  if (edge === 'up' && !guide.pressing) return { ...guide, pressing: false, warning: 'retry' as const }
  return advance(guide, guide.passed.with(index, true))
}

export function checkSignal(previous: InputCheck, event: InputSignal): InputCheck {
  const accepted = event.type !== 'ignored' || event.reason === 'held' || event.reason === 'unpaired'
  const gap = previous.tracking && event.gap
  const state: InputCheck = {
    ...previous,
    tracking: previous.tracking || accepted,
    issue: gap ? 'gap' : undefined,
  }
  if (gap) {
    state.gaps = increment(previous.gaps)
    if (state.guide?.pressing) state.guide = { ...state.guide, pressing: false, warning: 'retry' }
    // A missed edge could pair a release with a different press. Ask for a
    // new uninterrupted pair instead of turning that position green.
    state.spots = state.spots.map((spot) => (spot.phase === 'down' ? { ...spot, phase: 'prior' } : spot))
  }
  if (event.type === 'ignored') {
    const reason = event.reason
    return {
      ...state,
      issue: state.issue ?? reason,
      ignored: { ...state.ignored, [reason]: increment(state.ignored[reason]) },
    }
  }
  const index = event.type === 'turn' ? (event.turn === 1 ? 11 : 9) : position(event.key)
  const spot = state.spots[index]
  const pair = event.type === 'up' && spot.phase === 'down'
  const edge = event.type === 'up' && !pair ? 'prior' : event.type
  const count = pair || event.type === 'turn' ? increment(spot.count) : spot.count
  return {
    ...state,
    guide: checkTarget(state, index, edge),
    last: { index, edge },
    spots: state.spots.with(index, { count, phase: edge === 'down' ? 'down' : 'idle' }),
  }
}

export function checkProgress(state: InputCheck) {
  const guide = state.guide?.active ? state.guide : undefined
  const done = guide
    ? guide.passed.filter(Boolean).length
    : state.spots.filter((spot) => spot.count > 0).length
  const held = state.spots.findIndex((spot) => spot.phase !== 'idle')
  const next = guide ? guide.target : held === -1 ? state.spots.findIndex((spot) => !spot.count) : held
  return {
    done,
    next,
    ignored: Object.values(state.ignored).reduce((n, amount) => n + amount, 0),
  }
}

// No Hid/Port, IPC, mapping or access to the physical decoder. The local
// example supplies the same 64-byte input format on a separate stream.
export class ExampleInputs {
  private readonly decoder = new Reports()
  private seq = 0
  private last?: DataView

  private frame(kind: number, key: number, value: number) {
    const data = new DataView(new ArrayBuffer(64))
    new Uint8Array(data.buffer).set([83, 85, 55, 1, 128, 0, 0, 0, kind, key, value])
    data.setUint32(12, ++this.seq, true)
    this.last = data
    return this.decoder.read(0, data)
  }

  edge(index: number, down: boolean): InputSignal[] {
    if (!Number.isInteger(index) || index < 0 || index >= checks.length) return []
    if (index === 9 || index === 11) return down ? [this.frame(3, 0, index === 9 ? -1 : 1)] : []
    const [kind, key] = index === 10 ? [2, 0] : [1, index + 1]
    if (this.decoder.pressedKeys().includes(key) === down) return []
    return [this.frame(kind, key, down ? 1 : 0)]
  }

  tap(index: number): InputSignal[] {
    const first = this.edge(index, true)
    return first.length ? first.concat(this.edge(index, false)) : []
  }

  repeat(): InputSignal[] {
    return this.last ? [this.decoder.read(0, this.last)] : []
  }
}

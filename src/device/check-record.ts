import { checks, displayCount, type InputCheck } from './input-check'
import type { FilterReason } from './protocol'

export const reasons = {
  duplicate: '重复序号',
  held: '按住重报',
  older: '过期序号',
  unpaired: '单独松开',
  invalid: '格式不符',
} satisfies Record<FilterReason, string>

function guideLines({ guide }: InputCheck) {
  if (!guide) return ['逐项核对未开始']
  const remaining = checks.filter((_, i) => !guide.passed[i])
  const lines = [
    '逐项核对 ' + (checks.length - remaining.length) + '/12' + (guide.active ? '' : '（已暂停）'),
  ]
  if (remaining.length) lines.push('待核对 · ' + remaining.join('、'))
  const { target, warning } = guide
  if (typeof warning === 'number') lines.push('提示 ' + checks[target] + '，收到 ' + checks[warning])
  if (warning === 'mixed') lines.push('同时操作，请分开复测')
  if (warning === 'retry') lines.push('按压不完整，请重新操作')
  return lines
}

type Source = { physical: boolean; model: string; lost: boolean; platform: string; version: string }

// Only include fixed labels and aggregate counts. Do not serialize the HID
// device, user agent, mapping, or any content from the rest of the app.
export function checkRecord(state: InputCheck, source: Source) {
  const { physical, model, lost, platform, version } = source
  const system = platform.startsWith('Win') ? 'Windows' : platform.startsWith('Mac') ? 'macOS' : '其他系统'
  const build = /^\d+\.\d+\.\d+$/.test(version) ? 'v' + version : '版本未知'
  const board = model === 'G-ER.1' || model === 'Rev D' ? model : '型号未确认'
  const origin = physical
    ? '实体输入 · ' + board + (lost ? '（已断开，保留断开前记录）' : '')
    : '模拟演示 · 仅供练习，未验证实物'
  const held = checks.filter((_, i) => state.spots[i].phase !== 'idle')
  const counts = checks.map((name, i) => name + ' ' + displayCount(state.spots[i].count))
  const filtered = (Object.keys(reasons) as FilterReason[]).map(
    (reason) => reasons[reason] + ' ' + displayCount(state.ignored[reason]),
  )
  filtered.push('序号跳变 ' + displayCount(state.gaps))
  const rows = (items: string[]) =>
    Array.from({ length: items.length / 3 }, (_, i) => items.slice(i * 3, i * 3 + 3).join('　'))
  return [
    '洄语 ' + build + ' · ' + system + ' · SU7 输入检查',
    origin,
    '输入覆盖 ' + state.spots.filter((spot) => spot.count > 0).length + '/12',
    ...guideLines(state),
    '未松开 · ' + (held.join('、') || '无'),
    '',
    '按压次数与旋转格数',
    ...rows(counts),
    '',
    '忽略与跳变次数',
    ...rows(filtered),
  ].join('\n')
}

import { ArrowRight } from '@phosphor-icons/react'
import { dialLabel, differences, labels, type Layout } from '../shared/layouts'

export function Diagram({
  layout,
  compare,
  otherLabel,
}: {
  layout: Layout
  compare?: Layout
  otherLabel?: string
}) {
  const hint = (action: string) => (otherLabel ? otherLabel + ' 为' : '原为') + '「' + action + '」'
  return (
    <div className="layout-diagram" aria-label="九键与旋钮">
      {layout.mapping.map((a, i) => (
        <div
          key={i}
          data-changed={compare && a !== compare.mapping[i]}
          title={compare && a !== compare.mapping[i] ? hint(labels[compare.mapping[i]]) : undefined}
        >
          <small>K0{i + 1}</small>
          {labels[a]}
        </div>
      ))}
      <div
        data-changed={compare && layout.dial !== compare.dial}
        title={compare && layout.dial !== compare.dial ? hint(dialLabel(compare.dial)) : undefined}
      >
        <small>旋钮</small>
        {dialLabel(layout.dial)}
      </div>
    </div>
  )
}

export function Comparison({
  before,
  after,
  mode = 'apply',
}: {
  before: Layout
  after: Layout
  mode?: 'apply' | 'replace' | 'preset' | 'copy' | 'mix'
}) {
  const replacing = mode === 'replace'
  const [left, right, prefix] = {
    replace: ['已保存', '更新后', ''],
    apply: ['当前', '应用后', ''],
    mix: ['当前', '新方案', '应用新方案后，'],
    preset: ['内置方案', '新方案', '应用新方案后，'],
    copy: ['原方案', '副本', '应用副本后，'],
  }[mode]
  const rows = differences(before, after)
  return (
    <>
      {!replacing && <LayoutWarnings before={before} after={after} prefix={prefix} />}
      {rows.length ? (
        <table className="layout-diff">
          <thead>
            <tr>
              <th>{rows.length} 处变化</th>
              <th>{left}</th>
              <th />
              <th>{right}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key}>
                <th scope="row">{row.key}</th>
                <td>{row.before}</td>
                <td>
                  <ArrowRight aria-hidden />
                </td>
                <td>{row.after}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <Diagram layout={after} />
      )}
    </>
  )
}

export function LayoutWarnings({
  before,
  after,
  prefix,
}: {
  before: Layout
  after: Layout
  prefix: string
}) {
  const reserved = [7, 8].filter(
    (i) => before.mapping[i] !== after.mapping[i] && after.mapping[i] !== 'none',
  )
  const sends = after.mapping.flatMap((action, i) =>
    action === 'continue' && action !== before.mapping[i] ? ['K0' + (i + 1)] : [],
  )
  return (
    <>
      {reserved.length > 0 && (
        <p className="layout-warning">
          {reserved.map((i) => 'K0' + (i + 1)).join('、')} 将绑定动作，请留意离线工作台也使用这些键。
        </p>
      )}
      {before.mapping.includes('stop') && !after.mapping.includes('stop') && (
        <p className="layout-warning">应用后九键中没有「停止」，仍可从聊天窗口停止回复。</p>
      )}
      {sends.length > 0 && (
        <p className="layout-warning">
          {prefix}按下 {sends.join('、')} 会向当前会话发送「继续」。
        </p>
      )}
    </>
  )
}

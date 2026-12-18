import { useLayoutEffect, useRef, type Dispatch, type KeyboardEvent } from 'react'
import { ArrowRight, CaretRight, Check, PencilSimple } from '@phosphor-icons/react'
import type { LayoutPair } from '../shared/layout-compare'
import type { CopyDraft, DraftAction } from '../shared/layout-copy'
import { bindingLabel, mixRows, positionLabel } from '../shared/layout-mix'
import { differences as changesBetween, sameLayout, type Layout } from '../shared/layouts'
import { navigate } from './CopyBoard'
import { LayoutWarnings } from './LayoutDiagram'
import './layout-mix.css'

const labels = { A: 'A', B: 'B', both: '共用', custom: '自定' }
const sides = ['A', 'B'] as const

export function MixSummary({ pair, layout }: { pair: LayoutPair; layout: Layout }) {
  const rows = mixRows(pair, layout)
  const count = (key: keyof typeof labels) => rows.filter((row) => row.origin === key).length
  return (
    <strong className="mix-summary">
      {([...sides, 'both', 'custom'] as const).map(
        (key) =>
          count(key) > 0 && (
            <span key={key} data-source={key}>
              {labels[key]} {count(key)}
            </span>
          ),
      )}
    </strong>
  )
}

export function MixPicker({
  pair,
  draft,
  dispatch,
  edit,
  current,
  showCurrent,
}: {
  pair: LayoutPair
  current: Layout
  showCurrent: () => void
  draft: CopyDraft
  dispatch: Dispatch<DraftAction>
  edit: (index: number) => void
}) {
  const { layout, position } = draft
  const rows = mixRows(pair, layout)
  const differences = rows.filter((row) => row.different)
  const few = differences.length === 1 || differences.length === 2
  const changes = changesBetween(current, layout)
  const summary = changes.length ? changes.length + ' 处不同' : '完全相同'
  const positions = changes.map((row) => row.key)
  const shortcutToCurrent = (
    <button
      type="button"
      className="mix-current"
      onClick={showCurrent}
      aria-label="对比当前"
      title={positions.length ? '与当前不同的有 ' + positions.join('、') : '与当前键位相同'}
    >
      <span className="mix-caption">
        <strong>对比当前</strong>
        <span>{summary}</span>
        {few && positions.length > 0 && (
          <small>
            {positions.slice(0, 3).join(' · ')}
            {positions.length > 3 ? ' …' : ''}
          </small>
        )}
        <CaretRight weight="bold" aria-hidden />
      </span>
      {few &&
        changes.slice(0, 3).map((change) => (
          <span className="mix-detail" key={change.key}>
            <span>{change.key}</span>
            <span>{change.before}</span>
            <ArrowRight aria-hidden />
            <strong>{change.after}</strong>
          </span>
        ))}
    </button>
  )
  const group = useRef<HTMLDivElement>(null)
  // Reveal the affected position after undo/redo without taking focus away
  // from the toolbar or the name field.
  useLayoutEffect(() => {
    group.current?.querySelector('[data-position="' + position + '"]')?.scrollIntoView({ block: 'nearest' })
  }, [position])
  function shortcut(e: KeyboardEvent<HTMLDivElement>) {
    if (e.nativeEvent.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey) return
    const side = e.key.toUpperCase()
    if (side !== 'A' && side !== 'B') return navigate(e, 2)
    const row = (e.target as HTMLElement).closest('[data-position]')
    const target = row?.querySelector<HTMLButtonElement>('[data-source="' + side + '"]')
    if (!target) return
    e.preventDefault()
    if (e.repeat) return
    target.focus()
    target.click()
  }
  return (
    <div className="mix-editor">
      <div className="mix-result">
        <div className="copy-heading row spread">
          <strong>组合结果</strong>
          <small>点键位可自由改键</small>
        </div>
        <div className="mix-pad" role="group" aria-label="新方案键位" onKeyDown={(e) => navigate(e, 3)}>
          {rows.map(({ index, origin }) => {
            const action = bindingLabel(layout, index)
            return (
              <button
                key={index}
                data-source={origin}
                aria-label={positionLabel(index) + ' ' + action + '，' + labels[origin] + '，自由改键'}
                title={'自由修改 ' + positionLabel(index) + ' · ' + action}
                tabIndex={position === index ? 0 : -1}
                onClick={() => edit(index)}
              >
                <small>{positionLabel(index)}</small>
                <strong>{action}</strong>
                {origin !== 'both' && (
                  <span aria-hidden>{origin === 'custom' ? <PencilSimple weight="bold" /> : origin}</span>
                )}
              </button>
            )
          })}
        </div>
      </div>
      <div className="mix-picker" data-few={few}>
        <div className="copy-heading row spread">
          <strong>{differences.length ? differences.length + ' 处不同' : '两套键位相同'}</strong>
          <div className="row">
            {pair.map((source, i) => (
              <button
                key={source.id}
                disabled={sameLayout(source, layout)}
                title={'改用「' + source.name + '」的全部键位和旋钮，可撤销'}
                onClick={() => dispatch({ type: 'restore', original: source })}
              >
                全用 {sides[i]}
              </button>
            ))}
          </div>
        </div>
        <div className="mix-options">
          <div className="mix-sources">
            <small>位置</small>
            {pair.map((source, i) => (
              <div data-source={sides[i]} key={source.id}>
                <span className="mix-letter">{sides[i]}</span>
                <strong>{source.name}</strong>
              </div>
            ))}
          </div>
          {differences.length ? (
            <div
              className="mix-rows"
              ref={group}
              role="group"
              aria-label="逐项选用 A 或 B"
              onKeyDown={shortcut}
            >
              {differences.map(({ index, origin }) => (
                <div
                  key={index}
                  role="group"
                  aria-label={positionLabel(index)}
                  data-position={index}
                  data-custom={origin === 'custom'}
                >
                  <small title={origin === 'custom' ? '已自由改键，可重新选用 A 或 B' : undefined}>
                    {positionLabel(index)}
                  </small>
                  {pair.map((source, i) => {
                    const action = bindingLabel(source, index)
                    const active = origin === sides[i]
                    return (
                      <button
                        type="button"
                        key={source.id}
                        data-source={sides[i]}
                        aria-pressed={active}
                        title={source.name + ' · ' + positionLabel(index) + ' · ' + action}
                        aria-label={positionLabel(index) + ' 选用 ' + sides[i] + ' ' + action}
                        tabIndex={active || (origin === 'custom' && i === 0) ? 0 : -1}
                        onClick={() => dispatch({ type: 'take', source, position: index })}
                      >
                        {active && <Check weight="bold" aria-hidden />}
                        {action}
                      </button>
                    )
                  })}
                </div>
              ))}
            </div>
          ) : (
            <div className="mix-equal">
              <strong>九键和旋钮都相同</strong>
              <small>可以直接保存，或点左侧键位改动作。</small>
            </div>
          )}
        </div>
        {few && shortcutToCurrent}
      </div>
      <div className="mix-tip row spread">
        {few ? <span>相同位置自动沿用，点「核对组合」可查看全部。</span> : shortcutToCurrent}
        {differences.length > 0 && <small>方向键移动，回车或 A / B 选用</small>}
        {!differences.length && <small>可自由改键，也可直接保存</small>}
      </div>
    </div>
  )
}

export function MixReview({
  pair,
  layout,
  current,
}: {
  pair: LayoutPair
  layout: Layout
  current: Layout
}) {
  return (
    <>
      <LayoutWarnings before={current} after={layout} prefix="应用新方案后，" />
      <table className="mix-table">
        <thead>
          <tr>
            <th scope="col">位置</th>
            {pair.map((s, i) => (
              <th scope="col" key={s.id} data-source={sides[i]}>
                <span className="mix-letter">{sides[i]}</span>
                {s.name}
              </th>
            ))}
            <th scope="col">新方案</th>
          </tr>
        </thead>
        <tbody>
          {mixRows(pair, layout).map(({ index, origin }) => (
            <tr key={index} data-source={origin}>
              <th scope="row">{positionLabel(index)}</th>
              {pair.map((source) => (
                <td key={source.id}>{bindingLabel(source, index)}</td>
              ))}
              <td>
                <span>{labels[origin]}</span>
                <strong>{bindingLabel(layout, index)}</strong>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}

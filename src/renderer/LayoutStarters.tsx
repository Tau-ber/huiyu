import { ArrowRight, Code, GridFour, Sun } from '@phosphor-icons/react'
import { presets } from '../device'
import { dialLabel, labels, type LayoutPreset } from '../shared/layouts'
import './layout-starters.css'

// Only these three positions vary across the built-ins. Read their values
// from the same presets the editor and the application process use.
const icons: Record<string, typeof GridFour> = { 默认: GridFour, 日常: Sun, 编程: Code }

export function LayoutStarters({
  empty,
  full,
  disabled,
  start,
}: {
  empty: boolean
  full: boolean
  disabled: boolean
  start: (preset: LayoutPreset) => void
}) {
  return (
    <section
      className="layout-starters"
      data-empty={empty}
      aria-label="从内置方案新建"
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey) return
        const choices = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'))
        const i = choices.findIndex((button) => button === e.target)
        if (i < 0) return
        const last = choices.length - 1
        const moves: Record<string, number> = {
          Home: 0,
          End: last,
          ArrowLeft: i ? i - 1 : last,
          ArrowUp: i ? i - 1 : last,
          ArrowRight: i === last ? 0 : i + 1,
          ArrowDown: i === last ? 0 : i + 1,
        }
        if (!Object.hasOwn(moves, e.key)) return
        e.preventDefault()
        choices[moves[e.key]].focus()
      }}
    >
      {empty ? (
        <>
          <strong>还没有保存方案</strong>
          <p>选一套内置方案开始编辑，也可以直接保存当前键位。</p>
          <div className="starter-columns" aria-hidden>
            <span>内置方案</span>
            <span>K03</span>
            <span>K07</span>
            <span>旋钮</span>
          </div>
        </>
      ) : (
        <small>{full ? '方案已满' : '从内置方案新建'}</small>
      )}
      {presets.map((item) => {
        const Icon = icons[item.name] ?? GridFour
        const key3 = labels[item.mapping[2]]
        const key7 = labels[item.mapping[6]]
        const dial = dialLabel(item.dial)
        const detail = 'K03 ' + key3 + '，K07 ' + key7 + '，旋钮' + dial
        return (
          <button
            key={item.name}
            data-preset={item.name}
            aria-label={'从' + item.name + '新建'}
            aria-description={detail}
            title={full ? '已存满 16 套，请先腾出一个位置' : detail}
            disabled={disabled || full}
            onClick={() => start(item)}
          >
            <span>
              <Icon aria-hidden />
              {item.name}
            </span>
            {empty && (
              <>
                <span>{key3}</span>
                <span>{key7}</span>
                <span>{dial}</span>
                <ArrowRight aria-hidden />
              </>
            )}
          </button>
        )
      })}
    </section>
  )
}

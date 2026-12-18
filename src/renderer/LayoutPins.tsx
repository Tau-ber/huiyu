import { ArrowsLeftRight, CaretRight, Check, PushPin, X } from '@phosphor-icons/react'
import {
  dialLabel,
  differences,
  layoutPinLimit,
  pinnedLayouts,
  type LayoutBook,
  type LayoutPinEdit,
  type NamedLayout,
} from '../shared/layouts'
import './layout-pins.css'

const segments = new Intl.Segmenter('zh', { granularity: 'grapheme' })

// Preserve the suffix of a long name. Imported copies often differ only in
// the last three characters, e.g. （2） and （3）.
function PinName({ name }: { name: string }) {
  const units = Array.from(segments.segment(name), (part) => part.segment)
  const suffix = units.length > 6 ? units.splice(-3).join('') : ''
  return (
    <span className="layout-pin-name grow">
      <span className="clip">{units.join('')}</span>
      {suffix && <span className="layout-pin-suffix">{suffix}</span>}
    </span>
  )
}

export function PinnedLayouts({
  book,
  view,
  compare,
}: {
  book: LayoutBook
  view: (item: NamedLayout) => void
  compare: (button: HTMLButtonElement) => void
}) {
  const pins = pinnedLayouts(book)
  if (!pins.length) return null
  return (
    <div className="layout-pins" role="group" aria-label="已固定方案">
      {pins.map((item) => {
        const count = differences(book.current, item).length
        const desc = count ? count + ' 处不同' : '与当前一致'
        return (
          <button
            key={item.id}
            type="button"
            data-match={!count}
            title={item.name + ' · ' + dialLabel(item.dial) + ' · ' + desc}
            aria-label={(count ? '预览固定方案 ' : '查看固定方案 ') + item.name}
            onClick={() => view(item)}
          >
            <PushPin weight="fill" aria-hidden />
            <PinName name={item.name} />
            {count ? <CaretRight aria-hidden /> : <Check weight="bold" aria-label="与当前一致" />}
          </button>
        )
      })}
      {pins.length === 2 && (
        <button
          className="layout-pins-compare"
          title="对比两套固定方案"
          aria-label="对比固定方案"
          onClick={(event) => compare(event.currentTarget)}
        >
          对比
        </button>
      )}
    </div>
  )
}

export function PinManager({
  book,
  edit,
  disabled,
}: {
  book: LayoutBook
  edit: (action: LayoutPinEdit) => void
  disabled: boolean
}) {
  const pins = pinnedLayouts(book)
  return (
    <div className="layout-pin-manager" role="group" aria-label="管理固定方案">
      <div className="row spread">
        <strong className="row">
          <PushPin weight="fill" />
          固定到设备面板{' '}
          <small role="status" aria-atomic="true">
            {pins.length} / {layoutPinLimit}
            <span className="layout-pin-announcement">
              {pins.map((pin, i) => '位置 ' + (i + 1) + ' ' + pin.name).join('，')}
            </span>
          </small>
        </strong>
        {pins.length === layoutPinLimit ? (
          <button disabled={disabled} onClick={() => edit({ action: 'swapPins' })}>
            <ArrowsLeftRight />
            交换顺序
          </button>
        ) : (
          <small>点下方「固定」添加</small>
        )}
      </div>
      {!!pins.length && (
        <div className="layout-pin-slots">
          {pins.map((pin, i) => (
            <div className="row" key={pin.id} title={pin.name}>
              <span>{i + 1}</span>
              <PinName name={pin.name} />
              <button
                disabled={disabled}
                title={'取消固定 ' + pin.name}
                aria-label={'取消固定 ' + pin.name}
                onClick={() => edit({ action: 'unpin', id: pin.id })}
              >
                <X aria-hidden />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export function PinReplacement({
  book,
  selected,
  select,
}: {
  book: LayoutBook
  selected: string
  select: (id: string) => void
}) {
  return (
    <div className="layout-pin-replace" role="radiogroup" aria-label="选择要替换的固定位置">
      <p>两个位置都已使用。请选择要替换的入口。</p>
      {pinnedLayouts(book).map((item, i) => (
        <label key={item.id} data-selected={selected === item.id}>
          <input
            type="radio"
            name="replace-pin"
            checked={selected === item.id}
            onChange={() => select(item.id)}
            aria-label={'替换位置 ' + (i + 1) + ' ' + item.name}
          />
          <small>位置 {i + 1}</small>
          <strong>{item.name}</strong>
        </label>
      ))}
    </div>
  )
}

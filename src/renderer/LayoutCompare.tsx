import { useEffect, useId, useRef, useState } from 'react'
import {
  ArrowsLeftRight,
  CaretDown,
  Check,
  CheckCircle,
  Eye,
  ListBullets,
  MagnifyingGlass,
  Plus,
  PushPin,
  SquaresFour,
  XCircle,
} from '@phosphor-icons/react'
import { compareOptions, type LayoutPair } from '../shared/layout-compare'
import { currentPair } from '../shared/layout-mix'
import {
  differences,
  layoutLimit,
  savedNames,
  sameLayout,
  type LayoutBook,
  type LayoutPreset,
  type NamedLayout,
} from '../shared/layouts'
import { LayoutCopy } from './LayoutCopy'
import { Diagram } from './LayoutDiagram'
import { Modal } from './ui'
import './layout-compare.css'

type Side = 0 | 1
const letters = ['A', 'B']
type SideItem = NamedLayout | LayoutPreset
export type ComparisonPair = readonly [SideItem, SideItem]
const sideKey = (item: SideItem) => ('id' in item ? item.id : 'preset:' + item.name)
function bothSaved(pair: ComparisonPair): pair is LayoutPair {
  return 'id' in pair[0] && 'id' in pair[1]
}

function ChooseSide({
  book,
  side,
  pair,
  select,
}: {
  book: LayoutBook
  side: Side
  pair: LayoutPair
  select: (item: NamedLayout) => void
}) {
  const [query, setQuery] = useState('')
  const other = side === 0 ? 1 : 0
  const listId = useId()
  const options = compareOptions(book, pair[other], query)
  const [index, setIndex] = useState(() => options.findIndex(({ item }) => item.id === pair[side].id))
  const active = options[index]
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  function filter(value: string) {
    setQuery(value)
    setIndex(0)
    if (list.current) list.current.scrollTop = 0
  }
  useEffect(() => {
    input.current?.focus()
  }, [])
  useEffect(() => {
    list.current?.children[index]?.scrollIntoView({ block: 'nearest' })
  }, [index, query])
  return (
    <>
      <div className="layout-compare-reference">
        与 {letters[other]}「<strong>{pair[other].name}</strong>」对比
      </div>
      <div className="layout-compare-search">
        <MagnifyingGlass aria-hidden />
        <input
          ref={input}
          role="combobox"
          placeholder="搜索已存方案"
          aria-label="搜索已存方案"
          aria-expanded="true"
          aria-autocomplete="list"
          aria-controls={listId}
          aria-activedescendant={active && listId + '-' + index}
          autoComplete="off"
          value={query}
          onChange={(e) => filter(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229 || !options.length) return
            if (!query && (e.key === 'Home' || e.key === 'End')) {
              e.preventDefault()
              setIndex(e.key === 'Home' ? 0 : options.length - 1)
            } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              const step = e.key === 'ArrowDown' ? 1 : -1
              setIndex((index + options.length + step) % options.length)
            } else if (e.key === 'Enter' && active) {
              e.preventDefault()
              if (!e.repeat) select(active.item)
            }
          }}
        />
        {query && (
          <button
            aria-label="清空搜索"
            onClick={() => {
              filter('')
              input.current?.focus()
            }}
          >
            <XCircle aria-hidden />
          </button>
        )}
        <small role="status">{options.length} 套</small>
      </div>
      <div
        className="layout-compare-options"
        style={{ height: 44 * Math.min(6, book.items.length - 1) }}
        id={listId}
        ref={list}
        role="listbox"
        aria-label={'选择方案 ' + letters[side]}
      >
        {options.map(({ item, count, pinned }, i) => (
          <div
            key={item.id}
            id={listId + '-' + i}
            aria-selected={index === i}
            role="option"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => select(item)}
          >
            <span>{item.id === pair[side].id && <Check weight="bold" aria-label="已选" />}</span>
            <strong>{item.name}</strong>
            {pinned && <PushPin weight="fill" aria-label="已固定" />}
            <small>{count ? count + ' 处不同' : '完全相同'}</small>
          </div>
        ))}
        {!options.length && <p role="presentation">没有匹配的其他方案，请换个名称试试。</p>}
      </div>
    </>
  )
}

// The comparison is read-only. Keep its selection, view and scroll position
// mounted while a separate draft is open, including a reversed pair.
export function LayoutCompare({
  book,
  initial,
  fromList,
  close,
  finishMix,
}: {
  book: LayoutBook
  initial: ComparisonPair
  fromList: boolean
  close: () => void
  finishMix: (book: LayoutBook, result: 'compare' | 'list' | { pair: LayoutPair; id: string }) => void
}) {
  const [pair, setPair] = useState(initial)
  const [side, setSide] = useState<Side>()
  const [table, setTable] = useState(false)
  const buttons = useRef<(HTMLButtonElement | null)[]>([])
  const swapButton = useRef<HTMLButtonElement>(null)
  const create = useRef<HTMLButtonElement>(null)
  const region = useRef<HTMLDivElement>(null)
  const scroll = useRef<number | undefined>(undefined)
  const [mixing, setMixing] = useState(false)
  const last = useRef<Side>(0)
  const rows = differences(...pair)
  // A just-created layout can be checked against its built-in starting point
  // even if the library contains only one entry. Neither side is replaceable.
  const fixed = !bothSaved(pair)
  const selectable = !fixed && book.items.length > 2
  const full = savedNames(book).length >= layoutLimit
  function back() {
    if (side === undefined) close()
    else setSide(undefined)
  }
  useEffect(() => {
    if (mixing) return
    if (scroll.current !== undefined && create.current) {
      if (region.current) region.current.scrollTop = scroll.current
      scroll.current = undefined
      create.current.focus({ preventScroll: true })
      return
    }
    if (side === undefined)
      (selectable ? buttons.current[last.current] : swapButton.current)?.focus({ preventScroll: true })
  }, [side, selectable, mixing])
  if (mixing && bothSaved(pair))
    return (
      <LayoutCopy
        book={book}
        source={pair[0]}
        other={pair[1]}
        done={(next, id) => {
          if (id) return finishMix(next, { pair, id })
          const live = currentPair(next, pair)
          if (
            !live ||
            !live.every((item, i) => sameLayout(item, pair[i])) ||
            savedNames(next).length >= layoutLimit
          )
            return finishMix(next, 'list')
          setPair(live)
          setMixing(false)
          finishMix(next, 'compare')
        }}
      />
    )
  return (
    <Modal
      stepBackOnEscape
      title={side === undefined ? '对比方案' : '选择方案 ' + letters[side]}
      close={back}
      actions={
        side === undefined && (
          <button
            ref={swapButton}
            className="layout-compare-swap"
            onClick={() => setPair([pair[1], pair[0]])}
          >
            <ArrowsLeftRight aria-hidden />
            交换左右
          </button>
        )
      }
    >
      <div className="layout-compare">
        {side !== undefined && bothSaved(pair) ? (
          <ChooseSide
            book={book}
            pair={pair}
            side={side}
            select={(item) => {
              setPair(side === 0 ? [item, pair[1]] : [pair[0], item])
              setSide(undefined)
            }}
          />
        ) : (
          <>
            <div className="layout-compare-names">
              {([0, 1] as const).map((i) => (
                <button
                  key={i}
                  ref={(node) => {
                    buttons.current[i] = node
                  }}
                  aria-label={
                    fixed
                      ? letters[i] + ('id' in pair[i] ? ' 新方案 ' : ' 内置方案 ') + pair[i].name
                      : '选择方案 ' + letters[i] + '，当前为' + pair[i].name
                  }
                  disabled={!selectable}
                  title={
                    fixed
                      ? '核对新方案和起始方案，可交换左右'
                      : selectable
                        ? '选择另一套已存方案'
                        : '已显示全部两套方案，可交换左右'
                  }
                  onClick={() => {
                    last.current = i
                    setSide(i)
                  }}
                >
                  <span className="layout-side">{letters[i]}</span>
                  <strong>{pair[i].name}</strong>
                  {!('id' in pair[i]) ? (
                    <small>内置</small>
                  ) : (
                    book.pinned.includes(pair[i].id) && <PushPin aria-label="已固定" weight="fill" />
                  )}
                  {selectable && <CaretDown aria-hidden />}
                </button>
              ))}
            </div>
            <div className="row spread layout-compare-tools">
              <strong role="status" aria-atomic="true">
                {rows.length ? (
                  rows.length + ' 处不同'
                ) : (
                  <>
                    <CheckCircle weight="fill" /> 九键和旋钮完全相同
                  </>
                )}
              </strong>
              <div role="group" aria-label="对比视图">
                <button aria-pressed={!table} onClick={() => setTable(false)}>
                  <SquaresFour aria-hidden /> 键位图
                </button>
                <button aria-pressed={table} onClick={() => setTable(true)}>
                  <ListBullets aria-hidden /> 只看差异
                </button>
              </div>
            </div>
            {table ? (
              <div
                className="layout-compare-rows"
                ref={region}
                key={sideKey(pair[0]) + ':' + sideKey(pair[1])}
                tabIndex={rows.length ? 0 : undefined}
                role="region"
                aria-label="不同的键位和旋钮"
              >
                {rows.length ? (
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">位置</th>
                        <th scope="col" aria-label={'A ' + pair[0].name}>
                          A
                        </th>
                        <th scope="col" aria-label={'B ' + pair[1].name}>
                          B
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row) => (
                        <tr key={row.key}>
                          <th scope="row">{row.key}</th>
                          <td>{row.before}</td>
                          <td>{row.after}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p>
                    每个位置的动作都一致。
                    {selectable ? '可以换一套继续对比。' : '切到键位图可查看完整布局。'}
                  </p>
                )}
              </div>
            ) : (
              <div className="layout-compare-maps" ref={region} tabIndex={0}>
                {pair.map((item, i) => (
                  <div key={sideKey(item)} role="group" aria-label={letters[i] + ' ' + item.name}>
                    <Diagram layout={item} compare={pair[1 - i]} otherLabel={letters[1 - i]} />
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
      <div className="row spread layout-compare-foot">
        <small className="row">
          {side === undefined ? (
            <>
              <Eye aria-hidden />{' '}
              {!fixed && full ? '方案已满，腾出位置后可组合' : '仅查看，不会改动键位或固定顺序'}
            </>
          ) : (
            '↑ ↓ 选择，回车确认'
          )}
        </small>
        <div className="row">
          <button className="outline" onClick={back}>
            {side !== undefined ? '取消' : fromList ? '返回我的方案' : '返回设备面板'}
          </button>
          {side === undefined && !fixed && (
            <button
              className="primary layout-compare-mix"
              ref={create}
              disabled={full}
              title={full ? '已存满 16 套，请先腾出一个位置' : '从 A 和 B 挑选键位，另存为独立方案'}
              onClick={() => {
                scroll.current = region.current?.scrollTop ?? 0
                setMixing(true)
              }}
            >
              <Plus aria-hidden /> 组合新方案
            </button>
          )}
        </div>
      </div>
    </Modal>
  )
}

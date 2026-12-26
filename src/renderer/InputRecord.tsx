import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowClockwise, Copy } from '@phosphor-icons/react'
import { version } from '../../package.json'
import { checkRecord } from '../device/check-record'
import type { InputCheck } from '../device/input-check'
import { Modal } from './ui'

type Props = {
  state: InputCheck
  physical: boolean
  model: string
  lost: boolean
  close: () => void
}

export function InputRecord({ state, physical, model, lost, close }: Props) {
  const text = checkRecord(state, { physical, model, lost, version, platform: navigator.platform })
  // Keep the selection and copied text stable while more inputs arrive.
  const [snapshot, capture] = useState(text)
  const [result, report] = useState<'idle' | 'copying' | 'done' | 'failed'>('idle')
  const field = useRef<HTMLTextAreaElement>(null)
  const stale = text !== snapshot
  const pending = result === 'copying'
  async function copy() {
    if (stale || pending) return
    report('copying')
    try {
      await navigator.clipboard.writeText(snapshot)
      report('done')
    } catch {
      report('failed')
      field.current?.select()
    }
  }
  return createPortal(
    <Modal title="本轮记录" close={close} stepBackOnEscape>
      <div className="check-record">
        <textarea ref={field} aria-label="记录预览" readOnly value={snapshot} spellCheck={false} />
        <small role="status" data-stale={stale}>
          {stale
            ? '检查结果已变化，请更新记录后再复制。'
            : pending
              ? '正在复制…'
              : result === 'done'
                ? '已复制到剪贴板。'
                : result === 'failed'
                  ? '无法自动复制，请手动复制选中的文字。'
                  : '只复制上方文字，不含聊天内容或设备序列号。'}
        </small>
        <div className="row">
          <button onClick={close}>返回检查</button>
          <span className="grow" />
          <button
            disabled={!stale || pending}
            onClick={() => {
              capture(text)
              report('idle')
              if (field.current) field.current.scrollTop = 0
            }}
          >
            <ArrowClockwise aria-hidden />
            更新记录
          </button>
          <button className="primary" disabled={stale || pending} onClick={copy}>
            <Copy aria-hidden />
            复制记录
          </button>
        </div>
      </div>
    </Modal>,
    document.body,
  )
}

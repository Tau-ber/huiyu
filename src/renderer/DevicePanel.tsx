import { useLayoutEffect, useState } from 'react'
import { Keyboard, ArrowElbowDownLeft } from '@phosphor-icons/react'
import { deviceLabel, type Device, type DeviceState, type Action, type Control } from '../device'
import { labels } from '../shared/layouts'
import { useKeyLayouts } from './KeyLayouts'
import { InputCheckButton } from './InputCheck'
import { shortcutLabel } from '../shared/shortcut'
import { Seal, useApp } from './ui'
import { Dial } from './Dial'
import './device.css'

export function DevicePanel({
  device,
  hw,
  preview,
  cancelPreview,
}: {
  device: Device
  hw: DeviceState
  preview?: string
  cancelPreview: () => void
}) {
  const { s, run } = useApp()
  const layouts = useKeyLayouts(cancelPreview)
  const [pulse, setPulse] = useState<Control>()
  const [angle, setAngle] = useState(0)
  const [binding, setBinding] = useState(false)
  const [problem, setProblem] = useState('')
  useLayoutEffect(() => {
    if (layouts.open) {
      setPulse(undefined)
      return
    }
    let timer = 0
    const remove = device.observe((key) => {
      setPulse(key)
      if (key === 'left' || key === 'right') setAngle((old) => old + (key === 'left' ? -24 : 24))
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setPulse(undefined), 280)
    })
    return () => {
      remove()
      window.clearTimeout(timer)
    }
  }, [device, layouts.open])

  const p = s.people.find((a) => a.id === s.person)!
  const m = s.services.find((a) => a.id === s.service)!
  const room = s.rooms.find((r) => r.id === s.room)!
  const line = s.lines.at(-1)
  const status = !line
    ? '等待'
    : line.status === 'stream'
      ? line.content
        ? '生成中'
        : '等待回复'
      : line.status === 'error'
        ? '失败'
        : line.status === 'stopped'
          ? '已停止'
          : '完成'
  const target = s.dial === 'room' ? '会话' : '角色'
  async function bind(value: boolean) {
    setBinding(true)
    const result = await run({ op: 'shortcut', value })
    setProblem(result.error || '')
    setBinding(false)
  }
  return (
    <div className="stack su7-device">
      <div className="row spread su7-connection">
        <strong>
          <Keyboard /> 实体键盘 · {deviceLabel(hw, false)}
        </strong>
        <InputCheckButton
          device={device}
          hw={hw}
          mapping={s.mapping}
          dial={s.dial}
          onOpen={cancelPreview}
        />
        {hw.status === 'offline' ? (
          <button className="outline" onClick={() => device.connect()}>
            连接 SU7
          </button>
        ) : (
          <button onClick={() => device.disconnect()}>
            {hw.status === 'connecting' ? '取消连接' : '断开'}
          </button>
        )}
      </div>
      {hw.error && (
        <small className="error" role="alert">
          {hw.error}
        </small>
      )}
      {hw.status === 'connected' && (
        <label className="check">
          <input type="checkbox" checked={hw.enabled} onChange={(e) => device.enable(e.target.checked)} />
          启用实体映射，仅控制本客户端
        </label>
      )}
      <div className="row spread">
        <label className="check">
          <input
            type="checkbox"
            checked={s.virtual}
            onChange={(e) => run({ op: 'virtual', value: e.target.checked })}
          />
          启用虚拟九键与旋钮
        </label>
        <small title="当前固件不支持投送角色画面">320 × 240 本机预览</small>
      </div>
      <div className="display" data-status={line?.status} aria-label="SU7 彩屏预览">
        <div className="row spread">
          <span>SU7　/　{s.mode}</span>
          <span className="signal" role="status">
            {status}
          </span>
        </div>
        <div className="su7-orbit">
          <Seal p={p} />
        </div>
        <strong title={p.name}>{p.name}</strong>
        <div className="clip su7-model" title={m.model}>
          {m.model}
        </div>
        <div className="row su7-track" data-selecting={!!preview} aria-live="polite">
          <small>{preview ? '预选' + target : '当前会话'}</small>
          <span className="clip grow" title={preview || room.title}>
            {preview || room.title}
          </span>
          {preview && <ArrowElbowDownLeft aria-label="按下确认" />}
        </div>
      </div>
      {layouts.controls}
      <div className="keys">
        {s.mapping.map((a, i) => (
          <button
            disabled={!s.virtual || a === 'none'}
            key={i}
            title={'K0' + (i + 1) + ' ' + labels[a]}
            data-action={a}
            data-lit={pulse === i}
            onClick={() => device.virtualKey(i)}
          >
            <small>K0{i + 1}</small>
            {a === 'continue' ? 'Continue' : labels[a]}
          </button>
        ))}
      </div>
      <Dial device={device} pulse={pulse} angle={angle} />
      <small className="su7-tip">
        {preview ? '按下确认预选，Esc 取消。' : '滚轮、上下拖动或方向键预选，按下确认。'}
      </small>
      <hr />
      <div className="su7-bind">
        <label className="check">
          <input
            type="checkbox"
            checked={s.shortcut}
            disabled={binding}
            onChange={(e) => void bind(e.target.checked)}
          />
          全局唤起提问
          <kbd>{shortcutLabel(navigator.platform.startsWith('Mac'))}</kbd>
        </label>
        <small>运行期间可从其他应用切回输入框。不会读取剪贴板或自动发送。</small>
        {problem && (
          <small className="error" role="alert">
            {problem}
          </small>
        )}
      </div>
      <small className="su7-map-guide">
        可绑定「续聊清单」「聊天常用语」或「旋钮选信」。光标在来信回复框时，常用语键可选回复，按下只插入草稿。
      </small>
      <details>
        <summary>自定义九键映射</summary>
        <div className="su7-map">
          {s.mapping.map((a, i) => (
            <label key={i}>
              K0{i + 1}
              <select
                aria-label={'K0' + (i + 1) + ' 映射'}
                value={a}
                onChange={(e) =>
                  run({
                    op: 'bind',
                    index: i,
                    action: e.target.value as Action,
                  })
                }
              >
                {Object.entries(labels).map(([action, label]) => (
                  <option key={action} value={action}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
        <button className="outline" disabled={!layouts.ready} onClick={layouts.restoreDefault}>
          还原默认映射
        </button>
      </details>
      <small>方案只修改本机映射，K08、K09 默认留给离线工作台。实体屏暂不支持投送角色画面。</small>
    </div>
  )
}

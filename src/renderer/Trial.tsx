import { lazy, Suspense, useState, useRef, useLayoutEffect } from 'react'
import { ChatsCircle, ArrowCounterClockwise, LockSimple } from '@phosphor-icons/react'
import { voices, exercises, audition } from '../shared/trial'
import { traits, type Trait } from '../shared/bond'
import { Modal, Seal, useApp } from './ui'
const Markdown = lazy(() => import('./Markdown'))
import './trial.css'

export function Trial() {
  const [open, show] = useState(false)
  return (
    <>
      <button className="outline try-style" onClick={() => show(true)}>
        <ChatsCircle />
        试聊语气
      </button>
      {open && <Practice close={() => show(false)} />}
    </>
  )
}
function Practice({ close }: { close: () => void }) {
  const { s, run, toast } = useApp()
  const p = s.people.find((p) => p.id === s.person)!
  const [setting, select] = useState('当前设置')
  const [index, change] = useState(0)
  const [later, append] = useState<string[]>([])
  const [saving, wait] = useState(false)
  const feed = useRef<HTMLDivElement>(null)
  const style = voices[setting] ?? s.bond.settings
  const rows = audition(p.name, style, exercises[index], later)
  useLayoutEffect(() => {
    const el = feed.current
    if (el) el.scrollTop = later.length ? el.scrollHeight : 0
  }, [setting, index, later])
  async function apply() {
    if (!voices[setting] || saving) return
    wait(true)
    const r = await run({ op: 'bond', person: p.id, action: 'settings', patch: voices[setting] })
    wait(false)
    if (!r.error) {
      close()
      toast('已将「' + setting + '」应用到' + p.name + '。')
    }
  }
  return (
    <Modal title="试聊语气" close={close}>
      <div className="practice-top row">
        <Seal p={p} />
        <strong className="clip">{p.name}</strong>
        <span className="grow" />
        <small>
          <LockSimple />
          本地模拟 · 不写入聊天
        </small>
      </div>
      <div className="row trial-tabs" aria-label="选择语气">
        {['当前设置', ...Object.keys(voices)].map((v) => (
          <button key={v} aria-pressed={v === setting} onClick={() => select(v)}>
            {v}
          </button>
        ))}
      </div>
      <small className="voice-label">
        {(Object.keys(traits) as Trait[]).map((k) => traits[k].levels[style[k] - 1]).join('  ·  ')}
      </small>
      <div className="trial-box">
        <div className="row example-tabs">
          {exercises.map((v, i) => (
            <button
              key={v.label}
              aria-pressed={i === index}
              onClick={() => {
                append([])
                change(i)
              }}
            >
              {v.label}
            </button>
          ))}
          <span className="grow" />
          <button title="重新试聊" onClick={() => append([])}>
            <ArrowCounterClockwise />
          </button>
        </div>
        <div className="trial-turns" ref={feed} aria-live="polite">
          {rows.map(({ text, answer }, n) => (
            <div key={n}>
              <p className="trial-mine">{text}</p>
              <div className="trial-answer row">
                <Seal p={p} />
                <div className="body">
                  <Suspense fallback={answer}>
                    <Markdown content={answer} />
                  </Suspense>
                </div>
              </div>
            </div>
          ))}
        </div>
        <div className="row trial-follow">
          {later.length < 4 ? (
            ['继续', '换一个试试', '为什么'].map((q) => (
              <button key={q} onClick={() => append([...later, q])}>
                {q}
              </button>
            ))
          ) : (
            <button onClick={() => append([])}>再试一次</button>
          )}
        </div>
      </div>
      <small>
        用固定场景比较语气，不读取私聊或长期记忆。实际模型的回复会有所不同。应用后仅修改这个角色的语气、篇幅和引导。
      </small>
      <div className="row end">
        <button onClick={close}>关闭试聊</button>
        <button className="primary" disabled={saving || !voices[setting]} onClick={apply}>
          应用到当前角色
        </button>
      </div>
    </Modal>
  )
}

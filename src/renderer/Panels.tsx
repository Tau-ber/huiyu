import { lazy, Suspense, useRef, useState } from 'react'
import {
  Check,
  Copy,
  DownloadSimple,
  Images,
  FileArrowUp,
  PencilSimple,
  Plus,
  Trash,
  WarningCircle,
} from '@phosphor-icons/react'
import { type Line, type Service, type ServiceForm } from '../shared/api'
import { parseCard, presets, validateCard, type Card } from '../shared/personas'
import { Seal, useApp } from './ui'

const Trial = lazy(() => import('./Trial').then((m) => ({ default: m.Trial })))
const blank: Card = {
  name: '',
  subtitle: '自定义角色',
  avatar: 'xingyao',
  prompt: '',
  greeting: '你好，今天想聊点什么？',
}
export function PersonPanel({ create }: { create: boolean }) {
  const { s, run, open, toast, confirm } = useApp()
  const current = s.people.find((a) => a.id === s.person)!
  const [form, setForm] = useState<Card>(create ? blank : validateCard(current))
  const file = useRef<HTMLInputElement>(null)
  const edit = (change: Partial<Card>) => setForm({ ...form, ...change })
  const save = async (copy = false) => {
    const result = await run({
      op: 'card',
      id: create || copy ? undefined : current.id,
      card: copy ? { ...form, name: form.name.slice(0, 27) + ' 副本' } : form,
    })
    if (!result.error) {
      open()
      toast(copy ? '已复制人设，私聊与记忆保持独立。' : '角色已保存。')
    }
  }
  return (
    <div className="stack">
      <div className="row">
        <Seal p={form} />
        <input
          placeholder="角色名"
          aria-label="角色名"
          value={form.name}
          maxLength={32}
          onChange={(e) => edit({ name: e.target.value })}
        />
      </div>
      {!create && (
        <button className="outline" onClick={() => open('archive')}>
          <Images />
          外观与备份
        </button>
      )}
      {!create && (
        <Suspense fallback={<small>正在准备试聊…</small>}>
          <Trial />
        </Suspense>
      )}
      <div className="row">
        <span>字标颜色</span>
        {(['xingyao', 'chenghai', 'xiaoman'] as const).map((avatar, i) => (
          <button
            key={avatar}
            title={['青玉', '海蓝', '杏黄'][i]}
            className={'swatch ' + avatar}
            onClick={() => edit({ avatar })}
          >
            {form.avatar === avatar && <Check />}
          </button>
        ))}
      </div>
      <label>
        简介
        <input maxLength={32} value={form.subtitle} onChange={(e) => edit({ subtitle: e.target.value })} />
      </label>
      <label>
        开场白
        <textarea
          rows={2}
          value={form.greeting}
          maxLength={160}
          onChange={(e) => edit({ greeting: e.target.value })}
        />
      </label>
      <label>
        人格提示词
        <textarea
          rows={10}
          maxLength={12000}
          value={form.prompt}
          onChange={(e) => edit({ prompt: e.target.value })}
          placeholder="描述说话习惯、擅长的事与互动边界…"
        />
      </label>
      <button className="primary" onClick={() => save()}>
        {create ? '创建角色' : '保存修改'}
      </button>
      {!create && (
        <div className="row wrap">
          <button onClick={() => save(true)}>
            <Copy />
            复制角色
          </button>
          <button onClick={() => run({ op: 'export', id: current.id })}>
            <DownloadSimple />
            导出已保存的人设
          </button>
        </div>
      )}
      {create && (
        <>
          <input
            hidden
            type="file"
            accept=".json"
            ref={file}
            onChange={async (e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (!f) return
              try {
                if (f.size > 512 * 1024) throw Error('人格卡太大。')
                setForm(parseCard(await f.text()))
                toast('请检查导入的人设，确认后再创建。')
              } catch (err) {
                toast((err as Error).message)
              }
            }}
          />
          <button className="outline" onClick={() => file.current?.click()}>
            <FileArrowUp />
            导入 JSON 人格卡
          </button>
          <button
            onClick={async () => {
              await run({ op: 'restore' })
              toast('已补回缺失的预设，保留现有修改。')
            }}
          >
            补回已删除的预设
          </button>
        </>
      )}
      <small>人格卡只包含人设。复制或导出时不含聊天、模型和记忆。</small>
      {!create && current.preset !== null && (
        <button
          onClick={() =>
            confirm('将预设原文填回编辑区？保存后生效。', () => setForm(presets[current.preset!]))
          }
        >
          恢复预设内容
        </button>
      )}
      {!create && (
        <button
          className="danger"
          onClick={() =>
            confirm('删除「' + current.name + '」及其所有会话和记忆？此操作无法撤回。', async () => {
              const r = await run({ op: 'deleteCard', id: current.id })
              if (!r.error) open()
            })
          }
        >
          <Trash />
          删除角色
        </button>
      )}
    </div>
  )
}

const credential = {
  none: '未设置密钥',
  saved: '系统加密保存',
  session: '密钥仅本次有效',
  unavailable: '请重新填写密钥',
}
export function Services({ add }: { add: boolean }) {
  const { s, run, open, confirm } = useApp()
  const [edit, setEdit] = useState<Service | null | undefined>(add ? null : undefined)
  if (edit !== undefined) return <ServiceEditor service={edit} back={() => setEdit(undefined)} />
  return (
    <div className="stack">
      {s.services.some((m) => m.models && m.models.length > 1) && (
        <div className="favorites">
          <h3>快速切换</h3>
          {s.services
            .filter((m) => m.id !== 'demo')
            .map((m) => (
              <div key={m.id}>
                <small>{m.name}</small>
                <div className="row wrap">
                  {m.models?.map((id) => (
                    <button
                      key={id}
                      aria-pressed={s.service === m.id && m.model === id}
                      onClick={async () => {
                        if (s.service !== m.id || m.model !== id) {
                          const r = await run(
                            m.model === id
                              ? { op: 'service', id: m.id }
                              : { op: 'choose', id: m.id, model: id },
                          )
                          if (r.error) return
                        }
                        open()
                      }}
                    >
                      {id}
                    </button>
                  ))}
                </div>
              </div>
            ))}
        </div>
      )}
      <small>切换后保留本地历史。发送给新服务前，可查看并选择带入的内容。</small>
      {s.services.map((m) => (
        <div className={'item row ' + (m.id === s.service ? 'chosen' : '')} key={m.id}>
          <button
            className="pick"
            onClick={async () => {
              if (m.id !== s.service) await run({ op: 'service', id: m.id })
              open()
            }}
          >
            <strong>
              {m.name} {m.id === s.service && <Check />}
            </strong>
            <small>
              {m.id === 'demo' ? '离线示例，不调用模型' : m.model + ' · ' + credential[m.keyState]}
            </small>
            {m.baseUrl && <small>{m.baseUrl}</small>}
          </button>
          {m.id !== 'demo' && (
            <>
              <button title="编辑服务" onClick={() => setEdit(m)}>
                <PencilSimple />
              </button>
              <button
                title="删除服务"
                onClick={() =>
                  confirm('删除服务和凭据？本地聊天将保留。', () => run({ op: 'deleteService', id: m.id }))
                }
              >
                <Trash />
              </button>
            </>
          )}
        </div>
      ))}
      <button className="primary" onClick={() => setEdit(null)}>
        <Plus />
        添加模型服务
      </button>
      <small>目前支持 OpenAI 兼容的 Chat Completions 文本接口，具体能力取决于服务方。</small>
      {s.services.some((m) => m.keyState === 'session') && (
        <p className="error">系统凭据存储不可用，密钥只在本次启动期间有效。</p>
      )}
      <button
        className="outline"
        onClick={() => {
          open('context')
        }}
      >
        查看下次请求的上下文
      </button>
    </div>
  )
}
function ServiceEditor({ service, back }: { service: Service | null; back: () => void }) {
  const { run, open, toast } = useApp()
  const [form, setForm] = useState<ServiceForm>({
    id: service?.id,
    name: service?.name || '',
    model: service?.model || '',
    baseUrl: service?.baseUrl || '',
    models: service?.models ?? [],
  })
  const [available, setAvailable] = useState<string[]>([])
  const [extra, setExtra] = useState('')
  const [busy, setBusy] = useState(false)
  const [info, setInfo] = useState('')
  const changed = service && service.baseUrl !== form.baseUrl.trim().replace(/\/+$/, '')
  const edit = (change: Partial<ServiceForm>) => {
    setInfo('')
    setForm({ ...form, ...change })
  }
  const models = Array.from(
    new Set(
      [form.model.trim(), ...(form.models ?? []), ...extra.split(/[,，\n]/).map((n) => n.trim())].filter(
        Boolean,
      ),
    ),
  )
  const getModels = async () => {
    setInfo('')
    setBusy(true)
    setAvailable([])
    const r = await run({ op: 'listModels', form })
    setBusy(false)
    if (r.error) {
      setInfo(r.error)
      return
    }
    setAvailable(r.models ?? [])
    setInfo('读取到 ' + r.models?.length + ' 个模型，请选择支持文本对话的 ID。')
  }
  const submit = async (probe: boolean) => {
    setBusy(true)
    setInfo('')
    const r = await run({ op: probe ? 'probe' : 'saveService', form: { ...form, models } })
    setBusy(false)
    if (probe || r.error) {
      setInfo(r.error || r.message || '')
      return
    }
    const state = r.state.services.find((m) => m.id === r.state.service)!
    toast(
      state.keyState === 'session' ? '系统凭据存储不可用，密钥仅本次启动有效。' : '已切换到 ' + state.model,
    )
    open()
  }
  return (
    <div className="stack">
      <div className="row spread">
        <strong>{service ? '编辑服务' : '连接自己的模型'}</strong>
        <button disabled={busy} onClick={back}>
          服务列表
        </button>
      </div>
      <small>OpenAI 兼容 · Chat Completions 文本接口</small>
      {!service && (
        <div className="prefill">
          <div className="row wrap">
            <button
              disabled={busy}
              className="outline"
              onClick={() => {
                setAvailable([])
                setExtra('')
                edit({
                  name: '本机模拟',
                  baseUrl: 'http://127.0.0.1:8787/v1',
                  model: 'mock-chat',
                  key: undefined,
                  models: ['mock-chat', 'slow'],
                })
              }}
            >
              填入本机模拟配置
            </button>
            <button
              disabled={busy}
              className="outline"
              onClick={() => {
                setAvailable([])
                setExtra('')
                edit({
                  name: '本机 Qwen',
                  baseUrl: 'http://127.0.0.1:29647/v1',
                  model: 'qwen2.5:0.5b',
                  key: undefined,
                  models: [],
                })
              }}
            >
              填入本机 Qwen
            </button>
          </div>
          <small>仅填写配置。请先启动对应的本机服务。</small>
        </div>
      )}
      <fieldset disabled={busy} className="stack">
        <label>
          服务名称
          <input
            value={form.name}
            maxLength={80}
            onChange={(e) => edit({ name: e.target.value })}
            placeholder="我的本地服务"
          />
        </label>
        <label>
          Base URL
          <input
            value={form.baseUrl}
            placeholder="http://127.0.0.1:8787/v1"
            onChange={(e) => {
              setAvailable([])
              setExtra('')
              edit({ baseUrl: e.target.value, key: undefined, changeAddress: false, models: [] })
            }}
          />
        </label>
        <small>自动追加 /chat/completions。外部地址须用 HTTPS。</small>
        <label>
          模型 ID
          <input
            value={form.model}
            maxLength={160}
            placeholder="mock-chat"
            onChange={(e) => edit({ model: e.target.value })}
          />
        </label>
        <label>
          API Key（可选）
          <input
            autoComplete="off"
            type="password"
            value={form.key || ''}
            onChange={(e) => edit({ key: e.target.value })}
            placeholder={
              service && !changed && form.key === undefined
                ? credential[service.keyState] + '，留空不改'
                : '免密钥服务可留空'
            }
          />
        </label>
        {service && !changed && service.keyState !== 'none' && (
          <button onClick={() => edit({ key: form.key === '' ? undefined : '' })}>
            {form.key === '' ? '将移除密钥，点此撤销' : '移除已保存的密钥'}
          </button>
        )}
        {changed && (
          <label className="check">
            <input
              type="checkbox"
              checked={!!form.changeAddress}
              onChange={(e) => edit({ changeAddress: e.target.checked })}
            />
            确认新地址。旧密钥不会沿用，保存后移除。
          </label>
        )}
        <small>密钥由系统加密保护，不可用时只在本次启动中保留。</small>
        <details className="model-options">
          <summary>常用模型与列表 · {models.length} / 20</summary>
          <small>
            可手动添加多个 ID，或主动请求当前地址的 /models。读取列表会使用此服务的密钥，不传对话。
          </small>
          <button className="outline" onClick={getModels} disabled={!form.baseUrl.trim()}>
            读取模型列表
          </button>
          {!!available.length && (
            <label>
              选择模型
              <select
                value=""
                onChange={(e) => {
                  if (e.target.value)
                    edit({ model: e.target.value, models: [...new Set([...models, e.target.value])] })
                }}
              >
                <option value="">选中后设为当前并加入常用</option>
                {available.map((a) => (
                  <option key={a}>{a}</option>
                ))}
              </select>
            </label>
          )}
          <label>
            其他模型 ID
            <textarea
              rows={2}
              placeholder="用逗号或换行分隔"
              value={extra}
              onChange={(e) => setExtra(e.target.value)}
            />
          </label>
          <div className="row wrap">
            {models.map((id) => (
              <button
                key={id}
                disabled={id === form.model.trim()}
                title={id === form.model.trim() ? '当前模型' : '移除 ' + id}
                onClick={() => {
                  setExtra('')
                  edit({ models: models.filter((m) => m !== id) })
                }}
              >
                {id}
                {id !== form.model.trim() ? ' ×' : ''}
              </button>
            ))}
          </div>
        </details>
        <p className="notice">
          <WarningCircle /> 测试会向该地址发送「请只回复 OK」，可能产生推理费用，不含聊天和记忆。
        </p>
        <button className="outline" onClick={() => submit(true)}>
          {busy ? '处理中…' : '测试连接'}
        </button>
        {info && <span role="status">{info}</span>}
        <button className="primary" onClick={() => submit(false)}>
          保存并使用
        </button>
      </fieldset>
    </div>
  )
}
export function History({ lines }: { lines: Line[] }) {
  return (
    <details>
      <summary>历史消息 · {lines.length / 2} 轮</summary>
      {lines.map((l) => (
        <p className="raw" key={l.id}>
          <b>{l.role === 'user' ? '我' : '角色'}　</b>
          {l.content}
        </p>
      ))}
      {!lines.length && <small>不包含历史。</small>}
    </details>
  )
}

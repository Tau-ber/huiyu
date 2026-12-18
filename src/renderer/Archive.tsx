import { useRef, useState } from 'react'
import {
  ArrowLeft,
  DownloadSimple,
  FileArrowUp,
  Image,
  WarningCircle,
  LockKey,
} from '@phosphor-icons/react'
import { Modal, Seal, useApp } from './ui'
import type { ArchiveCommand, ArchivePreview, PhotoSlot } from '../shared/archive'
import { validArchivePassword } from '../shared/archive'
import type { PhraseScope } from '../shared/phrases'
import { ExportOptions, PhrasePreview, Transfer } from './Transfer'
import './archive.css'

function PasswordDialog({
  saving,
  busy,
  error,
  close,
  submit,
}: {
  saving: boolean
  busy: boolean
  error: string
  close: () => void
  submit: (password: string, scopes: PhraseScope[]) => void
}) {
  const first = useRef<HTMLInputElement>(null)
  const repeat = useRef<HTMLInputElement>(null)
  const [invalid, setInvalid] = useState('')
  const [scopes, setScopes] = useState<PhraseScope[]>([])
  function send() {
    if (busy || !first.current) return
    setInvalid('')
    const password = first.current.value
    if (saving && !validArchivePassword(password)) {
      setInvalid('请填写至少 12 个字符，不能全为空格。')
      return
    }
    if (saving && password !== repeat.current?.value) {
      setInvalid('两次密码不一致，请重新确认。')
      if (repeat.current) repeat.current.value = ''
      repeat.current?.focus()
      return
    }
    first.current.value = ''
    if (repeat.current) repeat.current.value = ''
    submit(password, scopes)
  }
  return (
    <Modal
      title={saving ? '设置备份密码' : '解锁私人备份'}
      close={() => {
        if (!busy) close()
      }}
    >
      <div className="su7-archive stack archive-password">
        <p>
          {saving
            ? '文件包含完整角色资料、图片、记忆和全部私聊，请勿分享。密码至少 12 个字符，建议使用独有的长口令。'
            : '输入导出时设置的密码。解锁后可先预览，再决定是否恢复。'}
        </p>
        <label>
          备份密码
          <input
            autoFocus
            autoComplete="off"
            type="password"
            maxLength={256}
            ref={first}
            disabled={busy}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                if (saving) repeat.current?.focus()
                else send()
              }
            }}
          />
        </label>
        {saving && (
          <label>
            再次输入密码
            <input
              type="password"
              autoComplete="off"
              maxLength={256}
              ref={repeat}
              disabled={busy}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) send()
              }}
            />
          </label>
        )}
        {saving && <ExportOptions selected={scopes} change={setScopes} busy={busy} />}
        {saving && (
          <p className="notice">
            <WarningCircle /> 密码不会保存，遗忘后无法找回。加密仅适用于导出的 .su7 文件。
          </p>
        )}
        {(invalid || error) && (
          <span role="alert" className="error">
            {invalid || error}
          </span>
        )}
        <div className="row end">
          <button onClick={close} disabled={busy}>
            取消
          </button>
          <button className="primary" disabled={busy} onClick={send}>
            {busy ? '处理中…' : saving ? '加密并保存' : '解锁并预览'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

export function ArchivePanel() {
  const { s, run, confirm, open } = useApp()
  const person = s.people.find((p) => p.id === s.person)!
  const appearance = s.appearances[person.id] ?? {}
  const streaming = s.lines.at(-1)?.status === 'stream'
  const [saving, setSaving] = useState(false)
  const [picking, setPicking] = useState(false)
  const [preview, setPreview] = useState<ArchivePreview>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function act(command: ArchiveCommand) {
    if (busy) return
    setBusy(true)
    setError('')
    const r = await run(command)
    setBusy(false)
    if (r.error) setError(r.error)
    if (command.action === 'mergePhrases') setPicking(false)
    if (command.action === 'protect') setSaving(false)
    if (command.action !== 'unlock' || !r.error) setPreview(r.archivePreview)
    if (command.action === 'restore' && !r.error) open()
  }

  const base = { op: 'archive', person: person.id } as const
  function buttons(slot: PhotoSlot) {
    const image = appearance[slot === 'avatar' ? 'avatarUrl' : 'backgroundUrl']
    const label = slot === 'avatar' ? '头像' : '背景'
    return (
      <div className="row wrap">
        <button className="outline" onClick={() => act({ ...base, action: 'photo', slot })}>
          <Image />
          {image ? '更换' : '选择'}
          {label}
        </button>
        {image && (
          <button
            onClick={() =>
              confirm('恢复默认' + label + '？不会删除原图片。', () =>
                act({ ...base, action: 'reset', slot }),
              )
            }
          >
            重置{label}
          </button>
        )}
      </div>
    )
  }
  const finish = (action: 'cancel' | 'restore') => {
    if (preview && !busy) void act({ ...base, action, token: preview.token })
  }
  return (
    <div className="su7-archive stack">
      <div className="row spread">
        <strong className="clip" title={person.name}>
          {person.name}
        </strong>
        <button onClick={() => open('person')}>
          <ArrowLeft />
          角色设置
        </button>
      </div>
      <fieldset disabled={busy} className="stack">
        <div className="artwork">
          {appearance.backgroundUrl && <img src={appearance.backgroundUrl} alt="当前对话背景" />}
          <Seal p={person} big />
        </div>
        <small>
          选择本机 PNG 或 JPEG，每张不超过 12 MB。头像将居中裁剪，背景会缩小保存。图片不会发送给模型。
        </small>
        {buttons('avatar')}
        {buttons('background')}
        <hr />
        <h3>私人备份</h3>
        <small>
          包含当前角色的私聊、记忆、图片和相处设置，不含模型配置和凭据。只想分享人设时，请导出人格卡。
        </small>
        <button
          className="primary"
          disabled={streaming}
          onClick={() => {
            setError('')
            setSaving(true)
          }}
        >
          <LockKey />
          导出加密备份
        </button>
        <button className="outline" onClick={() => act({ ...base, action: 'preview' })}>
          <FileArrowUp />
          从备份恢复角色
        </button>
        <small>支持加密 .su7 和旧版明文 JSON。可以恢复为新角色，也可以只导入加密备份中附加的常用语。</small>
        <button
          className="plain-backup"
          disabled={streaming}
          onClick={() =>
            confirm(
              '导出的明文文件会包含「' +
                person.name +
                '」的全部私聊、记忆、待确认建议和图片，不附加常用语。请保存到私人位置。确认导出？',
              () => act({ ...base, action: 'backup' }),
            )
          }
        >
          <DownloadSimple />
          导出明文备份（JSON）
        </button>
        {streaming && <small>请等回复完成或停止生成后再备份。</small>}
      </fieldset>
      {busy && <small role="status">正在处理…</small>}
      {!preview?.locked && error && (
        <span className="error" role="alert">
          {error}
        </span>
      )}
      {(saving || preview?.locked) && (
        <PasswordDialog
          saving={saving}
          busy={busy}
          error={error}
          close={() => {
            if (saving) setSaving(false)
            else finish('cancel')
          }}
          submit={(password, scopes) => {
            if (saving) void act({ ...base, action: 'protect', password, scopes })
            else if (preview?.locked)
              void act({ ...base, action: 'unlock', token: preview.token, password })
          }}
        />
      )}
      {preview && !preview.locked && picking && preview.phrases && (
        <Transfer
          source={preview.name}
          target={person.name}
          incoming={preview.phrases}
          busy={busy}
          back={() => {
            if (!busy) setPicking(false)
          }}
          merge={(indices) => void act({ ...base, action: 'mergePhrases', token: preview.token, indices })}
        />
      )}
      {preview && !preview.locked && !picking && (
        <Modal title="预览私人备份" close={() => finish('cancel')}>
          <div className="su7-archive stack archive-preview">
            <div className="stack item">
              <strong>
                {preview.name} · {preview.subtitle}
              </strong>
              <small>{new Date(preview.created).toLocaleString('zh-CN')} 导出</small>
              <p>
                {preview.rooms} 个会话 · {preview.messages} 条消息
                <br />
                {preview.memories} 条记忆 · {preview.candidates} 条待确认建议
              </p>
              <small>
                {preview.avatar ? '自定义头像' : '默认字标'} ·{' '}
                {preview.background ? '自定义背景' : '默认背景'}
              </small>
              <details>
                <summary>查看人格提示词</summary>
                <p className="raw">{preview.prompt}</p>
              </details>
              {!!preview.phrases?.length && <PhrasePreview phrases={preview.phrases} />}
            </div>
            <p className="notice">
              <WarningCircle /> 此备份包含私人对话，请妥善保管。只恢复可信来源的备份。
            </p>
            <p>
              {preview.phrases?.length ? '新角色会带上备份中的全部常用语。' : ''}
              恢复角色会停止当前生成并切回本地模拟，保留已有角色和会话。
            </p>
            <div className="row end wrap">
              <button disabled={busy} onClick={() => finish('cancel')}>
                取消
              </button>
              {!!preview.phrases?.length && (
                <button disabled={busy} className="outline" onClick={() => setPicking(true)}>
                  只导入常用语
                </button>
              )}
              <button disabled={busy} className="primary" onClick={() => finish('restore')}>
                {busy ? '正在恢复，请稍候…' : '恢复为新角色'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import {
  ArrowElbowDownLeft,
  Copy,
  MagnifyingGlass,
  PencilSimple,
  Plus,
  PushPin,
  Trash,
  X,
} from '@phosphor-icons/react'
import {
  phraseLimit,
  phraseTitleLimit,
  phraseTextLimit,
  type Phrase,
  type PhraseScope,
  type PhraseCommand,
} from '../shared/phrases'
import { socialLimit } from '../shared/social'
import { insertText, phraseMatch, samples, type DraftRange } from '../shared/phrase-book'
import { Modal, useApp } from './ui'
import { PhraseCopy, roleLabel } from './PhraseCopy'
import './phrases.css'

type Form = Pick<Phrase, 'title' | 'text' | 'pinned'> & Partial<Pick<Phrase, 'id' | 'revision'>>
type Action = ({ action: 'save' } & Form) | { action: 'delete'; id: string; revision: string }
type Props = {
  scope: PhraseScope
  current: string
  range: DraftRange
  close: () => void
  insert: (next: DraftRange) => void
}
export default function PhraseList({ scope, range, current, close, insert }: Props) {
  const { s, run } = useApp()
  const person = s.person
  const name = s.people.find((p) => p.id === person)!.name
  const reply = scope === 'reply'
  const limit = reply ? socialLimit : 100000
  const [saved, load] = useState<Phrase[]>()
  const [busy, wait] = useState(false)
  const [copying, setCopying] = useState(false)
  const [copied, setCopied] = useState(0)
  const copyButton = useRef<HTMLButtonElement>(null)
  const returning = useRef(false)
  const [query, search] = useState('')
  const [error, fail] = useState('')
  const [form, edit] = useState<Form>()
  const [deleting, remove] = useState<Phrase>()
  const [invalidated, retry] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const selected = range.end - range.start
  const fromDraft = selected ? range.value.slice(range.start, range.end) : range.value
  const match = phraseMatch(query)
  const mine = saved?.filter(match) ?? []
  const examples = samples(scope, s.mode).filter(match)
  const origin = { op: 'phrases', person, scope } as const
  useEffect(() => {
    let done = false
    void run({ ...origin, action: 'list' }).then((r) => {
      if (done) return
      if (r.error || !r.phrases) fail(r.error ?? '未能读取常用语。')
      else load(r.phrases)
    })
    return () => {
      done = true
    }
  }, [person, scope, invalidated])
  useLayoutEffect(() => {
    if (form || deleting || copying) return
    if (returning.current) {
      returning.current = false
      copyButton.current?.focus()
    } else input.current?.focus()
  }, [!!form, !!deleting, copying])
  useEffect(() => {
    if (list.current) list.current.scrollTop = 0
  }, [query])
  function returnFromCopy() {
    returning.current = true
    setCopying(false)
  }
  function back() {
    if (busy) return
    if (copying) {
      returnFromCopy()
    } else if (form || deleting) {
      edit(undefined)
      remove(undefined)
      fail('')
    } else close()
  }
  async function update(action: Action) {
    if (busy) return
    setCopied(0)
    wait(true)
    fail('')
    const command: PhraseCommand = { ...origin, ...action }
    const r = await run(command)
    wait(false)
    if (r.error || !r.phrases) {
      fail(r.error ?? '操作未完成，请重试。')
      return
    }
    load(r.phrases)
    if (form) search('')
    edit(undefined)
    remove(undefined)
    if (list.current) list.current.scrollTop = 0
  }
  function choose(text: string) {
    if (busy) return
    if (current !== range.value) return fail('草稿已变化，请重新打开常用语。')
    const next = insertText(range, text, limit)
    if (next.error !== undefined) return fail(next.error)
    insert(next)
  }
  function begin(data: Form) {
    setCopied(0)
    edit(data)
    fail('')
  }
  function browse(e: KeyboardEvent) {
    if (
      e.nativeEvent.isComposing ||
      e.keyCode === 229 ||
      busy ||
      e.altKey ||
      e.metaKey ||
      e.ctrlKey ||
      e.shiftKey
    )
      return
    const items = Array.from(list.current?.querySelectorAll<HTMLButtonElement>('.phrase-insert') ?? [])
    const index = items.indexOf(e.target as HTMLButtonElement)
    const first = e.target === input.current
    if (!items.length || (!first && index < 0)) return
    if (e.key === 'Enter' && first) {
      e.preventDefault()
      if (!e.repeat) items[0].click()
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const dest = e.key === 'ArrowDown' ? Math.min(index + 1, items.length - 1) : index - 1
      if (dest < 0) input.current?.focus()
      else items[dest].focus()
    }
  }
  const entry = (item: Pick<Phrase, 'title' | 'text'>, record?: Phrase) => {
    const { title, text } = item
    return (
      <div className="phrase-item" key={record?.id ?? title}>
        <button
          className="phrase-insert"
          aria-label={'插入 ' + title}
          disabled={busy}
          onClick={() => choose(text)}
        >
          <strong>{title}</strong>
          <span>{text}</span>
        </button>
        {record ? (
          <div className="row">
            <button
              title={record.pinned ? '取消置顶' : '置顶'}
              aria-label={(record.pinned ? '取消置顶 ' : '置顶 ') + title}
              aria-pressed={record.pinned}
              disabled={busy}
              onClick={() => void update({ action: 'save', ...record, pinned: !record.pinned })}
            >
              <PushPin weight={record.pinned ? 'fill' : 'regular'} />
            </button>
            <button title="编辑" aria-label={'编辑 ' + title} disabled={busy} onClick={() => begin(record)}>
              <PencilSimple />
            </button>
            <button
              title="删除"
              aria-label={'删除 ' + title}
              disabled={busy}
              onClick={() => {
                remove(record)
                fail('')
              }}
            >
              <Trash />
            </button>
          </div>
        ) : (
          <button
            title="插入草稿"
            aria-label={'使用内置短语 ' + title}
            onClick={() => choose(text)}
            disabled={busy}
          >
            <ArrowElbowDownLeft />
          </button>
        )}
      </div>
    )
  }
  const full = (saved?.length ?? 0) >= phraseLimit
  return (
    <Modal
      title={
        copying
          ? '从其他角色复制'
          : deleting
            ? '删除常用语'
            : form
              ? form.id
                ? '编辑常用语'
                : '新建常用语'
              : reply
                ? '常用回复'
                : '聊天常用语'
      }
      close={back}
      actions={
        <>
          <span className="phrase-role clip" title={name}>
            {copying ? '复制到 ' + roleLabel(s.people, person) : name}
          </span>
          {!copying && !form && !deleting && (
            <button
              className="phrase-copy-entry"
              ref={copyButton}
              disabled={busy || !saved || s.people.length < 2}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && event.repeat) event.preventDefault()
              }}
              onClick={() => {
                fail('')
                setCopied(0)
                setCopying(true)
              }}
            >
              <Copy aria-hidden /> 从其他角色复制
            </button>
          )}
        </>
      }
    >
      {copying && saved ? (
        <PhraseCopy
          saved={saved}
          scope={scope}
          busy={busy}
          wait={wait}
          cancel={back}
          reload={load}
          complete={(next, count) => {
            load(next)
            setCopied(count)
            search('')
            returnFromCopy()
          }}
        />
      ) : form ? (
        <>
          <div className="phrase-editor">
            <label>
              标题
              <input
                aria-label="标题"
                autoFocus
                value={form.title}
                maxLength={phraseTitleLimit}
                disabled={busy}
                placeholder={reply ? '如  约定时间' : '如  整理思路'}
                onChange={(e) => {
                  edit({ ...form, title: e.target.value })
                  fail('')
                }}
              />
            </label>
            <label>
              正文
              <textarea
                aria-label="正文"
                value={form.text}
                disabled={busy}
                rows={5}
                placeholder="写下要重复使用的文字"
                onChange={(e) => {
                  edit({ ...form, text: e.target.value })
                  fail('')
                }}
              />
            </label>
            <div className="row spread">
              <label className="check">
                <input
                  type="checkbox"
                  checked={form.pinned}
                  disabled={busy}
                  onChange={(e) => edit({ ...form, pinned: e.target.checked })}
                />
                置顶
              </label>
              <small className={form.text.length > phraseTextLimit ? 'error' : ''}>
                {form.text.length} / {phraseTextLimit}
              </small>
            </div>
            <small>
              仅保存在本机，供当前角色{reply ? '回复各平台来信' : '在陪伴和编程中使用'}
              。导出加密备份时可勾选带走。
            </small>
          </div>
          {error && (
            <p className="phrase-error" role="alert">
              {error}
            </p>
          )}
          <div className="row end">
            <button onClick={back} disabled={busy}>
              取消
            </button>
            <button
              className="primary"
              disabled={
                busy || !form.title.trim() || !form.text.trim() || form.text.length > phraseTextLimit
              }
              onClick={() => void update({ action: 'save', ...form })}
            >
              保存
            </button>
          </div>
        </>
      ) : deleting ? (
        <>
          <div className="phrase-delete">
            <strong>确定删除「{deleting.title}」吗？</strong>
            <p>{deleting.text}</p>
            <small>当前草稿和已经发过的消息都会保留。</small>
          </div>
          {error && (
            <p className="phrase-error" role="alert">
              {error}
            </p>
          )}
          <div className="row spread">
            <button
              className="danger"
              onClick={() =>
                void update({ action: 'delete', id: deleting.id, revision: deleting.revision })
              }
              disabled={busy}
            >
              确认删除
            </button>
            <button autoFocus onClick={back} disabled={busy}>
              取消
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="row phrase-bar">
            <div className="phrase-find grow row">
              <MagnifyingGlass aria-hidden />
              <input
                ref={input}
                autoFocus
                aria-label="搜索常用语"
                placeholder="搜索标题或正文"
                maxLength={100}
                value={query}
                onKeyDown={browse}
                onChange={(e) => {
                  search(e.target.value)
                  setCopied(0)
                  fail('')
                }}
              />
              {query && (
                <button
                  aria-label="清空搜索"
                  onClick={() => {
                    search('')
                    input.current?.focus()
                  }}
                >
                  <X />
                </button>
              )}
            </div>
            {fromDraft.trim() && (
              <button
                className="outline"
                disabled={busy || !saved || full}
                onClick={() => begin({ title: '', text: fromDraft, pinned: false })}
              >
                {selected ? '从选区创建' : '从草稿创建'}
              </button>
            )}
            <button
              className="primary"
              disabled={busy || !saved || full}
              onClick={() => begin({ title: '', text: '', pinned: false })}
            >
              <Plus />
              新建常用语
            </button>
          </div>
          <div className="phrase-list" ref={list} onKeyDown={browse}>
            {!saved ? (
              error ? (
                <button
                  onClick={() => {
                    fail('')
                    retry((i) => i + 1)
                  }}
                >
                  重新读取
                </button>
              ) : (
                <small>正在读取…</small>
              )
            ) : (
              <>
                {mine.length > 0 && (
                  <>
                    <h3>
                      我保存的{' '}
                      <small>
                        {saved.length} / {phraseLimit}
                        {full ? ' · 已满' : ''}
                      </small>
                    </h3>
                    {mine.map((m) => entry(m, m))}
                  </>
                )}
                {examples.length > 0 && (
                  <>
                    <h3>内置{reply ? '回复' : s.mode + '短语'}</h3>
                    {examples.map((m) => entry(m))}
                  </>
                )}
                {!mine.length && !examples.length && (
                  <p className="phrase-none">没有找到匹配的常用语，换个关键词试试。</p>
                )}
              </>
            )}
          </div>
          {error ? (
            <p className="phrase-error" role="alert">
              {error}
            </p>
          ) : (
            <div className="row spread phrase-hint">
              {copied ? (
                <small role="status" className="phrase-copied">
                  已复制 {copied} 条 · 点选即可插入草稿
                </small>
              ) : (
                <small>
                  {selected ? '插入将替换选中的 ' + selected + ' 字' : '点选插入草稿，可继续编辑'} ·
                  不会发送
                </small>
              )}
              <small>↑ ↓ 选择　↵ 插入</small>
            </div>
          )}
        </>
      )}
    </Modal>
  )
}

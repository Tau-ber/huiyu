import type { OriginTarget } from './NoteOrigins'
import { NoteBatchLink, NoteImport } from './NoteImport'
import { Trial } from './Trial'
import { FollowSetting } from './TurnInfo'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRight,
  Check,
  ClockCounterClockwise,
  FileArrowUp,
  PencilSimple,
  Plus,
  PushPin,
  Trash,
} from '@phosphor-icons/react'
import { context, type Memory } from '../shared/api'
import { batchMemory, noteOrigin, notePositionLabel } from '../shared/notes'
import {
  categories,
  recallPlan,
  guessCategory,
  stages,
  traits,
  type BondSettings,
  type Candidate,
  type Trait,
} from '../shared/bond'
import { History } from './Panels'
import { Journey, SourceLink, type Source, type Seed } from './Journey'
import type { Location } from './Search'
import { conflicts, priorFact } from '../shared/changes'
import { Modal, useApp } from './ui'
import './bond.css'

const tabs = ['记忆', '待确认', '足迹', '相处', '下次请求'] as const
type Tab = (typeof tabs)[number]
type Draft = Pick<Memory, 'text' | 'enabled'> & {
  id?: string
  candidate?: string
  fromLine?: string
  goal?: Memory
  category: string
  pinned: boolean
}

function fresh(text = '', category = ''): Draft {
  return { text, category, enabled: true, pinned: false }
}
function date(time?: number) {
  return time
    ? new Date(time).toLocaleDateString('zh-CN', { year: 'numeric', month: 'short', day: 'numeric' })
    : '早期记录'
}

function MemoryInfo({ memory }: { memory: Memory }) {
  const { category, origin, updated } = memory
  if (noteOrigin(origin)) {
    const [source, day] = origin.split(' · ')
    return (
      <>
        {category} · {source}
        <br />
        {day ? '笔记日期 ' + day : '笔记日期未知'}
      </>
    )
  }
  return (
    <>
      {category} · {origin === '建议' ? '已确认' : (origin ?? '手动')} · {date(updated)}
    </>
  )
}

export function BondPanel({
  initial,
  locate,
  write,
  query,
  preview,
}: {
  initial?: Seed | OriginTarget
  locate: (l: Location) => void
  write: (m: Memory) => void
  query: string
  preview?: boolean
}) {
  const { s, run, toast, confirm } = useApp()
  const { bond, person, memories } = s
  const { candidates, settings, relationship } = bond
  const owner = s.people.find((p) => p.id === person)!
  const room = s.rooms.find((r) => r.id === s.room)!
  const [tab, setTab] = useState<Tab>(preview ? '下次请求' : '记忆')
  const [draft, setDraft] = useState<Draft | null>(
    initial && 'line' in initial ? { ...fresh(initial.text), fromLine: initial.line } : null,
  )
  const [filter, setFilter] = useState('')
  const [search, setSearch] = useState('')
  const [saving, setSaving] = useState(false)
  const [choice, setChoice] = useState<{ draft: Draft; existing: Memory[] }>()
  const [shown, setShown] = useState(40)
  // Keep the dialog mounted even when undo removes the located card.
  const [importing, setImporting] = useState<{ resume?: OriginTarget }>()
  const [target, setTarget] = useState<OriginTarget | undefined>(
    initial && 'batch' in initial ? initial : undefined,
  )
  const card = useRef<HTMLDivElement>(null)
  const located = target && batchMemory(s, target)
  function locateNote(item: OriginTarget) {
    const next = batchMemory(s, item)
    if (!next) {
      toast('这条记忆已不在当前角色的导入记录中。')
      return false
    }
    // Reopening this exact card through its batch should retain the way back.
    setTarget(!item.search && next === located ? { ...item, search: target?.search } : item)
    return true
  }
  useEffect(() => {
    if (target && !located) setTarget(undefined)
  }, [target, located])
  useEffect(() => {
    if (!target) return
    // Wait for the native dialog to finish restoring focus to its opener.
    const frame = requestAnimationFrame(() => {
      if (document.querySelector('dialog[open]')) return
      card.current?.focus({ preventScroll: true })
      card.current?.scrollIntoView({ block: 'nearest' })
    })
    return () => cancelAnimationFrame(frame)
  }, [target])
  const [pendingCount, showPending] = useState(20)
  const [previewCount, showPreview] = useState(40)
  const plan = useMemo(
    () => recallPlan(s, query),
    [s.memories, s.bond, s.rooms, s.room, s.people, s.person, s.topic, s.limit, query],
  )
  const next = useMemo(() => context(s, false, query, plan), [s, query, plan])
  const reasons = useMemo(() => new Map(plan.rows.map((r) => [r.memory.id, r.reason])), [plan])
  async function jump(where: Source) {
    const result = await run({ op: 'jump', person, room: where.room, line: where.line })
    if (result.page) locate({ ...result.page, focus: where.line })
  }
  const blocked = owner.paused || !!room.omitMemory
  const canRecall = useMemo(() => new Set(next.memories.map((m) => m.id)), [next])
  const matches = located
    ? [located]
    : memories
        .filter(
          (m) =>
            (!filter || filter === m.category) &&
            m.text.toLowerCase().includes(search.trim().toLowerCase()),
        )
        .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || (b.updated ?? 0) - (a.updated ?? 0))
  const milestones = memories
    .filter((m) => m.category === '共同经历')
    .sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0))
  function change(patch: Partial<BondSettings>) {
    return run({ op: 'bond', person, action: 'settings', patch })
  }
  function edit(memory: Memory) {
    setDraft({
      id: memory.id,
      text: memory.text,
      enabled: memory.enabled,
      category: memory.category ?? '',
      pinned: !!memory.pinned,
    })
  }
  function review(c: Candidate) {
    return { ...fresh(c.text, c.category), candidate: c.id }
  }
  async function save(d: Draft, resolve?: Memory[]) {
    if (saving) return
    const category = d.category || guessCategory(d.text)
    const old = d.id ? memories.find((m) => m.id === d.id) : undefined
    if (
      !resolve &&
      d.enabled &&
      !d.goal &&
      (!old?.enabled || old.text !== d.text || old.category !== category)
    ) {
      const existing = conflicts({ ...d, category }, memories)
      if (existing.length) {
        setChoice({ draft: d, existing })
        return
      }
    }
    setChoice(undefined)
    setSaving(true)
    const retire = d.goal ? [priorFact(d.goal)] : resolve?.length ? resolve.map(priorFact) : undefined
    const fields = { person, text: d.text, category, pinned: d.pinned, retire }
    try {
      const result = await run(
        d.candidate
          ? { op: 'bond', action: 'confirm', id: d.candidate, ...fields }
          : { op: 'memory', id: d.id, enabled: d.enabled, fromLine: d.fromLine, ...fields },
      )
      if (!result.error) {
        toast(
          retire
            ? '已保存，原记录已停用。可在记忆中重新启用。'
            : '已保存到「' + owner.name + '」的长期记忆。',
        )
        setDraft(null)
        if (!located || d.id !== located.id) {
          setTarget(undefined)
          setFilter('')
          setSearch('')
        }
        setTab(tab === '足迹' ? '足迹' : '记忆')
      }
    } finally {
      setSaving(false)
    }
  }
  return (
    <div className="bond stack">
      {choice && (
        <Modal title="核对已有记忆" close={() => setChoice(undefined)}>
          <p>
            「{owner.name}」已经有{choice.draft.category === '称呼' ? '其他称呼' : '相反的喜好'}
            。要继续使用哪些记录？
          </p>
          <div className="compare-list">
            <small>原来启用的记录</small>
            {choice.existing.map((m) => (
              <p className="raw" key={m.id}>
                {m.text}
              </p>
            ))}
            <small>这次要保存的内容</small>
            <p className="raw revised">{choice.draft.text}</p>
          </div>
          <small>停用会保留旧记忆，可以随时恢复。旧对话中仍可能出现原文。</small>
          <div className="row end wrap">
            <button onClick={() => setChoice(undefined)}>取消</button>
            <button onClick={() => save(choice.draft, [])}>同时保留</button>
            <button className="primary" onClick={() => save(choice.draft, choice.existing)}>
              保存并停用旧项
            </button>
          </div>
        </Modal>
      )}
      <div className="bond-tabs" role="group" aria-label="记忆与相处设置">
        {tabs.map((key) => (
          <button
            key={key}
            aria-label={key}
            aria-pressed={tab === key}
            onClick={() => setTab(key)}
            disabled={!!draft && tab !== key}
          >
            {key}
            {key === '待确认' && !!candidates.length && (
              <span aria-hidden>{candidates.length > 99 ? '99+' : candidates.length}</span>
            )}
          </button>
        ))}
      </div>
      {draft ? (
        <div className="stack bond-editor">
          {draft.goal && (
            <div className="bond-options stack">
              <small>准备完成的目标</small>
              <p className="raw">{draft.goal.text}</p>
              <small>保存后，原目标将停用并保留。只记录你确认的经历。</small>
            </div>
          )}
          <label>
            {draft.goal ? '你们一起做到了什么？' : draft.id ? '编辑记忆' : '确认记忆内容'}
            <textarea
              rows={5}
              autoFocus
              placeholder={draft.goal ? '例如，我们一起跑通了第一个程序' : '例如，叫我 Marlow'}
              value={draft.text}
              onChange={(e) => setDraft({ ...draft, text: e.target.value })}
            />
          </label>
          <div className="row spread">
            <select
              aria-label="记忆分类"
              disabled={!!draft.goal}
              value={draft.category}
              onChange={(e) => setDraft({ ...draft, category: e.target.value })}
            >
              <option value="">自动分类 · {guessCategory(draft.text)}</option>
              {categories.map((item) => (
                <option key={item}>{item}</option>
              ))}
            </select>
            <small className={draft.text.length > 2000 ? 'error' : ''}>{draft.text.length} / 2000</small>
          </div>
          <label className="check">
            <input
              type="checkbox"
              checked={draft.pinned}
              onChange={(e) => setDraft({ ...draft, pinned: e.target.checked })}
            />
            置顶
            <small>
              {settings.selective &&
              (settings.pinOnDemand ||
                (settings.nameOnDemand && (draft.category || guessCategory(draft.text)) === '称呼'))
                ? '排在前面，相关时带入'
                : '排在前面，默认随请求带入'}
            </small>
          </label>
          <small>
            仅保存在「{owner.name}」名下。
            {!draft.enabled || blocked
              ? '已暂停带入，下次请求不会包含这条长期记忆。'
              : '请删去不希望随对话发给模型的内容。'}
          </small>
          <div className="row end">
            <button onClick={() => setDraft(null)} disabled={saving}>
              取消
            </button>
            <button
              className="primary"
              onClick={() => save(draft)}
              disabled={saving || !draft.text.trim() || draft.text.trim().length > 2000}
            >
              {draft.goal ? '保存完成记录' : '保存记忆'}
            </button>
          </div>
        </div>
      ) : (
        <>
          {tab === '记忆' && (
            <>
              <div className="bond-options stack">
                <label className="check">
                  <input
                    type="checkbox"
                    checked={!owner.paused}
                    onChange={(e) => run({ op: 'pause', value: !e.target.checked })}
                  />
                  启用角色记忆
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={!room.omitMemory}
                    onChange={(e) => run({ op: 'allowMemory', value: e.target.checked })}
                  />
                  允许当前会话使用记忆
                </label>
              </div>
              <small>
                {blocked
                  ? '已暂停带入和候选提取，原会话仍保留。'
                  : '「' + owner.name + '」的陪伴与编程模式共享这些记忆。'}
              </small>
              <div className="row note-tools">
                <button className="outline" onClick={() => setDraft(fresh('', located ? '' : filter))}>
                  <Plus />
                  添加记忆
                </button>
                <button className="outline" onClick={() => setImporting({})}>
                  <FileArrowUp />
                  导入笔记
                </button>
                {importing && (
                  <NoteImport
                    key={person}
                    included={canRecall}
                    onLocate={locateNote}
                    resume={importing.resume}
                    close={() => setImporting(undefined)}
                  />
                )}
              </div>
              {located ? (
                <div className="row spread">
                  {target?.search ? (
                    <button className="bond-link" onClick={() => setImporting({ resume: target })}>
                      返回查找结果
                    </button>
                  ) : (
                    <strong>已定位到导入记忆</strong>
                  )}
                  <button className="bond-link" onClick={() => setTarget(undefined)}>
                    返回原列表
                  </button>
                </div>
              ) : (
                memories.length > 0 && (
                  <div className="row">
                    <input
                      type="search"
                      aria-label="搜索记忆"
                      placeholder="查找记忆"
                      value={search}
                      onChange={(e) => {
                        setSearch(e.target.value)
                        setShown(40)
                      }}
                    />
                    <select
                      aria-label="筛选分类"
                      value={filter}
                      onChange={(e) => {
                        setFilter(e.target.value)
                        setShown(40)
                      }}
                    >
                      <option value="">全部分类</option>
                      {categories.map((item) => (
                        <option key={item}>{item}</option>
                      ))}
                    </select>
                  </div>
                )
              )}
              <div className="bond-list">
                {matches.slice(0, shown).map((m) => (
                  <div
                    key={m.id}
                    className="memory"
                    ref={located ? card : undefined}
                    role={located ? 'group' : undefined}
                    aria-label={located ? '已定位的记忆' : undefined}
                    tabIndex={located ? -1 : undefined}
                  >
                    <div className="row">
                      <input
                        type="checkbox"
                        aria-label="启用此记忆"
                        id={located ? 'located-memory-enabled' : undefined}
                        checked={m.enabled}
                        onChange={(e) => {
                          if (e.target.checked) {
                            const existing = conflicts(m, memories)
                            if (existing.length) {
                              setChoice({
                                draft: {
                                  id: m.id,
                                  text: m.text,
                                  category: m.category ?? '',
                                  pinned: !!m.pinned,
                                  enabled: true,
                                },
                                existing,
                              })
                              return
                            }
                          }
                          void run({ op: 'memory', ...m, person, enabled: e.target.checked })
                        }}
                      />
                      {located && (
                        <label htmlFor="located-memory-enabled">
                          <small>启用此记忆</small>
                        </label>
                      )}
                      <small className="grow">
                        <MemoryInfo memory={m} />
                      </small>
                      <button
                        aria-pressed={!!m.pinned}
                        title={m.pinned ? '取消置顶' : '置顶记忆'}
                        onClick={() => run({ op: 'memory', ...m, person, pinned: !m.pinned })}
                      >
                        <PushPin weight={m.pinned ? 'fill' : 'regular'} />
                      </button>
                      <button title="编辑记忆" onClick={() => edit(m)}>
                        <PencilSimple />
                      </button>
                      <button
                        title="删除记忆"
                        onClick={() =>
                          confirm('删除这条记忆？不会再自动建议同样的内容，原对话仍会保留。', () =>
                            run({ op: 'deleteMemory', id: m.id }),
                          )
                        }
                      >
                        <Trash />
                      </button>
                    </div>
                    {noteOrigin(m.origin) && (
                      <div className="row spread">
                        <small className="memory-position">
                          {notePositionLabel(m.importBatch?.position)}
                          {m.importBatch?.changed && ' · 已改动'}
                        </small>
                        {m.importBatch && (
                          <NoteBatchLink batch={m.importBatch} current={m.id} onLocate={locateNote} />
                        )}
                      </div>
                    )}
                    <div className="raw">{m.text}</div>
                    <div className="row spread">
                      <small className={canRecall.has(m.id) ? 'bond-on' : ''}>
                        {!m.enabled ? '已停用' : canRecall.has(m.id) ? '下次会带入' : '下次不带入'}
                        {m.enabled && <span> · {reasons.get(m.id)}</span>}
                      </small>
                      {noteOrigin(m.origin) && <small>更新于 {date(m.updated)}</small>}
                      <SourceLink memory={m} jump={jump} />
                    </div>
                  </div>
                ))}
                {matches.length > shown && (
                  <button className="bond-link" onClick={() => setShown((n) => n + 40)}>
                    显示更多 · 还剩 {matches.length - shown} 条
                  </button>
                )}
                {!matches.length && (
                  <p className="bond-empty">
                    {memories.length
                      ? '没有匹配的记忆。请换个词或分类试试。'
                      : '还没有长期记忆。可以手动添加，也可以点消息下方的「记住」。'}
                  </p>
                )}
              </div>
              <button className="bond-link" onClick={() => setTab('下次请求')}>
                预览下次请求 · {next.memories.length} 条记忆 <ArrowRight />
              </button>
            </>
          )}
          {tab === '待确认' && (
            <>
              <label className="check">
                <input
                  type="checkbox"
                  checked={settings.suggestions}
                  onChange={(e) => change({ suggestions: e.target.checked })}
                />
                从我的新消息中提取候选
              </label>
              <small>
                {blocked ? '当前已暂停提取。' : ''}
                只在本机按规则识别。确认前不会写入长期记忆。原消息仍可能作为聊天历史发送。
              </small>
              {candidates.slice(0, pendingCount).map((c) => (
                <div key={c.id} className="item stack bond-candidate">
                  <small className="clip" title={c.source}>
                    {c.category} · {date(c.created)} · {c.source}
                  </small>
                  <div className="raw">{c.text}</div>
                  {conflicts(c, memories).length > 0 && (
                    <small className="conflict-note">和已启用的记忆可能冲突，保存前可核对。</small>
                  )}
                  <div className="row wrap">
                    <button className="source-link" onClick={() => jump(c)}>
                      原文
                    </button>
                    <button onClick={() => run({ op: 'bond', person, action: 'dismiss', id: c.id })}>
                      忽略
                    </button>
                    <button onClick={() => setDraft(review(c))}>编辑</button>
                    <span className="grow" />
                    <button className="primary" disabled={saving} onClick={() => save(review(c))}>
                      <Check />
                      确认保存
                    </button>
                  </div>
                </div>
              ))}
              {candidates.length > pendingCount && (
                <button className="bond-link" onClick={() => showPending((n) => n + 20)}>
                  查看更多待确认记录
                </button>
              )}
              {!candidates.length && (
                <p className="bond-empty">
                  {settings.suggestions
                    ? '还没有待确认的内容。可以试着发送「我喜欢乌龙茶」。'
                    : '已关闭提取，仍可手动添加记忆。'}
                </p>
              )}
              <small>忽略后不再建议相同内容。删除来源会话也会移除待确认的候选。</small>
            </>
          )}
          {tab === '足迹' && (
            <Journey
              add={(category) => setDraft(fresh('', category))}
              edit={edit}
              finish={(goal) => setDraft({ ...fresh('', '共同经历'), goal })}
              jump={jump}
              write={write}
            />
          )}
          {tab === '相处' && (
            <>
              <div className="bond-summary">
                <small>与 {owner.name} 相处</small>
                <h3>{relationship}</h3>
                <p>
                  {bond.firstAt
                    ? '初次对话 ' + date(bond.firstAt) + ' · 共聊了 ' + bond.conversations + ' 轮'
                    : '完成第一轮对话后，这里会记录初次相识。'}
                </p>
              </div>
              <label className="row spread">
                相处阶段
                <select
                  value={settings.relationship}
                  onChange={(e) => change({ relationship: e.target.value })}
                >
                  {stages.map((stage) => (
                    <option key={stage}>{stage}</option>
                  ))}
                </select>
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={settings.shareRelationship}
                  onChange={(e) => change({ shareRelationship: e.target.checked })}
                />
                告诉模型当前相处阶段
              </label>
              <small>
                {bond.days > 1 ? '你们在 ' + bond.days + ' 天里有过交流。' : ''}
                自动阶段取决于聊天的天数、完成的轮次和启用的共同经历。统计数字仅在本机显示。
              </small>
              <hr />
              <div className="row spread">
                <h3>性格偏好</h3>
                <button onClick={() => change({ warmth: 3, detail: 3, initiative: 3 })}>
                  恢复人设语气
                </button>
              </div>
              <Trial />
              {(Object.keys(traits) as Trait[]).map((k) => (
                <label key={k} className="bond-scale">
                  <span className="row spread">
                    <b>{traits[k].label}</b>
                    <span className="bond-on">{traits[k].levels[settings[k] - 1]}</span>
                  </span>
                  <input
                    type="range"
                    min="1"
                    max="5"
                    step="1"
                    value={settings[k]}
                    aria-label={traits[k].label}
                    aria-valuetext={traits[k].levels[settings[k] - 1]}
                    onChange={(e) => change({ [k]: Number(e.target.value) })}
                  />
                  <span className="row spread">
                    <small>{traits[k].levels[0]}</small>
                    <small>{traits[k].levels[4]}</small>
                  </span>
                </label>
              ))}
              <small>
                {blocked
                  ? '已暂停，偏好和阶段都不会带入下次请求。'
                  : '偏好会随下次请求发给模型，原始人设保持不变。'}
              </small>
              <hr />
              <div className="row spread">
                <h3>共同经历</h3>
                <button onClick={() => setDraft(fresh('', '共同经历'))}>
                  <Plus />
                  记录经历
                </button>
              </div>
              {!milestones.length && (
                <p className="bond-empty">留下一件你们一起完成的事，比如第一次跑通的程序。</p>
              )}
              {milestones.slice(0, 6).map((m) => (
                <button key={m.id} className="bond-milestone" onClick={() => edit(m)}>
                  <ClockCounterClockwise />
                  <span>
                    <small>
                      {date(m.updated)} {m.enabled ? '' : ' · 已停用'}
                    </small>
                    <span className="raw">{m.text}</span>
                  </span>
                </button>
              ))}
            </>
          )}
          {tab === '相处' && milestones.length > 6 && (
            <button className="bond-link" onClick={() => setTab('足迹')}>
              在足迹里查看全部经历 <ArrowRight />
            </button>
          )}
          {tab === '下次请求' && (
            <>
              <label className="check">
                <input
                  type="checkbox"
                  checked={settings.selective}
                  onChange={(e) => change({ selective: e.target.checked })}
                />
                按需召回
              </label>
              {settings.selective ? (
                <section className="scope-switches stack" aria-label="按需召回范围">
                  <div className="row spread">
                    <strong>常带记忆</strong>
                    <small>仅对{owner.name}生效</small>
                  </div>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={!!settings.nameOnDemand}
                      onChange={(e) => change({ nameOnDemand: e.target.checked })}
                    />
                    只在问到称呼时带入
                  </label>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={!!settings.pinOnDemand}
                      onChange={(e) => change({ pinOnDemand: e.target.checked })}
                    />
                    置顶记忆只在相关时带入
                  </label>
                  <small>未勾选的类别默认每次带入。置顶的称呼只要勾选任一项就按需匹配。</small>
                  <label className="row spread">
                    最多匹配
                    <select
                      aria-label="按需匹配上限"
                      value={settings.maxRecall}
                      onChange={(e) => change({ maxRecall: Number(e.target.value) })}
                    >
                      {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => (
                        <option key={n} value={n}>
                          {n} 条
                        </option>
                      ))}
                    </select>
                  </label>
                  <small>按需项计入上限。匹配可能出错，敏感内容请停用并核对历史和人设。</small>
                  <div className="scope-result" role="status">
                    {blocked
                      ? '记忆已暂停'
                      : (query.trim() ? '当前草稿' : '空草稿') +
                        ' · 带入 ' +
                        next.memories.length +
                        ' 条，未带入 ' +
                        (memories.length - next.memories.length) +
                        ' 条'}
                  </div>
                </section>
              ) : (
                <small>默认带入所有启用的记忆。开启后按问题匹配，也可以调整称呼和置顶项。</small>
              )}
              {settings.selective && <FollowSetting />}
              <label className="row spread">
                最多带入最近的完整对话
                <select
                  aria-label="上下文轮数"
                  value={s.limit}
                  onChange={(e) => run({ op: 'limit', limit: Number(e.target.value) })}
                >
                  {[0, 1, 2, 4, 8, 12, 20, 30].map((n) => (
                    <option key={n} value={n}>
                      {n} 轮
                    </option>
                  ))}
                </select>
              </label>
              <hr />
              <label className="check">
                <input
                  type="checkbox"
                  checked={!!s.reviewAll}
                  onChange={(e) => run({ op: 'reviewAll', value: e.target.checked })}
                />
                每次发给模型前都确认
              </label>
              <small>适用于所有已连接的服务和角色，包括「继续」与重试。本地模拟仍可直接发送。</small>
              <h3>下次请求</h3>
              <small>
                {query.trim() ? '按当前草稿预览。' : '输入框为空，预览暂不包含提问。'}
                {blocked ? '已暂停记忆与相处偏好。' : ''}暂停或删除长期记忆不会删除原对话。
              </small>
              <div className="bond-options stack">
                <b>带入 {next.memories.length} 条长期记忆</b>
                {next.memories.slice(0, previewCount).map((m) => (
                  <div key={m.id} className="why-recall">
                    <small className="bond-on">
                      {m.category} · {reasons.get(m.id)}
                    </small>
                    <p className="raw">{m.text}</p>
                  </div>
                ))}
              </div>
              {next.memories.length > previewCount && (
                <button className="bond-link" onClick={() => showPreview((n) => n + 40)}>
                  展开更多 · 还会带入 {next.memories.length - previewCount} 条
                </button>
              )}
              <details>
                <summary>人格、模式和记忆</summary>
                <p className="raw">{next.system}</p>
              </details>
              {next.memories.length < memories.length && (
                <details>
                  <summary>未带入的记忆 · {memories.length - next.memories.length} 条</summary>
                  {memories
                    .filter((m) => !canRecall.has(m.id))
                    .slice(0, 40)
                    .map((m) => (
                      <div className="why-recall" key={m.id}>
                        <small>{reasons.get(m.id)}</small>
                        <p>{m.text}</p>
                      </div>
                    ))}
                  {memories.length - next.memories.length > 40 && (
                    <small>这里只列出前 40 条，可在「记忆」中搜索。</small>
                  )}
                </details>
              )}
              <History lines={next.history} />
              {query.trim() && (
                <details>
                  <summary>本次提问</summary>
                  <p className="raw">{query.trim()}</p>
                </details>
              )}
            </>
          )}
        </>
      )}
    </div>
  )
}

import { createHash, randomUUID as uuid } from 'node:crypto'
import { Store, check, required } from './store'
import { streamChat, streamDemo, validateBaseUrl, validateKey, type Message } from './transport'
import type { Vault } from './vault'
import {
  chosen,
  context,
  type Command,
  type Send,
  type ServiceForm,
  type Result,
  type Update,
} from '../shared/api'
import { layouts, setLayout } from './layouts'
import { readUse, recordUse } from './receipts'
import { phrases } from './phrases'
import { resume } from './resume'
import { importNotes } from './note-import'
import { modifyBond, saveMemory, deleteMemory } from './bond'
import { branch, branchPosition, previous, jump, search, page, seek } from './timeline'
import { listModels, validModel } from './models'

type Job = {
  id: string
  room: string
  controller: AbortController
  content: string
  timer?: ReturnType<typeof setTimeout>
}
export class Engine {
  private version = 0
  private job?: Job
  private probe?: AbortController
  constructor(
    readonly store: Store,
    private vault: Vault,
    private update: (state: Update) => void = () => {},
    private shortcut: (enabled: boolean) => boolean = () => false,
  ) {}
  state() {
    return this.store.read(this.vault, ++this.version)
  }
  private flush(job: Job, status = 'stream', error = '') {
    if (this.job !== job) return
    clearTimeout(job.timer)
    job.timer = undefined
    this.store.run(
      'UPDATE lines SET content=?,status=?,error=? WHERE id=?',
      job.content,
      status,
      error,
      job.id,
    )
    // Streaming updates carry only the growing answer. Full snapshots are reserved for transitions.
    if (status === 'stream') {
      this.update({ row: job.id, room: job.room, version: ++this.version, content: job.content })
    } else {
      this.job = undefined
      this.update(this.state())
    }
  }
  stop() {
    if (this.job) {
      this.job.controller.abort()
      this.flush(this.job, 'stopped')
    }
  }
  close() {
    this.probe?.abort()
    this.stop()
    this.store.db.close()
  }

  private credential(id: string, baseUrl: string) {
    const key = this.vault.get(id, baseUrl)
    check(
      key || (!this.store.needsKey(id) && this.vault.status(id, baseUrl) === 'none'),
      '密钥不可用或与地址不匹配，请编辑服务并重新填写。',
    )
    return key
  }
  private service(form: ServiceForm) {
    const name = required(form.name, 80),
      model = required(form.model, 160)
    const baseUrl = validateBaseUrl(form.baseUrl)
    const old = form.id ? this.store.getService(form.id) : undefined
    check(old?.id !== 'demo')
    const changed = old && old.baseUrl !== baseUrl
    check(!changed || form.changeAddress === true, '地址变化后请确认新地址并重新填写密钥。')
    const key = form.key !== undefined ? validateKey(form.key) : changed ? '' : undefined
    check(
      !key || (!baseUrl.includes(key) && !model.includes(key) && !name.includes(key)),
      '请勿将密钥放入服务名称、地址或模型 ID。',
    )
    check(validModel(model), '模型 ID 无效。')
    check(form.models === undefined || Array.isArray(form.models), '候选模型无效。')
    const models = [...new Set([model, ...(form.models ?? [])])]
    check(
      models.length <= 20 && models.every((id) => validModel(id) && (!key || !id.includes(key))),
      '最多保存 20 个有效模型 ID。请勿填写密钥。',
    )
    return { name, model, baseUrl, id: old?.id || uuid(), key, models }
  }
  async run(c: Command): Promise<Result> {
    try {
      if (
        c.op === 'checkNotes' ||
        c.op === 'importNotes' ||
        c.op === 'undoNotes' ||
        c.op === 'undoNoteSelection'
      ) {
        const result = importNotes(this.store, c)
        return { state: this.state(), ...result }
      }
      if (c.op === 'send') return this.send(c)
      if (c.op === 'layouts') {
        const book = layouts(this.store, c)
        return { state: this.state(), layouts: book }
      }
      if (c.op === 'resume') {
        const result = resume(this.store, c, !!this.job)
        return { state: this.state(), ...result }
      }
      if (c.op === 'phrases') {
        const list = phrases(this.store, c)
        return { state: this.state(), phrases: list }
      }
      if (c.op === 'turnUse') return { state: this.state(), use: readUse(this.store, c.room, c.reply) }
      if (c.op === 'disableTurnMemory') {
        const s = this.store
        // Recheck the live link inside the write. Never write back text from a stale dialog.
        const use = s.transaction(
          () => {
            check(c.person === s.profile.person, '角色已切换，请重新确认。')
            const record = readUse(s, c.room, c.reply)
            check(
              record.items.some((item) => item.id === c.id),
              '这条记忆的关联已变化，请重新核对。',
            )
            check(
              s.run('UPDATE memories SET enabled=0 WHERE id=? AND person=? AND enabled=1', c.id, c.person)
                .changes,
            )
            return readUse(s, c.room, c.reply)
          },
          { saveSettings: false },
        )
        return { state: this.state(), use }
      }
      if (c.op === 'search') {
        check(c.person === this.store.profile.person)
        return { state: this.state(), hits: search(this.store, c.query, c.mode, c.scope) }
      }
      if (c.op === 'seek') {
        check(c.room === this.store.profile.room)
        return { state: this.state(), ...seek(this.store, c.target) }
      }
      if (c.op === 'page') {
        check(c.room === this.store.profile.room)
        return { state: this.state(), page: page(this.store, c.offset) }
      }
      if (c.op === 'jump') {
        check(c.person === this.store.profile.person)
        if (c.room !== this.store.profile.room) this.stop()
        const result = this.store.transaction(() => jump(this.store, c.room, c.line))
        return { state: this.state(), page: result }
      }
      if (c.op === 'probe' || c.op === 'listModels') {
        const f = this.service(
          c.op === 'listModels' ? { ...c.form, name: '读取列表', model: 'models' } : c.form,
        )
        check(!this.probe, '正在测试连接。')
        this.probe = new AbortController()
        try {
          if (c.op === 'listModels') {
            const models = await listModels(
              f.baseUrl,
              f.key ?? this.credential(f.id, f.baseUrl),
              this.probe.signal,
            )
            return { state: this.state(), models }
          }
          await streamChat(
            { ...f, key: f.key ?? this.credential(f.id, f.baseUrl) },
            [{ role: 'user', content: '请只回复 OK' }],
            this.probe.signal,
            () => {},
            15000,
          )
        } finally {
          this.probe = undefined
        }
        return { state: this.state(), message: '连接成功，服务已返回文本。' }
      }
      if (c.op === 'stop') this.stop()
      else if (c.op !== 'read') {
        if (c.op === 'revokeSharing') {
          check(c.id !== 'demo' && typeof c.id === 'string', '请选择已配置的模型服务。')
          if (c.id === this.store.profile.service) this.stop()
        }
        if (
          [
            'person',
            'mode',
            'room',
            'deleteRoom',
            'new',
            'card',
            'deleteCard',
            'service',
            'saveService',
            'choose',
            'deleteService',
          ].includes(c.op)
        )
          this.stop()
        try {
          this.store.transaction(() => this.modify(c))
        } catch (e) {
          if (c.op === 'shortcut') this.shortcut(this.store.profile.shortcut === true)
          throw e
        }
      }
      return { state: this.state() }
    } catch (e) {
      return { state: this.state(), error: e instanceof Error ? e.message : '操作失败，请重试。' }
    }
  }
  private modify(c: Command) {
    const s = this.store,
      p = s.profile
    if (['service', 'choose', 'saveService', 'deleteService'].includes(c.op))
      s.run('DELETE FROM active_topic')
    switch (c.op) {
      case 'person':
        return s.select(c.id)
      case 'mode':
        return s.select(p.person, c.mode)
      case 'room':
        check(s.rooms().some((r) => r.id === c.id))
        p.room = c.id
        return
      case 'follow':
        check(c.room === p.room && typeof c.value === 'boolean')
        if (c.value) s.run('INSERT OR IGNORE INTO room_follow VALUES(?)', p.room)
        else s.run('DELETE FROM room_follow WHERE room=?', p.room)
        return
      case 'dropTopic':
        check(c.room === p.room)
        check(s.run('DELETE FROM active_topic WHERE room=? AND reply=?', c.room, c.reply).changes)
        return
      case 'reviewAll':
        check(typeof c.value === 'boolean')
        p.reviewAll = c.value
        return
      case 'revokeSharing': {
        const { revision } = s.getService(c.id)
        // A preview obtained before withdrawal must also become invalid.
        s.run("UPDATE rooms SET auth='' WHERE auth=?", revision)
        s.run('DELETE FROM active_topic WHERE revision=?', revision)
        s.run('UPDATE services SET revision=? WHERE id=?', uuid(), c.id)
        return
      }
      case 'pin':
        check(typeof c.value === 'boolean' && s.rooms().some((r) => r.id === c.id))
        if (c.value) s.run('INSERT OR IGNORE INTO room_pin VALUES(?)', c.id)
        else s.run('DELETE FROM room_pin WHERE room=?', c.id)
        return
      case 'new':
        return s.newRoom()
      case 'deleteRoom':
        check(s.run('DELETE FROM rooms WHERE id=? AND person=? AND mode=?', c.id, p.person, p.mode).changes)
        return s.select(p.person, p.mode, p.room)
      case 'rename':
        check(
          s.run(
            'UPDATE rooms SET title=? WHERE id=? AND person=? AND mode=?',
            required(c.title, 100),
            c.id,
            p.person,
            p.mode,
          ).changes,
        )
        return
      case 'card':
        return s.putCard(c.card, c.id)
      case 'deleteCard':
        check(s.people().length > 1, '请至少保留一位角色。')
        check(s.run('DELETE FROM people WHERE id=?', c.id).changes)
        if (c.id === p.person) s.select(s.people()[0].id)
        return
      case 'restore':
        return s.restore()
      case 'bond':
        if (
          c.action === 'settings' &&
          (c.patch?.selective === false ||
            c.patch?.nameOnDemand !== undefined ||
            c.patch?.pinOnDemand !== undefined)
        )
          s.run('DELETE FROM active_topic WHERE room IN (SELECT id FROM rooms WHERE person=?)', p.person)
        return modifyBond(s, c)
      case 'memory':
        return saveMemory(s, c)
      case 'deleteMemory':
        return deleteMemory(s, c.id)
      case 'shortcut':
        check(
          typeof c.value === 'boolean' && this.shortcut(c.value),
          '快捷键不可用，可能已被其他应用占用。',
        )
        p.shortcut = c.value
        return
      case 'pause':
        s.run('UPDATE people SET paused=? WHERE id=?', +!!c.value, p.person)
        return
      case 'allowMemory':
        s.run('UPDATE rooms SET omitMemory=? WHERE id=?', +!c.value, p.room)
        return
      case 'limit':
        check(Number.isInteger(c.limit) && c.limit >= 0 && c.limit <= 30)
        if (c.limit === 0) s.run('DELETE FROM active_topic')
        p.limit = c.limit
        return
      case 'saveService': {
        const { name, model, baseUrl, id, key, models } = this.service(c.form)
        s.run(
          'INSERT INTO services VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,baseUrl=excluded.baseUrl,model=excluded.model,revision=excluded.revision',
          id,
          name,
          baseUrl,
          model,
          uuid(),
        )
        s.run('DELETE FROM alternatives WHERE service=?', id)
        for (const m of models) s.run('INSERT INTO alternatives VALUES(?,?)', id, m)
        if (key !== undefined) {
          this.vault.set(id, baseUrl, key)
          if (key) s.run('INSERT OR IGNORE INTO keyed VALUES(?)', id)
          else s.run('DELETE FROM keyed WHERE id=?', id)
        }
        p.service = id
        return
      }
      case 'choose': {
        const current = s.getService(c.id)
        check(
          c.id !== 'demo' &&
            s.all('SELECT model FROM alternatives WHERE service=? AND model=?', c.id, c.model).length,
          '该模型未保存。',
        )
        if (current.model !== c.model)
          s.run('UPDATE services SET model=?,revision=? WHERE id=?', c.model, uuid(), c.id)
        p.service = c.id
        return
      }
      case 'service':
        s.getService(c.id)
        p.service = c.id
        return
      case 'deleteService':
        check(s.run('DELETE FROM services WHERE id=?', c.id).changes)
        this.vault.remove(c.id)
        if (p.service === c.id) p.service = 'demo'
        return
      case 'virtual':
        p.virtual = !!c.value
        return
      case 'bind':
        check(Number.isInteger(c.index) && c.index >= 0 && c.index < 9)
        return setLayout(s, { mapping: p.mapping.with(c.index, c.action), dial: p.dial })
      case 'map':
        return setLayout(s, { mapping: c.mapping, dial: c.dial === undefined ? p.dial : c.dial })
      case 'dial':
        return setLayout(s, { mapping: p.mapping, dial: c.dial })
      default:
        throw new Error('不支持此操作。')
    }
  }

  private send(c: Send): Result {
    const s = this.store,
      state = this.state()
    check(state.room === c.room && state.service === c.service, '会话或服务已经切换，请重新发送。')
    if (this.job) return { state }
    const last = state.lines.at(-1)
    if (c.retry)
      check(
        last?.id === c.retry &&
          last.role === 'assistant' &&
          (last.status === 'error' || last.status === 'stopped'),
      )
    const text = required(c.retry ? state.lines.at(-2)!.content : c.text, 100000)
    const target = s.getService(state.service)
    check(!(c.branch && c.retry))
    const position = c.branch ? branchPosition(s, c.branch) : undefined
    const preview = context(
      position ? { ...state, topic: undefined, prior: undefined, lines: previous(s, position) } : state,
      !!c.retry,
      text,
    )
    let clean = false
    let historyOnly = false
    let picked: ReturnType<typeof chosen> | undefined
    let once: ReturnType<typeof chosen> | undefined
    let preference = !!preview.preference
    // An interrupted one-off omission must not silently turn into a full retry.
    const omitOnRetry = !!c.retry && !!s.all('SELECT 1 FROM retry_omission WHERE reply=?', c.retry).length
    const minimalOnRetry =
      omitOnRetry && !!s.all('SELECT 1 FROM retry_minimal WHERE reply=?', c.retry!).length
    if (state.needsConsent || c.inspect || c.consent || omitOnRetry) {
      const token = createHash('sha256')
        .update(
          JSON.stringify([
            target.revision,
            state.room,
            c.retry,
            c.branch,
            preview,
            text,
            omitOnRetry,
            minimalOnRetry,
          ]),
        )
        .digest('hex')
      if (
        c.consent?.token !== token ||
        !['include', 'new', 'pick', 'historyOnly', 'once'].includes(c.consent.choice)
      ) {
        return {
          state,
          review: {
            ...preview,
            token,
            text,
            branch: !!position,
            omitOnRetry,
            minimalOnRetry,
            baseUrl: target.baseUrl,
            model: target.model,
          },
        }
      }
      clean = c.consent.choice === 'new'
      historyOnly = c.consent.choice === 'historyOnly'
      if (c.consent.choice === 'pick' || c.consent.choice === 'once') {
        const filtered = chosen(preview, c.consent.selection)
        preference &&= c.consent.selection.preference
        if (c.consent.choice === 'pick') picked = filtered
        else once = filtered
      }
    }
    const key = target.id === 'demo' ? undefined : this.credential(target.id, target.baseUrl)
    // Freeze both the outgoing messages and the assistant row before starting I/O.
    const { id, messages } = s.transaction(() => {
      if (clean) s.newRoom(true)
      else if (picked) {
        // Never reintroduce excluded turns, preferences or memories on a later send.
        s.newRoom(true)
        for (const l of picked.history) {
          const id = uuid()
          s.run(
            'INSERT INTO lines VALUES(?,?,?,?,?,?,?,?)',
            id,
            s.profile.room,
            l.role,
            l.content,
            l.model,
            'done',
            '',
            l.time,
          )
          s.run('INSERT INTO copied VALUES(?)', id)
        }
        s.run(
          'UPDATE rooms SET title=? WHERE id=?',
          '摘选 · ' + Array.from(text.replace(/\s+/g, ' ')).slice(0, 36).join(''),
          s.profile.room,
        )
      } else if (position) branch(s, position, text)
      if (!clean && (picked || position)) {
        s.run(
          'INSERT INTO room_path VALUES(?,?,?,?)',
          s.profile.room,
          state.room,
          c.branch || null,
          picked ? 'pick' : 'branch',
        )
      }
      const { system, history, memories } =
        clean || historyOnly
          ? { system: preview.base, history: clean ? [] : preview.history, memories: [] }
          : (picked ?? once ?? preview)
      const messages: Message[] = [
        { role: 'system', content: system },
        ...history.map(({ role, content }) => ({ role, content })),
        { role: 'user', content: text },
      ]
      const id = s.begin(text, clean || picked ? undefined : c.retry)
      // Only store the guard, never the excluded text, identifiers or a fingerprint.
      // A new room from "new" or "pick" leaves the original failed reply untouched.
      if (c.retry && !clean && !picked) s.run('DELETE FROM retry_omission WHERE reply=?', id)
      if (historyOnly || once) {
        s.run('INSERT OR IGNORE INTO retry_omission VALUES(?)', id)
        if (once) s.run('INSERT INTO retry_minimal VALUES(?)', id)
        // A limited first request does not authorize the full scope on a new target.
        if (state.needsConsent || position) s.run("UPDATE rooms SET auth='' WHERE id=?", s.profile.room)
      }
      const room = state.rooms.find((r) => r.id === state.room)!
      const selective = state.bond.settings.selective
      recordUse(s, id, {
        turns: history.length / 2,
        preferences: !clean && !historyOnly && preference,
        selected: !!picked || !!once,
        settings: state.bond.settings,
        memories,
        carry: preview.carry,
        depth: preview.carry ? (state.topic?.depth ?? 0) + 1 : 0,
        allowNext:
          !!room.follow &&
          selective &&
          !!state.limit &&
          !clean &&
          !picked &&
          !once &&
          !historyOnly &&
          !position &&
          !c.retry,
        revision: target.revision,
      })
      return { id, messages }
    })
    const job: Job = { id, room: s.profile.room, controller: new AbortController(), content: '' }
    this.job = job
    const emit = (delta: string) => {
      if (this.job !== job) return
      job.content += delta
      job.timer ??= setTimeout(() => this.flush(job), 50)
    }
    const task =
      target.id === 'demo'
        ? streamDemo(messages, job.controller.signal, emit)
        : streamChat({ ...target, key }, messages, job.controller.signal, emit)
    void task.then(
      () => this.flush(job, 'done'),
      (err) => this.flush(job, 'error', err instanceof Error ? err.message : '请求失败'),
    )
    return { state: this.state(), sent: true }
  }
}

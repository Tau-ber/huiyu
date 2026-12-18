import { randomUUID } from 'node:crypto'
import { lstat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import type { BrowserWindow } from 'electron'
import { actions } from '../device'
import type { Result } from '../shared/api'
import {
  choiceProblem,
  type LayoutFileCommand,
  type LayoutPreview,
  type PortableLayout,
} from '../shared/layout-file'
import { layoutLimit, layoutNameKey, nameProblem, savedNames, type LayoutBook } from '../shared/layouts'
import { archiveBusy } from './archive'
import type { Engine } from './engine'
import { insertLayout, readBook } from './layouts'
import { readBounded, saveAtomic } from './local-file'
import type { Store } from './store'

const format = 'su7-companion/key-layouts'
// Preserve the original bytes for files containing only pre-v0.24 actions.
function fileVersion(layouts: PortableLayout[]) {
  return layouts.some((layout) => layout.mapping.includes('inbox')) ? 2 : 1
}
const limit = 64 * 1024
const lifetime = 15 * 60 * 1000
const wrongFile = '请选择洄语或 SU7 Companion 的键位方案 JSON 文件。'
const wrongSize = '请选择非空且不超过 64 KB 的键位方案文件。'
const expired = '预览已失效，请返回后重新选择文件。'
const stale = '键位或方案已变化，请刷新后重新核对。'
const filter = { name: '洄语键位方案', extensions: ['json'] }

class LayoutFileError extends Error {}
class ReviewExpired extends LayoutFileError {}
function ensure(ok: unknown, message: string): asserts ok {
  if (!ok) throw new LayoutFileError(message)
}
function exact(value: unknown, keys: string[]): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  )
}

export function decodeLayoutFile(bytes: Uint8Array): PortableLayout[] {
  ensure(bytes.byteLength > 0 && bytes.byteLength <= limit, wrongSize)
  let data: unknown
  try {
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    throw new LayoutFileError(wrongFile)
  }
  ensure(exact(data, ['format', 'version', 'layouts']) && data.format === format, wrongFile)
  ensure(data.version === 1 || data.version === 2, '不支持这个键位文件版本，请使用兼容版本导出的文件。')
  ensure(
    Array.isArray(data.layouts) && data.layouts.length > 0 && data.layouts.length <= layoutLimit,
    '每个文件应包含 1 至 16 套键位方案。',
  )
  const names = new Set<string>()
  const layouts: PortableLayout[] = data.layouts.map((entry, index) => {
    const where = '文件中第 ' + (index + 1) + ' 套方案'
    ensure(exact(entry, ['name', 'mapping', 'dial']), where + '的字段不正确。')
    const { name, mapping, dial } = entry
    ensure(typeof name === 'string' && !nameProblem(name, []), where + '的名称不正确。')
    const key = layoutNameKey(name)
    ensure(!names.has(key), where + '与前面的方案重名。')
    names.add(key)
    ensure(
      Array.isArray(mapping) && mapping.length === 9 && mapping.every((a) => actions.includes(a)),
      where + '的九键动作无效。',
    )
    ensure(dial === 'person' || dial === 'room', where + '的旋钮范围无效。')
    return { name: name.trim(), mapping: mapping.slice(), dial }
  })
  ensure(data.version === fileVersion(layouts), '键位文件版本与动作不匹配，请重新导出。')
  return layouts
}

function selected(book: LayoutBook, ids: string[]) {
  ensure(
    Array.isArray(ids) && ids.length > 0 && ids.length <= layoutLimit && new Set(ids).size === ids.length,
    '请勾选要导出的方案。',
  )
  const layouts = book.items
    .filter((item) => ids.includes(item.id))
    .map(({ name, mapping, dial }) => ({ name, mapping, dial }))
  ensure(layouts.length === ids.length, '找不到勾选的方案，请刷新后重试。')
  return JSON.stringify({ format, version: fileVersion(layouts), layouts }, null, 2) + '\n'
}

type Picker = {
  showOpenDialog(
    win: BrowserWindow,
    options: Electron.OpenDialogOptions,
  ): Promise<{ canceled: boolean; filePaths: string[] }>
  showSaveDialog(
    win: BrowserWindow,
    options: Electron.SaveDialogOptions,
  ): Promise<{ canceled: boolean; filePath: string }>
}
type Staged = LayoutPreview & { revision: string; expires: number; timer: NodeJS.Timeout }
const previews = new WeakMap<Store, Staged>()
const busy = new WeakSet<Store>()
function forget(store: Store, token: string) {
  const preview = previews.get(store)
  if (preview && preview.token === token) {
    clearTimeout(preview.timer)
    previews.delete(store)
  }
}
function stage(store: Store, revision: string, entries: PortableLayout[]): LayoutPreview {
  const prior = previews.get(store)
  if (prior) forget(store, prior.token)
  const token = randomUUID()
  const weakStore = new WeakRef(store)
  const timer = setTimeout(() => {
    const active = weakStore.deref()
    if (active) forget(active, token)
  }, lifetime).unref()
  previews.set(store, { token, revision, entries, expires: Date.now() + lifetime, timer })
  return { token, entries: structuredClone(entries) }
}
function validBook(s: Store, revision: string) {
  ensure(!archiveBusy(s), '备份处理中，请稍后重试。')
  const book = readBook(s)
  if (book.revision !== revision) throw new ReviewExpired(stale)
  return book
}

function commit(s: Store, c: Extract<LayoutFileCommand, { action: 'import' }>) {
  const preview = previews.get(s)
  if (!preview || preview.token !== c.token || preview.revision !== c.revision)
    throw new ReviewExpired(expired)
  if (preview.expires <= Date.now()) {
    forget(s, c.token)
    throw new ReviewExpired(expired)
  }
  const { choices } = c
  const layouts = s.transaction(() => {
    const book = validBook(s, c.revision)
    const saved = savedNames(book)
    ensure(
      Array.isArray(choices) && choices.length > 0 && choices.length <= layoutLimit,
      '请勾选要导入的方案。',
    )
    ensure(choices.length + saved.length <= layoutLimit, '本机最多保存 16 套，请减少勾选数量。')
    const indices = new Set<number>()
    for (const choice of choices) {
      ensure(
        exact(choice, ['index', 'name']) &&
          Number.isInteger(choice.index) &&
          choice.index >= 0 &&
          choice.index < preview.entries.length &&
          !indices.has(choice.index) &&
          typeof choice.name === 'string',
        '勾选的方案无效，请重新选择。',
      )
      indices.add(choice.index)
    }
    for (const choice of choices) {
      const problem = choiceProblem(choice, saved, choices)
      ensure(!problem, problem || '方案名称无效。')
    }
    // Only use the reviewed snapshot. No second read, injected actions or
    // overwrite path. Store in file order even when checked out of order.
    for (const choice of choices.slice().sort((a, b) => a.index - b.index))
      insertLayout(s, choice.name, preview.entries[choice.index])
    return readBook(s)
  })
  forget(s, c.token)
  return { layouts, layoutCount: choices.length }
}

export async function handleLayoutFile(
  win: BrowserWindow,
  engine: Engine,
  c: LayoutFileCommand,
  dialog: Picker,
): Promise<Result> {
  const store = engine.store
  const state = () => archiveBusy(store) ?? engine.state()
  if (c.action === 'cancel') {
    forget(store, c.token)
    return { state: state() }
  }
  if (busy.has(store)) return { state: state(), error: '正在处理另一个键位文件，请稍后重试。' }
  busy.add(store)
  try {
    if (c.action === 'import') {
      const result = commit(store, c)
      return { state: state(), ...result }
    }
    const book = validBook(store, c.revision)
    if (c.action === 'export') {
      const contents = selected(book, c.ids)
      const outcome = await dialog.showSaveDialog(win, {
        title: '导出键位方案',
        buttonLabel: '保存方案文件',
        defaultPath: 'Huiyu-key-layouts-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json',
        filters: [filter],
      })
      if (outcome.canceled) return { state: state() }
      const path = outcome.filePath
      ensure(path && isAbsolute(path) && /\.json$/i.test(path), '请选择以 .json 结尾的文件。')
      const existing = await lstat(path).catch((error) => {
        if (error.code !== 'ENOENT') throw error
      })
      ensure(!existing || existing.isFile(), '请选择普通 JSON 文件。')
      await saveAtomic(path, contents, () => validBook(store, c.revision))
      return { state: state(), layoutCount: c.ids.length }
    }
    ensure(c.action === 'preview', '不支持此文件操作。')
    const outcome = await dialog.showOpenDialog(win, {
      title: '导入键位方案',
      buttonLabel: '预览方案',
      properties: ['openFile'],
      filters: [filter],
    })
    if (outcome.canceled) return { state: state() }
    const path = outcome.filePaths[0]
    ensure(
      outcome.filePaths.length === 1 &&
        path &&
        isAbsolute(path) &&
        /\.json$/i.test(path) &&
        (await lstat(path)).isFile(),
      wrongFile,
    )
    const bytes = await readBounded(path, limit, new LayoutFileError(wrongSize))
    const entries = decodeLayoutFile(bytes)
    validBook(store, c.revision)
    return { state: state(), layoutPreview: stage(store, book.revision, entries) }
  } catch (error) {
    if (error instanceof ReviewExpired) return { state: state(), error: error.message, layoutRefresh: true }
    const fallback =
      c.action === 'export'
        ? '保存失败，请检查文件位置和写入权限。'
        : c.action === 'import'
          ? '导入失败，未新增方案，请重新核对。'
          : '无法读取文件，请选择本机的键位方案 JSON 文件。'
    return { state: state(), error: error instanceof LayoutFileError ? error.message : fallback }
  } finally {
    busy.delete(store)
  }
}

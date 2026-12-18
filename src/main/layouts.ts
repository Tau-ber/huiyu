import { createHash, randomUUID } from 'node:crypto'
import { actions, presets } from '../device'
import {
  layoutLimit,
  layoutNameKey,
  layoutPinLimit,
  nameProblem,
  resolveLayout,
  sameLayout,
  savedNames,
  type Layout,
  type LayoutBook,
  type LayoutCommand,
  type LayoutDraftEdit,
  type LayoutPinEdit,
  type NamedLayout,
} from '../shared/layouts'
import { check, type Store } from './store'
import { matchesMail, withoutMail } from './key-settings'

// Device preferences belong to this installation. Never persist card, chat,
// shortcut, virtual enablement or USB authorization in a layout.
function snapshot(input: Layout): Layout {
  check(
    input &&
      (input.dial === 'person' || input.dial === 'room') &&
      Array.isArray(input.mapping) &&
      input.mapping.length === 9 &&
      Array.from(input.mapping).every((a) => actions.includes(a)),
    '键位或旋钮设置无效。',
  )
  return { mapping: input.mapping.slice(), dial: input.dial }
}
function visibleLayout(input: Layout) {
  const { mapping, dial } = snapshot(input)
  return { mapping: mapping.map(withoutMail), dial }
}
function mailMask(input?: Layout) {
  return input?.mapping.reduce((n, a, i) => (a === 'inbox' ? n | (1 << i) : n), 0) || undefined
}
// Old releases compare the applied string byte-for-byte at startup. Keep
// that exact shape and attach its extra positions to the paired undo row.
function encode(input: Layout, applied?: Layout) {
  return JSON.stringify({
    ...visibleLayout(input),
    mailBindings: input.mapping.includes('inbox') ? input.mapping : undefined,
    appliedMail: mailMask(applied),
  })
}

export function initLayouts(s: Store) {
  s.db.exec(`
    CREATE TABLE IF NOT EXISTS key_layouts (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, normalized TEXT UNIQUE NOT NULL, config TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS key_history (
      id INTEGER PRIMARY KEY CHECK(id=1), applied TEXT NOT NULL, previous TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS key_layout_pins (
      slot INTEGER PRIMARY KEY CHECK(slot IN (1,2)),
      layout_id TEXT NOT NULL UNIQUE REFERENCES key_layouts(id) ON DELETE CASCADE
    );
    DELETE FROM key_layout_pins WHERE NOT EXISTS (
      SELECT 1 FROM key_layouts WHERE id=key_layout_pins.layout_id
    );
  `)
  // An older client can change settings without knowing about the undo row.
  s.run('DELETE FROM key_history WHERE applied<>?', JSON.stringify(visibleLayout(s.profile)))
}

// Invoked inside the same transaction that stores the active settings.
// A second restore swaps the two layouts. A no-op keeps the undo point.
export function setLayout(s: Store, target: Layout) {
  const next = snapshot(target)
  if (sameLayout(s.profile, next)) return
  s.run(
    'INSERT OR REPLACE INTO key_history VALUES(1,?,?)',
    JSON.stringify(visibleLayout(next)),
    encode(s.profile, next),
  )
  Object.assign(s.profile, next)
}

function readLayout(value: string, applied?: Layout) {
  try {
    const raw = JSON.parse(value)
    const layout = snapshot(raw)
    if (layout.mapping.includes('inbox')) return
    if (raw.appliedMail !== mailMask(applied)) return
    if (raw.mailBindings !== undefined) {
      if (!matchesMail(raw.mailBindings, layout.mapping)) return
      layout.mapping = raw.mailBindings
    }
    return layout
  } catch {
    return undefined
  }
}
export function readBook(s: Store): LayoutBook {
  const current = snapshot(s.profile)
  const [row] = s.all<{ previous: string }>(
    'SELECT previous FROM key_history WHERE applied=?',
    JSON.stringify(visibleLayout(current)),
  )
  const previous = row && readLayout(row.previous, current)
  // A bad row must not disable the built-in layouts or the rest of the library.
  // Keep it on disk until the user explicitly removes it. Never expose its raw data.
  const rows = s.all<{ id: string; name: string; config: string; normalized: string }>(
    'SELECT id,name,config,normalized FROM key_layouts ORDER BY rowid',
  )
  const items: NamedLayout[] = []
  const damaged: LayoutBook['damaged'] = []
  for (const { id, name, config, normalized } of rows) {
    const layout = readLayout(config)
    const validName = !nameProblem(name, [])
    if (layout && validName && normalized === layoutNameKey(name)) items.push({ id, name, ...layout })
    else damaged.push({ id, name: validName ? name : '无法读取名称的方案' })
  }
  const pinned = s
    .all<{ layout_id: string }>('SELECT layout_id FROM key_layout_pins WHERE slot IN (1,2) ORDER BY slot')
    .map((row) => row.layout_id)
    .filter((id) => items.some((item) => item.id === id))
  const revision = createHash('sha256')
    .update(JSON.stringify([current, row?.previous, rows, pinned]))
    .digest('hex')
  return { revision, current, previous, items, pinned, damaged }
}

// Both the editor and file import call this only after validating the batch
// and while holding the same SQLite transaction as the revision check.
export function insertLayout(s: Store, name: string, layout: Layout) {
  const id = randomUUID()
  s.run('INSERT INTO key_layouts VALUES(?,?,?,?)', id, name.trim(), layoutNameKey(name), encode(layout))
  return id
}

// A delete by an older client can leave a gap in the slot numbers. Rebuild
// the two positions atomically from visible ids, never by name or row order.
function writePins(s: Store, ids: string[]) {
  check(ids.length <= layoutPinLimit, '设备面板最多固定两套方案。')
  s.run('DELETE FROM key_layout_pins')
  ids.forEach((id, i) => s.run('INSERT INTO key_layout_pins (slot,layout_id) VALUES(?,?)', i + 1, id))
}

function editPins(s: Store, book: LayoutBook, c: LayoutPinEdit) {
  const { pinned } = book
  if (c.action === 'swapPins') {
    check(pinned.length === 2, '固定两套方案后才能交换顺序。')
    return writePins(s, [pinned[1], pinned[0]])
  }
  check(
    book.items.some((item) => item.id === c.id),
    '找不到可固定的方案。',
  )
  if (c.action === 'unpin') {
    check(pinned.includes(c.id), '该方案尚未固定。')
    return writePins(
      s,
      pinned.filter((id) => id !== c.id),
    )
  }
  check(!pinned.includes(c.id), '该方案已经固定。')
  if (c.action === 'replacePin') {
    check(pinned.length === layoutPinLimit && pinned.includes(c.instead), '请选择要替换的固定位置。')
    return writePins(
      s,
      pinned.map((id) => (id === c.instead ? c.id : id)),
    )
  }
  writePins(s, [...pinned, c.id])
}

// Resolve all bases by name or id inside the revision-checked transaction.
// No client-supplied base mapping, implicit switch, pin or history update.
function insertDraft(s: Store, book: LayoutBook, c: LayoutDraftEdit) {
  const original =
    c.action === 'fromPreset'
      ? presets.find((item) => item.name === c.preset)
      : book.items.find((item) => item.id === c.id)
  check(
    original,
    c.action === 'fromPreset'
      ? '找不到指定的内置方案。'
      : c.action === 'mix'
        ? '找不到方案 A，请刷新后重试。'
        : '找不到可复制的方案，请刷新后重试。',
  )
  check(savedNames(book).length < layoutLimit, '最多保存 16 个方案，请先移除一个。')
  const error = nameProblem(c.name, savedNames(book))
  check(!error, error)
  const allowed = [
    'op',
    'action',
    'revision',
    'name',
    'changes',
    'dial',
    c.action === 'fromPreset' ? 'preset' : 'id',
  ]
  if (c.action === 'mix') allowed.push('other', 'fromB')
  check(
    Object.keys(c).every((key) => allowed.includes(key)) &&
      Array.isArray(c.changes) &&
      Object.keys(c.changes).length === c.changes.length &&
      c.changes.length <= original.mapping.length,
    '方案的修改内容无效。',
  )
  const draft = snapshot(original)
  const used = new Set<number>()
  const other = c.action === 'mix' ? book.items.find((item) => item.id === c.other) : undefined
  if (c.action === 'mix') {
    check(other && c.other !== c.id, '请重新选择两套不同的已存方案。')
    const dial = draft.mapping.length
    check(
      Array.isArray(c.fromB) &&
        Object.keys(c.fromB).length === c.fromB.length &&
        c.fromB.length <= dial + 1,
      '方案 B 的选择无效。',
    )
    for (const i of c.fromB) {
      check(Number.isInteger(i) && i >= 0 && i <= dial && !used.has(i), '方案 B 的选择无效。')
      used.add(i)
      if (i === dial) {
        check(other.dial !== draft.dial && c.dial === undefined, '旋钮选择重复或无效。')
        draft.dial = other.dial
      } else {
        check(other.mapping[i] !== draft.mapping[i], '两套方案的该按键已相同。')
        draft.mapping[i] = other.mapping[i]
      }
    }
  }
  for (const entry of c.changes) {
    check(
      entry &&
        typeof entry === 'object' &&
        !Array.isArray(entry) &&
        Object.keys(entry).length === 2 &&
        Number.isInteger(entry.index) &&
        entry.index >= 0 &&
        entry.index < draft.mapping.length &&
        !used.has(entry.index) &&
        actions.includes(entry.action) &&
        (!other ||
          (entry.action !== original.mapping[entry.index] && entry.action !== other.mapping[entry.index])),
      '方案的按键修改无效。',
    )
    used.add(entry.index)
    draft.mapping[entry.index] = entry.action
  }
  if (c.dial !== undefined) {
    check(!other || (c.dial !== original.dial && c.dial !== other.dial), '旋钮选择重复或无效。')
    draft.dial = c.dial
  }
  insertLayout(s, c.name, draft)
}

export function layouts(s: Store, c: LayoutCommand) {
  if (c.action === 'list') return readBook(s)
  return s.transaction(
    () => {
      const book = readBook(s)
      check(book.revision === c.revision, '键位或方案已变化，请刷新后重新核对。')
      if (
        c.action === 'pin' ||
        c.action === 'unpin' ||
        c.action === 'replacePin' ||
        c.action === 'swapPins'
      ) {
        editPins(s, book, c)
      } else if (c.action === 'switch') {
        // Resolve the exact saved mapping shown by the preview. The renderer
        // supplies an identifier, not a replacement mapping or any other flags.
        const source = c.source
        if (source?.type === 'saved')
          check(!book.damaged.some((item) => item.id === source.id), '此方案损坏，不能应用。')
        const target = resolveLayout(book, source)
        check(target, '找不到该方案，请刷新后重试。')
        setLayout(s, target)
      } else if (c.action === 'copy' || c.action === 'fromPreset' || c.action === 'mix') {
        insertDraft(s, book, c)
      } else if (c.action === 'save') {
        check(savedNames(book).length < layoutLimit, '最多保存 16 个方案，请先移除一个。')
        const error = nameProblem(c.name, savedNames(book))
        check(!error, error)
        check(c.pin === undefined || typeof c.pin === 'boolean', '固定选项无效。')
        const id = insertLayout(s, c.name, book.current)
        if (c.pin) writePins(s, [...book.pinned, id])
      } else {
        check(
          (c.action === 'delete' ? savedNames(book) : book.items).some((item) => item.id === c.id),
          '找不到该方案，请刷新后重试。',
        )
        if (c.action === 'delete') s.run('DELETE FROM key_layouts WHERE id=?', c.id)
        else if (c.action === 'rename') {
          const error = nameProblem(c.name, savedNames(book), c.id)
          check(!error, error)
          s.run(
            'UPDATE key_layouts SET name=?,normalized=? WHERE id=?',
            c.name.trim(),
            layoutNameKey(c.name),
            c.id,
          )
        } else if (c.action === 'replace')
          s.run('UPDATE key_layouts SET config=? WHERE id=?', encode(book.current), c.id)
        else throw new Error('不支持此方案操作。')
      }
      return readBook(s)
    },
    // Draft operations are isolated inserts. Leave all other edits'
    // settings persistence and rollback behavior intact.
    { saveSettings: c.action !== 'copy' && c.action !== 'fromPreset' && c.action !== 'mix' },
  )
}

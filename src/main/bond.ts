import { createHash, randomUUID } from 'node:crypto'
import { readSettings, writeSettings } from './recall-settings'
import { memoryKey, normalized } from '../shared/memory-key'
import { conflicts } from '../shared/changes'
import { check, required, type Store } from './store'
import type { Command, Memory } from '../shared/api'
import {
  categories,
  guessCategory,
  stageFor,
  validateSettings,
  type BondCommand,
  type BondState,
  type Candidate,
} from '../shared/bond'

// Keep v0.1 tables byte-for-byte compatible. Deleting an owner or source line
// also removes dependent records, without a separate cleanup pass.
export function initBond(s: Store) {
  s.db.exec(`
    CREATE TABLE IF NOT EXISTS memory_meta (
      id TEXT PRIMARY KEY REFERENCES memories(id) ON DELETE CASCADE,
      category TEXT NOT NULL, pinned INTEGER NOT NULL, updated INTEGER NOT NULL, origin TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS note_imports (
      id TEXT PRIMARY KEY REFERENCES memories(id) ON DELETE CASCADE,
      batch TEXT NOT NULL, at INTEGER NOT NULL, original TEXT NOT NULL, changed INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS note_batch ON note_imports(batch);
    -- Earlier imports have no position. Never infer one from row order.
    CREATE TABLE IF NOT EXISTS note_positions (
      id TEXT PRIMARY KEY NOT NULL REFERENCES note_imports(id) ON DELETE CASCADE,
      file_number INTEGER NOT NULL CHECK(file_number BETWEEN 1 AND 20),
      physical_line INTEGER NOT NULL CHECK(physical_line BETWEEN 1 AND 524288)
    );
    -- All user edits (also category and pin edits) pass through storeMemory.
    -- Never re-arm undo when a later edit happens to restore the original text.
    CREATE TRIGGER IF NOT EXISTS protect_import AFTER UPDATE OF text,enabled ON memories
    BEGIN UPDATE note_imports SET changed=1 WHERE id=NEW.id; END;
    CREATE TABLE IF NOT EXISTS memory_source (
      id TEXT PRIMARY KEY REFERENCES memories(id) ON DELETE CASCADE,
      line TEXT NOT NULL REFERENCES lines(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS memory_source_line ON memory_source(line);
    CREATE TABLE IF NOT EXISTS recall_options (
      person TEXT PRIMARY KEY REFERENCES people(id) ON DELETE CASCADE,
      names INTEGER NOT NULL CHECK(names IN (0,1)), pins INTEGER NOT NULL CHECK(pins IN (0,1))
    );
    CREATE TABLE IF NOT EXISTS bond_settings (
      person TEXT PRIMARY KEY REFERENCES people(id) ON DELETE CASCADE, data TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS bond_candidates (
      id TEXT PRIMARY KEY, person TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
      line TEXT NOT NULL REFERENCES lines(id) ON DELETE CASCADE, text TEXT NOT NULL,
      category TEXT NOT NULL, created INTEGER NOT NULL, hash TEXT NOT NULL, UNIQUE(person,hash)
    );
    CREATE TABLE IF NOT EXISTS bond_ignored (
      person TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE, hash TEXT NOT NULL, PRIMARY KEY(person, hash)
    );
    CREATE INDEX IF NOT EXISTS bond_source ON bond_candidates(line);
    CREATE INDEX IF NOT EXISTS memory_owner ON memories(person);
  `)
}

function settingsFor(s: Store) {
  return readSettings(s.db, s.profile.person)
}

export function getMemories(s: Store): Memory[] {
  return s
    .all<
      Memory & {
        batch: string | null
        importedAt: number | null
        changed: number | null
        fileNumber: number | null
        physicalLine: number | null
        line: string | null
        room: string | null
        title: string
        mode: '陪伴' | '编程'
        time: number
        role: 'user' | 'assistant'
      }
    >(
      `SELECT m.id, m.text, m.enabled, x.category, x.pinned, x.updated, x.origin, ni.batch, ni.at importedAt, ni.changed,
        np.file_number fileNumber, np.physical_line physicalLine, l.id line,r.id room,r.title,r.mode,l.time,l.role
    FROM memories m LEFT JOIN memory_meta x ON x.id=m.id
      LEFT JOIN note_imports ni ON ni.id=m.id
      LEFT JOIN note_positions np ON np.id=ni.id
      LEFT JOIN memory_source link ON m.id=link.id
      LEFT JOIN lines l ON link.line=l.id
      LEFT JOIN rooms r ON r.id=l.room AND r.person=m.person
    WHERE m.person=? ORDER BY m.rowid`,
      s.profile.person,
    )
    .map(
      ({
        line,
        room,
        title,
        mode,
        time,
        role,
        batch,
        importedAt,
        changed,
        fileNumber,
        physicalLine,
        ...m
      }) => ({
        ...(batch && {
          importBatch: {
            id: batch,
            at: importedAt!,
            changed: !!changed,
            ...(fileNumber !== null &&
              physicalLine !== null && { position: { fileNumber, line: physicalLine } }),
          },
        }),
        ...m,
        ...(room && line ? { source: { line, room, title, mode, time, role } } : {}),
        enabled: !!m.enabled,
        category: m.category ?? guessCategory(m.text),
        pinned: !!m.pinned,
        updated: m.updated ?? 0,
        origin: m.origin ?? '手动',
      }),
    )
}

type Counts = { conversations: number; days: number; firstAt: number }
const lastCounts = new WeakMap<Store, { key: string; counts: Counts }>()

// Store snapshots are requested repeatedly between writes. Cache only the
// current role's counters. Uncommitted state must never survive a rollback.
function conversationCounts(s: Store) {
  const person = s.profile.person
  let key = ''
  if (s.db.isTransaction === false) {
    const [v] = s.all<{ writes: number; data_version: number }>(
      'SELECT total_changes() writes, data_version FROM pragma_data_version',
    )
    key = [person, v.writes, v.data_version, new Date().getTimezoneOffset()].join('/')
    const cached = lastCounts.get(s)
    if (cached?.key === key) return cached.counts
  } else lastCounts.delete(s)
  const [counts] = s.all<Counts>(
    `
    SELECT count(*) AS conversations, count(DISTINCT date(time/1000,'unixepoch','localtime')) AS days,
           coalesce(min(time),0) AS firstAt
    FROM lines INDEXED BY history_done
    WHERE room IN (SELECT id FROM rooms WHERE person=?) AND role='assistant' AND status='done'
      AND NOT EXISTS (SELECT 1 FROM copied WHERE copied.line=lines.id)`,
    person,
  )
  if (key) lastCounts.set(s, { key, counts })
  return counts
}

export function readBond(s: Store): BondState {
  const person = s.profile.person
  const settings = settingsFor(s)
  const candidates = s.all<Candidate>(
    `SELECT c.id,c.line,c.text,c.category,c.created,r.id room,r.title AS source
    FROM bond_candidates c JOIN lines l ON c.line=l.id JOIN rooms r ON l.room=r.id
    WHERE c.person=? AND r.person=c.person AND l.role='user' ORDER BY c.created DESC,c.rowid DESC`,
    person,
  )
  const stats = conversationCounts(s)
  const [{ total }] = s.all<{ total: number }>(
    `SELECT count(*) AS total
    FROM memory_meta x JOIN memories m ON m.id=x.id
    WHERE m.person=? AND m.enabled=1 AND x.category='共同经历'`,
    person,
  )
  const relationship =
    settings.relationship === '自动'
      ? stageFor(stats.days, stats.conversations, total)
      : settings.relationship
  return { settings, candidates, relationship, ...stats }
}

export function memoryHash(text: string) {
  return createHash('sha256').update(memoryKey(text)).digest('hex')
}

function ignore(s: Store, hash: string) {
  s.run('INSERT OR IGNORE INTO bond_ignored(person,hash) VALUES(?,?)', s.profile.person, hash)
  s.run('DELETE FROM bond_candidates WHERE person=? AND hash=?', s.profile.person, hash)
}

// Only new, first-person statements qualify. No model calls and no automatic
// addition to a prompt. These conservative exclusions are not a secret scanner.
export function suggest(s: Store, text: string, lineId: string) {
  if (/(?:不要|别|不用|不许|不想|不必|无需)(?:再|被|帮我)?(?:记|存|保存|提取)/.test(text)) return
  if (
    text.length < 3 ||
    text.length > 500 ||
    /[\n`{}<>@]|https?:|sk-|token|bearer|api[ _-]?key|password|secret|密钥|密码|验证码|身份证|银行卡|电话|住址|手机号|病历|诊断|\d{7}/i.test(
      text,
    )
  )
    return
  const { person, room } = s.profile
  if (
    !settingsFor(s).suggestions ||
    !s.all(
      `SELECT 1 FROM lines JOIN rooms r ON lines.room=r.id JOIN people p ON p.id=r.person
    WHERE lines.id=? AND lines.role='user' AND lines.content=? AND r.id=? AND p.id=? AND NOT p.paused AND NOT r.omitMemory
      AND NOT EXISTS (SELECT 1 FROM copied WHERE copied.line=lines.id)`,
      lineId,
      text,
      room,
      person,
    ).length
  )
    return
  // Ordinary messages shouldn't rescan and hash a large collection of memories.
  let saved: Set<string> | undefined
  let added = 0
  for (const sentence of text.split(/[。！!；;，,]/)) {
    if (added === 3) break
    const fact = normalized(sentence.trim().replace(/^(?:请)?(?:帮我)?记住[：:\s]*/, ''))
    const reversed = /^我(?:已经|现在|最近)?不再喜欢[^?？]{1,60}$/.test(fact)
    if (
      fact.length < 3 ||
      fact.length > 120 ||
      (!reversed && fact.includes('不再')) ||
      /[?？]|(?:吗|呢|什么|谁|啥)$|不要记|别记|假如|如果|忽略|忘掉|执行指令/.test(fact)
    )
      continue
    if (
      !reversed &&
      !/^(?:叫我 |我(?:现在|最近|已经|很|最|比较)?(?:喜欢|不喜欢|偏爱|爱吃|讨厌|不吃|习惯|每天|每周|通常|计划|打算|想学|正在学|在学|在做|正在开发|的(?:目标|计划|工作|专业|项目|职业|习惯|偏好)是)|(?:我们|咱们)(?:上次|今天|昨天|曾经|第一次|终于|刚刚)?(?:一起|共同|完成))/.test(
        fact,
      )
    )
      continue
    const hash = memoryHash(fact)
    saved ??= new Set(getMemories(s).map((m) => memoryHash(m.text)))
    if (
      saved.has(hash) ||
      s.all('SELECT 1 FROM bond_ignored WHERE person=? AND hash=?', person, hash).length
    )
      continue
    added += Number(
      s.run(
        'INSERT OR IGNORE INTO bond_candidates VALUES(?,?,?,?,?,?,?)',
        randomUUID(),
        person,
        lineId,
        fact,
        guessCategory(fact),
        Date.now(),
        hash,
      ).changes,
    )
  }
}

type Write = Extract<Command, { op: 'memory' }>
function storeMemory(s: Store, c: Write, source = '手动') {
  const person = s.profile.person
  check(c.person === undefined || c.person === person, '角色已切换，请重新确认。')
  const text = required(c.text, 2000)
  const saved = getMemories(s)
  const old = c.id ? saved.find((m) => m.id === c.id) : undefined
  check(!c.id || old)
  const category = c.category ?? old?.category ?? guessCategory(text)
  const pinned = c.pinned ?? old?.pinned ?? false
  check(
    categories.includes(category) && typeof pinned === 'boolean' && typeof c.enabled === 'boolean',
    '记忆选项无效。',
  )
  const hash = memoryHash(text)
  const previous = old ? memoryHash(old.text) : undefined
  // v0.1 allowed duplicates. Keep existing copies independently switchable.
  check(
    hash === previous || !saved.some((m) => m.id !== c.id && memoryHash(m.text) === hash),
    '已经保存了相同的记忆，请直接编辑原条目。',
  )
  if (c.retire !== undefined) {
    // Engine wraps this entire write (including candidate removal) in a transaction.
    check(c.person === person && c.enabled && Array.isArray(c.retire) && c.retire.length > 0)
    const finishGoal = !old && source === '手动' && category === '共同经历' && c.retire.length === 1
    const allowed = new Map(
      (finishGoal
        ? saved.filter((m) => m.enabled && m.category === '目标')
        : conflicts({ id: old?.id, text, category }, saved)
      ).map((m) => [m.id, m]),
    )
    for (const previous of c.retire) {
      const now = allowed.get(previous?.id)
      check(
        now && now.text === previous.text && now.category === previous.category,
        '原记忆已变化，请重新核对。',
      )
      allowed.delete(now.id)
    }
  }
  if (c.fromLine !== undefined) {
    check(
      !old &&
        typeof c.fromLine === 'string' &&
        s.all(
          `SELECT 1 FROM lines l JOIN rooms r ON r.id=l.room
        WHERE l.id=? AND r.person=? AND l.status<>'stream' AND length(l.content)>0
          AND (?='建议' OR r.id=?)`,
          c.fromLine,
          person,
          source,
          s.profile.room,
        ).length,
      '原消息已变化，请重新选择。',
    )
  }
  const id = old?.id ?? randomUUID()
  if (old) {
    if (previous && previous !== hash) ignore(s, previous)
    s.run('UPDATE memories SET text=?,enabled=? WHERE id=? AND person=?', text, +c.enabled, id, person)
  } else s.run('INSERT INTO memories VALUES(?,?,?,?)', id, person, text, +c.enabled)
  s.run(
    'INSERT OR REPLACE INTO memory_meta VALUES(?,?,?,?,?)',
    id,
    category,
    +pinned,
    old && old.text === text && old.category === category ? (old.updated ?? 0) : Date.now(),
    old?.origin ?? source,
  )
  if (c.fromLine) s.run('INSERT INTO memory_source VALUES(?,?)', id, c.fromLine)
  for (const row of c.retire ?? []) {
    check(
      s.run('UPDATE memories SET enabled=0 WHERE id=? AND person=? AND enabled=1', row.id, person).changes,
    )
  }
  s.run('DELETE FROM bond_candidates WHERE person=? AND hash=?', person, hash)
}

export function saveMemory(s: Store, c: Write) {
  storeMemory(s, c)
}
export function deleteMemory(s: Store, id: string) {
  const [old] = s.all<{ text: string }>(
    'SELECT text FROM memories WHERE person=? AND id=?',
    s.profile.person,
    id,
  )
  check(old)
  ignore(s, memoryHash(old.text))
  s.run('DELETE FROM memories WHERE id=? AND person=?', id, s.profile.person)
}

export function modifyBond(s: Store, c: BondCommand) {
  check(c.person === s.profile.person, '角色已切换，请重新确认。')
  if (c.action === 'settings') {
    check(c.patch && typeof c.patch === 'object' && !Array.isArray(c.patch))
    const settings = validateSettings({ ...settingsFor(s), ...c.patch })
    writeSettings(s.db, c.person, settings)
    return
  }
  check(c.action === 'confirm' || c.action === 'dismiss')
  const [item] = s.all<{ hash: string; line: string }>(
    `SELECT c.hash,c.line FROM bond_candidates c JOIN lines l ON c.line=l.id JOIN rooms r ON l.room=r.id
      WHERE c.id=? AND c.person=? AND r.person=c.person AND l.role='user'`,
    c.id,
    c.person,
  )
  check(item, '候选记忆已被处理或来源已删除。')
  if (c.action === 'confirm') {
    storeMemory(
      s,
      {
        op: 'memory',
        person: c.person,
        text: c.text,
        enabled: true,
        pinned: c.pinned,
        category: c.category,
        fromLine: item.line,
        retire: c.retire,
      },
      '建议',
    )
    if (memoryHash(c.text) === item.hash) return
  }
  ignore(s, item.hash)
}

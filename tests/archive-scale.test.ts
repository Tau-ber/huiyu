import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  truncateSync,
  writeFileSync,
} from 'node:fs'
import { resolve, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { BrowserWindow } from 'electron'
import { Store } from '../src/main/store'
import { Engine } from '../src/main/engine'
import { Vault } from '../src/main/vault'
import { archiveBusy, handleArchive } from '../src/main/archive'
import { maxBackup } from '../src/main/archive-crypto'
import type { ArchiveCommand } from '../src/shared/archive'
import { parseNotes } from '../src/shared/notes'

function fixture(t: TestContext, encrypted = false) {
  mkdirSync('.tmp', { recursive: true })
  const dir = mkdtempSync(resolve('.tmp/large-archive-'))
  const path = join(dir, encrypted ? 'data.su7' : 'data.json')
  const s = new Store(join(dir, 'local.sqlite'))
  const engine = new Engine(
    s,
    new Vault(dir, {
      isEncryptionAvailable: () => false,
      getSelectedStorageBackend: () => 'basic_text' as const,
      encryptString: () => assert.fail(),
      decryptString: () => assert.fail(),
    }),
  )
  const api = {
    dialog: {
      async showSaveDialog() {
        return { canceled: false, filePath: path }
      },
      async showOpenDialog() {
        return { canceled: false, filePaths: [path] }
      },
    },
    nativeImage: { createFromBitmap: () => assert.fail(), createFromBuffer: () => assert.fail() },
  }
  t.after(() => {
    engine.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const { person, room } = s.profile
  const run = (c: ArchiveCommand) => handleArchive({} as BrowserWindow, engine, c, api)
  const base = { op: 'archive', person } as const
  const preview = async () => {
    const result = await run({ ...base, action: 'preview' })
    assert.equal(result.error, undefined)
    assert.ok(result.archivePreview)
    return result.archivePreview
  }
  function seed(n: number) {
    s.transaction(() => {
      const insert = s.db.prepare("INSERT INTO lines VALUES(?,?,?,?, 'hidden-fixture-model','done','',?)")
      const body = '合成样本'.repeat(16)
      for (let i = 0; i < n; i++)
        insert.run('original-message-' + i, room, i % 2 ? 'assistant' : 'user', body + i, i + 1)
      for (const i of [0, n - 1]) {
        const memory = 'original-memory-' + i
        s.run('INSERT INTO memories VALUES(?,?,?,1)', memory, person, '摘要' + i)
        s.run('INSERT INTO memory_source VALUES(?,?)', memory, 'original-message-' + i)
      }
      s.run("INSERT INTO memories VALUES('unlinked',?,'无来源',1)", person)
    })
  }
  return { s, person, room, path, run, base, preview, seed, engine }
}

test('私人备份只保留当前角色的原消息序号，兼容没有来源的旧文件', async (t) => {
  const { s, person, room, path, run, base, preview, seed, engine } = fixture(t)
  seed(2)
  const other = s.people()[1].id
  s.select(other)
  const id = s.begin('other-role-secret')
  s.run("UPDATE lines SET content='other-role-response', status='done' WHERE id=?", id)
  s.select(person, '陪伴', room)
  assert.equal((await run({ ...base, action: 'backup' })).error, undefined)
  const raw = readFileSync(path, 'utf8')
  assert.doesNotMatch(raw, /original-message-|original-memory-|hidden-fixture-model|other-role-/)
  assert.ok(![id, other, person, room].some((key) => raw.includes(key)))
  const file = JSON.parse(raw)
  assert.deepEqual(
    file.memories.map((m: { sourceLine?: number }) => m.sourceLine),
    [0, 1, undefined],
  )
  s.run("UPDATE memory_source SET line=? WHERE id='original-memory-0'", id)
  assert.ok((await run({ ...base, action: 'backup' })).error)
  assert.equal(readFileSync(path, 'utf8'), raw)
  s.run("UPDATE memory_source SET line='original-message-0' WHERE id='original-memory-0'")
  for (const bad of [-1, 0.5, 2, null, id]) {
    file.memories[0].sourceLine = bad
    writeFileSync(path, JSON.stringify(file))
    assert.ok((await run({ ...base, action: 'preview' })).error)
  }
  file.memories[0].sourceLine = 0
  file.messages[1].content = ''
  writeFileSync(path, JSON.stringify(file))
  assert.ok((await run({ ...base, action: 'preview' })).error)
  for (const m of file.memories) delete m.sourceLine
  writeFileSync(path, JSON.stringify(file))
  const legacy = await preview()
  const restored = await run({ ...base, action: 'restore', token: legacy.token })
  assert.equal(restored.error, undefined)
  assert.ok(restored.state.memories.every((m) => !m.source))
  s.select(person, '陪伴', room)
  writeFileSync(path, raw)
  const current = await preview()
  const copy = await run({ ...base, action: 'restore', token: current.token })
  assert.equal(copy.error, undefined)
  assert.deepEqual(
    copy.state.memories.map((m) => m.source?.role),
    ['user', 'assistant', undefined],
  )
  for (const [i, line] of copy.state.lines.entries()) {
    const source = copy.state.memories[i].source!
    assert.equal(source.line, line.id)
    assert.equal(source.room, copy.state.room)
    assert.notEqual(line.id, 'original-message-' + i)
  }
  s.run('DELETE FROM people WHERE id=?', person)
  assert.equal(engine.state().memories.filter((m) => m.source).length, 2)
  s.newRoom()
  s.run('DELETE FROM rooms WHERE id=?', copy.state.room)
  assert.equal(engine.state().memories.length, 3)
  assert.ok(engine.state().memories.every((m) => !m.source))
  assert.deepEqual(s.all('PRAGMA foreign_key_check'), [])
})

test('大备份独立处理，取消和写入中断不留半个角色，确认期间只返回冻结状态', async (t) => {
  const { s, person, room, path, run, base, preview, seed } = fixture(t)
  seed(10000)
  const other = s.people()[1].id
  s.select(other)
  const stream = s.begin('other-role-secret')
  s.select(person, '陪伴', room)
  const profile = () => s.db.prepare('SELECT data FROM settings WHERE id=1').get()?.data
  const before = profile()
  assert.equal((await run({ ...base, action: 'backup' })).error, undefined)
  assert.ok(statSync(path).size > 2 * 1024 * 1024)
  const raw = readFileSync(path, 'utf8')
  assert.doesNotMatch(raw, /other-role-secret|hidden-fixture-model|original-message-/)
  const canceled = await preview()
  assert.equal((await run({ ...base, action: 'cancel', token: canceled.token })).error, undefined)
  assert.ok((await run({ ...base, action: 'restore', token: canceled.token })).error)
  assert.equal(archiveBusy(s), undefined)
  const original = s.people().length
  const rollback = await preview()
  s.db.exec("CREATE TRIGGER fault BEFORE INSERT ON memory_source BEGIN SELECT RAISE(ABORT,'fixture'); END;")
  const failed = await run({ ...base, action: 'restore', token: rollback.token })
  assert.match(failed.error!, /恢复失败/)
  s.db.exec('DROP TRIGGER fault')
  assert.equal(archiveBusy(s), undefined)
  assert.equal(s.people().length, original)
  assert.equal(profile(), before)
  assert.equal(s.db.prepare('SELECT count(*) AS n FROM lines').get()?.n, 10002)
  const p = await preview()
  assert.ok(!p.locked)
  assert.equal(p.messages, 10000)
  writeFileSync(path, '{}') // The original selection is a snapshot.
  const committing = run({ ...base, action: 'restore', token: p.token })
  const frozen = archiveBusy(s)
  assert.equal(frozen?.person, person)
  const concurrent = await run({ ...base, action: 'preview' })
  assert.match(concurrent.error!, /另一项/)
  assert.equal(concurrent.state, frozen)
  const { state, error } = await committing
  assert.equal(error, undefined)
  assert.equal(archiveBusy(s), undefined)
  assert.equal(state.people.length, original + 1)
  assert.notEqual(state.person, person)
  assert.equal(state.service, 'demo')
  assert.equal(state.bond.conversations, 5000)
  assert.equal(state.memories[1].source?.line, state.lines.at(-1)?.id)
  assert.equal(s.db.prepare('SELECT status FROM lines WHERE id=?').get(stream)?.status, 'stream')
  assert.equal((await run({ ...base, person: state.person, action: 'backup' })).error, undefined)
  const parsed = JSON.parse(raw)
  const second = JSON.parse(readFileSync(path, 'utf8'))
  second.created = parsed.created
  assert.ok(JSON.stringify(second) === JSON.stringify(parsed))
  assert.deepEqual(s.all('PRAGMA foreign_key_check'), [])
  assert.equal(s.db.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok')
})

test('大文件解密失败仍可重试，解锁令牌与确认令牌分离', async (t) => {
  const { path, run, base, preview, seed } = fixture(t, true)
  seed(10000)
  const password = randomUUID()
  assert.equal((await run({ ...base, action: 'protect', password })).error, undefined)
  assert.ok(statSync(path).size > 2 * 1024 * 1024)
  const bytes = readFileSync(path)
  assert.ok(!bytes.includes(password) && !bytes.includes('合成样本'))
  const locked = await preview()
  assert.ok(locked.locked)
  const unlock = { ...base, action: 'unlock', token: locked.token, password } as const
  assert.match((await run({ ...unlock, password: randomUUID() })).error!, /密码/)
  const result = await run(unlock)
  const p = result.archivePreview
  assert.ok(p && !p.locked)
  assert.notEqual(p.token, locked.token)
  assert.equal(p.messages, 10000)
  assert.ok((await run({ ...base, action: 'restore', token: locked.token })).error)
  const restored = await run({ ...base, action: 'restore', token: p.token })
  assert.equal(restored.error, undefined)
  assert.equal(restored.state.memories[1].source?.role, 'assistant')
})

test('文件与条目超限时拒绝，还原前不对资料库写入', async (t) => {
  const { s, path, run, base } = fixture(t)
  assert.equal((await run({ ...base, action: 'backup' })).error, undefined)
  const file = JSON.parse(readFileSync(path, 'utf8'))
  file.messages = Array(200001).fill('not-a-message')
  writeFileSync(path, JSON.stringify(file))
  assert.match((await run({ ...base, action: 'preview' })).error!, /条目上限/)
  truncateSync(path, maxBackup + 1)
  assert.match((await run({ ...base, action: 'preview' })).error!, /64 MB/)
  assert.equal(s.people().length, 3)
  assert.equal(s.db.prepare('SELECT count(*) AS n FROM lines').get()?.n, 0)
})

test('角色备份保留导入来源和启用状态，不复制撤销权限、原稿或批次', async (t) => {
  const { person, engine, run, base, path, preview } = fixture(t)
  const { notes } = parseNotes('Claude Code', [
    { name: 'topic.md', body: '## 2026-06-18\n原稿不导出\n## 长期偏好\n我喜欢绘画' },
  ])
  notes[0].text = '只保留改稿'
  const r = await engine.run({
    op: 'importNotes',
    source: 'Claude Code',
    person,
    notes: notes.map(({ original, text, day, fileIndex, line }) => ({
      original,
      text,
      day,
      position: { fileNumber: fileIndex + 1, line },
    })),
  })
  assert.equal(r.error, undefined)
  const { importBatch } = r.state.memories[0]
  assert.ok(importBatch)
  assert.deepEqual(importBatch.position, { fileNumber: 1, line: 2 })
  assert.deepEqual(
    r.state.memories.map((m) => m.origin),
    ['Claude Code · 2026-06-18', 'Claude Code'],
  )
  assert.equal((await run({ ...base, action: 'backup' })).error, undefined)
  const raw = readFileSync(path, 'utf8')
  assert.ok(!raw.includes(importBatch.id) && !raw.includes('原稿不导出'))
  assert.doesNotMatch(raw, /fileNumber|note_positions|importBatch|topic\.md|"position"/)
  const copy = await run({ ...base, action: 'restore', token: (await preview()).token })
  assert.equal(copy.error, undefined)
  assert.notEqual(copy.state.person, person)
  assert.equal(copy.state.memories.length, 2)
  for (const [i, { importBatch: batch, ...entry }] of r.state.memories.entries()) {
    assert.equal(batch?.id, importBatch.id)
    const restored = copy.state.memories[i]
    assert.notEqual(restored.id, entry.id)
    assert.deepEqual(restored, { ...entry, id: restored.id })
  }
  assert.ok((await engine.run({ op: 'undoNotes', person: copy.state.person, batch: importBatch.id })).error)
})

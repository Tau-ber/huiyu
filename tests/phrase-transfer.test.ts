import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { BrowserWindow } from 'electron'
import { handleArchive } from '../src/main/archive'
import { lockArchive, unlockArchive } from '../src/main/archive-crypto'
import { Engine } from '../src/main/engine'
import { phrases } from '../src/main/phrases'
import { Store } from '../src/main/store'
import { Vault } from '../src/main/vault'
import type { ArchiveCommand } from '../src/shared/archive'
import type { PortablePhrase } from '../src/shared/phrase-transfer'
import { phraseLimit, type PhraseScope } from '../src/shared/phrases'

const password = 'fixture only 12345'
const both: PhraseScope[] = ['chat', 'reply']
const first = { scope: 'chat', title: 'Hello', text: '  问候私密正文\n\t明天见！', pinned: true } as const
const second = { scope: 'chat', title: '行程', text: '计划私密正文', pinned: false } as const
const reply = { ...first, scope: 'reply' } as const

function fixture(t: TestContext) {
  mkdirSync('.tmp/v12', { recursive: true })
  const dir = mkdtempSync(resolve('.tmp/v12/transfer-'))
  const files = { plain: join(dir, 'role.json'), encrypted: join(dir, 'role.su7') }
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
  t.after(() => {
    engine.close()
    rmSync(dir, { recursive: true, force: true })
  })
  // Include malformed commands to exercise the IPC trust boundary.
  function run(input: Pick<ArchiveCommand, 'action'> & Record<string, unknown>, file = files.encrypted) {
    return handleArchive(
      {} as BrowserWindow,
      engine,
      { op: 'archive', person: s.profile.person, ...input } as ArchiveCommand,
      {
        dialog: {
          async showSaveDialog() {
            return { canceled: false, filePath: file }
          },
          async showOpenDialog() {
            return { canceled: false, filePaths: [file] }
          },
        },
        nativeImage: { createFromBuffer: () => assert.fail(), createFromBitmap: () => assert.fail() },
      },
    )
  }
  const save = (row: PortablePhrase) =>
    phrases(s, { op: 'phrases', person: s.profile.person, action: 'save', ...row })
  const list = (scope: PhraseScope) =>
    phrases(s, { op: 'phrases', person: s.profile.person, action: 'list', scope })
  const items = () =>
    both.flatMap((scope) => list(scope).map(({ title, text, pinned }) => ({ scope, title, text, pinned })))
  async function protect(scopes?: PhraseScope[]) {
    assert.equal((await run({ action: 'protect', password, scopes })).error, undefined)
    return readFileSync(files.encrypted)
  }
  async function locked() {
    const result = await run({ action: 'preview' })
    assert.equal(result.error, undefined)
    const p = result.archivePreview
    assert.ok(p?.locked)
    assert.deepEqual(p, { locked: true, token: p.token })
    return p.token
  }
  async function open() {
    const token = await locked()
    const result = await run({ action: 'unlock', token, password })
    assert.equal(result.error, undefined)
    const p = result.archivePreview
    assert.ok(p && !p.locked)
    assert.notEqual(p.token, token)
    return p
  }
  const merge = (token: string, indices: unknown) => run({ action: 'mergePhrases', token, indices })
  return { s, files, run, save, list, items, protect, locked, open, merge }
}

test('常用语只随明确选择的加密备份迁移，明文、默认加密及选择空分组保持 v1', async (t) => {
  const { s, files, run, save, protect, open, merge } = fixture(t)
  const { person } = s.profile
  save(first)
  s.select(s.people()[1].id)
  save(second)
  s.select(person)
  assert.equal((await run({ action: 'backup', scopes: both }, files.plain)).error, undefined)
  const plain = readFileSync(files.plain, 'utf8')
  assert.doesNotMatch(plain + s.export(person), /phrases|私密正文/)
  const json = JSON.parse(plain)
  assert.equal(json.version, 1)
  for (const version of [1, 2]) {
    writeFileSync(files.plain, JSON.stringify({ ...json, version, phrases: [first] }))
    assert.ok((await run({ action: 'preview' }, files.plain)).error)
  }
  for (const scopes of [null, 'chat', ['chat', 'chat'], ['unknown'], new Array(1)])
    assert.ok((await run({ action: 'protect', password, scopes })).error)
  for (const scopes of [undefined, ['reply'] as PhraseScope[]]) {
    const raw = await unlockArchive(await protect(scopes), password)
    assert.deepEqual(raw, { ...json, created: (raw as typeof json).created })
  }
  const p = await open()
  assert.ok(!('phrases' in p))
  assert.ok((await merge(p.token, [0])).error)
  save({ ...reply, text: '不带走的回复' })
  const bytes = await protect(['chat'])
  assert.ok(!bytes.includes(first.text))
  const data = (await unlockArchive(bytes, password)) as { version: number; phrases: PortablePhrase[] }
  assert.equal(data.version, 2)
  assert.deepEqual(data.phrases, [first])
  assert.ok(!JSON.stringify(data).includes(person))
})

for (const large of [false, true])
  test(
    (large ? '后台线程' : '小文件') + '独立恢复保留顺序并重建标识，单独合并仅写所选常用语',
    async (t) => {
      const { s, files, run, save, list, items, protect, open, merge } = fixture(t)
      const source = s.profile.person
      if (large)
        for (let i = 0; i < 6; i++) {
          const id = s.begin('问题' + i)
          s.run("UPDATE lines SET status='done',content=? WHERE id=?", 'a'.repeat(400000), id)
        }
      save(first)
      save(second)
      save({ ...first, title: '置顶二', text: '置顶二正文' })
      save({ ...second, title: '普通二', text: '普通二正文' })
      save(reply)
      const expected = items()
      const old = list('chat')
      const bytes = await protect(both)
      assert.equal(bytes.length > 2 * 1024 * 1024, large)
      const p = await open()
      assert.deepEqual(p.phrases, expected)
      p.phrases![0].text = '伪造文本'
      const restored = await run({ action: 'restore', token: p.token })
      assert.equal(restored.error, undefined)
      assert.notEqual(s.profile.person, source)
      assert.equal(s.profile.service, 'demo')
      assert.deepEqual(items(), expected)
      for (const row of list('chat'))
        assert.ok(old.every((x) => x.id !== row.id && x.revision !== row.revision))

      s.select(s.people()[1].id, '编程')
      s.run("INSERT INTO services VALUES('custom','fixture','http://127.0.0.1:9000','test','revision')")
      s.profile.service = 'custom'
      s.save()
      const before = structuredClone(s.profile)
      const count = s.people().length
      const canceled = await open()
      assert.equal((await run({ action: 'cancel', token: canceled.token })).error, undefined)
      assert.ok((await merge(canceled.token, [0])).error)
      assert.deepEqual(items(), [])
      const target = await open()
      target.phrases![0].text = '被修改的预览'
      writeFileSync(files.encrypted, '文件已替换')
      const result = await run({
        action: 'mergePhrases',
        token: target.token,
        indices: [4, 1, 0],
        phrases: [second],
      })
      assert.equal(result.error, undefined)
      assert.equal(result.message, '已导入 3 条常用语。')
      assert.deepEqual(items(), [expected[0], first, reply])
      assert.deepEqual(s.profile, before)
      assert.equal(s.people().length, count)
      assert.equal(result.state.lines.length, 0)
      assert.doesNotMatch(JSON.stringify(result.state), /私密正文|置顶二正文/)
      assert.ok((await merge(target.token, [2])).error)
      writeFileSync(files.encrypted, bytes)
      const retry = await open()
      assert.match((await merge(retry.token, [0, 2])).error!, /重复/)
      assert.deepEqual(items(), [expected[0], first, reply])
      s.select(source)
      assert.deepEqual(list('chat'), old)
      assert.equal(s.all('PRAGMA foreign_key_check').length, 0)
    },
  )

test('锁定、过期、换角色和非法索引不能写入，所用预览不能重放', async (t) => {
  const { s, save, items, protect, locked, open, merge } = fixture(t)
  save(first)
  save(second)
  await protect(both)
  const target = s.people()[1].id
  s.select(target)
  assert.ok((await merge(await locked(), [0])).error)
  const a = await open()
  const b = await open()
  assert.match((await merge(a.token, [0])).error!, /失效/)
  s.select(s.people()[2].id)
  assert.match((await merge(b.token, [0])).error!, /失效/)
  assert.deepEqual(items(), [])
  s.select(target)
  for (const indices of [[], [1, 1], [0, 2], [-1], [0.5], ['0'], new Array(1), null]) {
    const p = await open()
    assert.ok((await merge(p.token, indices)).error)
    assert.match((await merge(p.token, [1])).error!, /失效/)
    assert.deepEqual(items(), [])
  }
  const expired = await open()
  const later = Date.now() + 300_001
  t.mock.method(Date, 'now', () => later)
  assert.match((await merge(expired.token, [0])).error!, /失效/)
  assert.deepEqual(items(), [])
})

test('提交时重新核对两个用途的重复项和容量，写入失败整批回滚', async (t) => {
  const { s, save, items, protect, open, merge } = fixture(t)
  save(first)
  save(second)
  save(reply)
  await protect(both)
  s.select(s.people()[1].id)
  for (const conflict of [
    { ...first, title: ' ＨｅＬＬＯ ', text: '不同正文' },
    { ...first, title: '不同标题' },
  ]) {
    const p = await open()
    save(conflict)
    assert.match((await merge(p.token, [0, 1, 2])).error!, /重复/)
    assert.equal(items().length, 1)
    s.run('DELETE FROM phrases WHERE person=?', s.profile.person)
  }
  s.db.exec(
    "CREATE TRIGGER block_chat BEFORE INSERT ON phrases WHEN NEW.scope='chat' BEGIN SELECT RAISE(ABORT,'fixture'); END",
  )
  assert.ok((await merge((await open()).token, [0, 2])).error)
  assert.deepEqual(items(), [])
  s.db.exec('DROP TRIGGER block_chat')
  const preview = await open()
  for (let i = 1; i < phraseLimit; i++) save({ ...second, title: '已有' + i, text: '内容' + i })
  assert.match((await merge(preview.token, [0, 1, 2])).error!, /60/)
  assert.equal(items().length, phraseLimit - 1)
  assert.equal((await merge((await open()).token, [0, 2])).error, undefined)
  assert.equal(items().length, phraseLimit + 1)
})

test('加密文件同样拒绝超额、重复、额外字段和非法常用语', async (t) => {
  const { files, run, locked, items } = fixture(t)
  assert.equal((await run({ action: 'backup' }, files.plain)).error, undefined)
  const data = JSON.parse(readFileSync(files.plain, 'utf8'))
  const rows = Array.from({ length: phraseLimit + 1 }, (_, i) => ({
    ...first,
    title: '标题' + i,
    text: '文本' + i,
  }))
  for (const entries of [
    [],
    [{ ...first, scope: 'other' }],
    [{ ...first, text: '\u202e内容' }],
    [{ ...first, pinned: 1 }],
    [{ ...first, id: 'foreign' }],
    [first, { ...second, title: 'ＨＥＬＬＯ' }],
    rows,
  ]) {
    const body = JSON.stringify({ ...data, version: 2, phrases: entries })
    writeFileSync(files.encrypted, await lockArchive(body, password))
    const result = await run({ action: 'unlock', token: await locked(), password })
    assert.ok(result.error)
    assert.equal(result.archivePreview, undefined)
  }
  assert.deepEqual(items(), [])
})

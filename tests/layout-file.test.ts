import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import type { BrowserWindow } from 'electron'
import { defaultMapping } from '../src/device'
import { Engine } from '../src/main/engine'
import { Store } from '../src/main/store'
import { Vault } from '../src/main/vault'
import { decodeLayoutFile, handleLayoutFile } from '../src/main/layout-file'
import { layouts, readBook } from '../src/main/layouts'
import { saveAtomic, readBounded } from '../src/main/local-file'
import {
  choiceProblem,
  importRows,
  type LayoutFileCommand,
  type PortableLayout,
  type ImportChoice,
} from '../src/shared/layout-file'
import { layoutNameKey, nameProblem } from '../src/shared/layouts'

const first: PortableLayout = {
  name: '夜间聊天',
  mapping: defaultMapping.with(2, 'phrases').with(6, 'resume'),
  dial: 'room',
}
const second: PortableLayout = { name: '会话备份', mapping: [...defaultMapping], dial: 'person' }
const data = (entries: unknown[] = [first, second]) => ({
  format: 'su7-companion/key-layouts',
  version: 1,
  layouts: entries,
})
const bytes = (doc: unknown = data()) => Buffer.from(JSON.stringify(doc))
const choose = (index: number, name: string): ImportChoice => ({ index, name })
const choices = [choose(0, first.name), choose(1, second.name)]
const limit = 64 * 1024
function setup(t: TestContext) {
  mkdirSync('.tmp', { recursive: true })
  const dir = mkdtempSync(resolve('.tmp/layout-file-'))
  const file = join(dir, '方案 🐟.JSON')
  const store = new Store(join(dir, 'profile.sqlite'))
  const engine = new Engine(
    store,
    new Vault(dir, {
      isEncryptionAvailable: () => false,
      getSelectedStorageBackend: () => 'basic_text',
      encryptString: () => assert.fail(),
      decryptString: () => assert.fail(),
    }),
  )
  t.after(() => {
    engine.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const book = () => readBook(store)
  const save = (name: string) =>
    layouts(store, { op: 'layouts', action: 'save', name, revision: book().revision })
  type Picker = Parameters<typeof handleLayoutFile>[3]
  const picker: Picker = {
    showOpenDialog: async () => ({ canceled: false, filePaths: [file] }),
    showSaveDialog: async () => ({ canceled: false, filePath: file }),
  }
  const send = (c: LayoutFileCommand) => handleLayoutFile({} as BrowserWindow, engine, c, picker)
  const preview = (revision = book().revision) => send({ op: 'layoutFile', action: 'preview', revision })
  const output = (ids: string[], revision = book().revision) =>
    send({ op: 'layoutFile', action: 'export', revision, ids })
  async function stage(entries: PortableLayout[] = [first, second]) {
    writeFileSync(file, bytes(data(entries)))
    const revision = book().revision
    const result = await preview(revision)
    assert.equal(result.error, undefined)
    assert.ok(result.layoutPreview)
    assert.deepEqual(result.layoutPreview.entries, entries)
    const { token } = result.layoutPreview
    return {
      ...result.layoutPreview,
      revision,
      cancel: () => send({ op: 'layoutFile', action: 'cancel', token }),
      commit: (selection = choices) =>
        send({ op: 'layoutFile', action: 'import', token, revision, choices: selection }),
    }
  }
  return { book, save, file, dir, engine, store, send, picker, preview, output, stage }
}
test('只有勾选了旋钮选信的导出使用第二版，混合多套来回导入保留全部动作且不启用设备', async (t) => {
  const source = setup(t),
    target = setup(t)
  const mail: PortableLayout = {
    ...first,
    name: '收件',
    mapping: first.mapping.with(7, 'inbox').with(8, 'inbox'),
  }
  source.save(second.name)
  await source.engine.run({ op: 'map', mapping: mail.mapping, dial: mail.dial })
  const [regular, extra] = source.save(mail.name).items
  const original = target.book()
  assert.equal((await source.output([regular.id])).layoutCount, 1)
  assert.equal(readFileSync(source.file, 'utf8'), JSON.stringify(data([second]), null, 2) + '\n')
  for (const [ids, entries] of [
    [[extra.id], [mail]],
    [
      [extra.id, regular.id],
      [second, mail],
    ],
  ] as [string[], PortableLayout[]][]) {
    assert.equal((await source.output(ids)).layoutCount, entries.length)
    const encoded = readFileSync(source.file)
    assert.deepEqual(JSON.parse(encoded.toString()), { ...data(entries), version: 2 })
    assert.deepEqual(decodeLayoutFile(encoded), entries)
    assert.throws(() => decodeLayoutFile(bytes(data(entries))), /版本/)
    assert.doesNotMatch(
      encoded.toString(),
      /mailBindings|appliedMail|qq|wechat|telegram|draft|history|virtual|shortcut/i,
    )
    writeFileSync(target.file, encoded)
    const { layoutPreview } = await target.preview()
    assert.ok(layoutPreview)
    assert.deepEqual(layoutPreview.entries, entries)
    assert.deepEqual(target.book(), original)
    if (entries.length === 1)
      await target.send({ op: 'layoutFile', action: 'cancel', token: layoutPreview.token })
    else {
      const result = await target.send({
        op: 'layoutFile',
        action: 'import',
        token: layoutPreview.token,
        revision: original.revision,
        choices: entries.map((e, i) => choose(i, e.name)),
      })
      assert.equal(result.error, undefined)
      const after = target.book()
      assert.deepEqual(
        after.items.map(({ id, ...l }) => l),
        entries,
      )
      assert.deepEqual(after.current, original.current)
      assert.deepEqual(after.pinned, [])
      assert.equal(target.store.profile.virtual, false)
      assert.equal((await target.output(after.items.map((l) => l.id))).layoutCount, 2)
      assert.deepEqual(readFileSync(target.file), encoded)
    }
  }
})
test('选信方案拒绝版本伪装、附带个人内容、设备开关、额外动作或未知格式', async (t) => {
  const { file, preview, book } = setup(t)
  const before = book()
  const entry = { ...second, mapping: defaultMapping.with(7, 'inbox') }
  const two = { ...data([entry]), version: 2 }
  for (const doc of [
    data([entry]),
    { ...two, version: 3 },
    { ...two, version: '2' },
    { ...data(), version: 2 },
    { ...two, letters: [] },
    ...[
      { draft: '不能导入' },
      { mailBindings: entry.mapping },
      { enabled: true },
      { virtual: true },
      { mapping: entry.mapping.concat('inbox') },
      { mapping: ['send', ...entry.mapping.slice(1)] },
    ].map((change) => ({ ...two, layouts: [{ ...entry, ...change }] })),
  ]) {
    const raw = bytes(doc)
    assert.throws(() => decodeLayoutFile(raw))
    writeFileSync(file, raw)
    const result = await preview()
    assert.ok(result.error)
    assert.equal(result.layoutPreview, undefined)
    assert.deepEqual(book(), before)
  }
})
test('键位文件接受严格 UTF-8、可选 BOM 和恰好 64 KB 的 JSON，拒绝空白、无效编码与截断', () => {
  const ok = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), bytes()])
  assert.deepEqual(decodeLayoutFile(Buffer.concat([ok, Buffer.alloc(limit - ok.length, 32)])), [
    first,
    second,
  ])
  const bad = Buffer.concat([Buffer.from('{"name":"'), Buffer.from([0xc3, 0x28]), Buffer.from('"}')])
  for (const raw of [
    Buffer.alloc(0),
    Buffer.alloc(25, 32),
    bad,
    ok.subarray(0, ok.length - 1),
    Buffer.concat([ok, Buffer.alloc(limit, 32)]),
  ])
    assert.throws(() => decodeLayoutFile(raw))
})
test('文件类型、版本、条数和字段严格匹配，不兼容角色、会话、旧备份或额外选项', () => {
  for (const doc of [
    null,
    [],
    true,
    {},
    { ...data(), format: 'su7-companion.private-backup' },
    { ...data(), version: '1' },
    { ...data(), version: 2 },
    { ...data(), extra: true },
    data([]),
    data([null]),
    data(Array.from({ length: 17 }, (_, i) => ({ ...first, name: String(i) }))),
    data([{ ...first, virtual: true }]),
    data([{ ...first, id: 'abc' }]),
    data([{ name: '无旋钮', mapping: defaultMapping }]),
  ])
    assert.throws(() => decodeLayoutFile(bytes(doc)))
  assert.equal(
    decodeLayoutFile(bytes(data(Array.from({ length: 16 }, (_, i) => ({ ...first, name: String(i) })))))
      .length,
    16,
  )
})
test('名单拒绝预设名、空白、不可见字符和规范化后同名，保留中文与 24 个完整码点', () => {
  for (const name of [0, '', ' ', '编程', '\u2066标签', '\uD800', '\n测试', '🐟'.repeat(25), '\u2800'])
    assert.throws(() => decodeLayoutFile(bytes(data([{ ...first, name }]))), /名称/)
  const name = '🐟'.repeat(24)
  assert.equal(decodeLayoutFile(bytes(data([{ ...first, name: ' ' + name + ' ' }])))[0].name, name)
  assert.throws(
    () =>
      decodeLayoutFile(
        bytes(
          data([
            { ...first, name: 'Ａ  A' },
            { ...second, name: 'a　a' },
          ]),
        ),
      ),
    /重名/,
  )
})
test('仅识别九个合法动作及确定的旋钮范围，位置有误时提示文件中的方案序号', () => {
  for (const mapping of [
    null,
    'continue',
    [],
    defaultMapping.slice(0, 8),
    [...defaultMapping, 'stop'],
    defaultMapping.with(2, 'run' as never),
    defaultMapping.with(1, null as never),
    defaultMapping.with(1, {} as never),
  ])
    assert.throws(() => decodeLayoutFile(bytes(data([first, { ...second, mapping }]))), /第 2 套.*九键/)
  for (const dial of ['ROOM', '', false, null, {}])
    assert.throws(() => decodeLayoutFile(bytes(data([{ ...first, dial }]))), /旋钮/)
})
test('导出只取勾选方案，顺序按本机列表，不带内部标识、历史、账号与启用状态', async (t) => {
  const { save, engine, file, output, book, store } = setup(t)
  await engine.run({ op: 'virtual', value: true })
  save('第一套')
  await engine.run({ op: 'map', mapping: first.mapping, dial: first.dial })
  save('不应保留的内容')
  save('第三套')
  const before = book()
  const profile = structuredClone(store.profile)
  const [a, , c] = before.items
  const result = await output([c.id, a.id])
  assert.equal(result.error, undefined)
  assert.equal(result.layoutCount, 2)
  assert.equal(result.layoutPreview, undefined)
  assert.deepEqual(
    JSON.parse(readFileSync(file, 'utf8')),
    data([
      { ...second, name: a.name },
      { ...first, name: c.name },
    ]),
  )
  assert.deepEqual(book(), before)
  assert.deepEqual(store.profile, profile)
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600)
})
test('空勾选、重复、未知编号、已损坏和旧版本不会弹出保存框或接触目标文件', async (t) => {
  const { save, file, output, picker, store } = setup(t)
  const old = save('外出')
  const { id } = old.items[0]
  const b = save('周末')
  writeFileSync(file, 'keep')
  let called = 0
  picker.showSaveDialog = async () => {
    called++
    return { canceled: false, filePath: file }
  }
  assert.match((await output([id], old.revision)).error || '', /已变化/)
  for (const ids of [[], [id, id], ['missing'], [id, 'invalid'], Array(17).fill(id)])
    assert.ok((await output(ids)).error)
  store.run('UPDATE key_layouts SET config=? WHERE id=?', '{}', b.items[1].id)
  assert.ok((await output([b.items[1].id])).error)
  assert.equal(readFileSync(file, 'utf8'), 'keep')
  assert.equal(called, 0)
})
test('取消两种文件框后无读写和错误，路径不得来自渲染层、相对路径、目录或多项选择', async (t) => {
  const { file, dir, save, picker, send, output, preview, book } = setup(t)
  const before = save('第一套')
  const ids = before.items.map((item) => item.id)
  writeFileSync(file, bytes())
  picker.showOpenDialog = async () => ({ canceled: true, filePaths: [file] })
  picker.showSaveDialog = async () => ({ canceled: true, filePath: file })
  const canceled = await send({
    op: 'layoutFile',
    action: 'preview',
    revision: before.revision,
    path: file,
  } as LayoutFileCommand)
  assert.equal(canceled.layoutPreview, undefined)
  assert.equal(canceled.error, undefined)
  const saved = await output(ids)
  assert.equal(saved.error, undefined)
  assert.equal(saved.layoutCount, undefined)
  const folder = join(dir, '一个目录.json')
  mkdirSync(folder)
  for (const path of ['相对.json', join(dir, 'other.su7'), folder, '']) {
    picker.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
    picker.showSaveDialog = async () => ({ canceled: false, filePath: path })
    assert.ok((await preview()).error)
    assert.ok((await output(ids)).error)
  }
  picker.showOpenDialog = async () => ({ canceled: false, filePaths: [file, file] })
  assert.ok((await preview()).error)
  assert.deepEqual(book(), before)
  assert.deepEqual(readFileSync(file), bytes())
})
test('拒绝非普通文件，读取被删除或超限的文件时不在错误中暴露路径', async (t) => {
  const { file, dir, save, picker, output, preview } = setup(t)
  const before = save('我的方案')
  const missing = await preview()
  assert.ok(missing.error && !missing.error.includes(file))
  writeFileSync(file, Buffer.alloc(limit + 1))
  assert.match((await preview()).error || '', /64 KB/)
  writeFileSync(file, bytes())
  if (process.platform !== 'win32') {
    const link = join(dir, '别名.json')
    symlinkSync(file, link)
    picker.showOpenDialog = async () => ({ canceled: false, filePaths: [link] })
    picker.showSaveDialog = async () => ({ canceled: false, filePath: link })
    assert.ok((await preview()).error)
    assert.ok((await output([before.items[0].id])).error)
    assert.deepEqual(readFileSync(file), bytes())
  }
})
test('保存途中出错保留原文件，移除临时副本，可在相同位置重试并按上限读取', async (t) => {
  const { dir, file } = setup(t)
  writeFileSync(file, 'original')
  const before = readdirSync(dir)
  await assert.rejects(
    saveAtomic(file, 'will fail', () => {
      throw new Error('cancel')
    }),
    /cancel/,
  )
  assert.deepEqual(readdirSync(dir), before)
  assert.equal(readFileSync(file, 'utf8'), 'original')
  await saveAtomic(file, bytes())
  assert.deepEqual(await readBounded(file, bytes().length, new Error('exceeded')), bytes())
  await assert.rejects(readBounded(file, bytes().length - 1, new Error('exceeded')), /exceeded/)
  assert.deepEqual(readdirSync(dir), before)
})
test('文件选择期间只放行一个操作，选择后重新核对版本，任何变化都不会覆盖原文件', async (t) => {
  const { file, picker, save, preview, book, output, engine } = setup(t)
  const before = save('早上')
  const ids = before.items.map((x) => x.id)
  writeFileSync(file, bytes())
  picker.showOpenDialog = async () => {
    assert.match((await output(ids)).error || '', /正在处理/)
    save('白天')
    return { canceled: false, filePaths: [file] }
  }
  assert.match((await preview()).error || '', /已变化/)
  picker.showSaveDialog = async () => {
    assert.match((await preview()).error || '', /正在处理/)
    await engine.run({ op: 'dial', dial: 'room' })
    return { canceled: false, filePath: file }
  }
  assert.match((await output(ids)).error || '', /已变化/)
  assert.equal(book().items.length, 2)
  assert.deepEqual(readFileSync(file), bytes())
})
test('预览后删文件或改返回对象都不会改变已审阅内容，按文件顺序新增，不能再次提交', async (t) => {
  const { file, stage, book, engine, store } = setup(t)
  await engine.run({ op: 'map', mapping: defaultMapping.with(0, 'ask'), dial: 'room' })
  const before = book()
  const saved = structuredClone(store.profile)
  const preview = await stage()
  preview.entries[0].mapping.fill('none')
  preview.entries[1].dial = 'room'
  rmSync(file)
  const result = await preview.commit([choose(1, '另一份'), choose(0, '  晚间  ')])
  assert.equal(result.layoutCount, 2)
  assert.deepEqual(
    result.layouts?.items.map(({ id, ...item }) => item),
    [
      { ...first, name: '晚间' },
      { ...second, name: '另一份' },
    ],
  )
  assert.deepEqual(result.layouts?.current, before.current)
  assert.deepEqual(result.layouts?.previous, before.previous)
  assert.deepEqual(store.profile, saved)
  assert.match((await preview.commit()).error || '', /失效/)
  assert.equal(book().items.length, 2)
})
test('取消、覆盖预览、错用资料目录、伪造版本和令牌或超过 15 分钟都不可写入', async (t) => {
  const a = setup(t),
    b = setup(t)
  const before = a.book()
  const firstPreview = await a.stage()
  const next = await a.stage()
  const action = {
    op: 'layoutFile',
    action: 'import',
    choices,
    token: next.token,
    revision: next.revision,
  } as const
  assert.match((await firstPreview.commit()).error || '', /失效/)
  await firstPreview.cancel()
  for (const out of [
    await b.send(action),
    await a.send({ ...action, revision: 'fake' }),
    await a.send({ ...action, token: 'fake' }),
  ])
    assert.match(out.error || '', /失效/)
  await next.cancel()
  assert.match((await next.commit()).error || '', /失效/)
  const timed = await a.stage()
  const future = Date.now() + 15 * 60 * 1000
  t.mock.method(Date, 'now', () => future)
  const expired = await timed.commit()
  assert.match(expired.error || '', /失效/)
  assert.equal(expired.layoutRefresh, true)
  t.mock.restoreAll()
  assert.match((await timed.commit()).error || '', /失效/)
  assert.deepEqual(a.book(), before)
  assert.deepEqual(b.book(), before)
})
test('导入不能指定有效范围外的序号、重复条目、额外动作或不合法的名称', async (t) => {
  const { book, stage, save } = setup(t)
  const before = save('现有')
  const { commit } = await stage()
  for (const invalid of [
    null,
    [],
    [null],
    [choose(-1, 'a')],
    [choose(0.5, 'a')],
    [choose(2, 'b')],
    [{ index: '0', name: 'a' }],
    [{ index: 1, name: 7 }],
    [choose(0, 'a'), choose(0, 'b')],
    [{ ...choices[0], mapping: defaultMapping }],
    [choose(1, '默认')],
    [choose(0, ' '), choices[1]],
    [choose(0, '现有')],
    [choose(1, 'a A'), choose(0, 'Ａ  a')],
    [choose(1, '\u202e不可见')],
    [choose(1, '排'.repeat(25))],
  ]) {
    assert.ok((await commit(invalid as ImportChoice[])).error)
    assert.deepEqual(book(), before)
  }
  assert.equal((await commit([choices[1]])).layoutCount, 1)
})
test('第二项写入失败回滚整批，旧方案、恢复点与界面状态原样保留，修复后可原样重试', async (t) => {
  const { store, book, engine, save, stage } = setup(t)
  await engine.run({ op: 'dial', dial: 'room' })
  const before = save('原有')
  const snapshot = structuredClone(store.profile)
  const { commit } = await stage()
  store.db.exec(
    "CREATE TEMP TRIGGER break_import BEFORE INSERT ON key_layouts WHEN NEW.name='会话备份' BEGIN SELECT RAISE(ABORT,'simulated failure'); END",
  )
  const r = await commit()
  assert.match(r.error || '', /未新增/)
  assert.equal(r.layouts, undefined)
  assert.equal(r.layoutCount, undefined)
  assert.deepEqual(book(), before)
  assert.deepEqual(store.profile, snapshot)
  store.db.exec('DROP TRIGGER break_import')
  assert.equal((await commit()).layoutCount, 2)
  assert.equal(book().items.length, 3)
  assert.deepEqual(store.all('PRAGMA foreign_key_check'), [])
})
test('提交前再次检查版本，外部改名或修改旋钮不会被旧预览覆盖', async (t) => {
  const { store, book, save, stage, engine } = setup(t)
  const old = save('原有')
  const a = await stage()
  const renamed = layouts(store, {
    op: 'layouts',
    action: 'rename',
    id: old.items[0].id,
    name: '后改',
    revision: old.revision,
  })
  const failure = await a.commit()
  assert.match(failure.error || '', /已变化/)
  assert.equal(failure.layoutRefresh, true)
  assert.deepEqual(book(), renamed)
  const b = await stage()
  await engine.run({ op: 'dial', dial: 'room' })
  const changed = book()
  assert.match((await b.commit()).error || '', /已变化/)
  assert.deepEqual(book(), changed)
})
test('容量计算包含隔离条目，预览允许只读检查，勾选超限时一项也不插入', async (t) => {
  const { store, book, save, stage } = setup(t)
  const old = save('损坏项')
  store.run('UPDATE key_layouts SET config=? WHERE id=?', '{}', old.items[0].id)
  for (let i = 1; i < 15; i++) save('本机' + i)
  const before = book()
  assert.equal(before.damaged.length, 1)
  const { commit } = await stage()
  assert.match((await commit()).error || '', /16 套/)
  assert.match((await commit([choose(1, '损坏项')])).error || '', /同名/)
  assert.deepEqual(book(), before)
  assert.equal((await commit([choices[1]])).layoutCount, 1)
  const full = book()
  assert.match((await (await stage()).commit([choices[0]])).error || '', /16 套/)
  assert.deepEqual(book(), full)
})
test('四类冲突使用本机同名方案作比较，键位相同但旋钮不同属于新方案，损坏项目也占名', (t) => {
  const { save, store, book } = setup(t)
  save('本机')
  const b = save('隔离')
  store.run('UPDATE key_layouts SET config=? WHERE id=?', 'bad', b.items[1].id)
  const current = book()
  const rows = importRows(current, [
    { ...first, name: '本机' },
    { ...second, name: '本机' },
    second,
    { ...second, dial: 'room', name: '不同旋钮' },
    { ...first, name: '隔离' },
  ])
  assert.deepEqual(
    rows.map((r) => r.kind),
    ['name', 'same', 'keys', 'new', 'name'],
  )
  assert.equal(rows[0].reference, current.items[0])
  assert.equal(rows[2].match, '本机')
  assert.equal(rows[3].reference, current.current)
  assert.equal(rows[4].reference, current.current)
  assert.equal(rows[4].name, '隔离（2）')
})
test('重名后缀避让完整文件、已有副本和其他建议名，截取 24 个码点不拆分表情', (t) => {
  const { save, book } = setup(t)
  const long = '🐟'.repeat(24)
  const prefix = '🐟'.repeat(21)
  save(long)
  save(prefix + '(2)')
  save(prefix + '原本')
  const entries = [
    { ...first, name: long },
    { ...first, name: prefix + '（3）' },
    { ...first, name: prefix + '原本' },
  ]
  const rows = importRows(book(), entries)
  assert.deepEqual(
    rows.map((r) => r.name),
    [prefix + '（4）', prefix + '（3）', prefix + '（5）'],
  )
  for (const row of rows) assert.equal(nameProblem(row.name, book().items), undefined)
  const group = [choose(0, 'A  ✓'), choose(1, 'Ａ ✓')]
  assert.equal(layoutNameKey(group[0].name), layoutNameKey(group[1].name))
  assert.match(choiceProblem(group[0], [], group) || '', /重名/)
  assert.equal(choiceProblem(group[0], [], [group[0]]), undefined)
})

test('两份资料交替迁移 48 轮，选项乱序也按文件顺序新增，保留旧副本、不同键位与恢复点', async (t) => {
  const a = setup(t)
  const b = setup(t)
  const names = [
    '夜间聊天',
    '夜间聊天（2）',
    'A 键位',
    '🐟'.repeat(24),
    '🐟'.repeat(21) + '(2)',
    '早晨的草稿',
    '常用语与续聊',
    '键位 · 调试',
  ]
  for (const current of [a, b]) {
    for (const [index, name] of names.entries()) {
      const mapping = defaultMapping.with(index, current === a ? 'phrases' : 'resume')
      const change = await current.engine.run({
        op: 'map',
        mapping,
        dial: index % 2 === 0 ? 'person' : 'room',
      })
      assert.equal(change.error, undefined)
      current.save(current === b && index === 2 ? 'ａ　键位' : name)
    }
  }
  assert.notDeepEqual(a.book().current, b.book().current)
  const originals = [a.book(), b.book()]
  let seed = 20261216
  const pick = (n: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return Math.floor((seed / 2 ** 32) * n)
  }
  let total = 0
  for (let round = 0; round < 48; round++) {
    const [source, target] = round % 2 ? [b, a] : [a, b]
    // Keep the eight starting layouts in both libraries. Make room only by
    // removing some previously imported copies from the disposable target.
    let before = target.book()
    const slots = 1 + pick(8)
    while (before.items.length + slots > 16) {
      const item = before.items[8 + pick(before.items.length - 8)]
      before = layouts(target.store, {
        op: 'layouts',
        action: 'delete',
        id: item.id,
        revision: before.revision,
      })
    }
    const original = source.book()
    const subset = original.items.filter((_, i) => i === round % 8 || pick(4) > 0)
    const ids = subset.map((row) => row.id).reverse()
    const exported = await source.output(ids)
    assert.equal(exported.layoutCount, ids.length)
    target.picker.showOpenDialog = async () => ({ canceled: false, filePaths: [source.file] })
    const { layoutPreview } = await target.preview()
    assert.ok(layoutPreview)
    const { entries, token } = layoutPreview
    assert.deepEqual(
      entries,
      subset.map(({ id, ...row }) => row),
    )
    const rows = importRows(before, entries)
    const selected = rows
      .map(({ name }, index) => choose(index, name))
      .filter(({ index }) => !index || pick(3) > 0)
      .slice(0, slots)
    const result = await target.send({
      op: 'layoutFile',
      action: 'import',
      revision: before.revision,
      token,
      choices: selected.toReversed(),
    })
    assert.equal(result.error, undefined)
    assert.equal(result.layoutCount, selected.length)
    total += selected.length
    const after = target.book()
    assert.deepEqual(result.layouts, after)
    assert.deepEqual(source.book(), original)
    assert.deepEqual(after.items.slice(0, before.items.length), before.items)
    const added = after.items.slice(before.items.length)
    assert.deepEqual(
      added.map(({ id, ...item }) => item),
      selected.map(({ name, index }) => ({ ...entries[index], name })),
    )
    assert.equal(new Set(after.items.map((row) => layoutNameKey(row.name))).size, after.items.length)
    assert.ok(after.items.length <= 16 && !after.damaged.length)
    assert.equal((await target.output(added.map((item) => item.id))).layoutCount, selected.length)
    assert.deepEqual(
      decodeLayoutFile(readFileSync(target.file)),
      added.map(({ id, ...item }) => item),
    )
    for (const [i, lib] of [a, b].entries()) {
      assert.deepEqual(lib.book().current, originals[i].current)
      assert.deepEqual(lib.book().previous, originals[i].previous)
    }
  }
  assert.ok(total > 100)
  t.diagnostic('双向迁移新增并复验 ' + total + ' 套方案')
})

test('固定顺序与导出顺序独立，导出字段没有入口，导入不会自动固定或替换本机入口', async (t) => {
  const a = setup(t),
    b = setup(t)
  await a.engine.run({ op: 'map', mapping: first.mapping, dial: first.dial })
  a.save(first.name)
  await a.engine.run({ op: 'map', mapping: second.mapping, dial: second.dial })
  const source = a.save(second.name)
  const ids = source.items.map((item) => item.id)
  for (const id of ids.toReversed())
    layouts(a.store, { op: 'layouts', action: 'pin', id, revision: a.book().revision })
  const before = a.book()
  assert.deepEqual(before.pinned, ids.toReversed())
  assert.equal((await a.output(before.pinned)).layoutCount, 2)
  assert.deepEqual(JSON.parse(readFileSync(a.file, 'utf8')), data())
  assert.deepEqual(a.book(), before)
  const temp = b.save('目标端原有')
  const local = layouts(b.store, {
    op: 'layouts',
    action: 'pin',
    id: temp.items[0].id,
    revision: temp.revision,
  })
  b.picker.showOpenDialog = async () => ({ canceled: false, filePaths: [a.file] })
  const { layoutPreview } = await b.preview()
  assert.ok(layoutPreview)
  const result = await b.send({
    op: 'layoutFile',
    action: 'import',
    token: layoutPreview.token,
    revision: local.revision,
    choices,
  })
  assert.equal(result.layoutCount, 2)
  assert.deepEqual(result.layouts?.pinned, local.pinned)
  assert.deepEqual(
    result.layouts?.items.slice(1).map(({ id, ...row }) => row),
    [first, second],
  )
  assert.throws(() => decodeLayoutFile(bytes({ ...data(), pinned: ids })))
  assert.throws(() => decodeLayoutFile(bytes(data([{ ...first, pin: true }]))))
})

test('核对文件期间改动固定项会让旧确认失效，已选本机文件和新顺序保持不变', async (t) => {
  const { store, save, book, file, stage, output } = setup(t)
  save('左侧')
  const initial = save('右侧')
  const { commit } = await stage()
  const next = layouts(store, {
    op: 'layouts',
    action: 'pin',
    revision: initial.revision,
    id: initial.items[1].id,
  })
  assert.equal((await commit()).layoutRefresh, true)
  assert.equal((await output([initial.items[0].id], initial.revision)).layoutRefresh, true)
  assert.deepEqual(book(), next)
  assert.deepEqual(readFileSync(file), bytes())
})

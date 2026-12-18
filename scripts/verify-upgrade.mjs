// Archived v0.1 through v0.25 -> current development build (or --packaged), then back and forward.
// Both versions run the real UI. Only the HTTP endpoint below may receive test messages.
import { binaryFor } from './artifacts.ts'
import { electron } from './quiet-electron.mjs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import {
  accessSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { inputFixture } from './input-fixture.mjs'
import { values } from './mix-fixture.mjs'

const flags = new Set(process.argv.slice(2))
const packaged = flags.has('--packaged')
const startFlags = process.argv.slice(2).filter((arg) => arg !== '--packaged')
assert.ok(
  flags.size === process.argv.length - 2 &&
    startFlags.length <= 1 &&
    startFlags.every((flag) => /^--from-v(?:[2-9]|1[0-9]|2[0-5])$/.test(flag)),
  '用法 node scripts/verify-upgrade.mjs [--from-v2 至 --from-v25] [--packaged]',
)
const start = startFlags.length ? Number(startFlags[0].slice('--from-v'.length)) : 1
const oldVersion = '0.' + start + '.0'
const checkMapping = start >= 13
const checkLayouts = start >= 14
const hadLayouts = start >= 15
const hadFiles = start >= 16
const hadPins = start >= 17
const hadMail = start >= 24
const hasResume = start >= 12
const hasPhrases = start >= 11
const fromV8 = start >= 8
const fromV7 = start >= 7
const hasReceipts = start >= 5
const hasSource = start >= 4
const hasPrivacy = start >= 3
const hasBackup = start >= 2
assert.ok(['darwin', 'win32'].includes(process.platform))
const root = resolve(import.meta.dirname, '..')
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const oldPath = join(root, 'release', hasBackup ? oldVersion : '', binaryFor(oldVersion))
const newPath = packaged ? join(root, 'release', version, binaryFor(version)) : undefined
accessSync(oldPath)
accessSync(newPath ?? join(root, 'dist', 'main.cjs'))
const scratch = join(root, '.tmp')
mkdirSync(scratch, { recursive: true })
const dir = mkdtempSync(join(realpathSync(scratch), 'upgrade-'))
assert.equal(dirname(realpathSync(dir)), realpathSync(scratch))
assert.deepEqual(readdirSync(dir), [])
const privateFile = join(dir, hasPrivacy ? oldVersion + '-private.su7' : 'v2-private.json')
const layoutFile = join(dir, 'keys.json')
const password = randomUUID() + '🐟'
const imageFile = join(dir, 'avatar.png')
const primary = join(dir, 'profile')
const restored = join(dir, 'import')
mkdirSync(primary)
mkdirSync(restored)
const requests = []
const issues = []
const server = createServer(async (req, res) => {
  if (req.method !== 'POST' || req.url !== '/v1/chat/completions' || req.headers.authorization) {
    issues.push('出现非预期 HTTP 请求')
    res.writeHead(400).end()
    return
  }
  let body = ''
  req.setEncoding('utf8')
  for await (const chunk of req) body += chunk
  requests.push(JSON.parse(body))
  const content = '本地模拟回复 ' + requests.length
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  res.end('data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\ndata: [DONE]\n\n')
})
const alias = '叫我 桥影'
const first = hasSource
  ? '我喜欢乌龙茶。平时叫我桥影。'
  : hasBackup
    ? '我喜欢乌龙茶。'
    : '这是一段升级前的测试对话。'
const second = '请继续上次的话题。'
const model = 'migration-local'
let baseUrl

async function session(version, executablePath, verify, profile = primary) {
  const dbFile = join(profile, 'companion.sqlite')
  const app = await electron.launch({
    executablePath,
    cwd: root,
    args: [
      '--user-data-dir=' + profile,
      '--disable-background-networking',
      ...(executablePath ? [] : ['.']),
    ],
    env: {
      PATH: process.env.PATH,
      HOME: dir,
      USERPROFILE: dir,
      TMPDIR: dir,
      TEMP: dir,
      TMP: dir,
      APPDATA: dir,
      LOCALAPPDATA: dir,
      SU7_TEST_DIR: profile,
      ...(process.platform === 'win32'
        ? { SystemRoot: process.env.SystemRoot, ComSpec: process.env.ComSpec }
        : {}),
    },
    timeout: 15000,
  })
  try {
    // Refuse to read any profile data or operate the UI until identity and location match.
    const info = await app.evaluate(({ app }) => ({
      version: app.getVersion(),
      packaged: app.isPackaged,
      userData: app.getPath('userData'),
    }))
    assert.equal(info.userData, profile)
    assert.equal(info.packaged, !!executablePath)
    assert.equal(info.version, version)
    const page = await app.firstWindow({ timeout: 10000 })
    page.setDefaultTimeout(8000)
    page.on('pageerror', (e) => issues.push(e.message))
    page.on('request', (r) => {
      if (!/^(file|data):/.test(r.url())) issues.push('渲染层访问了外部资源')
    })
    await page.locator('.composer textarea').waitFor()
    assert.equal(realpathSync(dbFile), dbFile)
    if (hasBackup) {
      await app.evaluate(
        ({ dialog }, files) => {
          dialog.showSaveDialog = async (_, opts) => ({
            canceled: false,
            filePath: opts.title === '导出键位方案' ? files.layoutFile : files.privateFile,
          })
          dialog.showOpenDialog = async (_, opts) => ({
            canceled: false,
            filePaths: [
              opts.title === '导入键位方案'
                ? files.layoutFile
                : opts.filters[0].extensions.includes('json')
                  ? files.privateFile
                  : files.imageFile,
            ],
          })
        },
        { privateFile, imageFile, layoutFile },
      )
    }
    const execute = async (command) => {
      const r = await page.evaluate((c) => window.companion.run(c), command)
      assert.equal(r.error, undefined)
      return r
    }
    const run = async (command) => (await execute(command)).state
    await verify(page, run, execute)
  } finally {
    await app.close()
  }
  if (hasPrivacy) assert.ok(!readFileSync(dbFile).includes(password), '测试密码不应进入数据库')
  const db = new DatabaseSync(dbFile, { readOnly: true })
  try {
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
    assert.equal(db.prepare('SELECT COUNT(*) n FROM keyed').get().n, 0)
    if (hasSource) {
      const links = db
        .prepare(
          `SELECT l.content, l.role, m.text, r.person
        FROM memory_source src JOIN memories m ON src.id=m.id
        JOIN lines l ON src.line=l.id JOIN rooms r ON l.room=r.id AND r.person=m.person`,
        )
        .all()
      assert.equal(links.length, 1)
      assert.equal(links[0].role, 'user')
      assert.equal(links[0].content, first)
      assert.equal(links[0].text, alias)
      assert.equal(links[0].person, profile === restored ? recovered.person : before.person)
    }
    return db
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all()
      .map((t) => t.name)
  } finally {
    db.close()
  }
}

let before, after, pinned, archiveBytes, recovered
const alternate = 'migration-spare'
const legacyKeys = ['ask', 'stop', 'new', 'next', 'confirm', 'prev', 'memory', 'none', 'none']
const listKeys = [...legacyKeys]
listKeys[0] = 'phrases'
listKeys[6] = 'resume'
const nameOfLayout = '迁移专用-本机键位'
let storedLayout, oldBook, originalFile
let pinnedItems = []
const expectedLayouts = () => [...(oldBook?.items || []), storedLayout]
const fallbackKeys = legacyKeys.map((key, index) => (index === 0 || index === 6 ? 'none' : key))

// Exercise a K01 replacement explicitly. A legacy fallback to the default
// mapping would otherwise turn this shortcut back into Continue. Use the
// already migrated throwaway profile, with both the real old and new clients.
async function mailRoundTrip() {
  const mapping = ['inbox', 'stop', 'resume', 'prev', 'confirm', 'next', 'phrases', 'inbox', 'none']
  const previous = mapping.with(7, 'none').with(8, 'inbox')
  const shown = hadMail ? mapping : mapping.map((a) => (a === 'inbox' ? 'none' : a))
  const old = start >= 14 ? shown : shown.map((a) => (a === 'resume' || a === 'phrases' ? 'none' : a))
  let saved,
    profile,
    id,
    newName = '迁移专用-旋钮选信'
  await session(version, newPath, async (page, run, execute) => {
    await run({ op: 'virtual', value: true })
    await run({ op: 'map', mapping: previous, dial: 'room' })
    profile = await run({ op: 'map', mapping, dial: 'room' })
    const { layouts } = await execute({ op: 'layouts', action: 'list' })
    saved = (await execute({ op: 'layouts', action: 'save', name: newName, revision: layouts.revision }))
      .layouts
    id = saved.items.at(-1).id
    assert.deepEqual(saved.previous, { mapping: previous, dial: 'room' })
    if (hadFiles) {
      await execute({ op: 'layoutFile', action: 'export', revision: saved.revision, ids: [id] })
      assert.deepEqual(JSON.parse(readFileSync(layoutFile, 'utf8')), {
        format: 'su7-companion/key-layouts',
        version: 2,
        layouts: [{ name: newName, mapping, dial: 'room' }],
      })
    }
  })
  await session(oldVersion, oldPath, async (page, run, execute) => {
    const state = await run({ op: 'read' })
    assert.deepEqual(state.mapping, old)
    assert.equal(state.mapping[0], hadMail ? 'inbox' : 'none')
    assert.equal(state.mapping[7], hadMail ? 'inbox' : 'none')
    assert.equal(state.virtual, true)
    assert.equal(state.dial, 'room')
    assert.equal(state.lines.length, profile.lines.length)
    if (checkMapping)
      await verifyKeys(
        page,
        state,
        old,
        hadLayouts,
        hadPins ? saved.pinned.map((id) => saved.items.find((l) => l.id === id).name) : [],
      )
    if (hadLayouts) {
      const { layouts } = await execute({ op: 'layouts', action: 'list' })
      assert.deepEqual(layouts.current, { mapping: shown, dial: 'room' })
      assert.deepEqual(layouts.previous, hadMail ? { mapping: previous, dial: 'room' } : layouts.current)
      assert.deepEqual(layouts.items.at(-1), { id, name: newName, mapping: shown, dial: 'room' })
      if (hadFiles) {
        const result = await page.evaluate(
          (revision) => window.companion.run({ op: 'layoutFile', action: 'preview', revision }),
          layouts.revision,
        )
        if (hadMail) {
          assert.equal(result.error, undefined)
          assert.deepEqual(result.layoutPreview.entries, [{ name: newName, mapping, dial: 'room' }])
          await execute({ op: 'layoutFile', action: 'cancel', token: result.layoutPreview.token })
        } else {
          assert.match(result.error, /版本/)
          assert.equal(result.layoutPreview, undefined)
        }
        assert.deepEqual((await execute({ op: 'layouts', action: 'list' })).layouts, layouts)
      }
      newName = '迁移专用-旧版更名选信'
      const renamed = await execute({
        op: 'layouts',
        action: 'rename',
        id,
        name: newName,
        revision: layouts.revision,
      })
      assert.equal(renamed.layouts.items.at(-1).name, newName)
    }
    // Trigger a real write, not just a read on the old version.
    assert.equal((await run({ op: 'limit', limit: 8 })).limit, 8)
  })
  await session(version, newPath, async (page, run, execute) => {
    const { layouts, state } = await execute({ op: 'layouts', action: 'list' })
    assert.deepEqual(state.mapping, mapping)
    assert.equal(state.limit, 8)
    assert.deepEqual(state.lines, profile.lines)
    assert.deepEqual(layouts, {
      ...saved,
      revision: layouts.revision,
      items: saved.items.with(-1, { id, name: newName, mapping, dial: 'room' }),
    })
    const restore = async (revision) =>
      (await execute({ op: 'layouts', action: 'switch', source: { type: 'previous' }, revision })).layouts
    const switched = await restore(layouts.revision)
    assert.deepEqual(switched.current, layouts.previous)
    assert.deepEqual(await restore(switched.revision), layouts)
    const draft = page.locator('.composer textarea')
    await draft.fill('旧版往返后只选信')
    await page.locator('.navfoot button').filter({ hasText: 'SU7 设备' }).click()
    const keys = page.locator('.su7-device .keys button')
    for (const i of [0, 7]) {
      assert.equal(await keys.nth(i).getAttribute('data-action'), 'inbox')
      await keys.nth(i).click()
      await page.locator('dialog.mail-dial').getByText('暂无待办来信').waitFor()
      await page.keyboard.press('Escape')
      await page.locator('dialog[open]').waitFor({ state: 'hidden' })
    }
    assert.equal(await draft.inputValue(), '旧版往返后只选信')
    assert.deepEqual((await run({ op: 'read' })).lines, profile.lines)
  })
  assert.equal(requests.length, 2)
  if (hadMail) {
    console.log(
      '通过 · v' +
        oldVersion +
        ' 与洄语往返保留 K01、K08 选信和 K09 恢复点，第二版键位文件可预览，旧版改名后两键仍可打开来信',
    )
    return
  }
  console.log(
    '通过 · 旋钮选信在 v' +
      oldVersion +
      ' 的 K01、K08 留空，旧版保存偏好后新版保留方案、恢复点和草稿，两键各打开一次空清单' +
      (hadFiles ? '，旧版拒绝第二版文件且改名保留动作' : hadLayouts ? '，旧版改名保留动作' : ''),
  )
}

async function verifyInputAfterUpgrade(page) {
  const q = (s) => page.locator(s)
  const t = inputFixture({
    page,
    q,
    visible: (el) => el.waitFor({ state: 'visible' }),
    click: (name) => page.getByRole('button', { name, exact: true }).click(),
  })
  const before = await t.state()
  const book = await t.book()
  const draft = await t.draft().inputValue()
  const db = new DatabaseSync(join(primary, 'companion.sqlite'), { readOnly: true })
  try {
    const read = db.prepare('PRAGMA data_version')
    const old = read.get().data_version
    await t.panel()
    await t.enter()
    assert.deepEqual(
      await t.root.locator('.check-spot strong').allTextContents(),
      values(book.current).slice(0, 9),
    )
    await t.root.getByRole('button', { name: '逐项核对' }).click()
    await page.keyboard.press('2')
    await t.root.getByText('提示「K01」，收到「K02」。请重试。').waitFor()
    await t.progress(0)
    for (const k of ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'ArrowLeft', '0', 'ArrowRight'])
      await page.keyboard.press(k)
    await t.progress(12)
    await t.exit()
    await t.enter()
    await t.progress(0)
    await t.exit()
    await page.getByTitle('关闭面板', { exact: true }).click()
    await q('aside').waitFor({ state: 'hidden' })
    assert.equal(await t.draft().inputValue(), draft)
    assert.deepEqual(await t.state(), before)
    assert.deepEqual(await t.book(), book)
    assert.equal(read.get().data_version, old)
    console.log(
      '通过 · v' +
        oldVersion +
        ' 升级后输入检查显示原键位，错位不放行，核对 12 项并退出重开，零提交且原设置、恢复点和资料不变',
    )
  } finally {
    db.close()
  }
}

// Inspect the actual controls without executing a mapped action. An unknown action in
// v0.13 would invalidate the entire map and could cause K01 to send "继续" instead.
async function verifyKeys(page, state, expected, modern = false, shortcuts = []) {
  assert.deepEqual(state.mapping, expected)
  assert.equal(state.dial, 'room')
  assert.equal(state.virtual, true)
  await page.locator('.navfoot button').filter({ hasText: 'SU7 设备' }).click()
  const panel = page.locator('aside .su7-device')
  assert.equal(await panel.getByLabel('旋钮预选范围').inputValue(), 'room')
  assert.equal(await panel.locator('.layout-tools').count(), modern ? 1 : 0)
  if (modern) await panel.locator('.layout-tools button:enabled').first().waitFor()
  assert.deepEqual(await panel.locator('.layout-pins .layout-pin-name').allTextContents(), shortcuts)
  const buttons = panel.locator('.keys button')
  assert.deepEqual(
    await buttons.evaluateAll((keys) => keys.map((key) => [key.dataset.action, key.disabled])),
    expected.map((key) => [key, key === 'none']),
  )
  await page.getByTitle('关闭面板', { exact: true }).click()
}

// Open the new, read-only view both before and after a legacy client
// deletes and re-creates a layout with the same name but different keys.
async function verifyComparison(page, execute, book, changed) {
  const click = (name) => page.getByRole('button', { name, exact: true }).click()
  await page.locator('.navfoot button').filter({ hasText: 'SU7 设备' }).click()
  if (changed) {
    await click('我的方案')
    await click('对比方案')
  } else await click('对比固定方案')
  const names = (changed ? book.items : pinnedItems).map((item) => item.name)
  await page.locator('.layout-compare-maps').waitFor()
  const labels = () => page.locator('.layout-compare-names strong').allTextContents()
  assert.deepEqual(await labels(), names)
  await click('交换左右')
  assert.deepEqual(await labels(), names.toReversed())
  await click('只看差异')
  const rows = page.locator('.layout-compare-rows tbody tr')
  if (changed) {
    assert.deepEqual(await rows.locator('th,td').allTextContents(), ['K04', '快速提问', '下一项'])
    await click('返回我的方案')
    await page.locator('.layout-pin-manager').waitFor()
    await page.keyboard.press('Escape')
  } else {
    await page.locator('.layout-compare-rows p').waitFor()
    assert.equal(await rows.count(), 0)
    await click('返回设备面板')
  }
  await page.locator('dialog[open]').waitFor({ state: 'hidden' })
  await page.getByTitle('关闭面板', { exact: true }).click()
  assert.deepEqual((await execute({ op: 'layouts', action: 'list' })).layouts, book)
}

async function saveMix(page, execute, book) {
  const name = '跨版本组合'
  const [a, b] = book.items
  const click = (name) => page.getByRole('button', { name, exact: true }).click()
  await page.locator('.navfoot button').filter({ hasText: 'SU7 设备' }).click()
  await click('我的方案')
  await click('对比方案')
  await click('组合新方案')
  await page.getByLabel('方案名称', { exact: true }).fill(name)
  assert.deepEqual(await page.locator('.mix-sources strong').allTextContents(), [a.name, b.name])
  await page.locator('.mix-rows [data-position="3"] [data-source=B]').click()
  await page.locator('.mix-pad button').nth(8).click()
  await page.locator('.copy-options').getByText('聊天常用语', { exact: true }).click()
  await click('核对组合')
  assert.deepEqual(await page.locator('.mix-table tbody tr[data-source=B] th').allTextContents(), ['K04'])
  assert.deepEqual(await page.locator('.mix-table tbody tr[data-source=custom] th').allTextContents(), [
    'K09',
  ])
  await click('试按')
  await page.locator('dialog.layout-practice[open]').waitFor()
  await page.keyboard.press('9')
  assert.equal(await page.locator('.practice-menu small').innerText(), '聊天常用语')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('0')
  assert.equal(await page.locator('.practice-card strong').innerText(), '拆成三个步骤')
  await click('返回编辑器')
  assert.deepEqual((await execute({ op: 'layouts', action: 'list' })).layouts, book)
  await click('保存方案')
  await page.getByRole('button', { name: '对比 B', exact: true }).waitFor()
  const { layouts } = await execute({ op: 'layouts', action: 'list' })
  const item = {
    id: layouts.items.at(-1).id,
    name,
    mapping: a.mapping.with(3, b.mapping[3]).with(8, 'phrases'),
    dial: a.dial,
  }
  assert.ok(!book.items.some((row) => row.id === item.id))
  assert.deepEqual(layouts, { ...book, revision: layouts.revision, items: [...book.items, item] })
  await page.keyboard.press('Escape')
  await page.getByTitle('关闭面板', { exact: true }).click()
  return layouts
}

async function saveFromPreset(page, execute, book) {
  const name = '跨版本代码复查'
  const click = (name) => page.getByRole('button', { name, exact: true }).click()
  await page.locator('.navfoot button').filter({ hasText: 'SU7 设备' }).click()
  await click('我的方案')
  await click('从编程新建')
  await page.getByLabel('方案名称', { exact: true }).fill(name)
  await page.locator('.copy-pad button').nth(6).click()
  await page.locator('.copy-options').getByText('续聊清单', { exact: true }).click()
  await page.locator('.copy-pad button').nth(9).click()
  await page.locator('.copy-dials').getByText('选择角色', { exact: true }).click()
  await click('查看差异')
  assert.deepEqual(await page.locator('.copy-review tbody th').allTextContents(), ['K07', '旋钮'])
  await click('保存方案')
  await page.locator('.layout-copy-compare').waitFor()
  const { layouts } = await execute({ op: 'layouts', action: 'list' })
  const item = {
    id: layouts.items.at(-1).id,
    name,
    mapping: ['continue', 'stop', 'ask', 'prev', 'confirm', 'next', 'resume', 'none', 'none'],
    dial: 'person',
  }
  assert.ok(!book.items.some((row) => row.id === item.id))
  assert.deepEqual(layouts, { ...book, revision: layouts.revision, items: [...book.items, item] })
  await page.keyboard.press('Escape')
  await page.getByTitle('关闭面板', { exact: true }).click()
  return layouts
}

async function saveEditedCopy(page, execute, book) {
  const name = '跨版本独立副本'
  const source = book.items[0]
  const click = (name) => page.getByRole('button', { name, exact: true }).click()
  await page.locator('.navfoot button').filter({ hasText: 'SU7 设备' }).click()
  await click('我的方案')
  await page
    .getByRole('group', { name: source.name, exact: true })
    .getByText('复制', { exact: true })
    .click()
  await page.getByLabel('副本名称', { exact: true }).fill(name)
  await page.locator('.copy-pad button').nth(2).click()
  await page.locator('.copy-options').getByText('聊天常用语', { exact: true }).click()
  await page.locator('.copy-pad button').nth(9).click()
  await page.locator('.copy-dials').getByText('选择角色', { exact: true }).click()
  await click('保存副本')
  await page.locator('.layout-copy-compare').waitFor()
  const { layouts } = await execute({ op: 'layouts', action: 'list' })
  const item = {
    id: layouts.items.at(-1).id,
    name,
    mapping: source.mapping.with(2, 'phrases'),
    dial: 'person',
  }
  assert.ok(!book.items.some((row) => row.id === item.id))
  assert.deepEqual(layouts, { ...book, revision: layouts.revision, items: [...book.items, item] })
  await page.keyboard.press('Escape')
  await page.getByTitle('关闭面板', { exact: true }).click()
  return layouts
}

async function prepareBackup(page, run, execute) {
  const { person, memories } = await run({ op: 'read' })
  await run({
    op: 'memory',
    person,
    id: memories[0].id,
    text: alias,
    category: '称呼',
    pinned: true,
    enabled: true,
  })
  await run({
    op: 'bond',
    person,
    action: 'settings',
    patch: {
      warmth: 5,
      detail: 1,
      relationship: '老朋友',
      maxRecall: 2,
      selective: true,
    },
  })
  await run({ op: 'virtual', value: true })
  await run({ op: 'map', mapping: legacyKeys, dial: 'room' })
  if (hadLayouts) {
    const { layouts } = await execute({ op: 'layouts', action: 'list' })
    oldBook = (
      await execute({
        op: 'layouts',
        action: 'save',
        revision: layouts.revision,
        name: '迁移专用-旧键',
        ...(hadPins ? { pin: true } : {}),
      })
    ).layouts
    assert.equal(oldBook.items.length, 1)
    if (hadPins) assert.deepEqual(oldBook.pinned, [oldBook.items[0].id])
    assert.deepEqual(oldBook.items[0].mapping, legacyKeys)
    assert.equal(oldBook.previous.dial, 'person')
    if (hadFiles) {
      const oldExport = await execute({
        op: 'layoutFile',
        action: 'export',
        revision: oldBook.revision,
        ids: [oldBook.items[0].id],
      })
      assert.equal(oldExport.layoutCount, 1)
      originalFile = readFileSync(layoutFile)
    }
  }
  // Synthetic pixels and a real v0.2 plaintext or v0.3+ encrypted export. The test host supplies file paths.
  const png = await page.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = c.height = 16
    c.getContext('2d').fillRect(0, 0, 16, 16)
    return c.toDataURL().split(',')[1]
  })
  writeFileSync(imageFile, Buffer.from(png, 'base64'))
  await run({ op: 'archive', person, action: 'photo', slot: 'avatar' })
  if (hasPrivacy) {
    const state = await run({ op: 'reviewAll', value: true })
    await run({ op: 'pin', id: state.room, value: true })
  }
  const output = hasPrivacy ? { action: 'protect', password } : { action: 'backup' }
  const snapshot = await run({ op: 'archive', person, ...output })
  archiveBytes = readFileSync(privateFile)
  assert.ok(!archiveBytes.includes(baseUrl) && !archiveBytes.includes(model))
  assert.equal(snapshot.bond.settings.warmth, 5)
  assert.equal(snapshot.bond.settings.detail, 1)
  assert.equal(snapshot.bond.candidates.length, 1)
  if (hasPrivacy) {
    assert.equal(snapshot.rooms[0].pinned, 1)
    assert.equal(snapshot.reviewAll, true)
    assert.ok(archiveBytes.subarray(0, 8).equals(Buffer.from('SU7LOCK\x01')))
    for (const secret of [first, alias, password]) assert.ok(!archiveBytes.includes(secret))
    return snapshot
  }
  const plain = JSON.parse(archiveBytes.toString())
  assert.equal(plain.format, 'su7-companion.private-backup')
  assert.equal(plain.version, 1)
  assert.equal(plain.messages.length, 2)
  assert.equal(plain.memories[0].pinned, true)
  assert.equal(plain.candidates.length, 1)
  assert.deepEqual(plain.settings, snapshot.bond.settings)
  assert.equal(plain.candidates[0].text, snapshot.bond.candidates[0].text)
  assert.equal(plain.card.prompt, snapshot.people.find((p) => p.id === person).prompt)
  assert.match(plain.appearance.avatarUrl, /^data:image\/png;base64,/)
  return snapshot
}
function checkSource(state) {
  const [line] = state.lines
  assert.equal(line.content, first)
  assert.equal(line.role, 'user')
  const room = state.rooms.find((r) => r.id === state.room)
  assert.deepEqual(state.memories[0].source, {
    line: line.id,
    room: state.room,
    title: room.title,
    mode: state.mode,
    time: line.time,
    role: line.role,
  })
}
async function viewSource(page, state) {
  await page.getByTitle('长期记忆', { exact: true }).click()
  await page.locator('.memory').filter({ hasText: alias }).getByText('查看原文', { exact: true }).click()
  await page
    .locator('article.found#line-' + state.lines[0].id + ' .body')
    .filter({ hasText: first })
    .waitFor()
}
function preferences(state) {
  if (hasSource) checkSource(state)
  for (const [key, value] of Object.entries(before.bond.settings))
    assert.deepEqual(state.bond.settings[key], value, key)
  assert.equal(state.bond.candidates[0].text, before.bond.candidates[0].text)
  assert.equal(state.bond.candidates[0].line, state.lines[0].id)
  assert.equal(state.memories[0].pinned, true)
  assert.equal(state.memories[0].category, '称呼')
  assert.match(state.appearances[state.person].avatarUrl, /^data:image\/png;base64,/)
  assert.equal(state.shortcut, false)
}
async function importBackup(page, run, execute) {
  const initial = await run({ op: 'read' })
  const command = { op: 'archive', person: initial.person }
  const result = await execute({ ...command, action: 'preview' })
  assert.deepEqual(result.state.people, initial.people)
  let preview = result.archivePreview
  if (hasPrivacy) {
    assert.equal(preview.locked, true)
    assert.deepEqual(Object.keys(preview).sort(), ['locked', 'token'])
    const unlock = { ...command, action: 'unlock', token: preview.token }
    const failed = await page.evaluate((c) => window.companion.run(c), {
      ...unlock,
      password: randomUUID(),
    })
    assert.ok(failed.error && !failed.archivePreview)
    assert.deepEqual((await run({ op: 'read' })).people, initial.people)
    const opened = await execute({ ...unlock, password })
    assert.deepEqual(opened.state.people, initial.people)
    preview = opened.archivePreview
    assert.ok(!preview.locked && preview.token !== unlock.token)
  }
  assert.equal(preview.messages, 2)
  assert.equal(preview.avatar, true)
  assert.equal(preview.memories, 1)
  assert.equal(preview.candidates, 1)
  const imported = await run({ ...command, action: 'restore', token: preview.token })
  assert.equal(imported.people.length, initial.people.length + 1)
  assert.ok(!initial.people.some((p) => p.id === imported.person))
  assert.notEqual(imported.person, before.person)
  assert.notEqual(imported.room, before.room)
  assert.equal(imported.service, 'demo')
  assert.equal(imported.services.length, 1)
  const source = before.people.find((p) => p.id === before.person)
  assert.equal(imported.people.find((p) => p.id === imported.person).prompt, source.prompt)
  assert.equal(imported.reviewAll, initial.reviewAll)
  assert.ok(!imported.lines.some((line) => before.lines.some((old) => old.id === line.id)))
  assert.deepEqual(
    imported.lines.map((l) => l.content),
    [first, '本地模拟回复 1'],
  )
  assert.deepEqual(
    imported.lines.map((l) => l.recorded),
    [0, 0],
  )
  assert.equal(imported.memories[0].text, alias)
  if (hasSource) {
    assert.notEqual(imported.memories[0].id, before.memories[0].id)
    assert.notEqual(imported.memories[0].source.line, before.memories[0].source.line)
    assert.notEqual(imported.memories[0].source.room, before.memories[0].source.room)
  }
  preferences(imported)
  assert.ok(archiveBytes.equals(readFileSync(privateFile)), '原始备份内容不应被改动')
  recovered = imported
}
async function reopenRestored(page, run, execute) {
  const { layouts } = await execute({ op: 'layouts', action: 'list' })
  assert.deepEqual(layouts.items, [])
  assert.deepEqual(layouts.pinned, [])
  assert.equal(layouts.previous, undefined)
  const state = await run({ op: 'read' })
  for (const field of [
    'people',
    'person',
    'room',
    'rooms',
    'lines',
    'memories',
    'appearances',
    'services',
    'service',
    'reviewAll',
  ])
    assert.deepEqual(state[field], recovered[field], field)
  preferences(state)
  assert.equal(await page.locator('.mine').count(), 1)
  if (hasSource) await viewSource(page, state)
  assert.ok(archiveBytes.equals(readFileSync(privateFile)))
}
function continuity(state, original, mapping = original.mapping) {
  // Compare v0.3's room metadata and v0.5's follow flag with pre-migration defaults.
  const rooms = (s) =>
    s.rooms.map((room) => ({ pinned: 0, parent: null, source: null, origin: null, follow: 0, ...room }))
  assert.deepEqual(rooms(state), rooms(original), 'rooms')
  // Old applications do not expose v0.5 receipt indicators. Check those on both new starts.
  const messages = (s) => s.lines.map(({ recorded, ...line }) => line)
  assert.deepEqual(messages(state), messages(original), 'lines')
  assert.deepEqual(state.mapping, mapping, 'mapping')
  for (const field of [
    'person',
    'service',
    'room',
    'mode',
    'virtual',
    'dial',
    'limit',
    'people',
    'needsConsent',
  ])
    assert.deepEqual(state[field], original[field], field)
  const service = state.services.find((item) => item.id === original.service)
  assert.equal(service.model, model)
  assert.equal(service.baseUrl, baseUrl)
  assert.equal(service.keyState, 'none')
  assert.equal(state.memories.length, 1)
  assert.equal(state.memories[0].id, original.memories[0].id)
  assert.equal(state.memories[0].text, alias)
  assert.equal(state.memories[0].enabled, true)
  if (hasBackup) {
    preferences(state)
    assert.deepEqual(service.models, [model, alternate])
    assert.deepEqual(state.appearances, original.appearances)
  }
}

async function checkLists(execute, state, phrases, revision) {
  assert.ok(!JSON.stringify(state).includes('迁移专用-'))
  if (revision) {
    const marks = (await execute({ op: 'resume', person: state.person, action: 'list' })).resume.saved
    assert.equal(marks.length, 1)
    assert.equal(marks[0].note, '迁移专用-便签')
    assert.equal(marks[0].line, state.lines[0].id)
    assert.equal(marks[0].room, state.room)
    assert.equal(marks[0].revision, revision)
  }
  for (const scope of Object.keys(phrases)) {
    const r = await execute({ op: 'phrases', person: state.person, scope, action: 'list' })
    assert.deepEqual(r.phrases, phrases[scope])
  }
}

try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  baseUrl = 'http://127.0.0.1:' + server.address().port + '/v1'
  const originalPhrases = { chat: [], reply: [] }
  let revision
  const oldTables = await session(oldVersion, oldPath, async (page, run, execute) => {
    const initial = await run({ op: 'read' })
    assert.equal(initial.lines.length, 0)
    assert.equal(initial.services.length, 1)
    assert.equal(initial.memories.length, 0)
    await page.locator('.model').click()
    await page.getByText('添加模型服务', { exact: true }).click()
    await page.getByLabel('服务名称').fill('升级测试服务')
    await page.getByLabel('Base URL').fill(baseUrl)
    await page.getByLabel('模型 ID', { exact: true }).fill(model)
    if (hasBackup) {
      await page.locator('.model-options summary').click()
      await page.getByLabel('其他模型 ID').fill(alternate)
      assert.equal(await page.getByLabel('其他模型 ID').inputValue(), alternate, '旧版模型候选输入')
    }
    await page.getByText('保存并使用', { exact: true }).click()
    await page.locator('.model').getByText(model).waitFor()
    await page.locator('.composer textarea').fill(first)
    await page.getByTitle('发送', { exact: true }).click()
    await page.getByText('带入上下文发送', { exact: true }).click()
    await page.locator('.theirs .body').getByText('本地模拟回复 1', { exact: true }).waitFor()
    await page.locator('.mine').getByText('记住', { exact: true }).click()
    await page.locator('aside textarea').fill(alias)
    await page.getByText('保存记忆', { exact: true }).click()
    await page.locator('.memory .raw').filter({ hasText: alias }).waitFor()
    await run({ op: 'limit', limit: 4 })
    if (hasPhrases) {
      for (const scope of ['chat', 'reply']) {
        const result = await execute({
          op: 'phrases',
          person: initial.person,
          scope,
          action: 'save',
          title: '上版留存',
          text: '迁移专用-旧-' + scope,
          pinned: false,
        })
        assert.equal(result.phrases.length, 1)
        originalPhrases[scope] = result.phrases
      }
    }
    before = hasBackup ? await prepareBackup(page, run, execute) : await run({ op: 'dial', dial: 'room' })
    if (hasBackup) {
      const service = before.services.find((item) => item.id === before.service)
      assert.deepEqual(service?.models, [model, alternate], '升级前的模型候选')
    }
    assert.equal(before.needsConsent, hasPrivacy)
    assert.equal(before.lines.length, 2)
    assert.equal(before.lines[1].status, 'done')
    if (hasResume) {
      const result = await execute({
        op: 'resume',
        action: 'save',
        person: before.person,
        room: before.room,
        line: before.lines[0].id,
        note: '迁移专用-旧便签',
      })
      assert.equal(result.resume.saved.length, 1)
      revision = result.resume.saved[0].revision
      assert.ok(revision)
    }
    if (hasSource) checkSource(before)
  })
  assert.equal(oldTables.includes('memory_meta'), hasBackup)
  assert.equal(oldTables.includes('room_pin'), hasPrivacy)
  assert.equal(oldTables.includes('memory_source'), hasSource)
  assert.equal(oldTables.includes('turn_use'), hasReceipts)
  assert.equal(requests.length, 1)
  console.log('通过 · v' + oldVersion + ' 打包版在全新临时目录保存免密服务、连续会话、记忆与偏好')
  const snips = {}
  assert.equal(oldTables.includes('phrases'), hasPhrases)
  assert.equal(oldTables.includes('resume_marks'), hasResume)
  assert.equal(oldTables.includes('key_layouts'), hadLayouts)
  assert.equal(oldTables.includes('key_layout_pins'), hadPins)
  const upgradedTables = await session(version, newPath, async (page, run, execute) => {
    const upgraded = await run({ op: 'read' })
    continuity(upgraded, before)
    await verifyInputAfterUpgrade(page)
    if (checkMapping) {
      await verifyKeys(page, upgraded, legacyKeys, true, hadPins ? [oldBook.items[0].name] : [])
      const { layouts } = await execute({ op: 'layouts', action: 'list' })
      if (hadLayouts) {
        assert.deepEqual(
          layouts,
          hadPins ? oldBook : { ...oldBook, revision: layouts.revision, pinned: [] },
        )
        const command = { op: 'layoutFile', revision: layouts.revision }
        if (hadFiles) {
          const { layoutPreview } = await execute({ ...command, action: 'preview' })
          const { id, ...existing } = oldBook.items[0]
          assert.deepEqual(layoutPreview.entries, [existing])
          await execute({ op: 'layoutFile', action: 'cancel', token: layoutPreview.token })
        }
        const exported = await execute({ ...command, action: 'export', ids: [layouts.items[0].id] })
        assert.equal(exported.layoutCount, 1)
        if (hadFiles) assert.deepEqual(readFileSync(layoutFile), originalFile)
        const { layoutPreview } = await execute({ ...command, action: 'preview' })
        const { id, ...original } = layouts.items[0]
        assert.deepEqual(layoutPreview.entries, [original])
        const imported = await execute({
          ...command,
          action: 'import',
          token: layoutPreview.token,
          choices: [{ index: 0, name: nameOfLayout }],
        })
        storedLayout = imported.layouts.items[1]
        assert.notEqual(storedLayout.id, id)
        assert.deepEqual(storedLayout, { ...original, name: nameOfLayout, id: storedLayout.id })
        assert.deepEqual(imported.layouts.items, expectedLayouts())
        assert.deepEqual(imported.layouts.current, layouts.current)
        assert.deepEqual(imported.layouts.previous, layouts.previous)
        assert.deepEqual(imported.layouts.pinned, oldBook.pinned ?? [])
        let staged = imported.layouts
        for (const item of staged.items.filter((row) => !staged.pinned.includes(row.id)))
          staged = (
            await execute({
              op: 'layouts',
              action: 'pin',
              id: item.id,
              revision: staged.revision,
            })
          ).layouts
        staged = (await execute({ op: 'layouts', action: 'swapPins', revision: staged.revision })).layouts
        pinnedItems = expectedLayouts().toReversed()
        assert.deepEqual(
          staged.pinned,
          pinnedItems.map((item) => item.id),
        )
        assert.deepEqual(staged.previous, oldBook.previous)
        assert.deepEqual(staged.current, oldBook.current)
        assert.ok(archiveBytes.equals(readFileSync(privateFile)))
      } else {
        assert.deepEqual(layouts.items, [])
        assert.equal(layouts.previous, undefined)
      }
      if (checkLayouts && !hadLayouts) {
        const saved = await execute({
          op: 'layouts',
          action: 'save',
          name: nameOfLayout,
          revision: layouts.revision,
        })
        storedLayout = saved.layouts.items[0]
        assert.deepEqual(storedLayout.mapping, legacyKeys)
        assert.equal(storedLayout.dial, 'room')
      }
      const mapped = await run({ op: 'map', mapping: listKeys })
      assert.deepEqual(mapped.mapping, listKeys)
      assert.equal(mapped.dial, 'room')
    }
    const prior = (await execute({ op: 'resume', action: 'list', person: upgraded.person })).resume.saved
    assert.equal(prior.length, Number(hasResume))
    if (hasResume) {
      assert.equal(prior[0].note, '迁移专用-旧便签')
      assert.equal(prior[0].line, upgraded.lines[0].id)
      assert.equal(prior[0].room, upgraded.room)
      assert.equal(prior[0].revision, revision)
    }
    const mark = await execute({
      op: 'resume',
      person: upgraded.person,
      room: upgraded.room,
      action: prior.length ? 'revise' : 'save',
      revision: prior[0]?.revision,
      line: upgraded.lines[0].id,
      note: '迁移专用-便签',
    })
    assert.equal(mark.resume.saved.length, 1)
    assert.ok(mark.resume.saved[0].revision)
    assert.notEqual(mark.resume.saved[0].revision, revision)
    revision = mark.resume.saved[0].revision
    for (const scope of ['chat', 'reply']) {
      const cmd = { op: 'phrases', person: upgraded.person, scope }
      assert.deepEqual((await execute({ ...cmd, action: 'list' })).phrases, originalPhrases[scope])
      const saved = await execute({
        ...cmd,
        action: 'save',
        pinned: true,
        title: '本机短语',
        text: '迁移专用-' + scope,
      })
      assert.equal(saved.phrases.length, originalPhrases[scope].length + 1)
      snips[scope] = saved.phrases
    }
    assert.equal(upgraded.rooms[0].pinned, Number(hasPrivacy))
    assert.equal(upgraded.rooms[0].follow, 0)
    assert.deepEqual(
      upgraded.lines.map((line) => line.recorded),
      [0, Number(hasReceipts)],
    )
    if (hasReceipts) {
      const oldReply = page.locator('article.theirs').first()
      await oldReply.getByText('本轮带入', { exact: true }).click()
      await page
        .locator('dialog[aria-label="本轮带入"]')
        .getByText('这次没有带入长期记忆。', { exact: true })
        .waitFor()
      await page.getByRole('button', { name: '关闭记录', exact: true }).click()
    }
    assert.equal(upgraded.rooms[0].origin, null)
    assert.equal(upgraded.reviewAll, hasPrivacy)
    assert.equal(upgraded.memories[0].category, '称呼')
    assert.equal(upgraded.memories[0].pinned, hasBackup)
    assert.equal(upgraded.bond.conversations, 1)
    assert.equal(upgraded.shortcut, false)
    if (!hasBackup) assert.deepEqual(upgraded.appearances, {})
    assert.deepEqual(
      upgraded.services.find((item) => item.id === before.service).models,
      hasBackup ? [model, alternate] : [model],
    )
    assert.equal(requests.length, 1)
    await page.getByTitle('长期记忆', { exact: true }).click()
    await page.locator('aside').getByText(alias, { exact: true }).waitFor()
    await page.getByTitle('关闭面板', { exact: true }).click()
    if (hasPrivacy) await page.locator('.room [aria-label=已置顶]').waitFor()
    await page.locator('.composer textarea').fill(second)
    await page.getByTitle('发送', { exact: true }).click()
    if (hasPrivacy) {
      const confirm = page.getByRole('button', { name: '带入上下文发送', exact: true })
      await confirm.waitFor()
      assert.equal(requests.length, 1)
      await page.getByRole('button', { name: '取消', exact: true }).click()
      assert.equal(await page.locator('.composer textarea').inputValue(), second)
      assert.equal(requests.length, 1)
      await page.getByTitle('发送', { exact: true }).click()
      await confirm.click()
    }
    await page
      .locator('article.theirs[data-status=done]')
      .last()
      .getByText('本地模拟回复 2', { exact: true })
      .waitFor()
    assert.equal(requests.length, 2)
    assert.equal(requests[1].model, model)
    const messages = requests[1].messages
    assert.ok(messages[0].content.includes(alias))
    if (hasBackup) assert.match(messages[0].content, /温暖俏皮/)
    assert.deepEqual(
      messages.slice(1).map((m) => m.content),
      [first, '本地模拟回复 1', second],
    )
    const memory = upgraded.memories[0]
    after = await run({
      op: 'memory',
      person: upgraded.person,
      id: memory.id,
      text: alias,
      category: '称呼',
      pinned: true,
      enabled: true,
    })
    assert.equal(after.memories[0].pinned, true)
    assert.equal(after.lines.length, 4)
    pinned = await run({ op: 'pin', id: upgraded.room, value: true })
    assert.equal(pinned.rooms[0].pinned, 1)
    if (fromV7) {
      assert.ok(!pinned.bond.settings.nameOnDemand && !pinned.bond.settings.pinOnDemand)
      await run({
        op: 'bond',
        action: 'settings',
        person: pinned.person,
        patch: { nameOnDemand: true, pinOnDemand: true },
      })
    }
  })
  for (const table of [
    'memory_meta',
    'memory_source',
    'turn_use',
    'copied',
    'appearance',
    'bond_settings',
    'recall_options',
    'retry_minimal',
    'alternatives',
    'room_pin',
    'room_path',
    'phrases',
    'resume_marks',
    'key_layouts',
    'key_history',
    'key_layout_pins',
  ])
    assert.ok(upgradedTables.includes(table))
  console.log(
    '通过 · v' +
      version +
      ' ' +
      (packaged ? '打包版' : '开发版') +
      ' 原目录读取，实际 HTTP 请求带入原记忆与问答，新回复和置顶记忆已保存',
  )
  await session(oldVersion, oldPath, async (page, run, execute) => {
    const state = await run({ op: 'read' })
    const oldKeys = start === 13 ? fallbackKeys : after.mapping
    continuity(state, after, oldKeys)
    if (checkMapping)
      await verifyKeys(
        page,
        state,
        oldKeys,
        hadLayouts,
        hadPins ? pinnedItems.map((item) => item.name) : [],
      )
    if (checkLayouts) assert.ok(!JSON.stringify(state).includes(nameOfLayout))
    if (hadLayouts) {
      const { layouts } = await execute({ op: 'layouts', action: 'list' })
      if (hadPins)
        assert.deepEqual(
          layouts.pinned,
          pinnedItems.map((item) => item.id),
        )
      else assert.ok(!('pinned' in layouts))
      assert.deepEqual(layouts.items, expectedLayouts())
      assert.deepEqual(layouts.previous, { mapping: legacyKeys, dial: 'room' })
    }
    await checkLists(execute, state, hasPhrases ? snips : {}, hasResume ? revision : undefined)
    if (hasPrivacy) assert.equal(state.reviewAll, true)
    if (fromV8) {
      assert.equal(state.bond.settings.nameOnDemand, true)
      assert.equal(state.bond.settings.pinOnDemand, true)
    }
    assert.equal(await page.locator('.mine').count(), 2)
    assert.equal(state.memories[0].pinned, hasBackup ? true : undefined)
  })
  await session(version, newPath, async (page, run, execute) => {
    const state = await run({ op: 'read' })
    continuity(state, pinned)
    if (checkMapping)
      await verifyKeys(
        page,
        state,
        listKeys,
        true,
        pinnedItems.map((item) => item.name),
      )
    if (checkLayouts) {
      const { layouts } = await execute({ op: 'layouts', action: 'list' })
      assert.deepEqual(layouts.items, expectedLayouts())
      assert.deepEqual(
        layouts.pinned,
        pinnedItems.map((item) => item.id),
      )
      assert.deepEqual(layouts.previous, { mapping: legacyKeys, dial: 'room' })
      if (hadLayouts) await verifyComparison(page, execute, layouts, false)
      const old = await execute({
        op: 'layouts',
        action: 'switch',
        source: { type: 'saved', id: storedLayout.id },
        revision: layouts.revision,
      })
      assert.deepEqual(old.state.mapping, legacyKeys)
      const again = await execute({
        op: 'layouts',
        action: 'switch',
        source: { type: 'previous' },
        revision: old.layouts.revision,
      })
      assert.deepEqual(again.state.mapping, listKeys)
      assert.deepEqual(again.layouts, layouts)
    }
    await checkLists(execute, state, snips, revision)
    assert.ok(!JSON.stringify(requests).includes('迁移专用-'))
    assert.equal(state.services.find((m) => m.id === state.service)?.sharedRooms, 1)
    if (fromV7) {
      assert.equal(state.bond.settings.nameOnDemand, true)
      assert.equal(state.bond.settings.pinOnDemand, true)
    }
    assert.deepEqual(
      state.lines.map((line) => line.recorded),
      [0, Number(hasReceipts), 0, 1],
    )
    assert.equal(state.reviewAll, hasPrivacy)
    assert.equal(state.needsConsent, hasPrivacy)
    assert.equal(state.rooms[0].pinned, 1)
    assert.equal(state.memories[0].pinned, true)
    assert.equal(state.bond.conversations, 2)
    if (hasSource) await viewSource(page, state)
  })
  assert.equal(requests.length, 2)
  if (checkLayouts) {
    const edited = legacyKeys.with(3, 'ask')
    let modified = expectedLayouts()
    let withCopy
    await session(oldVersion, oldPath, async (page, run, execute) => {
      const changed = await run({ op: 'map', mapping: edited, dial: 'room' })
      assert.deepEqual(changed.mapping, edited)
      if (hadLayouts) {
        let { layouts } = await execute({ op: 'layouts', action: 'list' })
        for (const edit of [
          { action: 'rename', id: oldBook.items[0].id, name: '迁移专用-旧版改名' },
          { action: 'delete', id: storedLayout.id },
          { action: 'save', name: nameOfLayout },
        ])
          layouts = (await execute({ op: 'layouts', revision: layouts.revision, ...edit })).layouts
        modified = layouts.items
        assert.equal(modified[0].id, oldBook.items[0].id)
        assert.notEqual(modified[1].id, storedLayout.id)
        assert.deepEqual(modified[1].mapping, edited)
      }
    })
    await session(version, newPath, async (page, run, execute) => {
      const { layouts, state } = await execute({ op: 'layouts', action: 'list' })
      assert.deepEqual(state.mapping, edited)
      assert.deepEqual(layouts.previous, hadLayouts ? { mapping: listKeys, dial: 'room' } : undefined)
      assert.deepEqual(layouts.items, modified)
      assert.deepEqual(layouts.pinned, hadLayouts ? [modified[0].id] : [])
      await verifyKeys(page, state, edited, true, hadLayouts ? [modified[0].name] : [])
      if (hadLayouts) await verifyComparison(page, execute, layouts, true)
      assert.deepEqual(state.lines, pinned.lines)
      if (hadLayouts) {
        const withMix = await saveMix(page, execute, layouts)
        const withTemplate = await saveFromPreset(page, execute, withMix)
        withCopy = await saveEditedCopy(page, execute, withTemplate)
      }
    })
    if (hadLayouts) {
      const copy = withCopy.items.at(-1)
      const template = withCopy.items.at(-2)
      const mix = withCopy.items.at(-3)
      const mixName = '旧版已改名的组合'
      const templateName = '旧版已改名的代码复查'
      const ids = [mix.id, template.id, copy.id]
      const name = '旧版已改名的副本'
      let file
      await session(oldVersion, oldPath, async (page, run, execute) => {
        const { layouts } = await execute({ op: 'layouts', action: 'list' })
        for (const field of ['items', 'current', 'previous'])
          assert.deepEqual(layouts[field], withCopy[field])
        if (hadPins) assert.deepEqual(layouts.pinned, withCopy.pinned)
        const changedMix = (
          await execute({
            op: 'layouts',
            action: 'rename',
            id: mix.id,
            name: mixName,
            revision: layouts.revision,
          })
        ).layouts
        assert.deepEqual(changedMix.items.at(-3), { ...mix, name: mixName })
        const edited = (
          await execute({
            op: 'layouts',
            action: 'rename',
            id: template.id,
            name: templateName,
            revision: changedMix.revision,
          })
        ).layouts
        assert.deepEqual(edited.items.at(-2), { ...template, name: templateName })
        const renamed = (
          await execute({ op: 'layouts', action: 'rename', id: copy.id, name, revision: edited.revision })
        ).layouts
        assert.deepEqual(renamed.items.at(-1), { ...copy, name })
        if (hadFiles) {
          await execute({ op: 'layoutFile', action: 'export', revision: renamed.revision, ids })
          file = readFileSync(layoutFile)
          assert.deepEqual(JSON.parse(file.toString()).layouts, [
            { name: mixName, mapping: mix.mapping, dial: mix.dial },
            { name: templateName, mapping: template.mapping, dial: template.dial },
            { name, mapping: copy.mapping, dial: copy.dial },
          ])
        }
      })
      await session(version, newPath, async (page, run, execute) => {
        const { layouts, state } = await execute({ op: 'layouts', action: 'list' })
        assert.deepEqual(layouts, {
          ...withCopy,
          revision: layouts.revision,
          items: withCopy.items
            .with(-3, { ...mix, name: mixName })
            .with(-2, { ...template, name: templateName })
            .with(-1, { ...copy, name }),
        })
        assert.deepEqual(state.lines, pinned.lines)
        if (hadFiles) {
          await execute({ op: 'layoutFile', action: 'export', revision: layouts.revision, ids })
          assert.deepEqual(readFileSync(layoutFile), file)
        }
        assert.ok(archiveBytes.equals(readFileSync(privateFile)))
      })
      console.log(
        '通过 · v' +
          oldVersion +
          ' 读取并改名新版编辑副本、从编程新建的方案与组合方案，保存前试按不改库，原件、键位、固定顺序、恢复点和问答完整' +
          (hadFiles ? '，两版导出逐字节相同' : ''),
      )
    }
    console.log(
      hadLayouts
        ? '通过 · v' +
            oldVersion +
            ' 往返保留两个固定位置和恢复点。旧版改名后同步更新，删除重建的同名副本没有接管固定位置。只读对比由完全相同变为仅 K04 不同'
        : '通过 · v0.14 可回读清单按键，升级后命名方案可切换和恢复。旧版再次改键后保留新键位、清除失效恢复点',
    )
  } else if (checkMapping)
    console.log(
      '通过 · 旧自定义键位和旋钮保留，v0.13 回读时 K01、K07 留空，新版重启恢复聊天常用语和续聊清单',
    )
  if (hasBackup) {
    await session(version, newPath, importBackup, restored)
    if (hasPrivacy) await session(version, newPath, reopenRestored, restored)
    assert.equal(requests.length, 2)
    console.log(
      hasPrivacy
        ? '通过 · v' +
            oldVersion +
            ' 逐次确认、置顶保留，独立资料目录拒绝错误密码，用正确密码解锁并恢复原始加密备份'
        : '通过 · v0.2 原始明文备份在另一全新资料目录中预览、恢复，记忆、图片、偏好和历史完整，没有迁入模型服务',
    )
  }
  if (hasSource)
    console.log('通过 · 旧版记忆关联原消息，升降级后来源完整，恢复后使用新 ID 并能从记忆跳回原文')
  await mailRoundTrip()
  assert.deepEqual(issues, [])
  console.log('通过 · 旧版重新读取、新版再次启动、两组常用语和会话置顶保留、SQLite 完整性与外键检查')
} finally {
  server.close()
  server.closeAllConnections()
  rmSync(dir, { recursive: true, force: true })
}

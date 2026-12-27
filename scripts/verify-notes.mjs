// Uses only the public UI and read-only state snapshots from an isolated profile.
// Run after building the application. No service credentials or external endpoints.
import { launchProfile } from './test-profile.mjs'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'

mkdirSync('.tmp', { recursive: true })
const dir = mkdtempSync(resolve('.tmp/notes-ui-'))
const errors = []
let app, page
const q = (selector) => page.locator(selector)
const named = (label) => page.getByRole('button', { name: label, exact: true })
const title = (label) => page.getByTitle(label, { exact: true })
async function toggle(name, checked) {
  // Wait for the persisted state to arrive from the main process.
  await page.getByRole('checkbox', { name, exact: true, checked: !checked }).click()
  await visible(page.getByRole('checkbox', { name, exact: true, checked }))
}
const visible = (element) => element.waitFor({ state: 'visible' })
const snapshot = () => page.evaluate(async () => (await window.companion.run({ op: 'read' })).state)
const open = async () => {
  await title('长期记忆').click()
  await visible(q('.bond'))
}
const close = async () => {
  await title('关闭面板').click()
  await q('.bond').waitFor({ state: 'hidden' })
}
const mem = (text) => q('.bond .memory').filter({ hasText: text })
async function launch() {
  app = await launchProfile(dir)
  page = await app.firstWindow({ timeout: 10_000 })
  page.setDefaultTimeout(7500)
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('request', (r) => {
    if (!r.url().startsWith('file:')) errors.push('unexpected network access')
  })
  await visible(q('.composer textarea'))
  assert.equal((await snapshot()).service, 'demo')
}
// Use Chromium's in-memory File objects. Never open a native picker.
const panel = () => q('dialog[aria-label="导入记忆笔记"]')
const click = (label) => named(label).click()
const upload = async (...files) => {
  await panel()
    .locator('input[type=file]')
    .setInputFiles(
      files.map(([name, content]) => ({ name, mimeType: 'text/markdown', buffer: Buffer.from(content) })),
    )
}
const choose = (i) => panel().getByLabel('选择第 ' + i + ' 条')
async function shot(label, width = 1100, height = 760) {
  await app.evaluate(
    ({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h),
    [width, height],
  )
  await page.waitForFunction((w) => innerWidth === w, width)
  assert.deepEqual(
    await panel().evaluate((el) =>
      [el, ...el.querySelectorAll('.row,.note-scroll')]
        .filter(
          (e) => e.scrollWidth > e.clientWidth + 1 || (e === el && e.scrollHeight > e.clientHeight + 1),
        )
        .map((e) => e.className),
    ),
    [],
  )
  if (process.env.SU7_SHOTS) await q('.toast').waitFor({ state: 'hidden' })
  if (process.env.SU7_SHOTS) await page.screenshot({ path: '.tmp/notes-' + label + '.png', scale: 'css' })
}
const start = async () => {
  await click('导入笔记')
  await visible(panel())
}
const accept = async (n) => {
  await click('确认导入 ' + n + ' 条')
  await visible(
    panel()
      .getByRole('status')
      .filter({ hasText: '已导入 ' + n + ' 条' }),
  )
}

// Use a clean second role. Read the dates from the actual preview and the
// restarted list, not just the parser's result or the local update timestamp.
async function verifyDates() {
  const expected = []
  const cases = [
    ['Codex', 'MEMORY.md', '', ''],
    ['Claude Code', 'MEMORY.md', '---\ndate: 2026-06-10\n---\n', '2026-06-10'],
    ['OpenClaw', '2026-06-09.md', '', '2026-06-09'],
  ]
  const labels = ['周四试茶', '画画', '我喜欢绘画', '临时清单', '周末散步', '读书']
  const headings = [
    '## 2026-06-18',
    '### 当天其他事项',
    '## 长期偏好',
    '### 2026-06-23',
    '### 2026-02-29',
    '# 归档',
  ]
  const role = (await snapshot()).person
  assert.equal((await snapshot()).memories.length, 0)
  for (const [source, name, header, fallback] of cases) {
    const days = ['2026-06-18', '2026-06-18', fallback, '2026-06-23', fallback, fallback]
    const texts = labels.map((label) => label + '（' + source + '）')
    const body = header + headings.flatMap((h, i) => [h, texts[i]]).join('\n')
    await start()
    await click(source)
    await upload([name, body])
    await visible(panel().getByText(/6 条待核对/))
    const rows = panel().locator('.note-row')
    assert.deepEqual(
      await rows.locator('label small').allTextContents(),
      days.map((d) => d || '日期未知'),
    )
    assert.deepEqual(
      await rows.locator('textarea').evaluateAll((fields) => fields.map((f) => f.value)),
      texts,
    )
    if (source === 'Codex') await shot('dates')
    await click('选择无冲突项')
    await accept(texts.length)
    await click('完成')
    for (const [i, text] of texts.entries()) {
      expected.push({ text, origin: days[i] ? source + ' · ' + days[i] : source, enabled: false })
    }
    assert.deepEqual(
      (await snapshot()).memories.map(({ text, origin, enabled }) => ({ text, origin, enabled })),
      expected,
    )
  }
  const before = (await snapshot()).memories
  await close()
  await app.close()
  await launch()
  await open()
  const after = await snapshot()
  assert.equal(after.person, role)
  assert.deepEqual(after.memories, before)
  for (const { text, origin } of expected) {
    const [source, day] = origin.split(' · ')
    const row = mem(text)
    const label = await row.locator('small.grow').innerText()
    assert.ok(label.includes(source))
    assert.equal(label.split('\n').at(-1), day ? '笔记日期 ' + day : '笔记日期未知')
    await visible(row.getByText(/^更新于 /))
  }
  if (process.env.SU7_SHOTS) {
    await mem(expected[2].text).evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await page.screenshot({ path: '.tmp/notes-dates-restart.png', scale: 'css' })
  }
  await start()
  await click('OpenClaw')
  await upload(['MEMORY.md', '## 2026-06-21\n' + expected[2].text])
  await visible(panel().getByText(/已经保存/))
  assert.ok(await choose(1).isDisabled())
  await page.keyboard.press('Escape')
  await panel().waitFor({ state: 'hidden' })
  assert.deepEqual((await snapshot()).memories, before)
  console.log(
    '通过 · 三来源 18 条的预览、保存及重启日期一致，无日期、资料栏和文件名分别回退，换来源和日期不重复保存',
  )
}

try {
  await launch()
  const original = await snapshot()
  await open()
  await click('添加记忆')
  await q('.bond-editor textarea').fill('我喜欢乌龙茶')
  await click('保存记忆')
  await visible(mem('我喜欢乌龙茶'))
  await start()
  await shot('source')
  await upload(['AGENTS.md', '不要保存这行'])
  await visible(panel().getByRole('alert'))
  await upload(['broken.md', Buffer.from([255, 253])])
  await visible(panel().getByText(/无法读取/))
  const codex = [
    'memory_summary.md',
    '# 2026-06-18\n- 叫我青禾\n- 我喜欢乌龙茶。\n- 我讨厌乌龙茶\n- 每周练习陶艺\n- 这条跳过',
  ]
  await upload(codex)
  await visible(panel().getByText(/已经保存/))
  await visible(panel().getByText(/可能冲突/))
  assert.ok(await choose(2).isDisabled())
  await choose(1).check()
  await page.keyboard.press('Escape')
  await panel().waitFor({ state: 'hidden' })
  assert.equal((await snapshot()).memories.length, 1)
  await visible(q('.bond'))
  console.log('通过 · 规则文件和错误编码被拒绝，重复与冲突有提示，取消后只剩原记忆')
  await start()
  await upload(codex)
  await click('选择无冲突项')
  assert.equal(await choose(3).isChecked(), false)
  await choose(5).uncheck()
  await panel().getByLabel('第 1 条内容').fill('叫我小青禾')
  await visible(named('确认导入 2 条'))
  await panel()
    .locator('.note-scroll')
    .evaluate((el) => {
      el.scrollTop = 0
    })
  await shot('preview')
  await shot('small', 720, 550)
  await accept(2)
  const first = (await snapshot()).memories
  assert.deepEqual(
    first.map((m) => m.text),
    ['我喜欢乌龙茶', '叫我小青禾', '每周练习陶艺'],
  )
  assert.ok(first.slice(1).every((m) => !m.enabled && !m.pinned && m.origin === 'Codex · 2026-06-18'))
  await click('继续导入')
  await upload(codex)
  await visible(
    panel()
      .getByText(/已经保存/)
      .first(),
  )
  for (const i of [1, 2, 4]) assert.ok(await choose(i).isDisabled())
  await click('重新选择')
  await click('Claude Code')
  await upload(
    ['MEMORY.md', '- [学习](topic.md)\n- [不读取](../outside.md)'],
    ['topic.md', '---\ntype: user\ndate: 2026-06-19\n---\n# 学习\n- 我想学装帧'],
  )
  await choose(1).check()
  assert.equal(await panel().locator('textarea').count(), 1)
  await accept(1)
  await click('继续导入')
  await click('OpenClaw')
  await upload(['MEMORY.md', '- 我喜欢海风'], ['2026-06-20.md', '# 周末\n- 我喜欢海风。\n- 每周去湖边散步'])
  await visible(panel().getByText(/本批重复/))
  await click('选择无冲突项')
  await accept(2)
  await shot('history')
  await click('完成')
  const all = (await snapshot()).memories
  assert.deepEqual(
    all.slice(3).map((m) => m.origin),
    ['Claude Code · 2026-06-19', 'OpenClaw', 'OpenClaw · 2026-06-20'],
  )
  console.log('通过 · 三来源逐次确认，改写后重选不重复，索引链接不跟随，日期日记和长期笔记同批去重')
  await click('下次请求')
  await q('.bond summary').first().click()
  assert.doesNotMatch(await q('.bond details').first().innerText(), /小青禾|陶艺|装帧|海风|散步/)
  await click('记忆')
  await mem('小青禾').getByLabel('启用此记忆').click()
  await visible(mem('小青禾').getByText(/下次会带入/))
  await toggle('启用角色记忆', false)
  await click('下次请求')
  const details = q('.bond details').first()
  if (!(await details.evaluate((el) => el.open))) await details.locator('summary').click()
  assert.doesNotMatch(await details.innerText(), /小青禾|陶艺|装帧|海风|散步/)
  await click('记忆')
  await toggle('启用角色记忆', true)
  await mem('海风').getByTitle('编辑记忆').click()
  await q('.bond-editor textarea').fill('我喜欢清晨的海风')
  await click('保存记忆')
  await visible(mem('清晨的海风'))
  await close()
  await app.close()
  await launch()
  assert.equal((await snapshot()).person, original.person)
  assert.equal((await snapshot()).memories.length, 6)
  await q('.person').nth(1).click()
  await visible(q('.who').getByText('澄海'))
  await open()
  await start()
  await visible(panel().getByText(/当前角色 · 澄海/))
  assert.equal((await snapshot()).memories.length, 0)
  await click('取消')
  await close()
  await q('.person').first().click()
  await visible(q('.who').getByText('白龙星遥'))
  await open()
  console.log('通过 · 默认停用，启用后可带入，角色暂停时预览不含导入项，重启恢复，切换角色隔离')
  await start()
  await click('导入记录 · 3')
  await shot('undo')
  for (const name of ['Codex', 'OpenClaw']) {
    await panel().locator('.note-row').filter({ hasText: name }).getByText('撤销这批').click()
    assert.deepEqual(await panel().locator('.note-removals li').allTextContents(), [
      name === 'Codex' ? '每周练习陶艺' : '每周去湖边散步',
    ])
    await click('确认撤销 1 条')
    await visible(panel().getByRole('status').filter({ hasText: '已撤销' }))
  }
  const retained = (await snapshot()).memories
  assert.deepEqual(
    retained.map((m) => m.text),
    ['我喜欢乌龙茶', '叫我小青禾', '我想学装帧', '我喜欢清晨的海风'],
  )
  assert.equal(retained[1].enabled, true)
  assert.deepEqual(retained[0], first[0])
  assert.deepEqual(errors, [])
  console.log('通过 · 重启后分批撤销，保留原有、已启用、后改及其他批次记忆，零外部请求')
  await click('完成')
  await close()
  await q('.person').nth(1).click()
  await visible(q('.who').getByText(/澄海/))
  await open()
  await verifyDates()
  assert.deepEqual(errors, [])
} finally {
  await app?.close()
  rmSync(dir, { recursive: true, force: true })
}

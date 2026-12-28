// Uses only the public UI and read-only state snapshots from an isolated profile.
// Run after building the application. No service credentials or external endpoints.
import { launchProfile } from './test-profile.mjs'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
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

async function verifyReplacement() {
  await launch()
  await open()
  await start()
  const ready = () => visible(panel().locator('[aria-label="笔记预览"][aria-busy="false"]'))
  const origin = panel().getByLabel('追加来源')
  const first = panel().getByLabel('第 1 条内容', { exact: true })
  const file = (text) => ['MEMORY.md', text]
  await upload(file('写生\n我喜欢石榴\n我讨厌石榴'))
  await ready()
  await first.fill('湖边写生')
  await ready()
  await click('文件来源')
  await panel().getByLabel('文件 1 的来源').selectOption('Claude Code')
  await click('返回预览')
  await ready()
  await choose(1).check()
  await choose(2).check()
  await origin.selectOption('OpenClaw')
  const restored = async () => {
    await ready()
    assert.equal(await first.inputValue(), '湖边写生')
    assert.equal(await origin.inputValue(), 'OpenClaw')
    assert.match(await panel().locator('#note-meta-0').innerText(), /Claude Code/)
    assert.ok((await choose(1).isChecked()) && (await choose(2).isChecked()))
    assert.ok(await named('确认导入 2 条').isEnabled())
    assert.equal((await snapshot()).memories.length, 0)
  }
  await click('重新选择')
  await click('Claude Code')
  await upload(file('替换样本'), file('---\ntype: rule\n---\n跳过'))
  await visible(panel().getByRole('alert').filter({ hasText: '本次第 2 份' }))
  await shot('replace-failed', 720, 550)
  await click('取消更换')
  await restored()
  await click('重新选择')
  await panel().locator('input[type=file]').dispatchEvent('cancel')
  await restored()
  await click('重新选择')
  await click('导入记录 · 0')
  await click('继续核对 3 条')
  await restored()
  await click('重新选择')
  await click('OpenClaw')
  await upload(file('新笔记\n另一条'), ...Array(19).fill(file('[目录](note.md)')))
  await visible(panel().getByText(/已选满 20 份/))
  await ready()
  assert.equal(await first.inputValue(), '新笔记')
  assert.ok(await named('确认导入 0 条').isDisabled())
  await choose(1).check()
  await accept(1)
  await click('另选文件')
  await upload(file(Buffer.from([0xff])))
  await visible(panel().getByRole('alert').filter({ hasText: 'UTF-8' }))
  await page.keyboard.press('Escape')
  await click('继续核对 1 条')
  await ready()
  assert.equal(await first.inputValue(), '另一条')
  await click('重新选择')
  await click('取消导入')
  await panel().waitFor({ state: 'hidden' })
  await app.close()
  await launch()
  const saved = (await snapshot()).memories
  assert.deepEqual(
    saved.map((m) => [m.text, m.origin, m.enabled]),
    [['新笔记', 'OpenClaw', false]],
  )
  assert.deepEqual(saved[0].importBatch.position, { fileNumber: 1, line: 1 })
  assert.deepEqual(errors, [])
  await app.close()
  app = undefined
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir)
  console.log('通过 · 取消更换和查看记录后恢复改稿、来源和冲突勾选，整批替换重计额度，退出只留确认项')
}

async function verifyTurnOrigins() {
  await launch()
  await open()
  const texts = ['我们一起在西湖边散步', '我们一起在北海边散步']
  for (const text of texts) {
    await start()
    await click('Codex')
    await upload(['topic.md', '---\ndate: 2026-06-20\n---\n' + text])
    await visible(panel().locator('[aria-label="笔记预览"][aria-busy="false"]'))
    await click('选择无冲突项')
    await accept(1)
    await click('完成')
    await mem(text).getByLabel('启用此记忆').click()
    await visible(mem(text).getByRole('checkbox', { checked: true }))
  }
  await close()
  await q('.composer textarea').fill('你还记得哪些散步的地点？')
  await title('发送').click()
  await visible(q('article.theirs[data-status="done"]'))
  await app.close()
  await launch()
  const row = (i) => q('.used-row').filter({ hasText: texts[i] })
  await click('本轮带入')
  for (const i of [0, 1]) {
    const source = await row(i).locator('.used-origin').innerText()
    assert.match(source, /Codex · 2026-06-20 · 本批文件 1 · 第 4 行/)
    assert.ok(source.includes('批次 ' + (i + 1) + ' · 导入于'))
  }
  await row(1).getByText('定位记忆').click()
  const card = page.getByRole('group', { name: '已定位的记忆' })
  await visible(card)
  assert.equal(await card.locator('.raw').innerText(), texts[1])
  await click('查看本批')
  const batch = page.getByRole('dialog', { name: '本批来源' })
  await visible(batch)
  assert.deepEqual(await batch.locator('li div').allTextContents(), [texts[1]])
  await page.keyboard.press('Escape')
  await batch.waitFor({ state: 'hidden' })
  await close()
  await click('本轮带入')
  await row(0).getByText('停用记忆').click()
  const confirm = page.getByRole('dialog', { name: '请确认' })
  assert.match(await confirm.innerText(), /批次 1 · 导入于/)
  await confirm.getByText('取消', { exact: true }).click()
  assert.equal(await q('.used-row').count(), 2)
  await row(0).getByText('停用记忆').click()
  await confirm.getByText('确认', { exact: true }).click()
  await visible(q('dialog').getByText(/部分记忆已修改/))
  assert.deepEqual(await q('.used-row p').allTextContents(), [texts[1]])
  assert.deepEqual(
    (await snapshot()).memories.map((m) => m.enabled),
    [false, true],
  )
  assert.deepEqual(errors, [])
  await app.close()
  app = undefined
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir)
  console.log('通过 · 从回复回查同来源同位置异批，重启定位第二批，取消不变，确认只停用第一批')
}

async function verifyOriginScopes() {
  await launch()
  const rows = Array.from({ length: 42 }, (_, i) => '植物观察记录 ' + String(i + 1).padStart(2, '0'))
  const hits = panel().getByRole('list', { name: '跨批查找结果' })
  const count = panel().locator('.note-pager [role=status]')
  await open()
  await start()
  await click('Codex')
  await upload(['topic.md', rows.join('\n')])
  await visible(panel().locator('[aria-label="笔记预览"][aria-busy="false"]'))
  await click('选择无冲突项')
  await accept(rows.length)
  await click('完成')
  await click('显示更多 · 还剩 2 条')
  for (const text of rows) {
    await mem(text).getByLabel('启用此记忆').click()
    await visible(mem(text).getByRole('checkbox', { checked: true }))
  }
  await toggle('允许当前会话使用记忆', false)
  await start()
  await click('导入记录 · 1')
  await click('跨批查找')
  await click('下次带入 0')
  await visible(hits.getByText(/没有匹配/))
  await click('已启用 42')
  await click('下一页')
  await click('下一页')
  await shot('enabled-page', 720, 550)
  const removed = []
  for (const [n, expected] of [
    [41, '3 / 3'],
    [40, '2 / 2'],
  ]) {
    const text = await hits.locator('li div').first().innerText()
    removed.push(text)
    await hits.getByText('定位记忆').first().click()
    const located = page.getByRole('group', { name: '已定位的记忆' })
    assert.equal(await located.locator('.raw').innerText(), text)
    await toggle('启用此记忆', false)
    await click('返回查找结果')
    await visible(panel().getByRole('button', { name: '已启用 ' + n, pressed: true }))
    assert.equal(await count.innerText(), n + ' 条 · 第 ' + expected + ' 页')
    assert.equal(await hits.locator('li[aria-current=true]').count(), 0)
  }
  await click('已停用 2')
  assert.deepEqual((await hits.locator('li div').allTextContents()).sort(), removed.sort())
  await click('清除条件')
  assert.equal(await count.innerText(), '42 条 · 第 1 / 3 页')
  await click('完成')
  await toggle('允许当前会话使用记忆', true)
  await start()
  await click('导入记录 · 1')
  await click('跨批查找')
  await click('下次带入 40')
  assert.equal(await count.innerText(), '40 条 · 第 1 / 2 页')
  await click('完成')
  assert.deepEqual(
    (await snapshot()).memories
      .filter((m) => !m.enabled)
      .map((m) => m.text)
      .sort(),
    removed,
  )
  assert.deepEqual(errors, [])
  await app.close()
  app = undefined
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir)
  console.log('通过 · 暂停会话不改启用状态，跨批 42 条逐项停用后保持原页或回到末页，不高亮替代项')
}

async function verifySelectedUndo() {
  const restart = async () => {
    await close()
    await app.close()
    await launch()
    await open()
  }
  const pick = async () => {
    await start()
    await click('导入记录 · 2')
    const first = panel().locator('.note-row').filter({ hasText: '可撤销 3 条' })
    await first.getByText('按条撤销').click()
    await visible(named('核对所选 0 条'))
    assert.ok(await named('核对所选 0 条').isDisabled())
    const items = panel().getByRole('checkbox')
    assert.equal(await items.count(), 4)
    assert.ok(await items.nth(2).isDisabled())
    assert.match(await panel().locator('.note-undo label').nth(2).innerText(), /已置顶.*已改动/)
    for (const i of [0, 3]) await items.nth(i).check()
    await click('核对所选 2 条')
    const list = panel().getByRole('group', { name: '将撤销的所选记忆' })
    assert.deepEqual(
      await list.locator('small').allTextContents(),
      [1, 4].map((i) => 'Codex · 本批文件 1 · 第 ' + i + ' 行 · 已停用'),
    )
    assert.doesNotMatch(await list.innerText(), /青梅|留声机|看展/)
    await shot('select-undo', 720, 550)
  }
  await launch()
  await open()
  for (const rows of [['旧说明', '青梅', '留声机', '旧目录'], ['看展']]) {
    await start()
    await click('Codex')
    await upload(['topic.md', rows.join('\n')])
    await visible(panel().locator('[aria-label="笔记预览"][aria-busy="false"]'))
    await click('选择无冲突项')
    await accept(rows.length)
    await click('完成')
  }
  await mem('留声机').getByTitle('置顶记忆').click()
  await visible(mem('留声机').getByTitle('取消置顶'))
  const before = (await snapshot()).memories
  await pick()
  await click('返回选择')
  assert.equal(await panel().getByRole('checkbox', { checked: true }).count(), 2)
  await page.keyboard.press('Escape')
  await click('完成')
  await restart()
  assert.deepEqual((await snapshot()).memories, before)
  await pick()
  await click('取消撤销')
  await click('完成')
  assert.deepEqual((await snapshot()).memories, before)
  await pick()
  await click('确认撤销所选 2 条')
  await visible(panel().getByText('已撤销所选 2 条', { exact: false }))
  await click('完成')
  await restart()
  assert.deepEqual((await snapshot()).memories, [before[1], before[2], before[4]])
  assert.deepEqual(errors, [])
  await app.close()
  app = undefined
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir)
  console.log('通过 · 按条撤销默认空选、核对位置、返回与取消不写入，重启保留未选、置顶和后批同位置项')
}

async function verifyProfileSummary() {
  const ready = () => visible(panel().locator('[aria-label="笔记预览"][aria-busy="false"]'))
  const restart = async () => {
    await close()
    await app.close()
    await launch()
    await open()
  }
  const body = [
    'v1',
    '## User Profile',
    '我喜欢青梅',
    '## General Tips',
    '- 每次导出先列清单',
    '## Older Memory Topics',
    '### 示例工程',
    '- 合成目录条目',
    '  - desc: 旧流程入口',
    '  - learnings: 先查样例',
    '## User preferences',
    '我喜欢栀子',
  ].join('\n')
  await launch()
  await open()
  await start()
  await click('Codex')
  await upload(['memory_summary.md', body])
  await ready()
  assert.deepEqual(
    await panel()
      .locator('textarea')
      .evaluateAll((rows) => rows.map((r) => r.value)),
    ['我喜欢青梅', '我喜欢栀子'],
  )
  assert.deepEqual(await panel().locator('.note-location').allTextContents(), [
    '第 1 条 · Codex · 文件 1 · 第 3 行',
    '第 2 条 · Codex · 文件 1 · 第 12 行',
  ])
  await visible(panel().getByText(/已略过 5 行/))
  await shot('profile-filter')
  await panel().getByLabel('追加来源').selectOption('Claude Code')
  await upload(['topic.md', '我喜欢青梅\n周末学陶艺'])
  await visible(choose(4))
  await ready()
  await panel().getByLabel('追加来源').selectOption('OpenClaw')
  await upload(['2026-06-22.md', '我不喜欢栀子\n清晨看日出'])
  await visible(choose(6))
  await ready()
  await visible(panel().getByText('同批待核 · Codex · 文件 1 · 第 12 行'))
  await visible(panel().getByText('同批待核 · OpenClaw · 文件 3 · 第 1 行'))
  await click('选择无冲突项')
  const picks = () =>
    panel()
      .getByRole('checkbox', { checked: true })
      .evaluateAll((rows) => rows.map((r) => r.getAttribute('aria-label')))
  assert.deepEqual(await picks(), ['选择第 4 条', '选择第 6 条'])
  await click('对照第 1 条的重复项')
  await choose(3).check()
  await choose(1).check()
  assert.ok(!(await choose(3).isChecked()))
  await click('完成对照')
  await ready()
  assert.deepEqual(await picks(), ['选择第 1 条', '选择第 4 条', '选择第 6 条'])
  await shot('profile-picked', 1100, 890)
  await accept(3)
  await click('完成')
  await restart()
  const saved = (await snapshot()).memories
  assert.deepEqual(
    saved.map((m) => [m.text, m.origin, m.enabled, m.importBatch.position]),
    [
      ['我喜欢青梅', 'Codex', false, { fileNumber: 1, line: 3 }],
      ['周末学陶艺', 'Claude Code', false, { fileNumber: 2, line: 2 }],
      ['清晨看日出', 'OpenClaw · 2026-06-22', false, { fileNumber: 3, line: 2 }],
    ],
  )
  assert.equal(new Set(saved.map((m) => m.importBatch.id)).size, 1)
  await click('下次请求')
  const details = q('.bond details').first()
  if (!(await details.evaluate((el) => el.open))) await details.locator('summary').click()
  assert.doesNotMatch(
    await details.innerText(),
    /青梅|栀子|陶艺|日出|导出先列|旧流程入口|合成目录|先查样例/,
  )
  await click('记忆')
  console.log('通过 · v1 摘要保留第 3 与 12 行，跨源去重与相反偏好、手选来源、重启停用、位置和请求预览')
  await start()
  await click('导入记录 · 1')
  await click('查看来源')
  const row = panel().locator('.note-origins li').filter({ hasText: '周末学陶艺' })
  await visible(row.getByText('Claude Code · 本批文件 2 · 第 2 行'))
  await shot('profile-history')
  await row.getByText('定位记忆').click()
  await visible(q('.bond').getByText('已定位到导入记忆'))
  await mem('周末学陶艺').getByTitle('编辑记忆').click()
  await q('.bond-editor textarea').fill('周六练习拉坯')
  await click('保存记忆')
  await visible(mem('周六练习拉坯'))
  await click('返回原列表')
  await start()
  await click('导入记录 · 1')
  await click('撤销这批')
  assert.deepEqual(await panel().locator('.note-removals li').allTextContents(), [
    '我喜欢青梅',
    '清晨看日出',
  ])
  await shot('profile-undo')
  await click('确认撤销 2 条')
  await visible(panel().getByText(/已撤销 2 条/))
  await click('完成')
  await restart()
  const left = (await snapshot()).memories
  assert.equal(left.length, 1)
  assert.equal(left[0].id, saved[1].id)
  assert.equal(left[0].text, '周六练习拉坯')
  assert.deepEqual(left[0].importBatch.position, saved[1].importBatch.position)
  assert.ok(left[0].importBatch.changed && !left[0].enabled)
  await close()
  await q('.person').nth(1).click()
  await visible(q('.who').getByText('澄海'))
  assert.deepEqual((await snapshot()).memories, [])
  assert.deepEqual(errors, [])
  await app.close()
  app = undefined
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir)
  console.log('通过 · 混合批次重启后定位修改，撤销只移除两条未改记录，保留改稿和原位置，角色隔离')
}

async function verifyFeedbackNotes() {
  const ready = () => visible(panel().locator('[aria-label="笔记预览"][aria-busy="false"]'))
  const segment = () => visible(panel().locator('[aria-label="分段预览"][aria-busy="false"]'))
  const feedback = [
    'feedback_demo.md',
    '---\ntype: feedback\n---\n**How to apply:** 每次回答先列表\n再附一段操作摘要',
  ]
  const fact = '我喜欢石榴'
  const topic = ['topic.md', fact]
  const ruleFiles = [
    ['Codex', 'memory_summary.md', '"type": "rule"'],
    ['Claude Code', 'topic.md', "'type': 'instruction'"],
    ['OpenClaw', '2026-06-22.md', 'type : system'],
  ]
  const rejectRule = async (name, field) => {
    await upload([name, '---\n' + field + '\n---\n我喜欢蓝色纸鸢'])
    await visible(panel().getByRole('alert').filter({ hasText: '不支持规则文件。' }))
  }
  const restart = async () => {
    await close()
    await app.close()
    await launch()
    await open()
  }
  const pick = async () => {
    await start()
    await click('Claude Code')
    await upload(feedback, topic)
    await ready()
    await visible(panel().getByText('已跳过 1 份反馈笔记'))
    assert.equal(await panel().locator('textarea').count(), 1)
    assert.equal(await panel().getByLabel('第 1 条内容').inputValue(), fact)
    assert.equal(
      await panel().locator('.note-location').innerText(),
      '第 1 条 · Claude Code · 文件 2 · 第 1 行',
    )
    await click('选择无冲突项')
    assert.ok(await named('确认导入 1 条').isEnabled())
  }
  await launch()
  await open()
  for (const [source, name, field] of ruleFiles) {
    await start()
    await click(source)
    await rejectRule(name, field)
    assert.equal(await panel().locator('textarea').count(), 0)
    await page.keyboard.press('Escape')
    await panel().waitFor({ state: 'hidden' })
  }
  await pick()
  await page.keyboard.press('Escape')
  await panel().waitFor({ state: 'hidden' })
  await restart()
  assert.deepEqual((await snapshot()).memories, [])
  await pick()
  await accept(1)
  await click('完成')
  await restart()
  assert.deepEqual(
    (await snapshot()).memories.map((m) => [m.text, m.origin, m.enabled, m.importBatch.position]),
    [[fact, 'Claude Code', false, { fileNumber: 2, line: 1 }]],
  )
  await click('下次请求')
  const details = q('.bond details').first()
  if (!(await details.evaluate((el) => el.open))) await details.locator('summary').click()
  assert.doesNotMatch(await details.innerText(), /石榴|每次回答|操作摘要|How to apply/i)
  await click('记忆')
  await start()
  await click('导入记录 · 1')
  await click('撤销这批')
  assert.deepEqual(await panel().locator('.note-removals li').allTextContents(), [fact])
  await click('确认撤销 1 条')
  await visible(panel().getByText(/已撤销 1 条/))
  await click('完成')
  await restart()
  assert.deepEqual((await snapshot()).memories, [])
  console.log(
    '通过 · 反馈和主题合选仅见文件 2 第 1 行，取消重启零写入，确认重启默认停用、请求预览无内容、撤销回空',
  )

  await start()
  await click('Codex')
  await upload(['feedback_topic.md', '---\ntype: user\n---\n我在学习 feedback 这个单词'])
  await ready()
  const edit = panel().getByLabel('第 1 条内容', { exact: true })
  await choose(1).check()
  await edit.fill('**How to apply:** 先列要点')
  await ready()
  assert.ok(await choose(1).isDisabled())
  assert.ok(await named('确认导入 0 条').isDisabled())
  await edit.fill('我在练习 feedback 的读音')
  await ready()
  await choose(1).check()
  for (const [source, name, field] of ruleFiles) {
    await panel().getByLabel('追加来源').selectOption(source)
    await rejectRule(name, field)
    assert.equal(await panel().locator('textarea').count(), 1)
    assert.equal(await edit.inputValue(), '我在练习 feedback 的读音')
    assert.ok(await choose(1).isChecked())
  }
  console.log('通过 · 三来源首次选择及追加均拒绝带引号或冒号前空白的规则类型，保留原改稿和勾选')
  await panel().getByLabel('追加来源').selectOption('Claude Code')
  await upload(feedback)
  await visible(panel().getByRole('alert').filter({ hasText: '已跳过 1 份反馈笔记' }))
  assert.ok(await choose(1).isChecked())
  assert.equal(await edit.inputValue(), '我在练习 feedback 的读音')
  await shot('feedback-retry', 720, 550)
  const fill = Array.from({ length: 119 }, (_, i) => '随笔 ' + i)
  await upload(feedback, ['topic.md', ['## 工作规则', '先概括', '## 日记', ...fill].join('\n')])
  await visible(choose(120))
  await ready()
  await visible(panel().getByText(/已跳过 1 份反馈笔记.*已排除规则章节中的 1 行/))
  assert.equal(await panel().locator('textarea').count(), 120)
  assert.equal(
    await panel().locator('.note-location').nth(1).innerText(),
    '第 2 条 · Claude Code · 文件 3 · 第 4 行',
  )
  assert.ok(await choose(1).isChecked())
  await panel().getByLabel('追加来源').selectOption('OpenClaw')
  await upload(['2026-06-20.md', '周末学陶艺'])
  await segment()
  assert.equal(await panel().locator('#body-0').innerText(), '我在练习 feedback 的读音')
  const search = panel().getByLabel('查找正文或日期')
  await search.fill('操作摘要')
  await visible(panel().getByText('没有匹配的笔记'))
  await search.fill('')
  await segment()
  await choose(2).check()
  await click('末条')
  await segment()
  await choose(121).check()
  await click('核对已选 3 / 120')
  await ready()
  await click('文件来源')
  assert.equal(await panel().getByLabel('文件 2 的来源').count(), 0)
  await panel().getByLabel('文件 3 的来源').selectOption('Codex')
  await click('返回预览')
  await ready()
  assert.ok(
    (await choose(1).isChecked()) && !(await choose(2).isChecked()) && (await choose(3).isChecked()),
  )
  await shot('feedback-review', 1090, 880)
  await choose(2).check()
  await accept(3)
  await click('完成')
  await restart()
  assert.deepEqual(
    (await snapshot()).memories.map((m) => [m.text, m.origin, m.enabled, m.importBatch.position]),
    [
      ['我在练习 feedback 的读音', 'Codex', false, { fileNumber: 1, line: 4 }],
      ['随笔 0', 'Codex', false, { fileNumber: 3, line: 4 }],
      ['周末学陶艺', 'OpenClaw · 2026-06-20', false, { fileNumber: 4, line: 1 }],
    ],
  )
  await close()
  await q('.person').nth(1).click()
  await visible(q('.who').getByText('澄海'))
  assert.deepEqual((await snapshot()).memories, [])
  assert.deepEqual(errors, [])
  await app.close()
  app = undefined
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir)
  console.log(
    '通过 · 操作字段改稿禁选，纯反馈追加失败保留原稿和勾选，混合追加 120 转 121、搜索、换源、位置、重启和角色隔离',
  )
}

async function verifyFilteredConflicts() {
  const segment = () => visible(panel().locator('[aria-label="分段预览"][aria-busy="false"]'))
  const ready = () => visible(panel().locator('[aria-label="笔记预览"][aria-busy="false"]'))
  const positive = '我喜欢石榴'
  const negative = '我讨厌石榴'
  const neutral = Array.from({ length: 118 }, (_, i) => '散记 ' + (i + 1))
  const first = [positive, ...neutral].join('\n')
  const restart = async () => {
    await close()
    await app.close()
    await launch()
    await open()
  }
  const warning = async (n, text, origin) => {
    const id = 'note-conflict-' + (n - 1)
    assert.ok((await choose(n).getAttribute('aria-describedby')).split(' ').includes(id))
    const note = panel().locator('#' + id)
    assert.equal(await note.locator('.note-conflict').innerText(), '可能冲突 · ' + text)
    assert.ok((await note.innerText()).includes('同批待核 · ' + origin))
  }
  const checkFirst = async () => {
    await segment()
    await warning(1, negative, 'Claude Code · 文件 2 · 第 1 行')
    await click('选本段无冲突项')
    assert.ok(!(await choose(1).isChecked()))
    assert.equal(await panel().locator('input:checked').count(), 118)
    await click('清空选择')
  }
  await launch()
  await open()
  await start()
  await click('Claude Code')
  await upload(['MEMORY.md', first], ['topic.md', negative + '\n散步'])
  await checkFirst()
  const filter = panel().getByLabel('筛选文件')
  await filter.selectOption('0')
  await checkFirst()
  await filter.selectOption('-1')
  const search = panel().getByLabel('查找正文或日期')
  await search.fill('喜欢')
  await segment()
  await warning(1, negative, 'Claude Code · 文件 2 · 第 1 行')
  assert.ok(await named('选本段无冲突项').isDisabled())
  await search.fill('')
  await checkFirst()
  await page.keyboard.press('Escape')
  await panel().waitFor({ state: 'hidden' })
  await restart()
  assert.deepEqual((await snapshot()).memories, [])
  console.log(
    '通过 · 同屏相反偏好按文件、搜索单侧、恢复全部均有依据和位置，自动只选 118 条中性文字，取消重启零写入',
  )

  await start()
  await click('Codex')
  await upload(['MEMORY.md', first + '\n远足'])
  await ready()
  await choose(1).check()
  await panel().getByLabel('追加来源').selectOption('OpenClaw')
  const chooser = page.waitForEvent('filechooser')
  await click('追加文件')
  await (
    await chooser
  ).setFiles([{ name: '2026-06-20.md', mimeType: 'text/markdown', buffer: Buffer.from(negative) }])
  await segment()
  const peer = 'OpenClaw · 文件 2 · 第 1 行'
  await warning(1, negative, peer)
  await click('下一段')
  await segment()
  await warning(121, positive, 'Codex · 文件 1 · 第 1 行')
  assert.ok(await named('选本段无冲突项').isDisabled())
  await click('核对已选 1 / 120')
  await ready()
  await warning(1, negative, peer)
  assert.ok(await named('确认导入 0 条').isDisabled())
  assert.ok(await named('选择无冲突项').isDisabled())
  await shot('filtered-review', 720, 550)
  const edit = panel().getByLabel('第 1 条内容')
  await edit.fill('我喜欢葡萄')
  await ready()
  assert.equal(await panel().locator('.note-warning').count(), 0)
  await click('选择无冲突项')
  assert.ok(await choose(1).isChecked())
  await edit.fill(positive)
  await ready()
  await warning(1, negative, peer)
  assert.ok(!(await choose(1).isChecked()))
  console.log(
    '通过 · 追加后第 1 和 121 条跨段互相提示，单侧核对不自动确认，改稿解除冲突、改回后再次取消勾选',
  )
  await choose(1).check()
  await accept(1)
  await click('完成')
  await restart()
  const saved = (await snapshot()).memories
  assert.deepEqual(
    saved.map((m) => [m.text, m.origin, m.enabled, m.importBatch.position]),
    [[positive, 'Codex', false, { fileNumber: 1, line: 1 }]],
  )
  await click('下次请求')
  const details = q('.bond details').first()
  if (!(await details.evaluate((el) => el.open))) await details.locator('summary').click()
  assert.doesNotMatch(await details.innerText(), /石榴|散记/)
  await click('记忆')
  await close()
  await q('.person').nth(1).click()
  await visible(q('.who').getByText('澄海'))
  assert.deepEqual((await snapshot()).memories, [])
  await q('.person').first().click()
  await visible(q('.who').getByText('白龙星遥'))
  await open()
  await start()
  await click('导入记录 · 1')
  await click('撤销这批')
  assert.deepEqual(await panel().locator('.note-removals li').allTextContents(), [positive])
  await click('确认撤销 1 条')
  await visible(panel().getByText(/已撤销 1 条/))
  await click('完成')
  await restart()
  assert.deepEqual((await snapshot()).memories, [])
  assert.deepEqual(errors, [])
  await app.close()
  app = undefined
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir)
  console.log(
    '通过 · 手选仅保存一侧，重启后原位置正确，默认停用、请求预览与另一角色无内容，按批撤销后重启为空',
  )
}

async function verifySourceCorrection() {
  const ready = () => visible(panel().locator('[aria-label="笔记预览"][aria-busy="false"]'))
  const segment = () => visible(panel().locator('[aria-label="分段预览"][aria-busy="false"]'))
  const first = '我喜欢石榴'
  const revised = '周末去散步'
  const values = () =>
    panel()
      .locator('textarea')
      .evaluateAll((fields) => fields.map((f) => f.value))
  const edit = (n) => panel().getByLabel('第 ' + n + ' 条内容', { exact: true })
  async function reopen() {
    await close()
    await app.close()
    await launch()
    await open()
  }
  async function change(n, from, to, allowed) {
    await click('文件来源')
    const list = panel().locator('.note-file select')
    assert.equal(await list.count(), 1)
    const item = panel().getByLabel('文件 ' + n + ' 的来源')
    assert.equal(await item.inputValue(), from)
    assert.equal(await item.getByRole('option', { name: 'OpenClaw' }).isEnabled(), allowed)
    await item.selectOption(to)
    await click('返回预览')
    await visible(named('文件来源'))
  }
  await launch()
  await open()
  await start()
  await click('Codex')
  await upload(
    ['MEMORY.md', '# 2026-06-18\n' + first],
    ['topic.md', '# 2026-06-19\n[索引](index.md)\n周末散步\n## 工作规则\n演示规则'],
  )
  await ready()
  assert.deepEqual(await values(), [first, '周末散步'])
  await edit(2).fill(revised)
  await ready()
  await choose(1).check()
  await accept(1)
  const prior = (await snapshot()).memories
  assert.deepEqual(
    prior.map((m) => [m.text, m.origin, m.enabled, m.importBatch.position]),
    [[first, 'Codex · 2026-06-18', false, { fileNumber: 1, line: 2 }]],
  )
  await click('继续核对 1 条')
  await ready()
  await choose(1).check()
  await change(2, 'Codex', 'Claude Code', false)
  await ready()
  assert.deepEqual(await values(), [revised])
  assert.equal(
    await panel().locator('.note-location').innerText(),
    '第 1 条 · Claude Code · 文件 2 · 第 3 行',
  )
  assert.equal(await choose(1).isChecked(), false)
  assert.ok(await named('确认导入 0 条').isDisabled())
  await shot('origin-again', 720, 550)
  await choose(1).check()
  await accept(1)
  await click('完成')
  await reopen()
  const saved = (await snapshot()).memories
  assert.deepEqual(saved.slice(0, 1), prior)
  assert.equal(saved.length, 2)
  assert.notEqual(saved[1].importBatch.id, prior[0].importBatch.id)
  assert.deepEqual(
    [saved[1].text, saved[1].origin, saved[1].enabled, saved[1].importBatch.position],
    [revised, 'Claude Code · 2026-06-19', false, { fileNumber: 2, line: 3 }],
  )
  await click('下次请求')
  const details = q('.bond details').first()
  if (!(await details.evaluate((el) => el.open))) await details.locator('summary').click()
  assert.doesNotMatch(await details.innerText(), /石榴|周末去散步|演示规则|index\.md/)
  await click('记忆')
  await start()
  await click('导入记录 · 2')
  const row = panel().locator('.note-row').filter({ hasText: revised })
  await row.getByText('查看来源').click()
  assert.equal(
    await row.locator('.note-origins small').innerText(),
    'Claude Code · 2026-06-19 · 本批文件 2 · 第 3 行',
  )
  await shot('origin-history', 1100, 840)
  await click('完成')
  await close()
  await q('.person').nth(1).click()
  await visible(q('.who').getByText('澄海'))
  assert.deepEqual((await snapshot()).memories, [])
  await open()
  console.log(
    '通过 · 只剩一份时更正来源，保留改稿并清除勾选，禁选不合规来源，重启后第二批文件 2 第 3 行正确，首批、其他角色与请求预览不变',
  )

  await start()
  await click('Codex')
  await upload(['MEMORY.md', Array.from({ length: 121 }, (_, i) => '晨读 ' + i).join('\n')])
  await segment()
  await choose(1).check()
  await change(1, 'Codex', 'OpenClaw', true)
  await segment()
  const heading = panel().locator('.note-segment-source strong')
  assert.equal(await heading.innerText(), 'OpenClaw · MEMORY.md')
  assert.ok(!(await choose(1).isChecked()))
  await shot('origin-single', 720, 550)
  await choose(1).check()
  await click('核对已选 1 / 120')
  await ready()
  await change(1, 'OpenClaw', 'Claude Code', true)
  await ready()
  assert.ok(!(await choose(1).isChecked()))
  await click('返回分段')
  await segment()
  assert.equal(await heading.innerText(), 'Claude Code · MEMORY.md')
  await click('下一段')
  await segment()
  await choose(121).check()
  await click('核对已选 1 / 120')
  await ready()
  assert.match(await panel().locator('.note-location').innerText(), /Claude Code · 文件 1 · 第 121 行/)
  await shot('origin-last')
  await page.keyboard.press('Escape')
  await panel().waitFor({ state: 'hidden' })
  await reopen()
  assert.deepEqual((await snapshot()).memories, [])
  await app.close()
  app = undefined
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir)
  console.log('通过 · 单文件分段页与核对已选均可换源，返回后跨段同步至第 121 行，取消重启零写入')
}

async function verifyTaskNotes(source) {
  const index = [
    '# Task Group: demo',
    'scope: demo',
    '### rollout_summary_files',
    '- rollout_summaries/demo.md (cwd=/demo)',
  ].join('\n')
  const fact = '我喜欢石榴'
  const topic = source === 'OpenClaw' ? '2026-06-18.md' : 'topic.md'
  const origin = source === 'OpenClaw' ? source + ' · 2026-06-18' : source
  const ready = () => visible(panel().locator('[aria-label="笔记预览"][aria-busy="false"]'))
  const values = () =>
    panel()
      .locator('textarea')
      .evaluateAll((fields) => fields.map((f) => f.value))
  async function load() {
    await start()
    await click(source)
    await upload(['MEMORY.md', index], [topic, fact])
    await ready()
    assert.deepEqual(await values(), [fact])
    assert.deepEqual(await panel().locator('.note-location').allTextContents(), [
      '第 1 条 · ' + source + ' · 文件 2 · 第 1 行',
    ])
    assert.equal(await choose(1).isChecked(), false)
  }
  async function restart() {
    await close()
    await app.close()
    await launch()
    await open()
  }
  async function request(included) {
    await click('下次请求')
    const details = q('.bond details').first()
    if (!(await details.evaluate((el) => el.open))) await details.locator('summary').click()
    const body = await details.innerText()
    assert.equal(body.includes(fact), included)
    assert.doesNotMatch(body, /scope: demo|rollout_|cwd=|演示规则|Session Key|仅作日志续行|user: 示例/)
    await click('记忆')
  }
  async function verifyProtectedEntry(prose, label) {
    await mem(fact).getByLabel('启用此记忆').click()
    await visible(mem(fact).getByRole('checkbox', { checked: true }))
    await request(true)
    const kept = (await snapshot()).memories.find((m) => m.text === fact)
    assert.ok(kept.enabled && kept.importBatch.changed)
    await start()
    await click('导入记录 · 1')
    await click('撤销这批')
    assert.deepEqual(await panel().locator('.note-removals li').allTextContents(), [prose])
    await shot(label)
    await click('确认撤销 1 条')
    await visible(panel().getByText(/已撤销 1 条/))
    await click('完成')
    await restart()
    assert.deepEqual((await snapshot()).memories, [kept])
    await request(true)
    await close()
    await q('.person').nth(1).click()
    await visible(q('.who').getByText('澄海'))
    await open()
    assert.deepEqual((await snapshot()).memories, [])
    await request(false)
  }
  await launch()
  await open()
  await load()
  await click('选择无冲突项')
  assert.equal(await panel().locator('.note-row input:checked').count(), 1)
  if (source === 'Codex') {
    await shot('task-preview', 1100, 860)
    await shot('task-narrow', 720, 550)
  }
  await page.keyboard.press('Escape')
  await panel().waitFor({ state: 'hidden' })
  assert.deepEqual((await snapshot()).memories, [])
  await load()
  await choose(1).check()
  await accept(1)
  await click('完成')
  const saved = (await snapshot()).memories
  assert.deepEqual(
    saved.map((m) => [m.text, m.origin, m.enabled, m.importBatch.changed, m.importBatch.position]),
    [[fact, origin, false, false, { fileNumber: 2, line: 1 }]],
  )
  await restart()
  assert.deepEqual((await snapshot()).memories, saved)
  await request(false)
  await start()
  await click('导入记录 · 1')
  await click('查看来源')
  assert.deepEqual(await panel().locator('.note-origins small').allTextContents(), [
    origin + ' · 本批文件 2 · 第 1 行',
  ])
  if (source === 'Codex') await shot('task-source')
  await click('收起来源')
  await click('撤销这批')
  assert.deepEqual(await panel().locator('.note-removals li').allTextContents(), [fact])
  await click('确认撤销 1 条')
  await visible(panel().getByText(/已撤销 1 条/))
  await click('完成')
  await restart()
  assert.deepEqual((await snapshot()).memories, [])
  console.log(
    '通过 · ' +
      source +
      ' 任务范围和运行清单不入选，取消不写，手选重启后只留文件 2 第 1 行，默认停用，撤销重启回空',
  )
  if (source === 'Codex') {
    const prose = '我用 demo.md 记日记'
    await start()
    await click(source)
    await upload(
      ['MEMORY.md', index + '\n## 工作规则\n演示规则\n## 用户偏好\n' + prose],
      ['MEMORY.md', fact],
    )
    await ready()
    assert.deepEqual(await values(), [prose, fact])
    await click('选择无冲突项')
    await shot('task-mixed', 1100, 850)
    await accept(2)
    await click('完成')
    const batch = (await snapshot()).memories
    assert.deepEqual(
      batch.map((m) => [m.text, m.enabled, m.importBatch.position]),
      [
        [prose, false, { fileNumber: 1, line: 8 }],
        [fact, false, { fileNumber: 2, line: 1 }],
      ],
    )
    await verifyProtectedEntry(prose, 'task-protect')
    console.log(
      '通过 · 同名笔记保留下一节的文件名正文，原行 8 和 1 不变，撤销保留已启用项，重启及切换角色核对请求预览',
    )
  }
  if (source === 'OpenClaw') {
    const summary = [
      '# Session: demo',
      '- **Session Key**: demo',
      '## Conversation Summary',
      'user: 示例',
      '仅作日志续行',
    ].join('\n')
    const diary = ['2026-06-18.md', fact]
    const archive = ['2026-06-18-demo.md', summary]
    await start()
    await click(source)
    await upload(diary, archive)
    await ready()
    assert.deepEqual(await values(), [fact])
    await click('选择无冲突项')
    assert.ok(await choose(1).isChecked())
    await visible(panel().getByText(/文件 1 · 第 1 行/))
    await shot('diary-narrow', 720, 550)
    await page.keyboard.press('Escape')
    await panel().waitFor({ state: 'hidden' })
    assert.deepEqual((await snapshot()).memories, [])
    await start()
    await click(source)
    await upload(archive, diary)
    await ready()
    assert.deepEqual(await values(), [fact])
    assert.equal(await choose(1).isChecked(), false)
    await choose(1).check()
    await shot('diary-reverse')
    await accept(1)
    await click('完成')
    const selected = (await snapshot()).memories
    assert.deepEqual(
      selected.map((m) => [m.text, m.origin, m.enabled, m.importBatch.position]),
      [[fact, origin, false, { fileNumber: 2, line: 1 }]],
    )
    await restart()
    assert.deepEqual((await snapshot()).memories, selected)
    await request(false)
    await start()
    await click('导入记录 · 1')
    await click('查看来源')
    assert.deepEqual(await panel().locator('.note-origins small').allTextContents(), [
      origin + ' · 本批文件 2 · 第 1 行',
    ])
    await shot('diary-position')
    await click('收起来源')
    await click('撤销这批')
    await click('确认撤销 1 条')
    await visible(panel().getByText(/已撤销 1 条/))
    await click('完成')
    assert.deepEqual((await snapshot()).memories, [])
    console.log(
      '通过 · OpenClaw 日记与会话合选只选正文，取消不写，反向手选重启只留文件 2 第 1 行，默认停用，撤销回空',
    )

    const prose = '我正在学习 Conversation Summary 的写法'
    await start()
    await click(source)
    await upload(['2026-06-19-demo.md', summary + '\n## 日记\n' + prose])
    await ready()
    assert.deepEqual(await values(), [prose])
    await choose(1).check()
    const picker = page.waitForEvent('filechooser')
    await click('追加文件')
    await (
      await picker
    ).setFiles(
      [archive, ['2026-06-18-food.md', fact]].map(([name, body]) => ({
        name,
        mimeType: 'text/markdown',
        buffer: Buffer.from(body),
      })),
    )
    await visible(choose(2))
    await ready()
    assert.deepEqual(await values(), [prose, fact])
    assert.ok(await choose(1).isChecked())
    await choose(2).check()
    await shot('diary-append', 1100, 840)
    await accept(2)
    await click('完成')
    const batch = (await snapshot()).memories
    assert.deepEqual(
      batch.map((m) => [m.text, m.origin, m.enabled, m.importBatch.position]),
      [
        [prose, 'OpenClaw · 2026-06-19', false, { fileNumber: 1, line: 7 }],
        [fact, origin, false, { fileNumber: 3, line: 1 }],
      ],
    )
    assert.equal(batch[0].importBatch.id, batch[1].importBatch.id)
    await restart()
    assert.deepEqual((await snapshot()).memories, batch)
    await verifyProtectedEntry(prose, 'diary-protect')
    console.log(
      '通过 · OpenClaw 追加保留摘要相邻正文和普通带后缀日记，文件 1 行 7 与文件 3 行 1 可追溯，重启、后改保护及角色隔离一致',
    )
  }
  await app.close()
  app = undefined
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir)
}

async function verifyReimport(source) {
  const original = ['我喜欢石榴', '周末游泳', '早起读书']
  const revised = ['我讨厌石榴', '周末游泳', '午后散步', '早起读书']
  const ready = () => visible(panel().locator('[aria-label="笔记预览"][aria-busy="false"]'))
  async function load(rows, segmented = false) {
    await start()
    await click(source)
    await upload([
      'MEMORY.md',
      ['# 2026-06-20', ...rows, '## 工作规则', '- 按时运行指令', '## 生活记录', '- [计划](trips.md)'].join(
        '\n',
      ),
    ])
    if (segmented) return visible(panel().locator('[aria-label="分段预览"][aria-busy="false"]'))
    await ready()
    assert.deepEqual(
      await panel()
        .locator('textarea')
        .evaluateAll((fields) => fields.map((f) => f.value)),
      rows,
    )
  }
  async function restart() {
    await close()
    await app.close()
    await launch()
    await open()
  }
  async function cancel() {
    await page.keyboard.press('Escape')
    await panel().waitFor({ state: 'hidden' })
  }
  const warning = () => panel().locator('.note-warning')
  async function inspect(status = '已停用', text = original[0]) {
    await visible(warning())
    const hint = await warning().innerText()
    for (const part of [text, status, source + ' · 2026-06-20 · 本批文件 1 · 第 2 行', '导入于'])
      assert.ok(hint.includes(part), hint)
    assert.equal(await choose(1).isChecked(), false)
    assert.ok(await choose(1).isEnabled())
  }
  const picks = () =>
    panel()
      .locator('.note-row input:checked')
      .evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))
  await launch()
  await open()
  await load(original)
  await click('选择无冲突项')
  await accept(3)
  await click('完成')
  const saved = (await snapshot()).memories
  assert.deepEqual(
    saved.map((m) => m.text),
    original,
  )
  assert.ok(saved.every((m) => !m.enabled && !m.importBatch.changed))
  await restart()
  assert.deepEqual((await snapshot()).memories, saved)
  await load(revised)
  await inspect()
  await click('选择无冲突项')
  assert.deepEqual(await picks(), ['选择第 3 条'])
  assert.ok((await choose(2).isDisabled()) && (await choose(4).isDisabled()))
  if (source === 'Codex') {
    await shot('reimport', 1100, 860)
    await shot('narrow-reimport', 720, 550)
  }
  await cancel()
  assert.deepEqual((await snapshot()).memories, saved)
  if (source === 'Codex') {
    await close()
    await q('.person').nth(1).click()
    await visible(q('.who').getByText('澄海'))
    await open()
    await load(revised)
    assert.equal(await warning().count(), 0)
    await click('选择无冲突项')
    assert.equal((await picks()).length, 4)
    await cancel()
    assert.deepEqual((await snapshot()).memories, [])
    await close()
    await q('.person').first().click()
    await visible(q('.who').getByText('白龙星遥'))
    await open()
    await load([...revised, ...Array.from({ length: 117 }, (_, i) => '散步路线 ' + i)], true)
    await inspect()
    await click('选本段无冲突项')
    assert.equal((await picks()).length, 117)
    assert.ok(!(await choose(1).isChecked()))
    await click('清空选择')
    await choose(1).check()
    await click('核对已选 1 / 120')
    await ready()
    await inspect()
    await shot('segment-recheck', 1100, 780)
    await cancel()
    assert.deepEqual((await snapshot()).memories, saved)
  }
  await load(revised)
  await click('选择无冲突项')
  await choose(1).check()
  if (source === 'Codex') await shot('explicit', 1100, 860)
  await accept(2)
  await click('完成')
  const imported = (await snapshot()).memories
  assert.deepEqual(imported.slice(0, 3), saved)
  assert.deepEqual(
    imported.slice(3).map((m) => m.text),
    [revised[0], revised[2]],
  )
  assert.ok(imported.every((m) => !m.enabled && !m.importBatch.changed))
  assert.notEqual(imported[3].importBatch.id, saved[0].importBatch.id)
  await restart()
  assert.deepEqual((await snapshot()).memories, imported)
  await click('下次请求')
  const details = q('.bond details').first()
  if (!(await details.evaluate((el) => el.open))) await details.locator('summary').click()
  assert.doesNotMatch(await details.innerText(), /石榴|午后散步/)
  await click('记忆')
  await start()
  await click('导入记录 · 2')
  await click('跨批查找')
  const { hits, line } = originFields()
  await line.fill('2')
  assert.deepEqual(await hits.locator('li div').allTextContents(), [revised[0], original[0]])
  if (source === 'Codex') await shot('pair', 1100, 770)
  for (const text of [original[0], revised[0]]) {
    await hits.locator('li').filter({ hasText: text }).getByText('定位记忆').click()
    await visible(page.getByRole('group', { name: '已定位的记忆' }).getByText(text))
    await click('返回查找结果')
    assert.equal(await hits.locator('li[aria-current=true] div').innerText(), text)
  }
  await click('完成')
  await click('返回原列表')
  assert.deepEqual((await snapshot()).memories, imported)
  await mem(revised[2]).getByTitle('置顶记忆').click()
  await visible(mem(revised[2]).getByTitle('取消置顶'))
  const kept = (await snapshot()).memories.at(-1)
  assert.ok(kept.pinned && kept.importBatch.changed && !kept.enabled)
  await start()
  await click('导入记录 · 2')
  await panel().locator('.note-row').filter({ hasText: revised[0] }).getByText('撤销这批').click()
  assert.deepEqual(await panel().locator('.note-removals li').allTextContents(), [revised[0]])
  if (source === 'Codex') await shot('undo-revision', 1100, 800)
  await click('确认撤销 1 条')
  await visible(panel().getByText(/已撤销 1 条/))
  await click('完成')
  await restart()
  assert.deepEqual((await snapshot()).memories, [...saved, kept])
  if (source === 'Codex') {
    await mem(original[0]).getByLabel('启用此记忆').click()
    await visible(mem(original[0]).getByRole('checkbox', { checked: true }))
    await load(revised)
    await inspect('已启用')
    await cancel()
    await mem(original[0]).getByLabel('启用此记忆').click()
    await visible(mem(original[0]).getByRole('checkbox', { checked: false }))
    await mem(original[0]).getByTitle('编辑记忆').click()
    await q('.bond-editor textarea').fill('我喜欢青梅')
    await click('保存记忆')
    await visible(mem('我喜欢青梅'))
    const afterEdit = (await snapshot()).memories
    await load(['我讨厌青梅', revised[0]])
    await inspect('已停用 · 已改动', '我喜欢青梅')
    await click('选择无冲突项')
    assert.deepEqual(await picks(), ['选择第 2 条'])
    await shot('edited-old', 1100, 800)
    await cancel()
    assert.deepEqual((await snapshot()).memories, afterEdit)
    console.log('通过 · 同位置无关内容、其他角色、121 条分段复核、启用项及旧项后改按当前正文判定')
  }
  console.log(
    '通过 · ' +
      source +
      ' 重启再导入，自动只选新增，取消零写入，明确勾选后双向追溯，未召回，撤销只删未改新项',
  )
  await app.close()
  app = undefined
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir)
}

async function verifyReferenceImport() {
  const sample = '- [饮食偏好]\n- 我喜欢石榴\n\n[饮食偏好]: topic.md'
  const readPreview = async () => {
    await visible(panel().locator('[aria-label="笔记预览"][aria-busy="false"]'))
    return panel()
      .locator('textarea')
      .evaluateAll((fields) => fields.map((f) => f.value))
  }
  for (const source of ['Codex', 'Claude Code', 'OpenClaw']) {
    await start()
    await click(source)
    await upload(['MEMORY.md', sample])
    assert.deepEqual(await readPreview(), ['我喜欢石榴'])
    await click('选择无冲突项')
    assert.equal(await panel().locator('.note-row input:checked').count(), 1)
    await visible(panel().getByText(/文件 1 · 第 2 行/))
    if (source === 'Codex') await shot('shortcut', 1100, 810)
    assert.deepEqual((await snapshot()).memories, [])
    await accept(1)
    await click('完成')
    const saved = (await snapshot()).memories
    assert.deepEqual(
      saved.map((m) => [m.text, m.importBatch.position.line, m.enabled, m.origin]),
      [['我喜欢石榴', 2, false, source]],
    )
    if (source === 'Codex' && process.env.SU7_SHOTS)
      await page.screenshot({ path: '.tmp/notes-saved.png', scale: 'css' })
    await start()
    await click('导入记录 · 1')
    await click('撤销这批')
    await click('确认撤销 1 条')
    await visible(panel().getByText(/已撤销 1 条/))
    await click('完成')
    assert.deepEqual((await snapshot()).memories, [])
    console.log('通过 · ' + source + ' 过滤同文件简写引用，选择无冲突项后只保存第 2 行，默认停用，撤销回空')
  }
  await start()
  await upload(
    [
      'MEMORY.md',
      '[FOOD]: topic.md\n\n- [Food]\n- [周末] 学围棋\n- [别册]\n- [户外]\n- [日程]\n\n[周末]: topic.md\n<!--\n[户外]: topic.md\n-->\n~~~\n[日程]: topic.md\n~~~',
    ],
    ['MEMORY.md', '[别册]: topic.md\n\n- [food]'],
  )
  assert.deepEqual(await readPreview(), ['[周末] 学围棋', '[别册]', '[户外]', '[日程]', '[food]'])
  await shot('literal', 1100, 810)
  await page.keyboard.press('Escape')
  await panel().waitFor({ state: 'hidden' })
  assert.deepEqual((await snapshot()).memories, [])
  console.log('通过 · 前置定义忽略英文大小写，同名文件不串用，注释、围栏中的定义无效，方括号正文保留')
}

async function verifyContinueBatches() {
  const files = ['OpenClaw', 'Codex', 'Claude Code'].map((source, i) => ({
    name: ['2026-06-18.md', 'memory_summary.md', 'topic.md'][i],
    source,
    body: [
      '# 2026-06-' + (18 + i),
      '工作规则',
      '--------',
      '- 排版要求',
      '生活记录',
      '--------',
      '- [行程目录]',
      ...Array.from({ length: i === 2 ? 81 : 80 }, (_, n) => '行程 ' + (i * 80 + n + 1)),
      '',
      '[行程目录]: trips.md',
      '',
      '- `topic.md` — 主题条目',
    ].join('\n'),
  }))
  const ready = () => visible(panel().locator('[aria-label="笔记预览"][aria-busy="false"]'))
  const segment = () => visible(panel().locator('[aria-label="分段预览"][aria-busy="false"]'))
  const append = async ({ source, name, body }) => {
    await panel().getByLabel('追加来源').selectOption(source)
    const pick = page.waitForEvent('filechooser')
    await click('追加文件')
    await (await pick).setFiles({ name, mimeType: 'text/markdown', buffer: Buffer.from(body) })
  }
  async function load241() {
    await start()
    await click(files[0].source)
    await upload([files[0].name, files[0].body])
    await ready()
    await append(files[1])
    await segment()
    await append(files[2])
    await visible(panel().getByText(/共 241 条.*另过滤 9 行/))
    await segment()
    await visible(panel().getByText('已排除规则章节中的 3 行', { exact: true }))
    assert.equal((await snapshot()).memories.length, 0)
  }
  async function first() {
    await load241()
    await click('选本段无冲突项')
    await click('核对已选 120 / 120')
    await ready()
    await shot('first', 1100, 810)
    await accept(120)
    await shot('after120', 1100, 810)
    assert.equal((await snapshot()).memories.length, 120)
  }

  await load241()
  await choose(1).check()
  await shot('shortcut-segments', 1100, 810)
  await page.keyboard.press('Escape')
  await panel().waitFor({ state: 'hidden' })
  assert.deepEqual((await snapshot()).memories, [])
  await first()
  await click('继续核对 121 条')
  await segment()
  await visible(named('核对已选 0 / 120'))
  assert.equal(await panel().locator('.note-copy').first().innerText(), '行程 121')
  assert.equal(await panel().locator('.note-row input:checked').count(), 0)
  await click('选本段无冲突项')
  await click('核对已选 120 / 120')
  await ready()
  await shot('second', 720, 550)
  assert.equal((await snapshot()).memories.length, 120)
  await accept(120)
  await shot('after240', 720, 550)
  assert.equal((await snapshot()).memories.length, 240)
  await click('继续核对 1 条')
  await ready()
  assert.ok(!(await choose(1).isChecked()))
  assert.equal(await panel().getByLabel('第 1 条内容').inputValue(), '行程 241')
  await click('选择无冲突项')
  await shot('third', 1100, 810)
  assert.equal((await snapshot()).memories.length, 240)
  await accept(1)
  assert.equal(
    await panel()
      .getByText(/^继续核对/)
      .count(),
    0,
  )
  await shot('after241', 1100, 810)
  await click('完成')
  await close()
  await app.close()
  await launch()
  const saved = (await snapshot()).memories
  assert.equal(saved.length, 241)
  const batches = [saved[0], saved[120], saved[240]].map((m) => m.importBatch.id)
  assert.equal(new Set(batches).size, 3)
  saved.forEach((m, i) => {
    const file = Math.min(Math.floor(i / 80), 2)
    assert.equal(m.text, '行程 ' + (i + 1))
    assert.equal(m.origin, files[file].source + ' · 2026-06-' + (18 + file))
    assert.deepEqual(m.importBatch.position, { fileNumber: file + 1, line: i - 80 * file + 8 })
    assert.equal(m.importBatch.id, batches[Math.floor(i / 120)])
    assert.ok(!m.enabled && !m.importBatch.changed)
  })
  await q('.person').nth(1).click()
  await visible(q('.who').getByText('澄海'))
  assert.deepEqual((await snapshot()).memories, [])
  await q('.person').first().click()
  await visible(q('.who').getByText('白龙星遥'))
  await open()
  await click('下次请求')
  const details = q('.bond details').first()
  if (!(await details.evaluate((el) => el.open))) await details.locator('summary').click()
  assert.doesNotMatch(await details.innerText(), /行程/)
  await click('记忆')
  console.log('通过 · 同窗 120、120、1 条，重启逐条核对顺序、三批来源和原行号，默认停用不召回，角色隔离')
  const toggled = await verifyLocate(saved)
  await page.getByLabel('搜索记忆').fill('行程 121')
  await mem('行程 121').getByTitle('编辑记忆').click()
  await q('.bond-editor textarea').fill('保留改后记录')
  await click('保存记忆')
  const kept = (await snapshot()).memories.find((m) => m.text === '保留改后记录')
  assert.ok(kept?.importBatch.changed)
  await start()
  await click('导入记录 · 3')
  let left = (await snapshot()).memories
  for (const i of [1, 2, 0]) {
    const removing = left.filter((m) => m.importBatch.id === batches[i] && !m.importBatch.changed)
    assert.equal(removing.length, [120, 118, 1][i])
    const row = panel()
      .locator('.note-row')
      .filter({ hasText: removing.at(-1).text })
    await row.getByText('撤销这批').click()
    assert.deepEqual(
      await row.locator('.note-removals li').allTextContents(),
      removing.map((m) => m.text),
    )
    if (i === 1) await shot('remove-middle', 1100, 810)
    await click('确认撤销 ' + removing.length + ' 条')
    await visible(panel().getByText(new RegExp('已撤销 ' + removing.length + ' 条')))
    left = left.filter((m) => m.importBatch.id !== batches[i] || m.importBatch.changed)
    assert.deepEqual((await snapshot()).memories, left)
  }
  await shot('kept', 1100, 810)
  await click('完成')
  await close()
  await app.close()
  await launch()
  await open()
  assert.deepEqual((await snapshot()).memories, [kept, toggled])
  for (const m of [kept, toggled]) {
    await mem(m.text).getByTitle('删除记忆').click()
    await click('确认')
    await mem(m.text).waitFor({ state: 'hidden' })
  }
  assert.deepEqual((await snapshot()).memories, [])
  console.log(
    '通过 · 先撤中批 118 条，再撤末批 1 条和首批 120 条，重启仅留改写的第 121 条和切换过的第 199 条',
  )
}

async function verifyLocate(saved) {
  const target = saved[198]
  assert.equal(target.text, '行程 199')
  assert.equal(target.origin, 'Claude Code · 2026-06-20')
  assert.deepEqual(target.importBatch.position, { fileNumber: 3, line: 46 })
  const search = page.getByLabel('搜索记忆')
  const category = page.getByLabel('筛选分类')
  assert.equal(await q('.bond .memory').count(), 40)
  assert.equal(await mem('行程 199').count(), 0)
  await search.fill('未匹配的文字')
  await category.selectOption('称呼')
  assert.equal(await q('.bond .memory').count(), 0)
  await start()
  await click('导入记录 · 3')
  await shot('history-all', 1100, 810)
  await click('跨批查找')
  const { hits, tool, date, file, line } = originFields()
  const count = panel().locator('.note-pager [role=status]')
  await visible(count.getByText('241 条 · 第 1 / 13 页'))
  await line.fill('46')
  assert.deepEqual((await hits.locator('li div').allTextContents()).sort(), [
    '行程 119',
    '行程 199',
    '行程 39',
  ])
  await shot('all-three', 1100, 810)
  await click('清除条件')
  await tool.selectOption('Claude Code')
  assert.equal(await count.innerText(), '81 条 · 第 1 / 5 页')
  await click('下一页')
  assert.equal(await count.innerText(), '81 条 · 第 2 / 5 页')
  const onPage = await hits.locator('li div').first().innerText()
  await hits.getByText('定位记忆').first().click()
  await visible(page.getByRole('group', { name: '已定位的记忆' }))
  await click('返回查找结果')
  assert.equal(await count.innerText(), '81 条 · 第 2 / 5 页')
  assert.equal(await hits.locator('li[aria-current=true] div').innerText(), onPage)
  assert.deepEqual((await snapshot()).memories, saved)
  await date.fill('2026-06-19')
  assert.equal(await named('定位记忆').count(), 0)
  await date.fill('2026-06-20')
  assert.equal(await count.innerText(), '81 条 · 第 1 / 5 页')
  await file.selectOption('2')
  assert.equal(await named('定位记忆').count(), 0)
  await file.selectOption('3')
  await line.fill('0')
  await visible(hits.getByText(/整数行号/))
  await line.fill('46')
  assert.deepEqual(await hits.locator('li div').allTextContents(), [target.text])
  assert.match(await hits.innerText(), /Claude Code · 2026-06-20 · 本批文件 3 · 第 46 行/)
  await shot('narrow', 720, 550)
  await shot('all-hit', 1100, 810)
  await click('定位记忆')
  const located = page.getByRole('group', { name: '已定位的记忆' })
  const check = async (m) => {
    await visible(located)
    await page.waitForFunction(() => document.activeElement?.matches('.bond .memory'))
    assert.deepEqual(await q('.bond .memory .raw').allTextContents(), [m.text])
    const text = await located.innerText()
    assert.match(text, /Claude Code/)
    assert.ok(text.includes('本批文件 3 · 第 ' + m.importBatch.position.line + ' 行'))
    assert.match(text, /已停用/)
    assert.deepEqual((await snapshot()).memories, saved)
  }
  await check(target)
  if (process.env.SU7_SHOTS) await page.screenshot({ path: '.tmp/notes-focus.png', scale: 'css' })
  await page.keyboard.press('Tab')
  assert.ok(await located.getByLabel('启用此记忆').evaluate((el) => el === document.activeElement))
  await click('返回查找结果')
  assert.deepEqual(await Promise.all([tool, date, file, line].map((f) => f.inputValue())), [
    'Claude Code',
    '2026-06-20',
    '3',
    '46',
  ])
  assert.equal(await hits.locator('li[aria-current=true] div').innerText(), target.text)
  await shot('resumed', 1100, 810)
  await click('定位记忆')
  await check(target)
  console.log(
    '通过 · 重启后跨批从 241 条按原行号找到 3 条，来源与日期筛出 81 条，文件与行号锁定第 199 条，返回恢复条件和当前项',
  )
  await click('查看本批')
  const batch = page.getByRole('dialog', { name: '本批来源' })
  const row = batch.locator('.note-origins li').filter({ hasText: target.text })
  const find = page.getByLabel('查找本批记忆')
  await find.fill('无匹配行')
  await visible(batch.getByText('本批没有匹配的记忆。'))
  assert.equal(await named('定位记忆').count(), 0)
  await find.fill('claude code')
  assert.equal(await named('定位记忆').count(), 80)
  await find.fill('第 46 行')
  await visible(row)
  assert.match(await row.innerText(), /Claude Code · 2026-06-20 · 本批文件 3 · 第 46 行/)
  await visible(row.getByText('已停用'))
  await row.getByText('定位记忆').click()
  await check(target)
  await click('返回查找结果')
  assert.equal(await line.inputValue(), '46')
  assert.equal(await hits.locator('li[aria-current=true] div').innerText(), target.text)
  await click('定位记忆')
  await check(target)
  // Same card and a neighbour via the reverse link, without changing either one.
  for (const m of [target, saved[199], target]) {
    await click('查看本批')
    await find.fill(m.text)
    await click('定位记忆')
    await check(m)
  }
  let kept
  for (const enabled of [true, false]) {
    await toggle('启用此记忆', enabled)
    const { memories } = await snapshot()
    assert.deepEqual(
      memories.filter((m) => m.id !== target.id),
      saved.filter((m) => m.id !== target.id),
    )
    kept = memories.find((m) => m.id === target.id)
    assert.equal(kept.enabled, enabled)
    assert.deepEqual(kept.importBatch, { ...target.importBatch, changed: true })
    await click('下次请求')
    assert.deepEqual(
      await q('.bond-options .why-recall .raw').allTextContents(),
      enabled ? [target.text] : [],
    )
    const system = await q('.bond details').first().locator('p.raw').textContent()
    assert.deepEqual(system.match(/行程 \d+/g) ?? [], enabled ? [target.text] : [])
    if (process.env.SU7_SHOTS)
      await page.screenshot({ path: enabled ? '.tmp/notes-on.png' : '.tmp/notes-off.png', scale: 'css' })
    await click('记忆')
    await visible(located)
  }
  await click('返回原列表')
  assert.equal(await search.inputValue(), '未匹配的文字')
  assert.equal(await category.inputValue(), '称呼')
  assert.equal(await q('.bond .memory').count(), 0)
  await category.selectOption('')
  console.log(
    '通过 · 从中批穿过搜索、分类和首屏限制定位，往返同批不写入，单条启停与下次请求一致，返回恢复筛选',
  )
  return kept
}

function originFields() {
  const field = (name) => panel().getByLabel(name, { exact: true })
  return {
    hits: panel().getByRole('list', { name: '跨批查找结果' }),
    tool: panel().getByRole('combobox', { name: '工具来源', exact: true }),
    date: field('笔记日期'),
    file: panel().getByRole('combobox', { name: '本批文件', exact: true }),
    line: field('原行号'),
  }
}

async function verifyTwinPositions() {
  const a = '周末整理书架',
    b = '傍晚去看晚霞',
    extra = '午后喝一杯茶'
  for (const rows of [[a, extra], [b]]) {
    await start()
    await upload(['MEMORY.md', ['# 2026-06-20', ...rows].join('\n')])
    await click('选择无冲突项')
    await accept(rows.length)
    await click('完成')
  }
  const saved = (await snapshot()).memories
  assert.deepEqual(
    saved.map((m) => m.text),
    [a, extra, b],
  )
  assert.notEqual(saved[0].importBatch.id, saved[2].importBatch.id)
  const { hits, tool, date, file, line } = originFields()
  const locate = (text) => hits.locator('li').filter({ hasText: text }).getByText('定位记忆').click()
  const atBoth = async () => {
    await click('跨批查找')
    await tool.selectOption('Codex')
    await date.fill('2026-06-20')
    await file.selectOption('1')
    await line.fill('2')
  }
  await start()
  await click('导入记录 · 2')
  await atBoth()
  assert.deepEqual(await hits.locator('li div').allTextContents(), [b, a])
  assert.equal(await hits.getByText(/导入于/).count(), 2)
  await shot('twins', 1100, 810)
  await locate(a)
  await visible(mem(a))
  assert.deepEqual((await snapshot()).memories, saved)
  await mem(a).getByTitle('置顶记忆').click()
  await visible(mem(a).getByTitle('取消置顶'))
  const [kept] = (await snapshot()).memories
  assert.ok(kept.id === saved[0].id && kept.importBatch.changed && !kept.enabled)
  await click('返回查找结果')
  await visible(hits.locator('li[aria-current=true]').getByText(/已改动/))
  await locate(b)
  await visible(mem(b))
  assert.deepEqual((await snapshot()).memories, [kept, saved[1], saved[2]])
  await click('返回查找结果')
  await click('返回批次')
  await panel().locator('.note-row').filter({ hasText: extra }).getByText('撤销这批').click()
  assert.ok(await named('跨批查找').isDisabled())
  await click('确认撤销 1 条')
  await visible(panel().getByText(/已撤销 1 条/))
  await click('完成')
  assert.deepEqual((await snapshot()).memories, [kept, saved[2]])
  await visible(page.getByRole('group', { name: '已定位的记忆' }).getByText(b))
  await mem(b).getByTitle('删除记忆').click()
  await click('确认')
  await mem(b).waitFor({ state: 'hidden' })
  assert.equal(await named('返回查找结果').count(), 0)
  assert.equal(await page.getByRole('group', { name: '已定位的记忆' }).count(), 0)
  assert.deepEqual((await snapshot()).memories, [kept])
  await start()
  await click('导入记录 · 1')
  await atBoth()
  assert.deepEqual(await hits.locator('li div').allTextContents(), [a])
  await shot('survivor', 1100, 810)
  await click('完成')
  // Deletion blocks reimport of the same text. A new row can reuse its coordinates.
  await start()
  await upload(['MEMORY.md', '# 2026-06-20\n' + b])
  await visible(panel().getByText(/已有候选或曾被忽略/))
  assert.ok(await choose(1).isDisabled())
  await page.keyboard.press('Escape')
  const c = '雨天读本小说'
  await start()
  await upload(['MEMORY.md', '# 2026-06-20\n' + c])
  await click('选择无冲突项')
  await accept(1)
  await atBoth()
  await locate(c)
  await visible(mem(c))
  const newer = (await snapshot()).memories.at(-1)
  assert.notEqual(newer.id, saved[2].id)
  await click('返回查找结果')
  await page.keyboard.press('Escape')
  await click('撤销这批')
  await click('确认撤销 1 条')
  await visible(panel().getByText(/已撤销 1 条/))
  await atBoth()
  assert.deepEqual(await hits.locator('li div').allTextContents(), [a])
  assert.equal(await hits.locator('li[aria-current=true]').count(), 0)
  await click('完成')
  assert.equal(await page.getByRole('group', { name: '已定位的记忆' }).count(), 0)
  assert.deepEqual((await snapshot()).memories, [kept])
  // Two roles with the very same tool, date, file number and line.
  await close()
  await q('.person').nth(1).click()
  await visible(q('.who').getByText('澄海'))
  await open()
  const other = '清晨欣赏日出'
  await start()
  await upload(['MEMORY.md', '# 2026-06-20\n' + other])
  await click('选择无冲突项')
  await accept(1)
  await atBoth()
  assert.deepEqual(await hits.locator('li div').allTextContents(), [other])
  await locate(other)
  await mem(other).getByTitle('删除记忆').click()
  await click('确认')
  await mem(other).waitFor({ state: 'hidden' })
  await close()
  await q('.person').first().click()
  await visible(q('.who').getByText('白龙星遥'))
  await open()
  await start()
  await click('导入记录 · 1')
  await atBoth()
  assert.deepEqual(await hits.locator('li div').allTextContents(), [a])
  await click('完成')
  assert.deepEqual((await snapshot()).memories, [kept])
  console.log('通过 · 两个角色同工具、同日期、同文件序号、同行号互不串用')
  await mem(a).getByTitle('删除记忆').click()
  await click('确认')
  await mem(a).waitFor({ state: 'hidden' })
  assert.deepEqual((await snapshot()).memories, [])
  console.log(
    '通过 · 两短批同来源同位置分列，可分别定位，撤销保留置顶项，删除或撤销当前条目退出定位，复查只剩原条目',
  )
}

async function verifyLocatedConflict() {
  const old = '我喜欢杨梅'
  const target = '我讨厌杨梅'
  await click('添加记忆')
  await q('.bond-editor textarea').fill(old)
  await click('保存记忆')
  await visible(mem(old).getByRole('checkbox', { name: '启用此记忆', checked: true }))
  await start()
  await upload(['MEMORY.md', target])
  await visible(panel().getByText('可能冲突 · ' + old, { exact: true }))
  await choose(1).check()
  await accept(1)
  const before = (await snapshot()).memories
  assert.ok(before[0].enabled && !before[1].enabled && !before[1].importBatch.changed)
  await click('完成')
  await mem(target).getByText('查看本批').click()
  await page
    .getByRole('dialog', { name: '本批来源' })
    .locator('.note-origins li')
    .filter({ hasText: target })
    .getByRole('button', { name: '定位记忆', exact: true })
    .click()
  const located = page.getByRole('group', { name: '已定位的记忆' })
  const enable = mem(target).getByLabel('启用此记忆')
  const clash = page.getByRole('dialog', { name: '核对已有记忆' })
  await visible(located)
  assert.deepEqual(await q('.bond .memory .raw').allTextContents(), [target])
  assert.deepEqual((await snapshot()).memories, before)
  await enable.click()
  await visible(clash)
  assert.deepEqual(await clash.locator('.compare-list .raw').allTextContents(), [old, target])
  if (process.env.SU7_SHOTS) {
    await q('.toast').waitFor({ state: 'hidden' })
    await page.screenshot({ path: '.tmp/notes-clash.png', scale: 'css' })
  }
  await click('取消')
  await clash.waitFor({ state: 'hidden' })
  await visible(located)
  assert.ok(!(await enable.isChecked()))
  assert.deepEqual((await snapshot()).memories, before)
  await close()
  await q('.person').nth(1).click()
  await visible(q('.who').getByText('澄海'))
  await open()
  assert.equal(await q('.bond .memory').count(), 0)
  await start()
  await click('导入记录 · 0')
  assert.equal(await named('跨批查找').count(), 0)
  await visible(panel().getByText('这个角色还没有保留的导入记录。'))
  await click('完成')
  await close()
  await q('.person').first().click()
  await visible(q('.who').getByText('白龙星遥'))
  await open()
  assert.equal(await located.count(), 0)
  await mem(target).getByText('查看本批').click()
  await click('定位记忆')
  await visible(located)
  await enable.click()
  await click('保存并停用旧项')
  await visible(mem(target).getByText(/下次会带入/))
  await visible(located)
  const retired = { ...before[0], enabled: false }
  assert.deepEqual((await snapshot()).memories, [
    retired,
    { ...before[1], enabled: true, importBatch: { ...before[1].importBatch, changed: true } },
  ])
  await mem(target).getByTitle('删除记忆').click()
  await click('确认')
  await visible(mem(old).getByText('已停用', { exact: true }))
  assert.equal(await located.count(), 0)
  assert.equal(await named('返回原列表').count(), 0)
  assert.deepEqual((await snapshot()).memories, [retired])
  await mem(old).getByTitle('删除记忆').click()
  await click('确认')
  await mem(old).waitFor({ state: 'hidden' })
  assert.deepEqual((await snapshot()).memories, [])
  console.log('通过 · 定位后取消冲突不写入，明确确认才停用旧项，删除定位项后回到原列表')
}

async function verifyPendingDraft() {
  const ready = () => visible(panel().locator('[aria-label="笔记预览"][aria-busy="false"]'))
  const segment = () => visible(panel().locator('[aria-label="分段预览"][aria-busy="false"]'))
  const marker = '未确认的合成改稿'
  const body = [
    '起初的文本',
    '我讨厌石榴',
    '我喜欢石榴。',
    ...Array.from({ length: 118 }, (_, i) => '填充 ' + i),
  ].join('\n')
  await start()
  await upload(['MEMORY.md', '我喜欢石榴'], ['MEMORY.md', body])
  await segment()
  await choose(1).check()
  await choose(2).check()
  await click('核对已选 2 / 120')
  await ready()
  await click('文件来源')
  await panel().getByLabel('文件 2 的来源').selectOption('Claude Code')
  await click('返回预览')
  await ready()
  assert.ok(!(await choose(2).isChecked()))
  await panel().getByLabel('第 2 条内容').fill('稍后保存的改稿')
  await ready()
  // The opposite preference wasn't selected. Its file has just changed source.
  const peer = panel().locator('#note-conflict-0')
  assert.match(await peer.innerText(), /我讨厌石榴/)
  assert.match(await peer.innerText(), /同批待核 · Claude Code · 文件 2 · 第 2 行/)
  assert.ok(!(await choose(1).isChecked()))
  assert.ok(await named('确认导入 0 条').isDisabled())
  await choose(1).check()
  await accept(1)
  await click('跨批查找')
  assert.ok(await named('定位记忆').isDisabled())
  await shot('guard-all', 720, 550)
  await page.keyboard.press('Escape')
  await click('查看来源')
  assert.ok(await named('定位记忆').isDisabled())
  await visible(panel().getByText(/还有 121 条待核对/))
  await shot('guard', 720, 550)
  await click('继续核对 121 条')
  await segment()
  assert.equal(await panel().locator('#body-0').innerText(), '稍后保存的改稿')
  assert.match(await panel().locator('#file-3').innerText(), /Claude Code · 文件 2/)
  assert.ok(await choose(3).isDisabled())
  await visible(panel().getByText(/可能冲突.*我喜欢石榴/))
  await click('选本段无冲突项')
  assert.ok(!(await choose(2).isChecked()))
  await click('清空选择')
  await choose(1).check()
  await shot('recheck', 1100, 810)
  await click('核对已选 1 / 120')
  await ready()
  assert.match(await panel().locator('.note-location').innerText(), /Claude Code · 文件 2 · 第 1 行/)
  await accept(1)
  await click('继续核对 120 条')
  await ready()
  await visible(panel().getByText(/可能冲突.*我喜欢石榴/))
  assert.ok(await choose(2).isDisabled())
  await panel().getByLabel('第 3 条内容', { exact: true }).fill(marker)
  await ready()
  await choose(1).check()
  await choose(3).check()
  await click('文件来源')
  assert.equal(await panel().locator('.note-file select').count(), 1)
  await panel().getByLabel('文件 2 的来源').selectOption('OpenClaw')
  await click('返回预览')
  await ready()
  await visible(panel().getByText(/可能冲突.*我喜欢石榴/))
  assert.equal(await choose(1).isChecked(), false)
  assert.ok(await choose(2).isDisabled())
  assert.equal(await choose(3).isChecked(), false)
  assert.equal(await panel().getByLabel('第 3 条内容', { exact: true }).inputValue(), marker)
  assert.match(await panel().locator('.note-location').last().innerText(), /OpenClaw · 文件 2 · 第 121 行/)
  await shot('origin-120', 1100, 840)
  await click('选择无冲突项')
  assert.ok(!(await choose(1).isChecked()))
  assert.ok(await choose(3).isChecked())
  await shot('cancel-pending', 1100, 810)
  await page.keyboard.press('Escape')
  await panel().waitFor({ state: 'hidden' })
  await close()
  await app.close()
  const db = readFileSync(resolve(dir, 'companion.sqlite'))
  assert.ok(db.includes('稍后保存的改稿'))
  assert.ok(!db.includes(marker) && !db.includes('填充 117') && !db.includes('起初的文本'))
  await launch()
  await open()
  const saved = (await snapshot()).memories
  assert.deepEqual(
    saved.map((m) => m.text),
    ['我喜欢石榴', '稍后保存的改稿'],
  )
  assert.ok(saved.every((m) => !m.enabled))
  assert.deepEqual(saved[1].importBatch.position, { fileNumber: 2, line: 1 })
  assert.equal(saved[1].origin, 'Claude Code')
  await start()
  await visible(named('选择本地文件'))
  await click('导入记录 · 2')
  assert.equal(
    await panel()
      .getByText(/^继续核对/)
      .count(),
    0,
  )
  for (const text of ['稍后保存的改稿', '我喜欢石榴']) {
    await panel().locator('.note-row').filter({ hasText: text }).getByText('撤销这批').click()
    await click('确认撤销 1 条')
    await panel().locator('.note-row').filter({ hasText: text }).waitFor({ state: 'hidden' })
  }
  await click('完成')
  assert.deepEqual((await snapshot()).memories, [])
  console.log('通过 · 跨批保留改稿和文件来源，分段及普通预览均重查冲突、禁选已有项，取消后重启无余稿')
}

async function verifyUnderlinedRules() {
  const rules = ['MEMORY.md', '工作规则\n--------\n- 表头统一居中\n生活记录\n--------\n- 我正在学围棋']
  const index = ['MEMORY.md', '## 索引\n- `topic.md` — 主题条目\n## 偏好\n- 喜欢围棋规则']
  const positions = [
    ['我正在学围棋', 1, 6],
    ['喜欢围棋规则', 2, 4],
  ]
  for (const source of ['Codex', 'Claude Code', 'OpenClaw']) {
    await start()
    await click(source)
    await upload(rules, index)
    await visible(panel().locator('[aria-label="笔记预览"][aria-busy="false"]'))
    await visible(panel().getByText('已排除规则章节中的 1 行', { exact: true }))
    assert.deepEqual(
      await panel()
        .locator('textarea')
        .evaluateAll((fields) => fields.map((f) => f.value)),
      positions.map(([text]) => text),
    )
    await click('选择无冲突项')
    assert.equal(await panel().locator('.note-row input:checked').count(), 2)
    assert.deepEqual((await snapshot()).memories, [])
    if (source === 'Codex') await shot('underline-preview')
    await accept(2)
    await click('完成')
    await close()
    await app.close()
    await launch()
    await open()
    const saved = (await snapshot()).memories
    assert.deepEqual(
      saved.map((m) => [m.text, m.importBatch.position.fileNumber, m.importBatch.position.line]),
      positions,
    )
    assert.ok(
      saved.every((m) => !m.enabled && m.origin === source && m.importBatch.id === saved[0].importBatch.id),
    )
    await start()
    await click('导入记录 · 1')
    await click('撤销这批')
    await click('确认撤销 2 条')
    await visible(panel().getByText(/已撤销 2 条/))
    await click('完成')
    assert.deepEqual((await snapshot()).memories, [])
    console.log(
      '通过 · ' +
        source +
        ' 排除下划线规则章节与文件索引，一键选择后重启只留文件 1 第 6 行、文件 2 第 4 行，按批撤销后为空',
    )
  }
}

async function verifyAppendSources() {
  const ready = () => visible(panel().locator('[aria-label="笔记预览"][aria-busy="false"]'))
  const segment = () => visible(panel().locator('[aria-label="分段预览"][aria-busy="false"]'))
  const origin = panel().getByLabel('追加来源')
  const append = async (...files) => {
    const chooser = page.waitForEvent('filechooser')
    await click('追加文件')
    await (
      await chooser
    ).setFiles(
      files.map(([name, body]) => ({ name, mimeType: 'text/markdown', buffer: Buffer.from(body) })),
    )
  }
  const diary = ['2026-06-18.md', '# 周末\n- 去看海\n- 我喜欢石榴\n- 集邮']
  const summary = [
    'memory_summary.md',
    ['# 2026-06-19', '晨读', '集邮。', ...Array.from({ length: 115 }, (_, i) => '行程 ' + i)].join('\n'),
  ]
  const topic = ['topic.md', '# 2026-06-20\n[目录](index.md)\n我讨厌石榴']
  const first = panel().getByLabel('第 1 条内容', { exact: true })
  await start()
  await click('OpenClaw')
  const warning = panel().getByRole('alert')
  const beforeAppend = (await snapshot()).memories
  await upload(diary, [diary[0], Buffer.from([0xc3, 0x28])])
  await visible(warning.filter({ hasText: /本次第 2 份.*无法读取/ }))
  assert.equal(await first.count(), 0)
  await upload(diary)
  await first.fill('周六去看海')
  await click('选择无冲突项')
  assert.equal(await origin.inputValue(), 'OpenClaw')
  await append(summary)
  await visible(panel().getByRole('alert').filter({ hasText: 'OpenClaw' }))
  await shot('append-invalid', 720, 550)
  await origin.selectOption('Codex')
  await origin.focus()
  await origin.press('Tab')
  assert.ok(await named('追加文件').evaluate((el) => el === document.activeElement))
  await append()
  assert.equal(await origin.inputValue(), 'Codex')
  assert.equal(await first.inputValue(), '周六去看海')
  assert.ok(await named('确认导入 3 条').isEnabled())
  await shot('append-before')
  await append(summary, [summary[0], '---\ntype: rule\n---\n不应显示的内容'])
  await visible(warning.filter({ hasText: /本次第 2 份.*不支持规则文件.*原预览已保留/ }))
  assert.doesNotMatch(await warning.innerText(), /memory_summary|不应显示的内容/)
  assert.equal(await origin.inputValue(), 'Codex')
  assert.equal(await first.inputValue(), '周六去看海')
  assert.ok(await choose(1).isChecked())
  assert.equal(await choose(4).count(), 0)
  assert.deepEqual((await snapshot()).memories, beforeAppend)
  await shot('append-same-name', 720, 550)
  await append([summary[0], '---\n未闭合'], summary)
  await visible(warning.filter({ hasText: /本次第 1 份.*资料栏没有结束/ }))
  assert.ok(await named('确认导入 3 条').isEnabled())
  await append(summary)
  await visible(choose(120))
  await ready()
  assert.equal(await warning.count(), 0)
  console.log('通过 · 同名笔记首选与追加失败按本次序号定位，改稿和勾选不变，整组重选后警告清除')
  assert.equal(await choose(121).count(), 0)
  assert.equal(await first.inputValue(), '周六去看海')
  assert.ok((await choose(1).isChecked()) && (await choose(2).isChecked()))
  assert.ok(!(await choose(3).isChecked()) && !(await choose(5).isChecked()))
  await choose(4).check()
  await choose(5).check()
  await origin.selectOption('Claude Code')
  await append(topic, ['AGENTS.md', '跳过'])
  await visible(panel().getByRole('alert').filter({ hasText: '本次第 2 份' }))
  assert.equal(await origin.inputValue(), 'Claude Code')
  assert.ok(await named('确认导入 4 条').isEnabled())
  await shot('append-retry')
  await append(topic)
  await segment()
  assert.equal(await origin.inputValue(), 'Claude Code')
  assert.equal(await panel().locator('#body-0').innerText(), '周六去看海')
  await click('末条')
  await choose(121).check()
  const search = panel().getByLabel('查找正文或日期')
  await search.fill('石榴')
  await segment()
  await origin.selectOption('Codex')
  await append(['more.md', '夜跑'])
  const filter = panel().getByLabel('筛选文件')
  await filter.locator('option[value="3"]').waitFor({ state: 'attached' })
  await segment()
  assert.equal(await search.inputValue(), '石榴')
  assert.ok((await choose(2).isChecked()) && (await choose(121).isChecked()))
  assert.equal(await panel().locator('.note-row').count(), 2)
  await shot('append-filter', 720, 550)
  await search.fill('')
  await filter.selectOption('3')
  await visible(panel().locator('#file-121').filter({ hasText: 'Codex · 文件 4' }))
  await click('核对已选 5 / 120')
  await ready()
  assert.equal(await origin.count(), 0)
  assert.ok(!(await choose(2).isChecked()) && !(await choose(5).isChecked()))
  assert.ok(await named('确认导入 3 条').isEnabled())
  await choose(5).check()
  assert.deepEqual(await panel().locator('.note-location').allTextContents(), [
    '第 1 条 · OpenClaw · 文件 1 · 第 2 行',
    '第 2 条 · OpenClaw · 文件 1 · 第 3 行',
    '第 3 条 · Codex · 文件 2 · 第 2 行',
    '第 4 条 · Codex · 文件 2 · 第 3 行',
    '第 5 条 · Claude Code · 文件 3 · 第 3 行',
  ])
  await shot('append-review', 1100, 900)
  assert.equal((await snapshot()).memories.length, 0)
  console.log(
    '通过 · 先选 OpenClaw，追加 Codex、Claude Code。取消与错选保留改稿，120 到 121 条查重、冲突重选，分段再追加保留搜索',
  )

  await accept(4)
  await click('完成')
  await close()
  await app.close()
  await launch()
  await open()
  const saved = (await snapshot()).memories
  assert.deepEqual(
    saved.map((m) => [m.text, m.origin, m.importBatch.position.fileNumber, m.importBatch.position.line]),
    [
      ['周六去看海', 'OpenClaw · 2026-06-18', 1, 2],
      ['晨读', 'Codex · 2026-06-19', 2, 2],
      ['集邮。', 'Codex · 2026-06-19', 2, 3],
      ['我讨厌石榴', 'Claude Code · 2026-06-20', 3, 3],
    ],
  )
  assert.ok(saved.every((m) => !m.enabled && m.importBatch.id === saved[0].importBatch.id))
  await start()
  await click('导入记录 · 1')
  await click('查看来源')
  await shot('append-history')
  await click('收起来源')
  await click('撤销这批')
  await click('确认撤销 4 条')
  await visible(panel().getByText(/已撤销 4 条/))
  await click('完成')
  assert.equal((await snapshot()).memories.length, 0)
  console.log('通过 · 混合追加确认后重启仅保留所选四条，默认停用，三来源日期和原行号一致，撤销后为空')
}

async function verifyConflictEdits() {
  const before = (await snapshot()).memories
  const ready = () => visible(panel().locator('[aria-label="笔记预览"][aria-busy="false"]'))
  const edit = async (i, text) => {
    await panel()
      .getByLabel('第 ' + i + ' 条内容')
      .fill(text)
    await ready()
  }
  const picked = async (...ids) => {
    await ready()
    const selected = panel().locator('.note-row input:checked')
    assert.deepEqual(
      await selected.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label'))),
      ids.map((id) => '选择第 ' + id + ' 条'),
    )
    assert.equal(await named('确认导入 ' + ids.length + ' 条').isEnabled(), ids.length > 0)
  }
  const cancel = async () => {
    await page.keyboard.press('Escape')
    await panel().waitFor({ state: 'hidden' })
    assert.deepEqual((await snapshot()).memories, before)
  }
  const file = (text) => ['MEMORY.md', text]
  await start()
  await upload(file('我喜欢石榴\n远足'))
  await click('选择无冲突项')
  await picked(1, 2)
  await edit(2, '我讨厌石榴')
  await picked()
  await visible(panel().getByText(/改写后发现冲突，已取消 2 条勾选/))
  assert.equal(await panel().locator('.note-conflict').count(), 2)
  await shot('recheck', 720, 550)
  await choose(2).check()
  await picked(2)
  await accept(1)
  await click('完成')
  await close()
  await app.close()
  await launch()
  await open()
  const saved = (await snapshot()).memories
  assert.deepEqual(saved.slice(0, -1), before)
  const last = saved.at(-1)
  assert.equal(last.text, '我讨厌石榴')
  assert.equal(last.enabled, false)
  assert.deepEqual(last.importBatch.position, { fileNumber: 1, line: 2 })
  await start()
  await click('导入记录 · 1')
  await click('撤销这批')
  await click('确认撤销 1 条')
  await visible(panel().getByText(/已撤销 1 条/))
  await click('完成')
  assert.deepEqual((await snapshot()).memories, before)
  console.log('通过 · 两条自动勾选后改成相反偏好，确认归零，重选、重启仅留第二行，默认停用，可撤销')

  for (const n of [120, 121]) {
    await start()
    const filler = Array.from({ length: n - 2 }, (_, i) => '行程 ' + i)
    await upload(file(['我喜欢石榴', ...filler, '远足'].join('\n')))
    await choose(1).check()
    await choose(2).check()
    if (n === 121) await click('下一段')
    await choose(n).check()
    if (n === 121) await click('核对已选 3 / 120')
    const end = n === 120 ? 120 : 3
    await picked(1, 2, end)
    await edit(end, '我讨厌石榴')
    await picked(2)
    await choose(1).check()
    await choose(end).check()
    await edit(2, '整理相册')
    await picked(1, 2, end)
    await edit(end, '我不喜欢石榴')
    await picked(2)
    await cancel()
  }
  console.log('通过 · 120 和 121 条改稿仅清除受影响勾选，明确重选后改无关行不丢选择，再改冲突项仍需核对')

  await start()
  await upload(file('远足\n读书'))
  await click('选择无冲突项')
  await edit(1, '我讨厌乌龙茶')
  await picked(2)
  await visible(panel().getByText('可能冲突 · 我喜欢乌龙茶'))
  await choose(1).check()
  await edit(1, '我不喜欢乌龙茶')
  await picked(2)
  await cancel()

  await start()
  await upload(file('我喜欢石榴\n读书'))
  await click('选择无冲突项')
  await upload(file('我讨厌石榴\n写字'))
  await visible(choose(4))
  await picked(2)
  await visible(panel().getByText(/追加后发现冲突，已取消 1 条勾选/))
  await choose(1).check()
  await choose(4).check()
  // The first conflict hint for row 1 stays the same when row 4 also conflicts.
  await edit(4, '我不喜欢石榴')
  await picked(2)
  await cancel()
  console.log('通过 · 已启用记忆、追加文件和相同首条提示下的新增冲突均要求复核，取消零写入')
}

async function verifySavedPositions() {
  const before = await snapshot()
  await start()
  const pair = [
    ['MEMORY.md', '# 2026-06-18\n## 工作规则\n- 表头统一居中\n## 生活记录\n- 周六去看海'],
    ['MEMORY.md', '# 2026-06-18\n[目录](./topic.md)\n\n## 工作规则\n- 先列摘要\n## 生活记录\n- 周日去爬山'],
  ]
  await upload(...pair)
  await click('选择无冲突项')
  await visible(named('确认导入 2 条'))
  assert.deepEqual(await panel().locator('.note-location').allTextContents(), [
    '第 1 条 · Codex · 文件 1 · 第 5 行',
    '第 2 条 · Codex · 文件 2 · 第 7 行',
  ])
  await accept(2)
  await click('完成')
  const saved = (await snapshot()).memories
  assert.deepEqual(
    saved.map((m) => m.importBatch.position),
    [
      { fileNumber: 1, line: 5 },
      { fileNumber: 2, line: 7 },
    ],
  )
  assert.ok(
    saved.every(
      (m) =>
        !m.enabled && m.origin === 'Codex · 2026-06-18' && m.importBatch.id === saved[0].importBatch.id,
    ),
  )
  await close()
  await app.close()
  await launch()
  await open()
  assert.equal((await snapshot()).person, before.person)
  assert.deepEqual((await snapshot()).memories, saved)
  const positions = ['本批文件 1 · 第 5 行', '本批文件 2 · 第 7 行']
  for (const [i, text] of ['周六去看海', '周日去爬山'].entries()) {
    assert.equal(await mem(text).locator('.memory-position').innerText(), positions[i])
    await mem(text).getByText('查看本批').click()
    const batch = q('dialog[aria-label="本批来源"]')
    await visible(batch)
    assert.equal(await batch.locator('li[aria-current=true] div').innerText(), text)
    assert.deepEqual(await batch.locator('li div').allTextContents(), ['周六去看海', '周日去爬山'])
    await page.keyboard.press('Escape')
    await batch.waitFor({ state: 'hidden' })
  }
  await start()
  await click('导入记录 · 1')
  await click('查看来源')
  const info = panel().locator('.note-origins')
  assert.deepEqual(
    await info.locator('small').allTextContents(),
    positions.map((p) => 'Codex · 2026-06-18 · ' + p),
  )
  assert.doesNotMatch(await info.innerText(), /MEMORY\.md|表头统一居中|先列摘要|topic\.md/)
  await shot('positions', 720, 550)
  await click('收起来源')
  await click('撤销这批')
  await click('确认撤销 2 条')
  await visible(panel().getByText(/已撤销 2 条/))
  await click('完成')
  assert.deepEqual((await snapshot()).memories, before.memories)
  console.log(
    '通过 · 同来源同日同名，两份合选跳过规则和索引，重启后从卡片定位当前项、查同批及撤销，原行号 5 和 7 不变',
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

// Same basename and equivalent text. File order must not decide the winner.
async function verifyChoice() {
  const ready = () => visible(panel().locator('[aria-label="笔记预览"][aria-busy="false"]'))
  const cancel = async () => {
    await page.keyboard.press('Escape')
    await panel().waitFor({ state: 'hidden' })
  }
  const saved = []
  assert.equal((await snapshot()).memories.length, 0)
  for (const source of ['Codex', 'Claude Code', 'OpenClaw']) {
    const text = '我喜欢海风（' + source + '）'
    const older = ['MEMORY.md', '## 2026-06-18\n- ' + text]
    const newer = ['MEMORY.md', '## 周末\n### 2026-06-20\n- ' + text + '。']
    for (const reversed of [true, false]) {
      await start()
      await click(source)
      await upload(...(reversed ? [newer, older] : [older, newer]))
      await ready()
      assert.ok((await choose(1).isEnabled()) && (await choose(2).isEnabled()))
      assert.ok(!(await choose(1).isChecked()) && !(await choose(2).isChecked()))
      assert.ok(await named('选择无冲突项').isDisabled())
      const target = reversed ? 1 : 2
      const other = 3 - target
      await choose(target).check()
      await click('对照第 1 条的重复项')
      const meta = panel().locator('.note-location')
      assert.match(await meta.nth(target - 1).innerText(), /第 3 行/)
      assert.match(await meta.nth(other - 1).innerText(), /第 2 行/)
      assert.ok((await meta.nth(target - 1).innerText()).includes('文件 ' + target))
      await choose(other).press('Space')
      assert.ok((await choose(other).isChecked()) && !(await choose(target).isChecked()))
      await choose(target).press('Space')
      assert.ok((await choose(target).isChecked()) && !(await choose(other).isChecked()))
      if (source === 'Codex' && !reversed) await shot('choice-after')
      await click('完成对照')
      await visible(named('确认导入 1 条'))
      if (reversed) {
        await cancel()
        assert.deepEqual((await snapshot()).memories, saved)
        await start()
        await click(source)
        await upload(newer, older)
        await ready()
        await choose(1).check()
      }
      await accept(1)
      await click('完成')
      const all = (await snapshot()).memories
      assert.equal(all.length, saved.length + 1)
      const m = all.at(-1)
      assert.equal(m.origin, source + ' · 2026-06-20')
      assert.deepEqual(m.importBatch.position, { fileNumber: target, line: 3 })
      assert.equal(m.text, text + '。')
      assert.ok(!m.enabled && !m.pinned)
      if (reversed) {
        await start()
        await click('导入记录 · ' + all.length)
        const group = panel().locator('.note-row').filter({ hasText: source })
        await group.getByText('撤销这批').click()
        await click('确认撤销 1 条')
        await visible(panel().getByRole('status').filter({ hasText: '已撤销' }))
        await click('完成')
        assert.deepEqual((await snapshot()).memories, saved)
      } else saved.push(m)
    }
  }
  console.log('通过 · 三来源正反顺序自由选取、键盘改选、取消零写入，两种顺序都保存指定日期和正文')

  const edit = (i, text) =>
    panel()
      .getByLabel('第 ' + i + ' 条内容')
      .fill(text)
  await start()
  await upload(['MEMORY.md', '## 2026-06-18\n- 试茶\n- 我喜欢海风（Codex）\n- 读诗'])
  await ready()
  assert.ok(await choose(2).isDisabled())
  await click('选择无冲突项')
  assert.ok(await choose(1).isChecked())
  await upload(['AGENTS.md', '无效文件'])
  await visible(panel().getByRole('alert'))
  assert.ok(await choose(1).isChecked())
  // Intercept the picker before pressing the append button.
  const chooser = page.waitForEvent('filechooser')
  await click('追加文件')
  await (
    await chooser
  ).setFiles({
    name: 'MEMORY.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('## 2026-06-20\n- 试茶。\n- 画画\n- 画画！'),
  })
  await visible(panel().getByText(/追加后发现重复/))
  assert.ok(!(await choose(1).isChecked()) && !(await choose(4).isChecked()))
  assert.ok(await choose(3).isChecked())
  assert.ok(await named('确认导入 1 条').isEnabled())
  await choose(4).check()
  await click('文件来源')
  const mapping = panel().getByLabel('文件 2 的来源')
  await mapping.selectOption('Claude Code')
  await shot('choice-files')
  await click('返回预览')
  await ready()
  assert.ok((await choose(3).isChecked()) && !(await choose(4).isChecked()))
  await choose(4).check()
  await click('对照第 4 条的重复项')
  await shot('choice-mixed')
  await shot('choice-small', 720, 550)
  await click('完成对照')
  await click('对照第 5 条的重复项')
  assert.deepEqual(await panel().locator('.note-location').allTextContents(), [
    '第 5 条 · Claude Code · 文件 2 · 第 3 行',
    '第 6 条 · Claude Code · 文件 2 · 第 4 行',
  ])
  await choose(6).check()
  await click('完成对照')
  await edit(3, '改写中')
  await edit(3, '试茶')
  await ready()
  await visible(panel().getByText(/改写后部分勾选/))
  assert.ok(!(await choose(3).isChecked()) && !(await choose(4).isChecked()))
  assert.ok(await choose(6).isChecked())
  await edit(3, '我喜欢海风（Codex）')
  await ready()
  assert.ok(await choose(3).isDisabled())
  await edit(3, '每周读诗')
  await ready()
  await choose(3).check()
  await choose(4).check()
  await accept(3)
  await visible(panel().getByText('Codex、Claude Code', { exact: true }))
  await click('完成')
  const added = (await snapshot()).memories
  assert.deepEqual(added.slice(0, 3), saved)
  assert.deepEqual(
    added.slice(3).map(({ text, origin }) => [text, origin]),
    [
      ['每周读诗', 'Codex · 2026-06-18'],
      ['试茶。', 'Claude Code · 2026-06-20'],
      ['画画！', 'Claude Code · 2026-06-20'],
    ],
  )
  assert.ok(added.every((m) => !m.enabled && !m.pinned))
  console.log('通过 · 同名文件、同文件不同行、按文件改来源、快速改写碰撞重新选择，实际保存 3 条且均停用')
  await close()
  await app.close()
  await launch()
  await open()
  assert.deepEqual((await snapshot()).memories, added)
  assert.deepEqual(
    added.slice(3).map((m) => m.importBatch.position),
    [
      { fileNumber: 1, line: 4 },
      { fileNumber: 2, line: 2 },
      { fileNumber: 2, line: 4 },
    ],
  )
  await visible(mem('试茶。').getByText(/Claude Code/))
  await mem('试茶。').getByTitle('编辑记忆').click()
  await q('.bond-editor textarea').fill('周六试茶')
  await click('保存记忆')
  await visible(mem('周六试茶'))
  await start()
  await click('导入记录 · 4')
  await panel().locator('.note-row').filter({ hasText: 'Codex、Claude Code' }).getByText('撤销这批').click()
  assert.deepEqual(await panel().locator('.note-removals li').allTextContents(), ['每周读诗', '画画！'])
  await shot('choice-undo')
  await click('确认撤销 2 条')
  await visible(panel().getByRole('status').filter({ hasText: '已撤销' }))
  const kept = (await snapshot()).memories
  assert.deepEqual(kept.slice(0, 3), saved)
  assert.equal(kept.length, 4)
  assert.equal(kept.at(-1).text, '周六试茶')
  assert.equal(kept.at(-1).origin, 'Claude Code · 2026-06-20')
  assert.deepEqual(kept.at(-1).importBatch.position, { fileNumber: 2, line: 2 })
  await panel().locator('.note-row').filter({ hasText: '周六试茶' }).getByText('查看来源').click()
  assert.equal(await panel().locator('.note-origins li').count(), 1)
  await visible(
    panel()
      .locator('.note-origins')
      .getByText(/文件 2 · 第 2 行 · 已改动/),
  )
  console.log('通过 · 同名追加与跨来源重复改选保留胜出项的原行，部分撤销后仍可追溯已改动项')
  console.log('通过 · 重启后来源与日期不变，混合批次撤销 2 条，保护后改条目及其他 3 批')
}

async function verifySegments() {
  const original = await snapshot()
  const ready = () => visible(panel().locator('[aria-label="分段预览"][aria-busy="false"]'))
  const reviewed = () => visible(panel().locator('[aria-label="笔记预览"][aria-busy="false"]'))
  const cancel = async () => {
    await page.keyboard.press('Escape')
    await panel().waitFor({ state: 'hidden' })
    assert.deepEqual((await snapshot()).memories, original.memories)
  }
  const file = 'MEMORY.md'
  const lead = '# 2026-06-18\n看海\n' + Array.from({ length: 119 }, (_, i) => '行程 ' + (i + 2)).join('\n')
  const last = '\n## 2026-06-20\n看海。'
  for (const source of ['Codex', 'Claude Code', 'OpenClaw']) {
    await start()
    await click(source)
    await upload([file, lead])
    await choose(120).check()
    await click('重新选择')
    await upload([file, lead + last])
    await ready()
    assert.equal(await panel().locator('.note-row').count(), 120)
    assert.ok(await named('核对已选 0 / 120').isDisabled())
    await choose(1).check()
    await click('选本段无冲突项')
    await visible(named('核对已选 120 / 120'))
    await named('末条').press('Enter')
    await ready()
    assert.match(await panel().locator('#meta-120').innerText(), /第 121 条 · 第 123 行 · 2026-06-20/)
    assert.ok(await choose(121).evaluate((el) => el === document.activeElement))
    await page.keyboard.press('Space')
    await visible(panel().getByText(/已改选第 121 条/))
    await visible(named('核对已选 120 / 120'))
    await click('首段')
    await ready()
    assert.ok(!(await choose(1).isChecked()) && (await choose(120).isChecked()))
    await cancel()
    // Confirm only the last line, then undo it before trying the next source.
    await start()
    await click(source)
    await upload([file, lead + last])
    await click('末条')
    await choose(121).check()
    await click('核对已选 1 / 120')
    await reviewed()
    await accept(1)
    const result = (await snapshot()).memories
    assert.equal(result.length, original.memories.length + 1)
    assert.equal(result.at(-1).text, '看海。')
    assert.equal(result.at(-1).origin, source + ' · 2026-06-20')
    assert.ok(!result.at(-1).enabled)
    if (source === 'Codex') {
      await click('另选文件')
      await upload([file, lead + last])
      await click('末条')
      await ready()
      assert.ok(await choose(121).isDisabled())
      assert.ok(await choose(121).evaluate((el) => el.closest('.note-row') === document.activeElement))
      await click('重新选择')
      await page.keyboard.press('Escape')
      await ready()
      assert.ok(await choose(121).isDisabled())
      await page.waitForFunction(() => document.activeElement?.id === 'note-replace')
      await click('重新选择')
      await panel()
        .getByText(/^导入记录/)
        .click()
    }
    await panel().locator('.note-row').filter({ hasText: '看海。' }).getByText('撤销这批').click()
    await click('确认撤销 1 条')
    await visible(panel().getByText(/已撤销 1 条/))
    await cancel()
  }
  console.log('通过 · 三来源 120 与 121 条，满额改选末条、取消零写入、仅确认末条及撤销')

  const longFile = async (body) => {
    await start()
    await upload([file, body])
    await ready()
  }
  const fill = Array.from({ length: 119 }, (_, i) => '零写入标记 ' + i).join('\n')
  await longFile('我喜欢石榴\n' + fill + '\n我讨厌石榴')
  await choose(1).check()
  await click('下一段')
  await choose(121).check()
  await click('核对已选 2 / 120')
  await reviewed()
  await visible(panel().getByText(/合并核对后/))
  assert.ok(await named('确认导入 0 条').isDisabled())
  await cancel()

  await longFile('我喜欢石榴\n' + fill + '\n远足')
  await choose(1).check()
  await click('下一段')
  await choose(121).check()
  await click('核对已选 2 / 120')
  await reviewed()
  await panel().getByLabel('第 2 条内容').fill('我讨厌石榴')
  await visible(panel().getByText(/改写后.*冲突/))
  assert.ok(await named('确认导入 0 条').isDisabled())
  await cancel()

  await longFile('读书\n' + fill + '\n远足')
  await choose(1).check()
  await click('下一段')
  await choose(121).check()
  await click('核对已选 2 / 120')
  await reviewed()
  await panel().getByLabel('第 2 条内容').fill('读书。')
  await visible(panel().getByText(/改写后部分勾选/))
  assert.ok(await named('确认导入 0 条').isDisabled())
  await choose(2).check()
  await click('放弃改写，返回分段')
  await ready()
  assert.ok(await choose(121).isChecked())
  await visible(panel().getByText('远足'))
  await cancel()
  console.log('通过 · 跨段相反偏好、改写冲突要求重选，返回原文保留勾选，取消不写入')

  await start()
  await upload([file, 'a\n'.repeat(262144) + 'b'])
  await visible(
    panel()
      .getByRole('alert')
      .filter({ hasText: /合计 512 KB/ }),
  )
  await upload([file, 'a\n'.repeat(262144)])
  await ready()
  assert.equal(await panel().locator('.note-row').count(), 120)
  await choose(1).check()
  await click('对照第 1 条的重复项')
  await click('末条')
  await choose(262144).check()
  assert.equal(await panel().locator('.note-row').count(), 64)
  await visible(named('核对已选 1 / 120'))
  await cancel()
  console.log('通过 · 512 KiB 的 262144 行同文可对照并改选末条，超一字节拒绝')
  const body =
    lead +
    '\n~~~\n代码样本\n~~~\n<!-- 隐藏 -->\n[索引](topic.md)\n### 周末\n骑车\n' +
    Array.from({ length: 119 }, (_, i) => '沿途 ' + (i + 122)).join('\n') +
    last
  await start()
  await click('OpenClaw')
  await upload([file, body])
  await ready()
  await choose(1).check()
  await shot('segments-first')
  await click('选本段无冲突项')
  await click('下一段')
  await ready()
  assert.equal(await panel().locator('.note-row').count(), 120)
  assert.match(await panel().locator('#meta-120').innerText(), /第 128 行 · 2026-06-18/)
  await choose(121).click()
  assert.ok(!(await choose(121).isChecked()))
  await visible(panel().getByText(/一次最多 120/))
  await shot('segments-small', 720, 550)
  await click('清空选择')
  await choose(121).check()
  const search = panel().getByLabel('查找正文或日期')
  await search.fill('代码样本')
  await visible(panel().getByText(/没有匹配/))
  await search.fill('2026-06-20')
  await ready()
  assert.equal(await panel().locator('.note-row').count(), 1)
  await shot('segments-search')
  await search.fill('')
  await choose(1).check()
  await click('对照第 1 条的重复项')
  await ready()
  assert.equal(await panel().locator('.note-row').count(), 2)
  await choose(241).press('Space')
  assert.ok((await choose(241).isChecked()) && !(await choose(1).isChecked()))
  await shot('segments-compare')
  await click('完成对照')
  await ready()
  await click('末条')
  await ready()
  assert.ok(await choose(241).isChecked())
  await shot('segments-last')
  await click('核对已选 2 / 120')
  await reviewed()
  assert.deepEqual(
    await panel()
      .locator('textarea')
      .evaluateAll((nodes) => nodes.map((n) => n.value)),
    ['骑车', '看海。'],
  )
  await click('返回分段')
  await ready()
  assert.ok(await choose(241).isChecked())
  await click('核对已选 2 / 120')
  await reviewed()
  await shot('segments-review')
  assert.deepEqual((await snapshot()).memories, original.memories)
  await accept(2)
  await click('完成')
  const saved = (await snapshot()).memories
  assert.equal(saved.length, original.memories.length + 2)
  const added = saved.slice(-2)
  assert.deepEqual(
    added.map((m) => [m.text, m.origin, m.enabled]),
    [
      ['骑车', 'OpenClaw · 2026-06-18', false],
      ['看海。', 'OpenClaw · 2026-06-20', false],
    ],
  )
  assert.equal(added[0].importBatch.id, added[1].importBatch.id)
  console.log('通过 · 241 条三段日期与过滤、拒选第 121 项、搜索、跨段对照、返回核对，一批写入两条')
  await close()
  await app.close()
  await launch()
  await open()
  const after = await snapshot()
  assert.equal(after.person, original.person)
  assert.deepEqual(after.memories, saved)
  await mem('看海。').getByTitle('编辑记忆').click()
  await q('.bond-editor textarea').fill('周日看海')
  await click('保存记忆')
  await visible(mem('周日看海'))
  await start()
  await panel()
    .getByText(/^导入记录/)
    .click()
  await panel().locator('.note-row').filter({ hasText: '骑车' }).getByText('撤销这批').click()
  assert.deepEqual(await panel().locator('.note-removals li').allTextContents(), ['骑车'])
  await shot('segments-undo')
  await click('确认撤销 1 条')
  await visible(panel().getByText(/已撤销 1 条/))
  const kept = (await snapshot()).memories
  assert.deepEqual(kept.slice(0, -1), original.memories)
  assert.equal(kept.at(-1).text, '周日看海')
  assert.equal(kept.at(-1).origin, 'OpenClaw · 2026-06-20')
  console.log('通过 · 重启核对原角色，撤销只删未改项，保留改后笔记与旧批次')
}

async function verifyFiles() {
  const original = await snapshot()
  await close()
  await q('.person').first().click()
  await visible(q('.who').getByText(/白龙星遥/))
  const other = await snapshot()
  assert.notEqual(other.person, original.person)
  await q('.person').nth(2).click()
  await visible(q('.who').getByText(/小满/))
  await open()
  const ready = () => visible(panel().locator('[aria-label="分段预览"][aria-busy="false"]'))
  const reviewed = () => visible(panel().locator('[aria-label="笔记预览"][aria-busy="false"]'))
  const cancel = async () => {
    await page.keyboard.press('Escape')
    await panel().waitFor({ state: 'hidden' })
    assert.deepEqual((await snapshot()).memories, original.memories)
  }
  const append = async (body) => {
    const chooser = page.waitForEvent('filechooser')
    await click('追加文件')
    await (
      await chooser
    ).setFiles({ name: 'MEMORY.md', mimeType: 'text/markdown', buffer: Buffer.from(body) })
  }
  const file = (day, n) => [
    '2026-06-' + day + '.md',
    Array.from({ length: n }, (_, i) => '旅行 ' + day + ' ' + (i + 1)).join('\n'),
  ]
  for (const source of ['Codex', 'Claude Code', 'OpenClaw']) {
    await start()
    await click(source)
    await upload(file(18, 60), file(20, 60))
    await choose(120).check()
    await click('重新选择')
    await upload(file(18, 60), file(20, 61))
    await ready()
    await click('选本段无冲突项')
    await visible(named('核对已选 120 / 120'))
    await click('末条')
    await ready()
    await choose(121).click()
    assert.ok(!(await choose(121).isChecked()))
    await visible(panel().getByText(/一次最多 120/))
    await click('清空选择')
    await choose(121).check()
    await click('核对已选 1 / 120')
    await reviewed()
    assert.equal(await panel().getByLabel('第 1 条内容').inputValue(), '旅行 20 61')
    assert.equal(
      await panel().locator('.note-location').innerText(),
      '第 1 条 · ' + source + ' · 文件 2 · 第 61 行',
    )
    await visible(panel().getByText('2026-06-20', { exact: true }))
    await cancel()
  }
  console.log('通过 · 三来源合选 60+60 与 60+61，满额不越限，末条日期、来源、行号正确，取消无写入')

  await app.close()
  await launch()
  await open()
  assert.deepEqual((await snapshot()).memories, original.memories)
  const name = 'MEMORY.md'
  const body1 = '# 2026-06-18\n晨读\n集邮\n[索引](另一份.md)'
  const body2 = [
    '## 2026-06-20',
    '看展。',
    ...Array.from({ length: 117 }, (_, i) => '活动 ' + (i + 1)),
    '散步',
  ].join('\n')
  const body3 = '# 2026-06-22\n集邮。\n散步。\n整理相册'
  const from = (i) => panel().getByLabel('文件 ' + i + ' 的来源')
  const filter = panel().getByLabel('筛选文件')
  const filler = Array.from({ length: 119 }, (_, i) => '标本 ' + i).join('\n')
  await start()
  await upload([name, '我喜欢蓝莓\n' + filler], [name, '我讨厌蓝莓'])
  await ready()
  await choose(1).check()
  await click('末条')
  await choose(121).check()
  await click('文件来源')
  await from(1).selectOption('OpenClaw')
  await click('返回预览')
  await ready()
  assert.ok(await named('文件来源').evaluate((el) => document.activeElement === el))
  await click('首段')
  await choose(1).check()
  await click('核对已选 2 / 120')
  await reviewed()
  await visible(named('确认导入 0 条'))
  await choose(1).check()
  await click('文件来源')
  await from(2).selectOption('Claude Code')
  await click('返回预览')
  await reviewed()
  assert.ok(await choose(1).isChecked())
  await cancel()
  await start()
  await upload([name, '空行\n读书'])
  await panel().getByLabel('第 1 条内容').fill('读\n书')
  await reviewed()
  await append(filler)
  await ready()
  assert.ok(await choose(1).isDisabled())
  await click('选本段无冲突项')
  assert.ok(await choose(2).isChecked())
  await click('恢复原文')
  await ready()
  assert.ok((await choose(1).isEnabled()) && (await choose(2).isChecked()))
  await cancel()
  console.log('通过 · 多文件换源保留其他文件已复核的冲突选择和键盘焦点，不可用改稿不占重复项')

  await start()
  await upload([name, body1])
  await panel().getByLabel('第 1 条内容').fill('周六晨读')
  await panel().getByLabel('第 2 条内容').fill('看展')
  await reviewed()
  await click('选择无冲突项')
  await visible(named('确认导入 2 条'))
  await shot('multi-start')
  await append(body2)
  await ready()
  await visible(panel().getByText(/追加后发现重复/))
  assert.ok((await choose(1).isChecked()) && !(await choose(2).isChecked()))
  assert.equal(await panel().locator('#body-0').innerText(), '周六晨读')
  assert.equal(await panel().locator('#body-1').innerText(), '看展')
  await shot('multi-append')
  await choose(3).check()
  await click('末条')
  await choose(121).check()
  await click('文件来源')
  await from(2).selectOption('Claude Code')
  await click('返回预览')
  await ready()
  await visible(named('核对已选 1 / 120'))
  assert.ok(!(await choose(121).isChecked()))
  await choose(121).check()
  await click('首段')
  await ready()
  assert.ok(!(await choose(3).isChecked()) && (await choose(1).isChecked()))
  await choose(3).check()
  for (const [bad, why] of [
    ['---\ntype: rule\n---\n跳过', /规则/],
    ['[索引](x.md)', /没有可预览/],
    ['x'.repeat(524288), /512 KB/],
  ]) {
    await append(bad)
    await visible(panel().getByRole('alert').filter({ hasText: why }))
    await visible(named('核对已选 3 / 120'))
    assert.equal(await panel().locator('#body-0').innerText(), '周六晨读')
  }
  await append(body3)
  await ready()
  await visible(named('核对已选 2 / 120'))
  await click('文件来源')
  await from(3).selectOption('OpenClaw')
  assert.equal(await from(2).inputValue(), 'Claude Code')
  await shot('multi-sources')
  await click('返回预览')
  await filter.selectOption('2')
  await ready()
  assert.equal(await panel().locator('.note-row').count(), 3)
  await choose(122).check()
  await shot('multi-filter')
  await click('对照第 122 条的重复项')
  await ready()
  assert.equal(await panel().locator('.note-row').count(), 3)
  assert.ok((await choose(3).isChecked()) && (await choose(122).isChecked()))
  await shot('multi-group', 1180, 900)
  await choose(2).press('Space')
  assert.ok(!(await choose(3).isChecked()) && !(await choose(122).isChecked()))
  await visible(named('核对已选 2 / 120'))
  await shot('multi-small', 720, 550)
  await choose(3).check()
  await choose(122).check()
  await click('完成对照')
  await ready()
  assert.equal(await filter.inputValue(), '2')
  await click('核对已选 3 / 120')
  await reviewed()
  await click('文件来源')
  await from(2).selectOption('Codex')
  await click('返回预览')
  await reviewed()
  assert.ok(!(await choose(2).isChecked()))
  await click('返回分段')
  await filter.selectOption('1')
  await ready()
  await visible(panel().locator('#file-120').filter({ hasText: 'Codex' }))
  await click('文件来源')
  await from(2).selectOption('Claude Code')
  await click('返回预览')
  await ready()
  await choose(3).check()
  await click('核对已选 3 / 120')
  await reviewed()
  await shot('multi-review', 1180, 850)
  assert.deepEqual(await panel().locator('.note-location').allTextContents(), [
    '第 1 条 · Codex · 文件 1 · 第 2 行',
    '第 2 条 · Claude Code · 文件 2 · 第 2 行',
    '第 3 条 · OpenClaw · 文件 3 · 第 2 行',
  ])
  assert.deepEqual((await snapshot()).memories, original.memories)
  await accept(3)
  await click('完成')
  const saved = (await snapshot()).memories
  const added = saved.slice(original.memories.length)
  assert.deepEqual(
    added.map((m) => [m.text, m.origin]),
    [
      ['周六晨读', 'Codex · 2026-06-18'],
      ['看展。', 'Claude Code · 2026-06-20'],
      ['集邮。', 'OpenClaw · 2026-06-22'],
    ],
  )
  assert.ok(added.every((m) => !m.enabled && m.importBatch.id === added[0].importBatch.id))
  console.log(
    '通过 · 两次追加、保留改稿、失败保留现场、同名三文件跨段改来源和直接重复改选，一批只写三条且停用',
  )
  await close()
  await app.close()
  await launch()
  await open()
  assert.equal((await snapshot()).person, original.person)
  assert.deepEqual((await snapshot()).memories, saved)
  await close()
  await q('.person').first().click()
  await visible(q('.who').getByText(/白龙星遥/))
  assert.deepEqual((await snapshot()).memories, other.memories)
  await q('.person').nth(2).click()
  await visible(q('.who').getByText(/小满/))
  await open()
  await mem('集邮。').getByTitle('编辑记忆').click()
  await q('.bond-editor textarea').fill('周日集邮')
  await click('保存记忆')
  await visible(mem('周日集邮'))
  await start()
  await panel()
    .getByText(/^导入记录/)
    .click()
  await panel()
    .locator('.note-row')
    .filter({ hasText: 'Codex、Claude Code、OpenClaw' })
    .getByText('撤销这批')
    .click()
  assert.deepEqual(await panel().locator('.note-removals li').allTextContents(), ['周六晨读', '看展。'])
  await shot('multi-undo')
  await click('确认撤销 2 条')
  await visible(panel().getByText(/已撤销 2 条/))
  const kept = (await snapshot()).memories
  assert.deepEqual(kept.slice(0, -1), original.memories)
  assert.equal(kept.at(-1).text, '周日集邮')
  assert.equal(kept.at(-1).origin, 'OpenClaw · 2026-06-22')
  console.log('通过 · 取消重启未写入，确认重启核对角色隔离与日期，撤销仅删除两条，保留改后项与原先记忆')
}

async function verifyRuleSections(otherMemories) {
  const before = await snapshot()
  const name = 'MEMORY.md'
  const sources = ['Codex', 'Claude Code', 'OpenClaw']
  const example = (source) => [
    '# 2026-06-18',
    '## 用户偏好',
    '- 我喜欢喝乌龙茶（' + source + '）',
    '## 工作规则',
    '- 回答时先给结论（' + source + '）',
    '### 表格细则',
    '- 表头统一居中（' + source + '）',
    '## 生活记录',
    '- 我在学习围棋（' + source + '）',
  ]
  const ready = () => visible(panel().locator('[aria-label="笔记预览"][aria-busy="false"]'))
  const segment = () => visible(panel().locator('[aria-label="分段预览"][aria-busy="false"]'))
  const omitted = (n) => visible(panel().getByText('已排除规则章节中的 ' + n + ' 行', { exact: true }))
  const append = async (lines) => {
    const chooser = page.waitForEvent('filechooser')
    await click('追加文件')
    await (
      await chooser
    ).setFiles({ name, mimeType: 'text/markdown', buffer: Buffer.from(lines.join('\n')) })
  }
  for (const source of sources) {
    await start()
    await click(source)
    const lines = example(source)
    await upload([name, lines.join('\n')])
    await ready()
    await omitted(2)
    assert.deepEqual(
      await panel().locator('.note-location').allTextContents(),
      [3, 9].map((line, i) => '第 ' + (i + 1) + ' 条 · ' + source + ' · 文件 1 · 第 ' + line + ' 行'),
    )
    assert.deepEqual(
      await panel()
        .locator('textarea')
        .evaluateAll((fs) => fs.map((f) => f.value)),
      [lines[2].slice(2), lines[8].slice(2)],
    )
    await click('选择无冲突项')
    await visible(named('确认导入 2 条'))
    await page.keyboard.press('Escape')
    await panel().waitFor({ state: 'hidden' })
  }
  assert.deepEqual((await snapshot()).memories, before.memories)
  console.log('通过 · 三来源只预览第 3、9 行，跳过工作规则和下级排版条款，取消零写入')

  await start()
  const only = ['## 工作规则', '回答时先给结论', '### 表格细则', '表头统一居中']
  await upload([name, only.join('\n')])
  await visible(panel().getByRole('alert').filter({ hasText: '已排除规则章节中的 2 行' }))
  assert.equal(await panel().locator('textarea').count(), 0)
  await upload([name, example(sources[0]).join('\n')])
  await ready()
  const edit = '我喜欢清淡的茶'
  await panel().getByLabel('第 1 条内容').fill(edit)
  await ready()
  await choose(1).check()
  await append(only)
  await visible(panel().getByRole('alert'))
  await omitted(2)
  assert.ok(await choose(1).isChecked())
  assert.equal(await panel().getByLabel('第 1 条内容').inputValue(), edit)

  // A matching rule must not clear a choice or push the 120th fact into a second segment.
  const second = example(sources[1])
  second.splice(7, 0, edit)
  await append([...second, ...Array.from({ length: 116 }, (_, i) => '练字记录 ' + i)])
  await omitted(5)
  await ready()
  assert.equal(await panel().locator('textarea').count(), 120)
  assert.ok(await choose(1).isChecked())
  await append([...example(sources[2]), '[索引](./topic.md)'])
  await omitted(7)
  await segment()
  await visible(panel().getByText(/共 122 条.*另过滤 1 行/))
  assert.ok(await choose(1).isChecked())
  await click('文件来源')
  for (const i of [1, 2])
    await panel()
      .getByLabel('文件 ' + (i + 1) + ' 的来源')
      .selectOption(sources[i])
  await click('返回预览')
  await segment()
  const search = panel().getByLabel('查找正文或日期')
  await search.fill('表头统一居中')
  await visible(panel().getByText('没有匹配的笔记'))
  await search.fill('')
  await segment()
  await choose(3).check()
  await click('末条')
  await segment()
  await choose(122).check()
  await shot('rules-last', 720, 550)
  await click('核对已选 3 / 120')
  await ready()
  await omitted(7)
  assert.deepEqual(await panel().locator('.note-location').allTextContents(), [
    '第 1 条 · Codex · 文件 1 · 第 3 行',
    '第 2 条 · Claude Code · 文件 2 · 第 3 行',
    '第 3 条 · OpenClaw · 文件 3 · 第 9 行',
  ])
  await shot('rules-review', 1080, 840)
  assert.deepEqual((await snapshot()).memories, before.memories)
  await accept(3)
  await click('完成')
  const expected = [edit, second[2].slice(2), example(sources[2])[8].slice(2)]
  const saved = (await snapshot()).memories
  const added = saved.slice(before.memories.length)
  assert.deepEqual(
    added.map((m) => [m.text, m.origin, m.enabled]),
    expected.map((text, i) => [text, sources[i] + ' · 2026-06-18', false]),
  )
  assert.ok(added.every((m) => m.importBatch.id === added[0].importBatch.id))
  console.log(
    '通过 · 纯规则追加保留原稿和勾选，120 条不分页，122 条跨段确认三来源，规则不占名额、不干扰查重且无法搜到',
  )
  await close()
  await app.close()
  await launch()
  await open()
  assert.deepEqual((await snapshot()).memories, saved)
  assert.equal((await snapshot()).person, before.person)
  assert.deepEqual(
    added.map((m) => m.importBatch.position),
    [
      { fileNumber: 1, line: 3 },
      { fileNumber: 2, line: 3 },
      { fileNumber: 3, line: 9 },
    ],
  )
  await mem(edit).getByText('查看本批').click()
  const entries = q('dialog[aria-label="本批来源"] .note-origins')
  await visible(entries)
  assert.deepEqual(await entries.locator('li div').allTextContents(), expected)
  assert.deepEqual(
    await entries.locator('li small').allTextContents(),
    sources.map(
      (source, i) =>
        (i === 0 ? '当前条目 · ' : '') +
        source +
        ' · 2026-06-18 · 本批文件 ' +
        (i + 1) +
        ' · 第 ' +
        [3, 3, 9][i] +
        ' 行',
    ),
  )
  await page.keyboard.press('Escape')
  await entries.waitFor({ state: 'hidden' })
  console.log('通过 · 跨段改稿后重启，从所选记忆只看到同批三条，保留各工具和文件 1、2、3 原第 3、3、9 行')
  await close()
  await q('.person').first().click()
  await visible(q('.who').getByText(/白龙星遥/))
  const other = await snapshot()
  assert.notEqual(other.person, before.person)
  assert.deepEqual(other.memories, otherMemories)
  await q('.person').nth(2).click()
  await visible(q('.who').getByText(/小满/))
  await open()
  await start()
  await panel()
    .getByText(/^导入记录/)
    .click()
  await panel()
    .locator('.note-row')
    .filter({ hasText: sources.join('、') })
    .filter({ hasText: '可撤销 3 条' })
    .getByText('撤销这批')
    .click()
  assert.deepEqual(await panel().locator('.note-removals li').allTextContents(), expected)
  await click('确认撤销 3 条')
  await visible(panel().getByText(/已撤销 3 条/))
  assert.deepEqual((await snapshot()).memories, before.memories)
  console.log('通过 · 混合笔记确认后重启只保留所选事实和原日期，默认停用，角色隔离，撤销后原有记忆不变')
}

try {
  await verifyReplacement()
  await verifyTurnOrigins()
  await verifyOriginScopes()
  await verifySelectedUndo()
  await verifyProfileSummary()
  await verifyFeedbackNotes()
  await verifyFilteredConflicts()
  await verifySourceCorrection()
  for (const source of ['Codex', 'Claude Code', 'OpenClaw']) await verifyTaskNotes(source)
  for (const source of ['Codex', 'Claude Code', 'OpenClaw']) await verifyReimport(source)
  await launch()
  const original = await snapshot()
  await open()
  await verifyReferenceImport()
  await verifyContinueBatches()
  await verifyTwinPositions()
  await verifyLocatedConflict()
  await verifyPendingDraft()
  await verifyUnderlinedRules()
  await verifyAppendSources()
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
  await verifyConflictEdits()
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
  await click('另选文件')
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
  await visible(
    panel()
      .getByText(/本批重复/)
      .first(),
  )
  await click('选择无冲突项')
  assert.ok(!(await choose(1).isChecked()) && !(await choose(2).isChecked()))
  assert.ok(await choose(3).isChecked())
  await choose(1).check()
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
  await verifySavedPositions()
  await verifyDates()
  await close()
  await q('.person').nth(2).click()
  await visible(q('.who').getByText(/小满/))
  await open()
  await verifyChoice()
  await click('完成')
  await verifySegments()
  await click('完成')
  await verifyFiles()
  await click('完成')
  await verifyRuleSections(retained)
  assert.deepEqual(errors, [])
} finally {
  await app?.close()
  rmSync(dir, { recursive: true, force: true })
}

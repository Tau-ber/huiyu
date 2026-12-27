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
      await click('继续导入')
      await upload([file, lead + last])
      await click('末条')
      await ready()
      assert.ok(await choose(121).isDisabled())
      assert.ok(await choose(121).evaluate((el) => el.closest('.note-row') === document.activeElement))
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
  await verifyDates()
  await close()
  await q('.person').nth(2).click()
  await visible(q('.who').getByText(/小满/))
  await open()
  await verifyChoice()
  await click('完成')
  await verifySegments()
  assert.deepEqual(errors, [])
} finally {
  await app?.close()
  rmSync(dir, { recursive: true, force: true })
}

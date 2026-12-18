// Run the README walkthrough on a fresh offline profile. All changes go
// through the visible controls of the hidden page, including file import.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { offlineWindow } from './offline-window.mjs'

await offlineWindow('pin-guide', async (ctx) => {
  const { app, page, q, click, visible, size, shot } = ctx
  const sample = fileURLToPath(new URL('../docs/key-layouts.example.json', import.meta.url))
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
  }, sample)
  const read = () => page.evaluate(async () => (await window.companion.run({ op: 'read' })).state)
  const closed = () => q('dialog[open]').waitFor({ state: 'hidden' })
  const rows = q('.layout-diff tbody th')
  const draft = q('.composer textarea')
  const words = '周六下午看展，'
  const names = ['晚间聊天', '代码复盘']
  await size(1180, 900)
  const initial = await read()
  await draft.fill(words)
  await draft.press('End')
  await q('.navfoot button').filter({ hasText: 'SU7 设备' }).click()
  await click('保存当前')
  await page.getByLabel('方案名称', { exact: true }).fill('平时用的键位')
  await page.getByLabel('同时固定到设备面板', { exact: true }).check()
  await shot('pins-guide-save')
  await click('取消')
  await closed()
  assert.equal(await q('.layout-pins').count(), 0)
  await click('我的方案')
  await click('导入方案')
  for (const name of names) await page.getByLabel('勾选 ' + name, { exact: true }).check()
  await click('导入所选')
  await visible(q('.layout-notice').filter({ hasText: '已新增 2 套' }))
  for (const name of names) {
    await page.getByRole('group', { name, exact: true }).getByText('固定', { exact: true }).click()
    await visible(q('.layout-pin-slots .layout-pin-name').filter({ hasText: name }))
  }
  await click('交换顺序')
  await visible(q('.layout-pin-slots .layout-pin-name').first().filter({ hasText: names[1] }))
  await shot('pins-guide-library')
  await page.keyboard.press('Escape')
  await closed()
  assert.deepEqual(await q('.layout-pins .layout-pin-name').allTextContents(), names.toReversed())
  assert.deepEqual((await read()).mapping, initial.mapping)
  assert.equal((await read()).virtual, false)
  await click('预览固定方案 晚间聊天')
  assert.deepEqual(await rows.allTextContents(), ['K03', 'K07'])
  await click('应用方案')
  await closed()
  await visible(q('.layout-pins button[data-match=true]').filter({ hasText: names[0] }))
  assert.equal((await read()).mapping[2], 'phrases')
  await q('.toast').waitFor({ state: 'hidden' })
  await q('aside .pane').evaluate((el) => (el.scrollTop = 0))
  await shot('pins-guide')
  await click('对比固定方案')
  await visible(q('.layout-compare-maps'))
  assert.deepEqual(await q('.layout-compare-names strong').allTextContents(), names.toReversed())
  await click('只看差异')
  assert.deepEqual(await q('.layout-compare-rows tbody th').allTextContents(), ['K03', '旋钮'])
  await click('交换左右')
  assert.deepEqual(await q('.layout-compare-names strong').allTextContents(), names)
  await click('返回设备面板')
  await closed()
  assert.deepEqual(await q('.layout-pins .layout-pin-name').allTextContents(), names.toReversed())
  assert.equal(await draft.inputValue(), words)
  await click('预览固定方案 代码复盘')
  assert.deepEqual(await rows.allTextContents(), ['K03', '旋钮'])
  await shot('pins-guide-review')
  await page.keyboard.press('Escape')
  await closed()
  assert.equal((await read()).mapping[2], 'phrases')
  await click('预览固定方案 代码复盘')
  await click('应用方案')
  await closed()
  assert.equal((await read()).mapping[2], 'ask')
  assert.equal((await read()).dial, 'room')
  await click('恢复上次')
  await click('确认恢复')
  await closed()
  assert.equal((await read()).dial, 'person')
  assert.equal(await draft.inputValue(), words)
  await page.getByLabel('启用虚拟九键与旋钮').click()
  // The controlled input follows the stored setting after the IPC reply.
  await visible(q('.su7-device input:checked'))
  assert.equal((await read()).virtual, true)
  await q('.keys button[data-action="phrases"]:enabled').click()
  const dial = q('dialog[open]:has(.dial-picker)')
  await visible(dial)
  await dial.getByTitle('顺时针旋转', { exact: true }).click()
  const phrase = await dial.locator('.dial-detail').textContent()
  assert.ok(phrase?.trim())
  await dial.getByTitle('按下旋钮', { exact: true }).click()
  await closed()
  assert.equal(await draft.inputValue(), words + phrase)
  const final = await read()
  assert.equal(final.lines.length, 0)
  assert.equal(final.person, initial.person)
  assert.equal(final.mode, initial.mode)
  await q('.navfoot button').filter({ hasText: 'SU7 设备' }).click()
  await q('.su7-presets').getByText('默认', { exact: true }).click()
  await click('应用方案')
  await closed()
  const restored = await read()
  assert.deepEqual(restored.mapping, initial.mapping)
  assert.equal(restored.dial, initial.dial)
  assert.equal(await draft.inputValue(), words + phrase)
  assert.deepEqual(await q('.layout-pins .layout-pin-name').allTextContents(), names.toReversed())
  console.log('通过 · 按三分钟指南只导入两套示例，固定、排序、应用、取消、恢复和旋钮插入均成功，未发消息')

  // Keep an unsent reply in each simulated inbox while changing the active
  // mapping. A switch must not submit, reassign or insert any of these drafts.
  await page.getByTitle('关闭面板', { exact: true }).click()
  await click('社交消息')
  for (const platform of ['QQ 机器人', '微信 ClawBot', 'Telegram Bot']) await ctx.openDemo(platform)
  await ctx.waitCount(3)
  const before = (await ctx.inspect()).letters
  assert.equal(new Set(before.map((m) => m.platform)).size, 3)
  assert.ok(before.every((m) => m.demo && m.state === 'pending' && !m.attempt && !m.answer))
  const reply = (m) => m.platform + ' 这段回复要再看看。'
  for (const m of before) {
    await ctx.letter(m.text).click()
    await ctx.draft().fill(reply(m))
  }
  await ctx.close()
  await closed()
  await q('.navfoot button').filter({ hasText: 'SU7 设备' }).click()
  await click('我的方案')
  await click('交换顺序')
  await visible(q('.layout-pin-slots .layout-pin-name').first().filter({ hasText: names[0] }))
  await click('对比方案')
  await visible(q('.layout-compare-maps'))
  await click('交换左右')
  await click('只看差异')
  await click('返回我的方案')
  await visible(q('.layout-pin-manager'))
  const library = () =>
    page.evaluate(async () => (await window.companion.run({ op: 'layouts', action: 'list' })).layouts)
  const prior = await library()
  await page.getByRole('group', { name: names[0], exact: true }).locator('.layout-copy').click()
  await page.getByLabel('副本名称', { exact: true }).fill('草稿隔离检查')
  await q('.copy-pad button').nth(7).click()
  await q('.copy-options').getByText('继续', { exact: true }).click()
  await click('保存副本')
  await visible(q('.layout-copy-compare'))
  const later = await library()
  assert.equal(later.items.at(-1).mapping[7], 'continue')
  assert.deepEqual(later, {
    ...prior,
    revision: later.revision,
    items: [...prior.items, later.items.at(-1)],
  })
  assert.deepEqual((await ctx.inspect()).letters, before)
  assert.equal(await draft.inputValue(), words + phrase)
  await click('对比原件')
  await click('只看差异')
  assert.deepEqual(await q('.layout-compare-rows tbody th').allTextContents(), ['K08'])
  await click('返回我的方案')
  await visible(q('.layout-copy-compare'))
  await click('从日常新建')
  await page.getByLabel('方案名称', { exact: true }).fill('消息处理')
  await q('.copy-pad button').nth(7).click()
  await q('.copy-options').getByText('聊天常用语', { exact: true }).click()
  await click('查看差异')
  assert.deepEqual(await q('.copy-review tbody th').allTextContents(), ['K08'])
  await click('保存方案')
  await visible(q('.layout-copy-compare'))
  const fromPreset = await library()
  assert.deepEqual(fromPreset, {
    ...later,
    revision: fromPreset.revision,
    items: [
      ...later.items,
      {
        id: fromPreset.items.at(-1).id,
        name: '消息处理',
        mapping: ['continue', 'stop', 'new', 'prev', 'confirm', 'next', 'memory', 'phrases', 'none'],
        dial: 'person',
      },
    ],
  })
  await click('对比内置方案')
  assert.equal(await q('.layout-compare-mix').count(), 0)
  await click('只看差异')
  assert.deepEqual(await q('.layout-compare-rows tbody th').allTextContents(), ['K08'])
  await click('返回我的方案')
  await visible(q('.layout-copy-compare'))
  assert.deepEqual((await ctx.inspect()).letters, before)
  assert.equal(await draft.inputValue(), words + phrase)
  await click('对比方案')
  await click('组合新方案')
  await page.getByLabel('方案名称', { exact: true }).fill('边聊边排错')
  assert.deepEqual(await q('.mix-sources strong').allTextContents(), names)
  await q('.mix-rows [data-position="2"] [data-source=B]').click()
  await click('核对组合')
  await click('试按')
  await visible(q('.practice-knob'))
  await page.keyboard.press('1')
  assert.equal(await q('.practice-busy').textContent(), '模拟回复中')
  await page.keyboard.press('2')
  assert.equal(await q('.practice-busy').textContent(), '已停止')
  await page.keyboard.press('3')
  assert.match(await q('.practice-feedback [role=status]').textContent(), /快速提问/)
  await click('返回编辑器')
  await q('.layout-practice').waitFor({ state: 'hidden' })
  assert.deepEqual((await ctx.inspect()).letters, before)
  assert.equal(await draft.inputValue(), words + phrase)
  assert.deepEqual(await library(), fromPreset)
  await click('保存方案')
  await visible(page.getByRole('button', { name: '对比 B', exact: true }))
  const mixed = await library()
  assert.deepEqual(mixed, {
    ...fromPreset,
    revision: mixed.revision,
    items: [
      ...fromPreset.items,
      {
        ...fromPreset.items[0],
        id: mixed.items.at(-1).id,
        name: '边聊边排错',
        mapping: fromPreset.items[0].mapping.with(2, 'ask'),
      },
    ],
  })
  assert.deepEqual((await ctx.inspect()).letters, before)
  assert.equal(await draft.inputValue(), words + phrase)
  await page.keyboard.press('Escape')
  await closed()
  await click('预览固定方案 代码复盘')
  await click('应用方案')
  await closed()
  assert.equal((await read()).mapping[2], 'ask')
  await page.getByTitle('关闭面板', { exact: true }).click()
  await click('社交消息')
  await ctx.waitCount(3)
  for (const m of before) {
    await ctx.letter(m.text).click()
    assert.equal(await ctx.draft().inputValue(), reply(m))
    await click('核对回复')
    const review = q('dialog[aria-label="确认回复对象和内容"]')
    assert.equal(await review.locator('.social-review').textContent(), reply(m))
    await click('取消')
  }
  assert.deepEqual((await ctx.inspect()).letters, before)
  await ctx.close()
  await closed()
  assert.equal(await draft.inputValue(), words + phrase)
  assert.equal((await read()).lines.length, 0)
  console.log(
    '通过 · 排序、另存副本、从日常新建、对比组合、试按并应用固定键位后，三平台各自的模拟来信、待回复草稿和本机聊天草稿独立，核对取消后零发送',
  )
})

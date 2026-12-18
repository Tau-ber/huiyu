// Try a mix before saving it, then operate the same positions in the
// actual device panel, using only a disposable profile and the offline demo.
import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'
import { controls, added, database, expected, values, words } from './mix-fixture.mjs'
import { practiceControls } from './practice-fixture.mjs'

await offlineWindow('mix-match', async (ctx) => {
  const { q, visible, size, click, page } = ctx
  const c = controls(ctx)
  const t = practiceControls(ctx)
  const name = '常用语与续聊'
  const target = expected(132)
  await size(1180, 900)
  const original = await c.seed()
  const start = await c.state()
  assert.equal(start.service, 'demo')
  assert.equal(start.virtual, true)
  assert.equal(start.lines.length, 0)
  await c.list()
  await c.compare()
  await c.mix()
  await c.input().fill(name)
  await c.take(2, 'B').click()
  await c.take(7, 'B').click()
  await c.board(target)
  let actions
  await database(ctx, async (_, version) => {
    const at = version()
    await t.enter()
    actions = await t.map()
    assert.deepEqual(actions, values(target))
    let draft = ''
    for (const i of [0, 1]) {
      await t.key('9')
      if (i) await t.key('ArrowDown')
      draft += await t.selected()
      await t.key('0')
      assert.equal(await t.card(), draft)
    }
    await t.key('1')
    await t.key('1')
    assert.match(await t.msg(), /不会排队/)
    await t.key('8')
    await t.key('0')
    assert.equal(await t.selected(), '周末计划')
    assert.equal(await t.busy(), '模拟回复中')
    await t.key('2')
    await t.key('0')
    assert.equal(await t.card(), draft)
    assert.equal(await t.busy(), '已停止')
    await t.leave()
    await c.board(target)
    assert.equal(await c.draft().inputValue(), words)
    assert.deepEqual(await c.state(), start)
    assert.deepEqual(await c.book(), original)
    assert.equal(version(), at)
  })
  await c.press('保存方案')
  await visible(c.button('对比 B'))
  const saved = await c.book()
  added(original, saved, name, target)
  await c.row(name).getByText('预览切换').click()
  await c.press('应用方案')
  await c.closed()
  const applied = await c.book()
  assert.deepEqual(applied.current, target)
  assert.deepEqual(applied.previous, original.current)
  const keys = q('.su7-device .keys button')
  const key = (n) => keys.nth(n - 1)
  const active = q('dialog[open]:has(.dial-picker)')
  const choice = active.locator('.dial-choice[aria-selected=true]')
  const detail = active.locator('.dial-detail')
  const search = active.locator('input[type=search]')
  const closed = async () => {
    await c.closed()
    await q('aside').waitFor({ state: 'hidden' })
    await page.waitForFunction(() => document.activeElement?.matches('.composer textarea'))
  }
  for (let i = 0; i < 9; i++) {
    assert.equal(await key(i + 1).getAttribute('data-action'), target.mapping[i])
    const label = 'K0' + (i + 1)
    assert.equal(await key(i + 1).getAttribute('title'), label + ' ' + actions[i])
    // The regular device panel mirrors the physical Continue key legend.
    assert.equal(
      await key(i + 1).textContent(),
      label + (target.mapping[i] === 'continue' ? 'Continue' : actions[i]),
    )
  }
  assert.equal(await page.getByLabel('旋钮预选范围', { exact: true }).inputValue(), target.dial)
  let text = words
  for (const i of [0, 1]) {
    await key(9).click()
    await visible(detail)
    assert.equal(await active.getAttribute('aria-label'), actions[8])
    if (i) await search.press('ArrowDown')
    assert.equal(await choice.getAttribute('id'), 'dial-item-' + i)
    const phrase = await detail.innerText()
    assert.ok(phrase.length > 0)
    text += phrase
    await search.press('Enter')
    await closed()
    assert.equal(await c.draft().inputValue(), text)
    await c.panel()
  }
  assert.equal((await c.state()).lines.length, 0)
  assert.equal((await c.state()).service, 'demo')
  await key(1).click()
  await visible(q('.theirs[data-status=stream]'))
  await key(1).dispatchEvent('click')
  await key(8).click()
  await visible(choice)
  assert.equal(await active.getAttribute('aria-label'), actions[7])
  const jump = c.button('回到原文')
  assert.ok(await jump.isDisabled())
  await search.press('Enter')
  await visible(active)
  await c.press('停止生成')
  await visible(q('.theirs[data-status=stopped]'))
  await visible(active.locator('button:enabled').filter({ hasText: '回到原文' }))
  await jump.click()
  await closed()
  const after = await c.state()
  assert.equal(after.lines.length, 2)
  assert.equal(after.lines[0].content, '继续')
  assert.equal(after.lines[1].status, 'stopped')
  assert.equal(after.room, start.room)
  assert.equal(await c.draft().inputValue(), text)
  assert.deepEqual((await ctx.inspect()).letters, [])
  await c.panel()
  await click('恢复上次')
  await c.press('确认恢复')
  await c.closed()
  const restored = await c.book()
  assert.deepEqual(restored.current, original.current)
  assert.deepEqual(restored.previous, target)
  assert.deepEqual(restored.items, saved.items)
  assert.deepEqual(restored.pinned, saved.pinned)
  assert.equal(await c.draft().inputValue(), text)
  console.log(
    '通过 · 同一套组合先试按再单独应用，逐项对照九键与旋钮。连续两次插入保留草稿，回复期间只浏览续聊清单，停止后可确认。试按零写入，实际操作仅向本机模拟提交一次「继续」，恢复后原设置与新方案均保留',
  )
})

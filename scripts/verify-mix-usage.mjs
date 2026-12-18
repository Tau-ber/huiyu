// End-to-end check of the documented layout on virtual keys. The test starts
// without a device, uses the rule-based demo and never connects an account.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { offlineWindow } from './offline-window.mjs'
import { controls, words, added } from './mix-fixture.mjs'

await offlineWindow('mix-usage', async (ctx) => {
  const { app, page, q, click, size, visible } = ctx
  const {
    draft,
    book,
    state,
    panel,
    list,
    compare,
    mix,
    press,
    take,
    input,
    button,
    row,
    closed,
    esc,
    title,
    focus,
  } = controls(ctx)
  const key = (n) => q('.su7-device .keys button').nth(n - 1)
  const knob = () => q('.su7-device button.dial')
  const track = q('.su7-track[data-selecting=true]')
  const preview = async (person) => {
    await visible(track)
    assert.equal(await track.locator('span').innerText(), person.name)
    assert.equal(await track.locator('small').innerText(), '预选角色')
  }
  const person = async (p) => visible(q('.su7-device .display > strong').filter({ hasText: p.name }))
  await size(1180, 900)
  const initial = await state()
  assert.equal(initial.service, 'demo')
  assert.equal(initial.lines.length, 0)
  assert.equal(initial.virtual, false)
  const first = initial.people.find((p) => p.id === initial.person)
  const second = initial.people[(initial.people.indexOf(first) + 1) % initial.people.length]
  assert.notEqual(first.id, second.id)
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
  }, resolve('docs/key-layouts.example.json'))
  await draft().fill(words)
  await panel()
  await list()
  await press('导入方案')
  await press('勾选新方案')
  await press('导入所选')
  await visible(q('.layout-notice').filter({ hasText: '已新增 3 套' }))
  const original = await book()
  const name = '聊天与排错'
  const target = {
    mapping: ['continue', 'stop', 'ask', 'prev', 'confirm', 'next', 'resume', 'none', 'none'],
    dial: 'person',
  }
  await compare()
  await mix()
  await input().fill(name)
  await take(2, 'B').click()
  await press('保存方案')
  await visible(button('对比 A'))
  const saved = await book()
  added(original, saved, name, target)
  await row(name).getByText('预览切换').click()
  await press('应用方案')
  await closed()
  const applied = await book()
  assert.deepEqual(applied.current, target)
  assert.deepEqual(applied.previous, original.current)
  assert.equal((await state()).virtual, false)
  assert.equal(await q('.su7-device .keys button:disabled').count(), 9)
  await page.getByLabel('启用虚拟九键与旋钮', { exact: true }).click()
  await visible(q('.su7-device .keys button[data-action=ask]:enabled'))
  for (const [i, action] of target.mapping.entries()) {
    const k = key(i + 1)
    assert.equal(await k.getAttribute('data-action'), action)
    assert.equal(await k.isDisabled(), action === 'none')
  }
  assert.equal(await page.getByLabel('旋钮预选范围', { exact: true }).inputValue(), 'person')
  await key(6).click()
  await preview(second)
  assert.equal((await state()).person, first.id)
  await key(4).click()
  await preview(first)
  await key(5).click()
  await track.waitFor({ state: 'hidden' })
  assert.equal((await state()).person, first.id)
  await knob().press('ArrowRight')
  await preview(second)
  assert.equal((await state()).person, first.id)
  await knob().press('Enter')
  await person(second)
  assert.equal((await state()).person, second.id)
  assert.equal(await draft().inputValue(), '')
  await draft().fill('这个角色的本地草稿')
  await key(4).click()
  await preview(first)
  await key(5).click()
  await person(first)
  assert.equal((await state()).room, initial.room)
  assert.equal(await draft().inputValue(), words)
  await key(7).click()
  await title('续聊清单')
  await visible(q('.dial-empty'))
  await esc()
  await closed()
  await key(3).click()
  await q('aside').waitFor({ state: 'hidden' })
  await page.waitForFunction(() => document.activeElement?.matches('.composer textarea'))
  await focus(draft())
  assert.equal(await draft().inputValue(), words)
  assert.equal((await state()).lines.length, 0)
  console.log(
    '通过 · 组合后单独应用未启用设备。启用虚拟键后，K03 回输入框、K07 开续聊清单、K08 与 K09 留空。K04 至 K06 及旋钮先预选再切换，两角色草稿互不串写',
  )
  await panel()
  assert.equal((await state()).service, 'demo')
  await key(1).click()
  await visible(q('.theirs[data-status=stream]'))
  await key(1).dispatchEvent('click')
  await key(2).click()
  await visible(q('.theirs[data-status=stopped]'))
  const stopped = await state()
  assert.equal(stopped.lines.length, 2)
  assert.equal(stopped.lines[0].content, '继续')
  assert.equal(stopped.lines[1].status, 'stopped')
  assert.equal(await draft().inputValue(), words)
  await click('恢复上次')
  await press('确认恢复')
  await closed()
  const restored = await book()
  assert.deepEqual(restored.current, original.current)
  assert.deepEqual(restored.previous, target)
  assert.deepEqual(restored.items, saved.items)
  assert.equal(await key(3).getAttribute('data-action'), 'new')
  assert.equal(await key(7).getAttribute('data-action'), 'mode')
  assert.equal(await draft().inputValue(), words)
  assert.equal((await state()).lines.length, 2)
  assert.deepEqual((await ctx.inspect()).letters, [])
  await ctx.restart()
  assert.deepEqual(await book(), restored)
  assert.equal((await state()).lines.length, 2)
  console.log(
    '通过 · 新组合的 K01 只发一次「继续」到本机规则模拟，K02 确实停止生成，草稿保留。恢复后 K03 和 K07 回到原动作，重启保留方案和恢复点',
  )
})

// A shared display name on two local platforms. No accounts or message delivery.
import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'
import { boardFixture } from './input-fixture.mjs'
import { inboxReadGate } from './mail-fixture.mjs'
import { suggestionFixture } from './suggestion-fixture.mjs'

await offlineWindow('mail-drafts', async (ctx) => {
  const { page, q, visible, click, ipc, letter, draft, inspect, close } = ctx
  const b = await boardFixture(ctx)
  const s = suggestionFixture(ctx)
  const { m } = s
  const batch = (...keys) => b.emit(...keys.flatMap((n) => [b.down(n), b.up(n)]))
  const step = () => b.emit(b.turn(1), b.down(0), b.up(0), b.down(5), b.up(5))
  const dialogs = q('dialog[open]')
  const picker = q('dialog[aria-label="旋钮选回复"][open]')
  const chat = q('.composer textarea')
  await chat.fill('仅限桌面')
  await m.device()
  await m.bind()
  await q('.su7-device summary').click()
  await page.getByLabel('K09 映射', { exact: true }).selectOption('phrases')
  await visible(q('.keys button[data-action=phrases]'))
  await b.connect()
  await b.enable.check()
  await page.getByTitle('关闭面板', { exact: true }).click()
  await q('aside').waitFor({ state: 'hidden' })
  const before = await m.read()
  assert.equal(before.service, 'demo')
  const qq = (await ipc({ op: 'demo', platform: 'qq' })).inbox.letters[0]
  await ipc({ op: 'discard', version: (await inspect()).version, id: qq.id })
  const direct = (await ipc({ op: 'demo', platform: 'weixin' })).inbox.letters[0]
  const group = await m.add('谁来安排周末的骑行？', 'qq', '小禾', true)
  assert.equal(direct.author, group.author)
  const first = '给骑行群的草稿'
  const second = '只给微信的草稿'
  const addition = '今天辛苦啦。'
  const edited = second + '\n' + addition
  await click('社交消息')
  await m.opened(group.text)
  await draft().fill(first)
  const g = await inboxReadGate(ctx)
  const check = async (item, expected) => {
    await m.opened(item.text)
    assert.equal(await draft().inputValue(), expected)
    await click('核对回复')
    await visible(s.send)
    assert.equal(await s.send.locator('.review-peer p').textContent(), item.text)
    assert.equal(await s.send.locator('.social-review').textContent(), expected)
    assert.match(await s.send.innerText(), item.group ? /QQ.*群聊.*周末学习小组/ : /微信.*私聊/)
    await click('取消')
    await s.send.waitFor({ state: 'hidden' })
  }

  // Only the first entry key can open a modal, including while its first render is pending.
  await batch(8, 9)
  await m.choice(group.text)
  assert.equal(await dialogs.count(), 2)
  assert.equal(await picker.count(), 0)
  await b.press(9)
  assert.equal(await picker.count(), 0)
  await step()
  await m.opened(direct.text)
  await m.replyFocus()
  assert.equal(await draft().inputValue(), '')
  await draft().fill(second)
  await batch(9, 8)
  await visible(picker)
  assert.equal(await dialogs.count(), 2)
  assert.equal(await m.root.count(), 0)
  await page.keyboard.press('Escape')
  await picker.waitFor({ state: 'hidden' })
  await s.select(1, 3)
  await s.compare('ask')
  assert.equal(await s.method.innerText(), '替换选区')
  await s.suggestion.fill(addition)
  await step()
  await s.idle()
  await check(direct, edited)
  await b.press(8)
  await m.choice(direct.text)
  await step()
  await m.replyFocus()
  await check(group, first)
  console.log(
    '通过 · 同名 QQ 群聊与微信私聊往返。同批两种按键顺序只开一个子窗口，快速转按和重复确认仅追加一次，核对原信及正文后取消',
  )

  // Hold the actual local draft result past a change of letter, not just the adoption read.
  await g.gate('draftError')
  await s.generate()
  await g.held()
  await letter(direct.text).click()
  await m.opened(direct.text)
  await g.release()
  assert.equal(await q('.social-error').count(), 0)
  assert.equal(await draft().inputValue(), edited)
  await g.gate('draft')
  await s.generate('warm')
  await g.held()
  await letter(group.text).click()
  await m.opened(group.text)
  assert.equal(await draft().inputValue(), first)
  await b.press(8)
  await m.choice(group.text)
  await step()
  await m.replyFocus()
  await m.opened(direct.text)
  const revised = '回来后重新编辑'
  await draft().fill(revised)
  await g.release()
  assert.equal(await s.dialog.count(), 0)
  assert.equal(await q('.social-error').count(), 0)
  // The same failure on the current visit must still be shown.
  await g.gate('draftError')
  await s.generate()
  await g.held()
  await g.release()
  await visible(q('.social-error').filter({ hasText: '上一封拟稿失败' }))
  await check(direct, revised)
  await close()
  await click('社交消息')
  await letter(group.text).click()
  await check(group, first)
  await close()
  const ops = await g.ops()
  assert.equal(ops.filter((op) => op === 'reply').length, 4)
  assert.equal(ops.filter((op) => op === 'draft').length, 4)
  assert.equal(ops.filter((op) => op === 'confirm').length, 4)
  assert.equal(await g.restore(), 3)
  assert.equal(await chat.inputValue(), '仅限桌面')
  const after = await m.read()
  for (const k of ['person', 'room', 'mode', 'lines', 'mapping', 'virtual', 'dial', 'service'])
    assert.deepEqual(after[k], before[k])
  const inbox = await inspect()
  assert.equal(inbox.letters.length, 2)
  assert.ok(
    inbox.letters.every((v) => v.demo && v.state === 'pending' && !v.working && !v.answer && !v.attempt),
  )
  await b.writes(1)
  console.log(
    '通过 · 已生成的本地拟稿成功和失败回包延迟到切信后，旧提示不串信、旧结果不覆盖新稿，重开保留原稿，零投递',
  )
})

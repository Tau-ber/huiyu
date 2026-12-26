// Synthetic messages and a hidden application. Keep the actual editor and removal handler.
import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'
import { inboxReadGate, mailFixture } from './mail-fixture.mjs'

async function setup(ctx) {
  const { q, click, visible, ipc, btn } = ctx
  const m = mailFixture(ctx)
  const wx = (await ipc({ op: 'demo', platform: 'weixin' })).inbox.letters[0]
  const qq = (await ipc({ op: 'demo', platform: 'qq' })).inbox.letters[0]
  const gate = await inboxReadGate(ctx)
  const writes = async () => (await gate.ops()).filter((op) => op === 'discardPending').length
  const panel = q('dialog:has(> .backlog-footer)')
  const check = (item) => q('.backlog-line').filter({ hasText: item.text }).getByRole('checkbox')
  const checked = () => q('.backlog-line input:checked').count()
  const preview = async (...items) => {
    await click('处理积压')
    await click('选择模拟来信')
    assert.equal(await checked(), 0)
    for (const item of items) await check(item).check()
    await click('核对移出清单')
    await visible(btn('确认移出本机'))
    assert.equal(await q('.backlog-check').count(), items.length)
    for (const item of items) {
      const row = q('.backlog-check').filter({ hasText: item.text })
      assert.equal(await row.locator('p').innerText(), item.text)
      assert.equal(await row.locator('.mail-dot.' + item.platform).count(), 1)
    }
  }
  const reset = async () => {
    await visible(btn('重新核对'))
    assert.equal(await btn('确认移出本机').count(), 0)
    await click('重新核对')
    await visible(btn('核对移出清单'))
  }
  const leave = async () => {
    await click('取消')
    await panel.getByTitle('关闭').click()
    await panel.waitFor({ state: 'hidden' })
  }
  const open = async () => {
    await click('社交消息')
    await m.opened(qq.text)
  }
  return { m, qq, wx, gate, open, preview, check, checked, reset, leave, writes }
}

await offlineWindow('backlog-identity', async (ctx) => {
  const { qq, gate, open, preview, reset, checked, writes, leave } = await setup(ctx)
  const before = await ctx.inspect()
  await gate.gate({ moveToWeixin: qq.id })
  await open()
  await preview({ ...qq, platform: 'weixin' })
  await ctx.click('确认移出本机')
  await reset()
  assert.equal(await checked(), 0)
  await leave()
  await ctx.close()
  await open()
  await preview(qq)
  await leave()
  assert.equal(await writes(), 0)
  assert.deepEqual(await ctx.inspect(), before)
  await gate.restore()
  console.log('通过 · 首次读取保留本机编号但误标平台，提交前复读拦截，移出请求为零，两封均保留')
})

await offlineWindow('backlog-drafts', async (ctx) => {
  const { q, btn, visible, draft, ipc, inspect, click, letter } = ctx
  const { m, qq, wx, gate, open, preview, check, checked, reset, leave, writes } = await setup(ctx)
  // A late editor event behind the modal, without moving focus or changing the hub version.
  const input = async (text) => {
    await q('textarea[aria-label="回复内容"]').evaluate((field, value) => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, value)
      field.dispatchEvent(new Event('input', { bubbles: true }))
      return new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    }, text)
    assert.equal(await q('textarea[aria-label="回复内容"]').inputValue(), text)
  }
  await open()
  const before = await inspect()
  await preview(qq, wx)
  await input('  ')
  await visible(btn('重新核对'))
  await input('正在修改')
  await input('')
  await reset()
  assert.equal(await checked(), 1)
  assert.ok(await check(wx).isChecked())
  assert.ok(!(await check(qq).isChecked()))
  await leave()
  await preview(qq, wx)
  await gate.gate()
  await click('确认移出本机')
  await gate.held()
  await input('第二次写入')
  await input('保留这一版')
  await gate.release()
  await reset()
  assert.equal(await check(qq).count(), 0)
  assert.ok(await check(wx).isChecked())
  await leave()
  assert.equal(await draft().inputValue(), '保留这一版')
  assert.deepEqual(await inspect(), before)
  assert.equal(await writes(), 0)
  console.log('通过 · 空格草稿、修改再清空均使旧确认失效。提交复读期间编辑两次，保留最后一稿，整批未移出')

  await gate.gate({ moveToWeixin: qq.id, unknown: true })
  const moved = await m.add('平台发生变化')
  await visible(btn('重新核对来信'))
  await click('处理积压')
  await click('选择模拟来信')
  assert.equal(await check(qq).count(), 0)
  await leave()
  await click('重新核对来信')
  await visible(draft())
  assert.equal(await draft().inputValue(), '保留这一版')

  await visible(letter(moved.text))
  await preview(moved, wx)
  await gate.gate({ moveToWeixin: moved.id })
  const extra = await m.add('新到一封')
  await reset()
  assert.equal(await check(moved).count(), 0)
  assert.ok(await check(wx).isChecked())
  assert.equal(await checked(), 1)
  await leave()
  const uncertain = (await ipc({ op: 'demo', platform: 'telegram' })).inbox.letters[0]
  await visible(letter(uncertain.text))
  await preview(uncertain, extra)
  await m.unknown(uncertain.id, '本地模拟待核实')
  await reset()
  assert.equal(await check(uncertain).count(), 0)
  assert.ok(await check(extra).isChecked())
  await leave()
  await preview(wx, moved)
  await ipc({ op: 'demoDrop', platform: 'weixin' })
  await visible(btn('重新核对'))
  const next = (await ipc({ op: 'demo', platform: 'weixin', replaceIds: [wx.id] })).inbox.letters[0]
  assert.equal(next.text, wx.text)
  assert.notEqual(next.id, wx.id)
  await reset()
  await visible(check(next))
  assert.ok(!(await check(next).isChecked()))
  assert.ok(await check(moved).isChecked())
  assert.equal(await checked(), 1)
  await leave()
  assert.equal(await writes(), 0)
  console.log('通过 · 核对中换平台、转待核实、断开重连，重新核对只保留未变化项，重连同文不继承旧勾选')

  const stable = await inspect()
  await preview(moved, next)
  await leave()
  assert.deepEqual(await inspect(), stable)
  await preview(moved, next)
  await gate.gate('error')
  await click('确认移出本机')
  await reset()
  assert.equal(await checked(), 2)
  assert.equal(await writes(), 0)
  await click('核对移出清单')
  await click('确认移出本机')
  await visible(q('.backlog-success'))
  assert.match(await q('.backlog-success').innerText(), /移出 2 条模拟来信/)
  assert.equal(await writes(), 1)
  const after = await inspect()
  assert.deepEqual(after, {
    ...stable,
    version: stable.version + 1,
    letters: stable.letters.filter((v) => v.id !== moved.id && v.id !== next.id),
  })
  assert.equal(after.letters.find((v) => v.id === uncertain.id).state, 'unknown')
  assert.ok(after.letters.some((v) => v.id === extra.id))
  await click('QQ · 有草稿 1 条')
  assert.equal(await draft().inputValue(), '保留这一版')
  assert.equal(await gate.restore(), 1)
  console.log(
    '通过 · 取消和复读失败零移出。重新核对后跨两平台只移出所选两封，版本仅加一，草稿、待核实和未选项保留',
  )
})

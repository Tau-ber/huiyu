import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'
import { boardFixture } from './input-fixture.mjs'
import { inboxReadGate, mailFixture, setMailTime } from './mail-fixture.mjs'

// Click before the wake event or React's next timer can replace the old controls.
for (const op of ['review', 'send', 'draft', 'edit']) {
  await offlineWindow('deadline-' + op, async (ctx) => {
    const { app, click, btn, q, draft, openDemo, inspect, visible, letter } = ctx
    await ctx.size(1180, 800)
    await click('社交消息')
    await openDemo('微信 ClawBot')
    await draft().fill('微信新稿')
    await openDemo('QQ 机器人')
    const [qq, wx] = (await inspect()).letters
    await setMailTime(ctx, qq.expiresAt - 30000)
    await visible(q('.mail-actions .reply-time.urgent'))
    await draft().fill('过期后不提交')
    if (op === 'send') await click('核对回复')
    if (op === 'draft') await click('角色拟稿')
    const action = { review: '核对回复', send: '确认模拟回复', draft: '生成本地草稿', edit: '手写改稿' }[op]
    const control = op === 'edit' ? draft() : btn(action)
    await visible(control)
    const g = await inboxReadGate(ctx)
    await app.evaluate((_, t) => {
      Date.now = () => t
    }, qq.expiresAt)
    await control.evaluate((el, t) => {
      Date.now = () => t
      if (el instanceof HTMLTextAreaElement) {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, '过期后改写')
        el.dispatchEvent(new Event('input', { bubbles: true }))
        if (el.value === '过期后改写') throw Error('已过期的输入仍被接受')
      } else {
        el.click()
        el.click()
      }
    }, qq.expiresAt)
    await app.evaluate(({ powerMonitor }) => powerMonitor.emit('resume'))
    await visible(q('.letter-view').filter({ hasText: '已超过回复时限' }))
    const box = await inspect()
    assert.deepEqual(box.letters, [{ ...qq, expired: true }, wx])
    assert.equal(box.links.find((l) => l.platform === 'qq').stats.sent, 0)
    assert.equal(await draft().count(), 0)
    assert.equal(await q('dialog[open]').count(), 1)
    await letter(wx.text).click()
    assert.equal(await draft().inputValue(), '微信新稿')
    assert.deepEqual(
      (await g.ops()).filter((x) => x !== 'read' && x !== 'cancel'),
      [],
    )
    await g.restore()
    console.log('通过 · 期限已到但界面尚未刷新，' + action + '不再生效，零拟稿与回复请求，微信草稿保留')
  })
}

await offlineWindow('deadline-dial', async (ctx) => {
  const b = await boardFixture(ctx)
  const m = mailFixture(ctx)
  const { page, click, visible, openDemo, inspect, draft, q, btn } = ctx
  await m.device()
  await b.connect()
  await b.enable.check()
  await page.getByTitle('关闭面板', { exact: true }).click()
  await q('aside').waitFor({ state: 'hidden' })
  await click('社交消息')
  await openDemo('微信 ClawBot')
  await draft().fill('唯一可回复的原稿')
  await openDemo('QQ 机器人')
  await draft().fill('旧预选')
  const [qq, wx] = (await inspect()).letters
  await setMailTime(ctx, qq.expiresAt - 30000)
  await m.enter()
  await m.choice(qq.text)
  await m.count(2)
  const g = await inboxReadGate(ctx)
  await g.gate()
  await b.press(0)
  await g.held()
  await setMailTime(ctx, qq.expiresAt)
  await m.count(1)
  await g.release()
  await visible(m.root.getByRole('alert').filter({ hasText: '重新选择' }))
  await b.emit(b.down(0), b.up(0), b.down(0), b.up(0))
  await m.field.press('Enter')
  assert.equal(await m.current.count(), 0)
  assert.ok(await btn('打开来信').isDisabled())
  await m.opened(qq.text)
  assert.equal(await draft().count(), 0)
  await b.emit(b.turn(1))
  await m.choice(wx.text)
  await b.press(0)
  await m.idle()
  await m.opened(wx.text)
  assert.equal(await draft().inputValue(), '唯一可回复的原稿')
  assert.deepEqual(
    (await g.ops()).filter((x) => x !== 'read' && x !== 'cancel'),
    [],
  )
  assert.equal(await g.restore(), 1)
  await b.writes(1)
  console.log('通过 · 原信核对中恰好到期，旧结果、合成旋钮连按和回车均未打开邻信。主动重选后才进入微信')
})

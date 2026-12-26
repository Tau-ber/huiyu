import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'
import { inboxReadGate, mailFixture, setMailTime, wakeAndWait } from './mail-fixture.mjs'

const frames = (page) =>
  page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
const visibleAgain = (page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
const sheet = (ctx) => ctx.q('dialog[aria-label="提醒与免打扰"]')
async function pause(ctx, scope, period = '15 分钟') {
  await ctx.click('社交消息')
  await ctx.click('提醒与免打扰')
  await ctx.click(scope + '提醒')
  await ctx.click(period)
  await sheet(ctx).getByTitle('关闭').click()
  await ctx.close()
}

// Collect every rendered transition, including a transient expired reminder
// that a subsequent badge inspection or simulated wake would otherwise hide.
for (const first of ['同时', '全部平台', 'QQ', '迟到']) {
  await offlineWindow('quiet-order', async (ctx) => {
    const { page, btn, q, ipc, visible, click, inspect } = ctx
    await ctx.size(1180, 800)
    await ipc({ op: 'demo', platform: 'weixin' })
    const { inbox } = await ipc({ op: 'demo', platform: 'qq' })
    const end = inbox.letters[0].expiresAt
    await setMailTime(ctx, end - 960000)
    await pause(ctx, '微信', '1 小时')
    const stagger = first === 'QQ' || first === '全部平台'
    if (stagger) await pause(ctx, first)
    const late = first === '迟到'
    await setMailTime(ctx, end - 900000 - (late ? 30000 : 0))
    for (const name of ['QQ', '全部平台']) if (name !== first) await pause(ctx, name)
    const nav = btn('社交消息').locator('small')
    const bar = q('.mail-notice')
    await visible(nav.filter({ hasText: '免打扰' }))
    const extra = (await ipc({ op: 'demo', platform: 'telegram' })).inbox.letters[0]
    await setMailTime(ctx, end - 600000)
    await page.waitForFunction(async () => (await window.companion.socialBadge()).urgent === 1)
    await frames(page)
    assert.equal(await bar.count(), 0)
    if (stagger) {
      await setMailTime(ctx, end - 60000)
      if (first === '全部平台') await visible(bar.filter({ hasText: 'Telegram' }))
      else assert.equal(await nav.innerText(), '免打扰')
    }
    const g = await inboxReadGate(ctx)
    const log = await page.evaluateHandle(() => {
      const states = []
      const observer = new MutationObserver(() => {
        states.push([
          document.querySelector('[aria-label="社交消息"] small')?.textContent,
          document.querySelector('.mail-notice span')?.textContent,
        ])
      })
      observer.observe(document.body, { subtree: true, childList: true, characterData: true })
      return { states, observer }
    })
    if (late) {
      await g.gate('badge')
      await setMailTime(ctx, end - 30000, false)
      await visibleAgain(page)
      await g.held()
      assert.equal(await nav.innerText(), '免打扰')
      await setMailTime(ctx, end)
    } else {
      await setMailTime(ctx, end, false)
      await visibleAgain(page)
    }
    const ready = () => visible(bar.filter({ hasText: 'Telegram · 1 条来信待回复' }))
    await ready()
    if (late) await g.release()
    await wakeAndWait(ctx, end)
    await visibleAgain(page)
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await ready()
    await frames(page)
    assert.equal(await nav.innerText(), '1 待回复')
    const states = await log.evaluate(({ observer, states }) => {
      observer.disconnect()
      return states
    })
    await log.dispose()
    for (const [side, text] of states) {
      assert.ok(['免打扰', '1 待回复'].includes(side), String(side))
      if (text) assert.equal(text, '本地模拟 · Telegram · 1 条来信待回复')
    }
    await click('打开收件箱')
    await mailFixture(ctx).opened(extra.text)
    await ctx.waitCount(1)
    assert.equal(await page.getByLabel('筛选平台').inputValue(), 'telegram')
    await click('提醒与免打扰')
    for (const scope of ['全部平台', 'QQ'])
      assert.equal(await btn(scope + '提醒').getAttribute('title'), scope + ' · 提醒已开启')
    assert.match(await btn('微信提醒').getAttribute('title'), /微信 · 免打扰至/)
    const box = await inspect()
    assert.equal(box.letters.find((l) => l.platform === 'qq').expired, true)
    assert.deepEqual(box.letters[0], extra)
    assert.equal(box.letters.length, 3)
    assert.deepEqual(
      (await g.ops()).filter((op) => !['badge', 'read', 'cancel'].includes(op)),
      [],
    )
    assert.equal(await g.restore(), Number(late))
    console.log('通过 · ' + first + '，仅 Telegram 一项，实际打开静音后新增的信，未闪现过期或静音计数')
  })
}

for (const manual of [false, true]) {
  await offlineWindow('quiet-switch', async (ctx) => {
    const { page, app, btn, click, visible, q, ipc, inspect } = ctx
    await ctx.size(1180, 800)
    const m = mailFixture(ctx)
    const { inbox } = await ipc({ op: 'demo', platform: 'qq' })
    const a = inbox.letters[0],
      end = a.expiresAt
    await setMailTime(ctx, end - 3000000)
    const b = await m.add('第二封信，晚十分钟')
    assert.equal(b.expiresAt, end + 600000)
    await pause(ctx, '微信', '直到退出')
    await setMailTime(ctx, end - 600000)
    const bar = q('.mail-notice').filter({ hasText: 'QQ · 1 条来信即将到期' })
    await visible(bar)
    if (manual) {
      await click('查看全部提醒与免打扰')
      const hit = sheet(ctx).getByRole('button', { name: '1 即将到期' })
      await visible(hit)
      await app.evaluate((_, t) => {
        Date.now = () => t
      }, end)
      await hit.evaluate((el, t) => {
        Date.now = () => t
        el.click()
      }, end)
      await app.evaluate(({ powerMonitor }) => powerMonitor.emit('resume'))
    } else {
      await click('隐藏社交提醒')
      await setMailTime(ctx, end - 540000)
      await ipc({ op: 'demo', platform: 'weixin' })
      await wakeAndWait(ctx, end - 540000)
      await visibleAgain(page)
      await frames(page)
      assert.equal(await q('.mail-notice').count(), 0)
      assert.equal(await btn('社交消息').locator('small').innerText(), '2 待回复')
      await setMailTime(ctx, end)
      await visible(bar)
      await click('优先处理')
    }
    await m.opened(b.text)
    await ctx.waitCount(1)
    assert.equal(await page.getByLabel('筛选状态').inputValue(), 'soon')
    assert.equal(await q('.bot-bubble').filter({ hasText: a.text }).count(), 0)
    assert.deepEqual(
      (await inspect()).letters.filter((l) => l.platform === 'qq'),
      [b, { ...a, expired: true }],
    )
    console.log(
      '通过 · ' +
        (manual ? '截止瞬间点手动待办' : '旧提醒隐藏后同数换信') +
        '，实际打开新临期信，未选过期信',
    )
  })
}

// Keep a restore in flight while the user changes their mind.
await offlineWindow('quiet-rearm', async (ctx) => {
  const { page, click, ipc, btn, q } = ctx
  await ctx.size(1180, 800)
  await ipc({ op: 'demo', platform: 'weixin' })
  await wakeAndWait(ctx, await page.evaluate(() => Date.now()))
  await pause(ctx, '全部平台', '直到退出')
  await click('社交消息')
  await click('提醒与免打扰')
  const status = sheet(ctx).getByRole('status')
  const g = await inboxReadGate(ctx)
  await g.gate('badge')
  await click('恢复提醒')
  await g.held()
  assert.equal(await status.innerText(), '提醒已开启')
  await click('1 小时')
  const changed = await status.innerText()
  assert.match(changed, /免打扰至 /)
  await g.release()
  assert.equal(await status.innerText(), changed)
  await sheet(ctx).getByTitle('关闭').click()
  await ctx.close()
  assert.equal(await btn('社交消息').locator('small').innerText(), '免打扰')
  assert.equal(await q('.mail-notice').count(), 0)
  assert.equal(await g.restore(), 1)
  console.log('通过 · 手动恢复立即更新设置，旧计数迟到不能撤销重新设定的一小时静音')
})

// Disturb one action at a time in the temporary host. No connected accounts.
import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'
import { inboxReadGate, mailFixture, mailSizes, mailControlFit } from './mail-fixture.mjs'

async function prepare(ctx, large = false) {
  const { q, click, draft, visible, openDemo, inspect, btn } = ctx
  const m = mailFixture(ctx)
  await ctx.size(1180, 800)
  await click('社交消息')
  await openDemo('微信 ClawBot')
  await draft().fill('微信原稿')
  await openDemo('QQ 机器人')
  const [qq, wx] = (await inspect()).letters
  if (large) await m.add('很长的群聊消息'.repeat(900), 'qq', '小禾', true)
  await m.unknown(qq.id, '一条本机尝试')
  await visible(q('.letter-check'))
  await click('QQ 机器人')
  await click('模拟断线')
  await click('确认模拟断线')
  await visible(q('.old-mail'))
  const panel = q('dialog[aria-label="重新连接前核对"]')
  const g = await inboxReadGate(ctx)
  const requests = async () => (await g.ops()).filter((op) => op === 'demo').length
  const preview = async () => {
    await q('.social-sample button').click()
    await visible(btn('清空并模拟'))
  }
  const mark = async () =>
    (await ctx.ipc({ op: 'reviewReply', id: qq.id, outcome: 'missing', checked: true })).inbox
  return { m, g, preview, requests, mark, qq, wx, panel }
}

await offlineWindow('reconnect-stale', async (ctx) => {
  const { g, preview, requests, mark, panel, m } = await prepare(ctx, true)
  const { visible, btn, click, page, inspect } = ctx
  const before = await inspect()
  await preview()
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'hidden' })
  await visible(m.reader)
  await ctx.q('.clear-done').click()
  await visible(btn('确认清理'))
  const clear = ctx.q('.clear-preview')
  assert.match(await clear.innerText(), /已失效/)
  assert.doesNotMatch(await clear.innerText(), /已过期|一条本机尝试/)
  await click('取消')
  await clear.waitFor({ state: 'hidden' })
  assert.deepEqual(await inspect(), before)
  await preview()
  const fit = async () => {
    for (const [w, h] of mailSizes) {
      await ctx.size(w, h)
      const { problems, hits } = await mailControlFit(panel)
      assert.deepEqual(problems, [], w + '×' + h + ' ' + JSON.stringify(problems))
      assert.ok(hits >= 2)
    }
  }
  await fit()
  // Model a review saved elsewhere while the original list remains on screen.
  const reviewed = await mark()
  await visible(panel.getByRole('alert'))
  assert.equal(await btn('清空并模拟').count(), 0)
  await fit()
  await click('返回设置')
  assert.equal(await requests(), 0)
  assert.deepEqual(await inspect(), reviewed)
  await preview()
  assert.match(await panel.innerText(), /本机核实 · 暂未看到/)
  assert.equal(await panel.locator('.review-unknown').count(), 0)
  await click('取消')
  assert.equal(await requests(), 0)
  await g.restore()
  console.log(
    '通过 · Esc 只退出重连清单。核实变化后旧清单零提交，重新查看展示新结果，长文与失效提示各 16 种尺寸',
  )
})

await offlineWindow('reconnect-race', async (ctx) => {
  const { g, requests, preview, mark, panel, m, wx } = await prepare(ctx)
  const { btn, visible, page, click, q, inspect } = ctx
  await preview()
  await g.gate('reconnectRequest')
  await btn('清空并模拟').evaluate((el) => {
    el.click()
    el.click()
  })
  await g.held()
  await page.keyboard.press('Escape')
  await panel.getByTitle('关闭', { exact: true }).click()
  assert.ok(await panel.isVisible())
  assert.equal(await requests(), 1)
  const reviewed = await mark()
  await g.release()
  await visible(q('.social-error'))
  assert.match(await q('.social-error').innerText(), /重新确认/)
  assert.deepEqual(await inspect(), reviewed)
  await preview()
  assert.match(await panel.innerText(), /本机核实 · 暂未看到/)
  // Independent arrivals must not expand the QQ list or block its confirmation.
  const incoming = await m.add('微信新来信', 'weixin')
  await visible(ctx.letter(incoming.text))
  assert.equal(await panel.locator('.replace-list>div').count(), 1)
  await click('清空并模拟')
  await visible(ctx.draft())
  assert.equal(await requests(), 2)
  assert.deepEqual(
    (await inspect()).letters.filter((l) => l.platform === 'weixin'),
    [incoming, wx],
  )
  await ctx.letter(wx.text).click()
  assert.equal(await ctx.draft().inputValue(), '微信原稿')
  assert.equal(await g.restore(), 1)
  console.log(
    '通过 · 连击只发一次，提交中不能退出。执行前核实结果变化会被主进程拒绝，重新确认仅替换 QQ，微信新信和原稿保留',
  )
})

await offlineWindow('reconnect-late', async (ctx) => {
  const { g, requests, preview, m, wx, qq, panel } = await prepare(ctx)
  const { draft, inspect, letter, click } = ctx
  await preview()
  await g.gate('reconnectResult')
  await click('清空并模拟')
  await g.held()
  await panel.waitFor({ state: 'hidden' })
  const fresh = await inspect()
  assert.notEqual(fresh.letters[0].id, qq.id)
  assert.equal(fresh.letters[0].text, qq.text)
  await letter(wx.text).click()
  await m.opened(wx.text)
  assert.equal(await draft().inputValue(), '微信原稿')
  await draft().fill('微信第二版')
  await g.release()
  await m.opened(wx.text)
  assert.equal(await draft().inputValue(), '微信第二版')
  assert.deepEqual(await inspect(), fresh)
  assert.equal(await requests(), 1)
  assert.equal(await g.restore(), 1)
  console.log('通过 · 通知先到、重连回包后到，切换至微信后继续编辑，新 QQ 不抢选，收件箱不回退')
})

for (const action of ['edit', 'drop']) {
  await offlineWindow('reconnect-qq-' + action, async (ctx) => {
    const { g, preview, panel, requests } = await prepare(ctx)
    const { click, q, inspect, visible } = ctx
    await preview()
    await g.gate('reconnectResult')
    await click('清空并模拟')
    await g.held()
    await panel.waitFor({ state: 'hidden' })
    const input = q('.social-form textarea')
    await visible(input)
    const old = q('.old-mail')
    if (action === 'edit') {
      await input.fill('正在输入新的模拟来信')
    } else {
      await click('模拟断线')
      await click('确认模拟断线')
      await visible(old)
    }
    const before = await inspect()
    await g.release()
    assert.deepEqual(await inspect(), before)
    assert.equal(await requests(), 1)
    assert.equal(await g.restore(), 1)
    if (action === 'edit') {
      assert.ok(await input.isVisible(), '迟到结果不应打断模拟来信输入')
      assert.equal(await input.inputValue(), '正在输入新的模拟来信')
    } else {
      assert.ok(await old.isVisible(), '迟到结果不应重新打开失效的来信')
    }
    console.log(
      '通过 · 同一 QQ 在重连回包前' +
        (action === 'edit' ? '开始编辑模拟来信，输入保留' : '再次断线，停留在设置页'),
    )
  })
}

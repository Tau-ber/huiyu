// Explicit two-platform interleavings, in a hidden host with only demo letters.
import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'
import { inboxReadGate, mailFixture } from './mail-fixture.mjs'

async function setup(ctx, first = 'request', second = 'request') {
  const { q, btn, visible, click, letter, draft, page, close, openDemo, inspect, waitCount } = ctx
  const m = mailFixture(ctx)
  const g = await inboxReadGate(ctx)
  const card = q('.letter-check')
  const wxText = '先休息一下。',
    qqText = '先从问候开始。',
    note = '给 Telegram 的未发草稿'
  await ctx.size(1180, 800)
  await click('社交消息')
  await openDemo('Telegram Bot')
  await draft().fill(note)
  await openDemo('QQ 机器人')
  await openDemo('微信 ClawBot')
  const [wx, qq, tg] = (await inspect()).letters
  assert.deepEqual(
    [wx, qq, tg].map((l) => l.platform),
    ['weixin', 'qq', 'telegram'],
  )
  await m.unknown(qq.id, qqText)
  await m.unknown(wx.id, wxText)
  const both = await inspect()
  const row = (box, target) => box.letters.find((l) => l.id === target.id)
  const current = async (target) => {
    await m.opened(target.text)
    assert.equal(await card.locator('.attempt-text').innerText(), target === wx ? wxText : qqText)
    assert.equal(await draft().count(), 0)
  }
  const badge = async (w, x) => {
    const badge = await page.evaluate(() => window.companion.socialBadge())
    assert.deepEqual(
      [badge.unknown, badge.byPlatform.weixin.unknown, badge.byPlatform.qq.unknown],
      [w + x, w, x],
    )
    const box = await inspect()
    assert.equal(box.version, badge.version)
    assert.equal(box.letters.filter((l) => l.state === 'unknown').length, w + x)
    assert.ok(box.links.every((l) => !l.stats?.sent))
    assert.deepEqual(row(box, tg), tg)
    return box
  }
  async function home(w, x) {
    await close()
    const bar = q('.mail-notice span')
    await visible(bar.filter({ hasText: w + x + ' 条回复待核实' }))
    await badge(w, x)
    await click('去核实')
    await waitCount(w + x)
    assert.equal(await page.getByLabel('筛选状态').inputValue(), 'unknown')
    assert.equal(await page.getByLabel('筛选平台').inputValue(), 'all')
  }
  const save = async (target, outcome) => {
    await current(target)
    await click('记录核实结果')
    const checked = page.getByLabel('我已核对模拟内容')
    assert.ok(!(await checked.isChecked()))
    assert.equal(await card.locator('input[type=radio]:checked').count(), 0)
    await page.getByLabel(outcome, { exact: true }).check()
    assert.ok(await btn('保存到本机').isDisabled())
    await checked.check()
    await btn('保存到本机').evaluate((el) => {
      el.click()
      el.click()
    })
  }
  const a = await g.pauseReview(wx.id, first)
  const b = await g.pauseReview(qq.id, second)
  await home(1, 1)
  await save(wx, '暂未看到')
  await a.held()
  if (first === 'result') {
    await visible(q('.letter-check.reviewed'))
    await home(0, 1)
  } else {
    await visible(card.getByRole('status'))
    await m.enter()
    await m.tag('待核实').click()
    await m.count(2)
    await m.choice(qq.text)
    await m.escape()
    await current(wx)
    await home(1, 1)
  }
  await save(qq, '看到回复')
  await b.held()
  if (second === 'result') await visible(q('.letter-check.reviewed'))
  else await visible(card.getByRole('status'))
  async function finish(expected) {
    const end = await badge(0, 0)
    await close()
    await visible(q('.mail-notice span').filter({ hasText: '待回复' }))
    assert.equal(await btn('去核实').count(), 0)
    await click('打开收件箱')
    await letter(tg.text).click()
    await m.opened(tg.text)
    assert.equal(await draft().inputValue(), note)
    assert.deepEqual(await inspect(), end)
    const calls = await g.calls()
    const ids = (op) => calls.filter((c) => c.op === op).map((c) => c.id)
    assert.deepEqual(
      ids('reviewReply'),
      expected.map((l) => l.id),
    )
    for (const op of ['reply', 'confirm']) assert.deepEqual(ids(op), [qq.id, wx.id])
    assert.deepEqual(
      (await g.ops()).filter(
        (op) =>
          !['demo', 'read', 'reply', 'confirm', 'cancel', 'reviewReply', 'badge', 'demoDrop'].includes(op),
      ),
      [],
    )
    await g.restore()
  }
  return { m, g, card, a, b, both, wx, qq, tg, row, current, home, badge, save, finish }
}

for (const where of ['返回原信', '留在另一信']) {
  await offlineWindow('paired-retry', async (ctx) => {
    const { q, visible, click, letter } = ctx
    const { a, b, wx, qq, g, current, home, badge, save, finish, row, both } = await setup(ctx, 'fail')
    await b.release()
    await visible(q('.letter-check.reviewed'))
    const left = await badge(1, 0)
    assert.equal(left.version, both.version + 1)
    assert.equal(row(left, qq).outcome, 'seen')
    assert.deepEqual(row(left, wx), row(both, wx))
    if (where === '返回原信') {
      await home(1, 0)
      await current(wx)
    }
    await a.release()
    const failure = q('.letter-check [role=alert]')
    await visible(letter(wx.text).filter({ hasText: '保存失败' }))
    if (where === '留在另一信') {
      await current(qq)
      assert.equal(await q('.social-error').count(), 0)
      await click('1 待核实')
    }
    await visible(failure)
    await current(wx)
    await home(1, 0)
    await visible(failure)
    assert.deepEqual(await ctx.inspect(), left)
    assert.deepEqual(await g.completed(), [
      { id: qq.id, version: left.version, error: false },
      { id: wx.id, version: left.version, error: true },
    ])
    await save(wx, '暂未看到')
    await visible(q('.letter-check.reviewed'))
    assert.equal(await failure.count(), 0)
    const final = await badge(0, 0)
    assert.equal(row(final, wx).outcome, 'missing')
    assert.deepEqual(row(final, qq), row(left, qq))
    assert.equal(final.version, left.version + 1)
    await finish([wx, qq, wx])
    console.log(
      '通过 · 微信保存失败，' + where + '时只在原信提示，重开后重新选择才保存，QQ 记录与第三方草稿不变',
    )
  })
}

for (const early of [true, false]) {
  await offlineWindow('paired-reconnect', async (ctx) => {
    const { a, b, wx, qq, g, row, badge, finish } = await setup(ctx)
    const { q, letter, visible, click, draft, inspect } = ctx
    await click('重置筛选')
    await click('微信 ClawBot')
    await click('模拟断线')
    await click('确认模拟断线')
    await visible(q('.old-mail'))
    const old = await badge(1, 1)
    assert.equal(old.links.find((l) => l.platform === 'weixin').phase, 'error')
    await q('.social-sample button').click()
    await click('取消')
    assert.deepEqual(await inspect(), old)
    if (early) {
      await b.release()
      await visible(letter(qq.text).filter({ hasText: '已核实' }))
      await badge(1, 0)
    }
    await q('.social-sample button').click()
    await click('清空并模拟')
    await visible(draft())
    const fresh = await badge(0, early ? 0 : 1)
    const next = fresh.letters.find((l) => l.platform === 'weixin')
    assert.equal(fresh.links.find((l) => l.platform === 'weixin').phase, 'demo')
    assert.equal(row(fresh, wx), undefined)
    assert.notEqual(next.id, wx.id)
    for (const k of ['text', 'author', 'platform', 'peer']) assert.equal(next[k], wx[k])
    assert.equal(next.state, 'pending')
    assert.equal(await draft().inputValue(), '')
    await draft().fill('新微信，独立的草稿')
    await a.release()
    assert.deepEqual(await inspect(), fresh)
    if (!early) {
      await b.release()
      await visible(letter(qq.text).filter({ hasText: '已核实' }))
    }
    const final = await badge(0, 0)
    assert.equal(row(final, qq).outcome, 'seen')
    assert.deepEqual(row(final, next), next)
    assert.equal(await q('.social-error').count(), 0)
    assert.equal(await draft().inputValue(), '新微信，独立的草稿')
    assert.deepEqual(
      (await g.completed()).map((c) => [c.id, c.error]),
      early
        ? [
            [qq.id, false],
            [wx.id, true],
          ]
        : [
            [wx.id, true],
            [qq.id, false],
          ],
    )
    assert.deepEqual(
      (await g.calls()).filter((c) => c.replace).map((c) => c.replace),
      [[wx.id]],
    )
    await finish([wx, qq])
    console.log(
      '通过 · QQ 在微信重连' +
        (early ? '前' : '后') +
        '保存成功，取消保留原信，清空后只拒绝旧微信保存，同文新稿不变',
    )
  })
}

for (const second of ['request', 'fail']) {
  await offlineWindow('paired-response', async (ctx) => {
    const { a, b, wx, qq, g, row, badge, save, finish, current, both } = await setup(ctx, 'result', second)
    const { q, visible } = ctx
    const failed = second === 'fail'
    const before = await badge(0, 1)
    assert.equal(row(before, wx).outcome, 'missing')
    await b.release()
    await visible(q(failed ? '.letter-check [role=alert]' : '.letter-check.reviewed'))
    const last = await badge(0, failed ? 1 : 0)
    assert.equal(last.version, both.version + (failed ? 1 : 2))
    await a.release()
    assert.deepEqual(await ctx.inspect(), last)
    await current(qq)
    assert.deepEqual(await g.completed(), [
      { id: wx.id, version: before.version, error: false },
      { id: qq.id, version: last.version, error: failed },
    ])
    if (failed) {
      await visible(q('.letter-check [role=alert]'))
      await save(qq, '看到回复')
    }
    await visible(q('.letter-check.reviewed'))
    const end = await badge(0, 0)
    assert.deepEqual(row(end, wx), row(before, wx))
    assert.equal(row(end, qq).outcome, 'seen')
    await finish(failed ? [wx, qq, qq] : [wx, qq])
    console.log(
      '通过 · 微信先保存，回包晚于 QQ ' +
        (failed ? '失败，原信可重试' : '成功，计数未回退') +
        '，两份核实记录各归原尝试',
    )
  })
}

await offlineWindow('paired-dial', async (ctx) => {
  const device = mailFixture(ctx)
  await device.device()
  await device.enable.click()
  await ctx.visible(ctx.q('.keys button[data-action=continue]:enabled'))
  await ctx.page.getByTitle('关闭面板', { exact: true }).click()
  await ctx.q('aside').waitFor({ state: 'hidden' })
  const { a, b, wx, qq, m, current, badge, finish } = await setup(ctx)
  const { q, visible, btn } = ctx
  await m.enter()
  await m.tag('待核实').click()
  await m.count(2)
  await m.choice(wx.text)
  await a.release()
  await m.count(1)
  await visible(m.root.getByText(/这封来信已不在当前清单/))
  assert.equal(await m.current.count(), 0)
  assert.ok(await btn('打开来信').isDisabled())
  await badge(0, 1)
  await m.root.getByTitle('顺时针旋转', { exact: true }).click()
  await m.choice(qq.text)
  await m.root.getByTitle('按下旋钮', { exact: true }).click()
  await m.idle()
  await current(qq)
  await b.release()
  await visible(q('.letter-check.reviewed'))
  await finish([wx, qq])
  console.log('通过 · 两条均在保存时旋钮可查看。预选项先核实后不替选邻信，主动旋转再按下才打开剩余原信')
})

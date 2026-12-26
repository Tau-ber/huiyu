import assert from 'node:assert/strict'
import { deferPush, setMailTime, wakeAndWait } from './mail-fixture.mjs'
import { qqWindow } from './qq-window.mjs'
import { receiptControls, reply, row, stats } from './receipt-controls.mjs'

// The sidebar respects mute scopes. The mailbox and manual dial always see
// the whole inbox, even while the automatic home notice is being restored.
export async function restoreTour(ctx, log, slide) {
  const { q, btn, click, page, draft, inspect, openDemo, waitCount, visible, close } = ctx
  const tgText = '稍后整理排序示例。',
    wxText = '明天去图书馆。'
  await draft().fill(tgText)
  await openDemo('微信 ClawBot')
  await draft().fill(wxText)
  const [wx, tg] = (await inspect()).letters
  const w = await qqWindow(ctx)
  const t = receiptControls(ctx, log, w),
    { m } = t
  const events = []
  const a = await w.add('A'),
    b = await w.add('C')
  const at = a.expiresAt
  assert.equal(at, tg.at + 3600000)
  assert.equal(b.expiresAt, at)
  const sheet = q('dialog[aria-label="提醒与免打扰"]')
  const nav = btn('社交消息').locator('small')
  const badge = () => page.evaluate(() => window.companion.socialBadge())
  let replaced = 0
  async function step(title, instruction, result, total, expired = 0, sidebar) {
    const box = await inspect(),
      count = await badge()
    const offset = (await page.evaluate(() => Date.now())) - at
    const urgent = offset >= -600000 ? 2 : 0
    const pending = total - expired
    assert.deepEqual([count.pending, count.urgent, count.full], [pending, urgent, pending === 60])
    assert.deepEqual(
      [stats(box).received, stats(box).sent, box.capacity?.replaced ?? 0],
      [total - 2 + replaced, 0, replaced],
    )
    assert.deepEqual(row(box, tg), tg)
    assert.deepEqual(row(box, wx), wx)
    if (sidebar) assert.equal(await nav.innerText(), sidebar)
    await w.check()
    await slide(
      title,
      instruction,
      result,
      [total, pending, 0, 0, 0, expired],
      events,
      { offset, urgent, ...(sidebar && { sidebar }) },
      { sent: 0, blocked: 0, rejected: 0, replaced },
    )
  }
  await t.open(a, '')
  await draft().fill('这份草稿只属于第三封。')
  await step(
    '给三封信各留一句话',
    '分别给 Telegram #1、微信 #2 和 QQ #3 写草稿。',
    'QQ 的 #3 和 #4 来自同一个群，内容相同，截止时间也相同。',
    4,
  )
  await setMailTime(ctx, at - 3000000)
  const c = await w.add('E'),
    d = await w.add('F')
  assert.equal(c.expiresAt, at + 600000)
  assert.equal(d.expiresAt, c.expiresAt)
  await t.open(c, '')
  await draft().fill(reply)
  await step(
    '再给 #5 留稿',
    '十分钟后又收到两封同文群信。选中 #5，写一句不同的回复。',
    '等 #3 和 #4 到期时，#5 和 #6 正好进入最后十分钟。',
    6,
  )
  await setMailTime(ctx, at - 900000)
  await w.fill()
  await waitCount(60)
  await t.open(b, '')
  await step(
    '现在共用 60 个位置',
    '模拟 QQ 网关继续投信，直到收件箱装满。打开 #4。',
    '这封信没有继承 #3 或 #5 的草稿。此时没有可让位的信。',
    60,
  )
  await click('提醒与免打扰')
  await click('微信提醒')
  await click('直到退出')
  await click('QQ提醒')
  await click('15 分钟')
  await visible(sheet.getByRole('status').filter({ hasText: '免打扰至' }))
  await step(
    '分开设置两段静音',
    '把微信暂停到退出，再把 QQ 暂停 15 分钟。',
    'Telegram 保持开启。QQ 恢复时，微信应当继续静音。',
    60,
  )
  await sheet.getByTitle('关闭').click()
  await close()
  await wakeAndWait(ctx, at - 30000)
  await visible(q('.mail-notice.full').filter({ hasText: 'Telegram' }))
  await step(
    '全箱 60 封，首页只算 1 封',
    '回到首页，让模拟时钟走到截止前 30 秒。',
    '两封临期信都在静音的 QQ 里。满箱提醒只指向 Telegram。',
    60,
    0,
    '1 待回复',
  )
  const before = await inspect(),
    keep = before.letters.slice(0, -4)
  const push = await deferPush(ctx)
  let first
  try {
    await log.gate()
    await click('处理来信')
    await log.held()
    await setMailTime(ctx, at, false)
    first = await w.delivery('NEW')(false, before)
    replaced++
    const box = await inspect()
    await push.until(box.version)
    await log.release()
    await visible(q('.social-error').filter({ hasText: '重新选择' }))
    assert.equal(await q('.letter-view,.letter[aria-pressed=true]').count(), 0)
    assert.equal(await page.getByLabel('筛选平台').inputValue(), 'telegram')
    assert.deepEqual(box.letters, [first, ...keep, { ...b, expired: true }, wx, tg])
    await step(
      '刚点开，原提醒就变了',
      '点「处理来信」，让旧列表迟到。QQ 恢复时，#3 和 #4 到期，#61 替换 #3。',
      '保留原来的 Telegram 范围，没有自动选信。待回复减到 59 封。',
      60,
      1,
    )
    await push.flush(box.version)
  } finally {
    await push.restore()
  }
  await click('重置筛选')
  await waitCount(60)
  await t.open(b)
  assert.equal(await t.item(a).count(), 0)
  assert.equal(await draft().count(), 0)
  await step(
    '留下的 #4 已经过期',
    '重置筛选，查看 #4。',
    '还有一封能让位，首页不再提示满箱。#3 已移出，未发送草稿。',
    60,
    1,
  )
  await close()
  await visible(q('.mail-notice.soon').filter({ hasText: 'QQ · 2 条来信即将到期' }))
  await step(
    '59 封待回复，为什么只显示 58',
    '查看首页侧栏和 QQ 的临期提醒。',
    '微信 #2 仍然静音。可见的 58 封是 QQ 的 57 封和 Telegram 的 1 封。',
    60,
    1,
    '58 待回复',
  )
  await click('优先处理')
  await waitCount(2)
  assert.deepEqual(await q('.letter .mail-number').allTextContents(), ['#6', '#5'])
  await t.checkNumber(q('.bot-title'), d)
  await step(
    '两封临期，换了对象',
    '从新提醒进入，只看 QQ。',
    '现在显示 #6 和 #5。自动打开其中较新的 #6，已移除的 #3 和已过期的 #4 都不在。',
    60,
    1,
  )
  await t.open(c, reply)
  await step('手动选回 #5', '检查这封群信的草稿。', '早先写下的回复仍在原信里。', 60, 1)
  await m.enter()
  await t.checkNumber(m.current, c)
  await step(
    '旋钮也指向 #5',
    '点「旋钮选信」，核对预选序号。',
    '下一封同文新信到达时，再看看选中的是谁。',
    60,
    1,
  )
  const second = await w.add('NEXT')
  replaced++
  await m.count(60)
  await t.checkNumber(m.current, c)
  assert.deepEqual([first.arrival, second.arrival], [61, 62])
  const final = [second, first, ...keep, wx, tg]
  assert.deepEqual((await inspect()).letters, final)
  await step(
    '第 62 封换走 #4',
    '模拟 QQ 网关再送来一封同文新信。',
    '全箱恢复到 60 封待回复。旋钮仍停在 #5。',
    60,
  )
  const press = '按下旋钮'
  await m.root.getByTitle(press, { exact: true }).click()
  events.push(press)
  await m.idle()
  await t.checkNumber(q('.bot-title'), c)
  assert.equal(await draft().inputValue(), reply)
  await step(
    '按下旋钮，回到原稿',
    '核对详情标题和回复内容。',
    '打开的是 #5，未发出回复。按下旋钮只负责选信。',
    60,
  )
  if (await btn('重置筛选').count()) await click('重置筛选')
  await waitCount(60)
  await t.open(first, '')
  await t.open(second, '')
  await step(
    '新信不会继承旧草稿',
    '依次打开 #61 和 #62。',
    '即使来信文字相同，两封新信的回复框也都是空的。',
    60,
  )
  await t.open(tg, tgText)
  await step('Telegram 的原稿还在', '打开 #1 核对草稿。', '旧的满箱提醒没有修改这份草稿。', 60)
  await t.open(wx, wxText)
  await step('微信静音时也能手动查看', '打开微信 #2。', '静音只影响首页提醒。原信与草稿都在。', 60)
  await click('提醒与免打扰')
  assert.equal(await btn('QQ提醒').getAttribute('title'), 'QQ · 提醒已开启')
  assert.equal(await btn('微信提醒').getAttribute('title'), '微信 · 免打扰至退出应用')
  await click('微信提醒')
  await step(
    '核对两个开关',
    '查看 QQ 和微信的提醒范围。',
    'QQ 已按时恢复。微信仍然暂停到退出，可以手动恢复。',
    60,
  )
  await click('恢复提醒')
  await sheet.getByTitle('关闭').click()
  await close()
  await visible(nav.filter({ hasText: '60 待回复' }))
  await visible(q('.mail-notice.soon').filter({ hasText: '2 条 QQ' }))
  await step(
    '恢复微信，首页回到 60',
    '回到首页，核对总数和两封临期提醒。',
    '全部平台都开启提醒了。手动恢复不会再投递一次来信。',
    60,
    0,
    '60 待回复',
  )
  await click('优先处理')
  await waitCount(2)
  await t.checkNumber(q('.bot-title'), d)
  await t.open(c, reply)
  assert.deepEqual((await inspect()).letters, final)
  assert.deepEqual(await log.clears(), [])
  await step(
    '再检查一次 #5',
    '从首页重进临期列表，切回 #5。',
    '三平台有效草稿和桌面输入都保留。自动让位两次，没有清理或发送。',
    60,
  )
  return inspect()
}

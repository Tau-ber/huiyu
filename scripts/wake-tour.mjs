import assert from 'node:assert/strict'
import { setMailTime, wakeAndWait } from './mail-fixture.mjs'
import { qqWindow } from './qq-window.mjs'
import { receiptControls, attempt, reply, row, stats } from './receipt-controls.mjs'

// Only the disposable host's clock advances. Keep all simulated arrivals in
// the past so the QQ adapter's future timestamp clamp uses this same clock.
export async function wakeTour(ctx, log, slide) {
  const { q, page, inspect, click, btn, visible, draft, openDemo, close, waitCount } = ctx
  const tgText = '稍后整理排序示例。',
    wxText = '晚安，明天聊。'
  await draft().fill(tgText)
  await openDemo('微信 ClawBot')
  await draft().fill(wxText)
  const [wx, tg] = (await inspect()).letters
  const w = await qqWindow(ctx)
  const t = receiptControls(ctx, log, w),
    { m } = t
  const events = []
  const start = tg.at
  assert.equal(wx.at, start)
  const original = await w.add('A')
  const at = original.expiresAt
  assert.equal(at, start + 3600000)
  let cleared = false
  let sent = 0,
    blocked = 0,
    replaced = 0,
    offset = -3600000
  const full = [60, 59, 1, 0, 0, 0],
    due = [60, 56, 1, 0, 0, 3]
  const first = [60, 57, 1, 0, 0, 2],
    second = [60, 58, 1, 0, 0, 1]
  const badge = () => page.evaluate(() => window.companion.socialBadge())
  async function step(title, action, result, counts) {
    const box = await inspect(),
      b = await badge()
    const urgent = offset === -3600000 ? 0 : 3
    assert.deepEqual(
      [b.pending, b.urgent, b.unknown, b.full],
      [counts[1], urgent, counts[2], counts[0] === 60 && counts[5] === 0],
    )
    assert.deepEqual(row(box, wx), wx)
    assert.deepEqual(row(box, tg), tg)
    assert.deepEqual(
      [stats(box).received, stats(box).sent],
      [box.letters.length - 2 + replaced + Number(cleared), 0],
    )
    assert.equal(box.capacity?.replaced ?? 0, replaced)
    await w.check(sent ? original : undefined, attempt)
    await slide(
      title,
      action,
      result,
      counts,
      events,
      { offset, urgent },
      { sent, blocked, rejected: 0, replaced },
    )
  }
  await t.open(original, '')
  await step(
    '先留两份草稿',
    '给 Telegram 和微信各写一份草稿。打开 QQ 群信 #3。',
    '模拟时钟距第一批截止还有一小时。只在本机模拟 QQ 网关。',
    [3, 3, 0, 0, 0, 0],
  )
  await t.prepare(original)
  const lost = await t.confirm(original)
  sent++
  await step(
    '有一次回复还待核实',
    '核对 #3 并确认一次。模拟网关没有返回回复编号。',
    '这封信的尝试内容仍可查。越过回复期限也不会自动让位。',
    [3, 2, 1, 0, 0, 0],
  )
  const expiring = [await w.add('C'), await w.add('E'), await w.add('F')]
  await setMailTime(ctx, start + 600000)
  const later = [await w.add('G'), await w.add('H'), await w.add('I')]
  assert.ok(expiring.every((l) => l.expiresAt === at))
  assert.ok(later.every((l) => l.expiresAt === at + 600000))
  offset = -30000
  await setMailTime(ctx, at + offset)
  await w.fill()
  await waitCount(60)
  await t.open(later[0], '')
  await draft().fill(reply)
  const before = await inspect()
  const keep = before.letters.slice(0, 54)
  assert.ok(keep.every((l) => l.arrival >= 7))
  await step(
    '满箱，三封还剩 30 秒',
    '给 #7 留稿。查看 #4、#5 和 #6 的剩余时间。',
    '三封即将到期，另有一封待核实。微信、Telegram 和 QQ 共用 60 个位置。',
    full,
  )
  await close()
  await visible(q('.mail-notice.unknown'))
  await click('隐藏社交提醒')
  await visible(q('.mail-notice.soon').filter({ hasText: '3 条 QQ' }))
  await step(
    '从首页看临期提醒',
    '暂时隐藏待核实提醒，查看下一条。',
    '现在的三封临期信是 #4、#5、#6。隐藏提醒不会核实或删除来信。',
    full,
  )
  await click('优先处理')
  await waitCount(3)
  await t.open(expiring[0], '')
  await step(
    '先看最早收到的 #4',
    '从「优先处理」进入，按收件序号选 #4。',
    '三封信同名同文，到期时间也相同。请核对右侧序号。',
    full,
  )
  await m.enter()
  await t.checkNumber(m.current, expiring[0])
  await step(
    '把旋钮停在 #4',
    '点「旋钮选信」，核对预选。接下来会让这次读取延迟返回。',
    '模拟窗口即将跨过回复截止时间。你的电脑不会休眠。',
    full,
  )
  const push = '按下旋钮'
  await log.gate()
  await m.root.getByTitle(push, { exact: true }).click()
  events.push(push)
  await log.held()
  offset = 0
  await wakeAndWait(ctx, at)
  await m.count(57)
  const expired = expiring.map((x) => ({ ...x, expired: true })).reverse()
  const tail = [lost, wx, tg]
  assert.deepEqual((await inspect()).letters, [...keep, ...expired, ...tail])
  assert.equal(await m.current.count(), 0)
  await step(
    '醒来时还是三封临期',
    '模拟唤醒。#4、#5、#6 一起到期，#7、#8、#9 刚好进入最后十分钟。',
    '临期数量没变，对象已经换了。到期只改变状态，60 封都还在。',
    due,
  )
  const a = await w.add('NEXT')
  replaced++
  await log.release()
  await visible(m.root.getByRole('alert').filter({ hasText: '重新选择' }))
  await m.field.press('Enter')
  assert.ok(await btn('打开来信').isDisabled())
  assert.equal(await m.current.count(), 0)
  assert.deepEqual((await inspect()).letters, [a, ...keep, ...expired.slice(0, 2), ...tail])
  await step(
    '第 61 封先替换 #4',
    '让网关投递同文新信，再放行旧的旋钮确认。',
    '预选已清空。旧确认和再次按回车都没有打开相邻来信或 #61。',
    first,
  )
  await m.escape()
  await visible(q('.social-content [role=status]').filter({ hasText: '来信已移除' }))
  await click('处理积压')
  await visible(q('.backlog-capacity'))
  assert.deepEqual(await q('.backlog-capacity .mail-number').allTextContents(), ['#5', '#6'])
  await step(
    '接下来谁会让位',
    '查看「处理积压」中的顺序。',
    '空位为零。#5 排在 #6 前面，待核实的 #3 不参与让位。',
    first,
  )
  await click('QQ · 可清理 2 条')
  await waitCount(2)
  const rows = q('.clear-preview .mail-number')
  await t.clear.click()
  await visible(btn('确认清理'))
  assert.deepEqual(await rows.allTextContents(), ['#6', '#5'])
  await step(
    '核对两封过期信',
    '打开「清理已处理」。列表按新到旧显示，核对 #6 和 #5。',
    '下一封会自动让位的是 #5。清理列表的显示顺序不影响它。',
    first,
  )
  await log.gate()
  await click('确认清理')
  await log.held()
  const b = await w.add('NEXT2')
  replaced++
  // In this order the push invalidates the preview before the old read returns.
  await visible(btn('返回收件箱'))
  await log.release()
  assert.deepEqual(await log.clears(), [])
  const one = await inspect()
  assert.deepEqual(one.letters, [b, a, ...keep, expired[0], ...tail])
  await step(
    '第 62 封赶在确认前到达',
    '#5 已为新信让位。看旧清单的提示。',
    '原清单不再完整，本次没有提交清理。#6 仍在箱内。',
    second,
  )
  await click('返回收件箱')
  await waitCount(1)
  await t.clear.click()
  await visible(btn('确认清理'))
  assert.deepEqual(await rows.allTextContents(), ['#6'])
  await step(
    '重新核对只剩 #6',
    '再打开一次清理预览。',
    '只有这封过期信可清理。两封新信和 #3 都不在清单里。',
    second,
  )
  await t.remove(expired[0])
  cleared = true
  await click('重置筛选')
  await waitCount(59)
  await step(
    '这次真的空了一个位置',
    '确认清理 #6，重置筛选。',
    '自动让位仍为两次。手动清理一封后，收件箱剩 59 封。',
    [59, 58, 1, 0, 0, 0],
  )
  const c = await w.add('NEXT3')
  await waitCount(60)
  const final = [c, b, a, ...keep, ...tail]
  assert.deepEqual([a.arrival, b.arrival, c.arrival], [61, 62, 63])
  assert.deepEqual((await inspect()).letters, final)
  await t.open(c, '')
  await step('第 63 封使用空位', '手动打开最新的同文信。', '空位用完，没有其他信被换走。', full)
  await w.replay(original)
  blocked++
  await visible(q('.social-foot').filter({ hasText: '已拦截 1 次' }))
  await t.open(original)
  await t.checkNumber(q('.letter-check'), original)
  assert.equal(await draft().count(), 0)
  await step(
    '回看 #3 的尝试',
    '模拟网关重投 #3。手动打开待核实的原信。',
    '原信的尝试保留，重复事件被拦截，回复没有补发。',
    full,
  )
  await t.open(b, '')
  await t.open(a, '')
  await step(
    '同文新信各自独立',
    '依次查看 #62 和 #61。',
    '两个输入框都是空的，没有继承旧信或 #7 的草稿。',
    full,
  )
  await t.open(later[0], reply)
  await step('回到 #7 的草稿', '打开刚进入临期的 #7。', '草稿仍属于 #7，用户可以继续编辑。', full)
  await t.open(wx, wxText)
  await step('检查微信', '打开微信 #2。', '原稿不受 QQ 到期和自动让位影响。', full)
  await t.open(tg, tgText)
  assert.deepEqual((await inspect()).letters, final)
  await step(
    '再看 Telegram',
    '打开 Telegram #1。',
    '三份有效平台草稿和桌面输入都保留。全程只提交一次模拟回复。',
    full,
  )
  return inspect()
}

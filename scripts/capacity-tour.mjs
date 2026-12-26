import assert from 'node:assert/strict'
import { setMailTime } from './mail-fixture.mjs'
import { qqWindow } from './qq-window.mjs'
import { receiptControls, attempt, reply, row, stats } from './receipt-controls.mjs'

export async function capacityTour(ctx, log, slide) {
  const { openDemo, click, draft, inspect, q, page, visible, btn, waitCount } = ctx
  const tgNote = '排序问题晚点看。'
  const wxNote = '早点休息。'
  await draft().fill(tgNote)
  await openDemo('微信 ClawBot')
  await draft().fill(wxNote)
  const [wx, tg] = (await inspect()).letters
  const w = await qqWindow(ctx)
  const t = receiptControls(ctx, log, w)
  const { m } = t
  const events = []
  const panel = q('dialog:has(> .backlog-footer)')
  const leave = () => panel.getByTitle('关闭').click()
  const history = q('.backlog-history')
  const full = [60, 59, 1, 0, 0],
    saved = [60, 59, 0, 1, 0],
    next = [60, 60, 0, 0, 0]
  let sent = 0,
    blocked = 0,
    rejected = 0,
    replaced = 0
  async function step(title, action, result, counts) {
    const box = await inspect()
    const packets = await w.output()
    await w.check(sent ? a : undefined, attempt)
    assert.deepEqual(row(box, wx), wx)
    assert.deepEqual(row(box, tg), tg)
    assert.equal(stats(box).sent, 0)
    assert.equal(stats(box).received, counts[0] - 2 + replaced)
    assert.deepEqual(box.capacity ?? { rejected: 0, replaced: 0 }, { rejected, replaced })
    await slide(title, action, result, counts, events, undefined, {
      sent: packets.length,
      blocked,
      rejected,
      replaced,
    })
  }

  await setMailTime(ctx, Date.now())
  const a = await w.add('A')
  await t.open(a, '')
  await step(
    '三平台共用一个收件箱',
    '给 Telegram 和微信分别留一份草稿。打开 QQ 学习群的 #3。',
    '两份草稿都在。QQ 使用本机模拟网关。',
    [3, 3, 0, 0, 0],
  )
  await t.prepare(a)
  await step(
    '只准备一条回复',
    '核对 #3 的作者、群名、原文和这次回复。',
    '确认前，模拟网关尚未收到回复。',
    [3, 3, 0, 0, 0],
  )
  const lost = await t.confirm(a)
  sent++
  await step(
    '缺少回执，先别重发',
    '确认一次，模拟网关返回的结果缺少回复编号。',
    '原信进入待核实，保留尝试内容。不能据此判断送达。',
    [3, 2, 1, 0, 0],
  )
  const b = await w.add('C')
  await t.open(b, '')
  await draft().fill(reply)
  await step(
    '同文新信另写草稿',
    '同一个人又发来同一句话。给 #4 写一份草稿。',
    '这份草稿与 #3 的回复尝试分开保存。',
    [4, 3, 1, 0, 0],
  )
  await w.fill()
  await waitCount(60)
  const before = await inspect()
  assert.deepEqual(
    before.letters.map((x) => x.arrival),
    Array.from({ length: 60 }, (_, i) => 60 - i),
  )
  assert.ok(
    before.letters.slice(0, 58).every((x) => x.at === a.at && x.text === a.text && x.author === a.author),
  )
  await click('处理积压')
  await visible(q('.backlog-capacity.blocked'))
  await step(
    '第 60 封刚好装满',
    '模拟网关再投递 56 封不同编号的同文群信。查看「处理积压」。',
    '59 封待回复，1 封待核实。没有能自动让位的信。',
    full,
  )
  const retry = w.delivery('NEW')
  await retry(true)
  rejected++
  await visible(history.filter({ hasText: '满箱未收 1 次' }))
  await step(
    '又来一封，暂时放不下',
    '模拟网关再投一封新信。查看满箱未收次数。',
    '原来的 60 封一封没动。洄语不会替平台缓存未收的信。',
    full,
  )
  await leave()
  await w.replay(a)
  blocked++
  await visible(q('.social-foot').filter({ hasText: '已拦截 1 次' }))
  await step(
    '旧事件重投单独计数',
    '让网关重投 #3 的原始事件。',
    '这封信已经尝试过回复。拦截一次，满箱未收次数不变。',
    full,
  )
  await m.enter()
  await m.tag('待核实').click()
  await m.count(1)
  await t.checkNumber(m.current, a)
  await t.checkNumber(m.root.locator('.mail-dial-preview'), a)
  await step(
    '旋钮找到原信',
    '在「旋钮选信」里选「待核实」。',
    '同一时刻的同文群信中，只有 #3 出现在这里。',
    full,
  )
  const push = '按下旋钮'
  await m.root.getByTitle(push, { exact: true }).click()
  events.push(push)
  await m.idle()
  await t.checkNumber(q('.letter-check'), a)
  await t.choose(lost, 'seen')
  await step(
    '核对尝试内容',
    '模拟已到原平台查看，选择「看到回复」并勾选已经核对。',
    '只有保存完成，这封信才可能让位。',
    full,
  )
  const pause = await log.pauseReview(a.id)
  await click('保存到本机')
  await pause.held()
  await retry(true)
  rejected++
  await visible(q('.social-foot').filter({ hasText: '已忽略 2 次' }))
  assert.deepEqual((await inspect()).letters, before.letters)
  await step(
    '保存中仍受保护',
    '在保存生效前，让刚才未入箱的新信再投一次。',
    '同一封信两次没进来，按投递次数计。#3 仍在箱内。',
    full,
  )
  await pause.release()
  await visible(q('.letter-check.reviewed'))
  const reviewed = row(await inspect(), a)
  assert.equal(reviewed.outcome, 'seen')
  await click('处理积压')
  await visible(history.filter({ hasText: '满箱未收 2 次' }))
  assert.match(await panel.innerText(), /空位 0\s+可清理 1/)
  await t.checkNumber(q('.backlog-capacity'), a)
  await step(
    '有一封可以让位',
    '保存生效后再看「处理积压」。',
    '仍是 60 封，空位为零。最早能让位的是已核实的 #3。',
    saved,
  )
  await leave()
  await page.getByLabel('筛选平台').selectOption('qq')
  await waitCount(58)
  await t.preview(reviewed)
  await step(
    '先看清理清单',
    '只看 QQ，打开「清理已处理」，先不确认。',
    '当前清单只列出 #3，没有选中其他 57 封群信。',
    saved,
  )
  const c = await retry()
  replaced++
  await visible(btn('返回收件箱'))
  assert.equal(await btn('确认清理').count(), 0)
  assert.equal(c.arrival, 61)
  const final = await inspect()
  assert.deepEqual(final.letters, [c, ...before.letters.filter((x) => x.id !== a.id)])
  await step(
    '第 61 封进来了',
    '模拟网关将未入箱的原始投递再次送来。',
    '这次新信接替 #3，旧清单立即停用。其他 59 封逐一核对无变化。',
    next,
  )
  await click('返回收件箱')
  await visible(q('.social-content [role=status]').filter({ hasText: '来信已移除' }))
  assert.equal(await q('.letter[aria-pressed=true]').count(), 0)
  assert.equal(await draft().count(), 0)
  await step(
    '先重新选信',
    '返回收件箱，检查右侧提示。',
    '当前来信已移除。没有自动打开同文新信，也没有提交清理。',
    next,
  )
  await click('处理积压')
  await visible(history.filter({ hasText: '自动让位 1 次' }))
  await step(
    '核对满箱记录',
    '比较未收、自动让位和重投拦截次数。',
    '满箱未收两次，自动让位一次。现在又没有可清理的来信了。',
    next,
  )
  await leave()
  await w.replay(a)
  blocked++
  await visible(q('.social-foot').filter({ hasText: '已拦截 2 次' }))
  await t.open(c, '')
  assert.ok(await t.clear.isDisabled())
  await step(
    '新信没有继承旧状态',
    '原始 #3 再次重投后，手动打开 #61。',
    '#3 仍被拦截。#61 可独立回复，输入框是空的。',
    next,
  )
  await t.open(b, reply)
  await step('同群草稿仍在', '打开 #4，核对原来写下的文字。', '草稿未随 #3 移出，也没有发给 #61。', next)
  await click('重置筛选')
  await waitCount(60)
  await t.open(wx, wxNote)
  await step(
    '微信草稿仍在',
    '重置筛选，打开微信 #2。',
    '微信草稿保持原样，跨平台共用容量没有改变归属。',
    next,
  )
  await t.open(tg, tgNote)
  assert.deepEqual(await log.clears(), [])
  assert.deepEqual(
    (await log.calls()).filter((c) => c.op === 'reviewReply').map((c) => c.id),
    [a.id],
  )
  assert.deepEqual((await inspect()).letters, final.letters)
  await step(
    '回到最初的草稿',
    '打开 Telegram #1，检查排序问题的草稿。',
    '三份平台草稿和桌面输入都保留。全程只向模拟网关提交了一次回复。',
    next,
  )
  return inspect()
}

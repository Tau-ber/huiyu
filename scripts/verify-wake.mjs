import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'
import { deferPush, inboxReadGate, setMailTime, wakeAndWait } from './mail-fixture.mjs'
import { qqWindow } from './qq-window.mjs'
import { attempt, reply, receiptControls, row, stats } from './receipt-controls.mjs'

async function setup(ctx) {
  const start = Date.now() - 7200000
  await setMailTime(ctx, start)
  const log = await inboxReadGate(ctx)
  const w = await qqWindow(ctx)
  await ctx.ipc({ op: 'demo', platform: 'telegram' })
  await ctx.ipc({ op: 'demo', platform: 'weixin' })
  const a = await w.add('A'),
    b = await w.add('C')
  const at = a.expiresAt
  assert.equal(at, start + 3600000)
  assert.equal(b.expiresAt, at)
  const t = receiptControls(ctx, log, w)
  const badge = () => ctx.page.evaluate(() => window.companion.socialBadge())
  return { w, log, t, a, b, start, at, badge }
}

// Do not release the normal notification until the window has made its choice.
for (const mode of ['button', 'read', 'badge']) {
  await offlineWindow('wake-' + mode, async (ctx) => {
    const { inspect, q, visible, click, waitCount, btn, close } = ctx
    const { w, log, t, a, b, start, at } = await setup(ctx)
    await setMailTime(ctx, start + 600000)
    const c = await w.add('E'),
      d = await w.add('F')
    await setMailTime(ctx, at - 30000)
    await w.fill()
    await wakeAndWait(ctx, at - 30000)
    await visible(q('.mail-notice.soon').filter({ hasText: '2 条 QQ' }))
    const nav = btn('社交消息').locator('small')
    assert.equal(await nav.innerText(), '60 待回复')
    const before = await inspect()
    const push = await deferPush(ctx)
    try {
      if (mode !== 'button') {
        await log.gate(mode === 'read' ? 'pause' : 'badge')
        await click('优先处理')
        await log.held()
      }
      await setMailTime(ctx, at, false)
      const next = await w.delivery('NEW')(false, before)
      const box = await inspect()
      const current = await push.until(box.version)
      assert.deepEqual([current.pending, current.urgent, current.full], [59, 2, false])
      assert.deepEqual(box.letters, [
        next,
        ...before.letters.slice(0, -4),
        { ...b, expired: true },
        ...before.letters.slice(-2),
      ])
      if (mode === 'button') await click('优先处理')
      else await log.release()
      await visible(q('.social-error').filter({ hasText: '重新选择' }))
      await waitCount(2)
      assert.deepEqual(await q('.letter .mail-number').allTextContents(), ['#6', '#5'])
      assert.equal(await q('.letter-view,.letter[aria-pressed=true]').count(), 0)
      await click('重置筛选')
      await waitCount(60)
      assert.equal(await t.item(a).count(), 0)
      await visible(t.item(next))
      await visible(t.item(b).filter({ hasText: '已过期' }))
      await close()
      assert.equal(await nav.innerText(), '59 待回复')
      await push.flush(box.version)
      await click('优先处理')
      await waitCount(2)
      await t.checkNumber(q('.bot-title'), d)
      await t.open(c, '')
      await t.open(d, '')
      await w.check()
      assert.deepEqual(await inspect(), box)
      assert.equal(await log.restore(), Number(mode !== 'button'))
      console.log(
        '通过 · ' +
          { button: '旧提醒按钮', read: '旧列表迟到', badge: '旧计数迟到' }[mode] +
          '，两封过期又有两封临期，推送前已修正列表和待办，旧操作未选信，新提醒打开 #6',
      )
    } finally {
      await push.restore()
    }
  })
}

for (const wakeFirst of [true, false]) {
  await offlineWindow('wake-order', async (ctx) => {
    const { q, visible, click, inspect, waitCount, btn } = ctx
    const { w, log, t, a, b, at, badge } = await setup(ctx)
    const c = await w.add('E'),
      d = await w.add('F'),
      e = await w.add('G')
    await setMailTime(ctx, at - 30000)
    await w.fill()
    await click('社交消息')
    await waitCount(60)
    await t.open(a, '')
    await t.prepare(a)
    const lost = await t.confirm(a)
    await t.open(b, '')
    await t.prepare(b, reply)
    await w.next('late')
    await click('确认发给对方')
    await visible(t.item(b).filter({ hasText: '发送中' }))
    const again = w.delivery('NEW')
    await again(true)
    const before = await inspect(),
      busy = row(before, b)
    const keep = before.letters.slice(0, -7),
      end = [busy, lost, ...before.letters.slice(-2)]
    const expired = [e, d, c].map((x) => ({ ...x, expired: true }))
    assert.equal(busy.state, 'sending')
    await setMailTime(ctx, at, wakeFirst)
    if (wakeFirst) {
      const due = await inspect()
      assert.deepEqual(due.letters, [...keep, ...expired, ...end])
      assert.deepEqual(due.capacity, { rejected: 1, replaced: 0 })
    }
    const next = await again(false, before)
    if (!wakeFirst) await setMailTime(ctx, at)
    const first = await inspect()
    assert.deepEqual(first.letters, [next, ...keep, ...expired.slice(0, 2), ...end])
    const counts = await badge()
    assert.deepEqual([counts.pending, counts.urgent, counts.unknown, counts.full], [56, 0, 1, false])
    await visible(t.item(next))
    await t.clear.click()
    await visible(btn('确认清理'))
    const rows = q('.clear-preview .mail-number')
    assert.deepEqual(await rows.allTextContents(), ['#7', '#6'])
    if (wakeFirst) {
      // Confirm against the latest version when only the replay counter changed.
      const current = await w.replay(a)
      await visible(q('.social-foot').filter({ hasText: '已拦截 1 次' }))
      await click('确认清理')
      await rows.first().waitFor({ state: 'hidden' })
      assert.deepEqual(await log.clears(), [{ ids: [e.id, d.id], version: current.version }])
      assert.deepEqual((await inspect()).letters, [next, ...keep, ...end])
    } else {
      // The preflight read returns first. The hub must reject the stale command.
      const push = await deferPush(ctx)
      try {
        await log.gate()
        await click('确认清理')
        await log.held()
        const other = await w.add('NEW2')
        const changed = await inspect()
        await push.until(changed.version)
        await log.release()
        await visible(btn('返回收件箱'))
        assert.deepEqual(await log.clears(), [{ ids: [e.id, d.id], version: first.version }])
        assert.deepEqual(await inspect(), changed)
        assert.deepEqual(changed.letters, [other, next, ...keep, expired[0], ...end])
        await push.flush(changed.version)
        await click('返回收件箱')
      } finally {
        await push.restore()
      }
    }
    assert.deepEqual(row(await inspect(), b), busy)
    await w.release()
    await visible(t.item(b).filter({ hasText: '已受理' }))
    const final = await inspect()
    assert.equal(stats(final).sent, 1)
    assert.deepEqual(row(final, a), lost)
    assert.equal(row(final, b).answer, reply)
    assert.deepEqual(
      await w.output(),
      [
        ['MSG_A', attempt],
        ['MSG_C', reply],
      ].map(([id, content]) => ({ path: '/v2/groups/STUDY/messages', id, content, seq: 1, type: 0 })),
    )
    await log.restore()
    console.log(
      '通过 · ' +
        (wakeFirst ? '先唤醒，只有重投计数变化仍可清原两封' : '先投递，旧复读先返回，主进程整批拒绝') +
        '，待核实和发送中均保留，两次确认仅一次明确回执',
    )
  })
}

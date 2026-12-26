import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'
import { deferPush, inboxReadGate, setMailTime, wakeAndWait } from './mail-fixture.mjs'
import { qqWindow } from './qq-window.mjs'
import { receiptControls, row } from './receipt-controls.mjs'

async function setup(ctx, mode) {
  const { q, click, close, ipc, btn, visible } = ctx
  const start = Date.now() - 7200000
  await setMailTime(ctx, start)
  const log = await inboxReadGate(ctx)
  const w = await qqWindow(ctx)
  const t = receiptControls(ctx, log, w)
  await ipc({ op: 'demo', platform: 'telegram' })
  await ipc({ op: 'demo', platform: 'weixin' })
  const a = await w.add('A'),
    b = await w.add('C')
  const at = a.expiresAt - (mode === 'urgent' ? 600000 : 0)
  const partial = mode === 'partial'
  if (partial) {
    await setMailTime(ctx, start + 600000)
    await w.add('E')
    await w.add('F')
  }
  await setMailTime(ctx, at - 900000 - (partial ? 0 : 30000))
  await w.fill()
  await click('社交消息')
  await click('提醒与免打扰')
  if (partial) {
    await click('微信提醒')
    await click('直到退出')
  }
  await click('QQ提醒')
  await click('15 分钟')
  await q('dialog[aria-label="提醒与免打扰"]').getByTitle('关闭').click()
  await close()
  await wakeAndWait(ctx, at - 60000)
  await visible(q('.mail-notice.full'))
  const nav = btn('社交消息').locator('small')
  assert.equal(await nav.innerText(), partial ? '1 待回复' : '2 待回复')
  return { w, t, log, at, a, b, nav }
}

const visibleAgain = ({ page }) =>
  page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))

// Do not poll the inbox while the second response is in flight. Capture even
// a single incorrect render, including the case where the total stays at 60.
async function watch({ page }) {
  const trace = await page.evaluateHandle(() => {
    const states = []
    const record = () => {
      const state = [
        document.querySelector('[aria-label="社交消息"] small')?.textContent,
        document.querySelector('.mail-notice')?.className,
      ]
      states.push(state.join('/'))
    }
    const observer = new MutationObserver(record)
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['class'],
    })
    record()
    return { states, observer }
  })
  return async (expected) => {
    const actual = await trace.evaluate(({ observer, states }) => {
      observer.disconnect()
      return states.filter((v, i) => v !== states[i - 1])
    })
    await trace.dispose()
    assert.deepEqual(actual, expected)
  }
}

for (const mode of ['expiry', 'urgent']) {
  await offlineWindow('restore-' + mode, async (ctx) => {
    const { q, click, visible, inspect, waitCount } = ctx
    const { log, at, w, a, b, nav } = await setup(ctx, mode)
    const expiry = mode === 'expiry'
    const push = await deferPush(ctx)
    try {
      const recorded = await watch(ctx)
      await log.gate('secondBadge')
      await setMailTime(ctx, at - 30000, false)
      await visibleAgain(ctx)
      await log.held()
      const old = await log.heldBadge()
      assert.deepEqual([old.validUntil, old.pending, old.urgent, old.full], [at, 60, expiry ? 2 : 0, true])
      await setMailTime(ctx, at, false)
      const box = await inspect()
      const live = await push.until(box.version)
      assert.deepEqual([live.pending, live.urgent, live.full], expiry ? [58, 0, false] : [60, 2, true])
      await log.release()
      await visible(q(expiry ? '.mail-notice.pending' : '.mail-notice.soon'))
      const final = expiry ? '58 待回复' : '60 待回复'
      assert.equal(await nav.innerText(), final)
      await recorded([
        '2 待回复/mail-notice row full',
        final + '/mail-notice row ' + (expiry ? 'pending' : 'soon'),
      ])
      await push.flush(box.version)
      await click(expiry ? '打开收件箱' : '优先处理')
      await waitCount(expiry ? 58 : 2)
      assert.deepEqual(
        await q('.letter .mail-number')
          .allTextContents()
          .then((xs) => xs.slice(-2)),
        expiry ? ['#2', '#1'] : ['#4', '#3'],
      )
      assert.equal(!!row(box, a).expired, expiry)
      assert.equal(!!row(box, b).expired, expiry)
      assert.equal(await log.restore(), 1)
      await w.check()
      console.log(
        '通过 · 静音恢复的第二次读取跨过' +
          (expiry ? '到期时刻，直接从 2 到 58 条' : '临期起点，直接提示 #4 和 #3') +
          '，推送抵达前无过时提醒',
      )
    } finally {
      await push.restore()
    }
  })
}

for (const mode of ['response', 'push', 'button']) {
  await offlineWindow('restore-' + mode, async (ctx) => {
    const { q, click, visible, inspect, waitCount, page, close } = ctx
    const { log, at, w, t, a, b, nav } = await setup(ctx, 'partial')
    const push = await deferPush(ctx)
    const before = await inspect()
    try {
      const recorded = mode === 'button' ? null : await watch(ctx)
      await log.gate('badge')
      await setMailTime(ctx, at, false)
      await visibleAgain(ctx)
      await log.held()
      assert.equal((await log.heldBadge()).pending, 58)
      const next = await w.delivery('NEW')(false, before)
      const box = await inspect()
      const live = await push.until(box.version)
      assert.deepEqual([live.pending, live.urgent, live.full], [59, 2, false])
      assert.deepEqual(box.letters, [
        next,
        ...before.letters.slice(0, -4),
        { ...b, expired: true },
        ...before.letters.slice(-2),
      ])
      const button = mode === 'button'
      if (button) {
        await click('处理来信')
        await visible(q('.social-error').filter({ hasText: '重新选择' }))
        assert.equal(await page.getByLabel('筛选平台').inputValue(), 'telegram')
        assert.equal(await q('.letter-view,.letter[aria-pressed=true]').count(), 0)
        await close()
      }
      if (mode === 'push') await push.flush(box.version)
      else await log.release()
      await visible(q('.mail-notice.soon').filter({ hasText: 'QQ · 2 条来信即将到期' }))
      assert.equal(await nav.innerText(), '58 待回复')
      if (mode === 'push') await log.release()
      else await push.flush(box.version)
      // A push can remove the full warning before the restore read completes.
      // Only Telegram is visible for that intermediate render.
      if (recorded)
        await recorded([
          '1 待回复/mail-notice row full',
          ...(mode === 'push' ? ['1 待回复/mail-notice row pending'] : []),
          '58 待回复/mail-notice row soon',
        ])
      await click('优先处理')
      await waitCount(2)
      assert.deepEqual(await q('.letter .mail-number').allTextContents(), ['#6', '#5'])
      assert.equal(await page.getByLabel('筛选平台').inputValue(), 'qq')
      await t.checkNumber(
        q('.bot-title'),
        before.letters.find((l) => l.arrival === 6),
      )
      assert.equal(row(box, a), undefined)
      assert.deepEqual(await inspect(), box)
      assert.equal(await log.restore(), 1)
      assert.deepEqual(await log.clears(), [])
      await w.check()
      console.log(
        '通过 · ' +
          { response: '恢复回包先到', push: '新推送先到', button: '旧满箱入口不自动选信' }[mode] +
          '，#61 替换 #3，微信仍静音，全箱 59、首页 58，新提醒只打开 #6',
      )
    } finally {
      await push.restore()
    }
  })
}

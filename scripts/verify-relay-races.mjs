// Exercise real local IPC in a throwaway host. Delivery of a pushed count
// and completion of a requested count are two independent channels.
import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'
import { inboxReadGate, mailFixture, setMailTime, wakeAndWait } from './mail-fixture.mjs'

async function deferPush({ app, page }) {
  await app.evaluate(({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    const send = wc.send
    const pending = (globalThis.delayedCount = {
      last: null,
      restore: () => {
        wc.send = send
      },
      flush: () => {
        pending.restore()
        wc.send('companion:social', pending.last)
      },
    })
    wc.send = function (name, ...args) {
      if (name === 'companion:social') {
        pending.last = args[0]
        return
      }
      return send.call(this, name, ...args)
    }
  })
  const until = async (version) => {
    const end = Date.now() + 5000
    while ((await app.evaluate(() => globalThis.delayedCount.last?.version)) !== version) {
      assert.ok(Date.now() < end, '没有截获指定版本的推送')
      await new Promise((r) => setTimeout(r, 20))
    }
    return app.evaluate(() => globalThis.delayedCount.last)
  }
  async function flush(version) {
    const listener = await page.evaluateHandle((version) => {
      const delivered = new Promise((resolve, reject) => {
        const off = window.companion.onSocial((c) => {
          if (c.version !== version) return
          off()
          clearTimeout(timer)
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))
        })
        const timer = setTimeout(() => {
          off()
          reject(Error('推送未抵达窗口'))
        }, 5000)
      })
      return { delivered }
    }, version)
    try {
      await app.evaluate(() => globalThis.delayedCount.flush())
      await listener.evaluate((s) => s.delivered)
    } finally {
      await listener.dispose()
    }
  }
  return { until, flush, restore: () => app.evaluate(() => globalThis.delayedCount.restore()) }
}
async function prepare(ctx, scope) {
  const { q, btn, click, openDemo, inspect, draft, close, visible, page } = ctx
  await ctx.size(1180, 800)
  await click('社交消息')
  await openDemo('微信 ClawBot')
  const old = (await inspect()).letters[0]
  await setMailTime(ctx, old.at)
  await draft().fill('只属于原连接的草稿')
  await click('提醒与免打扰')
  await click(scope + '提醒')
  await click(scope === 'QQ' ? '直到退出' : '15 分钟')
  await q('dialog[aria-label="提醒与免打扰"]').getByTitle('关闭').click()
  await close()
  await wakeAndWait(ctx, old.at)
  const bar = q('.mail-notice')
  const nav = btn('社交消息').locator('small')
  const ready = async () => {
    await visible(bar.filter({ hasText: '1 条' }))
    assert.equal(await nav.innerText(), '1 待回复')
    assert.doesNotMatch(await bar.innerText(), /小禾|加班|异常|中断/)
  }
  if (scope === 'QQ') await ready()
  else assert.equal(await nav.innerText(), '免打扰')
  const initial = await page.evaluate(() => window.companion.socialBadge())
  const g = await inboxReadGate(ctx)
  const drop = async () => (await ctx.ipc({ op: 'demoDrop', platform: 'weixin' })).inbox
  const reconnect = async () => {
    const box = (await ctx.ipc({ op: 'demo', platform: 'weixin', replaceIds: [old.id] })).inbox
    const [next] = box.letters
    assert.equal(box.letters.length, 1)
    assert.notEqual(next.id, old.id)
    for (const k of ['text', 'author', 'platform', 'peer', 'group']) assert.equal(next[k], old[k])
    return box
  }
  const checkNew = async (box, counts) => {
    assert.deepEqual(counts.byPlatform, initial.byPlatform)
    assert.ok(counts.changes.weixin.pending > initial.changes.weixin.pending)
    await ready()
    const offset = (await g.closedLetters()).length
    await click('打开收件箱')
    await ctx.waitCount(1)
    await mailFixture(ctx).opened(old.text)
    assert.equal(await draft().inputValue(), '')
    assert.equal(await page.getByLabel('筛选平台').inputValue(), scope === 'QQ' ? 'weixin' : 'all')
    await close()
    assert.deepEqual(await inspect(), box)
    assert.deepEqual((await g.closedLetters()).slice(offset), [box.letters[0].id])
    const writes = (await g.ops()).filter((x) => !['badge', 'read', 'cancel'].includes(x))
    assert.deepEqual(writes, ['demoDrop', 'demo'])
  }
  return { old, bar, nav, g, drop, reconnect, checkNew, ready }
}
for (const mode of ['旧按钮', '旧读取', '已隐藏', '空格跨更新']) {
  await offlineWindow('relay-target', async (ctx) => {
    const { btn, page, visible, q, close } = ctx
    const { old, bar, g, drop, reconnect, checkNew } = await prepare(ctx, 'QQ')
    const action = await btn('打开收件箱').elementHandle()
    if (mode === '已隐藏') {
      await ctx.click('隐藏社交提醒')
      await wakeAndWait(ctx, old.at)
      assert.equal(await bar.count(), 0)
    }
    const push = await deferPush(ctx)
    try {
      if (mode === '空格跨更新') {
        await action.focus()
        await page.keyboard.down('Space')
      }
      if (mode === '旧读取') {
        await g.gate()
        await action.click()
        await g.held()
      }
      await drop()
      const next = await reconnect()
      const count = await push.until(next.version)
      if (mode === '旧按钮' || mode === '旧读取') {
        if (mode === '旧按钮') {
          assert.ok(await action.evaluate((e) => e.isConnected))
          await action.click()
        } else await g.release()
        await visible(q('.social-error').filter({ hasText: '重新选择' }))
        await ctx.waitCount(1)
        assert.equal(await q('.letter-view,.letter[aria-pressed=true]').count(), 0)
        assert.equal(await ctx.draft().count(), 0)
        assert.deepEqual(await g.closedLetters(), [])
        await close()
      }
      await push.flush(next.version)
      if (mode === '空格跨更新') {
        await page.keyboard.up('Space')
        assert.equal(await action.evaluate((e) => e.isConnected), false)
        assert.equal(await q('dialog[open]').count(), 0)
      }
      await checkNew(next, count)
      assert.equal(await g.restore(), Number(mode === '旧读取'))
      console.log('通过 · ' + mode + '，旧操作未选替代信，新提醒实际打开新微信，未继承原稿或发出回复')
    } finally {
      await push.restore()
    }
  })
}

for (const before of [true, false]) {
  await offlineWindow('relay-order', async (ctx) => {
    const { page } = ctx
    const { old, nav, g, drop, reconnect, checkNew, ready } = await prepare(ctx, '全部平台')
    await drop()
    await wakeAndWait(ctx, old.at)
    const push = await deferPush(ctx)
    const trace = await page.evaluateHandle(() => {
      const invalid = []
      const observe = new MutationObserver(() => {
        const side = document.querySelector('[aria-label="社交消息"] small')?.textContent
        const text = document.querySelector('.mail-notice')?.textContent ?? ''
        if (!['免打扰', '1 待回复'].includes(side) || /异常|中断/.test(text)) invalid.push([side, text])
      })
      observe.observe(document.body, { subtree: true, childList: true, characterData: true })
      return { observe, invalid }
    })
    try {
      await g.gate('badge')
      await setMailTime(ctx, old.at + 900000, false)
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
      await g.held()
      const stale = await g.heldBadge()
      assert.equal(stale.byPlatform.weixin.errors, 1)
      const next = await reconnect()
      const count = await push.until(next.version)
      assert.ok(count.version > stale.version)
      assert.equal(await nav.innerText(), '免打扰')
      if (before) {
        await g.release()
        await ready()
        await push.flush(next.version)
      } else {
        await push.flush(next.version)
        await ready()
        await g.release()
      }
      await ready()
      assert.deepEqual(
        await trace.evaluate(({ observe, invalid }) => {
          observe.disconnect()
          return invalid
        }),
        [],
      )
      await checkNew(next, count)
      assert.equal(await g.restore(), 1)
      console.log(
        '通过 · 旧断线计数在新推送' +
          (before ? '之前' : '之后') +
          '返回，恢复期间无连接异常闪回，确认打开新信',
      )
    } finally {
      await trace.dispose()
      await push.restore()
    }
  })
}

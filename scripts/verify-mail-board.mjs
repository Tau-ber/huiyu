// Use the user-facing controls, including the manual K08 walkthrough, on
// both synthetic models. Do not open a chooser for any actual USB device.
import assert from 'node:assert/strict'
import { boardFixture } from './input-fixture.mjs'
import { mailFixture } from './mail-fixture.mjs'
import { offlineWindow } from './offline-window.mjs'

for (const revD of [false, true])
  await offlineWindow('mail-board', async (ctx) => {
    const { page, q, click, visible, ipc, openDemo, draft, close, inspect } = ctx
    const b = await boardFixture(ctx, { revD })
    const m = mailFixture(ctx)
    await ctx.size(720, 550)
    const before = await m.read()
    const restore = async () => {
      await click('恢复上次')
      await click('确认恢复')
      await q('dialog[open]').waitFor({ state: 'hidden' })
      assert.deepEqual((await m.read()).mapping, before.mapping)
      assert.equal(await m.key.count(), 0)
    }
    const untouched = '先写到这里，回来再继续。'
    const chat = q('.composer textarea')
    await chat.fill(untouched)
    await click('社交消息')
    await openDemo('微信 ClawBot')
    const weixin = '回家路上报个平安。'
    await draft().fill(weixin)
    await openDemo('QQ 机器人')
    await openDemo('Telegram Bot')
    // Opting out of the reminder bar still permits deliberate access to mail.
    if (revD) {
      const panel = q('dialog[aria-label="提醒与免打扰"]')
      await click('提醒与免打扰')
      await click('全部平台提醒')
      await click('直到退出')
      await panel.getByTitle('关闭').click()
      await panel.waitFor({ state: 'detached' })
    }
    await m.enter()
    await m.field.fill('日语')
    await m.choice('我想学日语')
    await m.field.press('Enter')
    await m.replyFocus()
    assert.equal(await draft().inputValue(), '')
    await close()
    const quiet = async () => {
      await visible(ctx.btn('社交消息').filter({ hasText: '免打扰' }))
      assert.equal(await q('.mail-notice').count(), 0)
    }
    if (revD) await quiet()
    await m.device()
    await m.enable.click()
    await visible(q('.keys button[data-action=continue]:enabled'))
    await m.bind(8)
    await m.key.click()
    await m.choice('加班到十点')
    await m.field.press('ArrowDown')
    await m.choice('sort')
    await m.field.press('ArrowUp')
    await m.choice('加班到十点')
    await m.root.getByTitle('按下旋钮', { exact: true }).click()
    await m.replyFocus()
    assert.equal(await draft().inputValue(), weixin)
    await click('核对回复')
    await visible(q('dialog[aria-label="确认回复对象和内容"]').filter({ hasText: weixin }))
    await click('取消')
    await close()
    await restore()
    assert.equal(await chat.inputValue(), untouched)
    await m.enable.click()
    await visible(q('.keys button[data-action=continue]:disabled'))

    await b.connect()
    await b.enable.check()
    for (let i = 1; i <= 57; i++)
      await ipc({
        op: 'example',
        platform: i % 2 ? 'telegram' : 'qq',
        actor: i % 3 ? '小唐' : '阿远',
        text: '离线联试 · 来信 ' + i + ' 号',
      })
    const snapshot = (await inspect()).letters
    assert.equal(snapshot.length, 60)
    assert.ok(snapshot.every((l) => l.demo && l.state === 'pending' && !l.working))
    // Only the WeChat letter has a draft. All 59 others follow newest first.
    const order = [snapshot.at(-1), ...snapshot.slice(0, -1)]
    let turns = 0,
      repeats = 0
    for (let n = 1; n <= 9; n++) {
      await m.bind(n)
      assert.ok(await b.enable.isChecked())
      await b.emit(b.down(n))
      await m.count(60)
      await m.choice(order[0].text)
      await b.emit(b.down(n), b.up(n))
      await m.choice(order[0].text)
      // No input from a hidden page is replayed on visibility restoration.
      await page.evaluate(() =>
        Object.defineProperty(document, 'hidden', { configurable: true, value: true }),
      )
      try {
        await b.emit(b.turn(-1), b.down(0), b.up(0), b.down(n), b.up(n))
      } finally {
        await page.evaluate(() => delete document.hidden)
      }
      await m.choice(order[0].text)
      let index = 0
      const frames = []
      for (let i = 0; i < 256 + n; i++) {
        const delta = (i + n) % 5 < 2 ? -1 : 1
        const frame = b.turn(delta)
        index = (index + delta + 60) % 60
        frames.push(frame)
        turns++
        if (i % 4 === 0) {
          frames.push(frame)
          repeats++
        }
      }
      await b.emit(...frames)
      await m.choice(order[index].text)
      assert.equal(await m.current.getAttribute('id'), 'mail-option-' + index)
      await b.emit(b.turn(-1), b.down(0), b.up(0))
      await m.opened(order[(index + 59) % 60].text)
      await m.replyFocus()
      assert.equal(await draft().inputValue(), index === 1 ? weixin : '')
      await close()
      await restore()
    }
    assert.equal(turns, 2349)
    assert.equal(repeats, 591)
    await b.writes(1)
    await b.disconnect()
    await visible(q('aside').getByText(/已拔出/))
    if (revD) await quiet()
    assert.equal(await chat.inputValue(), untouched)
    assert.deepEqual((await inspect()).letters, snapshot)
    const after = await m.read()
    for (const k of ['lines', 'room', 'person', 'mode', 'mapping', 'dial', 'virtual', 'service'])
      assert.deepEqual(before[k], after[k])
    console.log(
      '通过 · 合成 ' +
        (revD ? 'Rev D（全部免打扰）' : 'G-ER.1') +
        ' 在 720 × 550 按指南手动设置并恢复 K08。满箱逐键绑定 9 个位置，突发旋转 2,349 格夹入 591 帧重复，隐藏输入与按住重报无穿透，原信、草稿及聊天不变',
    )
  })

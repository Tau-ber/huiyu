// Mix real UI state with disposable offline connectors and synthetic HID.
import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'
import { database, values, words } from './mix-fixture.mjs'
import { boardFixture, inputFixture } from './input-fixture.mjs'

const sizes = [
  [720, 550],
  [720, 560],
  [720, 600],
  [720, 650],
  [720, 675],
  [720, 683],
  [720, 684],
  [720, 685],
  [744, 686],
  [760, 708],
  [772, 709],
  [773, 710],
  [800, 600],
  [800, 800],
  [1024, 768],
  [1440, 900],
]
let frames = 0,
  hits = 0
async function inspect(ctx, t, label, shot) {
  for (const [w, h] of sizes) {
    await ctx.size(w, h)
    // Account for the title bar, including a height-only resize.
    await ctx.page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
    )
    try {
      hits += await t.fit(w === 720 && h === 550 ? shot : undefined)
    } catch (err) {
      throw new Error(label + ' ' + w + ' × ' + h + ' ' + err.message)
    }
    frames++
  }
}

await offlineWindow('input-resize', async (ctx) => {
  const { click, page, visible } = ctx
  const t = inputFixture(ctx)
  await t.panel()
  const original = await t.book()
  await t.draft().fill(words)
  await database(ctx, async (_, version) => {
    const v = version()
    await t.enter()
    await inspect(ctx, t, '模拟空状态')
    await click('逐项核对')
    await page.keyboard.down('1')
    await visible(t.root.getByText('请松开 K01'))
    await inspect(ctx, t, '模拟长按', 'press')
    await page.keyboard.up('1')
    await t.progress(1)
    await page.keyboard.press('0')
    await visible(t.root.getByText('提示「K02」，收到「按下旋钮」。请重试。'))
    await inspect(ctx, t, '模拟错位')
    await click('模拟重报')
    await click('信号详情')
    await inspect(ctx, t, '模拟重报和错位')
    await page.keyboard.press('Escape')
    await click('自由检查')
    await t.progress(2)
    await t.exit()
    assert.deepEqual(await t.book(), original)
    assert.equal(await t.draft().inputValue(), words)
    assert.equal(version(), v)
  })
  console.log(
    '通过 · 按住、调整窗口大小再松开只计一次，模拟错位、重报、明细、按 Esc 后进度保留。草稿和键位不变，零写入',
  )
})

await offlineWindow('input-live', async (ctx) => {
  const { q, page, visible, click, ipc } = ctx
  const b = await boardFixture(ctx)
  const t = inputFixture(ctx)
  const original = await t.seed()
  const start = await t.state()
  assert.equal(start.virtual, true)
  assert.equal(start.service, 'demo')
  assert.equal(original.pinned.length, 2)
  await b.connect()
  await b.enable.check()
  await t.enter()
  assert.deepEqual(
    await t.root.locator('.check-board strong').allTextContents(),
    values(original.current).slice(0, 9),
  )
  await click('逐项核对')
  await inspect(ctx, t, '核对起点')
  const later = t.root.locator('.check-later')
  await later.focus()
  const reply = await t.send({
    op: 'send',
    service: 'demo',
    room: start.room,
    text: '输入检查期间给我一个简短建议。',
  })
  assert.ok(reply.sent)
  assert.equal(reply.state.lines.at(-1).status, 'stream')
  await b.emit(b.down(1), b.up(1), b.down(2), b.up(2), b.down(3))
  await visible(t.root.getByText('请松开 K03'))
  assert.equal(await later.evaluate((el) => document.activeElement === el), true)
  await t.progress(2)
  for (const platform of ['qq', 'weixin', 'telegram']) await ipc({ op: 'demo', platform })
  const inbox = await ipc({ op: 'example', platform: 'qq', actor: '阿远', text: '本机模拟，记得回看。' })
  assert.equal(inbox.inbox.letters.length, 4)
  await visible(q('.mail-notice').filter({ hasText: '4 条社交消息待回复' }))
  await visible(q('.theirs[data-status=done]'))
  assert.equal(await later.evaluate((el) => document.activeElement === el), true)
  await t.progress(2)
  await inspect(ctx, t, '握住时收到来信', 'incoming')
  await b.emit(b.up(3))
  await t.progress(3)
  await b.emit(b.down(4), b.down(5))
  await visible(t.root.getByText('检测到同时操作，请每次只测一项。'))
  await inspect(ctx, t, '多键')
  await b.emit(b.up(4), b.up(5))
  await visible(t.root.getByText('按下并松开 K04'))
  await click('稍后再测')
  await b.press(0)
  await visible(t.root.getByText('提示「K05」，收到「按下旋钮」。请重试。'))
  await inspect(ctx, t, '实体错位')
  await b.emit(b.down(5))
  await click('重新检查')
  await visible(t.root.getByText('这次按压不完整，松开后请再按一次。'))
  await inspect(ctx, t, '按住重测')
  await b.emit(b.up(5))
  await t.progress(0)
  for (let i = 1; i <= 9; i++) await b.press(i)
  await b.emit(b.turn(-1), b.down(0), b.up(0), b.turn(1))
  await t.progress(12)
  await inspect(ctx, t, '核对完成')
  await click('自由检查')
  const done = await t.state()
  assert.equal(done.lines.length, start.lines.length + 2)
  assert.equal(done.lines.at(-1).status, 'done')
  assert.deepEqual(await t.book(), original)
  assert.equal(await t.draft().inputValue(), words)
  assert.equal(
    await t.root.locator('.check-latest small').last().textContent(),
    '本机映射 · 选择会话 · 共 1 格',
  )
  await database(ctx, async (_, version) => {
    const v = version()
    for (let part = 0; part < 20; part++) {
      await page.evaluate((part) => {
        for (let i = 0; i < 500; i++) {
          const frame = [1000 + 2 * (part * 500 + i), 3, 0, 1]
          navigator.hid.input(frame)
          navigator.hid.input(frame)
        }
      }, part)
    }
    await visible(t.root.getByText('忽略 9999+ · 跳变 9999+'))
    assert.equal((await t.counts())[11], '9999+ 次')
    await inspect(ctx, t, '计数上限', 'limit')
    await click('信号详情')
    assert.deepEqual(await t.details(), ['9999+', '0', '0', '0', '0', '9999+'])
    await inspect(ctx, t, '大计数详情')
    await b.disconnect()
    await visible(t.root.getByText('实体已断开'))
    await inspect(ctx, t, '断开时的详情')
    await t.exit()
    assert.equal(version(), v)
  })
  await b.writes(1)
  assert.deepEqual(await t.state(), done)
  assert.deepEqual(await t.book(), original)
  assert.equal(await t.draft().inputValue(), words)
  assert.deepEqual((await ctx.inspect()).letters, inbox.inbox.letters)
  console.log(
    '通过 · 核对时收到三平台四封模拟来信，聊天继续，按住状态和按钮焦点保留。20,000 条跳变和重复模拟信号不触发映射，原草稿、固定入口和恢复点均不变',
  )
  assert.equal(frames, 13 * sizes.length)
  console.log(
    '通过 · 输入检查在 ' +
      sizes.length +
      ' 种尺寸和 13 种状态共 ' +
      frames +
      ' 帧中核对 ' +
      hits +
      ' 个可操作按钮，中心均可点击，未发现裁切',
  )
})

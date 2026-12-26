// Drive only disposable profiles and the synthetic vendor collection.
import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'
import { database, words } from './mix-fixture.mjs'
import { boardFixture, inputFixture } from './input-fixture.mjs'

// Playwright does not name these keys. Dispatch both edges within the
// disposable renderer, without synthesizing OS keyboard input.
const standardKeys = (page) =>
  page.evaluate(() => {
    for (let i = 13; i <= 24; i++) {
      const key = 'F' + i
      for (const type of ['keydown', 'keyup'])
        document.activeElement.dispatchEvent(
          new KeyboardEvent(type, { key, code: key, keyCode: 111 + i, bubbles: true, cancelable: true }),
        )
    }
  })

await offlineWindow('input-example', async (ctx) => {
  const { page, q, click, visible, size, shot } = ctx
  const keyboard = page.keyboard
  const t = inputFixture(ctx)
  await size(1024, 768)
  await t.draft().fill(words)
  await t.panel()
  const state = await t.state()
  const book = await t.book()
  assert.equal(state.virtual, false)
  assert.equal(state.service, 'demo')
  await shot('input-device')
  await database(ctx, async (_, version) => {
    const v = version()
    await t.enter()
    await visible(t.root.getByText('模拟演示'))
    assert.equal(await t.root.locator('.check-board button').count(), 12)
    assert.equal(await t.step(), '点一下「K01」')
    assert.equal(await t.root.getByText('模拟重报').isDisabled(), true)
    assert.deepEqual(await t.root.locator('.check-spot strong').allTextContents(), [
      '继续',
      '停止',
      '新会话',
      '上一项',
      '确认',
      '下一项',
      '切换模式',
      '留空',
      '留空',
    ])
    await t.fit('start')
    await t.slot(0).click()
    await t.progress(1)
    assert.equal(await t.status(), 'K01 · 松开')
    await click('模拟重报')
    await t.progress(1)
    assert.equal(await t.status(), '重复序号 · 已忽略')
    await click('信号详情')
    assert.deepEqual(await t.details(), ['1', '0', '0', '0', '0', '0'])
    await t.fit('repeat')
    await keyboard.press('Escape')
    assert.equal(await t.status(), '重复序号 · 已忽略')
    for (const k of ['2', '3', '4', '5', '6', '7', '8', '9', 'ArrowLeft', '0', 'ArrowRight'])
      await keyboard.press(k)
    await t.progress(12)
    assert.equal(await t.step(), '12 项模拟完成')
    assert.equal(await t.status(), '顺时针 · 一格')
    assert.deepEqual(await t.counts(), Array(12).fill('1 次'))
    await size(720, 550)
    await t.fit('complete')
    for (let i = 0; i < 12; i++) await t.slot(i).click()
    assert.deepEqual(await t.counts(), Array(12).fill('2 次'))
    await click('重新检查')
    await t.progress(0)
    assert.equal(await t.tool(), '忽略 0 · 跳变 0')
    assert.equal(await t.root.getByText('模拟重报').isDisabled(), true)
    await t.exit()
    assert.equal(version(), v)
    assert.deepEqual(await t.state(), state)
    assert.deepEqual(await t.book(), book)
    assert.equal(await t.draft().inputValue(), words)
    console.log(
      '通过 · 空资料模拟九键、留空键、旋钮左右与按压共 12 项。重报不增进度，重测清零，未启用虚拟或实体映射，零提交',
    )
  })
  await t.enter()
  await t.root.evaluate((root) => {
    for (const options of [
      { isComposing: true },
      { keyCode: 229 },
      { repeat: true },
      { shiftKey: true },
      { ctrlKey: true },
      { altKey: true },
      { metaKey: true },
    ]) {
      for (const key of ['1', '0', 'ArrowRight', 'Escape']) {
        if (key === 'Escape' && options.shiftKey) continue
        root.dispatchEvent(
          new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options }),
        )
      }
    }
  })
  await t.progress(0)
  assert.deepEqual(await t.counts(), Array(12).fill('待测'))
  await keyboard.down('9')
  await keyboard.down('9')
  await keyboard.up('9')
  await t.progress(1)
  assert.equal((await t.counts())[8], '1 次')
  for (const k of ['Control+f', 'Meta+Shift+o']) await keyboard.press(k)
  await standardKeys(page)
  assert.equal(await q('dialog[open]').count(), 1)
  await keyboard.press('Escape')
  await t.closed()
  await t.enter()
  await t.progress(0)
  assert.deepEqual(await t.counts(), Array(12).fill('待测'))
  await click('关闭输入检查')
  await t.closed()
  assert.equal(await t.draft().inputValue(), words)
  assert.deepEqual(await t.state(), state)
  console.log(
    '通过 · 组字、长按、快捷键与标准键盘输入不会误触，Esc 分层返回，退出后焦点回到入口，再进入不保留记录',
  )
})

await offlineWindow('input-record', async (ctx) => {
  const { page, q, click, visible, size, shot } = ctx
  const t = inputFixture(ctx)
  const kb = page.keyboard
  const open = ctx.btn('本轮记录')
  const preview = q('dialog[aria-label="本轮记录"][open]')
  const field = preview.getByLabel('记录预览')
  const copy = ctx.btn('复制记录')
  const copied = () => page.evaluate(() => globalThis.su7TestCopy)
  const isolated = () =>
    page.evaluate(() => Object.hasOwn(navigator, 'clipboard') && !navigator.clipboard.readText)
  await size(720, 550)
  await t.draft().fill(words)
  await t.panel()
  await t.enter()
  await database(ctx, async (_, version) => {
    const before = version()
    await click('逐项核对')
    await kb.press('2')
    await kb.down('8')
    await open.click()
    await visible(field)
    const initial = await field.inputValue()
    assert.match(initial, /模拟演示/)
    assert.match(initial, /未松开 · K08/)
    assert.ok(!initial.includes(words))
    assert.equal(await copied(), undefined)
    await kb.up('8')
    await visible(preview.getByText(/检查结果已变化/))
    assert.equal(await field.inputValue(), initial)
    assert.ok(await copy.isDisabled())
    await click('更新记录')
    const current = await field.inputValue()
    assert.match(current, /输入覆盖 2\/12\n逐项核对 0\/12/)
    assert.match(current, /提示 K01，收到 K08/)
    assert.match(current, /未松开 · 无/)
    await field.focus()
    await kb.press('ArrowRight')
    await kb.press('3')
    assert.equal(await field.inputValue(), current)
    assert.ok(await isolated())
    await copy.click()
    await visible(preview.getByText('已复制到剪贴板。'))
    assert.equal(await copied(), current)
    assert.ok(
      await preview.evaluate(
        (el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight,
      ),
      '小窗口只允许记录正文内部滚动',
    )
    await shot('input-record')
    await kb.press('Escape')
    await preview.waitFor({ state: 'hidden' })
    assert.ok(await open.evaluate((el) => el === document.activeElement))
    await click('自由检查')
    await t.progress(2)
    await click('重新检查')
    await open.click()
    assert.match(await field.inputValue(), /输入覆盖 0\/12/)
    await page.evaluate(() => {
      navigator.clipboard.writeText = async () => {
        throw Error('模拟拒绝复制')
      }
    })
    await copy.click()
    await visible(preview.getByText(/手动复制/))
    assert.ok(await field.evaluate((el) => el.selectionStart === 0 && el.selectionEnd === el.value.length))
    assert.equal(await copied(), current)
    await click('返回检查')
    await t.exit()
    assert.equal(version(), before)
    assert.equal(await t.draft().inputValue(), words)
  })
  console.log('通过 · 预览期间松开、更新、拒绝复制与返回检查，草稿不进入记录，数据库无写入')
})

await offlineWindow('input-board', async (ctx) => {
  const { page, q, click, visible, size } = ctx
  const b = await boardFixture(ctx, { firstBusy: true })
  const t = inputFixture(ctx)
  await t.draft().fill(words)
  await size(1024, 768)
  await t.panel()
  await click('连接 SU7')
  await visible(q('.su7-device [role=alert]').filter({ hasText: 'AUDIO_BUSY' }))
  await t.enter()
  await visible(t.root.getByText('模拟演示'))
  await b.press(1)
  await t.progress(0)
  await t.exit()
  await b.connect()
  const before = await t.state()
  const book = await t.book()
  await database(ctx, async (_, version) => {
    const v = version()
    await t.enter()
    await visible(t.root.getByText('实体 · G-ER.1'))
    assert.equal(await t.root.locator('.check-spot').count(), 12)
    assert.equal(await t.root.locator('.check-board button').count(), 0)
    assert.equal(await t.root.getByText('模拟重报').count(), 0)
    for (const key of ['1', '0', 'ArrowLeft', 'ArrowRight']) await page.keyboard.press(key)
    await standardKeys(page)
    await t.slot(1).click()
    await t.progress(0)
    await b.emit(b.down(8))
    await visible(q('[data-slot="7"][data-phase=down]'))
    assert.equal(await t.step(), '请松开 K08')
    assert.equal(await t.status(), 'K08 · 按下')
    await t.progress(0)
    await t.fit('held')
    const end = b.up(8)
    await b.emit(end, end)
    await t.progress(1)
    await b.press(9)
    for (const k of [1, 2, 3, 4, 5, 6, 7, 0]) await b.press(k)
    await b.emit(b.turn(-1), b.turn(1))
    await t.progress(12)
    assert.deepEqual(await t.counts(), Array(12).fill('1 次'))
    assert.equal(await t.step(), '12 项均收到信号')
    assert.equal(await t.tool(), '忽略 1 · 跳变 0')
    await t.fit('signals')
    await t.exit()
    assert.equal(await b.enable.isChecked(), false)
    assert.deepEqual(await t.state(), before)
    assert.deepEqual(await t.book(), book)
    await b.writes(2)
    assert.equal(version(), v)
    console.log(
      '通过 · 身份失败只可演示。合成 G-ER.1 在映射关闭时接收完整 12 项，按下等待松开，留空键有记录，标准键盘及页面点击不伪造实体信号',
    )

    await b.enable.check()
    await b.emit(b.down(8))
    await t.enter()
    assert.equal(await t.step(), '请松开 K08')
    await b.emit(b.up(8))
    await visible(t.root.getByText('K08 · 松开未计次', { exact: true }))
    assert.equal(await t.status(), 'K08 · 松开未计次')
    await b.emit(b.down(1))
    await click('重新检查')
    await b.emit(b.up(1))
    await t.progress(0)
    const down = b.down(2)
    await b.emit(down, down, b.down(2), b.up(2), down, b.up(1))
    await b.raw([Array(64).fill(0), Array(63).fill(0)])
    await b.emit(b.down(3))
    b.up(3) // omit one report to simulate an interruption
    await b.emit(b.up(3))
    await visible(t.root.getByText('序号不连续', { exact: true }))
    await t.progress(1)
    assert.equal((await t.counts())[2], '待测')
    assert.equal(await t.status(), '序号不连续')
    await click('信号详情')
    assert.deepEqual(await t.details(), ['1', '1', '1', '1', '2', '1'])
    await t.fit('filtered')
    await page.keyboard.press('Escape')
    await b.press(3)
    await t.progress(2)
    await b.emit(b.down(1))
    await t.exit()
    assert.equal(await b.enable.isChecked(), true)
    await b.emit(b.down(1), b.up(1))
    assert.deepEqual(await t.state(), before)
    assert.deepEqual(await t.book(), book)
    assert.equal(await t.draft().inputValue(), words)
    assert.equal(version(), v)
    await b.writes(2)
    console.log(
      '通过 · 已启用映射时独占输入，按住进入、重测及退出均不补发。重复、重报、过期、单独松开、错误长度及序号跳变逐项核对，无配置写入',
    )
  })

  // Closing the modal must leave the original mapping usable, once per press.
  await b.press(1)
  await visible(q('.typing'))
  await t.enter()
  await b.press(2)
  await t.progress(1)
  assert.equal(await q('.typing').isVisible(), true)
  await b.emit(b.down(0))
  await click('本轮记录')
  const field = page.getByLabel('记录预览')
  assert.match(await field.inputValue(), /实体输入 · G-ER\.1/)
  await b.disconnect()
  await visible(page.getByText(/检查结果已变化/))
  assert.ok(await ctx.btn('复制记录').isDisabled())
  await click('更新记录')
  assert.match(await field.inputValue(), /已断开，保留断开前记录/)
  assert.match(await field.inputValue(), /未松开 · 按下旋钮/)
  await click('返回检查')
  await visible(t.root.getByText('实体已断开'))
  await b.emit(b.up(0), b.turn(1))
  await b.press(1)
  await t.progress(1)
  assert.equal((await t.counts())[10], '未松开')
  assert.equal(await t.root.getByText('重新检查').isDisabled(), true)
  await size(720, 550)
  await t.fit('unplug')
  await t.exit()
  await visible(q('.theirs[data-status=done]'))
  assert.equal((await t.state()).lines.length, 2)
  await b.connect()
  await b.press(1)
  await t.enter()
  await t.progress(0)
  await b.press(1)
  await t.progress(1)
  await t.exit()
  await b.writes(3)
  assert.equal(await b.enable.isChecked(), false)
  assert.equal((await t.state()).lines.length, 2)
  assert.equal(await t.draft().inputValue(), words)
  console.log(
    '通过 · 退出后正常按一次继续只发送一次本机请求。检查中停止键与拔线不打断回复。保留断开前结果，重连后映射关闭且重新计数',
  )
})

await offlineWindow('input-revd', async (ctx) => {
  const { page, visible, click } = ctx
  const b = await boardFixture(ctx, { revD: true })
  const t = inputFixture(ctx)
  await t.panel()
  await b.connect()
  await b.enable.check()
  await t.enter()
  await visible(t.root.getByText('实体 · Rev D'))
  const hide = (hidden) =>
    page.evaluate((v) => {
      if (v) Object.defineProperty(document, 'hidden', { configurable: true, value: true })
      else Reflect.deleteProperty(document, 'hidden')
      document.dispatchEvent(new Event('visibilitychange'))
    }, hidden)
  await b.press(7)
  await b.emit(b.down(1))
  await hide(true)
  await b.emit(b.up(1), b.down(2), b.turn(1), b.down(3), b.up(3))
  await hide(false)
  await b.emit(b.up(2))
  await visible(t.root.getByText('K02 · 松开未计次', { exact: true }))
  await t.progress(1)
  assert.deepEqual(await t.counts(), Array(12).fill('待测').with(6, '1 次'))
  await click('重新检查')
  await b.emit(...Array.from({ length: 10 }, (_, i) => b.down(i)))
  await visible(t.root.locator('[data-slot="8"][data-phase=down]'))
  await t.progress(0)
  assert.equal((await t.counts()).filter((x) => x === '按住').length, 10)
  await b.emit(b.turn(1), b.turn(-1))
  await b.emit(...Array.from({ length: 10 }, (_, i) => b.up(9 - i)))
  await t.progress(12)
  assert.deepEqual(await t.counts(), Array(12).fill('1 次'))
  await t.fit('revd')
  await t.exit()
  await b.writes(1)
  assert.equal((await t.state()).lines.length, 0)
  console.log(
    '通过 · 合成 Rev D 跨隐藏窗口不补计，10 个触点同时按住、双向旋转与反序松开各计一次，未执行映射，仅一次身份查询',
  )
})

await offlineWindow('input-guide', async (ctx) => {
  const { page, click, size, visible } = ctx
  const t = inputFixture(ctx)
  const kb = page.keyboard
  await size(720, 550)
  await t.panel()
  await t.enter()
  await kb.press('9')
  await t.progress(1)
  await click('逐项核对')
  await t.progress(0)
  await kb.press('2')
  await t.progress(0)
  await visible(t.root.getByText('提示「K01」，收到「K02」。请重试。'))
  assert.equal(await t.slot(1).getAttribute('data-mismatch'), 'true')
  await t.fit('mismatch')
  await kb.down('1')
  assert.equal(await t.step(), '请松开 K01')
  await t.progress(0)
  assert.equal(await t.root.getByText('稍后再测').isDisabled(), true)
  await kb.down('2')
  await kb.up('2')
  await kb.up('1')
  await t.progress(0)
  await visible(t.root.getByText('检测到同时操作，请每次只测一项。'))
  await kb.down('1')
  await t.root.evaluate(() => window.dispatchEvent(new Event('blur')))
  await kb.up('1')
  await t.progress(0)
  await kb.down('1')
  await click('重新检查')
  await kb.up('1')
  await t.progress(0)
  await kb.press('1')
  await t.progress(1)
  await click('稍后再测')
  assert.equal(await t.step(), '点一下「K03」')
  const later = t.root.locator('.check-later')
  await later.focus()
  await kb.down('3')
  await visible(t.root.getByText('请松开 K03'))
  assert.equal(await later.isDisabled(), true)
  assert.equal(await later.evaluate((el) => document.activeElement === el), true)
  await later.evaluate((el) => el.click())
  assert.equal(await t.slot(2).getAttribute('data-next'), 'true')
  await kb.up('3')
  await t.progress(2)
  for (const key of ['4', '5', '6', '7', '8', '9']) await kb.press(key)
  await t.progress(8)
  await kb.press('ArrowRight')
  await t.progress(8)
  await visible(t.root.getByText('提示「逆时针」，收到「顺时针」。请重试。'))
  await t.fit('direction')
  await kb.press('ArrowLeft')
  await kb.press('0')
  await kb.press('ArrowRight')
  await t.progress(11)
  assert.equal(await t.step(), '点一下「K02」')
  assert.equal(await t.root.getByText('稍后再测').isDisabled(), true)
  await click('自由检查')
  await t.progress(11)
  assert.equal((await t.counts())[11], '2 次')
  await kb.press('2')
  await t.progress(12)
  await click('逐项核对')
  await t.progress(11)
  assert.equal(await t.step(), '点一下「K02」')
  await kb.press('2')
  await t.progress(12)
  assert.deepEqual(await t.counts(), Array(12).fill('已核对'))
  await t.fit('verified')
  await t.exit()
  console.log(
    '通过 · 逐项核对发现键位互换与旋钮反向。多键、失焦和重测不误判。跳过 K02 后回到原项，切换到自由检查不能抵扣，补测后 12 项相符',
  )
})

await offlineWindow('input-prompt', async (ctx) => {
  const { click, visible, size } = ctx
  const b = await boardFixture(ctx)
  const t = inputFixture(ctx)
  await t.panel()
  await b.connect()
  await t.enter()
  await click('逐项核对')
  await size(720, 550)
  const input = async (i) => {
    if (i === 9 || i === 11) await b.emit(b.turn(i === 9 ? -1 : 1))
    else await b.press(i === 10 ? 0 : i + 1)
  }
  for (let i = 0; i < 12; i++) {
    for (let wrong = 0; wrong < 12; wrong++) {
      if (i === wrong) continue
      await input(wrong)
      await visible(t.root.locator('[data-slot="' + wrong + '"][data-mismatch=true]'))
      await t.progress(i)
      assert.equal(await t.slot(i).getAttribute('data-next'), 'true')
    }
    await input(i)
    await t.progress(i + 1)
  }
  await t.fit('matched')
  await click('自由检查')
  assert.deepEqual(await t.counts(), Array(12).fill('12 次'))
  await t.exit()
  await b.writes(1)
  assert.equal((await t.state()).lines.length, 0)
  console.log(
    '通过 · 合成实体逐项核对，最小窗口下逐个注入 132 种错误位置和 12 种匹配位置，全部按期望留在原项或推进。原始次数独立且没有聊天动作',
  )
})

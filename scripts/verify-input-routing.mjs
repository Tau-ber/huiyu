// One disposable profile per dial scope. No real board, network or OS input.
import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'
import { boardFixture, inputFixture } from './input-fixture.mjs'
import { practiceControls } from './practice-fixture.mjs'
import { database, values, words } from './mix-fixture.mjs'

for (const dial of ['person', 'room']) {
  await offlineWindow('input-routing', async (ctx) => {
    const { page, q, visible, click } = ctx
    const board = await boardFixture(ctx, { revD: dial === 'room' })
    const c = inputFixture(ctx)
    const trial = practiceControls(ctx)
    const { emit, turn, down, up, press, enable } = board
    const layout = {
      mapping: ['continue', 'next', 'confirm', 'prev', 'stop', 'new', 'mode', 'phrases', 'none'],
      dial,
    }
    const name = '联调方案'
    if (dial === 'room') {
      for (const title of ['记录甲', '记录乙']) {
        const { state } = await c.send({ op: 'new' })
        await c.send({ op: 'rename', id: state.room, title })
      }
    }
    await c.send({ op: 'map', ...layout })
    await c.change({ action: 'save', name })
    await c.send({ op: 'virtual', value: true })
    await page.reload()
    await visible(c.draft())
    await c.draft().fill(words)
    await c.panel()
    await board.connect()
    await enable.check()
    const start = await c.state()
    const book = await c.book()
    assert.equal(start.service, 'demo')
    assert.equal(start.virtual, true)
    assert.deepEqual(book.current, layout)
    const options = dial === 'person' ? start.people : start.rooms
    assert.ok(options.length >= 3)
    const at = options.findIndex((v) => v.id === start[dial])
    assert.ok(at >= 0)
    const next = options[(at + 1) % options.length]
    const track = q('.su7-track')
    const angle = () => q('.su7-device .dial span').evaluate((el) => el.style.transform)
    const paint = () =>
      page.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
      )
    const preselect = async () => {
      await press(2)
      await visible(q('.su7-track[data-selecting=true]'))
      assert.equal(await track.locator('span').textContent(), next.name ?? next.title)
    }
    const idle = async () => {
      await paint()
      assert.equal(await track.getAttribute('data-selecting'), 'false')
      assert.equal(await q('.preview, .dial-picker, .typing, dialog[open]').count(), 0)
      assert.equal(await c.draft().inputValue(), words)
      assert.deepEqual(await c.state(), start)
      assert.deepEqual(await c.book(), book)
    }
    const checkPhrases = async () => {
      await press(8)
      await visible(q('.dial-choice[aria-selected=true]'))
      await c.esc()
      await idle()
    }
    const record = page.getByLabel('记录预览')
    const corrected = async () => {
      await click('逐项核对')
      for (const n of [1, 3, 2]) await press(n)
      await c.progress(2)
      await click('本轮记录')
      assert.match(await record.inputValue(), /输入覆盖 3\/12\n逐项核对 2\/12/)
      assert.match(await record.inputValue(), /提示 K02，收到 K03 · K02 已纠正/)
      await click('返回检查')
    }

    await database(ctx, async (_, version) => {
      const v = version()
      await checkPhrases()
      // K02 is Next here. Neither checking the board nor leaving it can consume a preselection.
      await preselect()
      await c.enter()
      assert.equal(await track.getAttribute('data-selecting'), 'false')
      assert.deepEqual(
        await c.root.locator('.check-spot strong').allTextContents(),
        values(layout).slice(0, 9),
      )
      await corrected()
      const initial = await angle()
      await emit(turn(1), down(0), up(0), down(8))
      await c.exit()
      assert.ok(await enable.isChecked())
      await emit(down(8), up(8))
      await idle()
      assert.equal(await angle(), initial)
      await press(0)
      await idle()
      await checkPhrases()

      await preselect()
      await c.list()
      assert.equal(await track.getAttribute('data-selecting'), 'false')
      await c.row(name).getByText('查看方案').click()
      await trial.enter()
      assert.deepEqual(await trial.map(), values(layout))
      await trial.key('2')
      const sample = await trial.candidate()
      const screen = await trial.body().innerText()
      await emit(turn(1), down(0), up(0), down(1), up(1))
      await paint()
      assert.equal(await trial.body().innerText(), screen)
      assert.equal(await angle(), initial)
      await trial.key('3')
      assert.equal(await (dial === 'person' ? trial.person() : trial.room()), sample)
      await trial.leave()
      await c.esc()
      await c.esc()
      await q('dialog[open]').waitFor({ state: 'hidden' })
      await press(3)
      await idle()

      // Keep virtual controls enabled so disabling the board alone must clear its old choice.
      await emit(turn(1))
      await visible(q('.su7-track[data-selecting=true]'))
      assert.notEqual(await angle(), initial)
      await board.disconnect()
      await visible(ctx.btn('连接 SU7'))
      await idle()
      await board.connect()
      await press(2)
      await idle()
      await enable.check()
      await press(0)
      await idle()

      await c.enter()
      await corrected()
      await emit(down(0))
      await board.disconnect()
      await visible(c.root.getByText('实体已断开'))
      await click('本轮记录')
      assert.match(await record.inputValue(), /已断开/)
      assert.match(await record.inputValue(), /K02 已纠正\n未松开 · 按下旋钮/)
      await click('返回检查')
      await c.exit()
      await board.connect()
      await c.enter()
      await click('本轮记录')
      assert.match(await record.inputValue(), /输入覆盖 0\/12\n逐项核对未开始\n未松开 · 无/)
      await click('返回检查')
      await c.exit()
      assert.equal(await enable.isChecked(), false)
      await enable.check()
      await emit(up(0))
      await idle()
      await preselect()
      await page.keyboard.press('Escape')
      await idle()
      assert.equal(version(), v)
    })
    // A fresh turn + press, even within a single delivery, must select the latest option once.
    const confirmTurn = (dir) => emit(turn(dir), down(0), up(0))
    await confirmTurn(1)
    await paint()
    assert.equal((await c.state())[dial], next.id)
    assert.equal(await track.getAttribute('data-selecting'), 'false')
    await confirmTurn(-1)
    await page.waitForFunction((text) => document.querySelector('.composer textarea').value === text, words)
    assert.equal((await c.state()).room, start.room)
    // A second detent immediately followed by confirmation must not select the first.
    await preselect()
    await confirmTurn(1)
    await paint()
    assert.equal((await c.state())[dial], options[(at + 2) % options.length].id)
    await emit(turn(-1), turn(-1), down(0), up(0))
    await page.waitForFunction((text) => document.querySelector('.composer textarea').value === text, words)
    assert.equal((await c.state()).room, start.room)
    if (dial === 'person') {
      for (const key of [6, 7]) {
        const before = await c.state()
        await emit(turn(1), down(key), up(key), down(0), up(0))
        await paint()
        const after = await c.state()
        assert.equal(after.person, start.person)
        assert.notEqual(after.room, before.room)
        assert.equal(after.mode !== before.mode, key === 7)
        assert.equal(await track.getAttribute('data-selecting'), 'false')
      }
    }
    assert.deepEqual(await c.book(), book)
    assert.equal((await c.state()).lines.length, 0)
    await board.writes(3)
    console.log(
      '通过 · ' + dial + ' 自定义映射，检查、试按、跨退出按住、断连与复测，快速旋转确认并返回原草稿',
    )
  })
}

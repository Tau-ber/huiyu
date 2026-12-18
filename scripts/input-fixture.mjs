import assert from 'node:assert/strict'
import { installSimulatedBoard } from './hid-fixture.mjs'
import { controls } from './mix-fixture.mjs'

export async function boardFixture(ctx, options = {}) {
  const { page, q, visible, click } = ctx
  await page.addInitScript(installSimulatedBoard, { firstBusy: false, ...options })
  await page.reload()
  await visible(q('.composer textarea'))
  const enable = page.getByLabel('启用实体映射，仅控制本客户端')
  const trace = () => page.evaluate(() => navigator.hid.trace())
  let seq = 0
  const key = (n, value) => [++seq, n ? 1 : 2, n, value]
  const down = (n) => key(n, 1)
  const up = (n) => key(n, 0)
  const turn = (dir) => [++seq, 3, 0, dir]
  const emit = (...rows) => page.evaluate((events) => events.forEach(navigator.hid.input), rows)
  const raw = (frames) => page.evaluate((rows) => rows.forEach((f) => navigator.hid.raw(f)), frames)
  const press = (n) => emit(down(n), up(n))
  const connect = async () => {
    await click('连接 SU7')
    await visible(enable)
    assert.equal(await enable.isChecked(), false)
    assert.equal((await trace()).opened, true)
    seq = 0
  }
  const disconnect = () => page.evaluate(() => navigator.hid.unplug())
  const writes = async (total) => {
    const state = await trace()
    assert.equal(state.writes.length, total)
    assert.equal(state.filters.length, total)
    for (const row of state.writes) {
      assert.equal(row.length, 64)
      assert.deepEqual(row.slice(0, 6), [83, 85, 55, 1, 1, 0])
      assert.ok(row[6] || row[7])
      assert.ok(row.slice(8).every((v) => v === 0))
    }
  }
  return { enable, trace, connect, disconnect, writes, emit, raw, press, down, up, turn }
}

export function inputFixture(ctx) {
  const { q, click, visible } = ctx
  const c = controls(ctx)
  const root = q('dialog.input-check[open]')
  const slot = (i) => root.locator('[data-slot="' + i + '"]')
  const step = () => root.locator('h3').textContent()
  const status = () => root.locator('[role="status"]').textContent()
  const details = () => root.locator('.check-stats b').allTextContents()
  const tool = () => root.locator('.check-tools small').textContent()
  const counts = () => root.locator('.check-spot small').allTextContents()
  const progress = async (n) => {
    await visible(root.locator('progress[value="' + n + '"]'))
    assert.equal(await root.locator('.check-spot[data-done=true]').count(), n)
  }
  const enter = async () => {
    await click('输入检查')
    await visible(root)
    await progress(0)
    assert.equal(await q('dialog[open]').count(), 1)
  }
  const closed = async () => {
    await root.waitFor({ state: 'hidden' })
    assert.equal(await q('.input-check-open').evaluate((e) => document.activeElement === e), true)
  }
  const exit = async () => {
    await click('结束检查')
    await closed()
  }
  const fit = async (name) => {
    const result = await root.evaluate((dialog) => {
      const problems = []
      let hits = 0
      const outer = dialog.getBoundingClientRect()
      if (outer.top < 0 || outer.bottom > innerHeight + 1 || outer.left < 0 || outer.right > innerWidth + 1)
        problems.push(['outside', innerWidth, innerHeight])
      for (const e of [dialog, ...dialog.querySelectorAll('*')]) {
        if (!(e instanceof HTMLElement) || !e.clientWidth || e.matches('progress')) continue
        if (e.scrollWidth > e.clientWidth + 2 || e.scrollHeight > e.clientHeight + 2)
          problems.push([
            e.tagName,
            e.className,
            e.scrollWidth,
            e.clientWidth,
            e.scrollHeight,
            e.clientHeight,
          ])
        if (!e.matches('button:enabled:not([aria-disabled="true"])')) continue
        const rect = e.getBoundingClientRect()
        const top = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
        if (!e.contains(top)) problems.push(['covered', e.textContent.slice(0, 24)])
        else hits++
      }
      return { problems, hits }
    })
    assert.deepEqual(result.problems, [], String(name) + ' ' + JSON.stringify(result.problems))
    if (name && process.env.SU7_SHOTS) {
      await q('.toast').waitFor({ state: 'hidden' })
      await root.evaluate(async (dlg) => {
        await Promise.allSettled(dlg.getAnimations({ subtree: true }).map((a) => a.finished))
      })
      await ctx.shot('input-' + name)
    }
    return result.hits
  }
  return { ...c, root, slot, step, status, details, tool, counts, progress, enter, closed, exit, fit }
}

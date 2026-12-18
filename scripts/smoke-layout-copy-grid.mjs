// All controls are in the hidden page, with a distinct initial action for
// every key. Keep the expected labels independent of the renderer.
import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'

const labels = {
  continue: '继续',
  stop: '停止',
  new: '新会话',
  prev: '上一项',
  confirm: '确认',
  next: '下一项',
  mode: '切换模式',
  memory: '记忆',
  ask: '快速提问',
  resume: '续聊清单',
  phrases: '聊天常用语',
  inbox: '旋钮选信',
  none: '留空',
}
await offlineWindow('copy-grid', async ({ page, q, click, visible, size }) => {
  await size(720, 550)
  const run = async (command) => {
    const reply = await page.evaluate((c) => window.companion.run(c), command)
    assert.equal(reply.error, undefined)
    return reply
  }
  const list = async () => (await run({ op: 'layouts', action: 'list' })).layouts
  const mapping = Object.keys(labels).slice(0, 9)
  await run({ op: 'map', mapping, dial: 'person' })
  await run({ op: 'layouts', action: 'save', name: '九键校验', revision: (await list()).revision })
  const before = await list()
  await page.reload()
  await visible(q('.composer textarea'))
  await q('.navfoot button').filter({ hasText: 'SU7 设备' }).click()
  await click('我的方案')
  await q('.layout-copy').click()
  await visible(q('.copy-pad'))
  const totals = await page.evaluate(async (actions) => {
    const original = [...actions.slice(0, 9), '选择角色']
    const nodes = (sel) => Array.from(document.querySelectorAll('dialog[open] ' + sel))
    const pressed = (el) => el.getAttribute('aria-pressed') === 'true'
    const pad = () => nodes('.copy-pad button')
    const undo = () => nodes('button[title="撤销修改"]')[0]
    const check = (expected) =>
      pad().length === 10 &&
      pad().every(
        (b, i) =>
          b.querySelector('strong').textContent === expected[i] &&
          b.dataset.changed === String(expected[i] !== original[i]),
      )
    async function act(button, done, name) {
      if (!button || button.disabled || button.getAttribute('aria-disabled') === 'true')
        throw new Error('不可用的控件 ' + name)
      button.click()
      await Promise.resolve()
      for (let i = 0; i < 100 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 5))
      if (!done()) throw new Error('界面未更新 ' + name)
    }
    const restore = async (description) =>
      act(undo(), () => check(original) && undo().disabled, '单次撤销 ' + description)
    const total = { keys: 0, dials: 0, swaps: 0 }
    for (let i = 0; i < 10; i++) {
      const dial = i === 9
      const options = () => nodes(dial ? '.copy-dials button' : '.copy-options button')
      const label = (el) => (dial ? el.getAttribute('aria-label') : el.textContent)
      const choices = dial ? ['选择会话', '选择角色'] : actions
      await act(
        pad()[i],
        () => pressed(pad()[i]) && check(original) && options().length === choices.length,
        '位置 ' + i,
      )
      for (const choice of choices) {
        const expected = original.with(i, choice)
        const name = i + ' ' + choice
        await act(
          options().find((b) => label(b) === choice),
          () =>
            check(expected) &&
            options().filter(pressed).length === 1 &&
            label(options().find(pressed)) === choice,
          name,
        )
        if (original[i] !== choice) await restore(name)
        else if (!undo().disabled) throw new Error('重复选择产生了撤销记录 ' + name)
        total[dial ? 'dials' : 'keys']++
      }
      if (dial) continue
      for (let j = 0; j < 9; j++) {
        if (i === j) continue
        const name = i + ' ↔ ' + j
        const swapped = original.with(i, original[j]).with(j, original[i])
        await act(
          nodes('.copy-keyboard .copy-revert')[0],
          () => nodes('.copy-swap').length && pressed(pad()[i]),
          name,
        )
        await act(pad()[j], () => !nodes('.copy-swap').length && check(swapped), name)
        await restore(name)
        total.swaps++
      }
    }
    return total
  }, Object.values(labels))
  assert.deepEqual(totals, { keys: 117, dials: 2, swaps: 72 })
  await page.keyboard.press('Escape')
  await visible(q('.layout-copy'))
  assert.deepEqual(await list(), before)
  console.log(
    '通过 · 最小窗口逐一选取 117 种键位动作、两种旋钮范围和 72 种对调方向，逐步还原，方案库无写入',
  )
})

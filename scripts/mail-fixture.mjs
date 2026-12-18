// All data lives in the throwaway profile used by offlineWindow.
import assert from 'node:assert/strict'

export function mailFixture(ctx) {
  const { page, app, q, visible, ipc, click, shot } = ctx
  const root = q('dialog.mail-dial[open]')
  const field = root.locator('input[type=search]')
  const platform = root.getByLabel('选信平台')
  const items = root.locator('[role=option]')
  const list = root.locator('[role=listbox]')
  const current = root.locator('[aria-selected=true]')
  const reader = q('dialog[aria-label="社交消息"]')
  const key = q('.keys button[data-action=inbox]')
  const tag = (name) => root.locator('.mail-dial-tabs button').filter({ hasText: name })
  const choice = (text) => visible(root.locator('.mail-dial-text p').filter({ hasText: text }))
  const opened = (text) => visible(reader.locator('.bot-bubble').filter({ hasText: text }))
  const read = () => page.evaluate(async () => (await window.companion.run({ op: 'read' })).state)
  const idle = () => root.waitFor({ state: 'hidden' })
  const device = () => q('.navfoot button').filter({ hasText: 'SU7 设备' }).click()
  const enable = page.getByLabel('启用虚拟九键与旋钮')
  const bind = async (n = 8) => {
    await q('.su7-device summary').click()
    await page.getByLabel('K0' + n + ' 映射', { exact: true }).selectOption('inbox')
    await visible(key)
    await q('.su7-device summary').click()
    assert.equal((await read()).mapping[n - 1], 'inbox')
  }
  const enter = async () => {
    await click('旋钮选信')
    await visible(field)
    assert.ok(await field.evaluate((e) => document.activeElement === e))
  }
  const escape = async () => {
    await page.keyboard.press('Escape')
    await idle()
  }
  const count = (n) =>
    page.waitForFunction((n) => document.querySelectorAll('.mail-dial [role=option]').length === n, n)
  const add = async (text, platform = 'qq', actor = '小禾', group = false) =>
    (await ipc({ op: 'example', platform, actor, text, group })).inbox.letters[0]
  const unknown = async (id, text) => {
    const { review } = await ipc({ op: 'reply', id, text, simulateUnknown: true })
    const { inbox } = await ipc({ op: 'confirm', id, token: review.token })
    assert.equal(inbox.letters.find((m) => m.id === id).state, 'unknown')
  }
  const tick = async (ms) => {
    await page.evaluate((delta) => {
      const old = Date.now
      Date.now = () => old() + delta
    }, ms)
    await app.evaluate(({ powerMonitor }, delta) => {
      const old = Date.now
      Date.now = () => old() + delta
      powerMonitor.emit('resume')
    }, ms)
  }
  const snap = async (name) => {
    if (!process.env.SU7_SHOTS) return
    await q('.toast').waitFor({ state: 'hidden' })
    await page.evaluate(async () => {
      await document.fonts.ready
      await Promise.allSettled(
        document
          .getAnimations()
          .filter((a) => a.playState === 'running' && a.effect?.getComputedTiming().endTime < 1000)
          .map((a) => a.finished),
      )
    })
    await shot('mail-' + name)
  }
  const replyFocus = () =>
    page.waitForFunction(() => document.activeElement?.matches('textarea[aria-label="回复内容"]'))
  return {
    root,
    field,
    items,
    platform,
    current,
    list,
    reader,
    tag,
    key,
    choice,
    opened,
    read,
    idle,
    device,
    enable,
    bind,
    enter,
    escape,
    count,
    add,
    unknown,
    tick,
    snap,
    replyFocus,
  }
}

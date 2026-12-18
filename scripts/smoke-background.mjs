// Prove that normal interaction works inside a non-focusable window. Do not
// activate another app or inspect the user's frontmost app or system clipboard.
import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'
import { quietStatus } from './quiet-electron.mjs'

await offlineWindow('background', async (ctx) => {
  const check = async () => {
    await quietStatus(ctx.app)
    assert.equal(await ctx.app.evaluate(({ app }) => app.getName()), '洄语 Huiyu')
    assert.equal(await ctx.page.title(), '洄语 Huiyu')
    assert.equal((await ctx.q('.brand').innerText()).trim(), '洄语 Huiyu')
    const status = await ctx.app.evaluate(({ BrowserWindow }) => ({
      active: !!BrowserWindow.getFocusedWindow(),
      bindings: globalThis.quiet.shortcuts.size,
    }))
    assert.deepEqual(status, { active: false, bindings: 0 })
    const isolated = await ctx.page.evaluate(() => ({
      clipboard: Object.hasOwn(navigator, 'clipboard') && !navigator.clipboard.readText,
      noHid: Object.hasOwn(navigator, 'hid') && !navigator.hid,
      copied: globalThis.su7TestCopy,
    }))
    assert.deepEqual(isolated, { clipboard: true, noHid: true, copied: undefined })
  }
  await check()
  await ctx.page.evaluate(() => navigator.clipboard.writeText('只在此页面'))
  assert.equal(await ctx.page.evaluate(() => globalThis.su7TestCopy), '只在此页面')
  const draft = ctx.q('.composer textarea')
  await draft.fill('后台输入未发送')
  await ctx.q('.navfoot button').filter({ hasText: 'SU7 设备' }).click()
  await ctx.click('保存当前')
  const field = ctx.page.getByLabel('方案名称', { exact: true })
  await field.fill('只在弹窗内编辑')
  assert.ok(await field.evaluate((el) => document.activeElement === el))
  await quietStatus(ctx.app)
  await field.press('Escape')
  await ctx.q('dialog[open]').waitFor({ state: 'hidden' })
  assert.equal(await draft.inputValue(), '后台输入未发送')
  assert.equal(await ctx.q('article').count(), 0)
  await ctx.restart()
  await check()
  assert.equal(await ctx.q('article').count(), 0)
  console.log('通过 · 隐藏窗口启动、编辑、取消及重启。显示和系统获焦均为 0，剪贴板、热键与设备访问隔离')
})

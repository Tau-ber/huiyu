// Round-trip both bundled mail presets via normal controls. File
// pickers resolve only to the bundled example or the disposable test profile.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { offlineWindow } from './offline-window.mjs'
import { mailFixture } from './mail-fixture.mjs'
import { practiceControls } from './practice-fixture.mjs'

for (const reply of [false, true])
  await offlineWindow(reply ? 'reply-guide' : 'mail-guide', async (ctx) => {
    const { app, click, visible, q, page, size, draft, close, inspect, openDemo } = ctx
    const name = reply ? '选信和回复' : '旋钮收件'
    const example = fileURLToPath(
      new URL(
        reply ? '../docs/reply-layout.example.json' : '../docs/mail-layout.example.json',
        import.meta.url,
      ),
    )
    const output = join(await app.evaluate(({ app }) => app.getPath('userData')), '收件导出.json')
    await app.evaluate(
      ({ dialog }, [example, output]) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [example] })
        dialog.showSaveDialog = async () => ({ canceled: false, filePath: output })
      },
      [example, output],
    )
    const m = mailFixture(ctx),
      t = practiceControls(ctx)
    const closed = () => q('dialog[open]').waitFor({ state: 'hidden' })
    const chat = q('.composer textarea')
    const keep = '还没写完的聊天草稿'
    const weixin = '下班辛苦了，早点休息。'
    const initial = await m.read()
    await size(1180, 800)
    await chat.fill(keep)
    await click('社交消息')
    await openDemo('微信 ClawBot')
    await draft().fill(weixin)
    await openDemo('QQ 机器人')
    await openDemo('Telegram Bot')
    await m.enter()
    await m.choice('sort')
    await m.field.fill('日语')
    await m.choice('我想学日语')
    if (!reply) await m.snap('search')
    await m.field.press('Enter')
    await m.replyFocus()
    await m.opened('我想学日语')
    await close()
    const before = await inspect()
    assert.equal(before.letters.length, 3)
    await m.device()
    await click('我的方案')
    await click('导入方案')
    await visible(q('.layout-diagram').filter({ hasText: '旋钮选信' }))
    await page.getByLabel('勾选 ' + name, { exact: true }).check()
    await click('导入所选')
    await visible(q('.layout-notice').filter({ hasText: '已新增 1 套' }))
    await click('导出方案')
    await click('全选')
    await visible(q('dialog[open] small').filter({ hasText: 'v0.24' }))
    if (!reply) await m.snap('export')
    await click('导出所选')
    await visible(q('.layout-notice').filter({ hasText: '已导出 1 套' }))
    assert.deepEqual(readFileSync(output), readFileSync(example))
    assert.deepEqual((await m.read()).mapping, initial.mapping)
    await click('预览切换')
    assert.deepEqual(await q('.layout-diff tbody th').allTextContents(), reply ? ['K08', 'K09'] : ['K08'])
    await t.enter()
    await t.key('8')
    assert.equal(await t.selected(), 'QQ · 小禾')
    await t.key('ArrowDown')
    assert.equal(await t.selected(), '微信 · 阿远')
    await t.key('0')
    assert.equal(await t.card(), '这本书你读到哪了？')
    assert.doesNotMatch(await t.root.innerText(), /辛苦|加班|日语|sort|聊天草稿/)
    await size(720, 550)
    await t.fit()
    if (reply) {
      await t.key('9')
      await t.key('ArrowDown')
      assert.equal(await t.selected(), '明天方便吗？')
      await t.fit()
      await m.snap('reply-practice')
      await t.key('0')
      assert.equal(await t.card(), '明天方便吗？')
      await t.key('1')
      assert.equal(await t.busy(), '空闲')
      await t.key('8')
      assert.equal(await t.selected(), '微信 · 阿远')
      await t.key('ArrowUp')
      await t.key('0')
      assert.equal(await t.card(), '周末去图书馆吗？')
      await t.key('8')
      await t.key('ArrowDown')
      await t.key('0')
      assert.equal(await t.card(), '明天方便吗？')
      for (let i = 0; i < 9; i++) {
        await t.key('9')
        await t.key('0')
      }
      assert.match(await t.card(), /^…/)
      await t.fit()
      await t.key('Escape')
      assert.equal(await t.card(), '还没有输入内容')
    } else await m.snap('practice')
    await t.leave()
    await size(1180, 800)
    assert.deepEqual(await inspect(), before)
    assert.deepEqual((await m.read()).mapping, initial.mapping)
    await click('应用方案')
    await closed()
    assert.equal(await m.key.isDisabled(), true)
    const expected = initial.mapping.with(7, 'inbox')
    if (reply) expected[8] = 'phrases'
    assert.deepEqual((await m.read()).mapping, expected)
    console.log(
      '通过 · ' +
        name +
        '示例导入和导出逐字节一致，核对全部差异，试按只用固定示例。应用前映射不变、应用后仍未启用虚拟键',
    )
    await m.enable.click()
    await visible(q('.keys button[data-action=inbox]:enabled'))
    await m.key.scrollIntoViewIfNeeded()
    await m.snap(reply ? 'reply-key' : 'key')
    await m.key.click()
    await m.choice('加班到十点')
    await m.root.getByTitle('顺时针旋转', { exact: true }).click()
    await m.choice('sort')
    await m.root.getByTitle('逆时针旋转', { exact: true }).click()
    await m.choice('加班到十点')
    await m.root.getByTitle('按下旋钮', { exact: true }).click()
    await m.replyFocus()
    assert.equal(await draft().inputValue(), weixin)
    if (reply) {
      await click('旋钮选回复')
      const picker = q('dialog[aria-label="旋钮选回复"]')
      await visible(picker.locator('mark'))
      await picker.getByTitle('逆时针旋转', { exact: true }).click()
      await visible(picker.locator('mark').filter({ hasText: '谢谢提醒，我记下了！' }))
      await picker.getByTitle('按下旋钮', { exact: true }).click()
      await m.replyFocus()
      assert.equal(await draft().inputValue(), weixin + '谢谢提醒，我记下了！')
      await draft().press('ControlOrMeta+z')
      assert.equal(await draft().inputValue(), weixin)
    }
    await click('核对回复')
    await visible(q('dialog[aria-label="确认回复对象和内容"]').filter({ hasText: weixin }))
    await click('取消')
    await close()
    await click('恢复上次')
    await click('确认恢复')
    await closed()
    assert.deepEqual((await m.read()).mapping, initial.mapping)
    assert.equal(await chat.inputValue(), keep)
    assert.deepEqual((await inspect()).letters, before.letters)
    assert.equal((await m.read()).lines.length, 0)
    console.log('通过 · ' + name + '从未配置状态选信并核对微信草稿，取消后恢复原方案，三平台零发送')
  })

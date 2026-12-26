// Pause the read for adoption, leaving the social IPC implementation and
// delivery guards in place. All input is fed to a throwaway hidden host.
import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'
import { boardFixture } from './input-fixture.mjs'
import { inboxReadGate } from './mail-fixture.mjs'
import { suggestionFixture } from './suggestion-fixture.mjs'

for (const revD of [false, true])
  await offlineWindow('suggestion-races', async (ctx) => {
    const { page, q, visible, click, ipc, close, draft, inspect, letter } = ctx
    const { m, dialog, suggestion, method, status, apply, idle, select, caret, compare, undo } =
      suggestionFixture(ctx)
    const b = await boardFixture(ctx, { revD })
    const variant = revD ? 'Rev D' : 'G-ER.1'
    await m.device()
    await m.bind(8)
    await b.connect()
    await b.enable.check()
    await page.getByTitle('关闭面板', { exact: true }).click()
    await q('aside').waitFor({ state: 'hidden' })
    const before = await m.read()
    const wechat = (await ipc({ op: 'demo', platform: 'weixin' })).inbox.letters[0]
    await ipc({ op: 'demo', platform: 'qq' })
    const group = await m.add('明天方便过来吗？', 'qq', '阿远', true)
    await click('社交消息')
    await m.opened(group.text)
    const original = '阿远，收到啦。'
    const edit = '十一点行吗？'
    await draft().fill(original)
    await select(3, 7)
    await compare('ask')
    await suggestion.fill(edit)
    assert.match(await dialog.innerText(), /QQ · 本地模拟 · 群聊 周末学习小组 · 阿远/)
    assert.equal(await page.getByLabel(/拟稿时带入/).count(), 0)
    const act = (...keys) => b.emit(...keys.flatMap((n) => [b.down(n), b.up(n)]))
    const { gate, ops, release, restore } = await inboxReadGate(ctx)
    const wait = async () => {
      await gate()
      await b.press(0)
      await visible(status.filter({ hasText: '正在核对原信' }))
      assert.ok(await suggestion.evaluate((el) => el.readOnly))
      assert.ok(await apply.isDisabled())
    }
    await gate('error')
    await b.press(5)
    await visible(status.filter({ hasText: '暂时无法核对' }))
    assert.equal(await suggestion.inputValue(), edit)
    assert.equal(await draft().inputValue(), original)
    await wait()
    await act(5, 0, 0, 4, 6, 8, 9, 1, 2, 3, 7)
    assert.deepEqual(await ops(), ['read', 'read'])
    await click('保留原稿')
    await idle()
    await caret(3, 7)
    await compare('warm')
    const newer = await suggestion.inputValue()
    await release()
    await visible(dialog)
    assert.equal(await suggestion.inputValue(), newer)
    assert.equal(await draft().inputValue(), original)
    await wait()
    await page.evaluate(() =>
      Object.defineProperty(document, 'hidden', { configurable: true, value: true }),
    )
    try {
      await release()
      await visible(status.filter({ hasText: '窗口状态已变化' }))
      await act(0, 5, 6, 8)
      assert.equal(await draft().inputValue(), original)
      assert.equal(await method.innerText(), '替换选区')
    } finally {
      await page.evaluate(() => delete document.hidden)
    }
    await b.press(0)
    await idle()
    assert.equal(await draft().inputValue(), '阿远，' + newer)
    await undo(3, 7)
    assert.equal(await draft().inputValue(), original)
    console.log(
      '通过 · ' +
        variant +
        ' 核对失败保留编辑，连按仅读一次；取消重开和窗口隐藏不接受迟到结果，重试仍可撤销',
    )

    await compare()
    await gate('replace')
    await b.press(0)
    await idle()
    await visible(q('.bot-title').filter({ hasText: '另一个群' }))
    assert.equal(await draft().count(), 0)
    assert.equal(await ctx.btn('核对回复').count(), 0)
    assert.ok(!(await m.reader.innerText()).includes(original))
    const added = await m.add('请先看这一条。', 'qq', '小唐')
    await visible(q('.bot-title').filter({ hasText: '周末学习小组' }))
    assert.equal(await draft().inputValue(), original)
    await select(3, 7)
    await compare()
    await suggestion.fill(edit)
    await wait()
    await m.add('另一封群消息。', 'qq', '阿远', true)
    await visible(letter('另一封群消息'))
    await release()
    await idle()
    await m.opened(group.text)
    assert.equal(await draft().inputValue(), '阿远，' + edit)
    await letter(added.text).click()
    await draft().fill('小唐的草稿')
    await compare()
    await wait()
    await ipc({ op: 'discard', version: (await inspect()).version, id: added.id })
    await idle()
    await letter(wechat.text).click()
    await draft().fill('留给微信。')
    await release()
    assert.equal(await draft().inputValue(), '留给微信。')
    await letter(group.text).click()
    await compare()
    await wait()
    await m.tick(61 * 60000)
    await idle()
    await release()
    assert.equal(await draft().count(), 0)
    await letter(wechat.text).click()
    await select(5)
    await compare('short')
    await b.disconnect()
    await visible(q('.navfoot button').filter({ hasText: '未连接' }))
    await act(0, 5, 8, 9)
    await visible(dialog)
    assert.equal(await draft().inputValue(), '留给微信。')
    await method.press('ArrowLeft')
    await method.press('Enter')
    await idle()
    assert.equal(await draft().inputValue(), '辛苦了，早点休息。')
    await close()
    assert.ok((await inspect()).letters.every((l) => !l.answer && !l.attempt && !l.working))
    const log = await ops()
    assert.ok(log.every((op) => ['read', 'cancel', 'draft', 'confirm', 'example', 'discard'].includes(op)))
    assert.equal(log.filter((op) => op === 'confirm').length, log.filter((op) => op === 'draft').length)
    assert.equal(await restore(), 5)
    const after = await m.read()
    for (const k of ['room', 'person', 'lines', 'mode', 'dial', 'service', 'mapping'])
      assert.deepEqual(after[k], before[k])
    await b.writes(1)
    console.log(
      '通过 · ' +
        variant +
        ' 同 ID 更换群、删除与休眠过期不采用；插队不换信，拔出后仍能键盘操作，未提交回复',
    )
  })

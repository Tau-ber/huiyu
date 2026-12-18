import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'
import { boardFixture } from './input-fixture.mjs'
import { inboxReadGate, mailFixture } from './mail-fixture.mjs'

for (const revD of [false, true])
  await offlineWindow('reply-races', async (ctx) => {
    const { page, q, visible, click, ipc, close, draft, inspect, letter } = ctx
    const b = await boardFixture(ctx, { revD })
    const m = mailFixture(ctx)
    await m.device()
    await m.bind(8)
    await q('.su7-device summary').click()
    await page.getByLabel('K09 映射', { exact: true }).selectOption('phrases')
    await visible(q('.keys button[data-action=phrases]'))
    await q('.su7-device summary').click()
    await b.connect()
    await b.enable.check()
    await page.getByTitle('关闭面板', { exact: true }).click()
    await q('aside').waitFor({ state: 'hidden' })
    const before = await m.read()
    const chat = q('.composer textarea')
    await chat.fill('工作草稿')
    const wechat = (await ipc({ op: 'demo', platform: 'weixin' })).inbox.letters[0]
    await ipc({ op: 'demo', platform: 'qq' })
    const target = await m.add('周日上午一起去看展。', 'qq', '阿远', true)
    await click('社交消息')
    await m.opened(target.text)
    const dialog = q('dialog[aria-label="旋钮选回复"][open]')
    const field = dialog.getByRole('combobox')
    const current = dialog.locator('[aria-selected=true]')
    const original = '阿远，'
    const value = '收到，我晚点仔细看完再回复你。'
    await draft().fill(original)
    const enter = async () => {
      await draft().focus()
      await b.press(9)
      await visible(current.filter({ hasText: '稍后回复' }))
    }
    const idle = () => dialog.waitFor({ state: 'hidden' })
    const act = (...keys) => b.emit(...keys.flatMap((n) => [b.down(n), b.up(n)]))
    const { gate, ops, release, restore } = await inboxReadGate(ctx)
    const wait = async () => {
      await gate()
      await b.press(0)
      await visible(dialog.getByText('正在核对原信…'))
      assert.ok(await field.evaluate((el) => el.readOnly))
    }
    await page.getByLabel('搜索社交消息', { exact: true }).focus()
    await act(9, 0, 1)
    assert.equal(await dialog.count(), 0)
    await enter()
    assert.match(await dialog.innerText(), /QQ · 本地模拟 · 群聊 周末学习小组 · 阿远/)
    await gate('error')
    await b.press(5)
    await visible(dialog.getByText(/暂时无法核对/))
    await wait()
    await act(0, 0, 5, 4, 6, 8, 1, 2, 3, 7)
    await field.press('Enter')
    assert.deepEqual(await ops(), ['read', 'read'])
    await b.press(9)
    await idle()
    await enter()
    await field.fill('约个时间')
    await visible(current.filter({ hasText: '约个时间' }))
    await release()
    await visible(current.filter({ hasText: '约个时间' }))
    assert.equal(await draft().inputValue(), original)
    await field.press('Escape')
    await idle()
    await enter()
    await wait()
    await page.evaluate(() =>
      Object.defineProperty(document, 'hidden', { configurable: true, value: true }),
    )
    try {
      await release()
      await visible(dialog.getByText(/窗口状态已变化/))
      await act(9, 0, 8)
      assert.equal(await draft().inputValue(), original)
    } finally {
      await page.evaluate(() => delete document.hidden)
    }
    await b.press(0)
    await idle()
    assert.equal(await draft().inputValue(), original + value)
    await draft().press('ControlOrMeta+z')
    assert.equal(await draft().inputValue(), original)
    assert.deepEqual(await ops(), Array(4).fill('read'))
    console.log(
      '通过 · ' +
        (revD ? 'Rev D' : 'G-ER.1') +
        ' 搜索框不响应回复键，核对失败可重试，连按仅读一次，取消重开和隐藏期间不接受迟到的确认',
    )

    await enter()
    await gate('replace')
    await b.press(0)
    await idle()
    assert.equal(await draft().inputValue(), original)
    await visible(q('.bot-title').filter({ hasText: '另一个群' }))
    const added = await m.add('请先看这一条。', 'qq', '小唐')
    await visible(q('.bot-title').filter({ hasText: '周末学习小组' }))
    await enter()
    await wait()
    await m.add('群名不变的另一封。', 'qq', '阿远', true)
    await visible(letter('群名不变的另一封'))
    await release()
    await idle()
    await m.opened(target.text)
    assert.equal(await draft().inputValue(), original + value)
    await letter(added.text).click()
    await draft().fill('小唐，')
    await enter()
    await wait()
    await ipc({ op: 'discard', id: added.id })
    await idle()
    await letter(wechat.text).click()
    await draft().fill('这条留给微信。')
    await release()
    assert.equal(await draft().inputValue(), '这条留给微信。')
    await letter(target.text).click()
    await enter()
    await wait()
    await m.tick(61 * 60000)
    await idle()
    await release()
    assert.equal(await draft().count(), 0)
    await letter(wechat.text).click()
    await enter()
    assert.equal(await dialog.getByLabel('插入后的草稿').textContent(), '这条留给微信。' + value)
    await b.disconnect()
    await visible(q('.navfoot button').filter({ hasText: '未连接' }))
    await act(0, 5, 9, 1)
    assert.equal(await draft().inputValue(), '这条留给微信。')
    await field.press('ArrowUp')
    await field.press('Enter')
    await idle()
    assert.equal(await draft().inputValue(), '这条留给微信。谢谢提醒，我记下了！')
    await close()
    const box = await inspect()
    assert.ok(box.letters.every((l) => !l.answer && !l.attempt && !l.working))
    assert.deepEqual(
      (await ops()).filter((op) => !['read', 'cancel'].includes(op)),
      ['example', 'example', 'discard'],
    )
    assert.equal(await restore(), 5)
    const after = await m.read()
    for (const k of ['room', 'person', 'lines', 'mode', 'dial', 'service', 'mapping'])
      assert.deepEqual(after[k], before[k])
    assert.equal(await chat.inputValue(), '工作草稿')
    await b.writes(1)
    console.log(
      '通过 · ' +
        (revD ? 'Rev D' : 'G-ER.1') +
        ' 同 ID 变更群聊、原信移除、休眠过期都不会插入。新信不劫持预选，拔出后可用键盘，未拟稿或发送',
    )
  })

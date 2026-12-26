import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'

await offlineWindow(
  'backlog',
  async ({
    app,
    page,
    q,
    btn,
    visible,
    click,
    draft,
    inspect,
    close,
    shot,
    size,
    ipc,
    waitCount,
    letter,
    openDemo,
    writeMessage,
    answer,
  }) => {
    const panel = q('dialog:has(> .backlog-footer)')
    const status = page.getByLabel('筛选状态')
    const platform = page.getByLabel('筛选平台')
    const open = async () => {
      await click('处理积压')
      await visible(q('.backlog-table'))
    }
    const leave = async () => panel.getByTitle('关闭').click()
    const check = (msg) => q('.backlog-line').filter({ hasText: msg }).getByRole('checkbox')
    const add = async (text) =>
      (await ipc({ op: 'example', actor: '阿远', platform: 'qq', text })).inbox.letters[0]
    async function tick(minutes) {
      await app.evaluate((_, ms) => {
        const original = Date.now
        Date.now = () => original() + ms
      }, minutes * 60000)
      await page.evaluate((ms) => {
        const original = Date.now
        Date.now = () => original() + ms
      }, minutes * 60000)
      await app.evaluate(({ powerMonitor }) => powerMonitor.emit('resume'))
    }
    await size(1180, 800)
    await click('社交消息')
    await open()
    assert.match(await panel.innerText(), /空位 60/)
    assert.equal(await panel.locator('.backlog-jumps button:disabled').count(), 2)
    await leave()
    await openDemo('微信 ClawBot')
    await draft().fill('留到明天再决定。')
    await openDemo('QQ 机器人')
    await writeMessage('阿远', '周末要一起去听讲座吗？', true)
    await writeMessage('小唐', '今天的讲义发一下吧。')
    await answer('我把图补完就发。')
    await openDemo('Telegram Bot')
    const pending = (await inspect()).letters.find((m) => m.platform === 'telegram')
    const { review } = await ipc({
      op: 'reply',
      id: pending.id,
      text: '暂不确定的回复。',
      simulateUnknown: true,
    })
    await ipc({ op: 'confirm', id: pending.id, token: review.token })
    await tick(55)
    await visible(btn('2 即将到期'))
    await open()
    assert.match(await panel.innerText(), /空位 55\s+可清理 1/)
    assert.doesNotMatch(await panel.innerText(), /暂不确定|听讲座|留到明天/)
    await visible(btn('QQ · 即将到期 2 条'))
    await visible(btn('Telegram · 待核实 1 条'))
    await visible(btn('微信 · 有草稿 1 条'))
    await shot('backlog')
    await size(720, 550)
    await shot('backlog-small')
    await panel.getByRole('button', { name: /等待最久/ }).click()
    await waitCount(3)
    assert.equal(await draft().inputValue(), '留到明天再决定。')
    await open()
    await panel.getByRole('button', { name: /最早到期/ }).click()
    await visible(q('.bot-bubble').filter({ hasText: '日语' }))
    assert.equal(await q('.sort-inbox').getAttribute('aria-pressed'), 'true')
    await open()
    await click('Telegram · 待核实 1 条')
    await waitCount(1)
    assert.equal(await status.inputValue(), 'unknown')
    assert.equal(await platform.inputValue(), 'telegram')
    await visible(btn('记录核实结果'))
    await open()
    await click('QQ · 可清理 1 条')
    await waitCount(1)
    assert.equal(await status.inputValue(), 'clearable')
    assert.equal(await platform.inputValue(), 'qq')
    assert.ok(await q('.clear-done').isEnabled())
    await open()
    await click('微信 · 有草稿 1 条')
    await visible(draft())
    assert.equal(await draft().inputValue(), '留到明天再决定。')
    console.log('通过 · 积压空状态、三平台计数、最早到期与等待最久定位、草稿与待核实定位、小窗')
    await click('重置筛选')
    await waitCount(5)
    await writeMessage('小唐', '空格草稿也受保护。')
    await draft().fill('  ')
    await open()
    await click('选择模拟来信')
    assert.equal(await q('.backlog-line').count(), 2)
    assert.equal(await q('.backlog-line input:checked').count(), 0)
    assert.equal(await btn('核对移出清单').isDisabled(), true)
    assert.doesNotMatch(await panel.innerText(), /空格草稿|讲义|暂不确定|加班/)
    await check('听讲座').check()
    await check('日语').check()
    const preview = await btn('核对移出清单').boundingBox()
    await click('核对移出清单')
    await visible(btn('确认移出本机'))
    const confirm = await btn('确认移出本机').boundingBox()
    assert.ok(confirm.x + confirm.width < preview.x)
    assert.match(await panel.innerText(), /周末学习小组/)
    assert.match(await panel.innerText(), /不会更改平台上的消息/)
    await shot('backlog-confirm')
    await click('取消')
    assert.equal((await inspect()).letters.length, 6)
    await click('选择模拟来信')
    assert.equal(await q('.backlog-line input:checked').count(), 0)
    await check('听讲座').check()
    await check('日语').check()
    await click('核对移出清单')
    await click('返回修改')
    assert.equal(await q('.backlog-line input:checked').count(), 2)
    await click('核对移出清单')
    const incoming = await add('刚到的来信不能跟着被移除。')
    await visible(btn('重新核对'))
    assert.equal(await btn('确认移出本机').count(), 0)
    assert.equal(await q('.backlog-check').count(), 2)
    await click('重新核对')
    assert.equal(await q('.backlog-line input:checked').count(), 2)
    assert.equal(await check('刚到').isChecked(), false)
    await click('核对移出清单')
    await click('确认移出本机')
    await visible(q('.backlog-success'))
    assert.match(await panel.innerText(), /已从本机移出 2 条模拟来信/)
    const box = await inspect()
    assert.equal(box.letters.length, 5)
    assert.ok(box.letters.some((m) => m.id === incoming.id))
    assert.equal(box.letters.filter((m) => m.state === 'unknown').length, 1)
    assert.equal(box.letters.filter((m) => m.state === 'sent').length, 1)
    assert.equal(box.links.find((l) => l.platform === 'qq').stats.sent, 1)
    await leave()
    assert.equal(await draft().inputValue(), '  ')
    console.log('通过 · 仅勾选无草稿待回复来信，核对取消、返回修改、新来信令确认失效、重新核对后仅移出所选')
    await open()
    await click('选择模拟来信')
    await check('刚到').check()
    await click('核对移出清单')
    await tick(61)
    await visible(btn('重新核对'))
    await click('重新核对')
    assert.equal(await q('.backlog-line input:checked').count(), 0)
    await click('取消')
    await leave()
    await waitCount(5)
    assert.ok((await inspect()).letters.find((m) => m.id === incoming.id).expired)
    await page.evaluate(async () => {
      for (let i = 0; i < 60; i++) {
        const r = await window.companion.social({
          op: 'example',
          platform: 'qq',
          actor: '阿远',
          text: '待办编号 ' + i,
        })
        if (r.error && !r.error.includes('已满')) throw new Error(r.error)
      }
    })
    await waitCount(60)
    await open()
    await visible(q('.backlog-capacity.blocked'))
    assert.match(await panel.innerText(), /空位 0\s+可清理 0/)
    await click('选择模拟来信')
    assert.equal(await q('.backlog-line').count(), 58)
    await check('待办编号 57').check()
    await click('核对移出清单')
    await click('确认移出本机')
    await visible(q('.backlog-success'))
    assert.match(await panel.innerText(), /空位 1\s+可清理 0/)
    await leave()
    await add('现在可以收到了。')
    await waitCount(60)
    await visible(letter('现在可以收到'))
    await open()
    await click('微信 · 有草稿 1 条')
    assert.equal(await draft().inputValue(), '留到明天再决定。')
    await close()
    console.log('通过 · 过期清单失效、满箱移出后恢复接收、待核实与草稿保留、平台网络零调用')
  },
)

await import('./verify-backlog-races.mjs')

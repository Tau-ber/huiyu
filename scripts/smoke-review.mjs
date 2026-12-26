import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'

await offlineWindow(
  'review',
  async ({
    q,
    page,
    btn,
    click,
    visible,
    draft,
    inspect,
    close,
    size,
    shot,
    waitCount,
    openDemo,
    writeMessage,
    answer,
    ipc,
  }) => {
    const status = page.getByLabel('筛选状态', { exact: true })
    const card = q('.letter-check')
    const review = q('dialog[aria-label="记录核实结果"]')
    const checked = page.getByLabel('我已核对模拟内容')
    const first = '一起从餐馆菜单开始学吧。'
    const second = '下午三点在图书馆门口见。'
    const run = async (text) => {
      await draft().fill(text)
      await page.getByLabel('模拟无回执', { exact: true }).check()
      await click('核对回复')
      await visible(btn('确认模拟无回执'))
      await click('确认模拟无回执')
      await visible(card.filter({ hasText: '回复待核实' }))
      assert.equal(await card.locator('.attempt-text').innerText(), text)
      assert.equal(await draft().count(), 0)
    }
    await size(1180, 800)
    await click('社交消息')
    await openDemo('QQ 机器人')
    await run(first)
    assert.equal(await q('.clear-done').isDisabled(), true)
    await close()
    await visible(q('.mail-notice').filter({ hasText: '1 条回复待核实' }))
    assert.doesNotMatch(await q('.mail-notice').innerText(), /小禾|日语|餐馆/)
    await click('去核实')
    await visible(card)
    assert.equal(await status.inputValue(), 'unknown')
    await click('记录核实结果')
    assert.ok(await btn('保存到本机').isDisabled())
    await page.getByLabel('看到回复', { exact: true }).check()
    assert.ok(await btn('保存到本机').isDisabled())
    await checked.check()
    await click('取消')
    assert.equal((await inspect()).letters[0].state, 'unknown')
    await click('记录核实结果')
    assert.ok(!(await checked.isChecked()))
    assert.equal(await review.locator('input[type=radio]:checked').count(), 0)
    assert.match(await review.innerText(), /我想学日语/)
    assert.match(await review.innerText(), /餐馆菜单/)
    await page.getByLabel('看到回复', { exact: true }).check()
    await checked.check()
    await shot('review')
    await click('保存到本机')
    await visible(card.filter({ hasText: '本机核实 · 看到回复' }))
    await waitCount(0)
    const item = (await inspect()).letters[0]
    assert.equal(item.state, 'reviewed')
    assert.equal(item.outcome, 'seen')
    assert.equal(item.answer, undefined)
    assert.equal(await btn('记录核实结果').count(), 0)
    console.log('通过 · 无回执演练、提醒不含正文、核对取消、双重选择、人工记录独立于受理回执')

    await writeMessage('小禾', '我现在准备出发了。')
    await page.getByLabel(/拟稿时带入/).check()
    await click('角色拟稿')
    assert.doesNotMatch(await q('.social-review').innerText(), /我想学日语|餐馆菜单/)
    await click('取消')
    await answer('路上小心。')
    await writeMessage('小唐', '我约了三楼的自习室。', true)
    await run(second)
    await click('QQ 机器人')
    await click('模拟断线')
    await click('确认模拟断线')
    await visible(q('.old-mail'))
    await click('连接诊断')
    await click('查看待核实')
    await visible(card)
    await click('记录核实结果')
    assert.match(await review.innerText(), /周末学习小组/)
    assert.match(await review.innerText(), /小唐/)
    await page.getByLabel('暂未看到', { exact: true }).check()
    await checked.check()
    await size(720, 550)
    await shot('review-small')
    await click('保存到本机')
    await visible(card.filter({ hasText: '本机核实 · 暂未看到' }))
    await status.selectOption('reviewed')
    await waitCount(2)
    await click('连接诊断')
    const health = q('dialog[aria-label="连接诊断"]')
    assert.match(await health.innerText(), /0 待核实/)
    assert.match(await health.innerText(), /2 本机已核实/)
    assert.equal(await q('.health-counts b').nth(1).innerText(), '1')
    assert.doesNotMatch(await health.innerText(), /三楼|图书馆|小唐|小禾/)
    await health.getByTitle('关闭', { exact: true }).click()
    await size(1180, 800)
    await shot('reviewed')
    console.log('通过 · 人工标记排除于拟稿历史、断线核实、群聊对象、筛选和小窗、受理计数独立')

    await page.getByLabel('搜索社交消息').fill('图书馆')
    await waitCount(1)
    await q('.clear-done').click()
    const clean = q('dialog[aria-label="清理已处理的来信？"]')
    assert.match(await clean.innerText(), /本机核实 · 暂未看到/)
    assert.doesNotMatch(await clean.innerText(), /小禾/)
    await click('确认清理')
    await waitCount(0)
    assert.equal((await inspect()).letters.length, 2)
    await click('QQ 机器人')
    await q('.social-sample button').click()
    const lost = q('dialog[aria-label="重新连接前核对"]')
    await visible(lost)
    assert.match(await lost.innerText(), /本机核实 · 看到回复/)
    assert.match(await lost.innerText(), /尝试发送 · 一起从餐馆菜单/)
    await click('清空并模拟')
    await visible(draft())
    assert.equal((await inspect()).letters.length, 1)
    assert.equal((await inspect()).letters[0].state, 'pending')
    await ipc({ op: 'disconnect', platform: 'qq' })
    assert.equal((await inspect()).letters.length, 0)
    console.log('通过 · 按尝试文字检索与清理、重连核对与清空、平台网络零调用')
  },
)

await import('./verify-mail-demo.mjs')

import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'
await offlineWindow(
  'inbox',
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
    await size(1180, 800)
    await click('社交消息')
    await openDemo('QQ 机器人')
    await answer('周六用菜单练一遍吧。')
    await openDemo('Telegram Bot')
    await answer('加一个数字比较函数就可以了。')
    await openDemo('微信 ClawBot')
    await writeMessage('阿远', '明天还是在图书馆碰面吗？', true)
    await writeMessage('小唐', '我来借投影仪。', true)
    await click('只看此会话')
    await waitCount(2)
    assert.equal(await letter('图书馆').count(), 1)
    assert.equal(await letter('投影仪').count(), 1)
    await size(720, 550)
    await click('显示全部会话')
    await size(1180, 800)
    await writeMessage('阿远', '周末能教我做个小游戏吗？')
    await draft().fill('可以呀。你想先做哪种游戏？')
    await click('只看此会话')
    await waitCount(1)
    await click('显示全部会话')
    await waitCount(6)
    await shot('inbox')
    await click('下一条待回复')
    assert.equal(await q('.bot-bubble').innerText(), '我来借投影仪。')
    assert.equal(await draft().inputValue(), '')
    await draft().fill('记得带转接线。')
    const search = page.getByLabel('搜索社交消息')
    const platform = page.getByLabel('筛选平台')
    const status = page.getByLabel('筛选状态')
    await status.selectOption('draft')
    await waitCount(2)
    await search.fill('阿远')
    await waitCount(1)
    await visible(q('.outside-filter'))
    assert.equal(await draft().inputValue(), '记得带转接线。')
    await search.press('Enter')
    assert.equal(await draft().inputValue(), '可以呀。你想先做哪种游戏？')
    await search.press('Escape')
    await waitCount(2)
    await click('重置筛选')
    await search.fill('小禾')
    await waitCount(3)
    await platform.selectOption('weixin')
    await waitCount(1)
    await search.press('ArrowDown')
    await page.keyboard.press('Enter')
    assert.match(await q('.bot-bubble').innerText(), /加班/)
    await click('只看此会话')
    await waitCount(1)
    await click('显示全部会话')
    await close()
    await page.getByTitle('切换侧栏').click()
    await page.getByTitle('切换侧栏').click()
    await click('社交消息')
    await visible(draft())
    assert.equal(await draft().inputValue(), '可以呀。你想先做哪种游戏？')
    console.log('通过 · 三平台同名筛选、同群不同作者、私聊隔离、键盘搜索、切换草稿和折叠侧栏')
    await search.fill('菜单')
    await waitCount(1)
    await q('.clear-done').click()
    await visible(btn('确认清理'))
    assert.equal(await q('.clear-preview > div').count(), 1)
    await click('取消')
    assert.equal((await inspect()).letters.length, 6)
    await search.fill('')
    await platform.selectOption('qq')
    await waitCount(4)
    await q('.clear-done').click()
    await visible(btn('确认清理'))
    await shot('cleanup')
    const incoming = await ipc({ op: 'example', platform: 'qq', actor: '小禾', text: '午饭后我再来。' })
    const id = incoming.inbox.letters[0].id
    const r = await ipc({ op: 'reply', id, text: '一会儿见。' })
    await ipc({ op: 'confirm', id, token: r.review.token })
    await waitCount(5)
    assert.equal(await q('.clear-preview > div').count(), 1)
    await click('确认清理')
    await waitCount(4)
    const after = (await inspect()).letters
    assert.equal(after.length, 6)
    assert.ok(!after.some((m) => m.answer?.includes('菜单')))
    assert.ok(after.find((m) => m.id === id)?.answer)
    assert.ok(after.find((m) => m.platform === 'telegram')?.answer)
    assert.equal(await draft().inputValue(), '可以呀。你想先做哪种游戏？')
    console.log('通过 · 按已发内容搜索、取消清理、确认期间收到新回复，仅移除当时列出的已处理项')
    await click('重置筛选')
    await status.selectOption('pending')
    await waitCount(4)
    await click('到期优先')
    assert.match(await q('.letter').first().innerText(), /图书馆/)
    await status.selectOption('soon')
    await waitCount(0)
    // Advance both clocks in this disposable process and simulate a system wakeup.
    const tick = async (ms) => {
      await app.evaluate((_, n) => {
        const previous = Date.now
        Date.now = () => previous() + n
      }, ms)
      await page.evaluate((n) => {
        const previous = Date.now
        Date.now = () => previous() + n
      }, ms)
    }
    await tick(55 * 60000)
    await app.evaluate(({ powerMonitor }) => powerMonitor.emit('resume'))
    await waitCount(3)
    await visible(q('.mail-actions .reply-time.urgent'))
    await click('核对回复')
    await visible(btn('确认模拟回复'))
    await tick(6 * 60000)
    await app.evaluate(({ powerMonitor }) => powerMonitor.emit('resume'))
    await waitCount(0)
    await btn('确认模拟回复').waitFor({ state: 'detached' })
    assert.equal(await draft().count(), 0)
    await status.selectOption('expired')
    await waitCount(3)
    assert.equal((await inspect()).letters.filter((m) => m.state === 'sent').length, 2)
    await q('.clear-done').click()
    await click('确认清理')
    await waitCount(0)
    await click('重置筛选')
    console.log('通过 · 最早到期排序、QQ 十分钟提示、休眠恢复后关闭过期确认并保留其他平台消息')
    await page.evaluate(async () => {
      const api = window.companion.social
      for (let i = 0; i < 60; i++) {
        const r = await api({ op: 'example', platform: 'qq', actor: '小唐', text: '练习第' + i + '题' })
        if (r.error && !r.error.includes('已满')) throw new Error(r.error)
      }
    })
    await waitCount(60)
    await click('QQ 机器人')
    await page.getByLabel('模拟来信').fill('未添加的最后一条')
    await click('添加来信')
    await visible(q('.social-error'))
    assert.match(await q('.social-error').innerText(), /已满/)
    assert.equal(await page.getByLabel('模拟来信').inputValue(), '未添加的最后一条')
    await size(720, 550)
    await letter('练习第0题').click()
    await click('只看此会话')
    await size(720, 550)
    assert.ok(await q('.social-nav').evaluate((n) => n.scrollHeight <= n.clientHeight + 2))
    assert.ok(
      await q('.letter[aria-pressed="true"]').evaluate(
        (n) =>
          n.getBoundingClientRect().top >= n.parentElement.getBoundingClientRect().top &&
          n.getBoundingClientRect().bottom <= n.parentElement.getBoundingClientRect().bottom + 1,
      ),
    )
    await shot('inbox-small')
    await close()
    await visible(page.getByText('60 待回复', { exact: true }))
    console.log('通过 · 满箱保留输入与待回复、60 条角标、最小窗口、无出站连接')
  },
)

await import('./verify-clear-races.mjs')
await import('./verify-discard-races.mjs')

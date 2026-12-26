import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'
await offlineWindow(
  'health',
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
    openDemo,
    writeMessage,
    answer,
  }) => {
    const health = q('dialog[aria-label="连接诊断"]')
    const summary = q('.mail-notice')
    const side = page.getByTitle('切换侧栏')
    const lost = q('dialog[aria-label="重新连接前核对"]')
    const cancelHealth = () => health.getByTitle('关闭', { exact: true }).click()
    const waitNotice = async (text) => visible(summary.filter({ hasText: text }))
    const stats = () => q('.health-counts b').allTextContents()
    await size(1180, 800)
    await click('社交消息')
    await click('连接诊断')
    await visible(health)
    assert.deepEqual(await stats(), ['—', '—', '—', '—'])
    await health.getByText('微信', { exact: true }).click()
    assert.match(await health.innerText(), /手机微信/)
    await health.getByText('Telegram', { exact: true }).click()
    assert.match(await health.innerText(), /Webhook/)
    await cancelHealth()
    await openDemo('微信 ClawBot')
    await openDemo('QQ 机器人')
    await answer('先从认菜单开始。')
    await writeMessage('小唐', '图书馆的预约改到周五。')
    await writeMessage('阿远', '下午三点见，记得带上笔记本。', true)
    await draft().fill('只保存在本机的草稿')
    await click('连接诊断')
    assert.deepEqual(await stats(), ['3', '1', '0', '0'])
    assert.doesNotMatch(await health.innerText(), /小禾|阿远|小唐|图书馆|笔记本|菜单|草稿/)
    await health.getByText('微信', { exact: true }).click()
    assert.deepEqual(await stats(), ['1', '0', '0', '0'])
    await click('查看来信')
    await waitCount(1)
    assert.equal(await page.getByLabel('筛选平台').inputValue(), 'weixin')
    await close()
    await waitNotice('3 条社交消息待回复')
    assert.doesNotMatch(await summary.innerText(), /小唐|小禾|笔记本|图书馆/)
    await click('隐藏社交提醒')
    assert.equal(await summary.count(), 0)
    await side.click()
    await ipc({ op: 'example', platform: 'qq', actor: '阿远', text: '周五的座位订好了。' })
    await waitNotice('4 条社交消息待回复')
    await size(720, 550)
    await click('打开收件箱')
    assert.equal(await page.getByLabel('筛选状态').inputValue(), 'pending')
    await waitCount(4)
    await close()
    await side.click()
    console.log('通过 · 三平台诊断、模拟收发统计、无正文提醒、折叠侧栏与待回复筛选')
    await size(1180, 800)
    async function advance(ms) {
      await page.evaluate((n) => {
        const prev = Date.now
        Date.now = () => prev() + n
      }, ms)
      await app.evaluate(({ powerMonitor }, n) => {
        const prev = Date.now
        Date.now = () => prev() + n
        powerMonitor.emit('resume')
      }, ms)
    }
    await advance(52 * 60000)
    await waitNotice('3 条 QQ 来信即将到期')
    await shot('reminder')
    await click('优先处理')
    await waitCount(3)
    assert.equal(await page.getByLabel('筛选状态').inputValue(), 'soon')
    assert.equal(await q('.sort-inbox').getAttribute('aria-pressed'), 'true')
    assert.match(await q('.bot-bubble').innerText(), /图书馆/)
    await click('QQ 机器人')
    await click('模拟断线')
    await click('取消')
    assert.equal((await inspect()).links[0].phase, 'demo')
    await click('模拟断线')
    await click('确认模拟断线')
    await visible(q('.old-mail'))
    await close()
    await waitNotice('连接中断')
    await click('查看诊断')
    await visible(health)
    assert.match(await health.innerText(), /模拟连接中断/)
    assert.deepEqual(await stats(), ['4', '1', '0', '0'])
    assert.equal(await q('.health-history dd').count(), 5)
    await shot('health')
    await size(720, 550)
    await shot('health-small')
    await click('平台设置')
    await size(1180, 800)
    console.log('通过 · 唤醒刷新、即将到期提醒、到期排序、模拟断线取消和中断后诊断')
    await q('.social-sample button').click()
    await visible(lost)
    assert.equal(await q('.replace-list>div').count(), 4)
    assert.doesNotMatch(await lost.innerText(), /加班|只保存在本机的草稿/)
    await shot('reconnect')
    await click('取消')
    assert.equal((await inspect()).letters.length, 5)
    await q('.social-sample button').click()
    await visible(lost)
    const prior = (await inspect()).letters.find((m) => m.platform === 'qq')
    await ipc({ op: 'discard', version: (await inspect()).version, id: prior.id })
    await waitCount(4)
    if (await lost.getByRole('alert').isVisible()) {
      assert.match(await lost.getByRole('alert').innerText(), /重新确认/)
      await click('返回设置')
    } else {
      // Earlier packages rely on the hub to reject the changed list.
      await click('清空并模拟')
      await visible(q('.social-error'))
      assert.match(await q('.social-error').innerText(), /重新确认/)
    }
    assert.equal((await inspect()).letters.length, 4)
    await q('.social-sample button').click()
    await visible(lost)
    assert.equal(await q('.replace-list>div').count(), 3)
    await click('清空并模拟')
    await visible(draft())
    assert.equal(await draft().inputValue(), '')
    const box = await inspect()
    assert.equal(box.letters.length, 2)
    assert.equal(box.links[0].stats.received, 1)
    assert.equal(box.links[0].stats.sent, 0)
    assert.equal(box.letters[1].platform, 'weixin')
    assert.ok(box.letters.every((m) => m.state === 'pending'))
    console.log('通过 · 重连前只核对本平台、取消与清单过期保护、确认重连后统计和草稿隔离')
    await close()
    await page.evaluate(async () => {
      for (let i = 0; i < 58; i++) {
        const r = await window.companion.social({
          op: 'example',
          platform: 'qq',
          actor: '小唐',
          text: '习题' + i,
        })
        if (r.error) throw Error(r.error)
      }
    })
    await waitNotice('收件箱已满')
    await click('处理来信')
    await visible(draft())
    await visible(q('.health-actions').getByText('收件箱已满'))
    await answer('好的。')
    await close()
    await waitNotice('59 条社交消息待回复')
    assert.equal((await inspect()).letters.length, 60)
    console.log('通过 · 满箱预警与腾位后自动解除、平台网络零调用')
  },
)

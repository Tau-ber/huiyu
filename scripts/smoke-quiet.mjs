import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'

await offlineWindow(
  'quiet',
  async ({
    app,
    page,
    q,
    btn,
    click,
    visible,
    close,
    shot,
    size,
    ipc,
    openDemo,
    inspect,
    draft,
    waitCount,
  }) => {
    const sheet = q('dialog[aria-label="提醒与免打扰"]')
    const status = sheet.getByRole('status')
    const header = q('.mail-notice')
    const nav = btn('社交消息')
    const leave = () => sheet.getByTitle('关闭').click()
    const panel = async () => {
      await click('提醒与免打扰')
      await visible(sheet)
    }
    const pick = async (platform, action) => {
      await sheet
        .getByRole('group', { name: platform, exact: true })
        .getByRole('button', { name: action, exact: true })
        .click()
      await sheet.waitFor({ state: 'detached' })
    }
    const advance = async (ms) => {
      await page.evaluate((delta) => {
        const before = Date.now
        Date.now = () => before() + delta
      }, ms)
      await app.evaluate(({ powerMonitor }, delta) => {
        const before = Date.now
        Date.now = () => before() + delta
        powerMonitor.emit('resume')
      }, ms)
    }
    const muted = async () => {
      await visible(nav.filter({ hasText: '免打扰' }))
      assert.doesNotMatch(await nav.innerText(), /待回复|待核实|断线|到期|小禾/)
      assert.equal(await header.count(), 0)
    }
    const filter = async (platform, state) => {
      assert.equal(await page.getByLabel('筛选平台').inputValue(), platform)
      assert.equal(await page.getByLabel('筛选状态').inputValue(), state)
    }

    await size(1180, 800)
    await click('社交消息')
    await panel()
    assert.match(await sheet.innerText(), /提醒已开启[\s\S]*没有待办/)
    await click('15 分钟')
    assert.match(await status.innerText(), /免打扰至 \d+:\d+:\d+/)
    await leave()
    await openDemo('QQ 机器人')
    await draft().fill('暂时不发的草稿')
    await close()
    await muted()
    await advance(14 * 60000)
    await ipc({ op: 'example', platform: 'qq', text: '另一封来信。', actor: '阿远' })
    await click('社交消息')
    await waitCount(2)
    await close()
    await muted()
    await advance(2 * 60000)
    await visible(header.filter({ hasText: '2 条社交消息待回复' }))
    assert.equal(await header.count(), 1)
    assert.doesNotMatch(await header.innerText(), /小禾|阿远|另一封|草稿/)
    console.log('通过 · 免打扰期间收信，模拟休眠跨过 15 分钟后仅显示当前计数')

    await click('查看全部提醒与免打扰')
    await visible(status.filter({ hasText: '提醒已开启' }))
    await click('1 小时')
    assert.equal(await q('dialog[aria-label="社交消息"]').evaluate((n) => getComputedStyle(n).opacity), '0')
    await leave()
    await q('dialog[aria-label="社交消息"]').waitFor({ state: 'detached' })
    await muted()
    await ipc({ op: 'demo', platform: 'weixin' })
    await ipc({ op: 'demoDrop', platform: 'weixin' })
    await ipc({ op: 'demo', platform: 'telegram' })
    const id = (await inspect()).letters.find((x) => x.platform === 'telegram').id
    const { review } = await ipc({ op: 'reply', id, text: '模拟回执试验', simulateUnknown: true })
    await ipc({ op: 'confirm', id, token: review.token })
    await advance(36 * 60000)
    await click('社交消息')
    await panel()
    await visible(sheet.getByText('其中 1 即将到期', { exact: true }))
    assert.match(await sheet.innerText(), /免打扰至 \d+:\d+:\d+/)
    assert.match(await sheet.innerText(), /QQ[\s\S]*微信[\s\S]*连接中断[\s\S]*Telegram[\s\S]*待核实/)
    assert.doesNotMatch(await sheet.innerText(), /小禾|阿远|另一封|草稿|模拟回执试验|日语/)
    await shot('quiet')
    await size(720, 550)
    await shot('quiet-small')
    await pick('QQ', '其中 1 即将到期')
    await filter('qq', 'soon')
    await waitCount(1)
    assert.equal(await draft().inputValue(), '暂时不发的草稿')
    assert.equal(await q('.sort-inbox').getAttribute('aria-pressed'), 'true')
    await panel()
    await pick('QQ', '2 待回复')
    await filter('qq', 'pending')
    await waitCount(2)
    await panel()
    await pick('微信', '连接中断')
    const diagnosis = q('dialog[aria-label="连接诊断"]')
    await visible(diagnosis)
    assert.equal(await diagnosis.locator('[aria-pressed="true"]').innerText(), '微信')
    await diagnosis.getByTitle('关闭').click()
    await panel()
    await pick('Telegram', '1 待核实')
    await filter('telegram', 'unknown')
    await waitCount(1)
    await close()
    await muted()
    console.log('通过 · 三平台同步显示待核实、即将到期和断线，小窗按平台定位，保留草稿且不显示正文')

    await click('社交消息')
    await panel()
    await click('恢复提醒')
    assert.equal(await status.innerText(), '提醒已开启')
    await leave()
    await close()
    await visible(header.filter({ hasText: '1 条回复待核实' }))
    assert.match(await header.innerText(), /3 类/)
    assert.doesNotMatch(await header.innerText(), /小禾|阿远|另一封|草稿|模拟回执试验|日语/)
    await page.getByTitle('切换侧栏').click()
    await click('查看全部提醒与免打扰')
    await click('直到退出')
    await leave()
    await page.getByTitle('切换侧栏').click()
    await advance(86400000)
    await muted()
    await click('社交消息')
    await panel()
    assert.equal(await status.innerText(), '免打扰至退出应用')
    assert.doesNotMatch(await sheet.innerText(), /即将到期|待回复/)
    await leave()
    await close()
    await page.reload()
    await visible(header.filter({ hasText: '1 条回复待核实' }))
    await click('查看全部提醒与免打扰')
    await visible(status.filter({ hasText: '提醒已开启' }))
    await pick('Telegram', '1 待核实')
    await filter('telegram', 'unknown')
    console.log('通过 · 手动恢复、折叠侧栏、退出前免打扰不延长回复时限、重新加载后恢复默认，平台网络零调用')
  },
)

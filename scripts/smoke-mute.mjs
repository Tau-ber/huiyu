import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'

await offlineWindow(
  'mute',
  async ({ app, page, q, btn, click, visible, close, shot, size, ipc, inspect, waitCount, draft }) => {
    const box = q('dialog[aria-label="提醒与免打扰"]')
    const bar = q('.mail-notice')
    const nav = btn('社交消息')
    const status = box.getByRole('status')
    const select = async (label) => {
      await click(label + '提醒')
      assert.equal(await btn(label + '提醒').getAttribute('aria-pressed'), 'true')
    }
    const panel = async () => {
      await click('提醒与免打扰')
      await visible(box)
    }
    const fromBar = async () => {
      await click('查看全部提醒与免打扰')
      await visible(box)
    }
    const leave = async () => {
      await box.getByTitle('关闭').click()
      await box.waitFor({ state: 'detached' })
    }
    const notice = async (text) => visible(bar.filter({ hasText: text }))
    const hidden = async () => {
      await visible(nav.filter({ hasText: '免打扰' }))
      assert.doesNotMatch(await nav.innerText(), /待回复|待核实|断线|到期/)
      assert.equal(await bar.count(), 0)
    }
    const advance = async (minutes) => {
      const ms = minutes * 60000
      await page.evaluate((delta) => {
        const original = Date.now
        Date.now = () => original() + delta
      }, ms)
      await app.evaluate(({ powerMonitor }, delta) => {
        const original = Date.now
        Date.now = () => original() + delta
        powerMonitor.emit('resume')
      }, ms)
    }
    const filter = async (p, kind) => {
      await visible(page.getByLabel('筛选平台'))
      assert.equal(await page.getByLabel('筛选平台').inputValue(), p)
      assert.equal(await page.getByLabel('筛选状态').inputValue(), kind)
    }
    const badge = async () => await page.evaluate(() => window.companion.socialBadge())
    await size(1180, 800)
    await click('社交消息')
    await panel()
    await select('QQ')
    await click('1 小时')
    assert.match(await status.innerText(), /QQ · 免打扰至/)
    await select('微信')
    await click('15 分钟')
    await leave()
    await close()
    for (const platform of ['telegram', 'weixin', 'qq']) await ipc({ op: 'demo', platform })
    await ipc({ op: 'example', platform: 'qq', actor: '阿远', text: '这是一条暂时静音的来信。' })
    await notice('Telegram · 1 条来信待回复')
    assert.equal(await nav.locator('small').innerText(), '1 待回复')
    assert.doesNotMatch(await bar.innerText(), /QQ|微信|阿远|静音的来信/)
    const raw = await badge()
    assert.equal(raw.pending, 4)
    assert.equal(raw.byPlatform.qq.pending, 2)
    assert.doesNotMatch(JSON.stringify(raw), /letters|author|peer|account|静音的来信|阿远|小禾/)
    await click('打开收件箱')
    await filter('telegram', 'pending')
    await waitCount(1)
    await draft().fill('暂存这份草稿。')
    await panel()
    await select('微信')
    assert.match(await status.innerText(), /微信 · 免打扰至/)
    assert.doesNotMatch(await box.innerText(), /暂存|静音的来信|阿远|小禾/)
    await shot('mute')
    await size(720, 550)
    await shot('mute-small')
    await leave()
    await close()
    await click('社交消息')
    await waitCount(4)
    await close()
    console.log(
      '通过 · 单独暂停两个平台，主窗只显示另一平台的计数并准确定位，仍可查看全部来信，小窗无正文提示',
    )

    await fromBar()
    await select('全部平台')
    await click('15 分钟')
    await leave()
    await hidden()
    await advance(16)
    await notice('微信 · 1 条来信待回复')
    assert.equal(await nav.locator('small').innerText(), '2 待回复')
    await click('隐藏社交提醒')
    await notice('Telegram · 1 条来信待回复')
    await click('打开收件箱')
    await filter('telegram', 'pending')
    await visible(draft())
    assert.equal(await draft().inputValue(), '暂存这份草稿。')
    await panel()
    await select('QQ')
    assert.match(await status.innerText(), /QQ · 免打扰至/)
    await select('全部平台')
    await click('直到退出')
    await select('微信')
    await click('直到退出')
    await select('全部平台')
    await click('恢复提醒')
    await leave()
    await close()
    await notice('Telegram · 1 条来信待回复')
    await advance(36)
    await page.waitForFunction(async () => (await window.companion.socialBadge()).urgent === 2)
    assert.equal(await nav.locator('small').innerText(), '1 待回复')
    assert.doesNotMatch(await bar.innerText(), /到期|微信|QQ/)
    console.log(
      '通过 · 全部与平台计时独立，唤醒后只恢复到期项，隐藏一条可处理下一项，保留草稿且不显示静音平台临期计数',
    )

    await ipc({ op: 'demoDrop', platform: 'weixin' })
    await ipc({ op: 'demoDrop', platform: 'telegram' })
    await notice('Telegram 连接中断')
    await click('查看诊断')
    const health = q('dialog[aria-label="连接诊断"]')
    await visible(health)
    assert.equal(await health.locator('[aria-pressed=true]').innerText(), 'Telegram')
    await health.getByTitle('关闭').click()
    await close()
    await advance(9)
    await notice('Telegram 连接中断')
    assert.equal((await inspect()).letters.filter((m) => m.expired && m.platform === 'qq').length, 2)
    await fromBar()
    await select('QQ')
    assert.match(await status.innerText(), /未单独暂停/)
    await select('Telegram')
    await click('15 分钟')
    await leave()
    await hidden()
    await advance(16)
    await notice('Telegram 连接中断')
    await fromBar()
    await select('微信')
    await click('恢复提醒')
    await leave()
    await notice('2 个社交平台连接中断')
    console.log(
      '通过 · 两平台同时断线时直达正确诊断，QQ 正常过期，无到期来信时模拟唤醒仍可恢复定时提醒，平台网络零调用',
    )
  },
)

import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'

await offlineWindow('break', async ({ page, q, btn, visible, click, shot, size }) => {
  const banner = q('.companion-break')
  const composer = q('.composer textarea')
  const saved = '我想周末去骑车，帮我挑一条路线。'
  // Freeze the test renderer's wall clock only. Concurrent app tests can
  // change the OS foreground window, so simulate focus here as well.
  await page.evaluate(() => {
    window.testTime = Date.now()
    Date.now = () => window.testTime
    document.hasFocus = () => true
    Object.defineProperty(document, 'hidden', { get: () => false })
    window.dispatchEvent(new Event('focus'))
  })
  const advance = async (minutes, active = true) => {
    await page.evaluate(
      ([mins, interact]) => {
        window.testTime += mins * 60_000
        if (interact)
          document.querySelector('main .feed').dispatchEvent(new WheelEvent('wheel', { bubbles: true }))
        else window.dispatchEvent(new Event('focus'))
      },
      [minutes, active],
    )
  }
  const use = async () => {
    for (let i = 0; i < 12; i++) await advance(10)
  }
  await use()
  assert.equal(await banner.count(), 0)
  await click('试用示例')
  await visible(q('article.theirs[data-status=done]'))
  await composer.fill(saved)
  for (let i = 0; i < 11; i++) await advance(10)
  // Stop just before the threshold and let the scheduled renderer timeout
  // surface the reminder without any further interaction.
  await page.evaluate(() => {
    window.testTime += 10 * 60_000 - 30
    document.querySelector('main .feed').dispatchEvent(new WheelEvent('wheel', { bubbles: true }))
    window.testTime += 30
  })
  await visible(banner)
  assert.match(await banner.innerText(), /2 小时.*本地模拟角色/)
  assert.equal(await composer.inputValue(), saved)
  assert.equal(await composer.evaluate((e) => document.activeElement === e), true)
  await size(1180, 800)
  await shot('break')
  await size(720, 550)
  assert.equal(await banner.evaluate((e) => e.scrollWidth <= e.clientWidth), true)
  await shot('break-small')
  await click('关闭时长提醒')
  await banner.waitFor({ state: 'detached' })
  assert.equal(await composer.inputValue(), saved)
  console.log('通过 · 首次实际聊天后才开始计时，两小时提示不抢焦点，保留草稿和小窗口布局')

  for (let i = 0; i < 11; i++) await advance(10)
  await click('核对后发送')
  const dialog = q('dialog[aria-label="确认发给模型的内容"]')
  await visible(dialog)
  await advance(10, false)
  await page.waitForFunction(() =>
    document.querySelector('.companion-break')?.textContent.includes('4 小时'),
  )
  assert.equal(await banner.isVisible(), false)
  assert.equal(await dialog.isVisible(), true)
  await click('取消')
  await visible(banner)
  assert.match(await banner.innerText(), /4 小时/)
  assert.equal(await composer.inputValue(), saved)
  assert.equal(await q('article.mine').count(), 1)
  console.log('通过 · 四小时再次提示，核对弹窗打开时隐藏，取消后不产生新消息')

  await click('编程')
  await banner.waitFor({ state: 'detached' })
  await advance(240, false)
  await click('陪伴')
  await visible(q('article.theirs[data-status=done]'))
  await use()
  assert.equal(await composer.inputValue(), saved)
  assert.equal(await banner.count(), 0)
  await page.reload()
  await visible(btn('社交消息'))
  await visible(q('article.theirs[data-status=done]'))
  assert.equal(await banner.count(), 0)
  assert.equal(await q('article.mine').count(), 1)
  console.log('通过 · 切换编程模式及长时间闲置后清除，重载不恢复提醒，平台网络零调用')
})

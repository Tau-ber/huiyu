import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'

await offlineWindow('daily', async ({ page, q, visible, click, shot, size }) => {
  const topics = q('.daily-topics > div button')
  const composer = q('.composer textarea')
  const first = topics.first()
  const prompts = () => topics.evaluateAll((nodes) => nodes.map((n) => n.title))
  const changeDate = async (day) => {
    await page.evaluate((date) => {
      Date.now = () => new Date(2026, 11, date, 12).getTime()
      window.dispatchEvent(new Event('focus'))
    }, day)
  }
  const assertFits = async () => {
    const hidden = await page.evaluate(() => {
      const feed = document.querySelector('.feed').getBoundingClientRect()
      const buttons = document.querySelectorAll('.welcome .row button,.daily-topics button,.welcome .seal')
      return [...buttons]
        .filter((b) => {
          const r = b.getBoundingClientRect()
          return (
            r.top < feed.top - 1 ||
            r.bottom > feed.bottom + 1 ||
            r.left < feed.left ||
            r.right > feed.right ||
            b.scrollWidth > b.clientWidth + 2
          )
        })
        .map((b) => b.textContent)
    })
    assert.deepEqual(hidden, [])
    assert.ok(await q('.feed').evaluate((feed) => feed.scrollHeight <= feed.clientHeight + 1))
  }
  await visible(first)
  await changeDate(16)
  await size(1180, 800)
  await assertFits()
  await shot('daily')
  const original = await prompts()
  assert.equal(original.length, 2)
  await size(720, 550)
  await assertFits()
  await shot('daily-small')
  await click('换一组')
  const switched = await prompts()
  assert.ok(switched.every((s) => !original.includes(s)))
  assert.equal(await composer.inputValue(), '')
  await first.click()
  assert.equal(await composer.inputValue(), switched[0])
  assert.equal(await composer.evaluate((el) => document.activeElement === el), true)
  await first.click()
  assert.equal(await composer.inputValue(), switched[0])
  assert.equal(await q('article').count(), 0)
  console.log('通过 · 两种窗口的开场按钮可见，换题不改草稿，点击只填入一次且聚焦输入框')

  const saved = '原有的第一行\n第二行也保留 🌙'
  await composer.fill(saved)
  await composer.selectText()
  await topics.last().click()
  const ready = saved + '\n' + switched[1]
  assert.equal(await composer.inputValue(), ready)
  await click('编程')
  await first.waitFor({ state: 'detached' })
  assert.equal(await composer.inputValue(), '')
  await click('陪伴')
  await visible(first)
  assert.deepEqual(await prompts(), original)
  assert.equal(await composer.inputValue(), ready)
  await q('.person').nth(1).click()
  await visible(q('.welcome h1').filter({ hasText: '澄海' }))
  assert.equal(await composer.inputValue(), '')
  assert.ok((await prompts()).every((s) => !original.includes(s)))
  await q('.person').first().click()
  await visible(q('.welcome h1').filter({ hasText: '白龙星遥' }))
  assert.equal(await composer.inputValue(), ready)
  await changeDate(17)
  await page.waitForFunction(
    (s) => !s.includes(document.querySelector('.daily-topics > div button').title),
    original,
  )
  assert.equal(await composer.inputValue(), ready)
  assert.equal(await q('article').count(), 0)
  console.log('通过 · 选区和多行原稿保留，编程模式隐藏话题，切换角色与模拟跨日回到窗口会更新话题')

  const long = '字'.repeat(100000)
  await composer.fill(long)
  await first.click()
  await visible(q('.toast').filter({ hasText: '草稿过长' }))
  assert.equal((await composer.inputValue()) === long, true)
  assert.equal(await q('article').count(), 0)
  await composer.fill('')
  await first.click()
  const prompt = await first.getAttribute('title')
  assert.equal(await composer.inputValue(), prompt)
  await page.getByTitle('发送', { exact: true }).click()
  await visible(q('article.theirs[data-status=done]'))
  assert.equal(await q('article.mine').count(), 1)
  assert.equal(await q('article.mine .body').innerText(), prompt)
  assert.ok((await q('article.theirs .body').innerText()).length > 5)
  assert.equal(await topics.count(), 0)
  console.log('通过 · 超长草稿不截断，手动发送才产生本机问答，话题随空白页退出，无联网请求')
})

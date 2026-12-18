import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'

await offlineWindow(
  'replies',
  async ({
    app,
    page,
    q,
    click,
    visible,
    draft,
    inspect,
    close,
    shot,
    size,
    ipc,
    waitCount,
    letter,
    openDemo,
  }) => {
    const chat = q('.composer textarea[aria-label="输入消息"]')
    const chooser = q('dialog[aria-label="常用回复"]')
    const editor = q('dialog[aria-label="新建常用语"]')
    const action = (name) => chooser.getByRole('button', { name, exact: true })
    const field = (name) => chooser.getByLabel(name, { exact: true })
    const leave = async () => {
      await chooser.getByTitle('关闭', { exact: true }).click()
      await chooser.waitFor({ state: 'detached' })
    }
    const insert = async (title) => {
      await action('插入 ' + title).click()
      await chooser.waitFor({ state: 'detached' })
    }
    const open = async () => {
      await q('.reply-tools').getByRole('button', { name: '常用语', exact: true }).click()
      await visible(action('插入 稍后回复'))
    }
    const setCursor = async (start, end = start) =>
      draft().evaluate(
        (el, [a, b]) => {
          el.focus()
          el.setSelectionRange(a, b)
        },
        [start, end],
      )
    const list = async (scope) =>
      page.evaluate(async (scope) => {
        const { person } = (await window.companion.run({ op: 'read' })).state
        const result = await window.companion.run({ op: 'phrases', action: 'list', person, scope })
        if (result.error) throw new Error(result.error)
        return result.phrases.map((p) => [p.title, p.text])
      }, scope)
    const review = q('dialog[aria-label="确认回复对象和内容"]')
    const mainText = '明天一起做个读书计划吧。'
    const later = '收到，我晚点仔细看完再回复你。'
    const title = '安排自习'
    const meetup = '明天一起去图书馆吧。\n我帮你留个座。'

    await size(1180, 800)
    await chat.fill(mainText)
    await click('社交消息')
    await openDemo('QQ 机器人')
    const first = (await inspect()).letters[0].id
    const prefix = '小禾，'
    const suffix = '🌱'
    await draft().fill(prefix + '先等等' + suffix)
    await setCursor(prefix.length, prefix.length + 3)
    await open()
    // The incoming group message must not retarget the insertion.
    await ipc({ op: 'example', platform: 'qq', actor: '阿远', group: true, text: '要一起复习吗？' })
    await waitCount(2)
    await insert('稍后回复')
    const expected = prefix + later + suffix
    assert.equal(await draft().inputValue(), expected)
    await page.waitForFunction((n) => {
      const el = document.querySelector('textarea[aria-label="回复内容"]')
      return document.activeElement === el && el.selectionStart === n && el.selectionEnd === n
    }, prefix.length + later.length)
    await draft().press('ControlOrMeta+z')
    await page.waitForFunction(() => {
      const el = document.querySelector('textarea[aria-label="回复内容"]')
      return el.value.slice(el.selectionStart, el.selectionEnd) === '先等等'
    })
    assert.equal(await draft().inputValue(), prefix + '先等等' + suffix)
    await draft().press('ControlOrMeta+/')
    await insert('稍后回复')
    assert.equal(await draft().inputValue(), expected)
    assert.deepEqual(await list('reply'), [])
    assert.equal(await review.count(), 0)
    await shot('replies-entry')
    await click('核对回复')
    await visible(review)
    assert.match(await review.innerText(), /QQ · 私聊 小禾/)
    assert.equal(await review.locator('.social-review').textContent(), expected)
    await click('取消')
    assert.equal(await draft().inputValue(), expected)
    assert.ok((await inspect()).letters.every((m) => m.state === 'pending' && !m.attempt))
    await letter('复习').click()
    assert.equal(await draft().inputValue(), '')
    console.log('通过 · QQ 选区插入、撤销与快捷键，打开常用语时新到的群聊不改变回复对象，核对取消保留草稿')

    await draft().fill(meetup)
    await open()
    await action('从草稿创建').click()
    assert.equal(await editor.getByLabel('正文', { exact: true }).inputValue(), meetup)
    assert.deepEqual(await list('reply'), [])
    await editor.getByLabel('标题', { exact: true }).fill(title)
    await editor.getByRole('button', { name: '保存', exact: true }).click()
    await visible(action('插入 ' + title))
    await shot('replies')
    await leave()
    assert.equal(await draft().inputValue(), meetup)
    await letter('日语').click()
    assert.equal(await draft().inputValue(), expected)
    await close()
    assert.equal(await chat.inputValue(), mainText)
    assert.deepEqual(await list('chat'), [])
    assert.deepEqual(await list('reply'), [[title, meetup]])
    await q('.person[title="澄海"]').click()
    await visible(q('.person.active[title="澄海"]'))
    assert.deepEqual(await list('reply'), [])
    await q('.person[title="白龙星遥"]').click()
    await visible(q('.person.active[title="白龙星遥"]'))
    await click('社交消息')
    await letter('复习').click()
    assert.equal(await draft().inputValue(), meetup)
    console.log('通过 · 只在明确保存后创建本机常用回复，跨来信切换草稿互不覆盖，主聊与其他角色没有新增短语')

    await openDemo('微信 ClawBot')
    await click('角色拟稿')
    await visible(q('.social-review'))
    assert.doesNotMatch(await q('.social-review').innerText(), /图书馆|复习|读书计划/)
    await click('取消')
    await draft().fill('有空吗？')
    await setCursor(0)
    await open()
    await field('搜索常用语').fill('图书馆')
    await visible(action('插入 ' + title))
    assert.equal(await action('插入 稍后回复').count(), 0)
    await insert(title)
    assert.equal(await draft().inputValue(), meetup + '有空吗？')
    assert.deepEqual(
      await draft().evaluate((el) => [document.activeElement === el, el.selectionStart, el.selectionEnd]),
      [true, meetup.length, meetup.length],
    )
    const reply = meetup + '周末有空吗？'
    await draft().fill(reply)
    await click('核对回复')
    await visible(review)
    assert.match(await review.innerText(), /微信 · 私聊 小禾/)
    assert.equal(await review.locator('.social-review').textContent(), reply)
    assert.ok((await inspect()).letters.every((m) => m.state === 'pending' && !m.attempt))
    await click('确认模拟回复')
    await visible(q('.mine-bot'))
    const sent = (await inspect()).letters.filter((m) => m.state === 'sent')
    assert.equal(sent.length, 1)
    assert.equal(sent[0].platform, 'weixin')
    assert.equal(sent[0].answer, reply)
    assert.deepEqual(await list('reply'), [[title, meetup]])
    console.log(
      '通过 · 微信可按正文查找同角色常用回复，拟稿不自动带入，插入后可编辑，手动确认仅模拟回复所选来信',
    )

    await openDemo('Telegram Bot')
    await open()
    await insert(title)
    assert.equal(await draft().inputValue(), meetup)
    await letter('日语').click()
    await size(720, 550)
    await open()
    await size(720, 550)
    await shot('replies-small')
    await leave()
    const full = '长'.repeat(1599)
    await draft().fill(full)
    await setCursor(full.length)
    await open()
    await action('插入 稍后回复').click()
    await visible(chooser.getByRole('alert').filter({ hasText: '超过 1600' }))
    await leave()
    assert.equal(await draft().inputValue(), full)
    await draft().fill('等会再回。')
    await open()
    await page.evaluate(() => {
      const original = Date.now
      Date.now = () => original() + 61 * 60_000
    })
    await app.evaluate(({ powerMonitor }) => {
      const original = Date.now
      Date.now = () => original() + 61 * 60_000
      powerMonitor.emit('resume')
    })
    await chooser.waitFor({ state: 'detached' })
    await visible(q('.letter-view').filter({ hasText: '超过回复时限' }))
    assert.equal(await draft().count(), 0)
    const old = (await inspect()).letters.find((m) => m.id === first)
    assert.ok(old.expired && !old.attempt)
    const telegram = (await inspect()).letters.find((m) => m.platform === 'telegram')
    await letter(telegram.text).click()
    assert.equal(await draft().inputValue(), meetup)
    assert.ok(!telegram.attempt)
    await close()
    assert.equal(await chat.inputValue(), mainText)
    console.log(
      '通过 · 720 × 550 小窗可操作，超限插入保留原文，QQ 到期关闭常用回复并保留 Telegram 草稿，平台网络零调用',
    )
  },
)

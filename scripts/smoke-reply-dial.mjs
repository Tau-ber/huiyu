// No platform account, physical keyboard, OS clipboard or model service.
import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'
import { boardFixture } from './input-fixture.mjs'
import { mailFixture } from './mail-fixture.mjs'

const later = '收到，我晚点仔细看完再回复你。'
const thanks = '谢谢提醒，我记下了！'
const meeting = '你哪天方便？给我两个时间段吧，我对一下日程。'
const saved = '周末一起去图书馆吧。\n我先去占座。'

await offlineWindow('reply-dial', async (ctx) => {
  const { page, q, click, visible, size, openDemo, draft, close, ipc, inspect, letter } = ctx
  const m = mailFixture(ctx)
  const b = await boardFixture(ctx)
  const chat = q('.composer textarea')
  const dialog = q('dialog[aria-label="旋钮选回复"][open]')
  const search = dialog.getByRole('combobox')
  const preview = dialog.getByLabel('插入后的草稿')
  const review = q('dialog[aria-label="确认回复对象和内容"]')
  const choice = (title) => visible(dialog.locator('[aria-selected=true]').filter({ hasText: title }))
  const idle = () => dialog.waitFor({ state: 'hidden' })
  const batch = (...keys) => b.emit(...keys.flatMap((n) => [b.down(n), b.up(n)]))
  const select = (start, end = start) =>
    draft().evaluate(
      (el, [a, z]) => {
        el.focus()
        el.setSelectionRange(a, z)
      },
      [start, end],
    )
  const caret = async (start, end = start) => {
    await m.replyFocus()
    assert.deepEqual(await draft().evaluate((el) => [el.selectionStart, el.selectionEnd]), [start, end])
  }
  const original = '请把两个日期的安排放在一起。'
  await chat.fill(original)
  await size(1180, 800)
  await click('社交消息')
  await openDemo('QQ 机器人')
  const prefix = '小禾，'
  const suffix = '\n我在路上。'
  const initial = prefix + '先等等' + suffix
  await draft().fill(initial)
  await select(3, 6)
  await click('旋钮选回复')
  await choice('稍后回复')
  assert.match(await dialog.innerText(), /QQ · 本地模拟 · 私聊 · 小禾/)
  assert.equal(await preview.textContent(), prefix + later + suffix)
  assert.equal(await preview.locator('mark').innerText(), later)
  assert.equal(await draft().inputValue(), initial)
  assert.equal(await dialog.locator('.dial').count(), 0)
  await search.press('ArrowUp')
  await choice('谢谢提醒')
  await search.press('ArrowDown')
  await search.press('Enter')
  await idle()
  assert.equal(await draft().inputValue(), prefix + later + suffix)
  await caret(3 + later.length)
  await draft().press('ControlOrMeta+z')
  await caret(3, 6)
  assert.equal(await draft().inputValue(), initial)
  await click('旋钮选回复')
  await search.fill('读懂报错')
  await visible(dialog.getByText('没有匹配项，换个词试试。'))
  await search.press('Enter')
  await search.press('Escape')
  await idle()
  await caret(3, 6)
  assert.equal(await review.count(), 0)
  console.log(
    '通过 · 无设备用方向键预选，正文中高亮插入位置，回车只替换选区，撤销与取消恢复原选区，不进入发送核对',
  )

  await draft().fill('鱼'.repeat(1600))
  await select(1600)
  await click('旋钮选回复')
  await choice('稍后回复')
  await visible(dialog.getByText(/插入后超过 1600/))
  assert.ok(await dialog.getByRole('button', { name: '插入草稿' }).isDisabled())
  await search.press('Enter')
  await search.press('Escape')
  await idle()
  assert.equal(await draft().inputValue(), '鱼'.repeat(1600))
  await select(0, later.length)
  await click('旋钮选回复')
  await choice('稍后回复')
  await visible(dialog.getByText('1600 / 1600'))
  await click('替换选区')
  await idle()
  assert.equal(await draft().inputValue(), later + '鱼'.repeat(1600 - later.length))
  await draft().fill(initial)
  await openDemo('微信 ClawBot')
  const note = '下班了早点回家。'
  await draft().fill(note)
  await ipc({ op: 'demo', platform: 'telegram' })
  await close()
  const base = await m.read()
  for (const [scope, title, text] of [
    ['reply', '自习安排', saved],
    ['chat', '桌面专用', '这句话只在桌面显示。'],
  ]) {
    const result = await page.evaluate(
      (item) => window.companion.run({ op: 'phrases', action: 'save', pinned: true, ...item }),
      {
        scope,
        title,
        text,
        person: base.person,
      },
    )
    assert.equal(result.error, undefined)
  }
  console.log('通过 · 超长草稿不能追加，选区替换后刚好 1600 字可以插入。其他平台和桌面草稿保留')

  await m.device()
  await m.enable.click()
  await visible(q('.keys button[data-action=continue]:enabled'))
  await m.bind(8)
  await q('.su7-device summary').click()
  await page.getByLabel('K09 映射', { exact: true }).selectOption('phrases')
  await visible(q('.keys button[data-action=phrases]'))
  await q('.su7-device summary').click()
  await q('.keys button[data-action=phrases]').click()
  const desktop = q('dialog[aria-label="聊天常用语"]')
  await visible(desktop.getByText('桌面专用'))
  assert.doesNotMatch(await desktop.innerText(), /自习安排|稍后回复/)
  await page.keyboard.press('Escape')
  await desktop.waitFor({ state: 'hidden' })
  await click('社交消息')
  await letter('我想学日语').click()
  await select(3, 6)
  await click('旋钮选回复')
  await choice('自习安排')
  assert.doesNotMatch(await dialog.innerText(), /桌面专用|读懂报错|帮我理一理/)
  await m.snap('reply')
  await dialog.getByTitle('顺时针旋转').click()
  await choice('稍后回复')
  await dialog.getByTitle('按下旋钮', { exact: true }).click()
  await idle()
  assert.equal(await draft().inputValue(), prefix + later + suffix)
  await click('核对回复')
  await visible(review)
  assert.equal(await review.locator('.social-review').textContent(), prefix + later + suffix)
  await click('取消')
  await letter('加班到十点').click()
  assert.equal(await draft().inputValue(), note)
  await close()
  await m.enable.click()
  await visible(q('.keys button[data-action=continue]:disabled'))
  await b.connect()
  await b.enable.check()
  await page.getByTitle('关闭面板', { exact: true }).click()
  await q('aside').waitFor({ state: 'hidden' })
  console.log('通过 · 聊天和回复的置顶短语分开，虚拟旋钮按下只插入，手动核对的文字与草稿相符，取消未投递')

  const before = await m.read()
  await b.press(8)
  await m.field.fill('sort')
  await m.choice('sort')
  await b.press(0)
  await m.replyFocus()
  assert.equal(await draft().inputValue(), '')
  await draft().dispatchEvent('compositionstart')
  await b.press(9)
  await draft().dispatchEvent('compositionend')
  assert.equal(await dialog.count(), 0)
  await batch(9, 8, 5, 1, 3, 7)
  await choice('自习安排')
  await search.dispatchEvent('compositionstart')
  await b.emit(b.turn(1), b.down(0), b.up(0))
  await batch(8, 9)
  await search.dispatchEvent('compositionend')
  await choice('自习安排')
  await size(720, 550)
  await m.snap('reply-small')
  await b.emit(b.turn(1), b.turn(1))
  await choice('约个时间')
  await m.add('电话里说的事情我记下了。', 'weixin')
  await choice('约个时间')
  await batch(5, 0, 0, 1, 7)
  await idle()
  await caret(meeting.length)
  assert.equal(await draft().inputValue(), meeting)
  await b.press(9)
  await choice('自习安排')
  await b.press(9)
  await idle()
  await caret(meeting.length)
  await click('核对回复')
  await visible(review)
  await batch(1, 2, 3, 4, 5, 6, 7, 8, 9, 0)
  await visible(review)
  assert.equal(await dialog.count(), 0)
  await click('取消')
  assert.equal(await draft().inputValue(), meeting)
  console.log(
    '通过 · 合成 K08 选信、K09 选回复、转动和按下。组字和核对时拦截按键，新信插队与同批多次确认未换信、未重复插入',
  )

  await letter('电话里说的事情').click()
  await draft().focus()
  await b.press(9)
  await choice('自习安排')
  await b.emit(b.turn(-1), b.down(0), b.up(0))
  await idle()
  assert.equal(await draft().inputValue(), thanks)
  await letter('我想学日语').click()
  await draft().focus()
  await b.press(9)
  await choice('自习安排')
  await m.tick(61 * 60000)
  await idle()
  assert.equal(await draft().count(), 0)
  await batch(9, 0)
  assert.equal(await dialog.count(), 0)
  await letter('加班到十点').click()
  assert.equal(await draft().inputValue(), note)
  await close()
  assert.equal(await chat.inputValue(), original)
  const after = await m.read()
  for (const key of ['person', 'room', 'mode', 'lines', 'mapping', 'virtual', 'dial'])
    assert.deepEqual(after[key], before[key])
  assert.ok((await inspect()).letters.every((x) => !x.answer && !x.attempt && x.state === 'pending'))
  await b.writes(1)
  await b.disconnect()
  console.log(
    '通过 · 同一批反转和确认取最后预选。模拟休眠后 QQ 到期自动关闭，其他草稿不变，未调用模型或发送，设备只写握手',
  )
})

// Only local sample letters and synthetic input reports. No OS input or accounts.
import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'
import { boardFixture } from './input-fixture.mjs'
import { suggestionFixture } from './suggestion-fixture.mjs'

await offlineWindow('reply-suggestion', async (ctx) => {
  const { page, q, click, draft, visible, openDemo, inspect, size, close, letter } = ctx
  const {
    m,
    dialog,
    suggestion,
    output,
    original,
    tone,
    method,
    status,
    send,
    review,
    apply,
    idle,
    select,
    caret,
    generate,
    compare,
    undo,
  } = suggestionFixture(ctx)
  const b = await boardFixture(ctx)
  const chat = q('.composer textarea')
  const personal = '只在桌面保留这句话。'
  const prefix = '小禾，'
  const part = '先试试看吧。'
  const suffix = '\n周末一起练习怎么样？'
  const initial = prefix + part + suffix
  const start = prefix.length,
    end = start + part.length
  const ask = '你最想在哪个场景用上日语？'
  const simple = '先从一句日常问候开始吧。'
  const selectPart = () => select(start, end)
  const unchanged = async () => {
    assert.equal(await draft().inputValue(), initial)
    assert.equal(await send.count(), 0)
    assert.equal(await chat.inputValue(), personal)
  }
  await size(1180, 800)
  await chat.fill(personal)
  await click('社交消息')
  await openDemo('QQ 机器人')
  await generate('short')
  await caret(simple.length)
  assert.equal(await draft().inputValue(), simple)
  assert.equal(await dialog.count(), 0)
  await click('撤销采用')
  await caret(0)
  assert.equal(await ctx.btn('撤销采用').count(), 0)
  assert.equal(await draft().inputValue(), '')
  await draft().fill(initial)
  await selectPart()
  await tone.selectOption('ask')
  await click('角色拟稿')
  await visible(review)
  const shown = await review.innerText()
  assert.match(shown, /先问一句/)
  assert.match(shown, /QQ · 本地模拟 · 私聊 · 小禾/)
  assert.doesNotMatch(shown, /周末一起练习|只在桌面保留/)
  await click('取消')
  await caret(start, end)
  await compare()
  await unchanged()
  assert.equal(await method.innerText(), '替换选区')
  assert.equal(await original.textContent(), initial)
  assert.equal(await original.locator('mark').innerText(), part)
  assert.equal(await suggestion.inputValue(), ask)
  assert.equal(await output.textContent(), prefix + ask + suffix)
  assert.equal(await output.locator('mark').textContent(), ask)
  await m.snap('suggestion')
  await suggestion.fill('只改拟稿。')
  await suggestion.press('ArrowLeft')
  await suggestion.press('Enter')
  assert.equal(await output.textContent(), prefix + '只改拟稿\n。' + suffix)
  await click('还原拟稿')
  assert.equal(await suggestion.inputValue(), ask)
  await click('保留原稿')
  await idle()
  await caret(start, end)
  await unchanged()
  console.log('通过 · 空稿直接填入且可撤销，手写内容不进入核对范围；取消、编辑、还原与保留原稿不改变原选区')

  await compare('warm')
  assert.match(await suggestion.inputValue(), /慢慢跟读/)
  const edit = '先听听你喜欢的歌吧。🎵'
  await suggestion.fill(edit)
  await apply.click()
  await idle()
  await caret(start + edit.length)
  assert.equal(await draft().inputValue(), prefix + edit + suffix)
  await undo(start, end)
  await unchanged()
  await compare('short')
  await page.keyboard.press('ArrowRight')
  assert.equal(await method.innerText(), '接在末尾')
  const appended = initial + '\n' + simple
  assert.equal(await output.textContent(), appended)
  await page.keyboard.press('Enter')
  await idle()
  await caret(appended.length)
  assert.equal(await draft().inputValue(), appended)
  await undo(start, end)
  await unchanged()
  await select(start)
  await compare()
  assert.equal(await method.innerText(), '插到光标处')
  assert.equal(await output.textContent(), prefix + simple + part + suffix)
  await page.keyboard.press('Escape')
  await idle()
  await caret(start)
  console.log('通过 · 改写后只替换选区，追加自动换行，撤销恢复原文和原选区，方向键与回车不影响输入框换行')

  await draft().fill('鱼'.repeat(1600))
  await select(1600)
  await compare()
  await visible(status.filter({ hasText: '超出 ' + (simple.length + 1) + ' 字' }))
  assert.ok(await apply.isDisabled())
  await page.keyboard.press('Enter')
  await visible(dialog)
  await click('替换全文')
  await suggestion.fill('  ')
  assert.ok(await apply.isDisabled())
  await suggestion.fill('🐟'.repeat(800))
  assert.equal(await output.textContent(), '🐟'.repeat(800))
  await visible(dialog.getByText('1600 / 1600'))
  await apply.click()
  await idle()
  await caret(1600)
  await click('撤销采用')
  await caret(1600)
  assert.equal(await draft().inputValue(), '鱼'.repeat(1600))
  await draft().fill(initial)
  await openDemo('微信 ClawBot')
  await draft().fill('早点休息。')
  await compare('warm')
  assert.match(await suggestion.inputValue(), /累吧/)
  await click('保留原稿')
  await close()
  console.log('通过 · 合计超限和空白禁用，恰好 1600 可替换，原文无截断，平台间草稿分开')

  await m.device()
  await m.enable.click()
  await visible(q('.keys button[data-action=continue]:enabled'))
  await m.bind(8)
  await click('社交消息')
  await letter('我想学日语').click()
  await selectPart()
  await compare('ask')
  await size(720, 550)
  await visible(dialog.locator('.dial'))
  await m.snap('suggestion-small')
  await dialog.getByTitle('顺时针旋转').click()
  await visible(method.filter({ hasText: '接在末尾' }))
  await dialog.getByTitle('按下旋钮', { exact: true }).click()
  await idle()
  assert.equal(await draft().inputValue(), initial + '\n' + ask)
  await undo(start, end)
  await unchanged()
  await close()
  await m.enable.click()
  await visible(q('.keys button[data-action=continue]:disabled'))
  await b.connect()
  await b.enable.check()
  await page.getByTitle('关闭面板', { exact: true }).click()
  await q('aside').waitFor({ state: 'hidden' })
  await size(1180, 800)
  const before = await m.read()
  await click('社交消息')
  await letter('我想学日语').click()
  await selectPart()
  await compare('ask')
  await suggestion.focus()
  await suggestion.dispatchEvent('compositionstart')
  await b.emit(b.turn(1), b.down(0), b.up(0))
  await suggestion.dispatchEvent('compositionend')
  assert.equal(await method.innerText(), '替换选区')
  await m.add('新来信不会替换当前对照。', 'weixin')
  await b.emit(...[8, 1, 2, 7].flatMap((n) => [b.down(n), b.up(n)]))
  await visible(dialog)
  await b.emit(b.turn(-1), b.down(0), b.up(0), b.down(5), b.up(5))
  await idle()
  await caret(ask.length)
  assert.equal(await draft().inputValue(), ask)
  assert.equal(await send.count(), 0)
  await click('核对回复')
  await visible(send)
  assert.equal(await send.locator('.social-review').textContent(), ask)
  await click('取消')
  assert.equal(await draft().inputValue(), ask)
  await visible(ctx.btn('撤销采用'))
  await draft().fill('手写的后续内容')
  assert.equal(await ctx.btn('撤销采用').count(), 0)
  await letter('加班到十点').click()
  assert.equal(await draft().inputValue(), '早点休息。')
  await close()
  assert.equal(await chat.inputValue(), personal)
  assert.ok((await inspect()).letters.every((l) => l.state === 'pending' && !l.attempt && !l.answer))
  const after = await m.read()
  for (const k of ['person', 'room', 'mode', 'lines', 'mapping', 'virtual', 'dial'])
    assert.deepEqual(after[k], before[k])
  await b.writes(1)
  await b.disconnect()
  console.log(
    '通过 · 小窗虚拟旋钮、合成转动连按、组字与新信插队；仅改当前草稿，核对取消无外发，设备只写握手',
  )
})

await import('./verify-mail-drafts.mjs')

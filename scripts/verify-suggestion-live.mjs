import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'
import { boardFixture } from './input-fixture.mjs'
import { mailControlFit, mailSizes } from './mail-fixture.mjs'
import { suggestionFixture } from './suggestion-fixture.mjs'

await offlineWindow('suggestion-fit', async (ctx) => {
  const { page, q, visible, click, openDemo, draft, inspect, size, close } = ctx
  const { m, dialog, method, status, suggestion, original, output, apply, compare, select, idle, caret } =
    suggestionFixture(ctx)
  const b = await boardFixture(ctx, { revD: true })
  await m.device()
  await m.enable.click()
  await visible(q('.keys button[data-action=continue]:enabled'))
  await b.connect()
  await b.enable.check()
  await page.getByTitle('关闭面板', { exact: true }).click()
  await click('社交消息')
  await openDemo('Telegram Bot')
  const intro = '代码前面的说明\n' + '明天一起看一下吧。\n'.repeat(97)
  const long = intro + '占位' + 'Q'.repeat(1598 - intro.length)
  await draft().fill(long)
  await select(intro.length, intro.length + 2)
  await compare('short')
  assert.match(await suggestion.inputValue(), /a - b/)
  const newText = '写在末尾的标记'
  const huge = 'A'.repeat(20000 - newText.length) + newText
  await suggestion.fill(huge)
  await visible(status.filter({ hasText: '超出 19998 字' }))
  assert.ok((await output.textContent()).includes(newText))
  assert.ok(await apply.isDisabled())
  let frames = 0,
    hits = 0
  async function fit(label, scope = dialog) {
    for (const [w, h] of mailSizes) {
      await size(w, h)
      if (scope !== dialog) await scope.scrollIntoViewIfNeeded()
      const result = await mailControlFit(scope)
      assert.deepEqual(
        result.problems,
        [],
        label + ' ' + w + '×' + h + ' ' + JSON.stringify(result.problems),
      )
      frames++
      hits += result.hits
    }
  }
  await fit('两万字与超长英文')
  await click('还原拟稿')
  await suggestion.fill('收到')
  await visible(dialog.getByText('1600 / 1600'))
  await fit('选区正好满额')
  for (const host of [original, output]) {
    assert.ok(
      await host.evaluate((el) => {
        const r = el.getBoundingClientRect(),
          t = el.querySelector('mark').getBoundingClientRect()
        return t.top >= r.top && t.bottom <= r.bottom
      }),
      '长稿标记应可见',
    )
  }
  const reports = []
  for (let i = 0; i < 346; i++) {
    const row = b.turn(1)
    reports.push(row)
    if (i % 4 === 0) reports.push(row)
  }
  await b.emit(...reports)
  await visible(method.filter({ hasText: '接在末尾' }))
  await b.press(0)
  assert.ok(await apply.isDisabled())
  assert.equal(await draft().inputValue(), long)
  await click('替换全文')
  await suggestion.fill(long)
  await apply.click()
  await idle()
  await caret(1600)
  await fit('含撤销的回复操作栏', q('.reply-actions'))
  await click('撤销采用')
  await caret(intro.length, intro.length + 2)
  assert.equal(await draft().inputValue(), long)
  await draft().fill(' \n ')
  await select(3)
  await compare('natural')
  assert.equal(await original.textContent(), ' \n ')
  await click('保留原稿')
  await idle()
  assert.equal(await draft().inputValue(), ' \n ')
  await close()
  assert.ok((await inspect()).letters.every((l) => l.state === 'pending' && !l.attempt && !l.answer))
  await b.disconnect()
  console.log(
    '通过 · ' +
      frames +
      ' 组尺寸与状态、' +
      hits +
      ' 个可点击控件，长文选区可见，2 万字全量预览，重复报文、相同内容撤销与纯空白保留',
  )
})

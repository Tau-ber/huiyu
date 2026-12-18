// Full phrase book, longest legal inputs, narrow windows and a burst of
// board reports. The background host rejects any outbound network request.
import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'
import { boardFixture } from './input-fixture.mjs'
import { mailControlFit, mailFixture, mailSizes } from './mail-fixture.mjs'

await offlineWindow('reply-live', async (ctx) => {
  const { page, q, visible, click, draft, inspect, close, size, ipc } = ctx
  const b = await boardFixture(ctx, { revD: true })
  const m = mailFixture(ctx)
  await m.device()
  await m.enable.click()
  await visible(q('.keys button[data-action=continue]:enabled'))
  await q('.su7-device summary').click()
  await page.getByLabel('K03 映射', { exact: true }).selectOption('phrases')
  await visible(q('.keys button[data-action=phrases]'))
  await q('.su7-device summary').click()
  await b.connect()
  await b.enable.check()
  await page.getByTitle('关闭面板', { exact: true }).click()
  const state = await m.read()
  const beginning = '确认参加周末的读书会。'
  const end = '末尾回执'
  const long = beginning.padEnd(1600 - end.length, 'A') + end
  const total = await page.evaluate(
    async ({ long, person }) => {
      let result
      for (let i = 0; i < 60; i++) {
        result = await window.companion.run({
          op: 'phrases',
          scope: 'reply',
          action: 'save',
          person,
          title: i === 59 ? '标题'.repeat(14) : '读书会 ' + (i + 1),
          text: i === 59 ? long : '第 ' + (i + 1) + ' 个时间段。\n等你确认。',
          pinned: i === 59,
        })
        if (result.error) throw Error(result.error)
      }
      return result.phrases.length
    },
    { long, person: state.person },
  )
  assert.equal(total, 60)
  await ipc({ op: 'demo', platform: 'qq' })
  await m.add('周日来参加读书会吗？', 'qq', '小唐', true)
  await click('社交消息')
  await m.opened('周日来参加读书会')
  const root = q('dialog[aria-label="旋钮选回复"][open]')
  const field = root.getByRole('combobox')
  const current = root.locator('[aria-selected=true]')
  let frames = 0,
    hits = 0
  async function fit(label, scope = root) {
    for (const [w, h] of mailSizes) {
      await size(w, h)
      if (scope !== root) await scope.scrollIntoViewIfNeeded()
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
  await fit('回复工具栏', q('.reply-tools'))
  await draft().focus()
  await b.press(3)
  await visible(current)
  assert.equal(await root.locator('[role=option]').count(), 65)
  assert.equal(await root.locator('mark').textContent(), long)
  await fit('满库及长正文')
  await field.fill('读书会 末尾回执')
  await visible(current)
  assert.equal(await root.locator('[role=option]').count(), 1)
  await fit('正文末尾搜索')
  await field.fill('不存在的关键词')
  await visible(root.getByText(/没有匹配项/))
  await fit('搜索空结果')
  await field.fill('')
  await visible(current)
  const reports = []
  for (let i = 0; i < 1041; i++) {
    // 35 counter-clockwise, then 1006 clockwise. Net 971 mod 65 = 61.
    const row = b.turn(i < 35 ? -1 : 1)
    reports.push(row)
    if (i % 4 === 0) reports.push(row)
  }
  await b.emit(...reports)
  await visible(current.filter({ hasText: '约个时间' }))
  await fit('快速转到列表底部')
  await b.emit(b.turn(-1), b.turn(-1))
  await visible(current.filter({ hasText: '读书会 1' }))
  await fit('长列表倒数第六项')
  await b.press(3)
  await m.replyFocus()
  await draft().fill('鱼'.repeat(1599))
  await b.press(3)
  await visible(root.getByText(/插入后超过/))
  await fit('超出字数')
  await b.emit(b.down(0), b.up(0), b.down(5), b.up(5))
  assert.equal(await draft().inputValue(), '鱼'.repeat(1599))
  await field.press('Escape')
  await m.replyFocus()
  await draft().evaluate((el) => el.setSelectionRange(0, el.value.length))
  await b.press(3)
  await visible(root.locator('mark'))
  await fit('选区替换')
  await b.press(0)
  await m.replyFocus()
  assert.equal(await draft().inputValue(), long)
  await draft().press('ControlOrMeta+z')
  assert.deepEqual(await draft().evaluate((el) => [el.value, el.selectionStart, el.selectionEnd]), [
    '鱼'.repeat(1599),
    0,
    1599,
  ])
  await close()
  await b.writes(1)
  assert.ok((await inspect()).letters.every((m) => m.state === 'pending' && !m.working && !m.attempt))
  assert.deepEqual((await m.read()).lines, state.lines)
  console.log(
    '通过 · 60 条常用回复加 5 条内置回复，1600 字末尾搜索、替换和撤销，1041 格旋转夹 261 帧重复，未发送或写入设备',
  )
  console.log(
    '通过 · ' +
      mailSizes.length +
      ' 种尺寸 × 8 种状态，' +
      frames +
      ' 帧共 ' +
      hits +
      ' 个可操作控件中心命中',
  )
})

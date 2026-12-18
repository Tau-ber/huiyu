// The test page and both conversations are local. Exercise the trial while
// unrelated work finishes behind it, and measure all controls at each size.
import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'
import { controls, database, left, right, expected, words, values } from './mix-fixture.mjs'
import { practiceControls } from './practice-fixture.mjs'

const sizes = [
  [720, 550],
  [720, 575],
  [720, 600],
  [720, 640],
  [720, 650],
  [720, 671],
  [720, 672],
  [720, 673],
  [734, 675],
  [744, 708],
  [778, 709],
  [779, 710],
  [800, 600],
  [800, 800],
  [1024, 768],
  [1440, 900],
]

// Reproduce the short walkthrough on a blank profile. Both dial scopes
// must be testable before a name or any mapping has been committed.
await offlineWindow('mix-quickstart', async (ctx) => {
  const { size, q } = ctx
  const c = controls(ctx)
  const t = practiceControls(ctx)
  const book = await c.book()
  const state = await c.state()
  assert.equal(book.items.length, 0)
  assert.equal(state.virtual, false)
  await size(1024, 768)
  await c.draft().fill(words)
  await database(ctx, async (_, version) => {
    const at = version()
    await c.panel()
    await c.list()
    await c.press('从编程新建')
    await c.input().fill('代码复查')
    await t.enter()
    assert.equal(await t.root.locator('.practice-head strong').textContent(), '代码复查')
    await t.key('3')
    assert.equal(await t.badge(), 'K03 · 快速提问')
    await t.key('ArrowRight')
    assert.equal(await t.room(), '周末计划')
    assert.equal(await t.candidate(), '读书笔记')
    await t.fit('quickstart')
    await t.key('0')
    assert.equal(await t.room(), '读书笔记')
    await t.key('1')
    await t.key('1')
    assert.match(await t.msg(), /不会排队/)
    assert.equal(await t.busy(), '模拟回复中')
    await t.key('2')
    assert.equal(await t.busy(), '已停止')
    await t.leave('返回编辑器')
    await c.bind(9, '选择角色')
    await t.enter()
    await t.key('ArrowRight')
    assert.equal(await t.candidate(), '澄海')
    assert.equal(await t.person(), '白龙星遥')
    await t.fit('quick-role')
    await t.key('Escape')
    assert.equal(await t.person(), '白龙星遥')
    await t.leave('Escape')
    const dial = q('.copy-pad strong').last()
    assert.equal(await dial.textContent(), '选择角色')
    assert.equal(await c.input().inputValue(), '代码复查')
    await c.press('撤销')
    assert.equal(await dial.textContent(), '选择会话')
    await c.press('取消')
    await c.press('放弃新方案')
    await c.title('我的方案')
    await c.esc()
    await c.closed()
    assert.equal(await c.draft().inputValue(), words)
    assert.deepEqual(await c.book(), book)
    assert.deepEqual(await c.state(), state)
    assert.equal(version(), at)
  })
  console.log(
    '通过 · 空库按指南试用「代码复查」，K03、继续、停止、两个旋钮范围、两次 Esc 与撤销均符合预期，草稿保留，零写入',
  )
})

await offlineWindow('mix-practicelive', async (ctx) => {
  const { q, visible, size, ipc } = ctx
  const c = controls(ctx)
  const t = practiceControls(ctx)
  const original = await c.seed()
  const start = await c.state()
  let frames = 0,
    targets = 0
  const inspect = async (label, shot) => {
    for (const [w, h] of sizes) {
      await size(w, h)
      try {
        targets += await t.fit(w === 720 && h === 550 ? shot : undefined)
      } catch (error) {
        throw new Error(label + ' ' + w + ' × ' + h + ' ' + error.message)
      }
      frames++
    }
  }
  await c.list()
  await c.compare()
  await c.mix()
  await c.take(2, 'B').click()
  const result = expected(4)
  const name = 'W'.repeat(24)
  await c.input().fill(name)
  await t.enter()
  assert.deepEqual(await t.map(), values(result))
  await inspect('长名称')
  await t.key('1')
  await inspect('继续')
  await t.key('9')
  await inspect('进行中打开常用语', 'long')
  await t.key('ArrowDown')
  assert.equal(await t.selected(), '拆成三个步骤')
  await t.key('0')
  assert.equal(await t.card(), '拆成三个步骤')
  await inspect('保留常用语')
  assert.equal(await t.busy(), '模拟回复中')
  const incoming = await c.send({
    op: 'send',
    service: 'demo',
    room: start.room,
    text: '本地模拟。给我一个今晚能完成的小任务。',
  })
  assert.ok(incoming.sent)
  assert.equal(incoming.state.lines.at(-1).status, 'stream')
  await t.key('2')
  assert.equal(await t.busy(), '已停止')
  for (const platform of ['qq', 'weixin', 'telegram']) await ipc({ op: 'demo', platform })
  const mail = await ipc({ op: 'example', platform: 'qq', actor: '阿远', text: '模拟消息，晚点再聊。' })
  assert.equal(mail.inbox.letters.length, 4)
  await visible(q('.mail-notice').filter({ hasText: '4 条社交消息待回复' }))
  await visible(q('.theirs[data-status=done]'))
  const done = await c.state()
  assert.equal(done.lines.length, start.lines.length + 2)
  assert.equal(done.lines.at(-1).status, 'done')
  assert.deepEqual(await c.book(), original)
  assert.equal(await c.draft().inputValue(), words)
  await t.inside()
  assert.equal(await t.busy(), '已停止')
  await inspect('后台完成')
  await t.key('3')
  assert.equal(await t.card(), '拆成三个步骤')
  await inspect('快速提问')
  await t.key('ArrowDown')
  assert.equal(await t.candidate(), '澄海')
  await inspect('预选角色')
  await t.key('0')
  await t.key('7')
  assert.equal(await t.room(), '接口设计')
  await inspect('跨模式')
  await t.leave()
  await c.board(result)
  assert.equal(await c.input().inputValue(), name)
  await c.press('撤销')
  await c.board(left)
  await c.press('重做')
  await c.board(result)
  await database(ctx, async (_, version) => {
    const v = version()
    const invalid = 'W'.repeat(50)
    await c.input().fill(invalid)
    await t.enter()
    await inspect('待修改名称')
    assert.equal(await t.busy(), '空闲')
    await t.leave()
    assert.equal(await c.input().inputValue(), invalid)
    await c.input().fill(name)
    await c.review(left, right, result)
    await size(720, 550)
    const scroll = q('.copy-review')
    const top = await scroll.evaluate((el) => {
      el.scrollTop = el.scrollHeight
      return el.scrollTop
    })
    assert.ok(top > 0)
    await t.enter()
    await t.key('1')
    await t.key('9')
    await t.key('Escape')
    await t.press('结束模拟')
    assert.equal(await t.busy(), '模拟完成')
    await inspect('核对页试按')
    await size(720, 550)
    await t.leave('返回编辑器')
    assert.equal(await scroll.evaluate((el) => el.scrollTop), top)
    assert.equal(version(), v)
  })
  const renamed = await c.change({ action: 'rename', id: original.items[0].id, name: '白天办公更新' })
  await c.press('保存方案')
  await visible(c.button('刷新方案'))
  await c.press('刷新方案')
  await visible(q('.mix-table th').filter({ hasText: '白天办公更新' }))
  await c.press('返回编辑')
  await c.board(result)
  assert.equal(await c.input().inputValue(), name)
  await c.press('取消')
  await c.press('放弃组合')
  await c.esc()
  await c.esc()
  await c.closed()
  assert.deepEqual(await c.book(), renamed)
  assert.deepEqual(await c.state(), done)
  assert.equal(await c.draft().inputValue(), words)
  assert.equal(frames, sizes.length * 10)
  console.log(
    '通过 · 试按时收到三平台共 4 条模拟来信，停止示例不影响后台回复。保留未保存的名称、选择、撤销和重做，冲突时拒绝保存。' +
      sizes.length +
      ' 种尺寸 × 10 个状态，' +
      frames +
      ' 帧共 ' +
      targets +
      ' 个控件可操作',
  )
})

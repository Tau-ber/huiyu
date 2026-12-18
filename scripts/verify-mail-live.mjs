// Resize and exercise the real client with a full local inbox. All connections
// are built-in simulations. No timers or messages in the user's profile.
import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'
import { mailFixture } from './mail-fixture.mjs'

const sizes = [
  [720, 550],
  [720, 600],
  [720, 640],
  [720, 675],
  [720, 691],
  [720, 692],
  [720, 693],
  [720, 800],
  [760, 560],
  [800, 600],
  [829, 650],
  [830, 690],
  [831, 650],
  [900, 710],
  [1024, 768],
  [1440, 900],
]
let frames = 0,
  hits = 0
async function inspect(ctx, m, label, image, header = false) {
  for (const [w, h] of sizes) {
    await ctx.size(w, h)
    const scope = header ? m.reader.locator(':scope > .row.spread').first() : m.root
    const result = await scope.evaluate(async (host) => {
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
      const problems = []
      let hits = 0
      const outer = host.getBoundingClientRect()
      if (outer.x < 0 || outer.y < 0 || outer.right > innerWidth + 1 || outer.bottom > innerHeight + 1)
        problems.push('窗口越界')
      for (const e of [host, ...host.querySelectorAll('*')]) {
        if (!(e instanceof HTMLElement) || !e.clientWidth || e.matches('option,.clip,input')) continue
        const scrollable = e.matches('.mail-dial-list,.mail-dial-text')
        if (e.scrollWidth > e.clientWidth + 2 || (!scrollable && e.scrollHeight > e.clientHeight + 2))
          problems.push([
            e.className || e.tagName,
            e.scrollWidth,
            e.clientWidth,
            e.scrollHeight,
            e.clientHeight,
          ])
      }
      for (const e of host.querySelectorAll('button:enabled,select:enabled,input:enabled')) {
        if (e.matches('[role=option]:not([aria-selected=true])')) continue
        const r = e.getBoundingClientRect()
        if (!e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)))
          problems.push(['遮挡', e.textContent.slice(0, 20)])
        else hits++
      }
      return { problems, hits }
    })
    if (result.problems.length) await m.snap('resize-problem')
    assert.deepEqual(result.problems, [], label + ' ' + w + '×' + h + ' ' + JSON.stringify(result.problems))
    frames++
    hits += result.hits
    if (w === 720 && h === 550 && image) await m.snap(image)
  }
}

await offlineWindow('mail-live', async (ctx) => {
  const { click, page, q, visible, ipc, inspect: read, close, draft, openDemo } = ctx
  const m = mailFixture(ctx)
  const state = await m.read()
  await m.device()
  await m.enable.click()
  await visible(q('.keys button[data-action=continue]:enabled'))
  await m.bind()
  await m.key.click()
  await visible(m.root.getByText('暂无待办来信'))
  await inspect(ctx, m, '空收件箱')
  await click('打开社交消息')
  await m.idle()
  await openDemo('微信 ClawBot')
  await draft().fill('只留在微信的草稿')
  const telegram = await ipc({ op: 'demo', platform: 'telegram' })
  for (let i = 0; i < 10; i++) {
    const id =
      i === 0
        ? telegram.inbox.letters[0].id
        : (await m.add('这周还有第' + i + '组笔记吗？', 'telegram', '小唐')).id
    await m.unknown(id, '模拟未确认内容 ' + i)
  }
  await ipc({ op: 'demo', platform: 'qq' })
  // Give the first deadline a distinct time even if IPC calls share a millisecond.
  await m.tick(12000)
  for (let i = 1; i < 48; i++)
    await m.add('周六一起去第 ' + i + ' 场分享会吗？', 'qq', i % 2 ? '小唐' : '阿远', i % 3 === 0)
  const text = '周五需要校对的资料放这里。\n' + 'X'.repeat(8150)
  const tail = '最后一句约定'
  const long = text.padEnd(8192 - tail.length, '鱼') + tail
  const selected = await m.add(long, 'qq', '阿远', true)
  assert.equal(selected.text.length, 8192)
  await ctx.waitCount(60)
  await close()
  await m.key.click()
  await m.count(60)
  await m.choice('第9组')
  await m.items.filter({ hasText: '加班到十点' }).click()
  await m.choice('加班到十点')
  await m.tick(51 * 60 * 1000)
  await visible(m.tag('即将到期').filter({ hasText: '49' }))
  await m.choice('加班到十点')
  assert.equal(await m.current.getAttribute('id'), 'mail-option-59')
  await m.list.press('Home')
  await m.choice('我想学日语')
  await m.field.fill(tail)
  await m.count(1)
  assert.equal(await m.root.locator('.mail-dial-text p').textContent(), long)
  const textArea = m.root.locator('.mail-dial-text')
  await textArea.evaluate((e) => {
    e.scrollTop = e.scrollHeight
  })
  assert.ok(await textArea.evaluate((e) => e.scrollTop > 0))
  await inspect(ctx, m, '搜索长信')
  await m.field.fill('')
  await m.count(60)
  await m.list.press('End')
  await m.choice('加班到十点')
  assert.equal(await textArea.evaluate((e) => e.scrollTop), 0)
  await m.list.press('ArrowDown')
  await m.choice('我想学日语')
  await m.list.press('ArrowDown')
  await m.choice('周六一起')
  await m.current.evaluate((e) => e.focus())
  await inspect(ctx, m, '临期满箱', 'small')
  await m.tag('待核实').click()
  await m.count(10)
  await inspect(ctx, m, '待核实', 'receipt')
  await m.field.fill('模拟未确认内容')
  await visible(m.root.getByText('没有符合条件的来信'))
  await inspect(ctx, m, '无匹配')
  await click('重置选信条件')
  await m.count(60)
  await m.field.fill(tail)
  await m.count(1)
  await click('打开来信')
  await m.replyFocus()
  await draft().fill('只留在群聊的草稿')
  assert.equal(await q('.bot-bubble').textContent(), long)
  await inspect(ctx, m, '满箱标题', 'full', true)
  await m.enter()
  await m.choice(tail)
  await m.tag('有草稿').click()
  await m.count(2)
  await inspect(ctx, m, '双草稿')
  await m.tick(10 * 60 * 1000)
  await m.count(1)
  await visible(m.root.getByRole('alert'))
  assert.ok(await ctx.btn('打开来信').isDisabled())
  assert.equal(await m.current.count(), 0)
  await m.field.press('Enter')
  await inspect(ctx, m, '到期后重选', 'expired')
  await m.field.press('ArrowUp')
  await m.choice('加班到十点')
  await m.field.press('Enter')
  await m.replyFocus()
  assert.equal(await draft().inputValue(), '只留在微信的草稿')
  await close()
  await m.enable.click()
  await visible(q('.keys button[data-action=continue]:disabled'))
  await page.getByTitle('关闭面板', { exact: true }).click()
  await click('社交消息')
  await m.enter()
  await m.count(11)
  await inspect(ctx, m, '关闭虚拟设备')
  await m.escape()
  await close()
  const box = await read()
  assert.equal(box.letters.filter((x) => x.expired).length, 49)
  assert.equal(box.letters.filter((x) => x.state === 'unknown').length, 10)
  assert.equal(box.letters.filter((x) => x.state === 'sent' || x.working).length, 0)
  const after = await m.read()
  for (const k of ['room', 'lines', 'person', 'mode', 'dial', 'virtual'])
    assert.deepEqual(state[k], after[k])
  console.log(
    '通过 · 60 封满箱、49 封临期、10 封待核实和两份草稿，8,192 字长信全文与尾部搜索，休眠到期不自动替补',
  )
  console.log(
    '通过 · ' +
      sizes.length +
      ' 种尺寸 × ' +
      frames / sizes.length +
      ' 个选信及收件箱状态，' +
      frames +
      ' 帧共 ' +
      hits +
      ' 个控件中心可操作',
  )
})

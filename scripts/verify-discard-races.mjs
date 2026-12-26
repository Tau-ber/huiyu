// Run in the isolated desktop host with synthetic letters and the real inbox handler.
import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'
import { inboxReadGate, mailFixture, mailControlFit, mailSizes } from './mail-fixture.mjs'

async function setup(ctx) {
  const { q, ipc, click, visible, btn, letter, draft } = ctx
  const m = mailFixture(ctx)
  const wx = (await ipc({ op: 'demo', platform: 'weixin' })).inbox.letters[0]
  const qq = (await ipc({ op: 'demo', platform: 'qq' })).inbox.letters[0]
  const g = await inboxReadGate(ctx)
  const panel = q('dialog[aria-label="删除这条来信？"]')
  const summary = panel.locator('.clear-preview > div')
  const hidden = () => panel.waitFor({ state: 'hidden' })
  const count = async (op = 'discard') => (await g.ops()).filter((item) => item === op).length
  const open = async () => {
    await click('社交消息')
    await letter(wx.text).click()
    await draft().fill('另一封信的草稿')
    await letter(qq.text).click()
    await m.opened(qq.text)
  }
  const preview = async (row = qq) => {
    await q('button[title="删除来信"]').click()
    await visible(btn('确认删除'))
    assert.equal(await summary.count(), 1)
    const text = await summary.innerText()
    assert.ok(text.includes(row.author) && text.includes(row.text))
    assert.match(text, /QQ/)
    return text
  }
  const stale = async (calls = 0) => {
    await visible(panel.getByRole('alert'))
    assert.equal(await btn('确认删除').count(), 0)
    await click('返回收件箱')
    await hidden()
    assert.equal(await count(), calls)
  }
  const twice = () =>
    btn('确认删除').evaluate((el) => {
      el.click()
      el.click()
    })
  return { m, qq, wx, g, panel, hidden, count, open, preview, stale, twice }
}

await offlineWindow('discard-draft', async (ctx) => {
  const { page, q, click, btn, visible, inspect, draft } = ctx
  const { g, open, preview, stale, count, twice, hidden } = await setup(ctx)
  await open()
  const before = await inspect()
  await draft().fill('原稿')
  assert.match(await preview(), /未发送草稿 · 原稿/)
  await g.gate()
  const reads = await count('read')
  await twice()
  await g.held()
  assert.equal(await count('read'), reads + 1)
  // Simulate a delayed editor input underneath the modal, including whitespace.
  const write = (value) =>
    q('textarea[aria-label="回复内容"]').evaluate((el, value) => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, value)
      el.dispatchEvent(new Event('input', { bubbles: true }))
    }, value)
  await write('原稿 ')
  await visible(btn('返回收件箱'))
  await write('原稿')
  await g.release()
  await stale()
  assert.equal(await draft().inputValue(), '原稿')
  await preview()
  await g.gate('error')
  await click('确认删除')
  await stale()
  await preview()
  await g.gate()
  await click('确认删除')
  await g.held()
  await page.keyboard.press('Escape')
  await hidden()
  await draft().fill('第二版')
  assert.match(await preview(), /第二版/)
  await g.release()
  await visible(btn('确认删除'))
  await click('取消')
  assert.equal(await draft().inputValue(), '第二版')
  assert.equal(await count(), 0)
  assert.deepEqual(await inspect(), before)
  assert.equal(await g.restore(), 2)
  console.log('通过 · 读中草稿改动再恢复、双击复读、读取失败、取消重开后旧结果迟到，均未删除')
})

for (const fault of ['replace', 'platform', 'outcome'])
  await offlineWindow('discard-' + fault, async (ctx) => {
    const { g, open, qq, preview, count, m, stale } = await setup(ctx)
    if (fault === 'outcome') {
      await m.unknown(qq.id, '模拟未收到回执')
      await ctx.ipc({ op: 'reviewReply', id: qq.id, checked: true, outcome: 'seen' })
    }
    await open()
    const before = await ctx.inspect()
    const summary = await preview()
    if (fault === 'outcome') assert.match(summary, /本机核实 · 看到回复/)
    // Only the snapshot returned by the verification read is altered.
    await g.gate(
      fault === 'replace'
        ? 'replace'
        : fault === 'platform'
          ? { moveToWeixin: qq.id }
          : { changeOutcome: qq.id },
    )
    await ctx.click('确认删除')
    if (fault === 'outcome') await stale()
    else await ctx.visible(ctx.btn('重新核对来信'))
    assert.equal(await count(), 0)
    assert.deepEqual(await ctx.inspect(), before)
    await g.restore()
    console.log('通过 · 单次模拟快照不一致，核对拦截且原箱不变 · ' + fault)
  })

await offlineWindow('discard-unknown', async (ctx) => {
  const { inspect, click, ipc, letter, visible } = ctx
  const { m, g, open, qq, preview, stale, panel, count, hidden } = await setup(ctx)
  const group = await m.add('群内要带什么？', 'qq', '小唐', true)
  await m.unknown(group.id, '会带一本书')
  await m.unknown(qq.id, '另一条尝试')
  await open()
  await letter(group.text).click()
  const text = await preview(group)
  assert.ok(text.includes(group.peer) && text.includes('群聊') && text.includes('尝试发送 · 会带一本书'))
  assert.doesNotMatch(text, /另一条尝试/)
  await visible(panel.getByText(/这条回复仍待核实/))
  const before = await inspect()
  await click('确认删除')
  await hidden()
  assert.deepEqual(await inspect(), {
    ...before,
    version: before.version + 1,
    letters: before.letters.filter((l) => l.id !== group.id),
  })
  await letter(qq.text).click()
  await preview()
  const reviewed = (await ipc({ op: 'reviewReply', id: qq.id, checked: true, outcome: 'seen' })).inbox
  await stale(1)
  assert.deepEqual(await inspect(), reviewed)
  assert.match(await preview(), /看到回复/)
  const dropped = (await ipc({ op: 'demoDrop', platform: 'qq' })).inbox
  await stale(1)
  assert.deepEqual(await inspect(), dropped)
  await preview()
  const again = (await ipc({ op: 'demo', platform: 'qq', replaceIds: [qq.id + '/seen'] })).inbox
  await hidden()
  assert.equal(again.letters[0].text, qq.text)
  assert.notEqual(again.letters[0].id, qq.id)
  assert.deepEqual(await inspect(), again)
  assert.equal(await count(), 1)
  await g.restore()
  console.log('通过 · 群聊待核实对象、尝试与警告相符，可单删。核实变化、断线和同文重连不沿用旧确认')
})

await offlineWindow('discard-version', async (ctx) => {
  const { open, g, preview, stale, panel, qq, count } = await setup(ctx)
  await open()
  await preview()
  await g.gate('discardRequest')
  await ctx.click('确认删除')
  await g.held()
  await ctx.page.keyboard.press('Escape')
  assert.ok(await panel.isVisible())
  const dropped = (await ctx.ipc({ op: 'demoDrop', platform: 'qq' })).inbox
  await g.release()
  await stale(1)
  assert.deepEqual(await ctx.inspect(), dropped)
  await preview()
  await ctx.click('确认删除')
  await ctx.waitCount(1)
  assert.equal(await count(), 2)
  assert.ok(!(await ctx.inspect()).letters.some((l) => l.id === qq.id))
  assert.equal(await g.restore(), 1)
  console.log('通过 · 复读后断线，主进程拒绝已提交的旧请求且不重试，重新核对后可删除失效来信')
})

await offlineWindow('discard-late', async (ctx) => {
  const { click, letter, inspect, draft, visible } = ctx
  const { m, wx, qq, g, open, preview, twice, count } = await setup(ctx)
  await open()
  await draft().fill('明确删除的草稿')
  await preview()
  const extra = await m.add('不在预览中的新信')
  await visible(letter(extra.text))
  const before = await inspect()
  await g.gate('discardResult')
  await twice()
  await g.held()
  await ctx.waitCount(2)
  await letter(extra.text).click()
  await m.opened(extra.text)
  await draft().fill('新信手写内容')
  await g.release()
  await m.opened(extra.text)
  assert.equal(await draft().inputValue(), '新信手写内容')
  await letter(wx.text).click()
  assert.equal(await draft().inputValue(), '另一封信的草稿')
  assert.equal(await count(), 1)
  assert.deepEqual(await inspect(), {
    ...before,
    version: before.version + 1,
    letters: before.letters.filter((l) => l.id !== qq.id),
  })
  assert.equal(await g.restore(), 1)
  console.log('通过 · 连击只删指定一封，迟到回包不打断新信，另一平台与新信草稿完整')
})

await offlineWindow('discard-anchor', async (ctx) => {
  const { page, click, waitCount, letter, visible } = ctx
  const { g, open, preview, wx } = await setup(ctx)
  const search = page.getByLabel('搜索社交消息')
  const status = page.getByLabel('筛选状态')
  await open()
  await click('只看此会话')
  await waitCount(1)
  await preview()
  await g.gate('discardResult')
  await click('确认删除')
  await g.held()
  await waitCount(0)
  await search.fill(wx.text)
  await status.selectOption('draft')
  await g.release()
  await visible(letter(wx.text))
  assert.equal(await search.inputValue(), wx.text)
  assert.equal(await status.inputValue(), 'draft')
  assert.equal(await g.restore(), 1)
  console.log('通过 · 删除会话锚点后只解除该会话限制，等待回包时更新的搜索和草稿筛选原样保留')
})

await offlineWindow('discard-fit', async (ctx) => {
  const { click, visible, letter, draft, ipc } = ctx
  const { g, open, m, panel, preview, stale, hidden } = await setup(ctx)
  const long = await m.add('合成群消息'.repeat(1600), 'qq', '小唐', true)
  await open()
  await letter(long.text).click()
  await draft().fill('未发的长草稿'.repeat(240))
  const check = async (name) => {
    for (const [w, h] of mailSizes) {
      await ctx.size(w, h)
      const { problems, hits } = await mailControlFit(panel)
      assert.deepEqual(problems, [], name + ' ' + w + '×' + h + ' ' + JSON.stringify(problems))
      assert.ok(hits >= 2)
    }
  }
  await preview(long)
  await check('长草稿')
  await click('取消')
  await hidden()
  await m.unknown(long.id, '合成尝试'.repeat(360))
  await visible(ctx.q('.letter-view .letter-check'))
  await preview(long)
  await check('待核实')
  await ipc({ op: 'reviewReply', id: long.id, checked: true, outcome: 'missing' })
  await visible(panel.getByRole('alert'))
  await check('确认失效')
  await stale()
  await g.restore()
  console.log(
    '通过 · 长群消息、长草稿、待核实与失效提示，' + mailSizes.length + ' 种窗口各 3 组，无越界或按钮遮挡',
  )
})

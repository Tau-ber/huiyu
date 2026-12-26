// Exercise the real inbox and cleanup handler in an isolated, offline Electron host.
import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'
import { inboxReadGate, mailFixture } from './mail-fixture.mjs'

async function setup(ctx) {
  const { q, ipc, click, draft, visible, btn } = ctx
  const m = mailFixture(ctx)
  const wx = (await ipc({ op: 'demo', platform: 'weixin' })).inbox.letters[0]
  const qq = (await ipc({ op: 'demo', platform: 'qq' })).inbox.letters[0]
  await m.unknown(qq.id, '先学几句简单问候。')
  await ipc({ op: 'reviewReply', id: qq.id, checked: true, outcome: 'seen' })
  const gate = await inboxReadGate(ctx)
  const panel = q('dialog[aria-label="清理已处理的来信？"]')
  const rows = panel.locator('.clear-preview > div')
  const open = async () => {
    await click('社交消息')
    await m.opened(wx.text)
    await draft().fill('微信手写草稿')
  }
  const preview = async (...letters) => {
    await q('.clear-done').click()
    await visible(btn('确认清理'))
    assert.equal(await rows.count(), letters.length)
    for (const item of letters) {
      const row = rows.filter({ hasText: item.text })
      assert.equal(await row.count(), 1)
      assert.equal(await row.locator('p').first().innerText(), item.text)
      const label = { qq: 'QQ', weixin: '微信', telegram: 'Telegram' }[item.platform]
      assert.equal(await row.locator('strong').innerText(), label + ' · ' + item.author)
    }
  }
  const requests = async (op) => (await gate.ops()).filter((x) => x === op).length
  const invalid = async () => {
    await visible(panel.getByRole('alert'))
    assert.equal(await btn('确认清理').count(), 0)
    assert.equal(await requests('clearDone'), 0)
    await click('返回收件箱')
    await panel.waitFor({ state: 'hidden' })
    assert.equal(await draft().inputValue(), '微信手写草稿')
  }
  return { m, qq, wx, gate, panel, rows, open, preview, invalid, requests }
}

// The hub uses independent local IDs. Change one reply to a read only.
for (const fault of ['platform', 'outcome'])
  await offlineWindow('clean-' + fault, async (ctx) => {
    const { qq, gate, open, preview, invalid, rows } = await setup(ctx)
    const before = await ctx.inspect()
    await gate.gate(fault === 'platform' ? { moveToWeixin: qq.id } : { changeOutcome: qq.id })
    await open()
    await preview(fault === 'platform' ? { ...qq, platform: 'weixin' } : qq)
    assert.match(await rows.innerText(), fault === 'platform' ? /看到回复/ : /暂未看到/)
    await ctx.click('确认清理')
    await invalid()
    assert.deepEqual(await ctx.inspect(), before)
    await gate.restore()
    console.log(
      '通过 · ' +
        (fault === 'platform' ? '同编号误标平台' : '已核实结果不一致') +
        '，确认时整批拦截，保留原信和其他平台草稿',
    )
  })

await offlineWindow('clean-cancel', async (ctx) => {
  const { q, page, click, visible, btn, inspect, waitCount } = ctx
  const { m, qq, gate, open, preview, invalid, requests, panel } = await setup(ctx)
  await open()
  const before = await inspect()
  await preview(qq)
  const select = async (value) =>
    q('select[aria-label=筛选平台]').evaluate((el, v) => {
      el.value = v
      el.dispatchEvent(new Event('change', { bubbles: true }))
    }, value)
  await select('weixin')
  await waitCount(1)
  await select('all')
  await waitCount(2)
  await invalid()
  await preview(qq)
  await gate.gate('error')
  await click('确认清理')
  await invalid()
  await preview(qq)
  await gate.gate()
  const reads = await requests('read')
  await btn('确认清理').evaluate((el) => {
    el.click()
    el.click()
  })
  await gate.held()
  assert.equal(await requests('read'), reads + 1)
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'hidden' })
  await visible(m.reader)
  await preview(qq)
  await gate.release()
  await visible(btn('确认清理'))
  await click('取消')
  assert.equal(await requests('clearDone'), 0)
  assert.deepEqual(await inspect(), before)
  assert.equal(await gate.restore(), 1)
  console.log('通过 · 筛选切换再恢复、读取失败、连续确认后按 Esc 取消，旧结果不影响新清单，零清理请求')
})

await offlineWindow('clean-drop', async (ctx) => {
  const { ipc, inspect, visible, q, click, letter } = ctx
  const { m, qq, gate, open, preview, invalid, requests, panel } = await setup(ctx)
  const tg = (await ipc({ op: 'demo', platform: 'telegram' })).inbox.letters[0]
  const { review } = await ipc({ op: 'reply', id: tg.id, text: '模拟已处理内容' })
  await ipc({ op: 'confirm', id: tg.id, token: review.token })
  await open()
  await preview(qq, tg)
  const dropped = (await ipc({ op: 'demoDrop', platform: 'qq' })).inbox
  await invalid()
  assert.deepEqual(await inspect(), dropped)
  await preview(qq, tg)
  const again = (await ipc({ op: 'demo', platform: 'qq', replaceIds: [qq.id + '/seen'] })).inbox
  await invalid()
  assert.deepEqual(await inspect(), again)
  assert.equal(again.letters[0].text, qq.text)
  assert.notEqual(again.letters[0].id, qq.id)
  const incoming = await m.add('重连后收到的消息', 'qq')
  await visible(letter(incoming.text))
  await preview(tg)
  await m.tick(61 * 60000)
  await visible(q('.letter').filter({ hasText: '已过期' }).first())
  assert.equal(await panel.locator('.clear-preview > div').count(), 1)
  await click('取消')
  assert.equal(await requests('clearDone'), 0)
  await preview(tg, incoming, qq)
  await click('取消')
  await gate.restore()
  console.log('通过 · 断线让原清单失效，断线后可重新核对，重连同文不继承，休眠新增过期项仅在新预览出现')
})

await offlineWindow('clean-commit', async (ctx) => {
  const { page, visible, ipc, inspect, letter, btn, draft, size } = ctx
  const { m, qq, gate, open, preview, rows, requests, panel } = await setup(ctx)
  const sent = await m.add('原清单中的群聊', 'qq', '小唐', true)
  const reply = async (item) => {
    const { review } = await ipc({ op: 'reply', id: item.id, text: '已确认的模拟回复' })
    await ipc({ op: 'confirm', id: item.id, token: review.token })
  }
  await reply(sent)
  const unknown = await m.add('回执需要核实')
  await m.unknown(unknown.id, '仅供本地核实')
  await open()
  await size(720, 550)
  await preview(qq, sent)
  assert.match(
    await rows.filter({ hasText: sent.text }).innerText(),
    /周末学习小组[\s\S]*回复 · 已确认的模拟回复/,
  )
  assert.match(await rows.filter({ hasText: qq.text }).innerText(), /尝试发送 · 先学几句简单问候/)
  const fresh = await m.add('核对期间刚处理的来信')
  await reply(fresh)
  await visible(letter(fresh.text).filter({ hasText: '已模拟' }))
  assert.equal(await rows.count(), 2)
  const before = await inspect()
  await gate.gate('clearResult')
  await btn('确认清理').evaluate((el) => {
    el.click()
    el.click()
  })
  await gate.held()
  await page.keyboard.press('Escape')
  assert.ok(await panel.isVisible())
  assert.equal(await requests('clearDone'), 1)
  await gate.release()
  await panel.waitFor({ state: 'hidden' })
  assert.equal(await requests('clearDone'), 1)
  assert.equal(await draft().inputValue(), '微信手写草稿')
  const after = await inspect()
  assert.deepEqual(after, {
    ...before,
    version: before.version + 1,
    letters: before.letters.filter((l) => l.id !== qq.id && l.id !== sent.id),
  })
  assert.equal(after.letters.find((l) => l.id === unknown.id).state, 'unknown')
  assert.equal(after.letters.find((l) => l.id === fresh.id).state, 'sent')
  assert.equal(await gate.restore(), 1)
  console.log(
    '通过 · 小窗核实对象、回复及尝试内容。重复确认只清原两项，新增已处理、待核实和另一平台草稿保留，版本仅加一',
  )
})

await offlineWindow('clean-version', async (ctx) => {
  const { qq, gate, open, preview, requests, panel } = await setup(ctx)
  await open()
  await preview(qq)
  await gate.gate('clearRequest')
  await ctx.click('确认清理')
  await gate.held()
  // The click has been validated, but the hub has not executed clearDone yet.
  const { inbox } = await ctx.ipc({ op: 'demoDrop', platform: 'qq' })
  await gate.release()
  await ctx.visible(panel.getByRole('alert'))
  await ctx.click('返回收件箱')
  assert.deepEqual(await ctx.inspect(), inbox)
  assert.equal(await requests('clearDone'), 1)
  assert.equal(await ctx.draft().inputValue(), '微信手写草稿')
  assert.equal(await gate.restore(), 1)
  console.log('通过 · 复读之后、主进程执行之前断线，已提交的一次旧请求被拒，未自动重试，原信与草稿保留')
})

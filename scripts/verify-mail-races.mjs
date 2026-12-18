// Gate one *response* at a time after the regular handler has taken its
// snapshot. Never modify the production bridge or skip the sender checks.
import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'
import { boardFixture } from './input-fixture.mjs'
import { mailFixture } from './mail-fixture.mjs'

await offlineWindow('mail-delays', async (ctx) => {
  const { app, page, q, visible, click, ipc, close, draft, inspect } = ctx
  const m = mailFixture(ctx)
  const b = await boardFixture(ctx)
  await m.device()
  await m.bind()
  await b.connect()
  await b.enable.check()
  await page.getByTitle('关闭面板', { exact: true }).click()
  await q('aside').waitFor({ state: 'hidden' })
  const before = await m.read()
  const original = '原聊天待编辑，'
  const chat = q('.composer textarea')
  await chat.fill(original)
  const seed = (await ipc({ op: 'demo', platform: 'weixin' })).inbox.letters[0]
  await ipc({ op: 'demo', platform: 'qq' })
  const initial = await m.add('议程等到周末再定。', 'qq', '小唐', true)
  await visible(q('.navfoot .social-unread').filter({ hasText: '3 待回复' }))
  await app.evaluate(({ ipcMain }) => {
    const channel = 'companion:social'
    // Only in this disposable Electron process, with the project's pinned
    // runtime. Restore the original handler before the test process exits.
    const handler = ipcMain._invokeHandlers.get(channel)
    if (typeof handler !== 'function') throw Error('找不到收件箱处理函数')
    const gate = (globalThis.mailTest = {
      next: null,
      ops: [],
      release: null,
      finished: 0,
      restore: () => ipcMain._invokeHandlers.set(channel, handler),
    })
    ipcMain._invokeHandlers.set(channel, async (event, c) => {
      gate.ops.push(c.op)
      const gated = c.op === 'read' && gate.next
      if (gated) gate.next = null
      const response = await handler(event, c)
      if (!gated) return response
      if (gated === 'error') return { ...response, error: '本机测试读取失败' }
      if (gated === 'replace') {
        response.inbox.letters[0].peer = '另一个群'
        return response
      }
      await new Promise((done) => {
        gate.release = done
      })
      gate.finished++
      return response
    })
  })
  const gate = async (next = 'pause') => {
    const armed = await app.evaluate((_, next) => {
      const g = globalThis.mailTest
      if (g.release || g.next) return false
      g.next = next
      return true
    }, next)
    assert.ok(armed)
  }
  const ops = () => app.evaluate(() => [...globalThis.mailTest.ops])
  const release = async () => {
    const ok = await app.evaluate(() => {
      const g = globalThis.mailTest
      if (!g.release) return false
      const done = g.release
      g.release = null
      done()
      return true
    })
    assert.ok(ok)
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    )
  }
  const wait = async () => {
    await gate()
    await b.press(0)
    await visible(m.root.getByText('核对中…'))
    assert.ok(await m.field.evaluate((e) => e.readOnly))
  }
  const stale = async () => {
    await visible(m.root.getByRole('alert').filter({ hasText: '重新选择' }))
    assert.equal(await m.current.count(), 0)
    assert.ok(await ctx.btn('打开来信').isDisabled())
    assert.equal(await m.reader.count(), 0)
  }
  const act = (...numbers) => b.emit(...numbers.flatMap((n) => [b.down(n), b.up(n)]))
  await gate('error')
  await act(8, 1, 3, 7)
  await visible(m.root.getByText('无法读取来信'))
  await click('重新读取')
  await m.choice(initial.text)
  await gate('error')
  await b.press(0)
  await visible(m.root.getByRole('alert').filter({ hasText: '未能核对' }))
  await m.choice(initial.text)
  await wait()
  await act(0, 0, 1, 2, 3, 4, 5, 6, 7)
  await b.emit(b.turn(1), b.turn(-1))
  await m.field.press('Enter')
  assert.deepEqual(await ops(), Array(4).fill('read'))
  await m.escape()
  await release()
  assert.equal(await q('dialog[open]').count(), 0)
  assert.equal(await chat.inputValue(), original)
  console.log('通过 · 首次读取和确认失败可重试，核对时连按只发起一次只读请求，取消后迟到的结果不会重开界面')

  await b.press(8)
  await m.choice(initial.text)
  await wait()
  const newer = await m.add('后来补充的安排。', 'qq', '阿远')
  await m.count(4)
  await m.choice(initial.text)
  await release()
  await m.opened(initial.text)
  await m.replyFocus()
  assert.equal((await inspect()).letters.length, 4)
  await draft().fill('给小唐的草稿')
  await b.press(8)
  await m.choice(initial.text)
  await wait()
  await act(8, 1, 3)
  await m.idle()
  await b.press(8)
  await m.choice(initial.text)
  await m.field.fill('后来')
  await m.choice(newer.text)
  await release()
  await m.choice(newer.text)
  await m.escape()
  assert.equal(await draft().inputValue(), '给小唐的草稿')
  await close()
  console.log('通过 · 核对时插入新信仍打开原群聊，取消后再次进入不受上轮迟到结果影响，原草稿完整')

  await b.press(8)
  await m.field.fill('后来')
  await m.choice(newer.text)
  await wait()
  await ipc({ op: 'discard', id: newer.id })
  await m.count(0)
  await release()
  await stale()
  await m.escape()
  await b.press(8)
  await m.choice(initial.text)
  await gate('replace')
  await b.press(0)
  await stale()
  await m.escape()
  await b.press(8)
  await m.choice(initial.text)
  await wait()
  await m.unknown(initial.id, '在测试中等待平台回执。')
  await visible(m.tag('待核实').filter({ hasText: '1' }))
  await release()
  await stale()
  await m.escape()
  console.log('通过 · 已读取后移除、同 ID 群聊替换、状态变为待核实三种情况均清空选择并禁止旧确认')

  await b.press(8)
  await m.field.fill('日语')
  await m.choice('我想学日语')
  await wait()
  await m.tick(61 * 60 * 1000)
  await m.count(0)
  await release()
  await stale()
  await m.escape()
  await b.press(8)
  await m.field.fill('微信')
  await m.choice(seed.text)
  await b.disconnect()
  await visible(q('.navfoot button').filter({ hasText: '未连接' }))
  await act(1, 3, 5, 8, 0)
  await m.choice(seed.text)
  await m.field.press('Enter')
  await m.replyFocus()
  await m.opened(seed.text)
  await close()
  const box = await inspect()
  assert.deepEqual(
    box.letters.map((l) => l.state),
    ['unknown', 'pending', 'pending'],
  )
  assert.equal(box.letters[1].expired, true)
  assert.ok(box.letters.every((l) => !l.working && !l.answer))
  assert.equal(await chat.inputValue(), original)
  const after = await m.read()
  for (const k of ['room', 'person', 'lines', 'dial', 'mapping', 'mode', 'service'])
    assert.deepEqual(before[k], after[k])
  await b.writes(1)
  assert.deepEqual(
    (await ops()).filter((op) => !['read', 'cancel'].includes(op)),
    ['example', 'discard', 'reply', 'confirm'],
  )
  assert.equal(
    await app.evaluate(() => {
      const g = globalThis.mailTest
      g.restore()
      return g.finished
    }),
    6,
  )
  console.log(
    '通过 · 核对时休眠到期拒绝旧选择，模拟设备拔出后键盘可继续选信，没有额外拟稿、回复、标记或设备写入',
  )
})

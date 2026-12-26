import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'
import { inboxReadGate, setMailTime } from './mail-fixture.mjs'
import { qqWindow } from './qq-window.mjs'
import { receiptControls, attempt, reply, stats } from './receipt-controls.mjs'

async function scenario(test) {
  await offlineWindow('receipt', async (ctx) => {
    await ctx.size(720, 550)
    const log = await inboxReadGate(ctx)
    const wire = await qqWindow(ctx)
    const t = receiptControls(ctx, log, wire)
    await ctx.click('社交消息')
    await setMailTime(ctx, Date.now())
    await test(ctx, wire, t, log)
    await log.restore()
  })
}
const disconnect = (ctx) => ctx.ipc({ op: 'disconnect', platform: 'qq' })
const request = (group, id, content) => ({
  path: '/v2/' + (group ? 'groups/STUDY' : 'users/MEMBER_A') + '/messages',
  id: 'MSG_' + id,
  seq: 1,
  type: 0,
  content,
})

for (const group of [true, false])
  for (const outcome of ['seen', 'missing']) {
    await scenario(async (ctx, w, t, log) => {
      const { click, inspect, visible, q } = ctx
      const a = await w.add('A', '小禾', { group })
      await t.open(a, '')
      await t.prepare(a)
      const lost = await t.confirm(a)
      await w.check(a, attempt)
      const b = await w.add('C', '小禾', { group })
      assert.equal(a.at, b.at)
      assert.equal(a.peer, b.peer)
      assert.equal(a.author, b.author)
      assert.equal(a.text, b.text)
      assert.equal(b.arrival, a.arrival + 1)
      await t.open(b, '')
      await ctx.draft().fill(reply)
      assert.ok(await t.clear.isDisabled())
      await w.replay(a)
      await t.open(lost)
      await t.choose(lost, outcome)
      const checked = await t.save(lost, outcome)
      await t.preview(checked)
      await click('取消')
      await t.preview(checked)
      await t.remove(checked)
      await w.replay(a)
      await w.check(a, attempt)
      await t.open(b, reply)
      await t.prepare(b, reply)
      await click('确认发给对方')
      await visible(q('.mine-bot'))
      const box = await inspect()
      assert.deepEqual(box.letters, [{ ...b, state: 'sent', answer: reply }])
      assert.equal(stats(box).sent, 1)
      const expected = [request(group, 'A', attempt), request(group, 'C', reply)]
      assert.deepEqual(await w.output(), expected)
      assert.deepEqual(
        (await log.calls()).filter((x) => x.op === 'reviewReply').map((x) => x.id),
        [a.id],
      )
      await disconnect(ctx)
      await w.connect()
      await w.replay(a)
      const final = await w.replay(b)
      assert.deepEqual([final.letters.length, final.replayed, stats(final).replayed], [0, 4, 2])
      assert.deepEqual(await w.output(), expected)
      console.log(
        '通过 · ' +
          (group ? '群聊' : '私聊') +
          ' ' +
          outcome +
          '，待核实和清理后拦截原信，手动确认新信才有第二条请求，重连后两次重投均未入箱',
      )
    })
  }

for (const stage of ['核实后', '清理后', '重连后'])
  for (const outcome of ['seen', 'missing']) {
    await scenario(async (ctx, w, t, log) => {
      const { inspect, visible, q } = ctx
      const a = await w.add('A')
      await t.open(a, '')
      await t.prepare(a)
      const lost = await t.confirm(a, 'late')
      await w.check(a, attempt)
      await t.choose(lost, outcome)
      const reviewed = await t.save(lost, outcome)
      if (stage !== '核实后') {
        await t.preview(reviewed)
        await t.remove(reviewed)
      }
      if (stage === '重连后') {
        await w.connect()
        await w.replay(a)
        const fresh = await w.add('C')
        await t.open(fresh, '')
        await ctx.draft().fill(reply)
      }
      const before = await inspect()
      assert.deepEqual(await log.confirmations(), [])
      await w.release()
      assert.deepEqual(await log.confirmations(), [{ id: a.id, error: true }])
      assert.deepEqual(await inspect(), before)
      assert.equal(await q('.social-error').count(), 0)
      if (stage === '核实后') await visible(q('.letter-check.reviewed'))
      if (stage === '重连后') assert.equal(await ctx.draft().inputValue(), reply)
      await w.check(a, attempt)
      console.log(
        '通过 · 断线 ' +
          outcome +
          ' ' +
          stage +
          '才返回旧回执，不再要求核实，整箱未变，模拟网关仍只有一次请求',
      )
    })
  }

await scenario(async (ctx, w, t, log) => {
  const a = await w.add('A'),
    b = await w.add('C')
  const lost = []
  for (const l of [a, b]) {
    await t.open(l, '')
    await t.prepare(l)
    lost.push(await t.confirm(l))
  }
  assert.equal(lost[0].attemptedAt, lost[1].attemptedAt)
  await t.m.enter()
  await t.m.tag('待核实').click()
  await t.m.count(2)
  await t.item(a, t.m.items).click()
  await t.checkNumber(t.m.root.locator('.mail-dial-preview'), a)
  await ctx.click('查看待核实回复')
  await t.m.idle()
  await t.choose(a, 'seen')
  const saved = await t.save(lost[0], 'seen')
  await t.preview(saved)
  await t.remove(saved)
  assert.deepEqual((await ctx.inspect()).letters, [lost[1]])
  await t.open(b)
  await t.choose(b, 'missing')
  await t.save(lost[1], 'missing')
  assert.deepEqual(
    (await log.calls()).filter((c) => c.op === 'reviewReply').map((c) => c.id),
    [a.id, b.id],
  )
  assert.deepEqual(await w.output(), [request(true, 'A', attempt), request(true, 'C', attempt)])
  console.log('通过 · 同毫秒同群两次相同尝试，旋钮按序号打开旧信，只清已核实项，新信独立核实，无补发')
})

await scenario(async (ctx, w, t) => {
  const key = { target: 'MEMBER_A' }
  const a = await w.add('A', '小禾', key)
  await t.open(a, '')
  await t.prepare(a)
  await ctx.click('确认发给对方')
  await ctx.visible(ctx.q('.mine-bot'))
  await w.check(a, attempt)
  const test = async () => {
    const direct = await w.add('A', '小禾', { group: false })
    assert.equal(direct.peer, a.peer)
    assert.equal(direct.group, false)
    await w.add('A', '小禾', { target: 'ANOTHER' })
    assert.equal((await ctx.inspect()).letters.length, 2)
  }
  await disconnect(ctx)
  await w.connect('456789')
  const other = await w.add('A', '小禾', key)
  assert.notEqual(other.id, a.id)
  assert.ok(other.arrival > a.arrival)
  await disconnect(ctx)
  await w.connect()
  await w.replay(a)
  await test()
  assert.equal((await ctx.inspect()).replayed, 1)
  await w.check(a, attempt)
  console.log(
    '通过 · 正常回执对照，换机器人后同一事件可入箱，切回后仅原群重投拦截，同编号的另一群和同标识私聊正常入箱',
  )
})

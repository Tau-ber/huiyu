import assert from 'node:assert/strict'
import { setMailTime } from './mail-fixture.mjs'
import { qqWindow } from './qq-window.mjs'
import { receiptControls, attempt, reply, stats, row } from './receipt-controls.mjs'

// Keep the successful Telegram letter and the WeChat draft across QQ reconnect.
export async function receiptTour(ctx, log, slide) {
  const { openDemo, click, draft, inspect, q, page, visible } = ctx
  await openDemo('微信 ClawBot')
  const [wx, tg] = (await inspect()).letters
  const note = '先好好休息。'
  await draft().fill(note)
  const w = await qqWindow(ctx)
  const t = receiptControls(ctx, log, w)
  const { m } = t
  const events = []
  const request = (id, content) => ({ path: '/v2/groups/STUDY/messages', id, content, seq: 1, type: 0 })
  const expected = [request('MSG_A', attempt), request('MSG_C', reply)]
  let sent = 0,
    blocked = 0
  async function step(title, action, result, counts) {
    const box = await inspect()
    const packets = await w.output()
    assert.deepEqual(packets, expected.slice(0, sent))
    assert.equal(box.replayed, blocked)
    assert.deepEqual(row(box, wx), wx)
    assert.deepEqual(row(box, tg), tg)
    await slide(title, action, result, counts, events, undefined, {
      sent: packets.length,
      blocked: box.replayed,
    })
  }
  const ready = [3, 2, 0, 0, 1],
    lost = [3, 1, 1, 0, 1],
    two = [4, 2, 1, 0, 1],
    saved = [4, 2, 0, 1, 1],
    done = [3, 1, 0, 0, 2],
    empty = [2, 1, 0, 0, 1]
  await setMailTime(ctx, Date.now())
  const a = await w.add('A')
  await t.open(a, '')
  assert.equal(a.arrival, 3)
  await step(
    '群里来了第 3 封信',
    '在微信留下草稿，打开小禾在学习群的来信。',
    '本次收件序号为 #3。QQ 使用内存模拟网关，没有连接真实账号。',
    ready,
  )
  await t.prepare(a)
  await step(
    '先核对原信',
    '在「核对回复」里查看群名、作者、收件序号和要发送的内容。',
    '此时模拟网关还没有收到提交。',
    ready,
  )
  const original = await t.confirm(a)
  sent++
  await step(
    '网关收到了，回执不明确',
    '确认一次。模拟网关收到请求，返回的结果中没有回复编号。',
    '回复待核实。这里能查到尝试的文字，不能据此认定已送达。',
    lost,
  )
  const b = await w.add('C')
  assert.equal(b.at, a.at)
  assert.equal(b.arrival, 4)
  assert.equal(b.text, a.text)
  assert.equal(b.author, a.author)
  await t.open(b, '')
  await step(
    '同一时刻又来一封',
    '小禾在原群又发来同一句话。打开新信 #4。',
    '同一作者、同一时间、相同正文，两封信仍各有自己的收件序号。',
    two,
  )
  await draft().fill(reply)
  await page.getByLabel('筛选平台').selectOption('qq')
  await ctx.waitCount(2)
  assert.ok(await t.clear.isDisabled())
  await step(
    '两封都不能批量清理',
    '为 #4 留下独立草稿，按 QQ 筛选。',
    '一封待核实，一封有草稿。此时「清理已处理」不可用。',
    two,
  )
  await w.replay(a)
  blocked++
  await visible(page.getByText(/已拦截 1 次重复来信/))
  await step(
    '旧事件第一次重到',
    '模拟网关再次投递 #3 的原始事件。',
    '原信仍待核实，#4 的草稿没变，没有第三封 QQ 来信。',
    two,
  )
  await m.enter()
  await m.tag('待核实').click()
  await m.count(1)
  await t.checkNumber(m.current, a)
  await t.checkNumber(m.root.locator('.mail-dial-preview'), a)
  await step(
    '旋钮只列出待核实项',
    '选择「旋钮选信」中的「待核实」。',
    '列表和预览都标着 #3。#4 无需核实。',
    two,
  )
  const push = '按下旋钮'
  await m.root.getByTitle(push, { exact: true }).click()
  events.push(push)
  await m.idle()
  await t.checkNumber(q('.letter-check'), a)
  await step(
    '回看那次尝试',
    '按一下虚拟旋钮，查看 #3 的尝试时间和原文。',
    '旋钮只打开来信，没有提交回复。',
    two,
  )
  await t.choose(a, 'missing')
  await step(
    '记录暂未看到',
    '在演示中模拟已查看原会话，选择「暂未看到」，勾选已经核对。',
    '暂未看到也可能已经送达。这个选项不会触发重试。',
    two,
  )
  const reviewed = await t.save(original, 'missing')
  await step(
    '核实结果只记在本机',
    '保存结果，在左侧检查原信的核实结果。',
    '已核实一封。全箱已回复仍只有最初的 Telegram 消息。',
    saved,
  )
  await t.preview(reviewed)
  await step(
    '清理清单只有 #3',
    '在 QQ 筛选下点「清理已处理」。核对原群、收件序号、尝试和结果。',
    '只列出核实过的 #3，保留 #4 和其他平台的记录。',
    saved,
  )
  await t.remove(reviewed)
  await t.open(b, reply)
  await step('新信保留原草稿', '清理后打开 #4。', '同文新信的草稿没有丢失。清理只影响本机记录。', ready)
  await w.replay(a)
  blocked++
  await visible(page.getByText(/已拦截 2 次重复来信/))
  await step(
    '清理后再投原信',
    '让网关再次投递 #3 的原始事件。',
    '第二次拦截。只有 #4 留在 QQ 列表，客户端没有重发。',
    ready,
  )
  await t.prepare(b, reply)
  await step(
    '单独核对新信',
    '核对 #4 的独立回复。',
    '当前提交数仍为一次。只有明确确认才会回复新信。',
    ready,
  )
  await click('确认发给对方')
  await visible(q('.mine-bot'))
  sent++
  assert.equal(stats(await inspect()).sent, 1)
  await step(
    '新信收到正常回执',
    '这一次模拟网关明确返回回复编号。',
    '两次请求分别引用 #3 和 #4。QQ 只把有正常回执的第二封计入已回复。',
    done,
  )
  await ctx.ipc({ op: 'disconnect', platform: 'qq' })
  await w.connect()
  await click('重置筛选')
  await ctx.waitCount(2)
  await step(
    '同一机器人重新连接',
    '测试窗口主动断开并重连同一个模拟机器人。',
    '旧 QQ 连接的来信移除。微信草稿与 Telegram 回复保留。',
    empty,
  )
  await w.replay(a)
  await w.replay(b)
  blocked += 2
  await visible(page.getByText(/已拦截 4 次重复来信/))
  await step(
    '旧信都没有重新出现',
    '分别重投没有明确回执和收到正常回执的两封群信。',
    '本次运行累计拦截四次重投，模拟网关收到的回复仍为两条。',
    empty,
  )
  const dm = await w.add('A', '小禾', { group: false })
  assert.equal(dm.arrival, 5)
  await t.open(wx, note)
  await t.open(dm, '')
  assert.deepEqual(
    (await log.calls()).filter((c) => c.op === 'reviewReply').map((c) => c.id),
    [a.id],
  )
  await step(
    '新私聊仍可以处理',
    '检查微信草稿，打开小禾发来的同文私聊 #5。',
    '私聊和 #3 使用同一合成消息编号，但会话不同，能独立入箱。退出程序后本轮拦截记录清空。',
    ready,
  )
  return inspect()
}

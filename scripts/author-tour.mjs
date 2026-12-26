// Continue the offline walkthrough in this same window. The test transport
// supplies incoming QQ events. Only foreground controls in the hidden host
// can choose a recipient, edit a draft or confirm a reply.
import assert from 'node:assert/strict'
import { qqWindow } from './qq-window.mjs'
import { authorControls } from './author-controls.mjs'

export async function authorTour(ctx, log, slide) {
  const { q, click, btn, draft, openDemo, inspect, visible, letter, waitCount, page } = ctx
  const wire = await qqWindow(ctx)
  const t = authorControls(ctx, wire)
  const { s, m } = t
  const right = '顺时针旋转',
    push = '按下旋钮'
  const events = []
  const note = '小禾，先等等',
    edit = '一起练习问路吧。',
    reply = '小禾，周六一起练习问路吧。'
  const dmNote = '单独发你学习笔记。',
    bNote = '阿远，你也来吗？',
    wxNote = '先好好休息。'
  const original = [4, 3, 0, 0, 1],
    full = [5, 4, 0, 0, 1],
    done = [5, 3, 0, 0, 2]
  async function show(title, instruction, result, counts = full) {
    if (counts !== done) await wire.check()
    await slide(title, instruction, result, counts, events)
  }
  await openDemo('微信 ClawBot')
  const [wx, tg] = (await inspect()).letters
  assert.equal(wx.platform, 'weixin')
  assert.equal(tg.state, 'sent')
  await draft().fill(wxNote)
  const dm = await wire.add('D')
  await t.open(dm, '')
  await draft().fill(dmNote)
  await show(
    '写一份私聊草稿',
    '保留微信输入，打开小禾的 QQ 私聊。给这封日语问题写一份草稿。',
    'QQ 使用内存中的模拟网关。界面展示正常连接路径，全程没有访问真实平台。',
    [3, 2, 0, 0, 1],
  )
  const room = await wire.add('A')
  assert.equal(dm.author, room.author)
  assert.equal(dm.text, room.text)
  await t.open(room, '')
  await draft().fill(note)
  await t.selectBackward(note)
  await show(
    '同一个人，同一句话',
    '打开小禾发到 STUDY 群的「我想学日语。」。写下「小禾，先等等」，从右向左选中后三个字。',
    '收件箱有小禾的私聊和群聊。当前在群里，手写稿互相独立。',
    original,
  )
  await t.scope(room)
  assert.ok(!(await s.review.innerText()).includes(note))
  await show(
    '先看本地拟稿范围',
    '选择「先问一句」，点「角色拟稿」。核对群名和作者。',
    '本地规则只使用这次拟稿的角色要求和来信，没有把群稿、私聊稿或微信稿送入拟稿内容。',
    original,
  )
  await log.gate('draft')
  await click('生成本地草稿')
  await log.held()
  const newcomer = await wire.add('B')
  assert.equal(newcomer.peer, room.peer)
  assert.notEqual(newcomer.author, room.author)
  await waitCount(5)
  await t.read(room, note)
  const start = await inspect()
  await show(
    '阿远也发了这句话',
    '点「生成本地草稿」。演示暂缓返回结果，此时阿远在同一群里发来同文消息。',
    '列表第一项变了，当前打开的仍是小禾的群消息。',
  )
  await log.release()
  await t.proposal(room, note, edit)
  await show(
    '采用前对照选区',
    '编辑拟稿为「一起练习问路吧。」。核对顶部的群名和作者，再看下方预览。',
    '原来的称呼保留。高亮内容只替换选区，草稿尚未改动。',
  )
  await s.apply.click()
  await s.idle()
  await t.read(room, '小禾，' + edit)
  await visible(btn('撤销采用'))
  await show('只写入原群草稿', '点「采用到草稿」。', '小禾的群稿已经更新。模拟网关仍未收到 QQ 回复。')
  await click('撤销采用')
  await t.range(note, 'backward')
  await show(
    '恢复原文与反向选区',
    '点「撤销采用」。',
    '恢复「小禾，先等等」，选中的仍是后三个字，选区方向也保留。',
  )
  await page.keyboard.press('Shift+ArrowRight')
  await t.range(note, 'backward', 4)
  await click('只看此会话')
  await waitCount(2)
  assert.equal(await t.listItem(dm).count(), 0)
  await visible(t.listItem(room))
  await visible(t.listItem(newcomer))
  await show(
    '同一个群里的两个人',
    '按 Shift 和右方向键，选区缩为两个字。再点「只看此会话」。',
    '左侧只有 STUDY 群的小禾与阿远，同名私聊不在列表里。',
  )
  await m.enter()
  await m.field.fill('阿远')
  await m.count(1)
  await t.press(newcomer, '')
  events.push(push)
  await draft().fill(bNote)
  assert.equal(await btn('撤销采用').count(), 0)
  await show(
    '给阿远单独留稿',
    '打开旋钮选信，搜索阿远，按下后给这封信写一份草稿。',
    '阿远的输入框起初为空。小禾的原稿和撤销操作没有带过来。',
  )
  await m.enter()
  await m.field.fill('MEMBER_A')
  await m.count(2)
  await t.choice(room)
  await m.root.getByTitle(right, { exact: true }).click()
  events.push(right)
  await t.choice(dm)
  await show(
    '转到小禾的私聊',
    '再打开旋钮选信，搜索示例成员编号 MEMBER_A。顺时针转一格。',
    '同名的两条记录分属群聊和私聊。旋钮只预选，尚未打开或发送。',
  )
  await t.press(dm, dmNote)
  events.push(push)
  assert.equal(await q('.mail-thread').count(), 0)
  await log.gate('draft')
  await s.generate('warm')
  await log.held()
  await show(
    '私聊拟稿暂未返回',
    '按下打开私聊，确认原稿还在。生成一份本地拟稿，演示暂缓交回。',
    '此时没有采用任何私聊建议，旧的群聊筛选已解除。',
  )
  await m.enter()
  await m.field.fill('STUDY')
  await m.count(2)
  await t.choice(newcomer)
  await m.root.getByTitle(right, { exact: true }).click()
  await t.press(room, note)
  events.push(right, push)
  await t.selectBackward(note)
  await show(
    '回到原群消息',
    '再用旋钮搜 STUDY，从阿远转一格到小禾，按下并重新选中「先等等」。',
    '回到第一次选中的群消息，撤销后的原稿还在。',
  )
  await s.compare('ask')
  await t.proposal(room, note, reply.slice(3))
  await log.release()
  await visible(s.dialog)
  assert.equal(await s.dialog.count(), 1)
  assert.equal(await s.output.textContent(), reply)
  assert.equal(await s.original.textContent(), note)
  assert.ok(
    (await s.dialog.locator('.suggestion-to').innerText()).includes(
      '群聊 ' + room.peer + ' · ' + room.author,
    ),
  )
  assert.deepEqual(
    (await log.delayed()).map((c) => [c.id, c.error, c.draft]),
    [
      [room.id, false, true],
      [dm.id, false, true],
    ],
  )
  await show(
    '迟到的私聊拟稿',
    '再生成群聊拟稿，改为「周六一起练习问路吧。」。这时放行私聊的旧结果。',
    '对照窗仍只有一个，作者、原稿和预览属于小禾的群消息。',
  )
  await s.apply.click()
  await s.idle()
  await t.read(room, reply)
  await click('核对回复')
  await t.confirmCard(room, reply)
  await show(
    '第一次核对，先不发',
    '采用到群稿，点「核对回复」。查看原群、作者、原信和完整回复。',
    '当前对象是 STUDY 群中小禾的原信。核对页还没有向模拟网关提交。',
  )
  await click('取消')
  await s.send.waitFor({ state: 'hidden' })
  await t.open(newcomer, bNote)
  await t.open(dm, dmNote)
  await t.open(room, reply)
  assert.deepEqual(await inspect(), start)
  await show(
    '取消没有发出回复',
    '点「取消」。依次打开阿远的群消息、小禾的私聊，再回到小禾的群消息。',
    '三份 QQ 草稿各归原信。取消后整箱状态和收件记录不变。',
  )
  await click('核对回复')
  await t.confirmCard(room, reply)
  await show(
    '重新明确确认对象',
    '再次点「核对回复」，检查群名 STUDY 与作者小禾。此操作仅在本机模拟网关演示。',
    '模拟网关仍是零条。下一步才会提交给原群，群内回复并非单独发给成员。',
  )
  const end = await t.deliver(room, reply)
  await show(
    '原群收到一次回复',
    '在隔离演示里点击「确认发给对方」。',
    'QQ 模拟网关只收到一条，目标是 STUDY 群，关联小禾的原消息。阿远和私聊均未收到。',
    done,
  )
  await t.open(dm, dmNote)
  await t.open(newcomer, bNote)
  await letter(wx.text).click()
  await visible(draft())
  assert.equal(await draft().inputValue(), wxNote)
  await t.open(room)
  assert.equal(await q('.mine-bot').innerText(), reply)
  assert.equal(await draft().count(), 0)
  await wire.check(room, reply)
  assert.deepEqual(await inspect(), end)
  assert.deepEqual(
    end.letters.find((l) => l.id === tg.id),
    tg,
  )
  const calls = (await log.calls()).filter((c) => [room.id, dm.id, newcomer.id].includes(c.id))
  assert.deepEqual(
    calls.map((c) => [c.op, c.id]),
    [
      ['draft', room.id],
      ['confirm', room.id],
      ['draft', dm.id],
      ['confirm', dm.id],
      ['draft', room.id],
      ['confirm', room.id],
      ['reply', room.id],
      ['reply', room.id],
      ['confirm', room.id],
    ],
  )
  await show(
    '其余草稿都在',
    '回看私聊、阿远的群消息、微信草稿，最后打开小禾的已回复群消息。',
    '三封仍待回复。QQ 群和 Telegram 各有一封已回复，桌面输入完整。',
    done,
  )
  return end
}

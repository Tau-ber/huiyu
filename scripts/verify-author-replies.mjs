import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'
import { qqWindow } from './qq-window.mjs'
import { authorControls } from './author-controls.mjs'
import { inboxReadGate } from './mail-fixture.mjs'

for (const target of ['A', 'D'])
  for (const moment of ['选信前', '预选后', '拟稿中', '确认中']) {
    await offlineWindow('author-replies', async (ctx) => {
      const { click, visible, inspect, q, btn, draft, openDemo, letter, page } = ctx
      const wide = moment === '拟稿中'
      await ctx.size(wide ? 720 : 1180, wide ? 550 : 800)
      const log = await inboxReadGate(ctx)
      const wire = await qqWindow(ctx, wide)
      const t = authorControls(ctx, wire)
      const { s, m } = t
      await m.device()
      await m.enable.click()
      await visible(q('.keys button[data-action=continue]:enabled'))
      await page.getByTitle('关闭面板', { exact: true }).click()
      await q('aside').waitFor({ state: 'hidden' })
      await click('社交消息')
      await openDemo('微信 ClawBot')
      const wx = (await inspect()).letters[0]
      const wxNote = '另一平台的草稿。'
      await draft().fill(wxNote)
      const dm = await wire.add('D')
      const room = await wire.add('A')
      const [a, other] = target === 'A' ? [room, dm] : [dm, room]
      assert.equal(a.author, other.author)
      assert.equal(a.text, other.text)
      const note = '小禾，先等等',
        own = '这条另存。',
        edit = '我们周六一起练习吧。'
      await t.open(a, '')
      await draft().fill(note)
      await t.open(other, '')
      await draft().fill(own)
      let b
      const insert = async () => {
        b = await wire.add('B')
        assert.equal(b.peer, room.peer)
        assert.notEqual(b.author, a.author)
        assert.equal(b.text, a.text)
        await ctx.waitCount(4)
      }
      if (moment === '选信前') await insert()
      await m.enter()
      await m.field.fill('MEMBER')
      await m.count(b ? 3 : 2)
      await t.choice(room)
      if (a === dm) await m.root.getByTitle('顺时针旋转', { exact: true }).click()
      await t.choice(a)
      if (moment === '预选后') {
        await insert()
        await m.count(3)
        await visible(m.items.filter({ hasText: b.author }))
      }
      await t.press(a, note)
      await t.selectBackward(note)
      await t.scope(a)
      if (wide) await log.gate('draft')
      await click('生成本地草稿')
      if (wide) {
        await log.held()
        await insert()
        await log.release()
      }
      await t.proposal(a, note, edit)
      if (moment === '选信前') {
        await click('保留原稿')
        await s.idle()
      } else {
        await s.apply.click()
        await s.idle()
        assert.equal(await draft().inputValue(), note.slice(0, -3) + edit)
        if (moment === '确认中') await draft().press('ControlOrMeta+z')
        else await click('撤销采用')
      }
      await t.range(note, 'backward')
      await draft().press('Shift+ArrowRight')
      await t.range(note, 'backward', note.length - 2)
      await t.selectBackward(note)
      await s.compare('ask')
      await t.proposal(a, note, edit)
      await s.apply.click()
      await s.idle()
      const value = note.slice(0, -3) + edit
      await t.read(a, value)
      await click('核对回复')
      await t.confirmCard(a, value)
      if (moment === '确认中') await insert()
      await t.confirmCard(a, value)
      await click('取消')
      await s.send.waitFor({ state: 'hidden' })
      await wire.check()
      await t.open(b, '')
      assert.equal(await btn('撤销采用').count(), 0)
      await draft().fill('给另一位成员的草稿。')
      await t.open(other, own)
      await t.open(a, value)
      assert.equal(await btn('撤销采用').count(), 0)
      await click('核对回复')
      const end = await t.deliver(a, value, true)
      await t.open(b, '给另一位成员的草稿。')
      await t.open(other, own)
      await letter(wx.text).click()
      await visible(draft())
      assert.equal(await draft().inputValue(), wxNote)
      assert.deepEqual(await inspect(), end)
      await wire.check(a, value)
      const ops = (await log.calls()).filter((c) => ['draft', 'confirm', 'reply'].includes(c.op))
      assert.deepEqual(
        ops.map((c) => c.op),
        ['draft', 'confirm', 'draft', 'confirm', 'reply', 'reply', 'confirm'],
      )
      assert.ok(ops.every((c) => c.id === a.id))
      await log.restore()
      console.log(
        '通过 · ' +
          moment +
          '插入同群同文来信，原' +
          (a.group ? '群聊' : '私聊') +
          '对象、撤销选区和三份其他草稿不变，取消零投递，连续确认仅一次，模拟网关核对原路径、消息和内容',
      )
    })
  }

// Same nickname and same group. Only the member and original message differ.
for (const mode of ['draft', 'draftError']) {
  await offlineWindow('author-delay', async (ctx) => {
    const { click, visible, draft, q, inspect } = ctx
    const log = await inboxReadGate(ctx)
    const wire = await qqWindow(ctx)
    const a = await wire.add('A')
    await click('社交消息')
    const t = authorControls(ctx, wire)
    const { s } = t
    await visible(draft())
    const note = '小禾，先等等'
    await draft().fill(note)
    await log.gate(mode)
    await s.generate('warm')
    await log.held()
    const b = await wire.add('B', '小禾')
    assert.ok(
      a.author !== b.author && a.author.split(' · ')[0] === b.author.split(' · ')[0] && a.peer === b.peer,
    )
    const original = await inspect()
    await t.open(b, '')
    await draft().fill(note)
    await t.selectBackward(note)
    await s.compare('ask')
    const edit = '从生活用语开始吧。'
    await t.proposal(b, note, edit)
    await log.release()
    assert.deepEqual(await inspect(), original)
    assert.equal(await s.dialog.count(), 1)
    assert.equal(await s.suggestion.inputValue(), edit)
    assert.equal(await q('.social-error').count(), 0)
    assert.ok((await s.dialog.locator('.suggestion-to').innerText()).includes(b.author))
    const delayed = await log.delayed()
    assert.equal(delayed.length, 1)
    assert.equal(delayed[0].id, a.id)
    await s.apply.click()
    await s.idle()
    await click('核对回复')
    await t.deliver(b, '小禾，' + edit)
    await t.open(a, note)
    assert.deepEqual(
      (await log.calls()).filter((c) => c.op === 'reply').map((c) => c.id),
      [b.id],
    )
    await log.restore()
    console.log(
      '通过 · 同群同昵称的旧拟稿' +
        (mode === 'draft' ? '结果' : '失败提示') +
        '晚到，编辑内容和确认对象仍属新成员，按新成员的消息编号仅投递一次',
    )
  })
}

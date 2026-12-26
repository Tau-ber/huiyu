import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'
import { mailFixture, inboxReadGate } from './mail-fixture.mjs'
import { twinChecks } from './twin-checks.mjs'

for (const groupFirst of [true, false]) {
  for (const stage of ['失败后切换', '清理后才失败', '预览后完成', '提交后完成']) {
    await offlineWindow('qq-twins', async (ctx) => {
      const { q, click, visible, draft, inspect, openDemo, btn, letter } = ctx
      const m = mailFixture(ctx)
      const log = await inboxReadGate(ctx)
      const fail = stage.includes('失败')
      const stale = stage === '提交后完成'
      await ctx.size(groupFirst ? 1180 : 720, groupFirst ? 800 : 550)
      await click('社交消息')
      await openDemo('微信 ClawBot')
      const note = '另一个平台的独立草稿'
      await draft().fill(note)
      await openDemo('QQ 机器人')
      const [privateMail, wx] = (await inspect()).letters
      const extra = await m.add(privateMail.text, 'qq', privateMail.author, true)
      // Identical attempted replies too. A text match could not distinguish them.
      for (const l of [privateMail, extra]) await m.unknown(l.id, '可以从日常问候开始。')
      const start = await inspect()
      const lookup = (l) => start.letters.find((r) => r.id === l.id)
      const dm = lookup(privateMail),
        room = lookup(extra)
      const t = twinChecks(ctx, log, dm, room)
      const [a, b] = groupFirst ? [room, dm] : [dm, room]
      const first = await log.pauseReview(a.id, fail ? 'fail' : 'request')
      const second = await log.pauseReview(b.id, 'result')
      await t.home(2)
      await t.item(a).click()
      await t.choose(a, '暂未看到')
      await click('保存到本机')
      await first.held()
      await visible(t.item(a).filter({ hasText: '保存中' }))
      await m.enter()
      await m.tag('待核实').click()
      await m.count(2)
      await t.dial(b, '待核实')
      if (stage === '失败后切换') {
        await first.release()
        await visible(m.items.filter({ hasText: '保存失败' }))
        await t.dial(b, '待核实')
      }
      await m.root.getByRole('button', { name: '查看待核实回复' }).click()
      await m.idle()
      await t.choose(b, '看到回复')
      await click('保存到本机')
      await second.held()
      await visible(q('.letter-check.reviewed'))
      const saved = await t.counts(1)
      assert.equal(saved.version, start.version + 1)
      t.result(saved, b, 'seen')
      assert.deepEqual(t.row(saved, a), a)
      await click('重置筛选')
      assert.equal(await t.clear.innerText(), '清理已处理 1')
      await t.preview(b)
      await click('取消')
      assert.deepEqual(await log.clears(), [])
      await t.preview(b)
      if (stale) {
        await log.gate('clearRequest')
        await click('确认清理')
        await log.held()
      }
      if (!fail) {
        await first.release()
        const both = await t.counts(0)
        t.result(both, a, 'missing')
        t.result(both, b, 'seen')
        assert.equal(both.version, saved.version + 1)
        if (stale) {
          await log.release()
          await visible(q('dialog[aria-label="清理已处理的来信？"] [role=alert]'))
          await click('返回收件箱')
          assert.deepEqual(await inspect(), both)
          assert.deepEqual(await log.clears(), [{ ids: [b.id], version: saved.version }])
          await t.clear.click()
          await visible(btn('确认清理'))
          assert.equal(await t.rows.count(), 2)
          for (const l of [a, b]) assert.equal(await t.rows.filter({ hasText: t.type(l) }).count(), 1)
          await click('取消')
        } else {
          assert.equal(await t.rows.count(), 1)
          const after = await t.commit(b, both.version)
          assert.deepEqual(t.row(after, a), t.row(both, a))
        }
      } else {
        const kept = await t.commit(b, saved.version)
        assert.deepEqual(t.row(kept, a), a)
        if (stage === '清理后才失败') await first.release()
        await visible(t.item(a).filter({ hasText: '保存失败' }))
        await t.home(1)
        await visible(t.failure)
        await t.choose(a, '看到回复', true)
        await click('保存到本机')
        await visible(q('.letter-check.reviewed'))
        const retried = await t.counts(0)
        assert.equal(retried.version, kept.version + 1)
        t.result(retried, a, 'seen')
        assert.equal(t.row(retried, b), undefined)
        await click('重置筛选')
      }
      await letter(wx.text).click()
      await visible(draft())
      const beforeLate = await inspect()
      assert.equal(await draft().inputValue(), note)
      // Only now deliver the older success snapshot of the other conversation.
      await second.release()
      assert.deepEqual(await t.counts(0), beforeLate)
      await ctx.waitCount(beforeLate.letters.length)
      assert.equal(await draft().inputValue(), note)
      assert.equal(await q('.social-error').count(), 0)
      assert.equal(await t.item(b).count(), +stale)
      assert.equal(await t.item(a).count(), 1)
      await t.actions(fail ? [a, b, a] : [a, b])
      const completed = await log.completed()
      assert.equal(completed.length, 2)
      assert.deepEqual(
        completed.find((c) => c.id === b.id),
        { id: b.id, version: saved.version, error: false },
      )
      assert.equal(completed.find((c) => c.id === a.id).error, fail)
      await log.restore()
      console.log(
        '通过 · QQ ' +
          t.type(a) +
          '先保存，' +
          stage +
          '，' +
          (stale ? '旧清单拒绝，两条均在' : '只清' + t.type(b)) +
          '，同名同文原信、核实结果和微信草稿正确，迟到回包未回退',
      )
    })
  }
}

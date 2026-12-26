// Verify both sides of the real local handler in a disposable hidden renderer.
// Only the demo platform and the built-in draft generator are used.
import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'
import { inboxReadGate } from './mail-fixture.mjs'
import { suggestionFixture } from './suggestion-fixture.mjs'

async function setup(ctx) {
  const { q, page, visible, click, openDemo, draft, inspect, btn, letter } = ctx
  const s = suggestionFixture(ctx)
  await ctx.size(1180, 800)
  await click('社交消息')
  await openDemo('微信 ClawBot')
  await draft().fill('微信第二版')
  await openDemo('QQ 机器人')
  const [old, wx] = (await inspect()).letters
  const g = await inboxReadGate(ctx)
  const panel = q('dialog[aria-label="重新连接前核对"]')
  const row = (b) => b.letters.find((m) => m.platform === 'qq')
  const link = (b) => b.links.find((l) => l.platform === 'qq')
  async function count(n) {
    const c = await page.evaluate(() => window.companion.socialBadge())
    assert.equal(c.unknown, n)
    assert.equal(c.byPlatform.qq.unknown, n)
  }
  async function cancelReconnect(stay = false) {
    if (stay) {
      await ctx.ipc({ op: 'demoDrop', platform: 'qq' })
      await visible(q('.letter-view').getByText(/原连接已失效/))
      await click('QQ 机器人')
    } else {
      await click('QQ 机器人')
      await click('模拟断线')
      await click('确认模拟断线')
    }
    await visible(q('.old-mail'))
    const dropped = await inspect()
    assert.equal(row(dropped).id, old.id)
    assert.equal(link(dropped).phase, 'error')
    await q('.social-sample button').click()
    await visible(panel)
    assert.equal(await panel.locator('.replace-list>div').count(), 1)
    await click('取消')
    await panel.waitFor({ state: 'hidden' })
    assert.deepEqual(await inspect(), dropped)
    assert.ok(!(await g.ops()).includes('demo'))
    return dropped
  }
  async function reconnect() {
    const before = await inspect()
    const key = row(before).state === 'reviewed' ? old.id + '/' + row(before).outcome : old.id
    await q('.social-sample button').click()
    await click('清空并模拟')
    await visible(draft())
    const after = await inspect(),
      fresh = row(after)
    assert.deepEqual(
      (await g.calls()).filter((c) => c.op === 'demo').map((c) => [c.platform, c.replace]),
      [['qq', [key]]],
    )
    assert.equal(after.version, before.version + 2)
    assert.equal(link(after).phase, 'demo')
    assert.notEqual(fresh.id, old.id)
    for (const k of ['author', 'group', 'text', 'platform', 'peer']) assert.equal(fresh[k], old[k])
    assert.equal(fresh.state, 'pending')
    for (const k of ['attempt', 'attemptedAt', 'reviewedAt', 'outcome', 'answer', 'expired'])
      assert.equal(fresh[k], undefined)
    assert.equal(await draft().inputValue(), '')
    await count(0)
    return fresh
  }
  async function finish() {
    const end = await inspect()
    assert.equal(end.letters.length, 2)
    assert.deepEqual(
      end.letters.find((m) => m.platform === 'weixin'),
      wx,
    )
    assert.equal(link(end).stats.sent, 0)
    assert.equal(await q('.social-error').count(), 0)
    await letter(wx.text).click()
    await s.m.opened(wx.text)
    assert.equal(await draft().inputValue(), '微信第二版')
    assert.deepEqual(await inspect(), end)
    const writes = (await g.ops()).filter((k) => !['read', 'badge', 'cancel'].includes(k))
    assert.deepEqual(
      writes,
      (await g.calls()).map((c) => c.op),
    )
    assert.equal(await g.restore(), 1)
  }
  return { s, g, row, old, count, cancelReconnect, reconnect, finish }
}

for (const mode of ['保留旧信', '请求未执行', '核实已完成']) {
  await offlineWindow('verify-review', async (ctx) => {
    const { q, btn, page, visible, click, inspect, close, letter } = ctx
    const { g, s, old, row, count, cancelReconnect, reconnect, finish } = await setup(ctx)
    const card = q('.letter-check')
    const reviewed = mode === '核实已完成'
    const prepare = async (choice) => {
      await click('记录核实结果')
      await page.getByLabel(choice, { exact: true }).check()
      await page.getByLabel('我已核对模拟内容').check()
    }
    const save = async () =>
      btn('保存到本机').evaluate((el) => {
        el.click()
        el.click()
      })
    await s.m.unknown(old.id, '第一封的尝试')
    await visible(card)
    await prepare('看到回复')
    await g.gate(reviewed ? 'reviewResult' : 'reviewRequest')
    await save()
    await g.held()
    const waiting = card.getByRole('status').filter({ hasText: '正在保存「看到回复」' })
    if (reviewed) await visible(card.filter({ hasText: '本机核实 · 看到回复' }))
    else {
      await visible(waiting)
      await close()
      await click('社交消息')
      await letter(old.text).click()
      await visible(waiting)
      assert.equal(await btn('记录核实结果').count(), 0)
    }
    assert.equal((await g.delayed()).length, reviewed ? 1 : 0)
    const initial = await inspect()
    const dropped = await cancelReconnect()
    await count(reviewed ? 0 : 1)
    assert.equal(row(dropped).attempt, '第一封的尝试')
    assert.equal(row(dropped).state, reviewed ? 'reviewed' : 'unknown')
    const keep = mode === '保留旧信'
    if (keep) {
      await g.release()
      await count(0)
      const marked = await inspect()
      assert.equal(marked.version, dropped.version + 1)
      assert.equal(row(marked).id, old.id)
      assert.equal(row(marked).outcome, 'seen')
      assert.equal(row(marked).attempt, '第一封的尝试')
      await visible(letter(old.text).filter({ hasText: '已核实' }))
    }
    const fresh = await reconnect()
    await ctx.draft().fill('第二封的尝试')
    await page.getByLabel('模拟无回执', { exact: true }).check()
    await click('核对回复')
    await click('确认模拟无回执')
    await visible(card)
    await count(1)
    await prepare('暂未看到')
    const before = await inspect()
    if (!keep) await g.release()
    assert.deepEqual(await inspect(), before)
    await count(1)
    assert.equal(await q('.social-error').count(), 0)
    assert.ok(await page.getByLabel('暂未看到', { exact: true }).isChecked())
    const stale = await g.delayed()
    assert.deepEqual(stale, [
      {
        op: 'reviewReply',
        id: old.id,
        error: !keep && !reviewed,
        draft: false,
        version: keep ? dropped.version + 1 : reviewed ? initial.version : before.version,
      },
    ])
    await save()
    await visible(card.filter({ hasText: '本机核实 · 暂未看到' }))
    const latest = row(await inspect())
    assert.equal(latest.id, fresh.id)
    assert.equal(latest.attempt, '第二封的尝试')
    assert.equal(latest.outcome, 'missing')
    await count(0)
    const ids = (await g.calls()).map((c) => [c.op, c.id ?? c.platform])
    assert.deepEqual(ids, [
      ...['reply', 'confirm', 'reviewReply'].map((op) => [op, old.id]),
      ['demoDrop', 'qq'],
      ['demo', 'qq'],
      ...['reply', 'confirm', 'reviewReply'].map((op) => [op, fresh.id]),
    ])
    await finish()
    console.log(
      '通过 · 人工核实 · ' +
        mode +
        '，原信与新信各一次保存，待核实计数和新选择不串信，微信草稿保留，无补发',
    )
  })
}

for (const mode of ['draftRequest', 'draft', 'draftError', 'adopt']) {
  await offlineWindow('verify-draft', async (ctx) => {
    const { g, s, old, row, count, cancelReconnect, reconnect, finish } = await setup(ctx)
    const { q, click, draft, inspect, visible } = ctx
    const oldBox = await inspect()
    await draft().fill('旧稿')
    if (mode === 'adopt') {
      await s.compare()
      await s.suggestion.fill('没有采用的旧改写')
      await g.gate()
      await s.apply.click()
    } else {
      await g.gate(mode)
      await s.generate()
    }
    await g.held()
    const dropped = await cancelReconnect(mode === 'adopt')
    assert.ok(row(dropped).expired)
    const fresh = await reconnect()
    await draft().fill('新稿')
    const before = await inspect()
    await click('角色拟稿')
    await visible(s.review)
    await g.release()
    await visible(s.review)
    assert.deepEqual(await inspect(), before)
    assert.equal(await q('.social-error').count(), 0)
    assert.equal(await s.dialog.count(), 0)
    assert.equal(await draft().inputValue(), '新稿')
    if (mode !== 'adopt') {
      const rejected = mode === 'draftRequest'
      assert.deepEqual(await g.delayed(), [
        {
          op: 'confirm',
          id: old.id,
          error: rejected,
          draft: !rejected,
          version: rejected ? before.version : oldBox.version,
        },
      ])
    }
    await click('生成本地草稿')
    await visible(s.suggestion)
    assert.equal(await s.original.innerText(), '新稿')
    await s.suggestion.fill('独立改写')
    await s.dialog.getByRole('button', { name: '替换全文' }).click()
    await s.apply.click()
    await s.idle()
    assert.equal(await draft().inputValue(), '独立改写')
    assert.deepEqual(await inspect(), before)
    await count(0)
    assert.deepEqual(
      (await g.calls()).map((c) => [c.op, c.id ?? c.platform]),
      [
        ['draft', old.id],
        ['confirm', old.id],
        ['demoDrop', 'qq'],
        ['demo', 'qq'],
        ['draft', fresh.id],
        ['confirm', fresh.id],
      ],
    )
    await finish()
    const label = {
      draftRequest: '旧确认尚未执行',
      draft: '已生成的回包',
      draftError: '已生成后模拟失败',
      adopt: '未采用的改写',
    }[mode]
    console.log('通过 · 拟稿 · ' + label + '，在新信核对时放行，新确认仍有效，仅新稿可采用，未发出回复')
  })
}

await offlineWindow('draft-offline', async (ctx) => {
  const { g, s, finish } = await setup(ctx)
  await g.gate('draftError')
  await s.generate()
  await g.held()
  await ctx.ipc({ op: 'demoDrop', platform: 'qq' })
  await ctx.visible(ctx.q('.letter-view').getByText(/原连接已失效/))
  const before = await ctx.inspect()
  await g.release()
  assert.deepEqual(await ctx.inspect(), before)
  assert.equal(await ctx.q('.social-error').count(), 0)
  assert.equal(await s.dialog.count(), 0)
  await finish()
  console.log('通过 · 原信失效仍留在读信页，迟到拟稿失败不再显示，未唤回对照窗口')
})

await offlineWindow('review-retry', async (ctx) => {
  const { g, old, s, row, count, finish } = await setup(ctx)
  const { page, btn, click, inspect, visible, q } = ctx
  await s.m.unknown(old.id, '核对失败后仍可查看')
  const before = await inspect()
  await ctx.size(720, 550)
  for (const retry of [false, true]) {
    await click('记录核实结果')
    assert.ok(await btn('保存到本机').isDisabled())
    const check = page.getByLabel('我已核对模拟内容')
    assert.ok(!(await check.isChecked()))
    assert.equal(await q('.letter-check input[type=radio]:checked').count(), 0)
    await page.getByLabel(retry ? '暂未看到' : '看到回复', { exact: true }).check()
    await check.check()
    if (!retry) await g.gate('reviewError')
    await click('保存到本机')
    if (!retry) {
      await g.held()
      await visible(q('.letter-check [role=status]'))
      await g.release()
      await visible(q('.letter-check .social-error').filter({ hasText: '未能保存这条核实结果' }))
      assert.deepEqual(await inspect(), before)
      await count(1)
    }
  }
  await visible(q('.letter-check.reviewed'))
  const after = await inspect()
  assert.equal(after.version, before.version + 1)
  assert.equal(row(after).outcome, 'missing')
  await count(0)
  assert.deepEqual(
    (await g.calls()).map((c) => [c.op, c.id]),
    ['reply', 'confirm', 'reviewReply', 'reviewReply'].map((op) => [op, old.id]),
  )
  await finish()
  console.log('通过 · 模拟核实保存前失败，保留原尝试和待核实数，重新选择并勾选后只记录一次')
})

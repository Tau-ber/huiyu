import assert from 'node:assert/strict'
import { mailFixture } from './mail-fixture.mjs'

export const attempt = '周六一起练习问路吧。'
export const reply = '下周也可以。'
export const stats = (b) => b.links.find((l) => l.platform === 'qq').stats
export const row = (b, l) => b.letters.find((x) => x.id === l.id)
export function receiptControls(ctx, log, wire) {
  const { q, click, btn, inspect, visible, draft, page } = ctx
  const m = mailFixture(ctx)
  const number = (l) => '#' + l.arrival
  const item = (l, rows = q('.letter')) =>
    rows.filter({ has: q('.mail-number').filter({ hasText: new RegExp('^#' + l.arrival + '$') }) })
  const clear = q('.clear-done')
  const rows = q('.clear-preview > div')
  const checkNumber = async (scope, l) =>
    assert.equal(await scope.locator('.mail-number').innerText(), number(l))
  async function open(l, value) {
    assert.ok(Number.isSafeInteger(l.arrival))
    await item(l).click()
    await checkNumber(q('.bot-title'), l)
    assert.equal(await q('.bot-title strong').innerText(), l.author)
    assert.equal(await q('.bot-bubble').innerText(), l.text)
    assert.equal(await item(l).getAttribute('aria-pressed'), 'true')
    if (value !== undefined) assert.equal(await draft().inputValue(), value)
  }
  async function prepare(l, body = attempt) {
    await draft().fill(body)
    await click('核对回复')
    await visible(btn('确认发给对方'))
    await checkNumber(q('.review-peer'), l)
    assert.equal(await q('.review-peer p').innerText(), l.text)
    assert.equal(await q('.social-review').innerText(), body)
    assert.ok(
      (await q('dialog[aria-label="确认回复对象和内容"]').innerText()).includes(
        (l.group ? '群聊 ' : '私聊 ') + l.peer,
      ),
    )
  }
  async function confirm(l, mode = 'missing') {
    await wire.next(mode)
    await click('确认发给对方')
    if (mode === 'late') {
      await visible(item(l).filter({ hasText: '发送中' }))
      await wire.drop()
    }
    await visible(q('.letter-check'))
    const box = await inspect()
    const r = row(box, l)
    assert.deepEqual(r, {
      ...l,
      state: 'unknown',
      attempt,
      attemptedAt: r.attemptedAt,
      ...(mode === 'late' ? { expired: true, working: false } : {}),
    })
    assert.ok(Number.isSafeInteger(r.attemptedAt))
    assert.equal(stats(box).sent, 0)
    assert.equal(await draft().count(), 0)
    await checkNumber(q('.letter-check'), l)
    if (mode === 'missing') await visible(q('.social-error').filter({ hasText: '请到平台核实' }))
    return r
  }
  async function choose(l, outcome) {
    await click('记录核实结果')
    const panel = q('.attempt-detail')
    await checkNumber(panel, l)
    assert.ok((await panel.innerText()).includes((l.group ? '群聊 · ' : '私聊 · ') + l.peer))
    assert.equal(await panel.locator('.attempt-text').innerText(), attempt)
    await page.getByLabel(outcome === 'seen' ? '看到回复' : '暂未看到', { exact: true }).check()
    assert.ok(await btn('保存到本机').isDisabled())
    await page.getByLabel('我已在原平台核对这条回复').check()
  }
  async function save(l, outcome) {
    await click('保存到本机')
    await visible(q('.letter-check.reviewed'))
    const b = await inspect(),
      r = row(b, l)
    assert.deepEqual(r, { ...l, state: 'reviewed', outcome, reviewedAt: r.reviewedAt })
    assert.ok(Number.isFinite(r.reviewedAt))
    assert.equal(stats(b).sent, 0)
    assert.equal(await draft().count(), 0)
    assert.ok((await item(l).innerText()).includes(outcome === 'seen' ? '看到回复' : '暂未看到'))
    return r
  }
  async function preview(l) {
    await clear.click()
    await visible(btn('确认清理'))
    assert.equal(await rows.count(), 1)
    await checkNumber(rows, l)
    assert.deepEqual(await rows.locator('p').allTextContents(), [l.text, '尝试发送 · ' + attempt])
    assert.ok((await rows.innerText()).includes(l.outcome === 'seen' ? '看到回复' : '暂未看到'))
  }
  async function remove(l) {
    const before = await inspect()
    await click('确认清理')
    await rows.first().waitFor({ state: 'hidden' })
    const after = await inspect()
    assert.deepEqual(after, {
      ...before,
      version: before.version + 1,
      letters: before.letters.filter((x) => x.id !== l.id),
    })
    assert.deepEqual(await log.clears(), [{ ids: [l.id], version: before.version }])
  }
  return { m, open, prepare, confirm, choose, save, clear, preview, remove, item, checkNumber }
}

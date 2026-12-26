// For two synthetic QQ letters that cannot be distinguished by author or text.
import assert from 'node:assert/strict'
import { mailFixture } from './mail-fixture.mjs'

export function twinChecks(ctx, log, dm, room) {
  const { q, btn, visible, inspect, page, click, letter, waitCount, close } = ctx
  const m = mailFixture(ctx)
  const card = q('.letter-check')
  const rows = q('.clear-preview > div')
  const type = (l) => (l.group ? '群聊' : '私聊')
  const address = (l) => (l.group ? '群聊 · 周末学习小组' : '私聊')
  const item = (l) => letter(l.text).filter({ hasText: 'QQ ' + type(l) })
  const failure = card.locator('[role=alert]')
  const status = page.getByLabel('筛选状态')
  const clear = q('.clear-done')
  const row = (box, l) => box.letters.find((x) => x.id === l.id)
  assert.notEqual(dm.id, room.id)
  assert.equal(dm.author, room.author)
  assert.equal(dm.text, room.text)
  assert.equal(dm.group, false)
  assert.equal(room.group, true)
  assert.notEqual(dm.peer, room.peer)
  for (const l of [dm, room]) {
    assert.ok(l.demo && l.platform === 'qq' && l.state === 'unknown')
    assert.ok(l.attempt && Number.isFinite(l.attemptedAt))
  }
  async function counts(n) {
    const b = await inspect()
    const c = await page.evaluate(() => window.companion.socialBadge())
    assert.deepEqual([c.version, c.unknown, c.byPlatform.qq.unknown], [b.version, n, n])
    assert.equal(b.letters.filter((l) => l.state === 'unknown').length, n)
    assert.equal(b.links.find((l) => l.platform === 'qq').stats.sent, 0)
    return b
  }
  async function home(n) {
    await close()
    await visible(q('.mail-notice span').filter({ hasText: n + ' 条回复待核实' }))
    await click('去核实')
    await waitCount(n)
    assert.equal(await status.inputValue(), 'unknown')
    assert.ok(await clear.isDisabled())
    await counts(n)
  }
  async function current(l, failed = false) {
    await visible(card)
    await m.opened(l.text)
    assert.equal(await q('.bot-title small.clip').getAttribute('title'), address(l))
    assert.equal(await item(l).getAttribute('aria-pressed'), 'true')
    assert.equal(await card.locator('.attempt-text').innerText(), l.attempt)
    assert.equal(await failure.count(), +failed)
    assert.deepEqual(row(await inspect(), l), l)
  }
  async function choose(l, outcome, failed = false) {
    await current(l, failed)
    await click('记录核实结果')
    const detail = q('.attempt-detail')
    await visible(detail)
    assert.ok((await detail.locator('strong').innerText()).includes(type(l) + ' · ' + l.peer))
    assert.equal(await detail.locator('.attempt-text').innerText(), l.attempt)
    const checked = page.getByLabel('我已核对模拟内容')
    assert.ok(!(await checked.isChecked()))
    assert.equal(await q('.check-options input:checked').count(), 0)
    await page.getByLabel(outcome, { exact: true }).check()
    assert.ok(await btn('保存到本机').isDisabled())
    await checked.check()
  }
  async function preview(l) {
    await clear.click()
    await visible(btn('确认清理'))
    assert.equal(await rows.count(), 1)
    assert.equal(await rows.locator('strong').innerText(), 'QQ · ' + l.author)
    const label = await rows.locator('small').first().innerText()
    assert.ok(label.includes(type(l)) && label.includes('本机核实 · 看到回复'))
    if (l.group) assert.ok((await rows.locator('.clear-address').innerText()).includes(l.peer))
    assert.deepEqual(await rows.locator('p').allTextContents(), [l.text, '尝试发送 · ' + l.attempt])
  }
  async function commit(l, version) {
    const before = await inspect()
    assert.equal(before.version, version)
    await click('确认清理')
    await rows.waitFor({ state: 'hidden' })
    const after = await inspect()
    assert.deepEqual(after, {
      ...before,
      version: version + 1,
      letters: before.letters.filter((x) => x.id !== l.id),
    })
    assert.deepEqual(await log.clears(), [{ ids: [l.id], version }])
    return after
  }
  async function dial(l, label) {
    await visible(m.current)
    assert.ok((await m.current.innerText()).includes('QQ · ' + type(l)))
    assert.ok((await m.current.innerText()).includes(label))
    const p = m.root.locator('.mail-dial-preview')
    assert.ok((await p.innerText()).includes(address(l)))
    assert.equal(await p.locator('.mail-dial-text p').innerText(), l.text)
    assert.ok((await p.locator('.mail-dial-state').innerText()).includes(label))
    assert.equal(await m.list.getAttribute('aria-activedescendant'), await m.current.getAttribute('id'))
  }
  async function actions(expected, withDraft = false) {
    const calls = await log.calls()
    const ids = (op) => calls.filter((x) => x.op === op).map((x) => x.id)
    assert.deepEqual(
      ids('reviewReply'),
      expected.map((l) => l.id),
    )
    // The demo also confirms a local draft before the private reply.
    for (const l of [dm, room]) {
      const history = calls.filter((c) => c.id === l.id && c.op !== 'reviewReply').map((c) => c.op)
      assert.deepEqual(history, [
        ...(withDraft && l.id === dm.id ? ['draft', 'confirm'] : []),
        'reply',
        'confirm',
      ])
    }
  }
  function result(b, l, outcome) {
    const found = row(b, l)
    assert.ok(Number.isFinite(found.reviewedAt))
    assert.deepEqual(found, { ...l, state: 'reviewed', outcome, reviewedAt: found.reviewedAt })
  }
  return {
    m,
    card,
    failure,
    clear,
    rows,
    status,
    type,
    item,
    row,
    counts,
    home,
    current,
    choose,
    preview,
    commit,
    dial,
    actions,
    result,
  }
}

import assert from 'node:assert/strict'
import { suggestionFixture } from './suggestion-fixture.mjs'

// The visible author alone is not an identity. Check it together with the
// conversation and the message captured by the local transport.
export function authorControls(ctx, wire) {
  const { q, click, draft, visible, btn, inspect } = ctx
  const s = suggestionFixture(ctx)
  const { m } = s
  const listItem = (l) =>
    q('.letter')
      .filter({ hasText: l.author })
      .filter({ hasText: l.group ? 'QQ 群聊' : 'QQ 私聊' })
  async function read(l, value) {
    await m.opened(l.text)
    assert.equal(await q('.bot-title strong').innerText(), l.author)
    assert.equal(
      await q('.bot-title small.clip').getAttribute('title'),
      (l.group ? '群聊' : '私聊') + ' · ' + l.peer,
    )
    assert.equal(await listItem(l).getAttribute('aria-pressed'), 'true')
    if (value !== undefined) assert.equal(await draft().inputValue(), value)
  }
  async function open(l, value) {
    await listItem(l).click()
    await read(l, value)
  }
  async function choice(l) {
    await visible(m.current)
    assert.equal(await m.current.locator('strong').innerText(), l.author)
    assert.ok((await m.current.innerText()).includes(l.group ? 'QQ · 群聊' : 'QQ · 私聊'))
    assert.equal(await m.root.locator('.mail-dial-preview strong').innerText(), l.author)
    assert.equal(await m.root.locator('.mail-dial-text p').innerText(), l.text)
    assert.ok((await m.root.locator('.mail-dial-text').innerText()).includes(l.peer))
    assert.equal(await m.list.getAttribute('aria-activedescendant'), await m.current.getAttribute('id'))
  }
  async function press(l, value) {
    await choice(l)
    await m.root.getByTitle('按下旋钮', { exact: true }).click()
    await m.idle()
    await m.replyFocus()
    await read(l, value)
  }
  async function selectBackward(note) {
    await s.select(note.length)
    for (let i = 0; i < 3; i++) await draft().press('Shift+ArrowLeft')
    await range(note, 'backward')
  }
  async function range(note, direction, start = note.length - 3) {
    await m.replyFocus()
    assert.deepEqual(
      await draft().evaluate((el) => [el.value, el.selectionStart, el.selectionEnd, el.selectionDirection]),
      [note, start, note.length, direction],
    )
  }
  async function scope(l) {
    await s.tone.selectOption('ask')
    await click('角色拟稿')
    await visible(s.review)
    const text = await s.review.innerText()
    assert.ok(
      text.includes('本地模拟 · 不联网') &&
        text.includes(l.author) &&
        text.includes(l.peer) &&
        text.includes(l.text),
    )
    assert.ok(text.includes(l.group ? '群聊' : '私聊'))
    await wire.check()
  }
  async function proposal(l, note, edit) {
    await visible(s.suggestion)
    const to = s.dialog.locator('.suggestion-to')
    const text = await to.innerText()
    assert.ok(text.includes(l.author) && text.includes(l.peer) && text.includes(l.group ? '群聊' : '私聊'))
    assert.ok(
      await to.evaluate((e) => e.scrollWidth <= e.clientWidth + 1 && e.scrollHeight <= e.clientHeight + 1),
    )
    assert.equal(await s.original.textContent(), note)
    assert.equal(await s.original.locator('mark').textContent(), note.slice(-3))
    assert.equal(await s.suggestion.inputValue(), '你最想在哪个场景用上日语？')
    await s.suggestion.fill(edit)
    assert.equal(await s.output.textContent(), note.slice(0, -3) + edit)
    assert.equal(await draft().inputValue(), note)
  }
  async function confirmCard(l, value) {
    await visible(s.send)
    const title = await s.send.locator('strong').first().innerText()
    assert.ok(title.includes('QQ') && title.includes((l.group ? '群聊 ' : '私聊 ') + l.peer))
    assert.equal(await s.send.locator('.review-peer small').innerText(), '回复 ' + l.author + ' 的来信')
    assert.equal(await s.send.locator('.review-peer p').innerText(), l.text)
    assert.equal(await s.send.locator('.social-review').innerText(), value)
    await wire.check()
  }
  async function deliver(l, value, twice = false) {
    await confirmCard(l, value)
    const before = await inspect()
    if (twice)
      await btn('确认发给对方').evaluate((el) => {
        el.click()
        el.click()
      })
    else await click('确认发给对方')
    await visible(q('.mine-bot'))
    assert.equal(await q('.mine-bot').innerText(), value)
    await wire.check(l, value)
    const end = await inspect()
    assert.equal(end.links.find((x) => x.platform === 'qq').stats.sent, 1)
    assert.equal(end.version, before.version + 2)
    assert.deepEqual(
      end.letters,
      before.letters.map((x) => (x.id === l.id ? { ...l, state: 'sent', answer: value } : x)),
    )
    return end
  }
  return {
    s,
    m,
    listItem,
    read,
    open,
    press,
    choice,
    selectBackward,
    range,
    scope,
    proposal,
    confirmCard,
    deliver,
  }
}

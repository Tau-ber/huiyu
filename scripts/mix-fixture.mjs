// Shared by the hidden walkthrough, exhaustive selector check and resize test.
// Expected values come from these fixtures, independent of the renderer.
import assert from 'node:assert/strict'
import { basename, dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export const left = {
  name: '白天办公',
  mapping: ['continue', 'stop', 'new', 'prev', 'confirm', 'next', 'mode', 'none', 'phrases'],
  dial: 'person',
}
export const right = {
  name: '夜间写代码',
  mapping: ['stop', 'continue', 'ask', 'next', 'prev', 'confirm', 'memory', 'resume', 'none'],
  dial: 'room',
}
export const words = '等会儿继续聊，这一行先留着。'
const labels = {
  continue: '继续',
  stop: '停止',
  new: '新会话',
  prev: '上一项',
  confirm: '确认',
  next: '下一项',
  mode: '切换模式',
  none: '留空',
  memory: '记忆',
  ask: '快速提问',
  phrases: '聊天常用语',
  inbox: '旋钮选信',
  resume: '续聊清单',
  person: '选择角色',
  room: '选择会话',
}
export const values = (layout) => [...layout.mapping, layout.dial].map((v) => labels[v])
export const position = (i) => (i === 9 ? '旋钮' : 'K0' + (i + 1))
export function expected(mask) {
  return {
    mapping: left.mapping.map((a, i) => (mask & (1 << i) ? right.mapping[i] : a)),
    dial: mask & 512 ? 'room' : 'person',
  }
}
export const differences = (before, after) =>
  values(before).flatMap((a, i) => (a === values(after)[i] ? [] : [[position(i), a, values(after)[i]]]))
export function added(before, after, name, layout) {
  const item = after.items.at(-1)
  assert.ok(item.id && !before.items.some((s) => s.id === item.id))
  assert.notEqual(after.revision, before.revision)
  assert.deepEqual(item, { id: item.id, name, mapping: layout.mapping, dial: layout.dial })
  assert.deepEqual(after, { ...before, revision: after.revision, items: [...before.items, item] })
  return item
}
export async function database(ctx, fn, readOnly = true) {
  const dir = await ctx.app.evaluate(({ app }) => app.getPath('userData'))
  assert.equal(dirname(dir), resolve('.tmp'))
  assert.match(basename(dir), /^(?:mix|input)-[a-z]+-\w{6}$/)
  const db = new DatabaseSync(join(dir, 'companion.sqlite'), { readOnly })
  try {
    const stmt = db.prepare('PRAGMA data_version')
    await fn(db, () => stmt.get().data_version)
  } finally {
    db.close()
  }
}
export function controls(ctx) {
  const { q, visible, click } = ctx
  const modal = () => q('dialog[open]')
  const button = (name) => modal().getByRole('button', { name, exact: true })
  const press = (name) => button(name).click()
  const row = (name) => modal().getByRole('group', { name, exact: true })
  const title = async (name) => {
    await visible(q('dialog[open][aria-label="' + name + '"]'))
    assert.equal(await modal().count(), 1)
  }
  const send = async (cmd) => {
    const r = await ctx.page.evaluate((c) => window.companion.run(c), cmd)
    assert.equal(r.error, undefined)
    return r
  }
  const book = async () => (await send({ op: 'layouts', action: 'list' })).layouts
  const state = async () => {
    const { version, ...data } = (await send({ op: 'read' })).state
    return data
  }
  const change = async (c) =>
    (await send({ op: 'layouts', revision: (await book()).revision, ...c })).layouts
  const draft = () => q('.composer textarea')
  const panel = async () => {
    await q('.navfoot button').filter({ hasText: 'SU7 设备' }).click()
    await visible(q('.layout-tools button:enabled').first())
  }
  const seed = async (pair = [left, right], pin = true) => {
    for (const { name, mapping, dial } of pair) {
      await send({ op: 'map', mapping, dial })
      await change({ action: 'save', name, pin })
    }
    await send({ op: 'map', mapping: left.mapping.with(7, 'resume'), dial: 'room' })
    await send({ op: 'virtual', value: true })
    await ctx.page.reload()
    await visible(draft())
    await draft().fill(words)
    const before = await book()
    assert.deepEqual(
      before.items.slice(0, 2).map(({ id, ...v }) => v),
      pair,
    )
    assert.equal(before.pinned.length, pin ? 2 : 0)
    await panel()
    return before
  }
  const input = () => modal().getByLabel('方案名称', { exact: true })
  const esc = () => ctx.page.keyboard.press('Escape')
  const closed = () => modal().waitFor({ state: 'hidden' })
  const list = async () => {
    await click('我的方案')
    await title('我的方案')
  }
  const compare = async () => {
    await press('对比方案')
    await title('对比方案')
  }
  const mix = async () => {
    await press('组合新方案')
    await title('组合新方案')
    await visible(q('.mix-pad'))
    await ctx.page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '方案名称')
  }
  const take = (index, side) =>
    q('.mix-rows [data-position="' + index + '"] button[data-source="' + side + '"]')
  const pad = (i) => q('.mix-pad button').nth(i)
  const manual = (i) => q('.copy-pad button').nth(i)
  const bind = async (i, label) => {
    await manual(i).click()
    await q('.copy-options,.copy-dials').getByRole('button', { name: label, exact: true }).click()
  }
  const focus = async (el) =>
    assert.ok(await el.evaluate((n) => n === document.activeElement), await el.innerText())
  const rows = (sel = '.layout-diff') =>
    q(sel + ' tbody tr').evaluateAll((trs) =>
      trs.map((t) => Array.from(t.children, (c) => c.textContent).filter(Boolean)),
    )
  const board = async (value) =>
    assert.deepEqual(await q('.mix-pad strong').allTextContents(), values(value))
  const review = async (a, b, result) => {
    await press('核对组合')
    await visible(q('.mix-table'))
    const actual = await q('.mix-table tbody tr').evaluateAll((trs) =>
      trs.map((t) => [
        ...Array.from(t.children)
          .slice(0, 3)
          .map((n) => n.textContent),
        t.querySelector('span').textContent,
        t.querySelector('strong').textContent,
      ]),
    )
    const expected = values(result).map((action, i) => {
      const x = values(a)[i],
        y = values(b)[i]
      return [
        position(i),
        x,
        y,
        action === x ? (x === y ? '共用' : 'A') : action === y ? 'B' : '自定',
        action,
      ]
    })
    assert.deepEqual(actual, expected)
  }
  const fit = async (name) => {
    await modal().evaluate(async (root) => {
      await Promise.allSettled(root.getAnimations({ subtree: true }).map((a) => a.finished))
    })
    const issues = await modal().evaluate((root) => {
      const problems = []
      const b = root.getBoundingClientRect()
      if (b.top < 0 || b.left < 0 || b.right > innerWidth + 1 || b.bottom > innerHeight + 1)
        problems.push(['outside', b.width, b.height])
      const check =
        '.layout-compare-foot,.layout-copy-dialog,.layout-copy-result,.copy-identity,.copy-summary,.copy-footer,.copy-error,.copy-content,.mix-editor,.mix-result,.mix-picker,.mix-options,.mix-sources,.mix-sources strong,.mix-rows,.mix-tip,.mix-table,.copy-review,.layout-body,.layout-foot,button'
      for (const el of [root, ...root.querySelectorAll(check)]) {
        if (
          el.clientWidth &&
          (el.scrollWidth > el.clientWidth + 2 ||
            (!el.matches('.mix-rows,.copy-review,.layout-body') && el.scrollHeight > el.clientHeight + 2))
        )
          problems.push([el.className, el.scrollWidth, el.clientWidth, el.scrollHeight, el.clientHeight])
      }
      return problems
    })
    assert.deepEqual(issues, [], name + ' ' + JSON.stringify(issues))
    if (name && process.env.SU7_SHOTS) {
      await q('.toast').waitFor({ state: 'hidden' })
      await ctx.shot('mix-' + name)
    }
  }
  return {
    modal,
    button,
    press,
    row,
    title,
    send,
    book,
    state,
    change,
    draft,
    panel,
    seed,
    input,
    esc,
    closed,
    list,
    compare,
    mix,
    take,
    pad,
    manual,
    bind,
    focus,
    rows,
    board,
    review,
    fit,
  }
}

// Stress the interactive controls against long names, short viewports and
// independent incoming data. All input is scoped to the isolated test page.
import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'
import { added, controls, expected, left, right, words } from './mix-fixture.mjs'

const sizes = [
  [720, 550],
  [720, 600],
  [720, 649],
  [720, 650],
  [720, 651],
  [720, 707],
  [720, 708],
  [720, 709],
  [735, 706],
  [744, 708],
  [778, 709],
  [779, 710],
  [800, 600],
  [800, 800],
  [1024, 768],
  [1440, 900],
]
const prefix = '聊天与代码复盘'.repeat(3) + '方案'
const a = { ...left, name: prefix + '甲' }
const b = { ...right, name: prefix + '乙' }
const name = prefix + '丙'
assert.equal([...name].length, 24)
await offlineWindow('mix-live', async (ctx) => {
  const { page, visible, q, size, ipc } = ctx
  const {
    seed,
    state,
    book,
    change,
    send,
    draft,
    list,
    compare,
    mix,
    press,
    button,
    input,
    pad,
    manual,
    bind,
    take,
    board,
    fit,
    review,
    esc,
    title,
    closed,
    modal,
  } = controls(ctx)
  let checked = 0
  let frames = 0
  const verify = async (label, snapshot) => {
    for (const [w, h] of sizes) {
      await size(w, h)
      const { count, bad } = await modal().evaluate(async (root) => {
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        const bad = []
        let count = 0
        for (const n of root.querySelectorAll('button:enabled,input:enabled')) {
          if (n.getAttribute('aria-disabled') === 'true') continue
          n.scrollIntoView({ block: 'nearest', behavior: 'instant' })
          const r = n.getBoundingClientRect()
          const center = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
          if (!n.contains(center)) bad.push(['blocked', n.ariaLabel || n.title || n.innerText])
          count++
        }
        for (const scroller of root.querySelectorAll('.mix-rows, .copy-review,.layout-compare-rows')) {
          scroller.scrollTop = scroller.scrollHeight
          const end = scroller.querySelector('[data-position="9"],tbody tr:last-child')
          const dialAtEnd = !scroller.querySelector('.layout-diff')
          const last = end?.getBoundingClientRect()
          const frame = scroller.getBoundingClientRect()
          const header = scroller.querySelector('thead th')?.getBoundingClientRect()
          if (
            !last ||
            (dialAtEnd && !end.textContent.includes('旋钮')) ||
            last.bottom > frame.bottom + 1 ||
            last.top < (header?.bottom ?? frame.top) - 1
          )
            bad.push(['end', scroller.className, last?.top, header?.bottom, last?.bottom, frame.bottom])
          scroller.scrollTop = 0
        }
        for (const n of root.querySelectorAll(
          '.mix-sources strong,.mix-caption,.mix-detail,.mix-table th,.layout-compare-names strong,.copy-preview-name strong,.layout-copy-result strong,.copy-identity,.copy-discard',
        )) {
          if (n.clientWidth && (n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1))
            bad.push(['clipped', n.className, n.innerText])
        }
        return { bad, count }
      })
      assert.deepEqual(bad, [], [label, w, h, JSON.stringify(bad)].join(' '))
      try {
        await fit(w === 720 && h === 550 ? snapshot : undefined)
      } catch (err) {
        throw new Error(label + ' ' + w + ' × ' + h + ' ' + err.message)
      }
      checked += count
      frames++
    }
  }
  const original = await seed([a, b])
  const initial = await state()
  await list()
  await compare()
  await press('只看差异')
  await verify('差异表')
  await mix()
  const suggestion = await input().inputValue()
  assert.ok(suggestion.includes('甲') && suggestion.includes('乙') && [...suggestion].length <= 24)
  for (const i of [1, 3, 5, 7, 9]) await take(i, 'B').click()
  const half = expected(682)
  await board(half)
  await input().fill(name)
  await input().evaluate((el) => el.setSelectionRange(4, 8))
  const prompt = '本地模拟。给我一个今晚能完成的小任务。'
  const reply = await send({ op: 'send', service: 'demo', room: initial.room, text: prompt })
  assert.ok(reply.sent)
  assert.equal(reply.state.lines.at(-1).status, 'stream')
  for (const platform of ['qq', 'weixin', 'telegram']) await ipc({ op: 'demo', platform })
  const incoming = await ipc({ op: 'example', platform: 'qq', actor: '阿远', text: '模拟消息，晚点再聊。' })
  assert.equal(incoming.inbox.letters.length, 4)
  await visible(q('.mail-notice').filter({ hasText: '4 条社交消息待回复' }))
  await visible(q('.theirs[data-status=done]'))
  assert.deepEqual(
    await input().evaluate((el) => [
      el.value,
      el === document.activeElement,
      el.selectionStart,
      el.selectionEnd,
    ]),
    [name, true, 4, 8],
  )
  await board(half)
  await press('撤销')
  await board(expected(170))
  await press('重做')
  await board(half)
  await verify('十处选用', 'long')
  await pad(4).click()
  await bind(4, '记忆')
  await verify('动作面板')
  await press('对调按键')
  await verify('对调预览')
  await esc()
  await manual(9).click()
  await verify('旋钮')
  await esc()
  const custom = { ...half, mapping: half.mapping.with(4, 'memory') }
  await board(custom)
  await review(a, b, custom)
  await verify('长名称核对', 'long-review')
  await press('对比当前')
  await verify('对比当前')
  await press('对照来源')
  assert.deepEqual(await book(), original)
  const renamed = await change({ action: 'rename', id: original.items[0].id, name: prefix + '丁' })
  await press('保存方案')
  await visible(button('刷新方案'))
  await verify('冲突')
  await press('刷新方案')
  await visible(q('.mix-table th').filter({ hasText: prefix + '丁' }))
  await press('返回编辑')
  await board(custom)
  await press('取消')
  await title('放弃组合？')
  await verify('确认放弃')
  await press('继续编辑')
  await input().press('Meta+Enter')
  await title('我的方案')
  await visible(button('对比 B'))
  const saved = await book()
  added(renamed, saved, name, custom)
  await verify('新增组合')
  await press('对比 B')
  await verify('返回对比')
  await esc()
  await esc()
  await closed()
  assert.deepEqual(await book(), saved)
  assert.equal(await draft().inputValue(), words)
  // The short selector has room for inline current → new details. Force
  // both long unbroken Latin names and a compact window near each threshold.
  const captions = ['W'.repeat(23) + 'X', 'W'.repeat(23) + 'Y']
  for (const [i, caption] of captions.entries()) {
    await change({
      action: 'copy',
      id: saved.items[0].id,
      name: caption,
      dial: 'room',
      changes: i ? [{ index: 2, action: 'ask' }] : [],
    })
  }
  const prepared = await book()
  await page.reload()
  await visible(draft())
  await draft().fill(words)
  await controls(ctx).panel()
  for (const [i, caption] of captions.entries()) {
    await list()
    await compare()
    await q('.layout-compare-names button').nth(1).click()
    await q('.layout-compare-options [role=option]').filter({ hasText: caption }).click()
    await mix()
    await take(9, 'B').click()
    for (const j of [0, 1, 4]) {
      await pad(j).click()
      await bind(j, '快速提问')
      await press('返回选用')
    }
    await verify('只有 ' + (i + 1) + ' 处不同')
    await press('取消')
    await press('放弃组合')
    await esc()
    await esc()
    await closed()
    assert.deepEqual(await book(), prepared)
  }
  assert.equal(await draft().inputValue(), words)
  const done = await state()
  assert.equal(done.room, initial.room)
  assert.equal(done.lines.length, 2)
  assert.equal(done.lines[0].content, prompt)
  assert.equal(done.lines[1].status, 'done')
  assert.deepEqual((await ctx.inspect()).letters, incoming.inbox.letters)
  assert.ok(incoming.inbox.letters.every((m) => m.demo && m.state === 'pending' && !m.attempt && !m.answer))
  assert.equal(frames, sizes.length * 13)
  assert.ok(checked > 0)
  console.log(
    '通过 · 组合时本地流式回复与三平台四封模拟来信并发到达，选区、选择、草稿、撤销均保留，零社交发送。两侧名称仅末字不同，' +
      sizes.length +
      ' 种窗口 × 13 个页面，共 ' +
      frames +
      ' 个状态、' +
      checked +
      ' 个可用控件逐一命中',
  )
})

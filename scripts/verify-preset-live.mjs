// Exercise the first-run path while the same hidden renderer receives a demo
// reply and four inbox updates. Only the isolated page receives input.
import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'

const sizes = [
  [720, 550],
  [720, 600],
  [720, 649],
  [720, 650],
  [720, 651],
  [735, 706],
  [744, 708],
  [778, 709],
  [779, 710],
  [800, 600],
  [1024, 768],
  [1440, 900],
]

await offlineWindow('preset-live', async (ctx) => {
  const { page, click, q, visible, size, ipc } = ctx
  const run = async (c) => {
    const result = await page.evaluate((c) => window.companion.run(c), c)
    assert.equal(result.error, undefined)
    return result
  }
  const book = async () => (await run({ op: 'layouts', action: 'list' })).layouts
  const original = await book()
  const state = async () => (await run({ op: 'read' })).state
  const initial = await state()
  assert.equal(initial.service, 'demo')
  const draft = q('.composer textarea')
  const words = '这条只写到一半，不要发送。'
  const name = '复盘'.repeat(11) + '周五'
  const prompt = '本机模拟测试。给我一个今天能做的小改动。'
  let checked = 0
  let frames = 0

  async function checkDialog(label) {
    for (const [w, h] of sizes) {
      await size(w, h)
      const result = await q('dialog[open]').evaluate(async (root) => {
        await Promise.allSettled(root.getAnimations({ subtree: true }).map((a) => a.finished))
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        const bad = []
        const bounds = root.getBoundingClientRect()
        if (
          bounds.top < 0 ||
          bounds.left < 0 ||
          bounds.right > innerWidth + 1 ||
          bounds.bottom > innerHeight + 1
        )
          bad.push(['dialog', bounds.width, bounds.height])
        const selectors =
          '.layout-body,.layout-starters,.layout-compare,.layout-compare-names,.layout-compare-names strong,.layout-copy-result,.copy-content,.copy-discard,.copy-pad,.copy-dials,.copy-options,.copy-review,.copy-identity,.layout-foot,.copy-footer,.layout-compare-rows,button'
        for (const n of [root, ...root.querySelectorAll(selectors)]) {
          if (!n.clientWidth || !n.clientHeight) continue
          if (
            n.scrollWidth > n.clientWidth + 2 ||
            (!n.matches('.layout-body,.copy-review,.layout-compare-rows') &&
              n.scrollHeight > n.clientHeight + 2)
          )
            bad.push([
              'overflow',
              n.className || n.innerText,
              n.clientWidth,
              n.scrollWidth,
              n.clientHeight,
              n.scrollHeight,
            ])
        }
        const targets = root.querySelectorAll('button:enabled,input:enabled')
        for (const n of targets) {
          if (n.getAttribute('aria-disabled') === 'true') continue
          n.scrollIntoView({ block: 'nearest', behavior: 'instant' })
          const box = n.getBoundingClientRect()
          const target = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
          if (!n.contains(target)) bad.push(['blocked', n.title || n.innerText])
        }
        const scroll = root.querySelector('.copy-review,.layout-compare-rows')
        if (scroll) {
          scroll.scrollTop = scroll.scrollHeight
          const end = scroll.querySelector('tbody tr:last-child')
          if (
            !end ||
            end.querySelector('th').textContent !== '旋钮' ||
            end.getBoundingClientRect().bottom > scroll.getBoundingClientRect().bottom + 1
          )
            bad.push(['unreachable-end', scroll.className])
          scroll.scrollTop = 0
        }
        return { bad, count: targets.length }
      })
      assert.deepEqual(result.bad, [], [label, w, h, JSON.stringify(result.bad)].join(' '))
      frames++
      checked += result.count
    }
  }
  await draft.fill(words)
  await q('.navfoot button').filter({ hasText: 'SU7 设备' }).click()
  await click('我的方案')
  await visible(q('.layout-starters'))
  await checkDialog('首次新建')
  await click('从编程新建')
  const input = page.getByLabel('方案名称', { exact: true })
  const pad = (i) => q('.copy-pad button').nth(i)
  const choices = [
    '留空',
    '记忆',
    '切换模式',
    '继续',
    '下一项',
    '上一项',
    '聊天常用语',
    '续聊清单',
    '新会话',
    '选择角色',
  ]
  for (const [i, text] of choices.entries()) {
    await pad(i).click()
    await q('.copy-options,.copy-dials').getByRole('button', { name: text, exact: true }).click()
  }
  await pad(7).click()
  await input.fill(name)
  await input.evaluate((el) => el.setSelectionRange(3, 7))
  const result = await run({ op: 'send', service: initial.service, room: initial.room, text: prompt })
  assert.ok(result.sent)
  assert.equal(result.state.lines.at(-1).status, 'stream')
  for (const platform of ['qq', 'weixin', 'telegram']) await ipc({ op: 'demo', platform })
  const incoming = await ipc({
    op: 'example',
    platform: 'qq',
    actor: '阿远',
    text: '模拟消息，留待稍后回复。',
  })
  assert.equal(incoming.inbox.letters.length, 4)
  await visible(q('.mail-notice').filter({ hasText: '4 条社交消息待回复' }))
  await visible(q('.theirs[data-status=done]'))
  assert.deepEqual(
    await input.evaluate((el) => [
      el.value,
      el === document.activeElement,
      el.selectionStart,
      el.selectionEnd,
    ]),
    [name, true, 3, 7],
  )
  assert.deepEqual(await q('.copy-pad strong').allTextContents(), choices)
  assert.equal(await q('.copy-pad button[aria-pressed=true] small').textContent(), 'K08')
  await click('撤销')
  assert.equal(await q('.copy-pad [data-changed=true]').count(), 9)
  await click('重做')
  assert.equal(await q('.copy-pad [data-changed=true]').count(), 10)
  await pad(7).click()
  await checkDialog('十处都不同')
  await click('查看差异')
  assert.equal(await q('.copy-review tbody tr').count(), 10)
  await checkDialog('核对变化')
  assert.deepEqual(await book(), original)
  await click('保存方案')
  await visible(q('.layout-copy-compare'))
  await checkDialog('首个方案')
  const added = await book()
  const item = added.items[0]
  assert.deepEqual(added, {
    ...original,
    revision: added.revision,
    items: [
      {
        name,
        id: item.id,
        mapping: ['none', 'memory', 'mode', 'continue', 'next', 'prev', 'phrases', 'resume', 'new'],
        dial: 'person',
      },
    ],
  })
  await click('对比内置方案')
  await visible(q('.layout-compare-maps'))
  await checkDialog('初始双图')
  await click('交换左右')
  await click('只看差异')
  assert.equal(await q('.layout-compare-rows tbody tr').count(), 10)
  await checkDialog('反向差异')
  await page.keyboard.press('Escape')
  await page.getByRole('group', { name, exact: true }).getByText('预览切换', { exact: true }).click()
  await visible(q('.layout-diff tbody'))
  await checkDialog('切换前预览')
  await page.keyboard.press('Escape')
  await visible(q('.layout-starters'))
  await page.keyboard.press('Escape')
  await q('dialog[open]').waitFor({ state: 'hidden' })
  assert.deepEqual(await book(), added)
  assert.equal(await draft.inputValue(), words)
  const done = await state()
  assert.equal(done.lines.length, 2)
  assert.equal(done.lines[0].content, prompt)
  assert.equal(done.lines[1].status, 'done')
  assert.equal(done.room, initial.room)
  assert.deepEqual((await ctx.inspect()).letters, incoming.inbox.letters)
  assert.ok(incoming.inbox.letters.every((m) => m.demo && m.state === 'pending' && !m.attempt && !m.answer))
  assert.equal(frames, 84)
  assert.ok(checked > 0)
  console.log(
    '通过 · 从编程新建时收到本地流式回复和三平台四封模拟来信，输入选区、十处修改和撤销均保留。12 种窗口 × 7 个页面，共 84 个状态、' +
      checked +
      ' 个控件，无社交发送',
  )
})

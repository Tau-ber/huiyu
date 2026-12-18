// Resize an open copy with two full-length names and all ten positions
// changed. The page is hidden, so DOM hit testing needs no system pointer.
import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'
const sizes = [
  [720, 550],
  [722, 556],
  [735, 620],
  [720, 675],
  [720, 706],
  [720, 707],
  [720, 708],
  [720, 709],
  [720, 755],
  [740, 865],
  [778, 710],
  [779, 712],
  [800, 600],
  [940, 732],
  [1024, 768],
  [1180, 795],
  [1280, 900],
  [1440, 900],
]
await offlineWindow('copy-fit', async ({ page, q, click, size, visible }) => {
  const run = async (c) => {
    const r = await page.evaluate((c) => window.companion.run(c), c)
    assert.equal(r.error, undefined)
    return r.layouts
  }
  const book = () => run({ op: 'layouts', action: 'list' })
  const mapping = ['continue', 'stop', 'new', 'prev', 'confirm', 'next', 'mode', 'resume', 'phrases']
  await run({ op: 'map', mapping, dial: 'person' })
  const saved = await run({
    op: 'layouts',
    action: 'save',
    name: '极'.repeat(24),
    revision: (await book()).revision,
  })
  await page.reload()
  await visible(q('.composer textarea'))
  await q('.navfoot button').filter({ hasText: 'SU7 设备' }).click()
  await click('我的方案')
  await q('.layout-copy').click()
  await visible(q('.copy-pad'))
  const input = page.getByLabel('副本名称', { exact: true })
  await input.fill('编'.repeat(24))
  const pad = (i) => q('.copy-pad button').nth(i)
  for (const [i, s] of [
    '新会话',
    '快速提问',
    '记忆',
    '切换模式',
    '下一项',
    '上一项',
    '确认',
    '聊天常用语',
    '继续',
    '选择会话',
  ].entries()) {
    await pad(i).click()
    await q('.copy-options,.copy-dials').getByRole('button', { name: s, exact: true }).click()
  }
  let controls = 0
  let frames = 0
  const issues = []
  async function fit(mode) {
    for (const [w, h] of sizes) {
      await size(w, h)
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
      const outcome = await page.evaluate(async () => {
        const doc = document.querySelector('dialog[open]')
        const problems = []
        const sel =
          '.copy-identity,.copy-identity strong,.copy-identity label,.copy-keyboard,.copy-options,.copy-dials,.copy-pad,.copy-content,.copy-heading,.copy-context,.copy-tools,.copy-summary,.copy-editor,.copy-footer,.copy-revert,.copy-swap-preview,.copy-swap-preview .row,.copy-error,.copy-preview-name,.copy-review,.layout-copy-dialog,button'
        if (!doc) throw new Error('弹窗意外关闭')
        const nodes = [doc, ...doc.querySelectorAll(sel)].filter((x) => x.clientWidth && x.clientHeight)
        for (const n of nodes) {
          const b = n.getBoundingClientRect()
          const id = (n.className || n.textContent || n.tagName).slice(0, 35)
          if (b.top < -1 || b.bottom > innerHeight + 1 || b.left < -1 || b.right > innerWidth + 1)
            problems.push(['out', id, b.left, b.right, b.top, b.bottom])
          if (
            n.scrollWidth > n.clientWidth + 2 ||
            (!n.matches('.copy-review') && n.scrollHeight > n.clientHeight + 2)
          )
            problems.push(['overflow', id, n.scrollWidth, n.clientWidth, n.scrollHeight, n.clientHeight])
        }
        const buttons = [...doc.querySelectorAll('button:not(:disabled),input')].filter(
          (n) => n.getAttribute('aria-disabled') !== 'true',
        )
        for (const n of buttons) {
          const b = n.getBoundingClientRect()
          if (!n.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)))
            problems.push(['covered', n.title || n.textContent])
        }
        const r = doc.querySelector('.copy-review')
        if (r) {
          r.scrollTop = r.scrollHeight
          await new Promise((a) => requestAnimationFrame(a))
          const ds = r.getBoundingClientRect(),
            head = r.querySelector('thead th')
          const end = r.querySelector('tbody tr:last-child')
          if (
            end.textContent.indexOf('旋钮') === -1 ||
            end.getBoundingClientRect().bottom > ds.bottom + 1 ||
            head.getBoundingClientRect().top < ds.top - 1
          )
            problems.push(['review', ds.bottom, end.getBoundingClientRect().bottom])
        }
        return { viewport: [innerWidth, innerHeight], problems, controls: buttons.length }
      })
      if (outcome.problems.length) issues.push([mode, outcome])
      controls += outcome.controls
      frames++
    }
  }
  await pad(8).click()
  await visible(q('.copy-summary strong').filter({ hasText: '10 处修改' }))
  await fit('edit')
  await click('对调按键')
  await pad(7).focus()
  await visible(q('.copy-swap-preview .row').first())
  await fit('swap')
  await click('取消对调')
  await pad(9).click()
  await visible(q('.copy-dials'))
  await fit('dial')
  await click('查看差异')
  await visible(q('.copy-review'))
  assert.equal(await q('.copy-review tbody tr').count(), 10)
  await fit('review')
  await click('返回编辑')
  await input.fill('极'.repeat(24))
  await visible(q('.copy-footer [role=alert]'))
  await fit('conflict')
  await q('.copy-footer').getByRole('button', { name: '取消', exact: true }).click()
  await visible(q('.copy-discard'))
  await fit('discard')
  await click('放弃副本')
  await visible(q('.layout-copy'))
  assert.deepEqual(await book(), saved)
  assert.equal(frames, 108)
  assert.ok(controls > 0)
  assert.deepEqual(issues, [], JSON.stringify(issues.slice(0, 4)))
  console.log('通过 · 18 种尺寸、6 种副本页面共 108 个状态，检查 ' + controls + ' 个控件，未发现越界或遮挡')
})

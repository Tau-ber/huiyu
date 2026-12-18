// Hidden pages and disposable stores only. No native keyboard or mouse events.
import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'

function controls(ctx) {
  const { q, btn, click, visible } = ctx
  const run = async (command = { op: 'layouts', action: 'list' }) => {
    const result = await ctx.page.evaluate((c) => window.companion.run(c), command)
    assert.equal(result.error, undefined)
    return result
  }
  const read = async () => (await run({ op: 'read' })).state
  const book = async () => (await run()).layouts
  const edit = async (edit) =>
    (await run({ op: 'layouts', revision: (await book()).revision, ...edit })).layouts
  const modal = () => q('dialog[open]')
  const title = (name) => visible(q('dialog[open][aria-label="' + name + '"]'))
  const close = () => modal().waitFor({ state: 'hidden' })
  const escape = () => ctx.page.keyboard.press('Escape')
  const action = (name) => modal().getByRole('button', { name, exact: true })
  const entry = (name) => modal().getByRole('group', { name, exact: true })
  const pin = (name) => entry(name).locator('.layout-pin-toggle')
  const input = () => ctx.page.getByLabel('方案名称', { exact: true })
  const checkbox = () => ctx.page.getByLabel('同时固定到设备面板', { exact: true })
  const draft = () => q('.composer textarea')
  const device = async () => {
    await q('.navfoot button').filter({ hasText: 'SU7 设备' }).click()
    await visible(q('.layout-tools button:enabled').first())
  }
  const manage = async () => {
    await click('我的方案')
    await title('我的方案')
  }
  const names = async (items, inside = false) => {
    const selector = inside ? '.layout-pin-slots .layout-pin-name' : '.layout-pins button .layout-pin-name'
    await ctx.page.waitForFunction(
      ({ selector, items }) => {
        const text = Array.from(document.querySelectorAll(selector), (item) => item.textContent)
        return JSON.stringify(text) === JSON.stringify(items)
      },
      { selector, items },
    )
    const b = await book()
    assert.deepEqual(
      b.pinned.map((id) => b.items.find((item) => item.id === id).name),
      items,
    )
  }
  const fit = async () => {
    const issues = await ctx.page.evaluate(() => {
      const d = document.querySelector('dialog[open]')
      const nodes = document.querySelectorAll(
        'dialog[open],.layout-pin-manager,.layout-pin-slots,.layout-pin-slots>.row,.layout-entry,.layout-body,.layout-foot,.layout-pin-replace label,.layout-tools,.layout-pins,.layout-pins button,.layout-pin-save,.su7-device',
      )
      const overflow = Array.from(nodes)
        .filter((node) => node.clientWidth && node.scrollWidth > node.clientWidth + 2)
        .map((node) => node.className || node.tagName)
      if (
        d &&
        (d.scrollHeight > d.clientHeight + 2 ||
          d.getBoundingClientRect().bottom > innerHeight ||
          d.getBoundingClientRect().top < 0)
      )
        overflow.push('dialog height')
      return overflow
    })
    assert.deepEqual(issues, [])
  }
  const shot = async (name) => {
    await fit()
    if (!process.env.SU7_SHOTS) return
    await q('.toast').waitFor({ state: 'hidden' })
    await ctx.shot(name)
  }
  const save = async (label, pin = false) => {
    await click('保存当前')
    await title('保存当前方案')
    await input().fill(label)
    assert.equal(await checkbox().isChecked(), false)
    if (pin) await checkbox().press('Space')
    assert.equal(await checkbox().isChecked(), pin)
    await fit()
    await action('保存方案').click()
    await close()
  }
  return {
    run,
    read,
    book,
    edit,
    modal,
    title,
    close,
    escape,
    action,
    entry,
    pin,
    input,
    checkbox,
    draft,
    device,
    manage,
    names,
    fit,
    shot,
    save,
  }
}

await offlineWindow('layout-pins', async (ctx) => {
  const { q, btn, click, visible, size } = ctx
  const {
    read,
    book,
    edit,
    modal,
    title,
    close,
    escape,
    action,
    entry,
    pin,
    input,
    checkbox,
    draft,
    device,
    manage,
    names,
    fit,
    shot,
    save,
  } = controls(ctx)
  await size(1180, 900)
  const words = '等我写完再发，先换一套键位。'
  await draft().fill(words)
  await device()
  await names([])
  assert.equal(await q('.layout-pins').count(), 0)
  await ctx.page.getByLabel('启用虚拟九键与旋钮').click()
  await visible(q('.keys button[data-action="continue"]:enabled'))
  await save('原始设置')
  await names([])
  await q('.su7-device summary').click()
  for (const [n, action] of [
    [3, 'phrases'],
    [7, 'resume'],
  ]) {
    await ctx.page.getByLabel('K0' + n + ' 映射', { exact: true }).selectOption(action)
    await visible(q('.keys button[data-action="' + action + '"]'))
  }
  await q('.su7-device summary').click()
  const chatting = (await book()).current
  await click('保存当前')
  await title('保存当前方案')
  await input().fill('取消保存')
  await checkbox().click()
  await escape()
  await close()
  assert.equal((await book()).items.length, 1)
  await names([])
  await save('晚间聊天', true)
  await names(['晚间聊天'])
  await click('查看固定方案 晚间聊天')
  await title('查看方案')
  await visible(q('.layout-diagram'))
  assert.equal(await action('应用方案').count(), 0)
  await action('返回').click()
  await close()
  await q('.su7-presets').getByText('编程', { exact: true }).click()
  await action('应用方案').click()
  await close()
  const coding = (await book()).current
  await save('代码排错')
  const before = await book()
  await manage()
  await names(['晚间聊天'], true)
  await pin('代码排错').press('Enter')
  await names(['晚间聊天', '代码排错'], true)
  assert.equal(await pin('代码排错').getAttribute('aria-pressed'), 'true')
  assert.ok(await pin('代码排错').evaluate((el) => document.activeElement === el), 'pin focus')
  await action('交换顺序').press('Enter')
  await names(['代码排错', '晚间聊天'], true)
  assert.ok(await action('交换顺序').evaluate((el) => document.activeElement === el), 'swap focus')
  await shot('pins-library')
  await escape()
  await close()
  await names(['代码排错', '晚间聊天'])
  const swapped = await book()
  for (const key of ['items', 'current', 'previous', 'damaged']) assert.deepEqual(swapped[key], before[key])
  assert.equal(await draft().inputValue(), words)
  await q('aside .pane').evaluate((el) => (el.scrollTop = 0))
  await shot('pins-device')
  console.log(
    '通过 · 默认无固定入口，取消保存无副作用。可保存时一起固定或从列表用键盘固定，交换顺序不改方案与恢复点',
  )

  await btn('预览固定方案 晚间聊天').press('Enter')
  await title('切换方案')
  assert.deepEqual(await modal().locator('tbody th').allTextContents(), ['K03', 'K07', '旋钮'])
  await q('.keys button').first().dispatchEvent('click')
  await escape()
  await close()
  assert.deepEqual(await book(), swapped)
  await click('预览固定方案 晚间聊天')
  await title('切换方案')
  await shot('pins-preview')
  await action('应用方案').click()
  await close()
  await visible(btn('查看固定方案 晚间聊天'))
  const applied = await book()
  assert.deepEqual(applied.current, chatting)
  assert.deepEqual(applied.previous, coding)
  await click('恢复上次')
  await action('确认恢复').click()
  await close()
  assert.deepEqual(await book(), swapped)
  const current = await read()
  assert.equal(current.virtual, true)
  assert.equal(current.mode, '陪伴')
  assert.equal(current.lines.length, 0)
  assert.equal(await draft().inputValue(), words)
  console.log(
    '通过 · 面板直达差异，已匹配项只读。按键和取消均不误发，确认后整套生效，再次恢复，草稿和当前聊天不变',
  )

  await ctx.restart()
  await size(720, 550)
  await device()
  await names(['代码排错', '晚间聊天'])
  assert.deepEqual(await book(), swapped)
  await click('保存当前')
  await title('保存当前方案')
  assert.equal(await checkbox().isDisabled(), true)
  await input().fill('普通保存可用')
  assert.equal(await action('保存方案').isDisabled(), false)
  await fit()
  await escape()
  await close()
  await manage()
  await pin('原始设置').click()
  await title('替换固定位置')
  assert.equal(await action('确认替换').isDisabled(), true)
  await ctx.page.getByLabel('替换位置 2 晚间聊天', { exact: true }).click()
  await shot('pins-replace')
  await escape()
  await title('我的方案')
  assert.deepEqual(await book(), swapped)
  await pin('原始设置').click()
  await title('替换固定位置')
  assert.equal(await action('确认替换').isDisabled(), true)
  await ctx.page.getByLabel('替换位置 2 晚间聊天', { exact: true }).press('Space')
  await action('确认替换').click()
  await names(['代码排错', '原始设置'], true)
  assert.deepEqual((await book()).items, swapped.items)
  await visible(entry('晚间聊天'))
  await shot('pins-small')
  console.log(
    '通过 · 重启后顺序保持，720 × 550 满两项仍可普通保存，替换必须先选位置，取消或替换均保留原副本',
  )

  await entry('原始设置').getByTitle('重命名').click()
  await input().fill('回到默认')
  await action('确认改名').click()
  await names(['代码排错', '回到默认'], true)
  await entry('回到默认').getByText('更新', { exact: true }).click()
  await action('确认更新').click()
  await title('我的方案')
  await escape()
  await close()
  await names(['代码排错', '回到默认'])
  await visible(btn('查看固定方案 回到默认'))
  assert.equal(await q('.layout-pins [data-match=true]').count(), 2)
  await manage()
  await entry('回到默认').getByTitle('删除', { exact: true }).click()
  await visible(modal().getByText(/固定入口也会移除/))
  await action('取消').click()
  await names(['代码排错', '回到默认'], true)
  await entry('回到默认').getByTitle('删除', { exact: true }).click()
  await action('确认删除').click()
  await names(['代码排错'], true)
  await action('取消固定 代码排错').click()
  await names([], true)
  assert.equal((await book()).items.length, 2)
  await pin('晚间聊天').click()
  await names(['晚间聊天'], true)
  await escape()
  await close()
  assert.deepEqual((await book()).current, swapped.current)
  assert.deepEqual((await book()).previous, swapped.previous)
  console.log('通过 · 改名和内容更新跟随原入口。取消删除保留，明确删除仅移除对应项，取消固定不删除方案')

  await click('预览固定方案 晚间聊天')
  await title('切换方案')
  const [id] = (await book()).pinned
  const changed = await edit({ action: 'unpin', id })
  await action('应用方案').click()
  await visible(modal().getByText(/重新核对/))
  assert.deepEqual(await book(), changed)
  await action('刷新方案').click()
  await title('我的方案')
  await names([], true)
  await entry('晚间聊天').getByTitle('重命名').click()
  await title('重命名方案')
  await escape()
  await title('我的方案')
  await escape()
  await close()
  await names([])
  console.log('通过 · 预览后固定位置已被移除时确认被拒绝。刷新后旧入口消失，原方案与当前按键不变')
})

await offlineWindow('pin-capacity', async (ctx) => {
  const { q, btn, click, visible, size } = ctx
  const { run, edit, book, title, action, pin, device, manage, names, fit, escape, close, shot } =
    controls(ctx)
  const common = '晚间聊天与复盘'.repeat(3)
  const first = common + '（2）'
  const last = common + '（3）'
  const alt = '测试🚲'.repeat(8)
  for (let i = 0; i < 16; i++) {
    const name = i === 0 ? first : i === 15 ? last : i === 9 ? alt : '本机样例 ' + i
    await run({
      op: 'map',
      mapping: Array(9).fill(i === 15 ? 'memory' : i === 9 ? 'phrases' : 'stop'),
      dial: i ? 'room' : 'person',
    })
    await edit({ action: 'save', name })
  }
  const home = ['continue', 'stop', 'new', 'prev', 'confirm', 'next', 'mode', 'none', 'none']
  await run({ op: 'map', mapping: home, dial: 'person' })
  await ctx.page.reload()
  await size(720, 550)
  await device()
  await manage()
  const original = await book()
  assert.equal(original.items.length, 16)
  assert.equal(await action('保存当前').isDisabled(), true)
  await pin(first).click()
  await names([first], true)
  await pin(last).press('Enter')
  await names([first, last], true)
  await fit()
  assert.ok(
    await pin(last).evaluate((el) => {
      const p = el.closest('.layout-body').getBoundingClientRect(),
        r = el.getBoundingClientRect()
      return r.bottom <= p.bottom + 1 && r.top >= p.top - 1
    }),
    'last row stays visible after pin',
  )
  await click('交换顺序')
  await names([last, first], true)
  await pin(alt).click()
  await title('替换固定位置')
  await fit()
  await ctx.page.getByLabel('替换位置 2 ' + first, { exact: true }).click()
  const stale = await edit({ action: 'swapPins' })
  await action('确认替换').click()
  await visible(q('[role="alert"]').filter({ hasText: '重新核对' }))
  assert.deepEqual(await book(), stale)
  await action('刷新方案').click()
  await title('我的方案')
  await names([first, last], true)
  await escape()
  await close()
  await names([first, last])
  const tails = q('.layout-pins .layout-pin-suffix')
  assert.deepEqual(await tails.allTextContents(), ['（2）', '（3）'])
  assert.ok(
    await tails.evaluateAll((nodes) =>
      nodes.every((node) => {
        const r = node.getBoundingClientRect()
        const p = node.closest('button').getBoundingClientRect()
        return r.width > 0 && r.x > p.x && r.right <= p.right
      }),
    ),
  )
  await q('.layout-pins').evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await shot('pins-long')
  await btn('预览固定方案 ' + last).press('Enter')
  await title('切换方案')
  assert.equal(await q('.layout-target').innerText(), last)
  assert.equal(await q('.layout-diff tbody tr').count(), 10)
  await visible(q('.layout-warning').filter({ hasText: 'K08、K09' }))
  await fit()
  await action('取消').click()
  await close()
  assert.deepEqual((await book()).items, original.items)
  assert.deepEqual((await book()).previous, original.previous)
  console.log(
    '通过 · 满 16 套仍能固定和排序，24 字同前缀保留不同尾号。陈旧替换无法覆盖顺序，十处差异可滚动查看',
  )
  await manage()
  await pin(first).click()
  await names([last], true)
  await pin(alt).press('Enter')
  await names([last, alt], true)
  await escape()
  await close()
  await names([last, alt])
  await fit()
  await click('预览固定方案 ' + alt)
  await title('切换方案')
  assert.equal(await q('.layout-target').innerText(), alt)
  await action('应用方案').click()
  await close()
  const applied = await book()
  assert.deepEqual(applied.current, { mapping: Array(9).fill('phrases'), dial: 'room' })
  assert.deepEqual(applied.previous, original.current)
  await ctx.restart()
  await device()
  await names([last, alt])
  assert.deepEqual(await book(), applied)
  console.log('通过 · 取消固定后空位可复用，表情长名称按正确编号切换，应用、重启后保持顺序与恢复点')
})

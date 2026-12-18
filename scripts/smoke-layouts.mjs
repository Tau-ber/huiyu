// The UI is rendered in the background-only host, with a throwaway user profile.
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { basename, dirname, join, resolve } from 'node:path'
import { offlineWindow } from './offline-window.mjs'

await offlineWindow('layouts', async (ctx) => {
  const { q, visible, click, size, btn } = ctx
  let { page } = ctx
  const shot = async (name) => {
    if (!process.env.SU7_SHOTS) return
    await q('.toast').waitFor({ state: 'hidden' })
    await ctx.shot(name)
  }
  const read = async (command = { op: 'layouts', action: 'list' }) => {
    const r = await page.evaluate((c) => window.companion.run(c), command)
    assert.equal(r.error, undefined)
    return r
  }
  const state = async () => (await read({ op: 'read' })).state
  const book = async () => (await read()).layouts
  const device = async () => {
    await q('.navfoot button').filter({ hasText: 'SU7 设备' }).click()
    await visible(q('.layout-tools button:enabled').first())
  }
  const modal = () => q('dialog[open]:has(.layout-body)')
  const dialog = async (title) => visible(q('dialog[open][aria-label="' + title + '"]'))
  const closed = () => modal().waitFor({ state: 'hidden' })
  const name = () => page.getByLabel('方案名称', { exact: true })
  const entry = (label) => modal().getByRole('group', { name: label, exact: true })
  const inside = (text) => modal().getByRole('button', { name: text, exact: true }).click()
  const manage = async () => {
    await click('我的方案')
    await dialog('我的方案')
  }
  const preset = (name) => q('.su7-presets').getByText(name, { exact: true }).click()
  const keys = () => q('.keys button')
  const pick = async (n, choice) => {
    await page.getByLabel('K0' + n + ' 映射', { exact: true }).selectOption(choice)
    await visible(q('.keys button:nth-child(' + n + ')[data-action="' + choice + '"]'))
  }
  const apply = async (text = '应用方案') => {
    await inside(text)
    await closed()
  }
  const edit = () => q('.su7-device summary').click()
  const draft = () => q('.composer textarea')
  const cancel = () => page.keyboard.press('Escape')
  const unchanged = async () => {
    const actual = await state()
    for (const k of ['room', 'person', 'mode', 'service', 'lines', 'shortcut'])
      assert.deepEqual(actual[k], initial[k])
    assert.equal(actual.virtual, true)
    assert.equal(await draft().inputValue(), words)
    assert.equal(await q('article').count(), 0)
  }
  const checkFit = async () => {
    const problems = await modal().evaluate((d) => {
      const nodes = [
        d,
        ...d.querySelectorAll(
          '.layout-entry,.layout-body,.layout-foot,.layout-name,.layout-rows,.layout-diff,.layout-diagram,button',
        ),
      ]
      return nodes
        .filter(
          (el) =>
            el.scrollWidth > el.clientWidth + 2 || (el === d && el.scrollHeight > el.clientHeight + 2),
        )
        .map((el) => el.className || el.tagName)
    })
    assert.deepEqual(problems, [])
  }
  await size(1180, 800)
  const initial = await state()
  const words = '还没写完，先别发送。'
  await draft().fill(words)
  await device()
  assert.equal(await btn('恢复上次').isDisabled(), true)
  await manage()
  await visible(modal().getByText('还没有保存方案'))
  await cancel()
  await closed()
  await page.getByLabel('启用虚拟九键与旋钮').click()
  await visible(q('.keys button[data-action="continue"]:enabled'))
  await edit()
  await pick(3, 'phrases')
  await pick(7, 'resume')
  await edit()
  const custom = (await book()).current
  assert.deepEqual(custom.mapping.slice(7), ['none', 'none'])
  await click('保存当前')
  await dialog('保存当前方案')
  assert.equal(await btn('保存方案').isDisabled(), true)
  await name().fill('默认')
  await visible(modal().getByText(/内置方案/))
  await name().fill('晚间聊天')
  await name().dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  await dialog('保存当前方案')
  await checkFit()
  await shot('layouts-save')
  await name().press('Enter')
  await closed()
  assert.equal((await book()).items[0].name, '晚间聊天')
  if (process.env.SU7_SHOTS) {
    await size(1180, 880)
    await q('aside .pane').evaluate((el) => el.scrollTo({ top: 0 }))
    await shot('layouts-device')
    await size(1180, 800)
  }
  await click('保存当前')
  await name().fill(' 晚间聊天 ')
  await visible(modal().getByText(/同名/))
  await inside('取消')
  await closed()
  assert.equal((await book()).items.length, 1)
  console.log('通过 · 保存当前九键和旋钮，空白与同名提示，中文组字保护，回车确认，取消不写入')

  await q('.su7-device').getByTitle('顺时针旋转', { exact: true }).click()
  await visible(q('.su7-track[data-selecting=true]'))
  await preset('日常')
  await dialog('切换方案')
  assert.equal(await modal().locator('tbody tr').count(), 2)
  await keys().first().dispatchEvent('click')
  await keys().nth(4).dispatchEvent('click')
  await cancel()
  await closed()
  assert.deepEqual((await book()).current, custom)
  await unchanged()
  await preset('日常')
  await apply()
  await visible(q('.su7-track[data-selecting=false]'))
  await click('恢复上次')
  await dialog('恢复上次设置')
  await inside('取消')
  await closed()
  assert.deepEqual((await book()).previous, custom)
  await click('恢复上次')
  await apply('确认恢复')
  assert.deepEqual((await book()).current, custom)
  await preset('编程')
  await dialog('切换方案')
  assert.equal(await modal().locator('tbody tr').count(), 3)
  await visible(modal().getByText('旋钮', { exact: true }))
  await checkFit()
  await shot('layouts-preview')
  await apply()
  const coding = (await book()).current
  assert.equal(coding.dial, 'room')
  assert.equal(coding.mapping[2], 'ask')
  await unchanged()
  console.log(
    '通过 · 切换内置方案和恢复前均可核对差异及取消，弹窗内不误发，切换时清除之前的旋钮预选，保留草稿',
  )

  await manage()
  await entry('晚间聊天').getByTitle('重命名').click()
  await name().fill('晚间常用语')
  await inside('确认改名')
  await visible(entry('晚间常用语'))
  await inside('保存当前')
  await name().fill('代码排错')
  await inside('保存方案')
  await visible(entry('代码排错'))
  await entry('代码排错').getByText('查看方案').click()
  await visible(modal().locator('.layout-diagram'))
  await inside('返回')
  await checkFit()
  await shot('layouts-library')
  await entry('晚间常用语').getByText('预览切换').click()
  await dialog('切换方案')
  await cancel()
  await visible(entry('晚间常用语'))
  assert.deepEqual((await book()).current, coding)
  await entry('晚间常用语').getByText('预览切换').click()
  await apply()
  assert.deepEqual((await book()).current, custom)
  await unchanged()
  await edit()
  await pick(2, 'none')
  await pick(8, 'ask')
  await pick(9, 'memory')
  await edit()
  const special = (await book()).current
  await manage()
  await entry('晚间常用语').getByText('更新').click()
  await dialog('用当前键位更新方案')
  await inside('取消')
  assert.deepEqual((await book()).items[0].mapping, custom.mapping)
  await entry('晚间常用语').getByText('更新').click()
  await inside('确认更新')
  await visible(entry('晚间常用语'))
  await cancel()
  assert.deepEqual((await book()).items[0].mapping, special.mapping)
  await edit()
  await click('还原默认映射')
  await apply()
  await edit()
  await unchanged()
  console.log('通过 · 改名、另存、只读查看和明确更新，拒绝自动覆盖，单键修改、默认还原与旋钮整体生效')

  page = await ctx.restart()
  await size(720, 550)
  await device()
  await click('恢复上次')
  await dialog('恢复上次设置')
  assert.match(await modal().innerText(), /K08、K09/)
  assert.match(await modal().innerText(), /没有「停止」/)
  await checkFit()
  await shot('layouts-small')
  await apply('确认恢复')
  assert.deepEqual((await book()).current, special)
  await click('恢复上次')
  await apply('确认恢复')
  assert.deepEqual((await book()).current.mapping, initial.mapping)
  await manage()
  await entry('代码排错').getByText('预览切换').click()
  await apply()
  await manage()
  await entry('代码排错').getByTitle('删除', { exact: true }).click()
  await inside('取消')
  await visible(entry('代码排错'))
  await entry('代码排错').getByTitle('删除', { exact: true }).click()
  await inside('确认删除')
  await visible(modal().getByText(/方案已删除/))
  await cancel()
  assert.deepEqual((await book()).current, coding)
  assert.equal((await book()).items.length, 1)
  console.log('通过 · 重启后恢复点和已存方案均在，720 × 550 提示工作台占键与停止键移除，删除不影响当前设置')

  await manage()
  await entry('晚间常用语').getByText('预览切换').click()
  await dialog('切换方案')
  const { revision, items } = await book()
  await read({ op: 'layouts', action: 'rename', revision, id: items[0].id, name: '别处刚改名' })
  await inside('应用方案')
  await visible(modal().getByText(/重新核对/))
  assert.deepEqual((await book()).current, coding)
  await inside('刷新方案')
  await visible(entry('别处刚改名'))
  await cancel()
  for (let i = 1; i < 16; i++)
    await read({
      op: 'layouts',
      action: 'save',
      revision: (await book()).revision,
      name: '夜间聊天'.repeat(5) + String(i),
    })
  await read({ op: 'map', mapping: Array(9).fill('none'), dial: 'person' })
  page = await ctx.restart()
  await size(720, 550)
  await device()
  await manage()
  assert.equal(await modal().locator('.layout-entry').count(), 16)
  assert.equal(await modal().getByRole('button', { name: '保存当前' }).isDisabled(), true)
  await checkFit()
  await modal().locator('.layout-entry').last().getByText('预览切换').click()
  assert.equal(await modal().locator('tbody tr').count(), 8)
  await checkFit()
  await apply()
  assert.deepEqual((await book()).current, coding)
  assert.deepEqual((await state()).lines, [])
  console.log(
    '通过 · 过期预览拒绝覆盖，刷新后重新核对，16 套长名称满容量滚动可达，小窗口仍可操作，全程离线',
  )
  // Validate full diffs and corrupt records using only this test's generated profile.
  await read({ op: 'map', mapping: Array(9).fill('memory'), dial: 'room' })
  await read({ op: 'map', mapping: Array(9).fill('stop'), dial: 'person' })
  page = await ctx.restart()
  await size(720, 550)
  await device()
  await click('恢复上次')
  await dialog('恢复上次设置')
  await checkFit()
  assert.equal(await modal().locator('tbody tr').count(), 10)
  const warn = modal().locator('.layout-warning').first()
  assert.equal(
    await warn.evaluate((el) => {
      const parent = el.closest('.layout-body').getBoundingClientRect()
      const rect = el.getBoundingClientRect()
      return rect.y >= parent.y && rect.bottom <= parent.bottom
    }),
    true,
  )
  await modal().locator('tbody tr').last().scrollIntoViewIfNeeded()
  await apply('确认恢复')
  assert.equal((await book()).current.dial, 'room')
  await preset('默认')
  await visible(modal().getByText(/按下 K01 会向当前会话发送/))
  await apply()
  assert.equal((await state()).lines.length, 0)
  const dir = await ctx.app.evaluate(({ app }) => app.getPath('userData'))
  assert.equal(dirname(dir), resolve('.tmp'))
  assert.match(basename(dir), /^layouts-\w{6}$/)
  const damaged = (await book()).items[0]
  const db = new DatabaseSync(join(dir, 'companion.sqlite'))
  try {
    assert.equal(
      db.prepare("UPDATE key_layouts SET config='invalid' WHERE id=?").run(damaged.id).changes,
      1,
    )
    db.exec("UPDATE key_history SET previous='invalid'")
  } finally {
    db.close()
  }
  page = await ctx.restart()
  await size(720, 550)
  await device()
  assert.equal(await btn('恢复上次').isDisabled(), true)
  await manage()
  const broken = entry(damaged.name)
  await visible(broken.getByText(/数据损坏/))
  assert.equal(await broken.locator('button').count(), 1)
  await broken.getByTitle('删除', { exact: true }).click()
  await inside('取消')
  assert.equal((await book()).damaged.length, 1)
  await broken.getByTitle('删除', { exact: true }).click()
  await inside('确认删除')
  await visible(modal().getByText(/方案已删除/))
  assert.equal((await book()).damaged.length, 0)
  assert.equal((await book()).items.length, 15)
  await modal().locator('.layout-entry').first().getByText('预览切换').click()
  await apply()
  assert.deepEqual((await book()).current, coding)
  assert.deepEqual((await state()).lines, [])
  console.log('通过 · 10 项全变更可核对，继续键提示可见。受损记录单独隔离，取消保留，确认仅移除这一项')
})

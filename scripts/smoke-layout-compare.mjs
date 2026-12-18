// Isolated, hidden pages only. The library is read again after each comparison
// to catch any accidental application, replacement, reordering or undo change.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { basename, dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { offlineWindow } from './offline-window.mjs'

function controls(ctx) {
  const { q, click, visible } = ctx
  const run = async (command) => {
    const r = await ctx.page.evaluate((c) => window.companion.run(c), command)
    assert.equal(r.error, undefined)
    return r
  }
  const book = async () => (await run({ op: 'layouts', action: 'list' })).layouts
  const edit = async (patch) =>
    (await run({ op: 'layouts', revision: (await book()).revision, ...patch })).layouts
  const state = async () => {
    const { version, ...stable } = (await run({ op: 'read' })).state
    return stable
  }
  const modal = () => q('dialog[open]')
  const title = async (name) => {
    await visible(q('dialog[open][aria-label="' + name + '"]'))
    assert.equal(await modal().count(), 1)
  }
  const close = () => modal().waitFor({ state: 'hidden' })
  const esc = () => ctx.page.keyboard.press('Escape')
  const panel = async () => {
    await q('.navfoot button').filter({ hasText: 'SU7 设备' }).click()
    await visible(q('.layout-tools button:enabled').first())
  }
  const list = async () => {
    await click('我的方案')
    await title('我的方案')
  }
  const names = async (a, b) => {
    await title('对比方案')
    assert.deepEqual(await q('.layout-compare-names strong').allTextContents(), [a, b])
    assert.doesNotMatch(await modal().innerText(), /应用方案|确认恢复|保存方案|确认更新|确认删除|确认替换/)
  }
  const maps = async (keys) => {
    const sides = q('.layout-compare-maps .layout-diagram')
    assert.equal(await sides.count(), 2)
    for (const side of [0, 1]) {
      assert.equal(await sides.nth(side).locator('small').count(), 10)
      assert.deepEqual(await sides.nth(side).locator('[data-changed="true"] small').allTextContents(), keys)
    }
  }
  const rows = () =>
    q('.layout-compare-rows tbody tr').evaluateAll((trs) =>
      trs.map((tr) => Array.from(tr.children, (c) => c.textContent)),
    )
  const side = (i) => q('.layout-compare-names button').nth(i)
  const input = () => modal().getByRole('combobox')
  const choices = () => q('.layout-compare-options [role="option"]')
  const choose = async (i) => {
    await side(i).click()
    await title('选择方案 ' + (i ? 'B' : 'A'))
    await ctx.page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'combobox')
  }
  const fit = async (name) => {
    if (process.env.SU7_SHOTS && name) {
      await q('.toast').waitFor({ state: 'hidden' })
      await ctx.shot(name)
    }
    const issues = await ctx.page.evaluate(() => {
      const errors = []
      for (const el of document.querySelectorAll(
        'dialog[open], .layout-compare, .layout-compare-names, .layout-compare-names button, .layout-compare-names strong, .layout-compare-tools, .layout-compare-foot, .layout-compare-maps, .layout-compare-maps .layout-diagram, .layout-compare-rows, .layout-compare-options, .layout-compare-options [role="option"], .layout-compare-options strong, .layout-file-actions, .layout-pins, .layout-pins button, .layout-pin-suffix, .su7-device',
      )) {
        if (el.clientWidth && el.scrollWidth > el.clientWidth + 2)
          errors.push([el.className || el.tagName, 'width', el.scrollWidth, el.clientWidth])
        if (
          el.matches(
            'dialog,.layout-compare,.layout-compare-maps,.layout-compare-names button,.layout-compare-foot',
          ) &&
          el.scrollHeight > el.clientHeight + 2
        )
          errors.push([el.className || el.tagName, 'height', el.scrollHeight, el.clientHeight])
      }
      const bounds = document.querySelector('dialog[open]')?.getBoundingClientRect()
      if (
        bounds &&
        (bounds.top < 0 ||
          bounds.left < 0 ||
          bounds.bottom > innerHeight + 1 ||
          bounds.right > innerWidth + 1)
      )
        errors.push('clipped')
      return errors
    })
    assert.deepEqual(issues, [], name)
  }
  return {
    run,
    book,
    edit,
    state,
    modal,
    title,
    close,
    esc,
    panel,
    list,
    names,
    maps,
    rows,
    side,
    choose,
    input,
    choices,
    fit,
  }
}

await offlineWindow('layout-compare', async (ctx) => {
  const { q, page, app, btn, click, visible } = ctx
  const {
    book,
    state,
    title,
    close,
    esc,
    panel,
    list,
    names,
    maps,
    rows,
    side,
    choose,
    input,
    choices,
    fit,
  } = controls(ctx)
  const a = '晚间聊天',
    b = '代码复盘',
    c = '安静浏览'
  const words = '等我看好键位再接着写。'
  const draft = q('.composer textarea')
  await ctx.size(1180, 900)
  await draft.fill(words)
  await panel()
  await list()
  assert.equal(await btn('对比方案').isDisabled(), true)
  await esc()
  await close()
  assert.equal(await q('.layout-pins-compare').count(), 0)
  await click('保存当前')
  await page.getByLabel('方案名称', { exact: true }).fill('原来的设置')
  await click('保存方案')
  await close()
  await list()
  assert.equal(await btn('对比方案').isDisabled(), true)
  assert.match(await btn('对比方案').getAttribute('title'), /两套/)
  await visible(q('.layout-foot').filter({ hasText: '再保存或导入一套' }))
  await app.evaluate(
    ({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
    },
    fileURLToPath(new URL('../docs/key-layouts.example.json', import.meta.url)),
  )
  await click('导入方案')
  await click('勾选新方案')
  await click('导入所选')
  await title('我的方案')
  await visible(q('.layout-notice').filter({ hasText: '已新增 3 套' }))
  const first = await book()
  await btn('对比方案').press('Enter')
  await names('原来的设置', a)
  await maps(['K03', 'K07'])
  await click('返回我的方案')
  await title('我的方案')
  assert.ok(await btn('对比方案').evaluate((el) => el === document.activeElement))
  assert.deepEqual(await book(), first)
  console.log('通过 · 空库和只有一套时对比不可用，导入示例后回车直达前两套，返回焦点与原方案保留')

  const pin = async (name) => {
    await page.getByRole('group', { name, exact: true }).locator('.layout-pin-toggle').click()
    await visible(q('.layout-pin-slots .layout-pin-name').filter({ hasText: name }))
  }
  await pin(a)
  await pin(b)
  await fit('compare-library')
  await esc()
  await close()
  await q('aside .pane').evaluate((el) => (el.scrollTop = 0))
  await fit('compare-device')
  const baseline = await book(),
    before = await state()
  await click('对比固定方案')
  await names(a, b)
  await maps(['K03', '旋钮'])
  await fit('compare-maps')
  await click('只看差异')
  const changed = [
    ['K03', '聊天常用语', '快速提问'],
    ['旋钮', '选择角色', '选择会话'],
  ]
  assert.deepEqual(await rows(), changed)
  await fit('compare-rows')
  await click('交换左右')
  await names(b, a)
  assert.deepEqual(
    await rows(),
    changed.map(([key, left, right]) => [key, right, left]),
  )
  await click('交换左右')
  await names(a, b)
  assert.deepEqual(await book(), baseline)
  console.log(
    '通过 · 设备面板按固定顺序打开双键位图。两侧准确高亮 K03 和旋钮，切换差异表并交换左右不改变固定顺序',
  )
  await choose(0)
  await fit('compare-options')
  const searchBox = await input().boundingBox()
  const icon = await q('.layout-compare-search > svg').boundingBox()
  assert.ok(icon.x + icon.width < searchBox.x)
  assert.deepEqual(await choices().locator('strong').allTextContents(), ['原来的设置', a, c])
  assert.deepEqual(await choices().locator('small').allTextContents(), ['3 处不同', '2 处不同', '2 处不同'])
  await input().fill('不可能匹配')
  await input().press('Enter')
  assert.equal(await choices().count(), 0)
  await fit('compare-empty')
  assert.equal((await input().boundingBox()).y, searchBox.y)
  await click('清空搜索')
  assert.equal(await choices().count(), 3)
  assert.equal(await input().inputValue(), '')
  assert.ok(await input().evaluate((el) => el === document.activeElement))
  await esc()
  await names(a, b)
  assert.ok(await side(0).evaluate((el) => el === document.activeElement))
  await choose(0)
  await input().fill('安静')
  await input().dispatchEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, isComposing: true })
  await title('选择方案 A')
  await input().press('Enter')
  await names(c, b)
  assert.deepEqual(await rows(), [
    ['K01', '留空', '继续'],
    ['K03', '记忆', '快速提问'],
  ])
  await choose(1)
  await choices().filter({ hasText: a }).click()
  await names(c, a)
  await click('键位图')
  await maps(['K01', 'K03', '旋钮'])
  await click('返回设备面板')
  await close()
  assert.deepEqual(await book(), baseline)
  assert.deepEqual(await state(), before)
  assert.equal(await draft.inputValue(), words)
  console.log(
    '通过 · 左右各自换方案，排除对侧并显示差异数。零结果和中文组字回车不误选，Esc 返回正确位置，草稿与当前设置未动',
  )

  await btn('对比固定方案').press('Enter')
  await names(a, b)
  await maps(['K03', '旋钮'])
  await choose(1)
  await input().press('ArrowDown')
  await input().press('Enter')
  await names(a, c)
  await choose(1)
  await input().press('ArrowDown')
  await input().press('Enter')
  await names(a, '原来的设置')
  await choose(1)
  await input().press('ArrowUp')
  await input().press('Enter')
  await names(a, c)
  await esc()
  await close()
  assert.ok(
    await btn('对比固定方案').evaluate((el) => el === document.activeElement),
    'return focus to pinned pair',
  )
  assert.deepEqual(await q('.layout-pins .layout-pin-name').allTextContents(), [a, b])
  assert.equal(await draft.inputValue(), words)
  assert.deepEqual(await book(), baseline)
  await ctx.restart()
  await ctx.size(720, 550)
  await panel()
  await click('对比固定方案')
  await names(a, b)
  await maps(['K03', '旋钮'])
  await fit('compare-small')
  await esc()
  await close()
  assert.deepEqual(await book(), baseline)
  console.log('通过 · 上下键循环选方案，关闭后清除临时左右顺序，重启后固定入口与原方案保留，720 × 550 可用')
})

await offlineWindow('compare-capacity', async (ctx) => {
  const { q, btn, click, visible } = ctx
  const {
    run,
    edit,
    book,
    state,
    panel,
    list,
    close,
    title,
    names,
    maps,
    rows,
    esc,
    side,
    input,
    choices,
    choose,
    fit,
  } = controls(ctx)
  const common = '晚间聊天与复盘'.repeat(3)
  const first = common + '（2）',
    last = common + '（3）'
  const copy = '我的聊天副本'
  const one = '换到会话旋钮'
  for (let i = 0; i < 16; i++) {
    const name =
      i === 0
        ? first
        : i === 15
          ? last
          : i === 1
            ? copy
            : i === 2
              ? one
              : i === 9
                ? '测试🎧'.repeat(8)
                : '工作键位 ' + i
    const mapping = Array(9).fill(i === 15 ? 'resume' : i <= 2 ? 'phrases' : 'memory')
    await run({ op: 'map', mapping, dial: i <= 1 ? 'person' : 'room' })
    await edit({ action: 'save', name, pin: i === 0 || i === 15 })
  }
  await run({
    op: 'map',
    mapping: ['continue', 'stop', 'new', 'prev', 'confirm', 'next', 'mode', 'none', 'none'],
    dial: 'person',
  })
  await ctx.page.reload()
  await ctx.size(720, 550)
  await panel()
  const baseline = await book(),
    before = await state()
  assert.equal(baseline.items.length, 16)
  await visible(btn('对比固定方案'))
  await q('.layout-pins').evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await fit('compare-pins-long')
  assert.deepEqual(await q('.layout-pins .layout-pin-suffix').allTextContents(), ['（2）', '（3）'])
  await list()
  const body = q('.layout-body')
  const top = await body.evaluate((el) => {
    el.scrollTop = el.scrollHeight
    return el.scrollTop
  })
  assert.ok(top > 0)
  await click('对比方案')
  await names(first, last)
  const keys = ['K01', 'K02', 'K03', 'K04', 'K05', 'K06', 'K07', 'K08', 'K09', '旋钮']
  await maps(keys)
  await fit('compare-long')
  await click('只看差异')
  assert.deepEqual(
    await rows(),
    keys.map((k) => (k === '旋钮' ? [k, '选择角色', '选择会话'] : [k, '聊天常用语', '续聊清单'])),
  )
  const scroll = q('.layout-compare-rows')
  await scroll.press('End')
  await ctx.page.waitForFunction(() => {
    const el = document.querySelector('.layout-compare-rows')
    return el.scrollHeight - el.scrollTop <= el.clientHeight + 1
  })
  await fit('compare-all')
  await click('交换左右')
  await names(last, first)
  assert.equal(await scroll.evaluate((el) => el.scrollTop), 0)
  await click('返回我的方案')
  await title('我的方案')
  assert.equal(await body.evaluate((el) => el.scrollTop), top)
  assert.ok(await btn('对比方案').evaluate((el) => el === document.activeElement))
  assert.deepEqual(await book(), baseline)
  console.log('通过 · 16 套满库与两个 24 字同前缀名称完整可见，十处差异滚动到底可达，退出仍在列表末尾')

  await click('对比方案')
  await names(first, last)
  await choose(1)
  assert.equal(await choices().count(), 15)
  const marked = choices().filter({ hasText: last })
  assert.ok(
    await marked.evaluate((el) => {
      const row = el.getBoundingClientRect(),
        list = el.parentElement.getBoundingClientRect()
      return row.top >= list.top - 1 && row.bottom <= list.bottom + 1
    }),
  )
  await input().fill('(3)')
  assert.deepEqual(await choices().locator('strong').allTextContents(), [last])
  await click('清空搜索')
  const active = () => q('.layout-compare-options [aria-selected="true"] strong').textContent()
  await input().press('End')
  assert.equal(await active(), last)
  await input().press('Home')
  assert.equal(await active(), copy)
  await input().fill(' 工作键位   １')
  assert.equal(await choices().count(), 5)
  await fit('compare-search')
  await input().fill('聊天副本')
  assert.equal(await choices().locator('small').innerText(), '完全相同')
  await input().press('Enter')
  await names(first, copy)
  await maps([])
  await visible(q('.layout-compare-tools').filter({ hasText: '九键和旋钮完全相同' }))
  await click('只看差异')
  assert.equal((await rows()).length, 0)
  await visible(q('.layout-compare-rows p'))
  await fit('compare-same')
  await choose(0)
  await input().fill(one)
  await input().press('Enter')
  await names(one, copy)
  assert.deepEqual(await rows(), [['旋钮', '选择会话', '选择角色']])
  await click('键位图')
  await maps(['旋钮'])
  await choose(0)
  await input().fill('🎧')
  await input().press('Enter')
  await names('测试🎧'.repeat(8), copy)
  await fit()
  await esc()
  await title('我的方案')
  await esc()
  await close()
  assert.deepEqual(await book(), baseline)
  assert.deepEqual(await state(), before)
  console.log(
    '通过 · 选中列表末项自动定位。全半角、中文、表情检索，异名同键与仅旋钮不同准确区分，未消耗恢复点',
  )

  // Damage only our disposable fixture. Never open a live profile.
  const dir = await ctx.app.evaluate(({ app }) => app.getPath('userData'))
  assert.equal(dirname(dir), resolve('.tmp'))
  assert.match(basename(dir), /^compare-capacity-\w{6}$/)
  const db = new DatabaseSync(join(dir, 'companion.sqlite'))
  try {
    assert.equal(
      db
        .prepare("UPDATE key_layouts SET config='bad' WHERE id NOT IN (?,?)")
        .run(baseline.items[0].id, baseline.items[1].id).changes,
      14,
    )
  } finally {
    db.close()
  }
  await ctx.restart()
  await ctx.size(720, 550)
  await panel()
  const damaged = await book()
  assert.equal(damaged.damaged.length, 14)
  assert.equal(damaged.pinned.length, 1)
  assert.equal(await btn('对比固定方案').count(), 0)
  await list()
  await click('对比方案')
  await names(first, copy)
  assert.equal(await side(0).isDisabled(), true)
  assert.equal(await side(1).isDisabled(), true)
  await click('交换左右')
  await names(copy, first)
  await maps([])
  await esc()
  await esc()
  await close()
  assert.deepEqual(await book(), damaged)
  await edit({ action: 'delete', id: damaged.items[1].id })
  await ctx.page.reload()
  await panel()
  await list()
  assert.equal(await btn('对比方案').isDisabled(), true)
  assert.equal((await book()).damaged.length, 14)
  console.log(
    '通过 · 损坏的固定项不进入对比，仅两套时可交换但不显示多余选择器，仅一套可用时禁用入口，异常原件保留',
  )
})

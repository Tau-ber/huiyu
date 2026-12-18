// Drive only the isolated page. Check the library and the app independently
// so saving a copy cannot silently rebind a device or consume its undo point.
import assert from 'node:assert/strict'
import { basename, dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { offlineWindow } from './offline-window.mjs'

function controls(ctx) {
  const { q, click, visible } = ctx
  const run = async (command) => {
    const result = await ctx.page.evaluate((c) => window.companion.run(c), command)
    assert.equal(result.error, undefined)
    return result
  }
  const book = async () => (await run({ op: 'layouts', action: 'list' })).layouts
  const change = async (patch) =>
    (await run({ op: 'layouts', revision: (await book()).revision, ...patch })).layouts
  const state = async () => {
    const { version, ...rest } = (await run({ op: 'read' })).state
    return rest
  }
  const modal = () => q('dialog[open]')
  const btn = (name) => modal().getByRole('button', { name, exact: true })
  const press = async (name) => btn(name).click()
  const esc = async () => ctx.page.keyboard.press('Escape')
  const closed = async () => modal().waitFor({ state: 'hidden' })
  const title = async (name) => {
    await visible(q('dialog[open][aria-label="' + name + '"]'))
    assert.equal(await modal().count(), 1)
  }
  const panel = async () => {
    await q('.navfoot button').filter({ hasText: 'SU7 设备' }).click()
    await visible(q('.layout-tools button:enabled').first())
  }
  const list = async () => {
    await click('我的方案')
    await title('我的方案')
  }
  const item = (name) => modal().getByRole('group', { name, exact: true })
  const copy = async (name) => {
    await item(name).getByRole('button', { name: '复制', exact: true }).click()
    await title('编辑副本')
    await ctx.page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '副本名称')
  }
  const input = () => modal().getByLabel('副本名称', { exact: true })
  const key = (index) => q('.copy-pad button').nth(index)
  const option = (name) => q('.copy-options,.copy-dials').getByRole('button', { name, exact: true })
  const bind = async (index, label) => {
    await key(index).click()
    await option(label).click()
  }
  const rows = async (sel = '.copy-review .layout-diff') =>
    q(sel + ' tbody tr').evaluateAll((trs) =>
      trs.map((tr) => Array.from(tr.children, (c) => c.textContent).filter(Boolean)),
    )
  const positions = async () => q('.copy-pad [data-changed=true] small').allTextContents()
  const focus = async (target) => target.evaluate((el) => document.activeElement === el)
  const fit = async (name) => {
    if (process.env.SU7_SHOTS && name) {
      await q('.toast').waitFor({ state: 'hidden' })
      await modal().evaluate(async (el) => {
        await Promise.allSettled(el.getAnimations({ subtree: true }).map((animation) => animation.finished))
      })
      await ctx.shot('layout-copy-' + name)
    }
    const broken = await ctx.page.evaluate(() => {
      const issues = []
      for (const el of document.querySelectorAll(
        'dialog[open], .layout-body, .layout-entry, .layout-entry .row, .layout-copy-dialog,.copy-identity,.copy-preview-name,.copy-preview-name strong,.copy-swap-preview,.copy-swap-preview .row,.copy-content,.copy-editor,.copy-pad,.copy-options,.copy-options button,.copy-pad button,.copy-dials,.copy-footer,.copy-review,.copy-discard,.copy-error,.copy-heading,.copy-context,.copy-summary,.copy-tools',
      )) {
        const id = el.className || el.tagName
        if (el.scrollWidth > el.clientWidth + 2) issues.push([id, 'width', el.scrollWidth, el.clientWidth])
        if (!el.matches('.layout-body,.copy-review') && el.scrollHeight > el.clientHeight + 2)
          issues.push([id, 'height', el.scrollHeight, el.clientHeight])
      }
      const d = document.querySelector('dialog[open]')?.getBoundingClientRect()
      if (!d || d.top < 0 || d.bottom > innerHeight + 1 || d.left < 0 || d.right > innerWidth + 1)
        issues.push(['outside'])
      return issues
    })
    assert.deepEqual(broken, [], name + ' ' + JSON.stringify(broken))
  }
  return {
    run,
    book,
    change,
    state,
    btn,
    press,
    esc,
    closed,
    title,
    panel,
    list,
    item,
    copy,
    input,
    key,
    option,
    bind,
    rows,
    positions,
    focus,
    fit,
  }
}

const chat = '晚间聊天',
  extra = '夜间复盘'
function unchanged(before, after) {
  assert.deepEqual(after.items.slice(0, -1), before.items)
  for (const k of ['previous', 'pinned', 'current', 'damaged']) assert.deepEqual(after[k], before[k], k)
  assert.notEqual(before.revision, after.revision)
  assert.equal(new Set(after.items.map((x) => x.id)).size, before.items.length + 1)
}
async function importExamples(ctx, controls) {
  const file = fileURLToPath(new URL('../docs/key-layouts.example.json', import.meta.url))
  await ctx.app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
  }, file)
  await controls.press('导入方案')
  await controls.press('勾选新方案')
  await controls.press('导入所选')
  await ctx.visible(ctx.q('.layout-notice').filter({ hasText: '已新增 3 套' }))
}

await offlineWindow('copy-guide', async (ctx) => {
  const { q, click, visible, size } = ctx
  const ctl = controls(ctx)
  const {
    book,
    state,
    press,
    esc,
    closed,
    title,
    panel,
    list,
    item,
    copy,
    input,
    key,
    bind,
    rows,
    positions,
    focus,
    fit,
  } = ctl
  await size(1180, 900)
  const words = '等整理完今天的提交记录再发。'
  await q('.composer textarea').fill(words)
  await panel()
  await list()
  await importExamples(ctx, ctl)
  await item(chat).locator('.layout-pin-toggle').click()
  await visible(q('.layout-pin-slots .layout-pin-name').filter({ hasText: chat }))
  await item('代码复盘').locator('.layout-pin-toggle').click()
  await visible(q('.layout-pin-slots .layout-pin-name').filter({ hasText: '代码复盘' }))
  await esc()
  await closed()
  await q('.su7-presets').getByText('日常', { exact: true }).click()
  await press('应用方案')
  await closed()
  await list()
  const before = await book(),
    initial = await state()
  assert.ok(before.previous)
  const source = before.items[0]
  assert.notDeepEqual(before.current.mapping, source.mapping)
  await fit('library')
  await copy(chat)
  assert.equal(await input().inputValue(), '晚间聊天（副本）')
  assert.deepEqual(await positions(), [])
  await input().fill(extra)
  await bind(2, '快速提问')
  await bind(6, '记忆')
  await fit('editor')
  await bind(9, '选择会话')
  await fit('dial')
  assert.deepEqual(await positions(), ['K03', 'K07', '旋钮'])
  await press('撤销')
  assert.deepEqual(await positions(), ['K03', 'K07'])
  await press('重做')
  await press('还原此处')
  assert.deepEqual(await positions(), ['K03', 'K07'])
  await press('撤销')
  await press('查看差异')
  const expected = [
    ['K03', '聊天常用语', '快速提问'],
    ['K07', '续聊清单', '记忆'],
    ['旋钮', '选择角色', '选择会话'],
  ]
  assert.deepEqual(await rows(), expected)
  await fit('review')
  await esc()
  await title('编辑副本')
  assert.equal(await input().inputValue(), extra)
  await size(720, 550)
  await fit('dial-small')
  await key(2).click()
  await fit('small')
  await esc()
  await title('放弃这个副本？')
  await fit('discard')
  await press('继续编辑')
  assert.deepEqual(await positions(), ['K03', 'K07', '旋钮'])
  assert.deepEqual(await book(), before)
  assert.deepEqual(await state(), initial)
  assert.equal(await q('.composer textarea').inputValue(), words)
  console.log(
    '通过 · 从未启用的原方案复制，编辑 K03、K07 与旋钮，撤销、重做、还原单项、核对差异和取消放弃均不改库',
  )
  await size(1180, 900)
  await press('保存副本')
  await title('我的方案')
  await visible(item(extra))
  const saved = await book()
  unchanged(before, saved)
  const replica = saved.items.at(-1)
  const mapping = source.mapping.with(2, 'ask').with(6, 'memory')
  assert.deepEqual(replica, { id: replica.id, name: extra, dial: 'room', mapping })
  assert.deepEqual(await state(), initial)
  assert.ok(await focus(q('.layout-copy-compare')))
  await fit('saved')
  await press('对比原件')
  assert.deepEqual(await q('.layout-compare-names strong').allTextContents(), [chat, extra])
  await press('只看差异')
  assert.deepEqual(await rows('.layout-compare-rows'), expected)
  await fit('compare')
  await esc()
  await title('我的方案')
  assert.ok(await focus(q('.layout-copy-compare')))
  assert.equal(await q('.composer textarea').inputValue(), words)
  await item(extra).getByText('预览切换').click()
  await esc()
  await title('我的方案')
  assert.deepEqual(await book(), saved)
  assert.equal(await q('.composer textarea').inputValue(), words)
  console.log(
    '通过 · 保存只新增一套并定位副本。两处固定顺序、原键位、恢复点与草稿保留，直接对比原件逐行吻合',
  )
  await ctx.restart()
  assert.deepEqual(await book(), saved)
  await panel()
  await list()
  await item(extra).getByText('预览切换').click()
  await press('应用方案')
  await closed()
  const applied = await book()
  assert.deepEqual(applied.current, { mapping, dial: 'room' })
  assert.deepEqual(applied.previous, before.current)
  await click('恢复上次')
  await press('确认恢复')
  await closed()
  const restored = await book()
  assert.deepEqual(restored.current, before.current)
  assert.deepEqual(restored.items, saved.items)
  assert.deepEqual(restored.pinned, before.pinned)
  console.log(
    '通过 · 重启保留副本，另行应用才改变按键，恢复后原件、副本、两个固定位置和开始时的键位保持完整',
  )
})

// Keep a second connection open to detect even transient database writes.
async function observe(ctx, fn) {
  const dir = await ctx.app.evaluate(({ app }) => app.getPath('userData'))
  assert.equal(dirname(dir), resolve('.tmp'))
  assert.match(basename(dir), /^copy-(?:keys|capacity|conflicts)-\w{6}$/)
  const db = new DatabaseSync(join(dir, 'companion.sqlite'), { readOnly: true })
  try {
    const statement = db.prepare('PRAGMA data_version')
    await fn(() => statement.get().data_version)
  } finally {
    db.close()
  }
}

await offlineWindow('copy-keys', async (ctx) => {
  const { q, page, visible } = ctx
  const {
    change,
    book,
    btn,
    press,
    esc,
    title,
    panel,
    list,
    item,
    copy,
    input,
    key,
    option,
    bind,
    rows,
    positions,
    focus,
    fit,
  } = controls(ctx)
  const name = 'A B'
  const before = await change({ action: 'save', name })
  await panel()
  await list()
  await observe(ctx, async (version) => {
    const v = version()
    await copy(name)
    await esc()
    await title('我的方案')
    assert.ok(await focus(item(name).locator('.layout-copy')))
    await item(name).locator('.layout-copy').press('Enter')
    await title('编辑副本')
    const save = btn('保存副本')
    assert.equal(await input().inputValue(), 'A B（副本）')
    for (const [value, problem] of [
      ['   ', '请填写'],
      ['默认', '内置'],
      ['爱'.repeat(25), '最多 24'],
      [' ａ   Ｂ ', '同名'],
    ]) {
      await input().fill(value)
      assert.ok(await save.isDisabled())
      assert.ok((await q('.copy-footer [role=alert]').innerText()).includes(problem))
      await input().press('Control+Enter')
      assert.equal(version(), v)
    }
    await fit('name')
    await input().fill('试改')
    await input().dispatchEvent('keydown', {
      key: 'Enter',
      code: 'Enter',
      ctrlKey: true,
      bubbles: true,
      isComposing: true,
    })
    await input().dispatchEvent('keydown', {
      key: 'Enter',
      code: 'Enter',
      ctrlKey: true,
      bubbles: true,
      repeat: true,
    })
    assert.ok(await focus(input()))
    await input().press('Enter')
    assert.ok(await focus(key(0)))
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    assert.ok(await focus(key(2)))
    await page.keyboard.press('Tab')
    assert.ok(await focus(option('新会话')))
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    assert.ok(await focus(option('快速提问')))
    assert.deepEqual(await positions(), [])
    await page.keyboard.press('Space')
    assert.deepEqual(await positions(), ['K03'])
    await page.keyboard.press('Control+z')
    assert.deepEqual(await positions(), [])
    await page.keyboard.press('Control+Shift+z')
    assert.deepEqual(await positions(), ['K03'])
    await key(2).press('End')
    assert.ok(await focus(key(9)))
    await page.keyboard.press('Tab')
    await page.keyboard.press('ArrowDown')
    assert.ok(await focus(option('选择会话')))
    await page.keyboard.press('Enter')
    assert.deepEqual(await positions(), ['K03', '旋钮'])
    await key(9).press('Home')
    assert.ok(await focus(key(0)))
    await press('取消')
    await title('放弃这个副本？')
    assert.ok(await focus(btn('继续编辑')))
    await esc()
    await title('编辑副本')
    assert.deepEqual(await positions(), ['K03', '旋钮'])
    await press('关闭')
    await press('放弃副本')
    await title('我的方案')
    assert.equal(version(), v)
    assert.deepEqual(await book(), before)
    console.log(
      '通过 · 重名、超长、内置名、空白与中文组字不会误存，方向键、回车、空格和撤销重做均可用，取消后独立连接确认零提交',
    )

    await copy(name)
    await press('查看差异')
    assert.equal((await rows()).length, 0)
    assert.match(await q('.copy-review').innerText(), /独立副本/)
    await fit('same')
    await press('返回编辑')
    await input().press('Control+Enter')
    await title('我的方案')
    assert.notEqual(version(), v)
    const same = await book()
    unchanged(before, same)
    assert.deepEqual(same.items[1], { ...before.items[0], id: same.items[1].id, name: 'A B（副本）' })
    await copy(name)
    assert.equal(await input().inputValue(), 'A B（副本 2）')
    await esc()
    await copy(same.items[1].name)
    assert.equal(await input().inputValue(), 'A B（副本 2）')
    await input().fill('代号 02')
    await bind(1, '继续')
    await bind(7, '记忆')
    await bind(8, '聊天常用语')
    await press('查看差异')
    assert.deepEqual(await rows(), [
      ['K02', '停止', '继续'],
      ['K08', '留空', '记忆'],
      ['K09', '留空', '聊天常用语'],
    ])
    const warnings = await q('.copy-review .layout-warning').allTextContents()
    assert.equal(warnings.length, 3)
    assert.match(warnings.join(' '), /K08、K09.*没有「停止」.*K02.*「继续」/)
    await fit('warnings')
    await save.evaluate((button) => {
      button.click()
      button.click()
    })
    await title('我的方案')
    const after = await book()
    unchanged(same, after)
    await visible(item('代号 02'))
    assert.equal(after.items.length, 3)
    assert.deepEqual(
      after.items[2].mapping,
      same.items[1].mapping.with(1, 'continue').with(7, 'memory').with(8, 'phrases'),
    )
    console.log(
      '通过 · 不改键也可另存，同名自动避让、继续键与工作台占键及停止键移除提示齐全，双击只保存一份',
    )
  })
})

await offlineWindow('copy-capacity', async (ctx) => {
  const { q, size } = ctx
  const {
    book,
    change,
    press,
    esc,
    title,
    panel,
    list,
    item,
    copy,
    input,
    bind,
    rows,
    positions,
    focus,
    fit,
  } = controls(ctx)
  const base = '日常复盘和学习'.repeat(3)
  const long = base + '15组'
  for (let i = 1; i <= 15; i++)
    await change({ action: 'save', name: base + String(i).padStart(2, '0') + '组', pin: i <= 2 })
  const before = await book()
  assert.equal(Array.from(long).length, 24)
  await size(720, 550)
  await panel()
  await list()
  const last = item(long).locator('.layout-copy')
  await last.scrollIntoViewIfNeeded()
  const top = () => q('.layout-body').evaluate((el) => el.scrollTop)
  assert.ok((await top()) > 0)
  await copy(long)
  assert.equal(Array.from(await input().inputValue()).length, 24)
  await esc()
  await title('我的方案')
  assert.ok(await focus(last))
  assert.ok((await top()) > 0)
  await copy(long)
  const name = '测试🎧'.repeat(8)
  await input().fill(name)
  const labels = [
    '留空',
    '继续',
    '聊天常用语',
    '快速提问',
    '记忆',
    '切换模式',
    '上一项',
    '下一项',
    '新会话',
    '选择会话',
  ]
  for (const [i, label] of labels.entries()) await bind(i, label)
  const all = ['K01', 'K02', 'K03', 'K04', 'K05', 'K06', 'K07', 'K08', 'K09', '旋钮']
  assert.deepEqual(await positions(), all)
  await fit('long')
  await press('查看差异')
  assert.equal(await q('.copy-preview-name strong').textContent(), name)
  await press('编辑副本名称')
  assert.equal(await input().inputValue(), name)
  await press('查看差异')
  const expected = all.map((key, i) => [
    key,
    ['继续', '停止', '新会话', '上一项', '确认', '下一项', '切换模式', '留空', '留空', '选择角色'][i],
    labels[i],
  ])
  assert.deepEqual(await rows(), expected)
  const view = q('.copy-review')
  assert.ok(await view.evaluate((el) => el.scrollHeight > el.clientHeight))
  await view.press('End')
  await ctx.page.waitForFunction(() => {
    const e = document.querySelector('.copy-review')
    return e.scrollTop + e.clientHeight >= e.scrollHeight - 1
  })
  await fit('all')
  await press('保存副本')
  await title('我的方案')
  const end = await book()
  unchanged(before, end)
  assert.equal(end.items.length, 16)
  assert.equal(end.items[15].name, name)
  assert.equal(await q('.layout-copy:disabled').count(), 16)
  assert.ok(await focus(q('.layout-copy-compare')))
  assert.ok((await top()) > 0)
  await fit('full')
  await press('对比原件')
  await press('只看差异')
  assert.deepEqual(await rows('.layout-compare-rows'), expected)
  await esc()
  await title('我的方案')
  assert.ok(await focus(q('.layout-copy-compare')))
  assert.ok((await top()) > 0)
  await ctx.restart()
  assert.deepEqual(await book(), end)
  console.log(
    '通过 · 720 × 550 下 24 字名称、九键和旋钮全变、表格末行与列表滚动位置可达，满 16 套禁用复制，重启后完整',
  )
})

await offlineWindow('copy-conflicts', async (ctx) => {
  const { q, visible, size } = ctx
  const {
    book,
    change,
    run,
    btn,
    press,
    esc,
    closed,
    title,
    panel,
    list,
    item,
    copy,
    input,
    bind,
    positions,
    fit,
  } = controls(ctx)
  const oldName = '准备外出'
  const source = (await change({ action: 'save', name: oldName, pin: true })).items[0]
  await change({ action: 'save', name: '预留' })
  await size(720, 550)
  await panel()
  await list()
  await copy(oldName)
  await bind(6, '记忆')
  await input().fill('外出副本')
  const renamed = '准备出门'
  const external = await change({ action: 'rename', id: source.id, name: renamed })
  await press('保存副本')
  const alert = q('.copy-footer [role=alert]')
  await visible(alert)
  assert.match(await alert.innerText(), /刷新/)
  assert.deepEqual(await book(), external)
  assert.deepEqual(await positions(), ['K07'])
  assert.ok(await btn('保存副本').isDisabled())
  await fit('stale')
  await press('刷新方案')
  await visible(q('.copy-identity strong').filter({ hasText: renamed }))
  assert.deepEqual(await positions(), ['K07'])
  assert.equal(await input().inputValue(), '外出副本')
  assert.deepEqual(await book(), external)
  await press('保存副本')
  await title('我的方案')
  const saved = await book()
  unchanged(external, saved)
  assert.equal(saved.items.at(-1).mapping[6], 'memory')
  assert.equal(saved.items.at(-1).name, '外出副本')
  console.log('通过 · 编辑时原方案改名，旧提交被拒绝。刷新保留键位和名称，用户再保存后只增加一套')

  await copy(renamed)
  await bind(7, '快速提问')
  await change({ action: 'delete', id: source.id })
  await run({ op: 'dial', dial: 'room' })
  const newer = await change({ action: 'save', name: renamed })
  assert.notEqual(newer.items.at(-1).id, source.id)
  await press('保存副本')
  await visible(btn('刷新方案'))
  await press('刷新方案')
  await visible(alert.filter({ hasText: '原方案已被修改或删除' }))
  assert.ok(await btn('保存副本').isDisabled())
  await fit('replaced')
  await press('返回列表')
  await press('放弃副本')
  await title('我的方案')
  assert.deepEqual(await book(), newer)
  assert.equal(await item(renamed).count(), 1)
  console.log('通过 · 已删除的原方案即使同名重建也不能接手早先草稿，放弃后保持重建版本和独立副本')

  const dir = await ctx.app.evaluate(({ app }) => app.getPath('userData'))
  assert.equal(dirname(dir), resolve('.tmp'))
  assert.match(basename(dir), /^copy-conflicts-\w{6}$/)
  // A failing insert on the temporary library must leave the form and undo
  // point available for a retry. Remove the fixture before cleaning up.
  const db = new DatabaseSync(join(dir, 'companion.sqlite'))
  try {
    db.exec(
      "CREATE TRIGGER refuse_copy AFTER INSERT ON key_layouts BEGIN SELECT RAISE(ABORT,'模拟写入中断'); END",
    )
    await copy(renamed)
    await input().fill('重新保存')
    await bind(8, '续聊清单')
    await press('保存副本')
    await visible(btn('刷新方案'))
    assert.deepEqual(await book(), newer)
    assert.deepEqual(await positions(), ['K09'])
    db.exec('DROP TRIGGER refuse_copy')
    await press('刷新方案')
    await visible(q('.copy-summary'))
    await press('保存副本')
    await title('我的方案')
    const recovered = await book()
    unchanged(newer, recovered)
    assert.equal(recovered.items.at(-1).name, '重新保存')
    assert.equal(recovered.items.at(-1).mapping[8], 'resume')
    await esc()
    await closed()
    db.prepare("UPDATE key_layouts SET config='invalid' WHERE name=?").run('预留')
  } finally {
    db.close()
  }
  await ctx.restart()
  await panel()
  await list()
  const final = await book()
  assert.equal(final.damaged.length, 1)
  assert.equal(await item('预留').locator('.layout-copy').count(), 0)
  assert.equal(await q('.layout-copy').count(), final.items.length)
  assert.deepEqual(final.previous, newer.previous)
  console.log('通过 · 写入中断不留下半份副本，刷新后可重试。异常条目没有复制入口，原恢复点保留')
})

await offlineWindow('copy-exchange', async (ctx) => {
  const { page, q, visible } = ctx
  const {
    book,
    change,
    press,
    btn,
    key,
    bind,
    input,
    esc,
    panel,
    list,
    copy,
    focus,
    positions,
    rows,
    fit,
    title,
  } = controls(ctx)
  const old = '值班时用'
  const first = await change({ action: 'save', name: old, pin: true })
  await panel()
  await list()
  await copy(old)
  await input().fill('左手操作')
  await key(2).click()
  await press('对调按键')
  assert.ok(await focus(key(2)))
  await page.keyboard.press('ArrowDown')
  assert.ok(await focus(key(5)))
  assert.ok(await btn('保存副本').isDisabled())
  assert.ok(await btn('撤销').isDisabled())
  assert.deepEqual(await q('.copy-swap-preview .row strong').allTextContents(), ['下一项', '新会话'])
  await fit('swap')
  await esc()
  assert.deepEqual(await positions(), [])
  assert.ok(await focus(key(2)))
  await press('对调按键')
  await key(5).click()
  assert.deepEqual(await positions(), ['K03', 'K06'])
  assert.deepEqual(await q('.copy-pad [data-changed=true] strong').allTextContents(), ['下一项', '新会话'])
  await press('撤销')
  assert.deepEqual(await positions(), [])
  assert.ok(await btn('撤销').isDisabled())
  await press('重做')
  await bind(9, '选择会话')
  assert.ok(await btn('对调按键').isDisabled())
  await press('查看差异')
  await press('全部还原')
  assert.equal(await input().inputValue(), '左手操作')
  assert.deepEqual(await positions(), [])
  await press('撤销')
  assert.deepEqual(await positions(), ['K03', 'K06', '旋钮'])
  await ctx.size(720, 550)
  await key(7).click()
  await press('对调按键')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  await visible(q('.copy-swap-preview').filter({ hasText: '动作已相同' }))
  await page.keyboard.press('ArrowUp')
  await fit('swap-small')
  await page.keyboard.press('Enter')
  assert.deepEqual(await positions(), ['K03', 'K06', 'K08', '旋钮'])
  await press('查看差异')
  assert.deepEqual(await rows(), [
    ['K03', '新会话', '下一项'],
    ['K06', '下一项', '留空'],
    ['K08', '留空', '新会话'],
    ['旋钮', '选择角色', '选择会话'],
  ])
  assert.deepEqual(await book(), first)
  await press('保存副本')
  await title('我的方案')
  const saved = await book()
  unchanged(first, saved)
  assert.deepEqual(
    saved.items[1].mapping,
    first.items[0].mapping.with(2, 'next').with(5, 'none').with(7, 'new'),
  )
  console.log(
    '通过 · 对调前预览与取消、相同动作与旋钮排除、键盘对调、整份还原和单步撤销正确，名称保留，保存后四处修改一致',
  )
})

// Change only the isolated app's inbox and local demo stream. Neither path
// should reset a name, a partially edited board, or the editor's focus.
await offlineWindow('copy-incoming', async (ctx) => {
  const { q, ipc, visible } = ctx
  const { run, change, state, book, press, panel, list, copy, input, bind, positions, title, focus, fit } =
    controls(ctx)
  const first = await change({ action: 'save', name: '周末模式' })
  const initial = await state()
  assert.equal(initial.service, 'demo')
  const text = '这行留着，稍后再写。'
  await q('.composer textarea').fill(text)
  await panel()
  await list()
  await copy('周末模式')
  await bind(2, '聊天常用语')
  await input().fill('周末看展')
  const query = '今天想换个节奏，给我一个简短的建议。'
  const sent = await run({ op: 'send', service: initial.service, room: initial.room, text: query })
  assert.ok(sent.sent)
  assert.equal(sent.state.lines.at(-1).status, 'stream')
  for (const platform of ['qq', 'weixin', 'telegram']) await ipc({ op: 'demo', platform })
  const incoming = await ipc({
    op: 'example',
    platform: 'qq',
    actor: '阿远',
    text: '模拟来信，周末在图书馆碰面。',
  })
  assert.equal(incoming.inbox.letters.length, 4)
  await visible(q('.mail-notice').filter({ hasText: '4 条社交消息待回复' }))
  await visible(q('.theirs[data-status=done]'))
  assert.ok(await focus(input()))
  assert.equal(await input().inputValue(), '周末看展')
  assert.deepEqual(await positions(), ['K03'])
  assert.deepEqual(await book(), first)
  assert.equal(await q('.composer textarea').inputValue(), text)
  await press('撤销')
  assert.deepEqual(await positions(), [])
  await press('重做')
  await press('查看差异')
  await fit('incoming')
  await press('保存副本')
  await title('我的方案')
  const after = await book()
  unchanged(first, after)
  assert.equal(after.items[1].name, '周末看展')
  assert.equal(after.items[1].mapping[2], 'phrases')
  const s = await state()
  assert.equal(s.lines.length, 2)
  assert.equal(s.lines[0].content, query)
  assert.equal(s.lines[1].status, 'done')
  assert.equal(s.room, initial.room)
  assert.equal(await q('.composer textarea').inputValue(), text)
  assert.deepEqual((await ctx.inspect()).letters, incoming.inbox.letters)
  assert.ok(incoming.inbox.letters.every((m) => m.demo && m.state === 'pending' && !m.attempt && !m.answer))
  console.log(
    '通过 · 编辑时本地模拟回复完成、三平台四封模拟来信抵达，未丢失输入焦点、名称、草稿和撤销记录，未触发额外发送',
  )
})

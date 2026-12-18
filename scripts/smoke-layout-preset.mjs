// Check these independently specified defaults against both the page and
// the stored result. No account, board, real file chooser or desktop input.
import assert from 'node:assert/strict'
import { basename, dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { offlineWindow } from './offline-window.mjs'

const basic = ['continue', 'stop', 'new', 'prev', 'confirm', 'next', 'mode', 'none', 'none']
const templates = {
  默认: { mapping: basic, dial: 'person' },
  日常: { mapping: basic.with(6, 'memory'), dial: 'person' },
  编程: { mapping: basic.with(2, 'ask').with(6, 'new'), dial: 'room' },
}
const names = Object.keys(templates)
const labels = {
  continue: '继续',
  stop: '停止',
  new: '新会话',
  prev: '上一项',
  confirm: '确认',
  next: '下一项',
  mode: '切换模式',
  memory: '记忆',
  ask: '快速提问',
  resume: '续聊清单',
  phrases: '聊天常用语',
  inbox: '旋钮选信',
  none: '留空',
  person: '选择角色',
  room: '选择会话',
}
const values = (item) => [...item.mapping, item.dial].map((k) => labels[k])
const compareRows = (before, after) =>
  values(before).flatMap((v, i) =>
    v === values(after)[i] ? [] : [[i < 9 ? 'K0' + (i + 1) : '旋钮', v, values(after)[i]]],
  )
const words = '先把单元测试和日志放在一起，稍后再发。'
function controls(ctx) {
  const { q, click, visible } = ctx
  const request = async (c) => ctx.page.evaluate((c) => window.companion.run(c), c)
  const run = async (c) => {
    const result = await request(c)
    assert.equal(result.error, undefined)
    return result
  }
  const book = async () => (await run({ op: 'layouts', action: 'list' })).layouts
  const change = async (edit) =>
    (await run({ op: 'layouts', revision: (await book()).revision, ...edit })).layouts
  const state = async () => {
    const { version, ...state } = (await run({ op: 'read' })).state
    return state
  }
  const modal = () => q('dialog[open]')
  const button = (text) => modal().getByRole('button', { name: text, exact: true })
  const press = (text) => button(text).click()
  const title = async (text) => {
    await visible(q('dialog[open][aria-label="' + text + '"]'))
    assert.equal(await modal().count(), 1)
  }
  const draft = () => q('.composer textarea')
  const panel = async () => {
    await q('.navfoot button').filter({ hasText: 'SU7 设备' }).click()
    await visible(q('.layout-tools button:enabled').first())
  }
  const list = async () => {
    await click('我的方案')
    await title('我的方案')
  }
  const starter = (name) => button('从' + name + '新建')
  const preset = (name) => q('.su7-presets').getByText(name, { exact: true })
  const input = () => modal().getByLabel('方案名称', { exact: true })
  const key = (i) => q('.copy-pad button').nth(i)
  const bind = async (i, s) => {
    await key(i).click()
    await q('.copy-options,.copy-dials').getByRole('button', { name: s, exact: true }).click()
  }
  const row = (name) => modal().getByRole('group', { name, exact: true })
  const rows = (sel = '.layout-diff') =>
    q(sel + ' tbody tr').evaluateAll((ts) =>
      ts.map((t) => Array.from(t.children, (c) => c.textContent).filter(Boolean)),
    )
  const focus = async (loc) =>
    assert.equal(await loc.evaluate((el) => document.activeElement === el), true, await loc.innerText())
  const esc = () => ctx.page.keyboard.press('Escape')
  const closed = () => modal().waitFor({ state: 'hidden' })
  const editor = async (name, suggestion = '我的' + name) => {
    await title('新建方案')
    await ctx.page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '方案名称')
    assert.deepEqual(await input().evaluate((el) => [el.value, el.selectionStart, el.selectionEnd]), [
      suggestion,
      0,
      suggestion.length,
    ])
    assert.equal(await q('.copy-identity strong').first().innerText(), name)
    assert.deepEqual(await q('.copy-pad strong').allTextContents(), values(templates[name]))
    assert.equal(await q('.copy-pad [data-changed=true]').count(), 0)
    assert.ok(await button('撤销').isDisabled())
  }
  const fit = async (name) => {
    await modal().evaluate(async (node) => {
      await Promise.allSettled(node.getAnimations({ subtree: true }).map((a) => a.finished))
    })
    const broken = await modal().evaluate((root) => {
      const issues = []
      const bounds = root.getBoundingClientRect()
      if (
        bounds.left < 0 ||
        bounds.top < 0 ||
        bounds.right > innerWidth + 1 ||
        bounds.bottom > innerHeight + 1
      )
        issues.push('dialog')
      const sel =
        '.layout-compare-names,.layout-compare,.layout-body,.layout-foot,.layout-starters,.starter-columns,.layout-start-preset,.copy-identity,.copy-identity strong,.copy-context,.copy-footer,.copy-summary,.copy-discard,.copy-heading,.copy-preview-name,.layout-copy-result,.copy-content,.copy-review,.layout-copy-dialog,button'
      for (const el of [root, ...root.querySelectorAll(sel)]) {
        if (
          el.scrollWidth > el.clientWidth + 2 ||
          (!el.matches('.layout-body,.copy-review') && el.scrollHeight > el.clientHeight + 2)
        )
          issues.push([el.className, el.scrollWidth, el.clientWidth, el.scrollHeight, el.clientHeight])
      }
      return issues
    })
    assert.deepEqual(broken, [], name + ' ' + JSON.stringify(broken))
    if (process.env.SU7_SHOTS && name) {
      await q('.toast').waitFor({ state: 'hidden' })
      await ctx.shot('preset-' + name)
    }
  }
  return {
    request,
    run,
    book,
    change,
    state,
    modal,
    button,
    press,
    draft,
    panel,
    list,
    starter,
    preset,
    input,
    key,
    bind,
    row,
    rows,
    focus,
    esc,
    closed,
    editor,
    fit,
    title,
  }
}
async function database(ctx, fn, readOnly = true) {
  const root = await ctx.app.evaluate(({ app }) => app.getPath('userData'))
  assert.equal(dirname(root), resolve('.tmp'))
  assert.match(basename(root), /^preset-[a-z]+-\w{6}$/)
  const db = new DatabaseSync(join(root, 'companion.sqlite'), { readOnly })
  try {
    await fn(db)
  } finally {
    db.close()
  }
}
function added(before, after, name, layout) {
  const item = after.items.at(-1)
  assert.ok(!before.items.some((row) => row.id === item.id))
  assert.notEqual(before.revision, after.revision)
  assert.deepEqual(item, { id: item.id, name, ...layout })
  assert.deepEqual(after, { ...before, revision: after.revision, items: [...before.items, item] })
  return item
}

await offlineWindow('preset-guide', async (ctx) => {
  const { q, visible, click, size } = ctx
  const {
    book,
    state,
    press,
    draft,
    panel,
    list,
    starter,
    input,
    bind,
    row,
    rows,
    focus,
    esc,
    closed,
    editor,
    fit,
    title,
    button,
  } = controls(ctx)
  const name = '代码复查'
  const chosen = { mapping: templates.编程.mapping.with(6, 'resume'), dial: 'person' }
  const before = await book()
  assert.equal(before.items.length, 0)
  assert.deepEqual(before.current, templates.默认)
  const prior = await state()
  await size(1180, 900)
  await draft().fill(words)
  await panel()
  let saved
  await database(ctx, async (db) => {
    const version = () => db.prepare('PRAGMA data_version').get().data_version
    const start = version()
    await list()
    assert.deepEqual(
      await q('.layout-starters button').evaluateAll((bs) =>
        bs.map((b) =>
          Array.from(b.children)
            .slice(0, 4)
            .map((s) => s.textContent),
        ),
      ),
      names.map((n) => [n, ...[2, 6, 9].map((i) => values(templates[n])[i])]),
    )
    await fit('empty')
    await starter('编程').click()
    await editor('编程')
    await input().fill(name)
    await bind(6, '续聊清单')
    await fit('editor')
    await bind(9, '选择角色')
    await fit('dial')
    await press('查看差异')
    const diff = compareRows(templates.编程, chosen)
    assert.deepEqual(await rows(), diff)
    await fit('review')
    assert.deepEqual(await book(), before)
    assert.deepEqual(await state(), prior)
    assert.equal(version(), start)
    await press('保存方案')
    await title('我的方案')
    await visible(button('对比内置方案'))
    saved = await book()
    added(before, saved, name, chosen)
    assert.notEqual(version(), start)
    const committed = version()
    assert.deepEqual(await state(), prior)
    await focus(button('对比内置方案'))
    assert.ok(await button('对比方案').isDisabled())
    await fit('saved')
    console.log(
      '通过 · 零资料从编程新建，核对 K07 和旋钮，编辑期间零提交，首次保存只新增一套，当前键位与聊天保留',
    )
    await press('对比内置方案')
    await focus(button('交换左右'))
    const pair = () => q('.layout-compare-names strong').allTextContents()
    assert.deepEqual(await pair(), ['编程', name])
    assert.equal(await q('.layout-compare-names button:enabled').count(), 0)
    await fit('compare')
    await press('只看差异')
    assert.deepEqual(await rows('.layout-compare-rows'), diff)
    await press('交换左右')
    assert.deepEqual(await pair(), [name, '编程'])
    assert.deepEqual(await rows('.layout-compare-rows'), compareRows(chosen, templates.编程))
    await fit('swapped')
    await esc()
    await focus(button('对比内置方案'))
    await row(name).getByText('预览切换').click()
    assert.deepEqual(await rows(), compareRows(before.current, chosen))
    await fit('apply')
    await esc()
    await esc()
    await closed()
    assert.deepEqual(await book(), saved)
    assert.equal(await draft().inputValue(), words)
    assert.equal(version(), committed)
    console.log(
      '通过 · 仅一套已存方案也能对比起始模板。两侧换位和取消不提交，应用预览准确改用当前键位作参照',
    )
  })
  await ctx.restart()
  assert.deepEqual(await book(), saved)
  await panel()
  await list()
  assert.equal(await button('对比内置方案').count(), 0)
  await row(name).getByText('预览切换').click()
  await press('应用方案')
  await closed()
  const applied = await book()
  assert.deepEqual(applied.current, chosen)
  assert.deepEqual(applied.previous, before.current)
  await click('恢复上次')
  await press('确认恢复')
  await closed()
  const restored = await book()
  assert.deepEqual(restored.current, before.current)
  assert.deepEqual(restored.previous, chosen)
  assert.deepEqual(restored.items, saved.items)
  console.log('通过 · 重启保留新方案，单独预览并确认才改键，可直接恢复最初键位，不改变会话或启用设备')
})

await offlineWindow('preset-keyboard', async (ctx) => {
  const { q, visible, size, page } = ctx
  const {
    book,
    press,
    draft,
    panel,
    list,
    starter,
    preset,
    input,
    key,
    focus,
    esc,
    closed,
    editor,
    fit,
    title,
    button,
  } = controls(ctx)
  const before = await book()
  await draft().fill(words)
  await size(720, 550)
  await panel()
  const library = q('.layout-tools button').first()
  await library.press('Enter')
  await title('我的方案')
  await focus(starter('默认'))
  await fit('empty-small')
  for (const [k, name] of [
    ['ArrowUp', '编程'],
    ['ArrowDown', '默认'],
    ['ArrowRight', '日常'],
    ['End', '编程'],
    ['Home', '默认'],
    ['ArrowLeft', '编程'],
  ]) {
    await page.keyboard.press(k)
    await focus(starter(name))
  }
  await page.keyboard.press('Space')
  await editor('编程')
  await esc()
  await focus(starter('编程'))
  await esc()
  await closed()
  await focus(library)
  await preset('默认').press('Enter')
  await title('查看方案')
  assert.equal(await button('应用方案').count(), 0)
  assert.equal(await q('.layout-diagram > div').count(), 10)
  await fit('matching')
  await button('以此新建').press('Space')
  await editor('默认')
  await fit('default')
  await esc()
  await title('查看方案')
  await focus(button('以此新建'))
  await esc()
  await closed()
  await focus(preset('默认'))
  assert.deepEqual(await book(), before)
  console.log(
    '通过 · 首次打开用方向键及首尾键选择三套方案。已在用的默认布局可直接起草，取消逐层退回原入口和焦点',
  )
  await preset('日常').click()
  await title('切换方案')
  await fit('preview')
  await press('以此新建')
  await editor('日常')
  await input().fill('日常')
  await fit('conflict')
  assert.ok(await button('保存方案').isDisabled())
  await input().fill('夜间整理')
  await input().dispatchEvent('keydown', { key: 'Enter', ctrlKey: true, isComposing: true })
  await input().dispatchEvent('keydown', { key: 'Enter', metaKey: true, keyCode: 229 })
  assert.deepEqual(await book(), before)
  await title('新建方案')
  await input().press('Enter')
  await focus(key(0))
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await focus(key(2))
  await button('对调按键').press('Enter')
  await page.keyboard.press('ArrowDown')
  await visible(q('.copy-swap-preview .row').first())
  await fit('swap')
  await page.keyboard.press('Enter')
  assert.deepEqual(await q('.copy-pad [data-changed=true] small').allTextContents(), ['K03', 'K06'])
  await page.keyboard.press('Control+z')
  assert.equal(await q('.copy-pad [data-changed=true]').count(), 0)
  await page.keyboard.press('Meta+Shift+z')
  assert.equal(await q('.copy-pad [data-changed=true]').count(), 2)
  await esc()
  await title('放弃新方案？')
  await fit('discard')
  await focus(button('继续编辑'))
  await esc()
  await title('新建方案')
  assert.equal(await input().inputValue(), '夜间整理')
  await press('查看差异')
  await press('全部还原')
  await press('撤销')
  assert.deepEqual(await q('.copy-pad [data-changed=true] small').allTextContents(), ['K03', 'K06'])
  await esc()
  await press('放弃新方案')
  await title('切换方案')
  await focus(button('以此新建'))
  await esc()
  await closed()
  await focus(preset('日常'))
  assert.deepEqual(await book(), before)
  assert.equal(await draft().inputValue(), words)
  console.log(
    '通过 · 从日常预览新建，组字不误存。键盘对调、撤销重做、全部还原、取消放弃和确认放弃均不动现有键位',
  )
  await preset('编程').click()
  await press('以此新建')
  await editor('编程')
  await press('查看差异')
  await visible(q('.copy-review').filter({ hasText: '与内置方案相同' }))
  await fit('same')
  await page.keyboard.press('Meta+Enter')
  await title('我的方案')
  const saved = await book()
  added(before, saved, '我的编程', templates.编程)
  await press('对比内置方案')
  await visible(q('.layout-compare-tools').filter({ hasText: '完全相同' }))
  await press('只看差异')
  await visible(q('.layout-compare-rows').filter({ hasText: '每个位置的动作都一致' }))
  await esc()
  await esc()
  await closed()
  await focus(preset('编程'))
  await list()
  await starter('编程').click()
  await editor('编程', '我的编程（2）')
  await esc()
  await focus(starter('编程'))
  assert.deepEqual(await book(), saved)
  console.log('通过 · 不改键也能直接从编程预览保存，核对页快捷键保存、同键异名、自动编号和返回焦点通过')
})

await offlineWindow('preset-matrix', async (ctx) => {
  const { page, size, visible, q } = ctx
  const {
    run,
    change,
    book,
    panel,
    list,
    draft,
    preset,
    starter,
    title,
    rows,
    fit,
    editor,
    esc,
    closed,
    focus,
    button,
    press,
  } = controls(ctx)
  await change({ action: 'save', name: '原始设置', pin: true })
  await run({ op: 'map', ...templates.编程 })
  await change({ action: 'save', name: '看代码', pin: true })
  await run({ op: 'virtual', value: true })
  const custom = { mapping: basic.map(() => 'phrases'), dial: 'room' }
  let routes = 0
  await size(720, 550)
  for (const current of [...Object.values(templates), custom]) {
    await run({ op: 'map', ...current })
    await page.reload()
    await visible(draft())
    await draft().fill(words)
    const before = await book()
    assert.deepEqual(before.current, current)
    assert.equal(before.pinned.length, 2)
    await panel()
    await database(ctx, async (db) => {
      const version = () => db.prepare('PRAGMA data_version').get().data_version
      const initial = version()
      for (const name of names) {
        const diff = compareRows(current, templates[name])
        await preset(name).click()
        await title(diff.length ? '切换方案' : '查看方案')
        assert.equal(await button('应用方案').count(), Number(diff.length > 0))
        if (diff.length) assert.deepEqual(await rows(), diff)
        await fit()
        await press('以此新建')
        await editor(name)
        await esc()
        await focus(button('以此新建'))
        await esc()
        await closed()
        await focus(preset(name))
        routes++
        await list()
        assert.equal(await q('.layout-starters[data-empty=false] button:enabled').count(), 3)
        await starter(name).click()
        await editor(name)
        await esc()
        await focus(starter(name))
        await esc()
        await closed()
        routes++
        assert.deepEqual(await book(), before)
        assert.equal(await draft().inputValue(), words)
      }
      assert.equal(version(), initial)
    })
  }
  assert.equal(routes, 24)
  console.log(
    '通过 · 4 套当前键位 × 3 个起点 × 2 个入口，共 24 条路径都读取指定的内置值，取消无写入，保留两处固定和输入草稿',
  )
})

await offlineWindow('preset-retry', async (ctx) => {
  const { size, q, visible, page } = ctx
  const {
    book,
    state,
    change,
    run,
    press,
    button,
    bind,
    draft,
    panel,
    list,
    starter,
    input,
    editor,
    fit,
    title,
    rows,
    esc,
    closed,
  } = controls(ctx)
  const first = (await change({ action: 'save', name: '平时', pin: true })).items[0]
  await run({ op: 'map', ...templates.日常 })
  await change({ action: 'save', name: '打字', pin: true })
  await run({ op: 'map', mapping: basic.with(0, 'phrases'), dial: 'room' })
  await run({ op: 'virtual', value: true })
  const prior = await state()
  const name = '桌面编程'
  const chosen = { mapping: templates.编程.mapping.with(8, 'resume'), dial: 'person' }
  await size(720, 550)
  await draft().fill(words)
  await panel()
  await list()
  await fit('compact')
  await starter('编程').click()
  await editor('编程')
  await input().fill(name)
  await bind(8, '续聊清单')
  await bind(9, '选择角色')
  const renamed = await change({ action: 'rename', id: first.id, name })
  const alert = q('.copy-footer [role=alert]')
  await press('保存方案')
  await visible(button('刷新方案'))
  assert.match(await alert.innerText(), /刷新/)
  assert.deepEqual(await book(), renamed)
  await fit('stale')
  await press('刷新方案')
  await visible(alert.filter({ hasText: '同名' }))
  assert.equal(await input().inputValue(), name)
  assert.deepEqual(await q('.copy-pad strong').allTextContents(), values(chosen))
  assert.ok(await button('保存方案').isDisabled())
  const finalName = '代码走查'
  await input().fill(finalName)
  await press('查看差异')
  assert.deepEqual(await rows(), compareRows(templates.编程, chosen))
  await database(
    ctx,
    async (db) => {
      db.exec(
        "CREATE TRIGGER reject_preset AFTER INSERT ON key_layouts BEGIN SELECT RAISE(ABORT,'模拟写入中断'); END",
      )
      try {
        await press('保存方案')
        await visible(button('刷新方案'))
        assert.match(await alert.innerText(), /模拟写入中断/)
        assert.deepEqual(await rows(), compareRows(templates.编程, chosen))
        assert.deepEqual(await book(), renamed)
      } finally {
        db.exec('DROP TRIGGER reject_preset')
      }
    },
    false,
  )
  await press('刷新方案')
  await visible(q('.copy-summary').filter({ hasText: '已刷新' }))
  await press('返回编辑')
  assert.equal(await input().inputValue(), finalName)
  await press('撤销')
  assert.deepEqual(await q('.copy-pad [data-changed=true] small').allTextContents(), ['K09'])
  await press('重做')
  await input().dispatchEvent('keydown', { key: 'Enter', ctrlKey: true, repeat: true })
  assert.deepEqual(await book(), renamed)
  await input().evaluate((el) => {
    for (const mod of ['ctrlKey', 'metaKey'])
      el.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', [mod]: true, bubbles: true, cancelable: true }),
      )
  })
  await title('我的方案')
  const saved = await book()
  added(renamed, saved, finalName, chosen)
  assert.deepEqual(await state(), prior)
  assert.deepEqual(saved.pinned, renamed.pinned)
  console.log('通过 · 并发改名、刷新后重名、插入中断都可原地修正，草稿与撤销记录保留，组合键连发只保存一次')
  await press('对比内置方案')
  assert.equal(await q('.layout-compare-names button:enabled').count(), 0)
  await press('只看差异')
  assert.deepEqual(await rows('.layout-compare-rows'), compareRows(templates.编程, chosen))
  await esc()
  await press('对比方案')
  assert.equal(await q('.layout-compare-names button:enabled').count(), 2)
  await esc()
  await esc()
  await closed()
  assert.equal(await draft().inputValue(), words)
  assert.deepEqual(await book(), saved)
  await ctx.restart()
  assert.deepEqual(await book(), saved)
  console.log('通过 · 临时对比锁定内置方案与新方案，常规对比仍可另选，两处固定、模拟设备和恢复点都保留')
})

await offlineWindow('preset-capacity', async (ctx) => {
  const { q, visible, size, click } = ctx
  const {
    book,
    change,
    panel,
    preset,
    list,
    starter,
    input,
    editor,
    fit,
    press,
    title,
    button,
    esc,
    closed,
    row,
  } = controls(ctx)
  const reserved = ['我的编程', '我的编程（２）', 'Work   Days']
  for (let i = 0; i < 14; i++)
    await change({ action: 'save', name: reserved[i] ?? '常用方案' + i, pin: i < 2 })
  await database(
    ctx,
    async (db) => {
      db.prepare('INSERT INTO key_layouts VALUES (?,?,?,?)').run(
        'damaged',
        '我的编程（3）',
        '我的编程(3)',
        'invalid',
      )
    },
    false,
  )
  const before = await book()
  assert.equal(before.damaged.length, 1)
  await size(720, 550)
  await panel()
  await list()
  await starter('编程').click()
  await editor('编程', '我的编程（4）')
  const max = '看代码'.repeat(7) + '第六组'
  assert.equal(Array.from(max).length, 24)
  for (const [name, reason] of [
    ['　', /请填写/],
    ['默认', /内置/],
    [' ＷＯＲＫ days ', /同名/],
    ['我的编程(３)', /同名/],
    [max + '新', /24/],
  ]) {
    await input().fill(name)
    assert.ok(await button('保存方案').isDisabled())
    assert.match(await q('.copy-footer [role=alert]').innerText(), reason)
    await input().press('Control+Enter')
    await title('新建方案')
    assert.deepEqual(await book(), before)
  }
  await input().fill(max)
  await press('查看差异')
  await fit('long')
  await press('保存方案')
  await visible(button('对比内置方案'))
  const full = await book()
  added(before, full, max, templates.编程)
  assert.equal(await q('.layout-starters button:disabled').count(), 3)
  await press('对比内置方案')
  await fit('long-pair')
  await esc()
  await esc()
  await closed()
  await preset('默认').click()
  await title('查看方案')
  assert.ok(await button('以此新建').isDisabled())
  await esc()
  await closed()
  await preset('编程').click()
  await title('切换方案')
  assert.ok(await button('以此新建').isDisabled())
  assert.ok(await button('应用方案').isEnabled())
  await press('应用方案')
  await closed()
  assert.deepEqual((await book()).current, templates.编程)
  await click('恢复上次')
  await press('确认恢复')
  await closed()
  const restored = await book()
  assert.deepEqual(restored.current, before.current)
  assert.deepEqual(restored.pinned, before.pinned)
  assert.deepEqual(restored.items, full.items)
  await list()
  await fit('full')
  await row(max).getByTitle('删除', { exact: true }).click()
  await press('确认删除')
  await title('我的方案')
  await starter('编程').click()
  await editor('编程', '我的编程（4）')
  await esc()
  await esc()
  await closed()
  assert.deepEqual((await book()).damaged, before.damaged)
  console.log(
    '通过 · 已损坏条目、全半角重名与空白都计入检查。24 字名称可用。第 16 个位置占满后仍可应用和恢复，腾出位置即恢复新建',
  )
})

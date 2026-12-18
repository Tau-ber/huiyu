import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { offlineWindow } from './offline-window.mjs'
import {
  added,
  controls,
  database,
  differences,
  expected,
  left,
  right,
  values,
  words,
} from './mix-fixture.mjs'

await offlineWindow('mix-guide', async (ctx) => {
  const { app, q, click, size, visible } = ctx
  const {
    book,
    state,
    draft,
    panel,
    list,
    compare,
    mix,
    button,
    input,
    board,
    press,
    rows,
    row,
    focus,
    esc,
    closed,
    fit,
    title,
    take,
    review,
  } = controls(ctx)
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
  }, resolve('docs/key-layouts.example.json'))
  await size(1180, 900)
  await draft().fill(words)
  const prior = await state()
  await panel()
  await list()
  await press('导入方案')
  await press('勾选新方案')
  await press('导入所选')
  await visible(q('.layout-notice').filter({ hasText: '已新增 3 套' }))
  const original = await book()
  const [a, b] = original.items
  assert.equal(a.name, '晚间聊天')
  assert.equal(b.name, '代码复盘')
  const name = '聊天与排错'
  const result = {
    mapping: ['continue', 'stop', 'ask', 'prev', 'confirm', 'next', 'resume', 'none', 'none'],
    dial: 'person',
  }
  let stored
  await database(ctx, async (db, version) => {
    const v = version()
    await compare()
    await fit('compare')
    await mix()
    assert.deepEqual(await input().evaluate((n) => [n.value, n.selectionStart, n.selectionEnd]), [
      '晚间聊天 + 代码复盘',
      0,
      11,
    ])
    assert.deepEqual(await q('.mix-sources strong').allTextContents(), [a.name, b.name])
    assert.deepEqual(await q('.mix-rows > div small').allTextContents(), ['K03', '旋钮'])
    await board(a)
    await input().fill(name)
    await take(2, 'B').click()
    await board(result)
    assert.deepEqual(await q('.mix-pad [data-source=B] small').allTextContents(), ['K03'])
    assert.deepEqual(await q('.mix-pad [data-source=A] small').allTextContents(), ['旋钮'])
    assert.deepEqual(await q('.mix-summary span').allTextContents(), ['A 1', 'B 1', '共用 8'])
    await fit('choose')
    assert.deepEqual(await q('.mix-current small').allTextContents(), ['K03 · K07'])
    assert.deepEqual(
      await q('.mix-detail:visible').evaluateAll((lines) =>
        lines.map((el) => Array.from(el.querySelectorAll('span,strong'), (e) => e.textContent)),
      ),
      differences(original.current, result),
    )
    await press('对比当前')
    assert.deepEqual(await rows(), differences(original.current, result))
    assert.deepEqual(await q('.layout-diff thead th').allTextContents(), ['2 处变化', '当前', '', '新方案'])
    await fit('current')
    await press('对照来源')
    assert.equal(await q('.mix-table tbody tr').count(), 10)
    await press('返回编辑')
    await board(result)
    await review(a, b, result)
    await fit('review')
    assert.equal(version(), v)
    assert.deepEqual(await book(), original)
    assert.deepEqual(await state(), prior)
    console.log(
      '通过 · 从示例选用 B 的快速提问和 A 的角色旋钮，八处共用，核对全部十项。独立连接确认编辑和核对期间零写入',
    )
    await press('保存方案')
    await title('我的方案')
    await visible(button('对比 A'))
    stored = await book()
    added(original, stored, name, result)
    assert.notEqual(version(), v)
    const committed = version()
    await focus(button('对比 A'))
    await fit('saved')
    for (const [label, source] of [
      ['A', a],
      ['B', b],
    ]) {
      const target = button('对比 ' + label)
      await target.click()
      await title('对比方案')
      assert.deepEqual(await q('.layout-compare-names strong').allTextContents(), [source.name, name])
      await press('只看差异')
      assert.deepEqual(await rows('.layout-compare-rows'), differences(source, result))
      await fit('vs-' + label.toLowerCase())
      await esc()
      await title('我的方案')
      await focus(target)
    }
    await row(name).getByText('预览切换').click()
    assert.deepEqual(await rows(), differences(original.current, result))
    await fit('apply')
    await esc()
    await esc()
    await closed()
    assert.equal(version(), committed)
    assert.deepEqual(await book(), stored)
    assert.deepEqual(await state(), prior)
    assert.equal(await draft().inputValue(), words)
    console.log(
      '通过 · 保存只新增一套，分别对比 A、B 后焦点返回原按钮。应用预览相对当前键位，取消时键位、恢复点与草稿均保留',
    )
  })
  await ctx.restart()
  assert.deepEqual(await book(), stored)
  await panel()
  await list()
  assert.equal(await q('.layout-copy-compare').count(), 0)
  await row(name).getByText('预览切换').click()
  await press('应用方案')
  await closed()
  const applied = await book()
  assert.deepEqual(applied.current, result)
  assert.deepEqual(applied.previous, original.current)
  assert.deepEqual(applied.items, stored.items)
  await click('恢复上次')
  await press('确认恢复')
  await closed()
  const restored = await book()
  assert.deepEqual(restored.current, original.current)
  assert.deepEqual(restored.previous, result)
  assert.deepEqual(restored.items, stored.items)
  console.log('通过 · 组合重启后独立存在，需单独确认才应用，恢复后两套来源、第三套组合和其他已存方案均保留')
})

await offlineWindow('mix-keyboard', async (ctx) => {
  const { page, q, click, size, visible } = ctx
  const {
    seed,
    book,
    draft,
    focus,
    mix,
    press,
    rows,
    take,
    board,
    button,
    input,
    title,
    fit,
    pad,
    manual,
    bind,
    esc,
    closed,
    review,
  } = controls(ctx)
  await size(720, 550)
  const before = await seed()
  const pinned = q('.layout-pins-compare')
  await click('对比固定方案')
  await press('交换左右')
  await press('只看差异')
  const offset = await q('.layout-compare-rows').evaluate((el) => {
    el.scrollTop = el.scrollHeight
    return el.scrollTop
  })
  assert.ok(offset > 0)
  await mix()
  await board(right)
  assert.equal(await input().inputValue(), right.name + ' + ' + left.name)
  await esc()
  await title('对比方案')
  await focus(button('组合新方案'))
  assert.deepEqual(await rows('.layout-compare-rows'), differences(right, left))
  assert.equal(await q('.layout-compare-rows').evaluate((el) => el.scrollTop), offset)
  await esc()
  await closed()
  await focus(pinned)
  assert.deepEqual(await book(), before)
  console.log(
    '通过 · 720 × 550 从固定栏进入，对调 A 和 B 后取消组合，十行差异、左右顺序、滚动位置与两级焦点均恢复',
  )
  await pinned.press('Enter')
  await mix()
  await input().dispatchEvent('keydown', { ctrlKey: true, key: 'Enter', isComposing: true })
  await input().dispatchEvent('keydown', { metaKey: true, key: 'Enter', repeat: true })
  await input().press('Enter')
  await focus(take(0, 'A'))
  const key = (k) => page.keyboard.press(k)
  await key('ArrowRight')
  await focus(take(0, 'B'))
  await board(left)
  await key('Enter')
  await board(expected(1))
  await key('a')
  await board(left)
  await key('ArrowDown')
  await key('b')
  await focus(take(1, 'B'))
  await key('End')
  await focus(take(9, 'B'))
  await key('Space')
  await board(expected(514))
  await fit('compact')
  await key('Home')
  await focus(take(0, 'A'))
  await press('全用 B')
  await focus(take(9, 'B'))
  await board(right)
  assert.ok(await button('全用 B').isDisabled())
  await press('撤销')
  await board(expected(514))
  await press('重做')
  await board(right)
  await press('全用 A')
  await focus(take(9, 'A'))
  await board(left)
  await key('Control+z')
  await board(right)
  await key('Control+Shift+z')
  await board(left)
  await key('Control+z')
  await key('Control+z')
  await board(expected(514))
  console.log(
    '通过 · 输入法组字与长按未误存，方向键、首尾键只移动焦点。A、B、空格、回车均可选用，整套替换可单步撤销、重做',
  )
  await pad(4).click()
  await focus(manual(4))
  await bind(4, '记忆')
  await press('对调按键')
  assert.ok(await button('保存方案').isDisabled())
  await esc()
  await focus(manual(4))
  await press('对调按键')
  await manual(2).click()
  await esc()
  const swapped = { ...expected(514), mapping: expected(514).mapping.with(2, 'memory').with(4, 'new') }
  await board(swapped)
  assert.deepEqual(await q('.mix-pad [data-source=custom] small').allTextContents(), ['K03', 'K05'])
  await press('撤销')
  const result = { ...expected(514), mapping: expected(514).mapping.with(4, 'memory') }
  await board(result)
  await pad(4).click()
  await press('用 A 的动作')
  await press('返回选用')
  await board(expected(514))
  await press('撤销')
  await board(result)
  await take(4, 'B').click()
  await board(expected(530))
  await press('撤销')
  await board(result)
  await input().fill('从固定栏组合')
  await review(left, right, result)
  const warnings = await q('.layout-warning').allTextContents()
  assert.ok(warnings.some((v) => v.includes('没有「停止」')))
  assert.ok(warnings.some((v) => v.includes('K02') && v.includes('发送')))
  assert.equal(warnings.length, 2)
  await fit('warnings')
  await q('.copy-review').dispatchEvent('keydown', { key: 'Escape', repeat: true })
  await q('.copy-review').dispatchEvent('keydown', { key: 'Escape', isComposing: true })
  await visible(q('.mix-table'))
  await esc()
  await esc()
  await title('放弃组合？')
  await focus(button('继续编辑'))
  await key('Escape')
  await key('Escape')
  await title('放弃组合？')
  await fit('discard')
  await esc()
  await board(result)
  assert.equal(await input().inputValue(), '从固定栏组合')
  await press('取消')
  await press('放弃组合')
  await title('对比方案')
  await focus(button('组合新方案'))
  assert.deepEqual(await book(), before)
  assert.equal(await draft().inputValue(), words)
  console.log(
    '通过 · 自由改键、对调、重选 A 或 B 与撤销共用历史。核对提示按当前键位计算，放弃前可返回，放弃后无写入',
  )
  await mix()
  await take(7, 'B').click()
  await take(9, 'B').click()
  await board(before.current)
  await press('对比当前')
  assert.match(await q('.copy-review p').innerText(), /与当前设置相同/)
  assert.equal(await q('.copy-review .layout-diff').count(), 0)
  assert.equal(await q('.copy-review .layout-diagram > div').count(), 10)
  await press('返回编辑')
  await press('撤销')
  await press('撤销')
  await board(left)
  await input().fill('旋钮切换会话')
  await take(9, 'B').click()
  await pad(4).click()
  await bind(4, '记忆')
  await esc()
  const custom = { ...expected(512), mapping: left.mapping.with(4, 'memory') }
  await board(custom)
  await fit('custom')
  await review(left, right, custom)
  await q('.copy-review').press('Control+Enter')
  await title('我的方案')
  await visible(button('对比 A'))
  const saved = await book()
  added(before, saved, '旋钮切换会话', custom)
  await press('对比 B')
  await press('只看差异')
  assert.deepEqual(await rows('.layout-compare-rows'), differences(right, custom))
  await esc()
  await focus(button('对比 B'))
  await esc()
  await closed()
  await focus(pinned)
  assert.equal(await draft().inputValue(), words)
  console.log(
    '通过 · 从固定栏组合旋钮和自定义动作，核对后 Ctrl + Enter 只存一套。可立刻对比 B，并返回固定栏',
  )
})

await offlineWindow('mix-equal', async (ctx) => {
  const { q, page, visible, size } = ctx
  const {
    seed,
    change,
    draft,
    panel,
    list,
    compare,
    mix,
    board,
    press,
    pad,
    bind,
    title,
    review,
    fit,
    input,
    book,
    button,
    focus,
    esc,
  } = controls(ctx)
  await size(720, 550)
  const twin = { ...left, name: 'Office 夜班' }
  await seed()
  const addedTwin = await change({
    action: 'copy',
    id: (await book()).items[0].id,
    name: twin.name,
    changes: [],
  })
  const base = left.name + ' + ' + twin.name
  const before = await change({ action: 'save', name: base })
  assert.equal(addedTwin.items.length, 3)
  await page.reload()
  await visible(draft())
  await draft().fill(words)
  await panel()
  await list()
  await compare()
  await q('.layout-compare-names button').nth(1).click()
  await title('选择方案 B')
  assert.equal(await button('组合新方案').count(), 0)
  const find = q('.layout-compare-search input')
  await find.fill('ＯＦＦＩＣＥ 夜')
  await find.press('Enter')
  await title('对比方案')
  await mix()
  assert.deepEqual(await q('.mix-sources strong').allTextContents(), [left.name, twin.name])
  assert.equal(await input().inputValue(), base + '（2）')
  await visible(q('.mix-equal'))
  await board(left)
  await input().press('Enter')
  await focus(pad(0))
  for (const side of ['A', 'B']) assert.ok(await button('全用 ' + side).isDisabled())
  await fit('equal')
  await pad(9).click()
  await bind(9, '选择会话')
  await press('返回选用')
  const result = expected(512)
  await board(result)
  assert.deepEqual(await q('.mix-summary span').allTextContents(), ['共用 9', '自定 1'])
  await review(left, twin, result)
  await press('保存方案')
  await title('我的方案')
  await visible(button('对比 B'))
  added(before, await book(), base + '（2）', result)
  await press('对比 B')
  await press('只看差异')
  assert.deepEqual(await q('.layout-compare-rows tbody th').allTextContents(), ['旋钮'])
  await esc()
  await press('从编程新建')
  await press('保存方案')
  await press('对比内置方案')
  assert.equal(await button('组合新方案').count(), 0)
  await press('交换左右')
  assert.equal(await button('组合新方案').count(), 0)
  assert.equal(await draft().inputValue(), words)
  console.log(
    '通过 · 可换选非固定的同键方案，重名建议自动编号。相同位置仍能改旋钮，内置与已存方案的临时对比不出现组合入口',
  )
})

await offlineWindow('mix-retry', async (ctx) => {
  const { q, size, visible } = ctx
  const {
    seed,
    list,
    compare,
    mix,
    take,
    board,
    input,
    change,
    press,
    book,
    fit,
    review,
    button,
    title,
    draft,
    state,
  } = controls(ctx)
  await size(720, 550)
  const before = await seed()
  const prior = await state()
  const b = before.items[1]
  const alert = q('.copy-footer [role=alert]')
  await list()
  await compare()
  await mix()
  await take(2, 'B').click()
  await take(8, 'B').click()
  await input().fill('夜间整理')
  const renamed = await change({ action: 'rename', id: b.id, name: '夜间整理' })
  await press('保存方案')
  await visible(button('刷新方案'))
  assert.match(await alert.innerText(), /已变化/)
  assert.deepEqual(await book(), renamed)
  await fit('stale')
  await press('刷新方案')
  await visible(alert.filter({ hasText: '同名' }))
  assert.equal(await input().inputValue(), '夜间整理')
  assert.deepEqual(await q('.mix-sources strong').allTextContents(), [left.name, '夜间整理'])
  await board(expected(260))
  assert.ok(await button('保存方案').isDisabled())
  const name = '白天排错'
  await input().fill(name)
  await press('撤销')
  await board(expected(4))
  const result = expected(4)
  await review(left, renamed.items[1], result)
  await database(
    ctx,
    async (db) => {
      db.exec(
        "CREATE TRIGGER fail_mix AFTER INSERT ON key_layouts BEGIN SELECT RAISE(ABORT,'模拟插入错误'); END",
      )
      try {
        await press('保存方案')
        await visible(button('刷新方案'))
        assert.match(await alert.innerText(), /模拟插入错误/)
        assert.deepEqual(await book(), renamed)
        assert.equal(await q('.mix-table tbody tr').count(), 10)
      } finally {
        db.exec('DROP TRIGGER fail_mix')
      }
    },
    false,
  )
  await press('刷新方案')
  await visible(q('.copy-summary'))
  await press('返回编辑')
  await board(result)
  assert.equal(await input().inputValue(), name)
  await press('重做')
  await board(expected(260))
  await input().evaluate((el) => {
    for (const key of ['ctrlKey', 'metaKey'])
      el.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', [key]: true, bubbles: true, cancelable: true }),
      )
  })
  await title('我的方案')
  await visible(button('对比 B'))
  const saved = await book()
  added(renamed, saved, name, expected(260))
  assert.deepEqual(await state(), prior)
  assert.equal(await draft().inputValue(), words)
  await press('对比 B')
  assert.deepEqual(await q('.layout-compare-names strong').allTextContents(), ['夜间整理', name])
  console.log(
    '通过 · 并发改名后原地刷新保留选项和撤销历史。模拟插入失败后能重试，Ctrl 与 ⌘ 同时保存只新增一套，按新名对比',
  )
})

await offlineWindow('mix-stale', async (ctx) => {
  const { q, size, visible } = ctx
  const { seed, list, compare, mix, change, press, book, fit, button, title, esc } = controls(ctx)
  await size(720, 550)
  let before = await seed()
  await list()
  for (const mode of ['replace', 'recreate', 'capacity']) {
    await compare()
    await mix()
    const [a, b] = await q('.mix-sources strong').allTextContents()
    const source = before.items.find((s) => s.name === b)
    const first = before.items.find((s) => s.name === a)
    await q('.mix-rows button[data-source=B]').first().click()
    if (mode === 'replace') before = await change({ action: 'replace', id: source.id })
    else if (mode === 'recreate') {
      await change({ action: 'delete', id: source.id })
      before = await change({ action: 'save', name: b })
      assert.notEqual(before.items.at(-1).id, source.id)
    } else {
      for (let i = before.items.length; i < 16; i++)
        before = await change({ action: 'save', name: '临时' + i })
    }
    const chosen = await q('.mix-pad strong').allTextContents()
    assert.notDeepEqual(chosen, values(first))
    await press('保存方案')
    await press('刷新方案')
    await visible(button('返回列表'))
    assert.ok(await button('保存方案').isDisabled())
    assert.deepEqual(await q('.mix-pad strong').allTextContents(), chosen)
    assert.match(
      await q('.copy-footer [role=alert]').innerText(),
      mode === 'capacity' ? /已满/ : /来源键位已变化或删除/,
    )
    if (mode === 'recreate') await fit('lost')
    await press('返回列表')
    await title('放弃组合？')
    await esc()
    assert.deepEqual(await q('.mix-pad strong').allTextContents(), chosen)
    await press('返回列表')
    await press('放弃组合')
    await title('我的方案')
    assert.deepEqual(await book(), before)
  }
  await compare()
  assert.ok(await button('组合新方案').isDisabled())
  console.log(
    '通过 · 来源被覆盖、删除后同名重建、最后一格被占用时均拒绝保存，不把旧选择套到新方案，放弃前仍能核对草稿',
  )
})

await offlineWindow('mix-capacity', async (ctx) => {
  const { page, size, q, visible } = ctx
  const {
    seed,
    book,
    change,
    panel,
    draft,
    list,
    compare,
    mix,
    button,
    press,
    fit,
    input,
    take,
    esc,
    title,
  } = controls(ctx)
  await size(720, 550)
  await seed()
  const base = left.name + ' + ' + right.name
  for (let i = 0; i < 12; i++) {
    await change({ action: 'save', name: i === 0 ? base : i === 1 ? 'Work  Days' : '备用方案' + i })
  }
  await database(
    ctx,
    async (db) => {
      db.prepare('INSERT INTO key_layouts VALUES (?,?,?,?)').run('bad', '损坏条目', '损坏条目', 'invalid')
    },
    false,
  )
  await page.reload()
  await visible(draft())
  await draft().fill(words)
  const before = await book()
  assert.equal(before.items.length, 14)
  assert.equal(before.damaged.length, 1)
  await panel()
  await list()
  await compare()
  await mix()
  assert.equal(await input().inputValue(), base + '（2）')
  const longest = '键位和旋钮已确认'.repeat(3)
  assert.equal([...longest].length, 24)
  for (const [name, reason] of [
    ['　', /填写/],
    ['默认', /内置/],
    ['损坏条目', /同名/],
    ['ＷＯＲＫ days', /同名/],
    [longest + '新', /24/],
  ]) {
    await input().fill(name)
    assert.match(await q('.copy-footer [role=alert]').innerText(), reason)
    assert.ok(await button('保存方案').isDisabled())
    await input().press('Control+Enter')
    assert.deepEqual(await book(), before)
  }
  await take(2, 'B').click()
  await input().fill(longest)
  await press('保存方案')
  await title('我的方案')
  await visible(button('对比 B'))
  const full = await book()
  added(before, full, longest, expected(4))
  await press('对比 B')
  assert.ok(await button('组合新方案').isDisabled())
  await fit('full')
  await esc()
  await compare()
  assert.ok(await button('组合新方案').isDisabled())
  await esc()
  await esc()
  await ctx.click('对比固定方案')
  assert.ok(await button('组合新方案').isDisabled())
  assert.deepEqual(await book(), full)
  assert.equal(await draft().inputValue(), words)
  console.log(
    '通过 · 空白、内置名、全半角同名、损坏项占名和超长被拦下。填满最后一格后列表、固定栏和对比 B 均只允许查看',
  )
})

// Walk a binary reflected Gray code, flipping one real UI choice at a
// time. The reference here comes only from the two external fixtures.
await offlineWindow('mix-grid', async (ctx) => {
  const { page } = ctx
  const { seed, list, compare, mix, book, board, press, esc } = controls(ctx)
  const before = await seed()
  await list()
  await compare()
  await mix()
  await database(ctx, async (db, version) => {
    const v = version()
    const done = await page.evaluate(
      async (expected) => {
        const rows = Array.from(document.querySelectorAll('.mix-rows [data-position]'))
        const keys = Array.from(document.querySelectorAll('.mix-pad button'))
        if (rows.length !== 10 || keys.length !== 10) throw Error('incomplete selectors')
        let prior = 0
        const seen = new Set()
        for (let n = 0; n < 1024; n++) {
          const mask = n ^ (n >> 1)
          if (n) {
            const flipped = Math.log2(mask ^ prior)
            const side = mask & (1 << flipped) ? 'B' : 'A'
            rows[flipped].querySelector('[data-source="' + side + '"]').click()
            await Promise.resolve()
          }
          const count = { A: 0, B: 0 }
          for (let i = 0; i < 10; i++) {
            const side = mask & (1 << i) ? 'B' : 'A'
            const picked = rows[i].querySelectorAll('button[aria-pressed=true]')
            const value = expected[side][i]
            if (
              keys[i].dataset.source !== side ||
              keys[i].querySelector('strong').textContent !== value ||
              picked.length !== 1 ||
              picked[0].dataset.source !== side ||
              picked[0].textContent !== value
            )
              throw Error('wrong position ' + i + ' for ' + mask)
            count[side]++
          }
          const summary = [...document.querySelectorAll('.mix-summary span')].map((el) => el.textContent)
          const names = Object.keys(count)
            .filter((k) => count[k])
            .map((k) => k + ' ' + count[k])
          if (summary.join() !== names.join()) throw Error('incorrect summary ' + mask)
          prior = mask
          seen.add(mask)
          if (n % 32 === 31) await new Promise((resolve) => requestAnimationFrame(resolve))
        }
        return seen.size
      },
      { A: values(left), B: values(right) },
    )
    assert.equal(done, 1024)
    await board(expected(512))
    await esc()
    await press('放弃组合')
    assert.equal(version(), v)
    assert.deepEqual(await book(), before)
  })
  console.log(
    '通过 · 隐藏窗口中逐次切换一个位置，穷举九键和旋钮全部 1,024 种组合。逐格核对勾选、结果动作、来源和统计，整段无写入',
  )
})

await offlineWindow('mix-current', async (ctx) => {
  const { q, visible } = ctx
  const { seed, list, compare, mix, input, board, book, draft, send, press, take, rows, title, button } =
    controls(ctx)
  const before = await seed()
  const name = '核对当前'
  const result = expected(514)
  await list()
  await compare()
  await mix()
  await input().fill(name)
  await take(1, 'B').click()
  await take(9, 'B').click()
  await press('对比当前')
  assert.deepEqual(await rows(), differences(before.current, result))
  const initialWarnings = await q('.layout-warning').allTextContents()
  assert.equal(initialWarnings.length, 2)
  assert.match(initialWarnings[0], /没有「停止」/)
  assert.match(initialWarnings[1], /K02.*发送/)
  // Simulate another view changing the active mapping, preserving both
  // candidate IDs. The old diff must not be used to authorize the insert.
  const active = { mapping: right.mapping.with(0, 'ask'), dial: 'person' }
  await send({ op: 'map', ...active })
  const changed = await book()
  assert.deepEqual(changed.current, active)
  assert.deepEqual(changed.items, before.items)
  await press('保存方案')
  await visible(button('刷新方案'))
  assert.deepEqual(await book(), changed)
  await press('刷新方案')
  await visible(q('.copy-summary'))
  assert.deepEqual(await rows(), differences(active, result))
  const warnings = await q('.layout-warning').allTextContents()
  assert.equal(warnings.length, 2)
  assert.match(warnings[0], /K09/)
  assert.match(warnings[1], /K01.*发送/)
  await press('对照来源')
  assert.deepEqual(await q('.mix-table tbody tr[data-source=B] th').allTextContents(), ['K02', '旋钮'])
  await press('返回编辑')
  await board(result)
  assert.equal(await input().inputValue(), name)
  await press('保存方案')
  await title('我的方案')
  added(changed, await book(), name, result)
  assert.equal(await draft().inputValue(), words)
  console.log(
    '通过 · 核对途中当前键位发生变化时禁止沿用旧预览，刷新后重算差异和操作提醒。保留 A、B 取舍及外部修改和恢复点',
  )
})

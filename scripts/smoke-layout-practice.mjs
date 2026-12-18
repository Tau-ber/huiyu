import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { offlineWindow } from './offline-window.mjs'
import {
  controls,
  database,
  added,
  words,
  left,
  right,
  values,
  expected,
  differences,
} from './mix-fixture.mjs'
import { practiceControls } from './practice-fixture.mjs'

await offlineWindow('mix-rehearse', async (ctx) => {
  const { app, size, q, visible, click } = ctx
  const c = controls(ctx)
  const t = practiceControls(ctx)
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
  }, resolve('docs/key-layouts.example.json'))
  await size(1180, 900)
  const name = '聊天与排错'
  await c.draft().fill(words)
  const before = await c.state()
  assert.equal(before.virtual, false)
  await c.panel()
  await c.list()
  await c.press('导入方案')
  await c.press('勾选新方案')
  await c.press('导入所选')
  await visible(q('.layout-notice').filter({ hasText: '已新增 3 套' }))
  const initial = await c.book()
  const target = {
    mapping: ['continue', 'stop', 'ask', 'prev', 'confirm', 'next', 'resume', 'none', 'none'],
    dial: 'person',
  }
  await c.compare()
  await c.mix()
  await c.input().fill(name)
  await c.take(2, 'B').click()
  await c.board(target)
  await c.fit()
  await ctx.shot('practice-entry')
  await database(ctx, async (_, version) => {
    const v = version()
    await t.enter(true)
    assert.deepEqual(await t.map(), values(target))
    assert.equal(await t.root.locator('.practice-head strong').textContent(), name)
    assert.equal(await t.person(), '白龙星遥')
    assert.equal(await t.busy(), '空闲')
    await t.fit('start')
    await t.key('3')
    assert.match(await t.badge(), /K03.*快速提问/)
    assert.equal(await t.body().locator('.practice-card').getAttribute('data-input'), 'true')
    await t.key('ArrowRight')
    assert.equal(await t.candidate(), '澄海')
    assert.equal(await t.person(), '白龙星遥')
    await t.fit('role')
    await t.key('0')
    assert.equal(await t.person(), '澄海')
    await t.pad(4).click()
    assert.equal(await t.candidate(), '白龙星遥')
    await t.pad(5).click()
    assert.equal(await t.person(), '白龙星遥')
    await t.pad(6).click()
    await t.key('Escape')
    assert.equal(await t.person(), '白龙星遥')
    assert.equal(await q('.practice-candidate').count(), 0)
    await t.key('7')
    assert.equal(await t.selected(), '周末计划')
    await t.press('顺时针旋转')
    assert.equal(await t.selected(), '读书笔记')
    await t.fit('resume')
    await t.press('按下旋钮')
    assert.equal(await t.room(), '读书笔记')
    await t.key('1')
    assert.equal(await t.busy(), '模拟回复中')
    await t.key('1')
    assert.match(await t.msg(), /不会排队/)
    await t.fit('continue')
    await t.key('2')
    assert.equal(await t.busy(), '已停止')
    await t.key('1')
    await t.key('6')
    assert.match(await t.msg(), /确认切换会停止/)
    assert.equal(await t.busy(), '模拟回复中')
    await t.key('Escape')
    assert.equal(await t.busy(), '模拟回复中')
    await t.key('6')
    await t.key('5')
    assert.equal(await t.person(), '澄海')
    assert.equal(await t.busy(), '空闲')
    await t.key('4')
    await t.key('5')
    assert.equal(await t.person(), '白龙星遥')
    assert.equal(await t.busy(), '已停止')
    for (const n of [8, 9]) {
      await t.pad(n).click()
      assert.match(await t.msg(), /留空/)
      assert.equal(await t.room(), '读书笔记')
    }
    await t.key('Control+Enter')
    await t.key('Meta+Enter')
    await t.key('Control+z')
    await t.inside()
    assert.equal(version(), v)
    assert.deepEqual(await c.state(), before)
    assert.deepEqual(await c.book(), initial)
    assert.equal(await c.draft().inputValue(), words)
    await t.leave('返回编辑器')
    await c.board(target)
    assert.equal(await c.input().inputValue(), name)
    await c.press('撤销')
    await c.board(initial.items[0])
    await c.press('重做')
    await c.board(target)
    await c.press('核对组合')
    await c.press('对比当前')
    const diff = await c.rows()
    assert.deepEqual(diff, differences(initial.current, target))
    await t.enter()
    assert.equal(await t.busy(), '空闲')
    assert.equal(await t.room(), '周末计划')
    await t.leave('Escape')
    assert.deepEqual(await c.rows(), diff)
    assert.equal(version(), v)
    assert.equal(await c.draft().inputValue(), words)
    console.log(
      '通过 · 按组合指南试按九键和角色旋钮，继续、停止、续聊、确认只改变示例。快捷保存与撤销未穿透，聊天和数据库零写入，返回保留名称、核对方式与历史',
    )
  })
  await c.press('保存方案')
  await visible(c.button('对比 A'))
  const saved = await c.book()
  added(initial, saved, name, target)
  await c.row(name).getByText('预览切换').click()
  await c.fit()
  await ctx.shot('practice-preview')
  await t.enter()
  assert.deepEqual(await t.map(), values(target))
  await t.key('1')
  await t.leave('返回预览')
  await c.esc()
  assert.deepEqual(await c.book(), saved)
  await c.row(name).getByText('预览切换').click()
  await c.press('应用方案')
  await c.closed()
  const applied = await c.book()
  assert.deepEqual(applied.current, target)
  assert.deepEqual(applied.previous, initial.current)
  assert.equal((await c.state()).virtual, false)
  await c.list()
  await c.row(name).getByText('查看方案').click()
  await t.enter()
  assert.deepEqual(await t.map(), values(target))
  await t.leave()
  await c.esc()
  await c.esc()
  await c.closed()
  await click('恢复上次')
  await t.enter()
  assert.deepEqual(await t.map(), values(initial.current))
  await t.pad(7).click()
  assert.match(await t.badge(), /切换模式/)
  await t.leave()
  assert.deepEqual(await c.book(), applied)
  await c.press('确认恢复')
  await c.closed()
  const restored = await c.book()
  assert.deepEqual(restored.current, initial.current)
  assert.deepEqual(restored.previous, target)
  assert.equal(await c.draft().inputValue(), words)
  assert.equal((await c.state()).lines.length, 0)
  await ctx.restart()
  assert.deepEqual(await c.book(), restored)
  console.log(
    '通过 · 已存预览、已在用的查看页和恢复确认页均试按目标键位。返回不切换，另行确认应用及恢复有效，原草稿和重启状态一致',
  )
})

await offlineWindow('mix-keytest', async (ctx) => {
  const { size, page, q } = ctx
  const c = controls(ctx)
  const t = practiceControls(ctx)
  await size(720, 550)
  const starting = await c.seed()
  const snapshot = await c.state()
  await c.list()
  await c.row(left.name).locator('.layout-copy').click()
  await c.title('编辑副本')
  const name = q('input[aria-label="副本名称"]')
  await name.fill('写代码和复盘')
  await c.bind(9, '选择会话')
  await c.bind(7, '记忆')
  await c.bind(2, '续聊清单')
  const layout = { mapping: left.mapping.with(7, 'memory').with(2, 'resume'), dial: 'room' }
  await c.press('对调按键')
  assert.ok(await t.target().isDisabled())
  await c.esc()
  await database(ctx, async (_, version) => {
    const v = version()
    await t.enter()
    assert.deepEqual(await t.map(), values(layout))
    await t.key('9')
    assert.equal(await t.selected(), '帮我梳理思路')
    await t.key('ArrowUp')
    assert.equal(await t.selected(), '再举一个例子')
    await t.key('1')
    assert.match(await t.msg(), /先确认或退出/)
    assert.equal(await t.busy(), '空闲')
    await t.fit('phrases')
    await t.key('5')
    assert.equal(await t.card(), '再举一个例子')
    await t.fit('draft')
    await t.pad(8).click()
    assert.equal(await t.card(), '偏好简明回答')
    await t.fit('memory')
    await t.key('8')
    assert.equal(await t.card(), '再举一个例子')
    await t.key('7')
    assert.equal(await t.room(), '接口设计')
    assert.equal(await t.card(), '还没有输入内容')
    await t.key('3')
    await t.key('6')
    assert.equal(await t.selected(), '单元测试')
    await t.key('3')
    assert.equal(await t.room(), '接口设计')
    await t.key('ArrowLeft')
    assert.equal(await t.candidate(), '查看日志')
    await t.fit('room')
    await t.key('0')
    assert.equal(await t.room(), '查看日志')
    await t.key('7')
    assert.equal(await t.card(), '再举一个例子')
    await t.key('1')
    await t.fit('small')
    await t.key('3')
    await t.key('ArrowDown')
    for (const button of ['5', '0']) {
      await t.key(button)
      assert.equal(await t.busy(), '模拟回复中')
      assert.equal(await t.room(), '周末计划')
      assert.equal(await t.selected(), '读书笔记')
      assert.match(await t.msg(), /停止或结束模拟/)
    }
    await t.fit('wait')
    await t.press('结束模拟')
    assert.equal(await t.busy(), '模拟完成')
    assert.equal(await t.selected(), '读书笔记')
    await t.key('0')
    assert.equal(await t.room(), '读书笔记')
    await t.key('1')
    for (let i = 0; i < 6; i++) {
      await t.key('9')
      await t.key('0')
      assert.equal(await t.card(), i < 4 ? '帮我梳理思路'.repeat(i + 1) : '…' + '帮我梳理思路'.repeat(4))
      assert.equal(await t.busy(), '模拟回复中')
    }
    await t.fit('tail')
    await t.key('3')
    await t.key('6')
    await t.key('2')
    assert.equal(await t.busy(), '已停止')
    assert.equal(await t.selected(), '读书笔记')
    await t.key('0')
    assert.equal(await t.card(), '…' + '帮我梳理思路'.repeat(4))
    console.log(
      '通过 · 模拟生成时可连续插入常用语，续聊只浏览。K05 和旋钮均不能提前跳转，结束或停止回复后保留选中项及示例草稿',
    )
    await t.press('重新试按')
    assert.equal(await t.busy(), '空闲')
    assert.equal(await t.card(), '还没有输入内容')
    const tag = await t.badge()
    assert.equal(tag, '等待试按')
    for (const props of [
      { key: '3', isComposing: true },
      { key: '3', keyCode: 229 },
      { key: '3', repeat: true },
      { key: '3', altKey: true },
      { key: '3', ctrlKey: true },
      { key: '3', metaKey: true },
      { key: 'Escape', repeat: true },
      { key: 'Escape', isComposing: true },
    ]) {
      await t.knob().dispatchEvent('keydown', { ...props, bubbles: true, cancelable: true })
      assert.equal(await t.badge(), tag)
    }
    await t.knob().evaluate((el) => {
      const wheel = (deltaY, ctrlKey = false) =>
        el.dispatchEvent(new WheelEvent('wheel', { deltaY, ctrlKey, cancelable: true, bubbles: true }))
      wheel(200, true)
      wheel(9)
      wheel(10)
      wheel(16)
    })
    assert.equal(await t.candidate(), '读书笔记')
    await t.knob().dispatchEvent('wheel', { deltaY: -1200 })
    assert.equal(await t.candidate(), '周末计划')
    await t.key('Escape')
    for (let i = 0; i < 18; i++) {
      await t.key(i < 8 ? 'Shift+Tab' : 'Tab')
      await t.inside()
    }
    await t.leave()
    assert.equal(await name.inputValue(), '写代码和复盘')
    assert.deepEqual(await q('.copy-pad button strong').allTextContents(), values(layout))
    await c.press('撤销')
    await c.press('重做')
    await c.press('查看差异')
    await t.enter()
    assert.equal(await t.badge(), '等待试按')
    await t.leave('返回编辑器')
    assert.deepEqual(await c.rows(), differences(left, layout))
    await c.esc()
    await c.esc()
    await c.press('放弃副本')
    await c.title('我的方案')
    assert.equal(version(), v)
  })
  assert.deepEqual(await c.book(), starting)
  assert.equal(await c.draft().inputValue(), words)
  assert.deepEqual(await c.state(), snapshot)
  console.log(
    '通过 · 副本试按使用未保存的会话旋钮、常用语、记忆、续聊和模式。小窗口中组字、长按、滚轮、组合键、焦点与撤销保留，退出后清空示例',
  )
})

await offlineWindow('mix-origins', async (ctx) => {
  const { q, visible, size } = ctx
  const c = controls(ctx)
  const t = practiceControls(ctx)
  const original = await c.book()
  const actual = await c.state()
  const list = [
    { name: '默认', ...original.current },
    { name: '日常', mapping: left.mapping.with(6, 'memory').with(8, 'none'), dial: 'person' },
    { name: '编程', mapping: expected(4).mapping.with(6, 'new').with(8, 'none'), dial: 'room' },
  ]
  await size(720, 550)
  await c.draft().fill(words)
  await c.panel()
  await database(ctx, async (_, version) => {
    const start = version()
    for (const preset of list) {
      const entry = q('.su7-presets').getByText(preset.name, { exact: true })
      await entry.click()
      await t.enter()
      assert.deepEqual(await t.map(), values(preset))
      await t.knob().press('ArrowRight')
      assert.equal(await t.candidate(), preset.dial === 'room' ? '读书笔记' : '澄海')
      await t.knob().press('Enter')
      await t.leave('返回预览')
      await c.press('以此新建')
      await c.title('新建方案')
      await c.input().fill('')
      assert.ok(await c.button('保存方案').isDisabled())
      await t.enter()
      assert.equal(await t.root.locator('.practice-head strong').innerText(), '未命名方案')
      assert.deepEqual(await t.map(), values(preset))
      await t.leave()
      assert.equal(await c.input().inputValue(), '')
      await c.input().fill('备用' + preset.name)
      await c.bind(7, '继续')
      await c.bind(1, '留空')
      await c.press('查看差异')
      await t.enter()
      await t.key('8')
      await t.key('2')
      assert.equal(await t.busy(), '模拟回复中')
      await t.press('结束模拟')
      assert.equal(await t.busy(), '模拟完成')
      await t.leave()
      await c.press('返回编辑')
      await c.press('取消')
      await c.press('放弃新方案')
      await c.esc()
      await c.closed()
      await c.focus(entry)
      assert.equal(version(), start)
    }
    await c.list()
    for (const preset of list) {
      await c.press('从' + preset.name + '新建')
      await t.enter()
      assert.deepEqual(await t.map(), values(preset))
      await t.key('1')
      await t.leave('Escape')
      await c.esc()
      await c.title('我的方案')
    }
    assert.equal(version(), start)
  })
  await c.esc()
  await c.closed()
  await visible(c.draft())
  assert.deepEqual(await c.book(), original)
  assert.deepEqual(await c.state(), actual)
  assert.equal(await c.draft().inputValue(), words)
  console.log(
    '通过 · 三个内置预览、以此新建、空库直接新建、无效名称和无停止键均可试按。进入和退出共 12 次，不创建方案也不启用设备',
  )
})

await offlineWindow('mix-obsolete', async (ctx) => {
  const { q, visible, size } = ctx
  const c = controls(ctx)
  const t = practiceControls(ctx)
  const original = await c.seed()
  const before = await c.state()
  await size(720, 550)
  await c.list()
  await c.row(right.name).getByText('预览切换').click()
  await c.title('切换方案')
  await t.enter()
  await t.key('2')
  assert.equal(await t.busy(), '模拟回复中')
  const updated = await c.change({ action: 'rename', id: original.items[1].id, name: '晚间排错' })
  await database(ctx, async (_, version) => {
    const at = version()
    await t.key('1')
    assert.equal(await t.busy(), '已停止')
    assert.equal(await t.root.locator('.practice-head strong').textContent(), right.name)
    await t.leave('返回预览')
    await c.press('应用方案')
    await visible(q('dialog[open]').getByText(/重新核对/))
    assert.ok(await t.target().isDisabled())
    assert.equal(await c.button('应用方案').count(), 0)
    await c.press('刷新方案')
    await visible(c.row('晚间排错'))
    await c.row('晚间排错').getByText('预览切换').click()
    await t.enter()
    assert.equal(await t.root.locator('.practice-head strong').textContent(), '晚间排错')
    assert.equal(await t.busy(), '空闲')
    await t.leave()
    await c.esc()
    await c.row('晚间排错').getByTitle('删除', { exact: true }).click()
    assert.equal(await t.target().count(), 0)
    await c.esc()
    await c.esc()
    await c.closed()
    assert.equal(version(), at)
  })
  assert.deepEqual(await c.book(), updated)
  assert.deepEqual(await c.state(), before)
  assert.equal(await c.draft().inputValue(), words)
  console.log(
    '通过 · 试按中来源改名，旧预览不能应用，刷新后按新名称重新试按。保留外部修改、当前设置及恢复点，删除确认页没有试按入口',
  )
})

await offlineWindow('mix-trialgrid', async (ctx) => {
  const { page, size } = ctx
  const c = controls(ctx)
  const before = await c.seed()
  const snapshot = await c.state()
  await size(720, 550)
  await c.list()
  await c.row(right.name).locator('.layout-copy').click()
  await c.title('编辑副本')
  await database(ctx, async (_, version) => {
    const start = version()
    const count = await page.evaluate(async () => {
      const find = (selector, root = document) => {
        const el = root.querySelector(selector)
        if (!el) throw Error('missing ' + selector)
        return el
      }
      const hit = async (el) => {
        if (el.disabled) throw Error('disabled ' + el.textContent)
        el.click()
        await Promise.resolve()
      }
      const choice = async (selector, label) => {
        const el = Array.from(document.querySelectorAll(selector + ' button')).find(
          (el) => (el.ariaLabel || el.textContent) === label,
        )
        if (!el) throw Error('not offered ' + label)
        await hit(el)
        if (el.getAttribute('aria-pressed') !== 'true') throw Error('unchanged ' + label)
      }
      const pad = (n) => document.querySelectorAll('.copy-pad button')[n - 1]
      let total = 0
      for (const dial of ['选择角色', '选择会话']) {
        await hit(pad(10))
        await choice('.copy-dials', dial)
        const fixtures = [
          ['继续', '.practice-busy', '模拟回复中'],
          ['停止', '.practice-feedback p', '没有正在生成'],
          ['新会话', '.practice-context span', '新会话 1'],
          ['上一项', '.practice-candidate strong', dial === '选择角色' ? '小满' : '今日小结'],
          ['确认', '.practice-feedback p', '先转动旋钮'],
          ['下一项', '.practice-candidate strong', dial === '选择角色' ? '澄海' : '读书笔记'],
          ['切换模式', '.practice-top span', '编程'],
          ['记忆', '.practice-card strong', '偏好简明回答'],
          ['快速提问', '.practice-card[data-input=true] small', '快速提问'],
          ['续聊清单', '.practice-menu [data-choice=true]', '周末计划'],
          ['聊天常用语', '.practice-menu [data-choice=true]', '帮我梳理思路'],
          ['旋钮选信', '.practice-menu [data-choice=true]', 'QQ · 小禾'],
          ['留空', '.practice-feedback p', '位置留空'],
        ]
        for (let n = 1; n <= 9; n++) {
          await hit(pad(n))
          for (const [label, selector, text] of fixtures) {
            await choice('.copy-options', label)
            const trigger = find('.practice-open')
            await hit(trigger)
            const root = find('dialog.layout-practice[open]')
            const k = find('[data-key="' + n + '"]', root)
            if (
              !root.matches(':modal') ||
              find('.practice-dial strong', root).textContent !== dial ||
              find('strong', k).textContent !== label
            )
              throw Error('wrong label ' + n + ' · ' + label)
            await hit(k)
            if (
              !find(selector, root).textContent.includes(text) ||
              k.dataset.last !== 'true' ||
              find('.practice-feedback [role=status]', root).textContent !== 'K0' + n + ' · ' + label
            )
              throw Error('wrong action ' + n + ' · ' + label)
            await hit(find('button[aria-label="退出试按"]', root))
            if (
              root.isConnected ||
              document.activeElement !== trigger ||
              pad(n).getAttribute('aria-pressed') !== 'true'
            )
              throw Error('lost editor ' + n + ' · ' + label)
            total++
            if (total % 6 === 0) await new Promise((resolve) => requestAnimationFrame(resolve))
          }
        }
      }
      return total
    })
    assert.equal(count, 234)
    await c.esc()
    await c.press('放弃副本')
    await c.title('我的方案')
    assert.equal(version(), start)
  })
  assert.deepEqual(await c.book(), before)
  assert.deepEqual(await c.state(), snapshot)
  assert.equal(await c.draft().inputValue(), words)
  console.log(
    '通过 · 在最小窗口逐次改键并进入试按，9 个位置 × 13 个动作 × 2 个旋钮范围共 234 次。逐项核对按键、响应和返回焦点，全程未落库',
  )
})

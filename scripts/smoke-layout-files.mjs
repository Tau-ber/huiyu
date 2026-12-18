// Two independent disposable profiles. Native file sheets are replaced in the
// test process. The only shared resource is a local file in our temporary dir.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { offlineWindow } from './offline-window.mjs'

const tmp = resolve(import.meta.dirname, '../.tmp')
mkdirSync(tmp, { recursive: true })
const dir = mkdtempSync(join(tmp, 'layout-transfer-'))
const path = join(dir, '我的键位 01.JSON')
const home = ['continue', 'stop', 'new', 'prev', 'confirm', 'next', 'mode', 'none', 'none']
const entry = (name, mapping, dial = 'person') => ({ name, mapping, dial })
const evening = entry('晚间聊天', home.with(2, 'phrases').with(6, 'resume'))
const coding = entry('代码排错', home.with(2, 'ask').with(6, 'new'), 'room')
const base = entry('默认备份', home)
const desk = entry('工作台预览', home.with(1, 'ask').with(7, 'memory').with(8, 'phrases'))
const rooms = entry('跨会话', home.with(6, 'resume'), 'room')
const examples = [evening, coding, base, desk, rooms]
const doc = (layouts) => ({ format: 'su7-companion/key-layouts', version: 1, layouts })
const words = '这句草稿只留在原来的聊天框。'
let sourceIds = []

function tools(ctx) {
  const { q, visible, btn, click } = ctx
  const dialog = (label) => visible(q('dialog[open][aria-label="' + label + '"]'))
  const modal = () => q('dialog[open]')
  const draft = () => q('.composer textarea')
  const check = (name) => ctx.page.getByLabel('勾选 ' + name, { exact: true })
  const view = (name) => click('查看 ' + name)
  const input = () => ctx.page.getByLabel('另存为', { exact: true })
  const read = async (cmd = { op: 'layouts', action: 'list' }) => {
    const result = await ctx.page.evaluate((c) => window.companion.run(c), cmd)
    assert.equal(result.error, undefined)
    return result
  }
  const book = async () => (await read()).layouts
  const save = async ({ name, mapping, dial }) => {
    if (mapping) await read({ op: 'map', mapping, dial })
    const b = await book()
    return (await read({ op: 'layouts', action: 'save', name, revision: b.revision })).layouts
  }
  const picker = (file) =>
    ctx.app.evaluate(({ dialog }, target) => {
      globalThis.layoutSheets = []
      dialog.showOpenDialog = async (_win, options) => {
        globalThis.layoutSheets.push([options.title, options.properties, options.filters[0].extensions])
        return { canceled: !target, filePaths: target ? [target] : [] }
      }
      dialog.showSaveDialog = async (_win, options) => {
        globalThis.layoutSheets.push([
          options.title,
          options.defaultPath.endsWith('.json'),
          options.filters[0].extensions,
        ])
        return { canceled: !target, filePath: target || '' }
      }
    }, file)
  const manage = async () => {
    await click('我的方案')
    await dialog('我的方案')
  }
  const start = async () => {
    await ctx.page.reload()
    await visible(q('.composer textarea'))
    await draft().fill(words)
    await q('.navfoot button').filter({ hasText: 'SU7 设备' }).click()
    await visible(q('.layout-tools button:enabled').first())
    await manage()
  }
  const preview = async () => {
    await picker(path)
    await click('导入方案')
    await dialog('导入键位方案')
    assert.deepEqual(await ctx.app.evaluate(() => globalThis.layoutSheets), [
      ['导入键位方案', ['openFile'], ['json']],
    ])
    assert.equal(await btn('导入所选').isDisabled(), true)
  }
  const count = async (n) => {
    await visible(q('.layout-file-footer').getByText('已选 ' + n + ' 套', { exact: true }))
    assert.equal(await q('.file-option input:checked').count(), n)
  }
  const fit = async () => {
    const issues = await modal().evaluate((d) => {
      const nodes = [
        d,
        ...d.querySelectorAll(
          '.layout-file,.layout-file-detail,.layout-file-list,.layout-file-tools,.layout-file-footer,.file-option,.layout-file-name,.layout-diff,.layout-diagram,button',
        ),
      ]
      const problems = nodes
        .filter(
          (n) => n.scrollWidth > n.clientWidth + 2 || (n === d && n.scrollHeight > n.clientHeight + 2),
        )
        .map((n) => n.className || n.tagName)
      const footer = d.querySelector('.layout-file-footer')?.getBoundingClientRect()
      if (footer && (footer.bottom > innerHeight || footer.bottom > d.getBoundingClientRect().bottom))
        problems.push('footer')
      return problems
    })
    assert.deepEqual(issues, [])
  }
  const escape = () => ctx.page.keyboard.press('Escape')
  const shot = async (name) => {
    await fit()
    if (process.env.SU7_SHOTS) {
      await q('.toast').waitFor({ state: 'hidden' })
      await ctx.shot(name)
    }
  }
  return {
    dialog,
    modal,
    draft,
    check,
    view,
    input,
    read,
    book,
    save,
    picker,
    manage,
    start,
    preview,
    count,
    fit,
    escape,
    shot,
  }
}

try {
  await offlineWindow('layout-sample', async (ctx) => {
    const { click, q, visible } = ctx
    const { dialog, check, picker, book, start, count, shot } = tools(ctx)
    const sample = fileURLToPath(new URL('../docs/key-layouts.example.json', import.meta.url))
    const before = await book()
    await ctx.size(1080, 760)
    await start()
    await picker(sample)
    await click('导入方案')
    await dialog('导入键位方案')
    await count(0)
    await check('安静浏览').press('Space')
    await count(1)
    await shot('layout-files-sample')
    await click('勾选新方案')
    await count(3)
    await click('导入所选')
    await dialog('我的方案')
    const after = await book()
    assert.deepEqual(after.current, before.current)
    assert.deepEqual(after.previous, before.previous)
    assert.deepEqual(
      after.items.map((row) => row.name),
      ['晚间聊天', '代码复盘', '安静浏览'],
    )
    assert.equal(after.items[2].mapping[0], 'none')
    for (const row of after.items) {
      assert.deepEqual(row.mapping.slice(7), ['none', 'none'])
      assert.equal(row.mapping[1], 'stop')
    }
    const round = join(dir, 'roundtrip.json')
    await picker(round)
    await click('导出方案')
    await click('全选')
    await click('导出所选')
    await visible(q('.layout-notice').filter({ hasText: '已导出 3 套' }))
    assert.deepEqual(readFileSync(round), readFileSync(sample))
    rmSync(round)
    console.log('通过 · 随附三套示例可用空格勾选。新库导入再导出，名称、动作和文件内容一致，不启用新键位')
  })

  await offlineWindow('layout-out', async (ctx) => {
    const { size, q, visible, click, btn } = ctx
    const { dialog, draft, check, view, book, save, picker, start, count, shot } = tools(ctx)
    await size(1180, 800)
    for (const item of [...examples, entry('未勾选', home.with(0, 'none'))]) await save(item)
    const before = await book()
    sourceIds = before.items.map((row) => row.id)
    await start()
    await click('导出方案')
    await dialog('导出键位方案')
    await count(0)
    assert.equal(await btn('导出所选').isDisabled(), true)
    await click('全选')
    await count(6)
    await click('清空勾选')
    await count(0)
    await view('代码排错')
    await count(0)
    assert.match(await q('.layout-diagram').innerText(), /选择会话/)
    await click('全选')
    await check('未勾选').click()
    await count(5)
    await view('晚间聊天')
    await shot('layout-files-export')
    await picker('')
    await click('导出所选')
    await btn('导出所选').waitFor()
    await visible(q('.layout-file-footer button.primary:enabled'))
    assert.deepEqual(await ctx.app.evaluate(() => globalThis.layoutSheets), [
      ['导出键位方案', true, ['json']],
    ])
    await count(5)
    await picker(join(dir, '误选.su7'))
    await click('导出所选')
    await visible(q('.layout-file-footer').getByText(/json 结尾/))
    assert.deepEqual(readdirSync(dir), [])
    await count(5)
    await picker(path)
    await click('导出所选')
    await dialog('我的方案')
    await visible(q('.layout-notice').getByText(/已导出 5 套/))
    assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), doc(examples))
    assert.deepEqual(await book(), before)
    assert.equal(await draft().inputValue(), words)
    console.log(
      '通过 · 选择与查看分离，保存对话框取消或扩展名错误不丢勾选。文件仅有五套所选键位与版本，不含草稿和内部标识',
    )
  })

  await offlineWindow('layout-in', async (ctx) => {
    const { size, q, visible, btn, click } = ctx
    const {
      modal,
      dialog,
      read,
      book,
      draft,
      check,
      view,
      input,
      save,
      picker,
      manage,
      start,
      preview,
      count,
      fit,
      escape,
      shot,
    } = tools(ctx)
    await size(1180, 800)
    await start()
    assert.equal(await btn('导出方案').isDisabled(), true)
    await preview()
    await click('勾选新方案')
    await count(5)
    await escape()
    await dialog('我的方案')
    assert.deepEqual((await book()).items, [])
    await escape()
    await modal().waitFor({ state: 'hidden' })
    await save(entry('晚间聊天', home))
    await save(coding)
    await read({ op: 'virtual', value: true })
    await read({ op: 'map', mapping: home, dial: 'person' })
    await start()
    await picker('')
    await click('导入方案')
    await visible(q('.layout-file-actions button:enabled').first())
    await dialog('我的方案')
    assert.deepEqual(await ctx.app.evaluate(() => globalThis.layoutSheets), [
      ['导入键位方案', ['openFile'], ['json']],
    ])
    const invalid = join(dir, '错误.json')
    writeFileSync(invalid, JSON.stringify(doc([evening, { ...coding, chat: '不允许' }])))
    await picker(invalid)
    await click('导入方案')
    await visible(q('.layout-file-alert').getByText(/第 2 套/))
    assert.equal((await book()).items.length, 2)
    console.log(
      '通过 · 空白资料可预览与退出，取消选择保留原库，遇到附带其他数据的条目整份拒绝，不做部分导入',
    )

    await preview()
    await check(evening.name).click()
    await save({ name: '本机新保存' })
    await click('导入所选')
    await visible(q('.layout-file-footer').getByText(/已变化/))
    assert.equal((await book()).items.length, 3)
    assert.equal(await btn('导入所选').isDisabled(), true)
    assert.equal(await input().isDisabled(), true)
    await click('返回并刷新')
    await dialog('我的方案')
    await visible(q('.layout-entry').getByText('本机新保存', { exact: true }))
    const before = await book()
    const settings = (await read({ op: 'read' })).state
    assert.ok(before.previous)
    await preview()
    assert.deepEqual(await q('.file-option small').allTextContents(), [
      '本机有同名',
      '同名且键位相同',
      '已有相同键位',
      '新方案',
      '新方案',
    ])
    await view(coding.name)
    assert.match(await q('.layout-file-detail').innerText(), /本机已经有/)
    await view(base.name)
    assert.match(await q('.layout-file-detail').innerText(), /与本机「晚间聊天」键位一致/)
    await click('勾选新方案')
    await count(2)
    assert.ok(await check(rooms.name).isChecked())
    assert.ok(await check(desk.name).isChecked())
    await check(rooms.name).click()
    await view(desk.name)
    const notes = await q('.layout-file-note').allTextContents()
    assert.equal(notes.length, 2)
    await check(evening.name).click()
    assert.equal(await input().inputValue(), '晚间聊天（2）')
    await count(2)
    await shot('layout-files-import')
    await click('看差异')
    assert.deepEqual(await q('.layout-diff tbody th').allTextContents(), ['K03', 'K07'])
    assert.match(await q('.layout-diff').innerText(), /本机同名/)
    await shot('layout-files-diff')
    await click('看全部键位')
    console.log(
      '通过 · 本机修改后拒绝过期预览。四种冲突标签、建议名称、新方案快选、按键逐项对照和工作台占键提示正确',
    )

    await input().fill('  代码排错  ')
    assert.equal(await btn('导入所选').isDisabled(), true)
    await visible(q('.layout-file-name [role=alert]').getByText(/已保存同名/))
    await input().fill(desk.name)
    await visible(btn('2 套需要改名，去修改'))
    await view(base.name)
    await click('2 套需要改名，去修改')
    assert.equal(await input().inputValue(), desk.name)
    await input().fill('工作台副本')
    await view(evening.name)
    await input().fill('  晚间续聊  ')
    await count(2)
    await size(720, 550)
    await shot('layout-files-small')
    await q('.keys button').first().dispatchEvent('click')
    assert.equal(await q('article').count(), 0)
    assert.deepEqual(await book(), before)
    writeFileSync(path, '已在预览后被替换')
    await click('导入所选')
    await dialog('我的方案')
    await visible(q('.layout-notice').getByText(/已新增 2 套/))
    const after = await book()
    assert.equal(after.items.length, 5)
    assert.deepEqual(after.items.slice(0, 3), before.items)
    assert.deepEqual(
      after.items.slice(3).map(({ id, ...item }) => item),
      [
        { ...evening, name: '晚间续聊' },
        { ...desk, name: '工作台副本' },
      ],
    )
    assert.equal(
      after.items.some((item) => sourceIds.includes(item.id)),
      false,
    )
    assert.deepEqual(after.current, before.current)
    assert.deepEqual(after.previous, before.previous)
    const current = (await read({ op: 'read' })).state
    for (const field of ['room', 'person', 'virtual', 'shortcut', 'mode', 'service', 'lines'])
      assert.deepEqual(current[field], settings[field])
    assert.equal(await draft().inputValue(), words)
    assert.equal(await q('article').count(), 0)
    console.log(
      '通过 · 本机和批内重名均阻止确认。文件替换不改变预览中的两项，只导入所选副本，当前键位、恢复点、草稿及原方案未变',
    )

    await ctx.restart()
    assert.deepEqual(await book(), after)
    await size(1180, 800)
    await start()
    await modal().getByRole('group', { name: '晚间续聊', exact: true }).getByText('预览切换').click()
    await dialog('切换方案')
    await click('应用方案')
    await modal().waitFor({ state: 'hidden' })
    assert.deepEqual((await book()).current, { mapping: evening.mapping, dial: evening.dial })
    await click('恢复上次')
    await dialog('恢复上次设置')
    await click('确认恢复')
    await modal().waitFor({ state: 'hidden' })
    assert.deepEqual((await book()).current, before.current)
    console.log('通过 · 换机后重启，方案与之前的恢复点仍在。手动应用导入项后可还原九键和旋钮')

    for (let i = 5; i < 15; i++) await save({ name: '已有方案 ' + i })
    const large = Array.from({ length: 16 }, (_, i) =>
      entry('L'.repeat(22) + String(i).padStart(2, '0'), Array(9).fill('memory'), 'room'),
    )
    large[0].name = '鱼'.repeat(24)
    writeFileSync(path, JSON.stringify(doc(large)))
    await size(720, 550)
    await start()
    await preview()
    await click('勾选新方案')
    await count(1)
    assert.equal(await check(large[15].name).isDisabled(), true)
    await view(large[15].name)
    await click('看差异')
    assert.equal(await q('.layout-diff tbody tr').count(), 10)
    await fit()
    await click('清空勾选')
    await check(large[15].name).click()
    await fit()
    await click('导入所选')
    await dialog('我的方案')
    assert.equal((await book()).items[15].name, large[15].name)
    await preview()
    assert.equal(await q('.file-option input:disabled').count(), 16)
    await view(large[15].name)
    await fit()
    await visible(q('.layout-file-footer').getByText(/已满/))
    await escape()
    await dialog('我的方案')
    assert.equal((await book()).items.length, 16)
    console.log(
      '通过 · 720 × 550 下长名称、十处差异、列表末项与固定底栏可用。只剩一格时限制数量，满 16 套仍可预览',
    )
  })
} finally {
  rmSync(dir, { recursive: true, force: true })
}

// Create the same keys in two different editors. Each round uses a fresh pair
// of profiles whose only shared resource is the exported file.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { offlineWindow } from './offline-window.mjs'

const sample = resolve(import.meta.dirname, '../docs/key-layouts.example.json')
mkdirSync(resolve(import.meta.dirname, '../.tmp'), { recursive: true })
const name = '夜间复盘'
const layout = {
  mapping: ['continue', 'stop', 'ask', 'prev', 'confirm', 'next', 'memory', 'none', 'none'],
  dial: 'room',
}
const expected =
  JSON.stringify(
    { format: 'su7-companion/key-layouts', version: 1, layouts: [{ name, ...layout }] },
    null,
    2,
  ) + '\n'
function controls(ctx, file) {
  const { q, click, visible } = ctx
  const run = async (command) => {
    const result = await ctx.page.evaluate((c) => window.companion.run(c), command)
    assert.equal(result.error, undefined)
    return result.layouts
  }
  const book = () => run({ op: 'layouts', action: 'list' })
  const draft = () => q('.composer textarea')
  const item = (label) => q('dialog[open]').getByRole('group', { name: label, exact: true })
  const choose = () => ctx.page.getByLabel('勾选 ' + name, { exact: true }).check()
  async function enter(words, source) {
    await ctx.app.evaluate(
      ({ dialog }, [from, to]) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [from] })
        dialog.showSaveDialog = async () => ({ canceled: false, filePath: to })
      },
      [source, file],
    )
    await ctx.page.reload()
    await visible(draft())
    await draft().fill(words)
    await q('.navfoot button').filter({ hasText: 'SU7 设备' }).click()
    await click('我的方案')
    await click('导入方案')
    await visible(q('dialog[open][aria-label="导入键位方案"]'))
    assert.equal(await q('.file-option input:checked').count(), 0)
  }
  return { book, draft, enter, item, choose, run }
}

async function transfer(mode) {
  const fromPreset = mode === 'preset'
  const mixing = mode === 'mix'
  const root = mkdtempSync(resolve(import.meta.dirname, '../.tmp/edited-transfer-'))
  const file = join(root, '夜间复盘 键位.json')
  let ids
  try {
    await offlineWindow('edited-from', async (ctx) => {
      const { q, click, visible } = ctx
      const { book, draft, enter, item, choose } = controls(ctx, file)
      const words = '源端只保存键位，不要把这句未发送的草稿带走。'
      await enter(words, sample)
      await click('勾选新方案')
      await click('导入所选')
      await visible(q('.layout-notice').filter({ hasText: '已新增 3 套' }))
      if (mixing) {
        await click('对比方案')
        await click('组合新方案')
      } else if (fromPreset) await click('从日常新建')
      else await item('晚间聊天').locator('.layout-copy').click()
      await ctx.page.getByLabel(mode === 'copy' ? '副本名称' : '方案名称', { exact: true }).fill(name)
      const key = (i) => q('.copy-pad button').nth(i).click()
      if (mixing) {
        for (const i of [2, 9]) await q('.mix-rows [data-position="' + i + '"] [data-source=B]').click()
        await click('自由改键')
      } else {
        await key(2)
        await click('快速提问')
        await key(9)
        await click('选择会话')
      }
      if (!fromPreset) {
        await key(6)
        await click('记忆')
      }
      await click(mode === 'copy' ? '保存副本' : '保存方案')
      await visible(q('.layout-copy-compare').first())
      await item(name).locator('.layout-pin-toggle').click()
      await visible(item(name).locator('.layout-pin-toggle[aria-pressed=true]'))
      const saved = await book()
      ids = saved.items.map((row) => row.id)
      assert.deepEqual(saved.pinned, [ids[3]])
      assert.deepEqual(saved.items[3], { id: ids[3], name, ...layout })
      await click('导出方案')
      await choose()
      assert.equal(await q('.file-option input:checked').count(), 1)
      await click('导出所选')
      await visible(q('.layout-notice').filter({ hasText: '已导出 1 套' }))
      assert.deepEqual(readdirSync(root), ['夜间复盘 键位.json'])
      assert.equal(readFileSync(file, 'utf8'), expected)
      assert.deepEqual(await book(), saved)
      assert.equal(await draft().inputValue(), words)
    })
    await offlineWindow('edited-to', async (ctx) => {
      const { q, click, visible } = ctx
      const { run, book, enter, draft, choose, item } = controls(ctx, file)
      const words = '接收端的草稿也保留。'
      await ctx.size(720, 550)
      const local = await run({
        op: 'layouts',
        action: 'save',
        name,
        pin: true,
        revision: (await book()).revision,
      })
      const before = await run({
        op: 'layouts',
        action: 'switch',
        source: { type: 'preset', name: '日常' },
        revision: local.revision,
      })
      assert.ok(before.previous)
      await enter(words, file)
      assert.deepEqual(await q('.file-option small').allTextContents(), ['本机有同名'])
      await choose()
      const label = name + '（2）'
      assert.equal(await ctx.page.getByLabel('另存为', { exact: true }).inputValue(), label)
      await click('看差异')
      assert.deepEqual(await q('.layout-diff tbody th').allTextContents(), ['K03', 'K07', '旋钮'])
      await click('导入所选')
      await visible(q('.layout-notice').filter({ hasText: '已新增 1 套' }))
      const saved = await book()
      const copy = saved.items.at(-1)
      assert.ok(!ids.includes(copy.id))
      assert.deepEqual(saved, {
        ...before,
        revision: saved.revision,
        items: [...before.items, { id: copy.id, name: label, ...layout }],
      })
      assert.equal(await q('.layout-copy-compare').count(), 0)
      assert.equal(await draft().inputValue(), words)
      await item(label).getByText('预览切换').click()
      await click('应用方案')
      await q('dialog[open]').waitFor({ state: 'hidden' })
      assert.deepEqual((await book()).current, layout)
      await click('恢复上次')
      await click('确认恢复')
      await q('dialog[open]').waitFor({ state: 'hidden' })
      assert.equal(await draft().inputValue(), words)
      await ctx.restart()
      const restored = await book()
      assert.deepEqual(restored.current, before.current)
      assert.deepEqual(restored.previous, layout)
      assert.deepEqual(restored.pinned, before.pinned)
      assert.deepEqual(restored.items, saved.items)
      assert.equal(readFileSync(file, 'utf8'), expected)
      console.log(
        mixing
          ? '通过 · 组合并自由改键后单独导出，与另外两种方式生成的同名同键文件逐字节相同，不含来源。新资料改名导入、应用、恢复和重启通过'
          : fromPreset
            ? '通过 · 从日常新建后单独导出，等价键位文件逐字节相同。新资料改名导入、应用、恢复和重启，不转移固定位置、起点与草稿'
            : '通过 · 单独导出已编辑并固定的副本。另一份资料保留同名原件和固定位置，核对三处差异、改名导入、应用、恢复与重启均一致',
      )
    })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}
for (const mode of ['copy', 'preset', 'mix']) await transfer(mode)

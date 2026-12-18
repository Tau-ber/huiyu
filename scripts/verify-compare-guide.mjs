// Repeat the README's three-layout walkthrough with a blank offline profile.
// Supply the sample through the test picker and drive comparison via the UI.
import assert from 'node:assert/strict'
import { basename, dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { offlineWindow } from './offline-window.mjs'

await offlineWindow('cmp-walk', async (ctx) => {
  // Use one read-only observer for the whole walkthrough. The file import
  // provides a positive control for commits by the application connection.
  const dir = await ctx.app.evaluate(({ app }) => app.getPath('userData'))
  assert.equal(dirname(dir), resolve('.tmp'))
  assert.match(basename(dir), /^cmp-walk-\w{6}$/)
  const db = new DatabaseSync(join(dir, 'companion.sqlite'), { readOnly: true })
  try {
    const version = db.prepare('PRAGMA data_version')
    await walk(ctx, () => version.get().data_version)
  } finally {
    db.close()
  }
})

async function walk({ q, page, click, visible, size, app }, databaseVersion) {
  const file = fileURLToPath(new URL('../docs/key-layouts.example.json', import.meta.url))
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
  }, file)
  const book = () =>
    page.evaluate(async () => (await window.companion.run({ op: 'layouts', action: 'list' })).layouts)
  const draft = q('.composer textarea')
  const words = '今天先把照片整理好，等会儿再聊。'
  await draft.fill(words)
  const before = await book()
  assert.equal(before.items.length, 0)
  await q('.navfoot button').filter({ hasText: 'SU7 设备' }).click()
  await click('我的方案')
  const beforeImport = databaseVersion()
  await click('导入方案')
  await click('勾选新方案')
  await click('导入所选')
  await visible(q('.layout-notice').filter({ hasText: '已新增 3 套' }))
  const saved = await book()
  const afterImport = databaseVersion()
  assert.notEqual(afterImport, beforeImport, '导入示例后应检测到一次资料变动')
  assert.deepEqual(saved.current, before.current)
  assert.deepEqual(saved.previous, before.previous)
  assert.deepEqual(saved.pinned, [])
  assert.deepEqual(
    saved.items.map((entry) => entry.name),
    ['晚间聊天', '代码复盘', '安静浏览'],
  )
  const names = () => q('.layout-compare-names strong').allTextContents()
  const tables = () =>
    q('.layout-compare-rows tbody tr').evaluateAll((ts) =>
      ts.map((t) => Array.from(t.children, (c) => c.textContent)),
    )
  await click('对比方案')
  assert.deepEqual(await names(), ['晚间聊天', '代码复盘'])
  await click('只看差异')
  assert.deepEqual(await tables(), [
    ['K03', '聊天常用语', '快速提问'],
    ['旋钮', '选择角色', '选择会话'],
  ])
  await q('.layout-compare-names button').first().click()
  await q('dialog[open]').getByRole('combobox').fill('安静')
  await q('dialog[open]').getByRole('option').click()
  assert.deepEqual(await names(), ['安静浏览', '代码复盘'])
  assert.deepEqual(await tables(), [
    ['K01', '留空', '继续'],
    ['K03', '记忆', '快速提问'],
  ])
  await click('交换左右')
  assert.deepEqual(await tables(), [
    ['K01', '继续', '留空'],
    ['K03', '快速提问', '记忆'],
  ])
  await click('键位图')
  await q('.toast').waitFor({ state: 'hidden' })
  for (const [w, h] of [
    [720, 550],
    [768, 568],
    [800, 600],
    [890, 624],
    [900, 650],
    [980, 651],
    [1024, 720],
    [1280, 800],
    [1440, 900],
  ]) {
    await size(w, h)
    await visible(q('.layout-compare-maps'))
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
    )
    const broken = await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          'dialog[open],.layout-compare,.layout-compare-maps,.layout-compare > div button,.layout-diagram,.layout-diagram small,.layout-compare-foot',
        ),
      ]
        .filter(
          (el) =>
            el.scrollWidth > el.clientWidth + 2 ||
            el.scrollHeight > el.clientHeight + 2 ||
            el.getBoundingClientRect().bottom > innerHeight ||
            el.getBoundingClientRect().top < 0,
        )
        .map((el) => [el.className, el.scrollHeight, el.clientHeight]),
    )
    assert.deepEqual(broken, [], w + 'x' + h + ' ' + JSON.stringify(broken))
  }
  assert.deepEqual(await names(), ['代码复盘', '安静浏览'])
  const diagrams = await q('.layout-compare-maps .layout-diagram').all()
  assert.equal(diagrams.length, 2)
  for (const diagram of diagrams) {
    assert.deepEqual(await diagram.locator('[data-changed=true] small').allTextContents(), ['K01', 'K03'])
  }
  await page.keyboard.press('Escape')
  await visible(q('dialog[aria-label="我的方案"]'))
  await page.keyboard.press('Escape')
  await q('dialog[open]').waitFor({ state: 'hidden' })
  assert.deepEqual(await book(), saved)
  assert.equal(databaseVersion(), afterImport, '查看、筛选、换边和退出对比不应提交数据库写入')
  assert.equal(await draft.inputValue(), words)
  console.log(
    '通过 · README 从空库导入三套，独立连接检测到导入写入。双图、差异表、搜索、换边和两次 Esc 无额外提交，原键位、恢复点和未发草稿保留，9 种尺寸无裁切',
  )
}

// Exercise the unzipped trial in a hidden host. Only read the supplied synthetic notes.
import { electron, quietStatus } from './quiet-electron.mjs'
import { samples } from './trial-samples.mjs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'

const root = realpathSync(resolve(import.meta.dirname, '..'))
const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
const id = head.slice(0, 12)
const kit = join(root, 'release', '团队验收', '本机试用-' + id, '试用')
assert.equal(readFileSync(join(kit, 'commit.txt'), 'utf8').trim(), head)
const bundle = join(kit, '洄语试用.app')
const hash = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
const build = JSON.parse(readFileSync(join(kit, 'build.json'), 'utf8'))
assert.deepEqual(build, {
  gitCommit: head,
  trialId: id,
  asarSha256: hash(join(bundle, 'Contents/Resources/app.asar')),
  zipSha256: hash(join(kit, 'Huiyu-Trial-' + id + '.zip')),
})
console.log('通过 · 提交、试用标识和两份文件摘要分别核对', JSON.stringify(build))
execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle])
const executablePath = join(bundle, 'Contents/MacOS/Huiyu')
const files = samples.map(([name, body]) => {
  const path = join(kit, '合成笔记', name)
  assert.equal(readFileSync(path, 'utf8'), body)
  return path
})
mkdirSync(join(root, '.tmp'), { recursive: true })
const sandbox = mkdtempSync(join(root, '.tmp', 'notes-trial-'))
const dir = join(sandbox, 'Huiyu Trial ' + id)
const shots = process.env.SU7_SHOTS === '1' ? mkdtempSync(join(root, '.tmp', 'trial-shots-')) : undefined
const errors = []
let app, page
const q = (selector) => page.locator(selector)
const click = (name) => page.getByRole('button', { name, exact: true }).click()
const title = (name) => page.getByTitle(name, { exact: true }).click()
const wait = (loc) => loc.waitFor({ state: 'visible' })
const panel = () => q('dialog[aria-label="导入记忆笔记"]')
const ready = () => wait(panel().locator('[aria-label="笔记预览"][aria-busy="false"]'))
const snapshot = () => page.evaluate(async () => (await window.companion.run({ op: 'read' })).state)
const records = async () =>
  (await snapshot()).memories.map((m) => [
    m.text,
    m.origin,
    m.enabled,
    m.importBatch.position.fileNumber,
    m.importBatch.position.line,
  ])
const at = (i) => panel().getByLabel('选择第 ' + i + ' 条', { exact: true })
async function capture(key) {
  if (shots) {
    await q('.toast').waitFor({ state: 'hidden' })
    await page.screenshot({ path: join(shots, key + '.png'), scale: 'css' })
  }
}
async function launch() {
  app = await electron.launch({
    executablePath,
    env: { SU7_TEST_DIR: sandbox, SU7_TRIAL_ID: id },
    timeout: 30000,
  })
  await app.evaluate(() => {
    globalThis.network = []
    globalThis.fetch = async () => {
      globalThis.network.push('fetch')
      throw Error('unexpected fetch')
    }
    globalThis.WebSocket = class {
      constructor() {
        globalThis.network.push('socket')
        throw Error('unexpected socket')
      }
    }
  })
  assert.equal(readFileSync(join(dir, '.huiyu-trial'), 'utf8'), id)
  page = await app.firstWindow()
  page.setDefaultTimeout(10000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (!r.url().startsWith('file:')) errors.push('非文件页面请求')
  })
  await wait(q('.composer textarea'))
  assert.equal(await page.title(), '洄语 · 本机试用 ' + id.slice(0, 7))
  assert.equal((await snapshot()).service, 'demo')
  assert.deepEqual(
    await app.evaluate(({ app }) => [app.isPackaged, app.getPath('userData'), app.getName()]),
    [true, dir, '洄语 · 本机试用 ' + id.slice(0, 7)],
  )
  console.log('通过 · 解包后进入本地模拟', await quietStatus(app))
}
async function restart() {
  assert.deepEqual(await app.evaluate(() => globalThis.network), [])
  await app.close()
  app = undefined
  await launch()
}
const text = '我们一起在西湖边散步'
const ask = '你还记得我们一起做过什么吗？'
async function send(count, phase) {
  await q('.composer textarea').fill(ask)
  await title('发送')
  const reply = q('article.theirs[data-status="done"]')
  await wait(reply)
  const answer = await reply.locator('.body').innerText()
  assert.equal(answer.includes(text), count === 1)
  if (!count) assert.match(answer, /没有带入相关记录/)
  await click('本轮带入')
  await wait(q('.use-summary'))
  assert.match(await q('.use-summary').innerText(), new RegExp('0 轮历史 · ' + count + ' 条记忆'))
  const used = await q('.used-row p').allTextContents()
  assert.deepEqual(used, count ? [text] : [])
  if (count) assert.match(await q('.used-origin').innerText(), /Codex · 2026-06-19 · 本批文件 1 · 第 2 行/)
  else await wait(q('dialog').getByText('这次没有带入长期记忆。'))
  console.log(
    JSON.stringify({ phase, ask, answer, used, source: await q('.used-origin').allTextContents() }),
  )
  await capture(phase)
}
async function history() {
  await click('导入笔记')
  await click('导入记录 · 1')
}
async function run() {
  await launch()
  assert.deepEqual(await records(), [])
  await wait(q('.who').getByText('星遥', { exact: false }))
  await title('长期记忆')
  await click('导入笔记')
  await click('Codex')
  for (const [i, source] of ['Codex', 'Claude Code', 'OpenClaw'].entries()) {
    if (i) await panel().getByLabel('追加来源').selectOption(source)
    await panel().locator('input[type=file]').setInputFiles(files[i])
    await wait(at((i + 1) * 2))
    await ready()
  }
  await wait(panel().getByText('同批待核 · OpenClaw · 文件 3 · 第 1 行'))
  await capture('conflicts')
  const draft = panel().getByLabel('第 4 条内容', { exact: true })
  await draft.fill('周末学陶艺')
  await ready()
  await click('选择无冲突项')
  assert.deepEqual(
    await panel()
      .getByRole('checkbox', { checked: true })
      .evaluateAll((rows) => rows.map((r) => r.getAttribute('aria-label'))),
    ['选择第 4 条', '选择第 6 条'],
  )
  await click('重新选择')
  await click('取消更换')
  await ready()
  assert.equal(await draft.inputValue(), '周末学陶艺')
  assert.ok((await at(4).isChecked()) && (await at(6).isChecked()))
  assert.deepEqual(await records(), [])
  await click('对照第 1 条的重复项')
  await at(3).check()
  await at(1).check()
  assert.ok(!(await at(3).isChecked()))
  await capture('duplicate')
  await click('完成对照')
  await ready()
  await click('确认导入 3 条')
  await wait(panel().getByRole('status').filter({ hasText: '已导入 3 条' }))
  await click('完成')
  await restart()
  const before = [
    [text, 'Codex · 2026-06-19', false, 1, 2],
    ['周末学陶艺', 'Claude Code · 2026-06-20', false, 2, 3],
    ['清晨看日出', 'OpenClaw · 2026-06-22', false, 3, 2],
  ]
  assert.deepEqual(await records(), before)
  console.log('通过 · 冲突、改稿、取消更换和去重，重启后', JSON.stringify(before))
  await send(0, 'before')
  await click('关闭记录')
  await title('新建会话')
  await q('article.theirs').waitFor({ state: 'hidden' })
  await title('长期记忆')
  await history()
  await click('查看来源')
  const row = (word) => panel().locator('.note-origins li').filter({ hasText: word })
  await wait(row(text).getByText(/本批文件 1 · 第 2 行/))
  await capture('origins')
  await row(text).getByText('定位记忆').click()
  await q('.bond .memory').filter({ hasText: text }).getByLabel('启用此记忆').click()
  await wait(q('.bond .memory').filter({ hasText: text }).getByRole('checkbox', { checked: true }))
  await title('关闭面板')
  await send(1, 'enabled')
  await click('停用记忆')
  await page.getByRole('dialog', { name: '请确认' }).getByText('确认', { exact: true }).click()
  await wait(q('dialog').getByText(/部分记忆已修改/))
  await click('关闭记录')
  await title('新建会话')
  await q('article.theirs').waitFor({ state: 'hidden' })
  await send(0, 'disabled')
  await click('关闭记录')
  await title('长期记忆')
  await history()
  await click('查看来源')
  await row('周末学陶艺').getByText('定位记忆').click()
  await q('.bond .memory').filter({ hasText: '周末学陶艺' }).getByTitle('编辑记忆').click()
  await q('.bond-editor textarea').fill('周六练习拉坯')
  await click('保存记忆')
  await wait(q('.bond .memory').filter({ hasText: '周六练习拉坯' }))
  await click('返回原列表')
  await history()
  await click('撤销这批')
  assert.deepEqual(await panel().locator('.note-removals li').allTextContents(), ['清晨看日出'])
  await capture('undo')
  await click('确认撤销 1 条')
  await wait(panel().getByText(/已撤销 1 条/))
  await click('完成')
  await restart()
  const after = [before[0], ['周六练习拉坯', ...before[1].slice(1)]]
  assert.deepEqual(await records(), after)
  await q('.person').nth(1).click()
  await wait(q('.who').getByText('澄海'))
  assert.deepEqual(await records(), [])
  await q('.person').first().click()
  await wait(q('.who').getByText('星遥', { exact: false }))
  assert.deepEqual(await records(), after)
  console.log('通过 · 撤销一条、重启保留两条，澄海为空，切回星遥一致', JSON.stringify(after))
  assert.deepEqual(await app.evaluate(() => globalThis.network), [])
  assert.deepEqual(errors, [])
  console.log('通过 · 三次启动后模拟操作期间无主进程 fetch、WebSocket 或外部页面请求')
}
try {
  await run()
} finally {
  await app?.close()
  rmSync(sandbox, { recursive: true, force: true })
  if (shots) console.log('截图', shots.slice(root.length + 1))
}

// Uses only the public UI and read-only state snapshots from an isolated profile.
// Run after building the application. No service credentials or external endpoints.
import { launchProfile } from './test-profile.mjs'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'

mkdirSync('.tmp', { recursive: true })
const dir = mkdtempSync(resolve('.tmp/bond-ui-'))
const errors = []
let app, page
const q = (selector) => page.locator(selector)
const named = (label) => page.getByRole('button', { name: label, exact: true })
const title = (label) => page.getByTitle(label, { exact: true })
async function toggle(name, checked) {
  // Wait for the persisted state to arrive from the main process.
  await page.getByRole('checkbox', { name, exact: true, checked: !checked }).click()
  await visible(page.getByRole('checkbox', { name, exact: true, checked }))
}
const visible = (element) => element.waitFor({ state: 'visible' })
const snapshot = () => page.evaluate(async () => (await window.companion.run({ op: 'read' })).state)
const open = async () => {
  await title('长期记忆').click()
  await visible(q('.bond'))
}
const close = async () => {
  await title('关闭面板').click()
  await q('.bond').waitFor({ state: 'hidden' })
}
const mem = (text) => q('.bond .memory').filter({ hasText: text })
const candidate = (text) => q('.bond-candidate').filter({ has: q('.raw').filter({ hasText: text }) })
async function launch() {
  app = await launchProfile(dir)
  page = await app.firstWindow({ timeout: 10_000 })
  page.setDefaultTimeout(7500)
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('request', (r) => {
    if (!r.url().startsWith('file:')) errors.push('unexpected network access')
  })
  await visible(q('.composer textarea'))
  assert.equal((await snapshot()).service, 'demo')
}
async function send(text) {
  const count = await q('.theirs').count()
  await q('.composer textarea').fill(text)
  await title('发送').click()
  await visible(q('.theirs').nth(count))
  await visible(q('article:last-child[data-status="done"]'))
}
async function fit(width, height) {
  await app.evaluate(
    ({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h),
    [width, height],
  )
  await page.waitForFunction((w) => window.innerWidth === w, width)
  const bad = await page.evaluate(() =>
    Array.from(
      document.querySelectorAll(
        'body,aside,.pane,.bond,.bond-tabs,.bond-options,.memory,.bond-milestone,.bond-summary,.bond-editor,.bond-scale,.bond-candidate,.bond .row',
      ),
    )
      .filter((e) => e.scrollWidth > e.clientWidth + 1)
      .map((e) => e.className),
  )
  assert.deepEqual(bad, [])
}
try {
  await launch()
  const original = await snapshot()
  await send('我喜欢乌龙茶。我想学日语。')
  await visible(title('待确认记忆'))
  const first = await snapshot()
  assert.equal(first.bond.candidates.length, 2)
  assert.equal(first.memories.length, 0)
  await open()
  await named('下次请求').click()
  await q('.bond summary').first().click()
  assert.doesNotMatch(await q('.bond details').first().innerText(), /乌龙茶|我想学日语/)
  await named('待确认').click()
  await candidate('我想学日语').getByText('忽略', { exact: true }).click()
  await candidate('我想学日语').waitFor({ state: 'hidden' })
  await candidate('我喜欢乌龙茶').getByText('确认保存', { exact: true }).click()
  await visible(mem('乌龙茶'))
  assert.equal((await snapshot()).bond.candidates.length, 0)
  assert.equal((await snapshot()).memories[0].category, '喜好')
  await title('置顶记忆').click()
  await visible(title('取消置顶'))
  await toggle('启用此记忆', false)
  await visible(mem('乌龙茶').getByText('已停用', { exact: true }))
  await named('下次请求').click()
  await toggle('按需召回', true)
  await visible(q('.bond-options').getByText('带入 0 条长期记忆'))
  await named('记忆').click()
  await toggle('启用此记忆', true)
  await visible(mem('乌龙茶').getByText('下次会带入'))
  await title('取消置顶').click()
  await visible(mem('乌龙茶').getByText('下次不带入'))
  console.log('通过 · 候选与历史分开、忽略和确认、分类、置顶、停用与按需召回')

  await named('相处').click()
  await named('记录经历').click()
  await q('aside textarea').fill('我们一起跑通了第一个程序')
  await named('保存记忆').click()
  await visible(mem('第一个程序'))
  await named('相处').click()
  await visible(q('.bond-summary').getByText('渐渐熟悉'))
  await visible(q('.bond-milestone'))
  await toggle('告诉模型当前相处阶段', true)
  await page.getByRole('slider', { name: '语气' }).press('ArrowRight')
  await visible(q('.bond-scale').getByText('温暖自然', { exact: true }))
  await page.getByRole('slider', { name: '篇幅' }).press('ArrowLeft')
  await visible(q('.bond-scale').getByText('简明扼要', { exact: true }))
  const grown = (await snapshot()).bond
  assert.equal(grown.settings.warmth, 4)
  assert.equal(grown.settings.detail, 2)
  assert.equal(grown.settings.shareRelationship, true)
  assert.equal(grown.relationship, '渐渐熟悉')
  await close()
  await title('新建会话').click()
  await visible(q('.welcome'))
  await send('你还记得我们一起做过什么吗？')
  assert.match(await q('.theirs .body').innerText(), /我们一起跑通了第一个程序/)
  await q('.composer textarea').fill('聊聊乌龙茶吧。')
  await open()
  await named('下次请求').click()
  await visible(q('.bond-options .raw'))
  assert.deepEqual(await q('.bond-options .raw').allTextContents(), ['我喜欢乌龙茶'])
  await q('.bond summary').first().click()
  const preview = await q('.bond details').first().innerText()
  assert.match(preview, /温暖自然.*简明扼要.*渐渐熟悉/)
  assert.doesNotMatch(preview, /第一个程序|我想学日语/)
  await named('相处').click()
  await fit(1260, 940)
  if (process.env.SU7_SHOTS) {
    await q('.toast').waitFor({ state: 'hidden' })
    await page.screenshot({ path: '.tmp/bond.png', scale: 'css' })
  }
  await fit(720, 550)
  await named('记忆').click()
  await fit(720, 550)
  await title('编辑记忆').first().click()
  await fit(720, 550)
  await named('取消').click()
  await close()
  console.log('通过 · 共同经历、关系变化、偏好、草稿与请求预览、720 × 550 小窗')

  await app.close()
  await launch()
  const saved = await snapshot()
  assert.equal(saved.person, original.person)
  assert.equal(saved.memories.length, 2)
  assert.deepEqual(saved.bond.settings, grown.settings)
  await named('编程').click()
  await visible(q('.modes button[aria-pressed=true]').filter({ hasText: '编程' }))
  await open()
  await visible(mem('乌龙茶'))
  await visible(mem('第一个程序'))
  await close()
  await q('.person').nth(1).click()
  await visible(q('.who').getByText('澄海'))
  await open()
  assert.equal((await snapshot()).memories.length, 0)
  assert.equal((await snapshot()).bond.settings.warmth, 3)
  assert.equal((await snapshot()).bond.relationship, '初见')
  assert.doesNotMatch(await q('.bond').innerText(), /乌龙茶|第一个程序/)
  await close()
  await q('.person').first().click()
  await visible(q('.who').getByText('白龙星遥'))
  await open()
  await mem('乌龙茶').getByTitle('删除记忆').click()
  await named('确认').click()
  await mem('乌龙茶').waitFor({ state: 'hidden' })
  await close()
  await send('我喜欢乌龙茶。我想学日语。')
  const result = await snapshot()
  assert.deepEqual(result.bond.candidates, [])
  assert.deepEqual(
    result.memories.map((m) => m.text),
    ['我们一起跑通了第一个程序'],
  )
  assert.deepEqual(errors, [])
  console.log('通过 · 重启保留、跨模式共享、角色隔离、删除和忽略后不再建议')
} finally {
  await app?.close().catch(() => {})
  rmSync(dir, { recursive: true, force: true })
}

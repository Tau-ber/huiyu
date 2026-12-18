// Run after npm run build or with --packaged. Only a temporary profile and synthetic pixels are used.
import { binaryFor } from './artifacts.ts'
import { electron } from './quiet-electron.mjs'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

mkdirSync('.tmp', { recursive: true })
const dir = mkdtempSync(resolve('.tmp/archive-ui-'))
const files = {
  image: join(dir, 'fixture.png'),
  private: join(dir, 'private.json'),
  encrypted: join(dir, 'private.su7'),
  card: join(dir, 'card.json'),
}
const errors = []
const version = JSON.parse(readFileSync('package.json', 'utf8')).version
const packaged = process.argv[2] === '--packaged'
const executablePath = packaged ? resolve('release', version, binaryFor(version)) : undefined
let app, page
const q = (selector) => page.locator(selector)
const button = (name) => page.getByRole('button', { name, exact: true })
const visible = (locator) => locator.waitFor({ state: 'visible' })
const gone = (locator) => locator.waitFor({ state: 'hidden' })
const shot = async (name) => {
  if (process.env.SU7_SHOTS && !(await q('input[type=password]').count()))
    await page.screenshot({ path: '.tmp/archive-' + name + '.png', scale: 'css' })
}

async function boot() {
  app = await electron.launch({
    executablePath,
    args: [...(packaged ? [] : ['.']), '--user-data-dir=' + dir],
    env: { ...process.env, SU7_TEST_DIR: dir },
    timeout: 15000,
  })
  assert.deepEqual(
    await app.evaluate(({ app }) => [app.isPackaged, app.getPath('userData'), app.getVersion()]),
    [packaged, dir, version],
  )
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), dir)
  page = await app.firstWindow({ timeout: 10000 })
  page.setDefaultTimeout(6500)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (request) => {
    if (!/^(file|data):/.test(request.url())) errors.push('unexpected resource')
  })
  await visible(q('.composer textarea'))
  await app.evaluate(({ dialog }, paths) => {
    dialog.showSaveDialog = async (_, options) => ({
      canceled: false,
      filePath:
        options.title === '导出人格卡'
          ? paths.card
          : options.title === '导出加密备份'
            ? paths.encrypted
            : paths.private,
    })
    dialog.showOpenDialog = async (_, options) => ({
      canceled: false,
      filePaths: [options.filters[0].extensions.includes('json') ? paths.private : paths.image],
    })
  }, files)
}

async function archive() {
  await q('.who').click()
  await button('外观与备份').click()
  await visible(q('aside .artwork'))
}
async function rendered(selector, w, h) {
  await page.waitForFunction(
    ({ selector, w, h }) => {
      const img = document.querySelector(selector)
      return (
        img &&
        img.complete &&
        img.naturalWidth === w &&
        img.naturalHeight === h &&
        img.getBoundingClientRect().width > 0 &&
        getComputedStyle(img).opacity !== '0'
      )
    },
    { selector, w, h },
  )
  await visible(q(selector))
}
async function photos() {
  await rendered('.active.person .seal img', 144, 144)
  await rendered('main .wallpaper', 1600, 960)
}
async function defaults() {
  await gone(q('.active.person .seal img'))
  await gone(q('main .wallpaper'))
  assert.equal(await q('main.has-photo').count(), 0)
}

try {
  await boot()
  // A fixture generated in memory, independent of device, media or account permissions.
  const pixels = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 1800
    canvas.height = 1080
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#147c73'
    ctx.fillRect(0, 0, 1800, 1080)
    ctx.fillStyle = '#ddf1cf'
    for (let x = 0; x < 1800; x += 450) {
      ctx.beginPath()
      ctx.arc(x, 540, 120, 0, 2 * Math.PI)
      ctx.fill()
    }
    return canvas.toDataURL('image/png').split(',')[1]
  })
  writeFileSync(files.image, Buffer.from(pixels, 'base64'))
  const original = await q('.who').innerText()
  await q('.composer textarea').fill('我喜欢柠檬茶')
  await page.getByTitle('发送', { exact: true }).click()
  await visible(q('article.theirs[data-status=done]'))
  await archive()
  await button('选择头像').click()
  await rendered('aside .artwork .seal img', 144, 144)
  await button('选择背景').click()
  await rendered('aside .artwork > img', 1600, 960)
  await photos()
  await shot('artwork')
  const password = randomUUID() + '🐟'
  await button('导出加密备份').click()
  await visible(page.getByRole('dialog', { name: '设置备份密码' }))
  assert.equal(await q('dialog input[type=password]').count(), 2)
  const enter = async (n, value) => {
    await q('dialog input[type=password]')
      .nth(n)
      .evaluate((el, v) => {
        el.value = v
      }, value)
  }
  await enter(0, '短')
  await button('加密并保存').click()
  await visible(q('dialog').getByText(/请填写至少 12/))
  await enter(0, password)
  await enter(1, randomUUID())
  await button('加密并保存').click()
  await visible(q('dialog').getByText(/两次密码不一致/))
  await enter(1, password)
  await button('加密并保存').click()
  await visible(page.getByText('已导出加密备份，请妥善保管密码。', { exact: true }))
  const cipher = readFileSync(files.encrypted)
  assert.ok(cipher.subarray(0, 7).toString() === 'SU7LOCK')
  assert.ok(!cipher.includes('柠檬茶') && !cipher.includes(password))
  assert.equal(await q('dialog input').count(), 0)
  await button('导出明文备份（JSON）').click()
  assert.match(await q('dialog').innerText(), /明文/)
  await button('确认').click()
  await visible(page.getByText('已导出私人备份，请妥善保管。', { exact: true }))
  const data = JSON.parse(readFileSync(files.private, 'utf8'))
  assert.equal(data.format, 'su7-companion.private-backup')
  assert.equal(data.messages[0].content, '我喜欢柠檬茶')
  assert.equal(data.messages.length, 2)
  assert.match(data.appearance.avatarUrl, /^data:image\/png;base64,/)
  assert.match(data.appearance.backgroundUrl, /^data:image\/jpeg;base64,/)
  await q('aside').getByRole('button', { name: '角色设置', exact: true }).click()
  await button('导出已保存的人设').click()
  await visible(page.getByText('已导出人格卡。', { exact: true }))
  const publicText = readFileSync(files.card, 'utf8')
  assert.doesNotMatch(publicText, /base64|柠檬茶|appearance|memories|messages/)
  const card = JSON.parse(publicText)
  assert.equal(card.format, 'su7-companion.persona')
  assert.equal(card.version, 1)
  assert.deepEqual(card.card, data.card)
  await page.getByTitle('关闭面板', { exact: true }).click()
  await q('.person').nth(1).click()
  await defaults()
  await q('.person').first().click()
  await photos()
  await app.close()
  await boot()
  await photos()
  assert.equal(await q('.who').innerText(), original)
  console.log('通过 · 本机图片解码、重启、角色隔离，私人备份与纯文本人格卡')
  await archive()
  await button('从备份恢复角色').click()
  await visible(button('恢复为新角色'))
  assert.equal(await q('.person').count(), 3)
  assert.match(await q('dialog').innerText(), /2 条消息/)
  await shot('preview')
  await button('取消').click()
  await gone(q('dialog'))
  assert.equal(await q('.person').count(), 3)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(720, 550))
  await page.waitForFunction(() => window.innerWidth === 720)
  await button('从备份恢复角色').click()
  await q('dialog summary').click()
  await visible(q('dialog .raw'))
  assert.ok(
    await page.evaluate(() =>
      [...document.querySelectorAll('aside,.pane,.su7-archive,dialog')].every(
        (el) => el.scrollWidth <= el.clientWidth + 1,
      ),
    ),
  )
  await shot('small')
  await button('恢复为新角色').click()
  await gone(q('aside'))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1180, 800))
  await page.waitForFunction(() => window.innerWidth === 1180)
  await photos()
  assert.equal(await q('.person').count(), 4)
  assert.equal(await q('.model').innerText(), '本地模拟')
  assert.match(await q('.mine').innerText(), /柠檬茶/)
  assert.equal(await q('.person .seal img').count(), 2)
  await archive()
  await button('重置头像').click()
  await button('确认').click()
  await visible(button('选择头像'))
  await button('重置背景').click()
  await button('确认').click()
  await visible(button('选择背景'))
  await defaults()
  await page.getByTitle('关闭面板', { exact: true }).click()
  await q('.person').first().click()
  await photos()
  assert.equal(await q('.person .seal img').count(), 1)
  await archive()
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
  }, files.encrypted)
  await button('从备份恢复角色').click()
  await visible(button('解锁并预览'))
  await button('取消').click()
  await gone(q('dialog'))
  await button('从备份恢复角色').click()
  await visible(button('解锁并预览'))
  await enter(0, randomUUID())
  await button('解锁并预览').click()
  await visible(q('dialog').getByText(/密码不正确或备份已损坏/))
  assert.equal(await q('dialog input').inputValue(), '')
  assert.equal(await q('.person').count(), 4)
  assert.equal(await button('恢复为新角色').count(), 0)
  await enter(0, password)
  await button('解锁并预览').click()
  await visible(button('恢复为新角色'))
  assert.equal(await q('dialog input').count(), 0)
  await button('恢复为新角色').click()
  await gone(q('aside'))
  await photos()
  assert.equal(await q('.person').count(), 5)
  assert.match(await q('.mine').innerText(), /柠檬茶/)
  assert.equal(await q('.person .seal img').count(), 2)
  assert.ok(!publicText.includes(password) && !readFileSync(files.private).includes(password))
  assert.ok(!readFileSync(join(dir, 'companion.sqlite')).includes(password))
  assert.ok(!(await q('body').innerText()).includes(password))
  console.log('通过 · 加密导出、密码确认、取消解锁、错误后重试、重启解锁、恢复图片与私聊')
  assert.deepEqual(errors, [])
  console.log('通过 · 预览取消、新角色恢复、重置图片不影响原角色，渲染层无外部请求')
} catch (err) {
  if (page && !page.isClosed()) await shot('failure')
  throw err
} finally {
  if (app) await app.close().catch(() => {})
  rmSync(dir, { recursive: true, force: true })
}

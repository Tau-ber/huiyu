// All credentials and social replies are synthetic. Replace fetch inside the
// dedicated Electron test process before touching the connection buttons.
import { binaryFor } from './artifacts.ts'
import { electron } from './quiet-electron.mjs'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'

const packaged = process.argv[2] === '--packaged'
const root = resolve(import.meta.dirname, '..')
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const executablePath = packaged ? join(root, 'release', version, binaryFor(version)) : undefined
mkdirSync(join(root, '.tmp'), { recursive: true })
const dir = mkdtempSync(join(root, '.tmp', 'social-'))
let app, page
const errors = []
const q = (s) => page.locator(s)
const btn = (name) => page.getByRole('button', { name, exact: true })
const visible = (target) => target.waitFor({ state: 'visible' })
const click = (name) => btn(name).click()
const draft = () => page.getByLabel('回复内容', { exact: true })
const inspect = async () => page.evaluate(async () => (await window.companion.social({ op: 'read' })).inbox)
const close = () => q('dialog[aria-label="社交消息"] > .row button[title="关闭"]').click()
const shot = async (name) => {
  if (process.env.SU7_SHOTS) {
    await page.screenshot({ path: join(root, '.tmp', name + '.png'), scale: 'css' })
  }
}
async function size(w, h) {
  await app.evaluate(
    ({ BrowserWindow }, [width, height]) => BrowserWindow.getAllWindows()[0].setSize(width, height),
    [w, h],
  )
  await page.waitForFunction((width) => innerWidth === width, w)
  const overflow = await page.evaluate(() =>
    [
      ...document.querySelectorAll(
        'dialog,.social-form,.social-nav,.social-content,.letter-view,.navfoot,nav',
      ),
    ]
      .filter((n) => n.scrollWidth > n.clientWidth + 2)
      .map((n) => n.className),
  )
  assert.deepEqual(overflow, [])
}
async function launch() {
  app = await electron.launch({
    executablePath,
    cwd: root,
    args: [...(packaged ? [] : ['.']), '--user-data-dir=' + dir],
    env: { ...process.env, SU7_TEST_DIR: dir },
    timeout: 15000,
  })
  assert.deepEqual(
    await app.evaluate(({ app }) => [app.getPath('userData'), app.getVersion(), app.isPackaged]),
    [dir, version, packaged],
  )
  await app.evaluate(() => {
    globalThis.fixture = { sent: [], calls: 0, err: [], paired: false, delivered: false }
    const f = globalThis.fixture
    globalThis.WebSocket = class {
      constructor() {
        f.err.push('socket')
        throw Error('unexpected socket')
      }
    }
    globalThis.fetch = async (input, opts) => {
      f.calls++
      const u = new URL(input.toString())
      const ok = (body) => Response.json(body)
      if (u.origin === 'https://ilinkai.weixin.qq.com') {
        const bot = 'sim@im.bot',
          user = 'friend@im.wechat'
        if (u.pathname.endsWith('/get_bot_qrcode'))
          return ok({
            qrcode: 'fixture',
            qrcode_img_content: 'https://liteapp.weixin.qq.com/q/synthetic-only',
          })
        if (u.pathname.endsWith('/get_qrcode_status')) {
          if (!u.searchParams.has('verify_code')) {
            await new Promise((resolve) => setTimeout(resolve, 900))
            return ok({ status: 'need_verifycode' })
          }
          if (u.searchParams.get('verify_code') !== '004190') return ok({ status: 'need_verifycode' })
          f.paired = true
          return ok({
            status: 'confirmed',
            bot_token: 'test-token-in-main',
            ilink_bot_id: bot,
            ilink_user_id: user,
            baseurl: u.origin,
          })
        }
        if (u.pathname.endsWith('/getupdates')) {
          if (f.delivered)
            return new Promise((_, reject) =>
              opts.signal.addEventListener('abort', () => reject(new Error('stopped')), { once: true }),
            )
          f.delivered = true
          return ok({
            ret: 0,
            get_updates_buf: 'cursor',
            msgs: [
              {
                from_user_id: user,
                to_user_id: bot,
                message_type: 1,
                message_state: 2,
                message_id: '77',
                context_token: 'hidden-context',
                item_list: [{ type: 1, text_item: { text: '测试配对后的文字' } }],
              },
            ],
          })
        }
        if (u.pathname.endsWith('/sendmessage')) {
          f.sent.push(JSON.parse(opts.body).msg)
          return ok({ ret: 0 })
        }
      }
      f.err.push('网络请求被模拟器阻止')
      throw new Error('unexpected fetch')
    }
  })
  page = await app.firstWindow()
  page.setDefaultTimeout(7500)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (!r.url().startsWith('file:')) errors.push('外部资源')
  })
  await visible(btn('社交消息'))
}
try {
  await launch()
  await q('.composer textarea').fill('桌面私聊草稿，不可以外发')
  assert.equal(await q('.composer textarea').inputValue(), '桌面私聊草稿，不可以外发')
  await click('社交消息')
  await visible(page.getByLabel('AppID'))
  assert.equal(await q('.composer textarea').inputValue(), '桌面私聊草稿，不可以外发')
  assert.equal(await page.getByLabel('AppSecret').getAttribute('type'), 'password')
  assert.ok(await btn('连接 QQ').isDisabled())
  await shot('social-connect')
  await click('Telegram Bot')
  assert.equal(await page.getByLabel('Bot Token').getAttribute('type'), 'password')
  await click('微信 ClawBot')
  await visible(btn('获取配对二维码'))
  await click('QQ 机器人')
  await q('.social-sample button').click()
  await visible(draft())
  await size(720, 550)
  await click('角色拟稿')
  await visible(btn('生成本地草稿'))
  assert.doesNotMatch(await q('.social-review').innerText(), /桌面私聊草稿/)
  await click('生成本地草稿')
  await page.waitForFunction(() => document.querySelector('.bot-reply textarea')?.value.length > 0)
  await size(1180, 800)
  await shot('social-inbox')
  await draft().fill('先从点一碗面开始。')
  await click('核对回复')
  await visible(btn('确认模拟回复'))
  await click('取消')
  assert.equal((await inspect()).letters[0].state, 'pending')
  await click('核对回复')
  await click('确认模拟回复')
  await visible(q('.mine-bot'))
  assert.equal((await inspect()).letters[0].answer, '先从点一碗面开始。')
  await click('QQ 机器人')
  await page.getByLabel('模拟来信').fill('为什么？')
  await page.getByLabel('模拟群聊 @').check()
  await click('添加来信')
  await visible(draft())
  assert.equal(await page.getByLabel(/拟稿时带入/).count(), 0)
  await draft().fill('群里一起学。')
  await click('核对回复')
  await visible(q('dialog[aria-label="确认回复对象和内容"]').getByText(/群聊.*周末学习小组/))
  await click('取消')
  await click('Telegram Bot')
  await q('.social-sample button').click()
  assert.equal(await draft().inputValue(), '')
  await size(720, 550)
  await size(1180, 800)
  await draft().fill('只留在这条模拟来信里')
  assert.equal(await app.evaluate(() => globalThis.fixture.calls), 0)
  await close()
  assert.equal(await q('.composer textarea').inputValue(), '桌面私聊草稿，不可以外发')
  assert.equal(await q('article').count(), 0)
  console.log('通过 · 三平台设置、离线私聊和群聊、拟稿、核对取消、仅模拟回送、720 × 550 与原草稿隔离')
  await click('社交消息')
  await visible(draft())
  assert.equal(await draft().inputValue(), '只留在这条模拟来信里')
  await click('微信 ClawBot')
  await click('获取配对二维码')
  await visible(q('.social-qr svg'))
  await visible(page.getByLabel('请输入手机微信显示的配对数字'))
  await page.getByLabel('请输入手机微信显示的配对数字').fill('0000')
  await click('核对配对数字')
  await visible(page.getByLabel('上次数字不匹配，请重新输入'))
  await page.getByLabel('上次数字不匹配，请重新输入').fill('004190')
  await click('核对配对数字')
  const letter = q('.letter').filter({ hasText: '测试配对后的文字' })
  await letter.click()
  assert.doesNotMatch(
    JSON.stringify(await inspect()),
    /test-token-in-main|hidden-context|004190|synthetic-only/,
  )
  await draft().fill('只答这一条。')
  await click('核对回复')
  assert.equal(await app.evaluate(() => globalThis.fixture.sent.length), 0)
  await click('确认发给对方')
  await visible(q('.mine-bot'))
  const sent = await app.evaluate(() => globalThis.fixture.sent)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].to_user_id, 'friend@im.wechat')
  assert.equal(sent[0].context_token, 'hidden-context')
  assert.equal(sent[0].item_list[0].text_item.text, '只答这一条。')
  await click('微信 ClawBot')
  await click('断开连接')
  await click('确认断开')
  await visible(btn('获取配对二维码'))
  assert.ok(!(await inspect()).letters.some((m) => m.platform === 'weixin'))
  assert.deepEqual(await app.evaluate(() => globalThis.fixture.err), [])
  assert.deepEqual(errors, [])
  console.log('通过 · 微信模拟 API 扫码、配对数字重填、原消息回送、上下文令牌隔离、断开清空')
  await app.close()
  app = undefined
  await launch()
  const box = await inspect()
  assert.equal(box.letters.length, 0)
  assert.ok(box.links.every((l) => l.phase === 'off'))
  assert.equal(await app.evaluate(() => globalThis.fixture.calls), 0)
  assert.deepEqual(errors, [])
  console.log('通过 · 重启无自动连接、无残留来信、没有渲染异常或页面外部请求')
} catch (e) {
  if (page && !page.isClosed()) await shot('social-failure')
  throw e
} finally {
  await app?.close().catch(() => {})
  rmSync(dir, { recursive: true, force: true })
}

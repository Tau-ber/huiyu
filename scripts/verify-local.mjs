// Optional integration test. No model download, existing server or credentials.
// Run from the project root with cached qwen2.5:0.5b. See docs/REAL-MODEL.md.
import { binaryFor } from './artifacts.ts'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { access, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'

const root = resolve(import.meta.dirname, '..')
const packaged = process.argv[2] === '--packaged'
const serving = process.argv[2] === '--serve'
assert.equal(
  process.argv.length,
  packaged || serving ? 3 : 2,
  '用法 node scripts/verify-local.mjs [--packaged | --serve]',
)
const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const executablePath = packaged ? join(root, 'release', version, binaryFor(version)) : undefined
if (!serving) await access(executablePath || join(root, 'dist', 'main.cjs'))

const model = 'qwen2.5:0.5b'
const digest = 'a8b0c51577010a279d933d14c2a8ab4b268079d44c5c8830c0a93900f1827c67'
const cache = join(root, '.tmp/real/models')
const manifest = await readFile(join(cache, 'manifests/registry.ollama.ai/library/qwen2.5/0.5b')).catch(
  () => {
    throw Error('未找到本机 Qwen 缓存。请参阅 docs/REAL-MODEL.md，测试不会联网下载。')
  },
)
assert.equal(createHash('sha256').update(manifest).digest('hex'), digest, '模型清单与测试版本不符')
const { config, layers } = JSON.parse(manifest)
for (const layer of [config, ...layers]) {
  const hash = createHash('sha256')
  let bytes = 0
  for await (const b of createReadStream(join(cache, 'blobs', layer.digest.replace(':', '-')))) {
    bytes += b.length
    hash.update(b)
  }
  assert.equal(bytes, layer.size)
  assert.equal('sha256:' + hash.digest('hex'), layer.digest)
}
console.log('通过 · 已有 Qwen 清单、配置和全部数据层 SHA-256')

const probe = createServer()
probe.listen({ port: serving ? 29647 : 0, host: '127.0.0.1', exclusive: true })
try {
  await once(probe, 'listening')
} catch (error) {
  if (!serving || error.code !== 'EADDRINUSE') throw error
  console.error('127.0.0.1:29647 已被占用。未接入或停止已有服务。')
  process.exit(1)
}
const host = '127.0.0.1:' + probe.address().port
await new Promise((resolve) => probe.close(resolve))
const url = 'http://' + host
const stop = new AbortController()
const requestStop = () => stop.abort()
if (serving) {
  process.on('SIGINT', requestStop)
  process.on('SIGTERM', requestStop)
  process.on('SIGHUP', requestStop)
}
const dir = await mkdtemp(join(root, '.tmp', serving ? 'local-serve-' : 'local-ui-'))
const profile = join(dir, 'profile')
const env = {
  PATH: process.env.PATH,
  HOME: dir,
  TMPDIR: dir,
  USERPROFILE: dir,
  TEMP: dir,
  TMP: dir,
  APPDATA: dir,
  LOCALAPPDATA: dir,
  ...(process.platform === 'win32'
    ? { SystemRoot: process.env.SystemRoot, ComSpec: process.env.ComSpec }
    : {}),
}
let app, page, server, exit, launchError
let logs = ''
const errors = []
const button = (name) => page.getByRole('button', { name, exact: true })
const title = (t) => page.getByTitle(t, { exact: true })
const visible = (element) => element.waitFor({ state: 'visible' })
const q = (selector) => page.locator(selector)
async function start() {
  server = spawn('ollama', ['serve'], {
    cwd: dir,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...env,
      OLLAMA_HOST: host,
      OLLAMA_MODELS: cache,
      OLLAMA_NO_CLOUD: '1',
      OLLAMA_NOPRUNE: '1',
      OLLAMA_NUM_PARALLEL: '1',
      OLLAMA_CONTEXT_LENGTH: '2048',
      OLLAMA_KEEP_ALIVE: '5s',
      // Unneeded outbound registry connections are directed to a closed local endpoint.
      HTTP_PROXY: 'http://127.0.0.1:1',
      HTTPS_PROXY: 'http://127.0.0.1:1',
      NO_PROXY: '127.0.0.1,localhost',
    },
  })
  exit = new Promise((resolve) => server.once('close', resolve))
  server.on('error', () => {
    launchError = '找不到 Ollama 可执行文件。'
  })
  // Never print raw Ollama startup logs, including its generated public key.
  for (const stream of [server.stdout, server.stderr])
    stream.on('data', (chunk) => {
      logs = (logs + chunk).slice(-50000)
    })
  for (let i = 0; i < 150; i++) {
    if (stop.signal.aborted) return
    if (launchError || server.exitCode !== null || server.signalCode !== null)
      throw Error(launchError || '临时 Ollama 服务未成功启动。')
    if (logs.includes('Listening on ' + host) && logs.includes('cloud disabled: true')) {
      const r = await fetch(url + '/api/tags', {
        signal: AbortSignal.any([AbortSignal.timeout(18000), stop.signal]),
        redirect: 'error',
      }).catch(() => {
        throw Error('本机模型服务尚未就绪，请稍后重试。')
      })
      assert.ok(
        (await r.json()).models.some((m) => m.name === model && m.digest === digest),
        '本机服务未列出预期模型。',
      )
      console.log('通过 · 独立回环地址、云服务关闭、缓存模型已就绪')
      return
    }
    await delay(100)
  }
  throw Error('无法确认 Ollama 仅在指定回环地址监听且已关闭云功能。')
}
async function serve() {
  await start()
  if (stop.signal.aborted) return
  console.log('在洄语的「模型服务」中添加服务「本机 Qwen」。')
  console.log('Base URL　' + url + '/v1')
  console.log('模型 ID　' + model)
  console.log('API Key 留空。保持此终端打开，按 Ctrl+C 停止本次服务。')
  await Promise.race([exit, once(stop.signal, 'abort')])
  if (!stop.signal.aborted) throw Error('本机 Ollama 服务意外退出。')
}
async function launch() {
  const { electron } = await import('./quiet-electron.mjs')
  app = await electron.launch({
    executablePath,
    cwd: root,
    timeout: 18000,
    args: [...(packaged ? [] : ['.']), '--user-data-dir=' + profile, '--disable-background-networking'],
    env: { ...env, ...(packaged ? {} : { SU7_TEST_DIR: profile }) },
  })
  const info = await app.evaluate(({ app }) => [app.isPackaged, app.getPath('userData'), app.getVersion()])
  assert.deepEqual(info, [packaged, profile, version])
  page = await app.firstWindow({ timeout: 12000 })
  page.setDefaultTimeout(18000)
  page.on('pageerror', () => errors.push('页面异常'))
  page.on('request', (req) => {
    if (!req.url().startsWith('file:')) errors.push('渲染进程访问了非文件地址')
  })
  await visible(q('.composer textarea'))
}
async function send(text, number, consent = false) {
  await q('.composer textarea').fill(text)
  await title('发送').click()
  if (consent) {
    const dialog = q('dialog[open]')
    assert.equal(await dialog.locator('.address').innerText(), url + '/v1/chat/completions')
    await dialog.locator('summary').filter({ hasText: '人格与长期记忆' }).click()
    const summary = await dialog.innerText()
    assert.match(summary, /白龙星遥/)
    assert.match(summary, /叫我小林/)
    await button('带入上下文发送').click()
  }
  const row = q('article.theirs[data-status=done]').nth(number - 1)
  await row.waitFor({ timeout: 90000 })
  assert.equal(await row.locator('.byline small').innerText(), model)
  const content = await row.locator('.body').innerText()
  assert.match(content, /\p{Script=Han}/u)
  assert.equal(await q('article.mine').count(), number)
  console.log('通过 · 第 ' + number + ' 轮，中文回复 ' + Array.from(content).length + ' 字符')
  return content
}
async function verifyDraft() {
  const { suggestionFixture, telegramFixture } = await import('./suggestion-fixture.mjs')
  const letter = '我今天学会了第一句日语，明天想继续练。'
  const original = '想和你去图书馆。'
  const { connect, recorded } = await telegramFixture(app, url + '/v1', letter)
  const click = (name) => button(name).click()
  const draft = () => page.getByLabel('回复内容', { exact: true })
  const { m, review, suggestion, output, apply, select, idle, caret } = suggestionFixture({
    app,
    page,
    q,
    click,
    visible,
    draft,
  })
  const before = await m.read()
  await connect(page)
  await click('社交消息')
  await m.opened(letter)
  await draft().fill(original)
  await select(0, original.length)
  await page.getByLabel('拟稿模型').selectOption('service')
  await page.getByLabel('拟稿方式').selectOption('short')
  await click('角色拟稿')
  await visible(review)
  const announced = await review.locator('.social-review').textContent()
  assert.doesNotMatch(announced, /小林|图书馆|喜欢的季节|学习编程/)
  assert.equal((await recorded()).models, 0)
  await click('确认发给模型')
  await suggestion.waitFor({ timeout: 90000 })
  const generated = await suggestion.inputValue()
  assert.match(generated, /\p{Script=Han}/u)
  assert.equal(await output.textContent(), generated)
  assert.equal(await draft().inputValue(), original)
  await apply.click()
  await idle()
  await caret(generated.length)
  assert.equal(await draft().inputValue(), generated)
  await click('撤销采用')
  await caret(0, original.length)
  assert.equal(await draft().inputValue(), original)
  const f = await recorded()
  assert.equal(f.models, 1)
  assert.equal(f.outbound, 0)
  assert.deepEqual(f.sent, [])
  assert.deepEqual(f.requests[0], [
    { role: 'system', content: announced.slice('角色与要求\n'.length).split('\n\n对方\n')[0] },
    { role: 'user', content: letter },
  ])
  assert.deepEqual((await m.read()).lines, before.lines)
  console.log(
    '通过 · 本机 Qwen 对模拟收信生成 ' +
      Array.from(generated).length +
      ' 字符，核对正文一致，原稿未进入模型，采用与撤销没有触发投递',
  )
}
async function cleanup() {
  try {
    if (app) await app.close()
  } finally {
    if (server?.pid && server.exitCode === null && server.signalCode === null) {
      server.kill('SIGTERM')
      await Promise.race([exit, delay(5000, undefined, { ref: false })])
      if (server.exitCode === null && server.signalCode === null) {
        server.kill('SIGKILL')
        await exit
      }
    }
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
}
async function verify() {
  await mkdir(profile)
  await start()
  await launch()
  assert.equal(await q('.model').innerText(), '本地模拟')
  await title('长期记忆').click()
  await button('添加记忆').click()
  await q('aside textarea').fill('叫我小林')
  await button('保存记忆').click()
  await visible(q('.memory .raw'))
  await title('关闭面板').click()
  await button('连接自己的模型').click()
  await page.getByLabel('服务名称').fill('本机 Qwen')
  await page.getByLabel('Base URL').fill(url + '/v1')
  await q('.model-options summary').click()
  await button('读取模型列表').click()
  await q('.model-options select').selectOption({ label: model })
  assert.equal(await page.getByLabel('模型 ID', { exact: true }).inputValue(), model)
  assert.equal(await q('aside input[type=password]').inputValue(), '')
  await button('测试连接').click()
  await visible(q('aside').getByText(/连接成功/))
  await button('保存并使用').click()
  await visible(q('.model').getByText(model, { exact: true }))
  const first = await send('请用一句中文打招呼，告诉我你的名字。', 1, true)
  await send('请用一句中文鼓励刚开始学习编程的人。', 2)
  await app.close()
  app = undefined
  await launch()
  await visible(q('article.theirs[data-status=done]').nth(1))
  assert.equal(await q('.model').innerText(), model)
  assert.equal(await q('.theirs .body').first().innerText(), first)
  await send('请用一句中文描述你喜欢的季节。', 3)
  await verifyDraft()
  assert.equal(errors.length, 0)
  assert.ok((logs.match(/\/v1\/chat\/completions/g) || []).length >= 4)
  console.log(
    '通过 · ' +
      version +
      (packaged ? ' 打包应用' : ' 开发应用') +
      '，实际界面读取列表、测试、确认分享、重启恢复和三轮本地推理',
  )
}
try {
  if (serving) await serve()
  else await verify()
} catch (error) {
  if (!serving) throw error
  if (!stop.signal.aborted) {
    console.error(error.message)
    process.exitCode = 1
  }
} finally {
  await cleanup()
  if (serving && stop.signal.aborted) console.log('本次服务已停止，临时目录已清理。')
}

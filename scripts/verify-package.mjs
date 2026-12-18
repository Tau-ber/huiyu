import { binaryFor } from './artifacts.ts'
import { electron } from './quiet-electron.mjs'
import assert from 'node:assert/strict'
import { resolve, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
// Use the packaged archive in a hidden host with a temporary test cipher. Do not log request headers.
mkdirSync('.tmp', { recursive: true })
const dir = mkdtempSync(resolve('.tmp/pkg-'))
const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
const executablePath = resolve('release', version, binaryFor(version))
const key = randomUUID() + randomUUID()
let gotAuth = false
const server = createServer(async (req, res) => {
  for await (const chunk of req) {
  }
  gotAuth = req.headers.authorization === 'Bearer ' + key
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  res.end('data: {"choices":[{"delta":{"content":"本地模拟通过"}}]}\n\ndata: [DONE]\n\n')
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const baseUrl = 'http://127.0.0.1:' + server.address().port + '/v1'
let id
const launch = async () =>
  electron.launch({ executablePath, args: ['--user-data-dir=' + dir], timeout: 12000 })
try {
  for (let n = 0; n < 2; n++) {
    const app = await launch()
    try {
      const page = await app.firstWindow({ timeout: 8000 })
      page.setDefaultTimeout(6000)
      await page.locator('.composer').waitFor()
      const info = await app.evaluate(({ app }) => [
        app.isPackaged,
        app.getVersion(),
        app.getPath('userData'),
        process.versions.electron,
        process.versions.node,
        process.versions.chrome,
      ])
      console.log('版本与路径', info)
      assert.equal(info[0], true)
      assert.equal(info[1], JSON.parse(readFileSync('package.json', 'utf8')).version)
      assert.equal(info[2], dir)
      if (n === 0) {
        if (process.env.SU7_SHOTS) await page.screenshot({ path: '.tmp/release.png', scale: 'css' })
        await page.getByText('试用示例', { exact: true }).click()
        await page.getByText('重新生成', { exact: true }).waitFor()
        assert.match(await page.locator('.theirs .body').innerText(), /Marlow/)
        console.log('已在后台加载成品归档并完成示例')
        const result = await page.evaluate((form) => window.companion.run({ op: 'saveService', form }), {
          name: '本机密钥测试',
          key,
          baseUrl,
          model: 'mock-chat',
        })
        if (result.error) throw Error(result.error)
        id = result.state.service
        console.log('随机测试串保存方式', result.state.services.at(-1).keyState)
        assert.equal(result.state.services.at(-1).keyState, 'saved')
        assert(!JSON.stringify(result).includes(key))
        assert(!readFileSync(join(dir, 'companion.sqlite')).includes(key))
      } else {
        assert.equal(await page.locator('.mine').count(), 1)
        const response = await page.evaluate((form) => window.companion.run({ op: 'probe', form }), {
          id,
          name: '本机密钥测试',
          baseUrl,
          model: 'mock-chat',
        })
        console.log('重启后测试加密器与模拟凭据核对', response.error || response.message, gotAuth)
        assert(gotAuth)
        await page.evaluate((id) => window.companion.run({ op: 'deleteService', id }), id)
      }
    } finally {
      await app.close()
    }
  }
} finally {
  server.close()
  server.closeAllConnections()
  rmSync(dir, { recursive: true, force: true })
}

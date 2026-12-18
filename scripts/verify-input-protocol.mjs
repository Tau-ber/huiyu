// Optional macOS integration test. Build only the two portable C modules
// in an isolated temporary directory. No development board or flashing.
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { basename, join, resolve } from 'node:path'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { offlineWindow } from './offline-window.mjs'
import { boardFixture, inputFixture } from './input-fixture.mjs'
import { database, words } from './mix-fixture.mjs'

// Bring the C endpoint online before starting the app's three-second HID
// handshake. The actual request (including its random nonce) still travels
// through the live process. A slow compiler/tool launch is not USB latency.
async function withIdentityHost(directory, run) {
  const host = spawn(join(directory, 'identity'), [], {
    cwd: directory,
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  const closed = once(host, 'close').catch((error) => [error])
  const output = host.stdout[Symbol.asyncIterator]()
  let failure
  host.stdin.on('error', (error) => {
    failure = error
    host.kill()
  })
  async function query(bytes) {
    assert.equal(bytes.length, 64)
    assert.deepEqual(bytes.slice(0, 6), [83, 85, 55, 1, 1, 0])
    const timeout = setTimeout(() => host.kill(), 15000)
    try {
      host.stdin.write(Buffer.from(bytes))
      let response = Buffer.alloc(0)
      while (response.length < 64) {
        const chunk = await output.next()
        if (chunk.done) throw failure ?? new Error('C 测试主机未返回完整身份帧')
        response = Buffer.concat([response, chunk.value])
      }
      assert.equal(response.length, 64)
      assert.deepEqual(Array.from(response.subarray(0, 8)), bytes.slice(0, 8))
      assert.equal(response.subarray(8, 16).toString(), 'SU7-RevD')
      return Array.from(response)
    } finally {
      clearTimeout(timeout)
    }
  }
  try {
    const start = performance.now()
    await query([83, 85, 55, 1, 1, 0, 1, 0, ...Array(56).fill(0)])
    console.log('C 主机独立启动及探测耗时', Math.round(performance.now() - start), 'ms')
    await run(query)
    host.stdin.end()
    assert.deepEqual(await closed, [0, null])
  } finally {
    host.kill()
    await closed
  }
}

const root = resolve(import.meta.dirname, '..')
const expected = '4376f7d48a2b7ecaa80116f8aff23d4f5f8e0ba2e40f704f32a5a8e2b1feb7ae'
const path =
  process.env.SU7_PROTOCOL_ARCHIVE || join(root, '../su7-codex/production/SU7-G-ER1-RB-lot-core.zip')
assert.ok(process.argv.length === 2 || (process.argv.length === 3 && process.argv[2] === '--packaged'))
assert.equal(process.platform, 'darwin', '该可选主机测试需要 macOS 和编译工具')
const content = readFileSync(path)
assert.equal(createHash('sha256').update(content).digest('hex'), expected, '工程归档摘要不符，停止解压')
mkdirSync(join(root, '.tmp'), { recursive: true })
const tmp = mkdtempSync(join(root, '.tmp', 'protocol-'))
try {
  const archive = join(tmp, 'fixture.zip')
  writeFileSync(archive, content)
  for (const entry of [
    'firmware/components/su7_core/include/su7_core.h',
    'firmware/components/su7_core/su7_core.c',
    'protocol/hid/su7_feature.h',
    'protocol/hid/su7_feature.c',
    'tests/browser/hid_host.c',
  ]) {
    const bytes = execFileSync('/usr/bin/unzip', ['-p', archive, entry])
    writeFileSync(join(tmp, basename(entry)), bytes)
  }
  const flags = ['-std=c11', '-Wall', '-Wextra', '-Werror', '-I.', 'su7_core.c', 'su7_feature.c']
  execFileSync('/usr/bin/cc', [...flags, 'hid_host.c', '-o', 'identity'], { cwd: tmp })
  execFileSync('/usr/bin/cc', [...flags, join(root, 'scripts/check-input-host.c'), '-o', 'events'], {
    cwd: tmp,
  })
  const output = execFileSync(join(tmp, 'events'), [], { cwd: tmp, timeout: 10000, maxBuffer: 1024 * 1024 })
  assert.equal(output.length, 12288 * 64)
  const rows = []
  function verify(kind, key, value) {
    const start = rows.length * 64
    const row = output.subarray(start, start + 64)
    const expected = Buffer.alloc(64)
    expected.set([83, 85, 55, 1, 128, 0, 0, 0, kind, key, value])
    expected.writeUInt32LE((0xfffffff8 + rows.length) >>> 0, 12)
    assert.deepEqual(row, expected)
    rows.push(Array.from(row))
  }
  for (let mask = 0; mask < 1024; mask++) {
    for (const edge of [1, 0]) {
      for (let bit = 0; bit < 10; bit++)
        if (mask & (1 << bit)) verify(bit === 9 ? 2 : 1, bit === 9 ? 0 : bit + 1, edge)
      verify(3, 0, edge ? 1 : -1)
    }
  }
  assert.equal(rows.length, 12288)
  console.log(
    '通过 · 固定摘要的工程归档在主机编译。C 核心模拟全部 1,024 种触点组合，含短抖动、旋转回退、稳定按住及计数回卷。12,288 帧逐字节相符',
  )

  await withIdentityHost(tmp, (query) =>
    offlineWindow('input-protocol', async (ctx) => {
      let calls = 0
      await ctx.page.exposeFunction('hostIdentity', async (bytes) => {
        assert.equal(++calls, 1)
        const start = performance.now()
        const result = await query(bytes)
        console.log('客户端身份问答耗时', Math.round(performance.now() - start), 'ms')
        return result
      })
      const b = await boardFixture(ctx, { revD: true, host: true })
      const t = inputFixture(ctx)
      await t.draft().fill(words)
      await t.panel()
      await b.connect()
      await b.enable.check()
      const state = await t.state()
      await database(ctx, async (_, version) => {
        const before = version()
        await t.enter()
        await ctx.visible(t.root.getByText('实体 · Rev D'))
        for (let i = 0; i < rows.length; i += 128) await b.raw(rows.slice(i, i + 128))
        await t.progress(12)
        await ctx.visible(t.slot(9).getByText('1024 次'))
        const counts = Array(12).fill('512 次').with(9, '1024 次').with(11, '1024 次')
        assert.deepEqual(await t.counts(), counts)
        assert.equal(await t.tool(), '忽略 0 · 跳变 0')
        await ctx.size(720, 550)
        await t.fit('protocol')
        await t.exit()
        assert.equal(await b.enable.isChecked(), true)
        assert.equal(await t.draft().inputValue(), words)
        assert.equal(version(), before)
        assert.deepEqual(await t.state(), state)
        assert.equal(calls, 1)
        await b.writes(1)
      })
      console.log(
        '通过 · C 测试主机完成 Rev D 身份问答，隐藏窗口逐帧重放。九键和旋钮按压各 512 次，左右各 1,024 格，零误删、零序号跳变、零动作与数据库写入',
      )
    }),
  )
} finally {
  rmSync(tmp, { recursive: true, force: true })
}

// Isolated fixture only. No account, hardware, uploads or live profile.
import { binaryFor } from './artifacts.ts'
import { strict as assert } from 'node:assert'
import { mkdtempSync, rmSync, statSync, mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import { cpus } from 'node:os'
import type { BrowserWindow } from 'electron'
import { handleArchive } from '../src/main/archive'
import { Store } from '../src/main/store'
import { Engine } from '../src/main/engine'
import { Vault } from '../src/main/vault'
import type { ArchiveCommand } from '../src/shared/archive'
import type { Command } from '../src/shared/api'

const args = process.argv.slice(2).filter((a) => !a.startsWith('--'))
const packaged = process.argv.includes('--packaged')
const verify = packaged || process.argv.includes('--electron')
const count = Number(args[0] ?? 40_000)
const repeats = Number(args[1] ?? (verify ? 1 : 3))
assert.ok(
  Number.isInteger(count) && count >= (verify ? 10000 : 1000) && count <= 200_000 && count % 10 === 0,
)
assert.ok(Number.isInteger(repeats) && repeats >= 1 && repeats <= 9)
mkdirSync('.tmp', { recursive: true })
const dir = mkdtempSync(resolve('.tmp/archive-bench-'))
const path = join(dir, 'sample.json')
const dbFile = join(dir, 'local.sqlite')
const s = new Store(dbFile)
const e = new Engine(
  s,
  new Vault(dir, {
    isEncryptionAvailable: () => false,
    getSelectedStorageBackend: () => 'basic_text' as const,
    encryptString: () => assert.fail(),
    decryptString: () => assert.fail(),
  }),
)
const api = {
  dialog: {
    async showOpenDialog() {
      return { canceled: false, filePaths: [path] }
    },
    async showSaveDialog() {
      return { canceled: false, filePath: path }
    },
  },
  nativeImage: { createFromBuffer: () => assert.fail(), createFromBitmap: () => assert.fail() },
}
const { person, room } = s.profile
function seed() {
  const add = s.db.prepare("INSERT INTO lines VALUES(?,?,?,?,?,'done','',?)")
  const copied = s.db.prepare('INSERT INTO copied(line) VALUES(?)')
  const timestamp = Date.UTC(2026, 0, 1)
  const nextRoom = s.db.prepare("INSERT INTO rooms VALUES(?,?,?,?,?,'',0)")
  const sample = '本地生成的测试记录，覆盖多字节问答与分支。'.repeat(2)
  let current = room
  for (let i = 0; i < count; i++) {
    if (i && i % 1000 === 0) {
      current = randomUUID()
      nextRoom.run(current, person, i % 2000 === 0 ? '陪伴' : '编程', '会话 ' + i, timestamp + i)
    }
    const id = randomUUID()
    add.run(id, current, i % 2 ? 'assistant' : 'user', sample + i, 'fixture', timestamp + i)
    if (i % 10 < 2) copied.run(id)
  }
}
const samples: Record<string, { ms: number; maxGap: number }[]> = {}
async function measure(c: ArchiveCommand) {
  const start = performance.now()
  let last = start,
    gap = 0
  const tick = () => {
    const now = performance.now()
    gap = Math.max(gap, now - last)
    last = now
  }
  const timer = setInterval(tick, 5)
  try {
    const result = await handleArchive({} as BrowserWindow, e, c, api)
    tick()
    assert.equal(result.error, undefined)
    ;(samples[c.action] ??= []).push({ ms: +(last - start).toFixed(1), maxGap: +gap.toFixed(1) })
    return result
  } finally {
    clearInterval(timer)
  }
}

function digest(file: string) {
  const data = JSON.parse(readFileSync(file, 'utf8'))
  delete data.created
  return createHash('sha256').update(JSON.stringify(data)).digest('hex')
}
async function verifyElectron() {
  assert.ok(statSync(path).size >= 2 * 1024 * 1024)
  const { electron } = await import('./quiet-electron.mjs')
  const version: string = JSON.parse(readFileSync('package.json', 'utf8')).version
  const binary = packaged ? binaryFor(version) : ''
  const userData = mkdtempSync(join(dir, 'client-'))
  const output = join(dir, 'returned.json')
  const app = await electron.launch({
    executablePath: packaged ? resolve('release', version, binary) : undefined,
    args: ['--user-data-dir=' + userData, ...(packaged ? [] : ['.'])],
    env: { ...process.env, SU7_TEST_DIR: userData },
    timeout: 15000,
  })
  try {
    assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), userData)
    assert.equal(await app.evaluate(({ app }) => app.isPackaged), packaged)
    assert.equal(await app.evaluate(({ app }) => app.getVersion()), version)
    const page = await app.firstWindow({ timeout: 10000 })
    await page.locator('.composer').waitFor({ timeout: 10000 })
    await app.evaluate(
      ({ dialog }, files) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [files[0]] })
        dialog.showSaveDialog = async () => ({ canceled: false, filePath: files[1] })
      },
      [path, output],
    )
    async function invoke(c: Command) {
      const result = await page.evaluate((cmd) => window.companion.run(cmd), c)
      assert.equal(result.error, undefined)
      return result
    }
    const base = { op: 'archive', person: (await invoke({ op: 'read' })).state.person } as const
    const p = (await invoke({ ...base, action: 'preview' })).archivePreview
    assert.ok(p && !p.locked)
    assert.equal(p.messages, count)
    const { state } = await invoke({ ...base, action: 'restore', token: p.token })
    assert.notEqual(state.person, base.person)
    assert.equal(state.service, 'demo')
    assert.equal(state.bond.conversations, count * 0.4)
    await invoke({ ...base, person: state.person, action: 'backup' })
    assert.equal(digest(output), digest(path))
    console.log('Electron 备份预览、恢复、回导摘要一致', { version, packaged, count })
  } finally {
    await app.close()
  }
}

try {
  s.transaction(seed)
  const base = { op: 'archive', person } as const
  e.state()
  for (let i = 0; i < repeats; i++) {
    await measure({ ...base, action: 'backup' })
    const { archivePreview: p } = await measure({ ...base, action: 'preview' })
    assert.ok(p && !p.locked)
    assert.equal(p.messages, count)
    const { state } = await measure({ ...base, action: 'restore', token: p.token })
    assert.notEqual(state.person, person)
    assert.equal(state.bond.conversations, count * 0.4)
    assert.equal(
      s.all<{ n: number }>(
        'SELECT count(*) n FROM lines l JOIN rooms r ON r.id=l.room WHERE person=?',
        state.person,
      )[0].n,
      count,
    )
    s.select(person, '陪伴', room)
    s.run('DELETE FROM people WHERE id=?', state.person)
    e.state()
  }
  assert.deepEqual(s.all('PRAGMA foreign_key_check'), [])
  assert.equal(s.all<{ integrity_check: string }>('PRAGMA integrity_check')[0].integrity_check, 'ok')
  if (verify) await verifyElectron()
  console.log(
    JSON.stringify(
      {
        count,
        repeats,
        bytes: statSync(path).size,
        sqlite: process.versions.sqlite,
        node: process.version,
        cpu: cpus()[0]?.model,
        samples,
      },
      null,
      2,
    ),
  )
} finally {
  e.close()
  rmSync(dir, { recursive: true, force: true })
}

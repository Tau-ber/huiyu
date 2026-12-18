import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Vault } from '../src/main/vault'

// An opaque-handle fake exercises vault behavior without touching any OS keychain.
function fixture(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'su7-vault-'))
  t.after(() => rmSync(directory, { force: true, recursive: true }))
  const folder = join(directory, 'credentials')
  const values = new Map<string, string>()
  const storage = {
    available: true,
    decryptions: 0,
    isEncryptionAvailable: () => storage.available,
    getSelectedStorageBackend: () => 'gnome_libsecret' as const,
    encryptString: (text: string) => {
      const token = randomUUID()
      values.set(token, text)
      return Buffer.from(token)
    },
    decryptString: (data: Buffer) => {
      storage.decryptions++
      const text = values.get(data.toString())
      if (!text) throw new Error('unavailable')
      return text
    },
  }
  return { storage, folder, fresh: () => new Vault(directory, storage) }
}

const url = 'https://service.test/v1'
const other = 'https://service.test/other'

test('服务分别加密，重启后按准确地址取用，列出配置不触发解密', (t) => {
  const { folder, fresh, storage } = fixture(t)
  const vault = fresh()
  const key = randomUUID(),
    second = randomUUID()
  vault.set('a', url, key)
  vault.set('b', url, second)
  const files = readdirSync(folder)
  assert.equal(files.length, 2)
  for (const file of files) {
    const raw = readFileSync(join(folder, file), 'utf8')
    assert.ok(!raw.includes(key) && !raw.includes(second) && !raw.includes(url))
  }
  const next = fresh()
  assert.equal(next.status('a', url), 'saved')
  assert.equal(next.status('a', other), 'unavailable')
  assert.equal(next.get('a', other), undefined)
  assert.equal(storage.decryptions, 0)
  assert.ok(next.get('a', url + '/') === key)
  assert.ok(next.get('b', url) === second)
  next.remove('a')
  assert.equal(fresh().status('a', url), 'none')
  assert.ok(fresh().get('b', url) === second)
  next.set('b', url, '')
  assert.deepEqual(readdirSync(folder), [])
})

test('系统不可用时仅本次持有，密钥替换失败后旧密钥不复活', (t) => {
  const { storage, fresh, folder } = fixture(t)
  storage.available = false
  const vault = fresh()
  const key = randomUUID()
  vault.set('a', url, key)
  assert.equal(vault.status('a', url), 'session')
  assert.ok(vault.get('a', url) === key)
  assert.equal(vault.get('a', other), undefined)
  assert.equal(existsSync(folder), false)
  assert.equal(fresh().get('a', url), undefined)
  storage.available = true
  vault.set('a', url, randomUUID())
  assert.equal(vault.status('a', url), 'saved')
  storage.encryptString = () => {
    throw new Error('access denied')
  }
  vault.set('a', other, key)
  assert.ok(vault.get('a', other) === key)
  assert.equal(vault.get('a', url), undefined)
  assert.equal(fresh().get('a', url), undefined)
  assert.equal(fresh().get('a', other), undefined)
  assert.deepEqual(readdirSync(folder), [])
})

test('解密不可用或密文被调包时失败，不把系统错误传向调用者', (t) => {
  const { folder, storage, fresh } = fixture(t)
  const vault = fresh()
  const key = randomUUID()
  vault.set('a', url, key)
  storage.available = false
  assert.throws(() => vault.get('a', url), /解锁/)
  assert.equal(vault.status('a', url), 'unavailable')
  storage.available = true
  assert.ok(vault.get('a', url) === key)
  assert.equal(vault.status('a', url), 'saved')
  const fileA = readdirSync(folder)[0]
  vault.set('b', url, randomUUID())
  const fileB = readdirSync(folder).find((name) => name !== fileA)!
  const first = JSON.parse(readFileSync(join(folder, fileA), 'utf8'))
  first.cipher = JSON.parse(readFileSync(join(folder, fileB), 'utf8')).cipher
  writeFileSync(join(folder, fileA), JSON.stringify(first))
  assert.throws(() => vault.get('a', url), /解锁/)
  storage.decryptString = () => {
    throw new Error(key)
  }
  assert.throws(
    () => vault.get('b', url),
    (err: Error) => !err.message.includes(key),
  )
})

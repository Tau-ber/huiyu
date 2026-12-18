import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { SafeStorage } from 'electron'
import { validateBaseUrl, validateKey } from './transport'

type Storage = Pick<
  SafeStorage,
  'isEncryptionAvailable' | 'encryptString' | 'decryptString' | 'getSelectedStorageBackend'
>
type Status = 'session' | 'saved' | 'none' | 'unavailable'
interface Credential {
  scope: string
  key: string
}

const digest = (...parts: string[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex')
const scopeFor = (id: string, baseUrl: string) => digest(id, validateBaseUrl(baseUrl))

// Files contain only a scope hash and OS-encrypted bytes. The scope is also
// inside the ciphertext, preventing a renamed file from moving a key to a new URL.
export class Vault {
  private readonly folder: string
  private readonly storage: Storage
  private readonly session = new Map<string, Credential>()
  private readonly unreadable = new Set<string>()

  constructor(directory: string, storage: Storage) {
    this.folder = join(directory, 'credentials')
    this.storage = storage
  }

  private file(id: string) {
    return join(this.folder, digest(id) + '.json')
  }

  private canEncrypt() {
    return (
      this.storage.isEncryptionAvailable() &&
      (process.platform !== 'linux' || this.storage.getSelectedStorageBackend() !== 'basic_text')
    )
  }

  private read(id: string) {
    const raw = JSON.parse(readFileSync(this.file(id), 'utf8'))
    if (raw.version !== 1 || typeof raw.scope !== 'string' || typeof raw.cipher !== 'string' || !raw.cipher)
      throw new Error('凭据格式无效。')
    return raw as { scope: string; cipher: string }
  }

  // Listing services must not trigger a keychain unlock dialog.
  status(id: string, baseUrl: string): Status {
    const saved = this.session.get(id)
    if (!saved && !existsSync(this.file(id))) return 'none'
    try {
      const scope = scopeFor(id, baseUrl)
      if (saved) return saved.scope === scope ? 'session' : 'unavailable'
      return !this.unreadable.has(id) && this.read(id).scope === scope ? 'saved' : 'unavailable'
    } catch {
      return 'unavailable'
    }
  }

  get(id: string, baseUrl: string): string | undefined {
    const saved = this.session.get(id)
    if (!saved && !existsSync(this.file(id))) return undefined
    const scope = scopeFor(id, baseUrl)
    if (saved) return saved.scope === scope ? saved.key : undefined
    try {
      const record = this.read(id)
      if (record.scope !== scope) return undefined
      if (this.canEncrypt()) {
        const data = JSON.parse(this.storage.decryptString(Buffer.from(record.cipher, 'base64')))
        if (data.scope === scope && typeof data.key === 'string' && data.key) {
          this.unreadable.delete(id)
          return validateKey(data.key)
        }
      }
    } catch {
      /* Don't expose system errors or decrypted text. */
    }
    this.unreadable.add(id)
    throw new Error('无法读取系统保护的密钥，请解锁系统凭据或重新填写密钥。')
  }

  set(id: string, baseUrl: string, raw: string): void {
    const key = validateKey(raw)
    if (!key) return this.remove(id)
    const scope = scopeFor(id, baseUrl)
    const file = this.file(id)
    const temporary = file + '.' + randomUUID() + '.tmp'
    try {
      if (this.canEncrypt()) {
        const cipher = this.storage.encryptString(JSON.stringify({ scope, key })).toString('base64')
        if (!cipher) throw new Error()
        mkdirSync(this.folder, { recursive: true, mode: 0o700 })
        writeFileSync(temporary, JSON.stringify({ version: 1, scope, cipher }), { mode: 0o600, flag: 'wx' })
        renameSync(temporary, file)
        this.unreadable.delete(id)
        this.session.delete(id)
        return
      }
    } catch {
      try {
        rmSync(temporary, { force: true })
      } catch {
        /* Only encrypted bytes. */
      }
    }
    // A failed update must not revive a previous credential on restart.
    this.remove(id)
    this.session.set(id, { scope, key })
  }

  remove(id: string): void {
    try {
      rmSync(this.file(id), { force: true })
    } catch {
      throw new Error('无法删除旧凭据，请检查本地文件权限。')
    }
    this.unreadable.delete(id)
    this.session.delete(id)
  }
}

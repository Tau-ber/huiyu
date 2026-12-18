import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto'
import { validArchivePassword } from '../shared/archive'

// Version 1 fixes every parameter. No field in a file controls scrypt or cipher costs.
const magic = Buffer.from('SU7LOCK\x01', 'ascii')
const saltSize = 16,
  ivSize = 12,
  tagSize = 16
const headerSize = magic.length + saltSize + ivSize
const offset = headerSize + tagSize
export const maxBackup = 64 * 1024 * 1024
export const maxLocked = maxBackup + offset

export function isLocked(data: Buffer) {
  return data.length > offset && data.length <= maxLocked && data.subarray(0, magic.length).equals(magic)
}

async function keyFor(password: string, salt: Buffer) {
  if (!validArchivePassword(password)) throw new Error('无效的备份密码。')
  const input = Buffer.from(password, 'utf8')
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      scrypt(input, salt, 32, { N: 2 ** 17, r: 8, p: 1, maxmem: 160 * 1024 * 1024 }, (e, derived) => {
        if (e) reject(e)
        else resolve(derived)
      })
    })
  } finally {
    input.fill(0)
  }
}

export async function lockArchive(json: string, password: string) {
  if (!json || Buffer.byteLength(json) > maxBackup) throw new Error('备份大小无效。')
  const salt = randomBytes(saltSize)
  const iv = randomBytes(ivSize)
  const header = Buffer.concat([magic, salt, iv])
  const key = await keyFor(password, salt)
  try {
    const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: tagSize })
    cipher.setAAD(header)
    const bytes = cipher.update(json, 'utf8')
    const tail = cipher.final()
    return Buffer.concat([header, cipher.getAuthTag(), bytes, tail])
  } finally {
    key.fill(0)
  }
}

export async function unlockArchive(data: Buffer, password: string): Promise<unknown> {
  if (!isLocked(data)) throw new Error('加密备份格式无效。')
  const salt = data.subarray(magic.length, magic.length + saltSize)
  const iv = data.subarray(headerSize - ivSize, headerSize)
  const key = await keyFor(password, salt)
  let clear: Buffer | undefined
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: tagSize })
    decipher.setAAD(data.subarray(0, headerSize))
    decipher.setAuthTag(data.subarray(headerSize, offset))
    clear = decipher.update(data.subarray(offset))
    // GCM emits all bytes in update. Never decode or parse unverified plaintext.
    if (decipher.final().length !== 0) throw Error()
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(clear))
  } catch {
    throw new Error('密码不正确或备份已损坏。')
  } finally {
    key.fill(0)
    clear?.fill(0)
  }
}

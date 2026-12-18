import { randomUUID } from 'node:crypto'
import { open, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'

// Limit the read on the actual file descriptor, including a check for a file
// growing while it is being read. Never parse a truncated prefix.
export async function readBounded(path: string, limit: number, invalid: Error) {
  const file = await open(path, 'r')
  try {
    const stat = await file.stat()
    if (!stat.isFile() || stat.size < 1 || stat.size > limit) throw invalid
    const bytes = Buffer.alloc(stat.size)
    let total = 0
    while (total < bytes.length) {
      const { bytesRead } = await file.read(bytes, total, bytes.length - total)
      if (!bytesRead) throw invalid
      total += bytesRead
    }
    if ((await file.read(Buffer.alloc(1), 0, 1)).bytesRead) throw invalid
    return bytes
  } finally {
    await file.close()
  }
}

export async function saveAtomic(path: string, data: string | Uint8Array, beforePublish?: () => void) {
  const tmp = join(dirname(path), '.su7-' + randomUUID() + '.tmp')
  const file = await open(tmp, 'wx', 0o600)
  try {
    try {
      await file.writeFile(data)
      await file.sync()
    } finally {
      await file.close()
    }
    beforePublish?.()
    await rename(tmp, path)
  } finally {
    await rm(tmp, { force: true })
  }
}

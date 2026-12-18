// Launch the same temporary profile on either the development build or the
// current package. All platform and activation isolation stays in one host.
import { binaryFor } from './artifacts.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { electron } from './quiet-electron.mjs'

const root = resolve(import.meta.dirname, '..')
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const packaged = process.argv[2] === '--packaged'
assert.equal(process.argv.length, packaged ? 3 : 2, '仅支持可选参数 --packaged')
if (packaged) assert.ok(['darwin', 'win32'].includes(process.platform))
const executablePath = packaged ? join(root, 'release', version, binaryFor(version)) : undefined

export async function launchProfile(dir) {
  const app = await electron.launch({
    executablePath,
    cwd: root,
    args: [...(packaged ? [] : ['.']), '--user-data-dir=' + dir],
    env: { ...process.env, SU7_TEST_DIR: dir },
    timeout: 15000,
  })
  try {
    assert.deepEqual(
      await app.evaluate(({ app }) => [app.getPath('userData'), app.isPackaged, app.getVersion()]),
      [dir, packaged, version],
    )
    return app
  } catch (error) {
    await app.close().catch(() => {})
    throw error
  }
}

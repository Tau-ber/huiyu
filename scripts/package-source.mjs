// Deliberately stage only maintainable project files. Never archive the workspace root.
import { directories, files, localOnly, sourceFile } from './source-files.mjs'
import { archiveName } from './artifacts.ts'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
const root = resolve(import.meta.dirname, '..')
const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
assert.match(version, /^\d+\.\d+\.\d+$/)
const out = join(root, 'release', version)
await mkdir(out, { recursive: true })
await mkdir(join(root, '.tmp'), { recursive: true })
const temp = await mkdtemp(join(root, '.tmp', 'source-pack-'))
const stage = join(temp, 'source')
const name = archiveName(version, 'source')
const zip = join(temp, name)
async function stageItem(key) {
  const from = join(root, key)
  // Git doesn't track an empty public directory. Still create it in the
  // source distribution so a clean clone and a local checkout package alike.
  if (key === 'public' && !(await readdir(root)).includes(key)) {
    await mkdir(join(stage, key))
    return
  }
  const info = await lstat(from)
  assert(!info.isSymbolicLink(), '链接不进入源码包 ' + key)
  if (info.isDirectory()) {
    await mkdir(join(stage, key), { recursive: true })
    for (const child of await readdir(from)) {
      if (localOnly(key, child)) continue
      assert(!child.startsWith('.'), '请核对隐藏文件 ' + key + '/' + child)
      await stageItem(key + '/' + child)
    }
  } else {
    assert(info.isFile() && sourceFile(key), '请核对源码包意外内容 ' + key)
    await copyFile(from, join(stage, key))
  }
}
try {
  const items = [...files, ...directories]
  await mkdir(stage)
  for (const key of items) await stageItem(key)
  const win = process.platform === 'win32'
  execFileSync(
    win ? 'tar.exe' : 'zip',
    win ? ['-a', '-cf', zip, ...items] : ['-q', '-X', '-r', zip, ...items],
    { cwd: stage },
  )
  execFileSync(win ? 'tar.exe' : 'unzip', win ? ['-xOf', zip] : ['-tq', zip], { stdio: 'ignore' })
  const line =
    createHash('sha256')
      .update(await readFile(zip))
      .digest('hex') +
    '  ' +
    name
  await writeFile(zip + '.sha256', line + '\n')
  await rename(zip, join(out, name))
  await rename(zip + '.sha256', join(out, name + '.sha256'))
  console.log(line)
} finally {
  await rm(temp, { recursive: true, force: true })
}

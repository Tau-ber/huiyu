// Build only in a new export. Never run the overwriting packager in the checkout.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { archiveName } from './artifacts.ts'
import { samples } from './trial-samples.mjs'
import assert from 'node:assert/strict'

assert.ok(process.platform === 'darwin' && process.arch === 'arm64' && process.argv.length === 2)
const root = realpathSync(resolve(import.meta.dirname, '..'))
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
assert.equal(git('rev-parse', '--show-toplevel'), root)
assert.equal(git('status', '--porcelain'), '', '请先保留未提交的工作，试用只使用干净的 HEAD')
const head = git('rev-parse', 'HEAD')
assert.match(head, /^[a-f0-9]{40}$/)
const id = head.slice(0, 12)
function directory(parent, name) {
  const path = join(parent, name)
  if (!lstatSync(path, { throwIfNoEntry: false })) mkdirSync(path, { mode: 0o700 })
  assert.ok(lstatSync(path).isDirectory(), '不使用目录链接')
  return path
}
const parent = directory(directory(root, 'release'), '团队验收')
const output = join(parent, '本机试用-' + id)
assert.ok(!lstatSync(output, { throwIfNoEntry: false }), '该提交已有试用目录，请复用或先检查，不会覆盖')
const work = mkdtempSync(join(directory(root, '.tmp'), 'trial-build-'))
const run = (cmd, args) => execFileSync(cmd, args, { cwd: work, stdio: 'inherit' })
const hash = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
try {
  const tar = join(work, 'src.tar')
  git('archive', '--format=tar', '--output=' + tar, head)
  run('/usr/bin/tar', ['-xf', tar])
  symlinkSync(join(root, 'node_modules'), join(work, 'node_modules'), 'dir')
  writeFileSync(
    join(work, 'src/shared/trial-id.ts'),
    'export const trialId: string = ' + JSON.stringify(id) + '\n',
  )
  run('npm', ['run', 'build'])
  run(process.execPath, ['scripts/package.mjs', 'mac'])
  run(process.execPath, ['scripts/verify-bundles.mjs', 'mac'])
  const { version } = JSON.parse(readFileSync(join(work, 'package.json'), 'utf8'))
  const bundle = join(work, 'release', version)
  const kit = directory(work, 'kit')
  const zip = join(kit, 'Huiyu-Trial-' + id + '.zip')
  copyFileSync(join(bundle, archiveName(version, 'darwin-arm64')), zip)
  run('/usr/bin/ditto', ['-x', '-k', zip, kit])
  const app = join(kit, '洄语试用.app')
  renameSync(join(kit, 'Huiyu.app'), app)
  run('/usr/bin/codesign', ['--verify', '--deep', '--strict', app])
  const asar = 'Contents/Resources/app.asar'
  assert.equal(hash(join(app, asar)), hash(join(bundle, 'Huiyu-darwin-arm64', 'Huiyu.app', asar)))
  const notes = directory(kit, '合成笔记')
  for (const [name, body] of samples) writeFileSync(join(notes, name), body)
  copyFileSync(join(work, 'docs/TRIAL.md'), join(kit, '从这里开始.txt'))
  writeFileSync(join(kit, 'commit.txt'), head + '\n')
  const record = { gitCommit: head, trialId: id, asarSha256: hash(join(app, asar)), zipSha256: hash(zip) }
  writeFileSync(join(kit, 'build.json'), JSON.stringify(record, null, 2) + '\n')
  const files = [
    'Huiyu-Trial-' + id + '.zip',
    '洄语试用.app/' + asar,
    '从这里开始.txt',
    'commit.txt',
    'build.json',
    ...samples.map(([file]) => '合成笔记/' + file),
  ]
  const sums = files.map((file) => hash(join(kit, file)) + '  ' + file).join('\n') + '\n'
  writeFileSync(join(kit, 'SHA256SUMS.txt'), sums)
  assert.equal(git('rev-parse', 'HEAD'), head)
  mkdirSync(output, { mode: 0o700 })
  renameSync(kit, join(output, '试用'))
  console.log('本机试用', head, '\n' + sums)
} finally {
  rmSync(work, { recursive: true, force: true })
}

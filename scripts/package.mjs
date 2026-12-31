import { archiveName, productFor } from './artifacts.ts'
import { bundleId } from '../src/shared/brand.ts'
import {
  checkProjectNotices,
  checkRuntimeNotices,
  frontendNotices,
  projectNotices,
  runtimeFiles,
} from './notices.ts'
import { packager } from '@electron/packager'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, createReadStream, readFileSync } from 'node:fs'
import { access, copyFile, cp, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')

const requested = process.argv[2] ?? { darwin: 'mac', win32: 'win' }[process.platform]
if (!['mac', 'win', 'all'].includes(requested) || process.argv.length > 3) {
  throw new Error('用法：npm run package -- mac|win|all')
}
if (requested !== 'win' && process.platform !== 'darwin') {
  throw new Error('请在 macOS 打包和签名 Mac 应用。Windows 上请使用 npm run package -- win。')
}

const readJSON = async (file) => JSON.parse(await readFile(join(root, file), 'utf8'))
const { name, productName, version, main, devDependencies } = await readJSON('package.json')
if (productName !== productFor(version)) throw Error('请核对客户端名称和版本。')
const out = join(root, 'release', version)
const { version: electronVersion } = await readJSON('node_modules/electron/package.json')
if (electronVersion !== devDependencies.electron) throw new Error('Electron 版本不符，请运行 npm ci。')
const checksums = await readJSON('node_modules/electron/checksums.json')
// @electron/get gives an explicit ELECTRON_MIRROR precedence over this fallback.
const mirrorOptions = process.env.npm_config_registry?.startsWith('https://registry.npmmirror.com')
  ? { mirror: 'https://cdn.npmmirror.com/binaries/electron/' }
  : {}
const run = (cmd, args) => execFileSync(cmd, args, { stdio: 'inherit', cwd: out })

async function build(dir, platform, arch) {
  const mac = platform === 'darwin'
  const icon = join(root, 'build', mac ? 'icon.icns' : 'icon.ico')
  const [folder] = await packager({
    dir,
    out,
    platform,
    arch,
    electronVersion,
    download: { checksums, mirrorOptions },
    name: productName,
    appBundleId: bundleId,
    appVersion: version,
    win32metadata: { CompanyName: productName },
    icon: existsSync(icon) ? icon : undefined,
    tmpdir: resolve(dir, '..'),
    overwrite: true,
    asar: true,
    prune: false,
  })
  if (!folder) throw new Error(`未生成 ${platform} 应用。`)
  const app = mac ? join(folder, productName + '.app') : folder
  // ditto archives only the signed .app. Install the original notices before signing.
  if (mac) {
    for (const file of runtimeFiles)
      await copyFile(join(folder, file), join(app, 'Contents', 'Resources', file))
  }
  for (const [source, relative] of projectNotices(mac))
    await copyFile(join(root, source), join(app, relative))
  checkProjectNotices(mac, (relative) => readFileSync(join(app, relative)))
  checkRuntimeNotices(mac, (file) =>
    createHash('sha256')
      .update(readFileSync(join(app, file)))
      .digest('hex'),
  )
  const archive = join(out, archiveName(version, platform + '-' + arch))
  await rm(archive, { force: true })
  await rm(archive + '.sha256', { force: true })
  if (mac) {
    run('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', '--timestamp=none', app])
    run('/usr/bin/codesign', ['--verify', '--deep', '--strict', app])
    // Package the signed bundle without the build Mac's AppleDouble sidecars.
    run('/usr/bin/ditto', ['-c', '-k', '--norsrc', '--keepParent', app, archive])
  } else {
    await access(join(folder, productName + '.exe'))
    if (process.platform === 'win32') {
      run('tar.exe', ['-a', '-cf', archive, basename(folder)])
    } else {
      run('zip', ['-q', '-X', '-r', archive, basename(folder)])
    }
  }
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(archive)) hash.update(chunk)
  const line = `${hash.digest('hex')}  ${basename(archive)}`
  await writeFile(archive + '.sha256', line + '\n')
  console.log(line)
}

// Only bundled code, UI assets and the minimum package metadata reach app.asar.
await mkdir(join(root, '.tmp'), { recursive: true })
await mkdir(out, { recursive: true })
const tmp = await mkdtemp(join(root, '.tmp', 'package-'))
const stage = join(tmp, 'app')
try {
  await mkdir(stage)
  await writeFile(join(stage, 'package.json'), JSON.stringify({ name, productName, version, main }))
  await cp(join(root, 'dist'), join(stage, 'dist'), {
    recursive: true,
    async filter(file) {
      if (basename(file).startsWith('.')) return false
      const stat = await lstat(file)
      if (stat.isFile() && basename(file) === 'THIRD_PARTY_NOTICES.md') return true
      if (stat.isDirectory()) return basename(file) !== 'node_modules'
      if (stat.isFile() && /\.(?:html|c?js|css|svg|webp|png|jpe?g|woff2?|avif|ico)$/i.test(file))
        return true
      throw new Error(`构建目录中有意外文件，请检查 ${file}`)
    },
  })
  for (const file of [main, 'dist/index.html', 'dist/preload.cjs']) await access(join(stage, file))
  frontendNotices(await readFile(join(stage, 'dist', 'THIRD_PARTY_NOTICES.md'), 'utf8'))
  if (requested !== 'win') await build(stage, 'darwin', 'arm64')
  if (requested !== 'mac') await build(stage, 'win32', 'x64')
} finally {
  await rm(tmp, { recursive: true, force: true })
}

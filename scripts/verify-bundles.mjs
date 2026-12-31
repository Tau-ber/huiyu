// Read-only checks for already built releases. No app launch, extraction to disk or network.
import { archiveName, productFor } from './artifacts.ts'
import { bundleId } from '../src/shared/brand.ts'
import { checkProjectNotices, checkRuntimeNotices, frontendNotices } from './notices.ts'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createReadStream, existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join, posix, resolve } from 'node:path'
import { extractFile, getRawHeader, listPackage, statFile } from '@electron/asar'

const root = resolve(import.meta.dirname, '..')
const project = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const { name, main } = project
const [target = 'auto', snapshot] = process.argv.slice(2)
assert.ok(
  ['auto', 'mac', 'win', 'all'].includes(target) &&
    process.argv.length <= 4 &&
    (!snapshot || /^--snapshot=\d+\.\d+\.\d+$/.test(snapshot)),
  '用法 node scripts/verify-bundles.mjs [auto|mac|win|all] [--snapshot=0.2.0]',
)
const version = snapshot?.slice('--snapshot='.length) || project.version
assert.match(version, /^\d+\.\d+\.\d+$/)
const productName = productFor(version)
if (!snapshot) assert.equal(project.productName, productName)
const release = join(root, 'release', version === '0.1.0' ? '' : version)
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const file = (...path) => readFileSync(join(...path))
const unix = (path) => path.replaceAll('\\', '/')
const asarHashes = []
const png = Buffer.from('89504e470d0a1a0a', 'hex')

function files(folder, prefix = '') {
  const result = []
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (entry.name === '.DS_Store') continue
    const name = prefix + entry.name
    if (entry.isDirectory()) result.push(...files(join(folder, entry.name), name + '/'))
    else result.push(name)
  }
  return result.sort()
}

function checkAsar(path) {
  assert.ok(lstatSync(path).isFile() && !existsSync(path + '.unpacked'), '预期单一 app.asar')
  const contents = new Map()
  const spans = []
  for (const raw of listPackage(path)) {
    const key = unix(raw).replace(/^\//, '')
    assert.ok(!key.split('/').some((p) => !p || p.startsWith('.')), '发现异常路径 ' + key)
    // @electron/asar walks subdirectories using the host's path separator.
    const filename = join(key)
    const info = statFile(path, filename, false)
    assert.ok(!info.link && !info.unpacked, '归档中存在链接或外置文件 ' + key)
    if (info.files) {
      assert.ok(key === 'dist' || key === 'dist/assets', '归档目录超出范围 ' + key)
      continue
    }
    assert.match(
      key,
      /^(?:package\.json|dist\/(?:index\.html|main\.cjs|archive-worker\.cjs|preload\.cjs|THIRD_PARTY_NOTICES\.md|icon\.(?:png|ico|svg)|assets\/[\w.-]+-[\w-]{8,}\.(?:js|css|svg|webp|png|jpe?g|woff2?|avif|ico)))$/,
      '非发布文件 ' + key,
    )
    const bytes = extractFile(path, filename)
    if (/\.(?:c?js|json|html)$/.test(key)) {
      assert.ok(
        ![
          'quiet-main.cjs',
          'quiet-electron.mjs',
          'SU7_FIXTURE_KEY',
          'SU7_IMAGE_CHECK',
          'su7TestCopy',
          'local.su7.companion.quiet',
        ].some((token) => bytes.includes(token)),
        '成品包含后台测试入口或替代接口 ' + key,
      )
    }
    assert.ok(bytes.length > 0 && bytes.length === info.size, '长度异常 ' + key)
    assert.equal(info.integrity?.algorithm, 'SHA256')
    assert.equal(info.integrity.hash, sha(bytes), '内部校验失败 ' + key)
    if (key.endsWith('.png')) assert.ok(bytes.subarray(0, 8).equals(png), 'PNG 格式不正确 ' + key)
    spans.push({ offset: Number(info.offset), size: info.size })
    contents.set(key, bytes)
  }
  let size = 0
  for (const span of spans.sort((a, b) => a.offset - b.offset)) {
    assert.equal(span.offset, size, 'ASAR 字节范围不连续')
    size += span.size
  }
  assert.equal(8 + getRawHeader(path).headerSize + size, lstatSync(path).size, 'ASAR 末尾有多余数据')
  for (const item of [
    'package.json',
    main,
    'dist/preload.cjs',
    'dist/index.html',
    'dist/THIRD_PARTY_NOTICES.md',
  ]) {
    assert.ok(contents.has(item), '缺少 ' + item)
  }
  assert.deepEqual(JSON.parse(contents.get('package.json').toString()), {
    name,
    productName,
    version,
    main,
  })
  if (!snapshot) {
    frontendNotices(contents.get('dist/THIRD_PARTY_NOTICES.md').toString())
    const expected = ['package.json', ...files(join(root, 'dist'), 'dist/')]
    assert.deepEqual(
      [...contents.keys()].sort(),
      expected.sort(),
      '发行内容应等于本次构建的 dist 加最小包描述',
    )
    for (const key of expected)
      if (key !== 'package.json') {
        assert.ok(lstatSync(join(root, key)).isFile(), '构建目录内存在链接 ' + key)
        assert.equal(sha(contents.get(key)), sha(file(root, key)), '包内版本与本地构建不同 ' + key)
      }
  }
  // Check relative entry points even if a missing file was absent from dist as well.
  const referenced = new Set()
  function scan(key) {
    if (referenced.has(key)) return
    referenced.add(key)
    const text = contents.get(key).toString()
    const paths = []
    if (key.endsWith('.html')) {
      for (const m of text.matchAll(/\b(?:src|href)=["']([^"']+)["']/g)) paths.push(m[1])
      assert.ok(
        paths.some((p) => p.endsWith('.js')) && paths.some((p) => p.endsWith('.css')),
        '缺少界面脚本或样式入口',
      )
    } else if (key.endsWith('.js')) {
      for (const m of text.matchAll(/\bimport\(\s*["'`](\.\.?\/[^"'`]+)["'`]\s*\)/g)) paths.push(m[1])
      // Vite preloads the CSS of a lazy module via numbered entries in
      // __vite__mapDeps. Only follow indices referenced by an import call.
      const map = /const __vite__mapDeps=[^;\n]*?\.f=(\[[^\]\n]*\])/.exec(text)
      const deps = map ? JSON.parse(map[1]) : []
      for (const use of text.matchAll(/__vite__mapDeps\(\[([0-9, ]+)\]\)/g)) {
        for (const index of use[1].split(',')) {
          const path = deps[Number(index)]
          assert.ok(
            typeof path === 'string' && /^\.\/[\w.-]+\.(?:css|js)$/.test(path),
            '动态模块依赖索引或路径无效',
          )
          paths.push(path)
        }
      }
    } else if (key.endsWith('.css')) {
      for (const m of text.matchAll(/url\(\s*["']?([^"')\s]+)["']?\s*\)/g)) paths.push(m[1])
    } else if (key.endsWith('.cjs')) {
      for (const m of text.matchAll(/__dirname,\s*["'`]([^"'`]+\.(?:png|ico|html|cjs))["'`]/g))
        paths.push(m[1])
    }
    for (const ref of paths) {
      if (ref.startsWith('data:') || ref.startsWith('#')) continue
      assert.ok(!ref.startsWith('/') && !ref.includes(':'), '非相对资源地址 ' + ref)
      const target = posix.join(posix.dirname(key), ref.split(/[?#]/)[0])
      assert.ok(contents.has(target), key + ' 引用的资源不存在 ' + target)
      scan(target)
    }
  }
  for (const key of [main, 'dist/preload.cjs', 'dist/index.html']) scan(key)
  if (!snapshot) assert.ok(referenced.has('dist/archive-worker.cjs'), '缺少大备份处理入口')
  for (const key of contents.keys())
    if (key.startsWith('dist/assets/') || key.startsWith('dist/icon.')) {
      assert.ok(referenced.has(key), '归档有未引用资源 ' + key)
    }
  const id = sha(readFileSync(path))
  asarHashes.push(id)
  console.log('app.asar', id, '·', contents.size, '个文件，版本', version)
}

async function checkZip(zip, folder, asarEntry, path, mac) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(zip)) hash.update(chunk)
  const name = unix(zip).split('/').at(-1)
  const hex = hash.digest('hex')
  assert.equal(
    file(zip + '.sha256')
      .toString()
      .trim(),
    hex + '  ' + name,
    'ZIP 摘要或文件名不匹配',
  )
  const windows = process.platform === 'win32'
  const run = (args, stdio = 'pipe') =>
    execFileSync(windows ? 'tar.exe' : 'unzip', args, { maxBuffer: 64 * 1024 * 1024, stdio })
  run([windows ? '-xOf' : '-tqq', zip], 'ignore')
  const listing = run([windows ? '-tf' : '-Z1', zip])
    .toString()
    .trimEnd()
    .split(/\r?\n/)
    .map(unix)
  const legacy = snapshot && /^0\.(?:\d|1\d|2[0-5])\./.test(version)
  const entries = listing.filter((n) => !n.endsWith('/') && !(legacy && posix.basename(n).startsWith('._')))
  assert.ok(
    listing.every((n) => !n.startsWith('/') && !n.split('/').includes('..') && !n.includes(':')),
    'ZIP 路径必须位于应用目录内',
  )
  const expected = files(folder).map((n) => posix.basename(unix(folder)) + '/' + n)
  assert.deepEqual(entries.sort(), expected.sort(), 'ZIP 文件清单与打包目录不一致')
  assert.ok(
    !entries.some(
      (n) =>
        (n.endsWith('.json') && posix.basename(n) !== 'vk_swiftshader_icd.json') ||
        /\.(?:(?:db|sqlite3?)(?:-(?:shm|wal|journal))?|env|log|gguf|pem|bak|map|jsonl|key|png|jpe?g|webp)$|(?:^|\/)(?:credentials|node_modules|\.tmp|\.git)(?:\/|$)/i.test(
          n,
        ),
    ),
    'ZIP 中存在开发资料或用户数据',
  )
  const archived = run([windows ? '-xOf' : '-p', zip, asarEntry])
  assert.equal(sha(archived), sha(file(path)), 'ZIP 内的应用与本地发布目录不一致')
  if (!snapshot) {
    checkProjectNotices(mac, (relative) => file(folder, relative))
    checkProjectNotices(mac, (relative) => {
      const entry = posix.basename(unix(folder)) + '/' + relative
      assert(entries.includes(entry), 'ZIP 缺少洄语许可文件 ' + entry)
      return run([windows ? '-xOf' : '-p', zip, entry])
    })
    checkRuntimeNotices(mac, (relative) => {
      const entry = posix.basename(unix(folder)) + '/' + relative
      assert(entries.includes(entry), 'ZIP 缺少运行时许可 ' + entry)
      return sha(run([windows ? '-xOf' : '-p', zip, entry]))
    })
    console.log('洄语许可、前端声明及两份运行时许可通过')
  }
  console.log('ZIP 完整性、清单与 SHA-256 通过', name, hex)
}

for (const kind of ['mac', 'win']) {
  if (!['auto', 'all', kind].includes(target)) continue
  const mac = kind === 'mac'
  const label = mac ? 'darwin-arm64' : 'win32-x64'
  const folder = join(release, productName + '-' + label)
  const zip = join(release, archiveName(version, label))
  if (target === 'auto' && ![folder, zip, zip + '.sha256'].some((p) => existsSync(p))) continue
  const app = mac ? join(folder, productName + '.app') : folder
  const relative = mac ? 'Contents/Resources/app.asar' : 'resources/app.asar'
  const path = join(app, relative)
  console.log('正在校验', label)
  checkAsar(path)
  await checkZip(zip, app, posix.basename(unix(app)) + '/' + relative, path, mac)
  if (mac && process.platform === 'darwin') {
    execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app])
    const plist = (key) =>
      execFileSync(
        '/usr/bin/plutil',
        ['-extract', key, 'raw', '-o', '-', join(app, 'Contents/Info.plist')],
        { encoding: 'utf8' },
      ).trim()
    assert.equal(plist('CFBundleShortVersionString'), version)
    if (!snapshot) {
      assert.equal(plist('CFBundleExecutable'), productName)
      assert.equal(plist('CFBundleDisplayName'), productName)
      assert.equal(plist('CFBundleIdentifier'), bundleId)
      const manifest = JSON.parse(
        execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', join(app, 'Contents/Info.plist')], {
          encoding: 'utf8',
        }),
      )
      assert.ok(!manifest.LSUIElement && !manifest.LSBackgroundOnly, '成品不能使用隐藏测试进程的启动策略')
      console.log('应用标识与普通窗口启动策略通过', bundleId)
    }
    const icon = plist('CFBundleIconFile')
    assert.equal(posix.basename(icon), icon)
    assert.equal(
      sha(file(app, 'Contents/Resources', icon)),
      sha(file(root, 'build/icon.icns')),
      'macOS 图标不同',
    )
    console.log('macOS 本地签名、版本与 ICNS 通过')
  }
  if (!mac) {
    const ico = file(root, 'build/icon.ico')
    const exe = file(folder, productName + '.exe')
    // VERSIONINFO's UTF-16 strings are DWORD-aligned, with optional extra NUL padding.
    for (const key of ['FileVersion', 'ProductVersion']) {
      assert.ok(
        ['\0', '\0\0'].some((sep) => exe.includes(Buffer.from(key + sep + version + '\0', 'utf16le'))),
        'Windows ' + key + ' 版本信息不符',
      )
    }
    const n = ico.readUInt16LE(4)
    assert.ok(n && ico.readUInt32LE(0) === 0x10000)
    for (let i = 0; i < n; i++) {
      const size = ico.readUInt32LE(14 + i * 16)
      const off = ico.readUInt32LE(18 + i * 16)
      assert.ok(
        size > 0 && off + size <= ico.length && exe.includes(ico.subarray(off, off + size)),
        'Windows 程序缺少应用图标尺寸 ' + i,
      )
    }
    console.log('Windows 版本与 ICO 全部图像数据通过，未执行 EXE')
  }
}
assert.ok(asarHashes.length, '未找到当前版本的构建产物')
assert.equal(new Set(asarHashes).size, 1, '两个平台的 app.asar 内容不同')
if (asarHashes.length === 2) console.log('通过 · macOS 和 Windows 的 app.asar 逐字节一致')

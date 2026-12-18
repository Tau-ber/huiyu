// Check the public source selection and local documentation without opening the app.
// The optional Git check compares the exact index with the reviewed project tree.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join, posix, resolve } from 'node:path'
import { directories, files, localOnly, sourceFile } from './source-files.mjs'

const root = resolve(import.meta.dirname, '..')
const staged = process.argv[2] === '--staged'
assert.equal(process.argv.length, staged ? 3 : 2, '用法 node scripts/verify-source.mjs [--staged]')
const entries = new Map()
const names = new Set()
const docs = []
const invalid = []
function collect(key) {
  const path = join(root, key)
  const st = lstatSync(path)
  assert(!st.isSymbolicLink(), '不支持目录或文件链接 ' + key)
  if (st.isDirectory()) {
    for (const child of readdirSync(path)) {
      if (!localOnly(key, child)) collect(key + '/' + child)
    }
    return
  }
  assert(st.isFile() && sourceFile(key), '未列入源码的文件 ' + key)
  const normalized = key.normalize('NFC').toLowerCase()
  assert(!names.has(normalized), '跨平台文件名冲突 ' + key)
  names.add(normalized)
  const content = readFileSync(path)
  const oid = createHash('sha1')
    .update('blob ' + content.length + '\0')
    .update(content)
    .digest('hex')
  entries.set(key, oid)
  if (/\.(?:png|ico|icns|woff2?|webp)$/.test(key)) return
  const text = content.toString('utf8')
  if (key.endsWith('.md')) docs.push([key, text])
  // Report only locations. Never send file contents to a remote scanner.
  const suspect =
    /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----|\b(?:gh[pousr]_[a-zA-Z0-9]{30,}|github_pat_[\w]{30,}|sk-(?:[\w]+-)?[\w-]{28,}|AKIA[A-Z0-9]{16}|npm_[a-zA-Z0-9]{30,})\b|(?:\/Users\/|\/home\/|[A-Z]:\\Users\\)[^\s/\\]+[/\\]|https?:\/\/[^\s/:@]+:[^\s@/]+@/u
  for (const [index, line] of text.split('\n').entries()) {
    // Known invalid credentials used to prove that URLs with userinfo are rejected.
    if (key === 'tests/transport.test.ts' && line.trim() === "'https://" + "a:b@test',") continue
    if (suspect.test(line)) invalid.push('请核对私密内容 ' + key + '#' + (index + 1))
  }
}
for (const key of [...files, ...directories]) {
  if (key !== 'public' || readdirSync(root).includes(key)) collect(key)
}
// Check section links against the plain ATX headings used in these guides.
// A repeated title gets the next available suffix, just like GitHub's anchors.
const headings = new Map()
for (const [key, text] of docs) {
  const ids = new Set()
  for (const [, title] of text
    .replace(/^```[^\n]*\n[\s\S]*?^```[ \t]*$/gm, '')
    .matchAll(/^#{1,6}[ \t]+(.+)$/gm)) {
    const base = title
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\p{M}_ -]/gu, '')
      .replaceAll(' ', '-')
    let id = base
    for (let n = 1; ids.has(id); n++) id = base + '-' + n
    ids.add(id)
  }
  headings.set(key, ids)
}
let links = 0
let sections = 0
for (const [key, text] of docs) {
  for (const [, href] of text.matchAll(/\]\(([^)\n]+)\)/g)) {
    if (/^https?:\/\//.test(href)) continue
    const target = decodeURIComponent(href.split(/[?#]/)[0])
    const file = target ? posix.normalize(posix.join(posix.dirname(key), target)) : key
    if (
      target.startsWith('/') ||
      !(
        entries.has(file) ||
        (file.endsWith('/') && [...entries.keys()].some((path) => path.startsWith(file)))
      )
    ) {
      invalid.push('本地链接不存在 ' + key + ' → ' + target.slice(0, 110))
    } else if (file.endsWith('.md') && href.includes('#')) {
      const fragment = decodeURIComponent(href.slice(href.indexOf('#') + 1))
      if (!headings.get(file)?.has(fragment))
        invalid.push('文档章节不存在 ' + key + ' → ' + href.slice(0, 110))
      sections++
    }
    links++
  }
}
if (staged) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' })
  assert.equal(git('rev-parse', '--show-prefix').trim(), '', '只能检查当前项目的独立仓库')
  const index = git('ls-files', '--stage', '-z').split('\0').filter(Boolean)
  assert.equal(index.length, entries.size, '暂存区文件数与独立源码目录不同')
  for (const row of index) {
    const match = /^100(?:644|755) ([0-9a-f]{40}) 0\t(.+)$/.exec(row)
    assert(match && entries.get(match[2]) === match[1], '暂存内容与核对文件不符 ' + row.split('\t').at(-1))
  }
}
if (invalid.length) {
  for (const issue of invalid) console.error(issue)
  process.exitCode = 1
} else
  console.log(
    '源码文件',
    entries.size,
    '文档',
    docs.length,
    '本地链接',
    links,
    '其中章节',
    sections,
    staged ? 'Git 暂存一致' : '检查通过',
  )

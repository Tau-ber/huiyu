// Mirror every development smoke scenario against the installed package,
// without running the build or interpreting arbitrary npm scripts in a shell.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'

const args = process.argv.slice(2)
const list = args.length === 1 && args[0] === '--list'
assert.ok(list || !args.length, '用法 npm run verify:smoke 或 npm run verify:smoke -- --list')
const root = resolve(import.meta.dirname, '..')
const { scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const [runtime, build, ...scenarios] = scripts.smoke.split(' && ')
assert.deepEqual([runtime, build], ['node scripts/runtime.mjs', 'npm run build'])
const entries = scenarios.map((line) => {
  const match = /^(node|tsx) scripts\/(smoke(?:-[a-z0-9-]+)?\.mjs)$/.exec(line)
  assert.ok(match, '无法识别测试命令 ' + line)
  const [, runner, file] = match
  return { runner, file }
})
assert.ok(entries.length > 0, '缺少交互测试')
assert.deepEqual(
  entries.map((s) => s.file).sort(),
  readdirSync(join(root, 'scripts'))
    .filter((s) => /^smoke.*\.mjs$/.test(s))
    .sort(),
  '发现未收录或重复的交互测试',
)
if (list) {
  for (const { file } of entries) console.log(file)
} else {
  const tsx = createRequire(import.meta.url).resolve('tsx/cli')
  for (const [i, { runner, file }] of entries.entries()) {
    const command = runner === 'tsx' ? [tsx] : []
    console.log('[' + (i + 1) + '/' + entries.length + '] ' + file)
    const child = spawnSync(process.execPath, [...command, join('scripts', file), '--packaged'], {
      cwd: root,
      stdio: 'inherit',
    })
    if (child.error) throw child.error
    if (child.status !== 0) {
      console.error('成品交互测试中止于 ' + file + '，' + (child.signal || '退出码 ' + child.status))
      process.exit(child.status ?? 1)
    }
  }
  console.log('已完成全部 ' + entries.length + ' 个成品交互脚本')
}

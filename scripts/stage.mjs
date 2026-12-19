// Run in the worktree being submitted. One stage = one exact branch tip and its reviewed delta.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  accessSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { prompt, reviewers, runDsh, withQwen } from './stage-review.mjs'

const remote = 'https://github.com/Tau-ber/huiyu.git'
const zero = '0'.repeat(40)
const seats = [
  ['00 总监与集成', 'main'],
  ['01 产品与交互', 'dept/ux'],
  ['02 角色记忆与模型', 'dept/memory'],
  ['03 社交平台接入', 'dept/social'],
  ['04 SU7 设备与输入', 'dept/device'],
  ['05 本地数据与迁移', 'dept/data'],
  ['06 质量与发布', 'dept/qa'],
]
const branches = new RegExp('^(?:' + seats.map(([, branch]) => branch).join('|') + ')$')
const sha = /^[a-f0-9]{40}$/
const iso = () => new Date().toISOString()
const digest = (s) => createHash('sha256').update(s).digest('hex')
const git = (...args) =>
  execFileSync('git', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }).trimEnd()
const common = () => git('rev-parse', '--path-format=absolute', '--git-common-dir')
const home = () => join(common(), 'huiyu')
const record = (branch, head) => join(home(), 'reviews', branch.replace('/', '-'), head + '.json')
function save(file, value) {
  mkdirSync(dirname(file), { mode: 0o700, recursive: true })
  const tmp = file + '.' + randomUUID()
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
  renameSync(tmp, file)
}
function checkRemote() {
  assert.equal(git('rev-parse', '--show-prefix'), '', '请在洄语工作树根目录运行')
  for (const kind of [[], ['--push']])
    assert.equal(git('remote', 'get-url', ...kind, '--all', 'origin'), remote, '请核对洄语远端')
}
function current() {
  checkRemote()
  const branch = git('branch', '--show-current')
  assert.match(branch, branches, '请使用 main 或分配的部门分支')
  const head = git('rev-parse', 'HEAD')
  assert.match(head, sha)
  assert(!git('status', '--porcelain'), '工作树有未提交内容')
  return { branch, head }
}

export function requireVotes(ticket, branch, head, old) {
  assert.match(branch, branches)
  assert.match(head, sha)
  assert.match(old, sha)
  assert.equal(ticket.branch, branch)
  assert.equal(ticket.head, head, '提交已变更')
  assert.equal(ticket.old, old, '远端基线已变更')
  assert.match(ticket.base, sha)
  assert.match(ticket.digest, /^[a-f0-9]{64}$/)
  assert(Array.isArray(ticket.checks) && ticket.checks.length > 0)
  const sessions = new Set()
  const ids = new Set()
  for (const [role, expected] of Object.entries(reviewers)) {
    const vote = ticket.votes[role]
    assert(vote, '缺少独立评审 ' + role)
    assert.equal(vote.provider, expected.provider)
    assert.equal(vote.model, expected.model)
    assert.equal(vote.digest, ticket.digest, '评审材料不同')
    assert.equal(vote.verdict, 'PASS', role + ' 有未解决意见')
    assert.match(vote.sessionId, /^session-[a-z0-9-]{8,80}$/i)
    assert.match(vote.review, /^[a-f0-9]{12}$/)
    assert(vote.evidence?.trim().length >= 4)
    sessions.add(vote.sessionId)
    ids.add(vote.review)
  }
  assert(sessions.size === 2 && ids.size === 2, '需要两次独立验收')
}
function ticketFor(branch, head) {
  const path = record(branch, head)
  assert(existsSync(path), '未找到本提交的双审记录，请先运行 review')
  return JSON.parse(readFileSync(path, 'utf8'))
}

export function parseUpdate(line, branch, head) {
  const fields = line.trim().split(/\s+/)
  assert.equal(fields.length, 4, '每次只提交当前窗口的一条分支')
  const [, local, destination, old] = fields
  assert.match(old, sha)
  assert.equal(destination, 'refs/heads/' + branch, '远端目标分支不匹配')
  assert.equal(local, head, '只能推送当前完整提交')
  return old
}
function hook() {
  const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'"
  const main = git('worktree', 'list', '--porcelain', '-z').split('\0')[0].slice('worktree '.length)
  const script = join(main, 'scripts', 'stage.mjs')
  assert(existsSync(script), '主工作树缺少验收入口')
  const path = join(common(), 'hooks', 'pre-push')
  return {
    path,
    body:
      '#!/bin/sh\n# Huiyu dual review\nexec ' +
      quote(process.execPath) +
      ' ' +
      quote(script) +
      ' guard "$@"\n',
  }
}
function ensureHook(install = false) {
  // Inspect the effective value across system, user, repository and worktree config.
  // Only exit status 1 (no value) is expected. Never write through a custom path.
  const setting = spawnSync('git', ['config', '--get', 'core.hooksPath'], { stdio: 'ignore' })
  assert.equal(setting.status, 1, '检测到自定义 core.hooksPath 或无法读取 Git 配置，保留原设置')
  const { path, body } = hook()
  assert.equal(
    realpathSync(dirname(git('rev-parse', '--path-format=absolute', '--git-path', 'hooks/pre-push'))),
    realpathSync(dirname(path)),
    '已有自定义 hooks 目录，请保留并核对',
  )
  if (install && !existsSync(path)) writeFileSync(path, body, { flag: 'wx', mode: 0o700 })
  assert(
    existsSync(path) && lstatSync(path).isFile() && readFileSync(path, 'utf8') === body,
    '未安装洄语 pre-push 或本机已有其他钩子，不会覆盖',
  )
  accessSync(path, constants.X_OK)
}

function check(name, bin, args) {
  const result = execFileSync(bin, args, {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, SU7_ARCHIVE_NATIVE: '0', NO_COLOR: '1' },
  })
  const counts = result.match(/(?:#|ℹ) (?:tests|pass|fail|skipped) \d+/g)
  const line = name + ' ✓' + (counts ? ' ' + counts.join(' ') : '')
  console.log(line)
  return line
}
function runChecks(branch, paths) {
  const passed = [
    check('工作树与源码清单一致', process.execPath, ['scripts/verify-source.mjs', '--staged']),
  ]
  passed.push(check('npm run check', 'npm', ['run', 'check']))
  const tests = paths.filter((p) => /^tests\/[\w.-]+\.test\.ts$/.test(p) && existsSync(p))
  if (branch === 'main' || !tests.length || paths.some((p) => !p.startsWith('tests/')))
    passed.push(check('npm test', 'npm', ['test']))
  else
    passed.push(
      check('tsx --test ' + tests.join(' '), join('node_modules', '.bin', 'tsx'), ['--test', ...tests]),
    )
  if (existsSync('scripts/stage.test.mjs'))
    passed.push(
      check('node --test scripts/stage.test.mjs', process.execPath, ['--test', 'scripts/stage.test.mjs']),
    )
  return passed
}

function snapshot(goal, context) {
  assert(goal?.trim() && goal.length <= 1200, '请给出本阶段的验收目标')
  const { branch, head } = current()
  const old = git('for-each-ref', '--format=%(objectname)', 'refs/remotes/origin/' + branch) || zero
  assert.notEqual(head, old, '当前提交已经同步')
  if (old !== zero) git('merge-base', '--is-ancestor', old, head)
  let base = branch === 'main' ? old : git('merge-base', 'origin/main', head)
  if (old !== zero && git('merge-base', old, base) === base) base = old
  assert(base !== zero && base !== head, '没有可单独送审的改动')
  if (old !== zero) git('merge-base', '--is-ancestor', old, base)
  git('diff', '--check', base, head)
  const paths = git('diff', '--name-only', base, head).split('\n')
  const delta = git('diff', '--no-ext-diff', '--no-textconv', '--no-color', '--unified=4', base, head)
  assert(!/^Binary files /m.test(delta), '二进制内容需要另附可检查的来源和验证材料')
  const extracts = context.map((part) => {
    const match = part.match(/^((?:src|tests|scripts|docs)\/[\w./-]+\.(?:mjs|ts|tsx|md)):(\d+)-(\d+)$/)
    assert(match && !match[1].includes('..'), '上下文使用 路径:起始行-末行')
    const [, name, start, end] = match
    const lines = git('show', head + ':' + name).split('\n')
    assert(+start > 0 && +start <= +end && +start <= lines.length, '上下文行号无效')
    return part + '\n' + lines.slice(+start - 1, +end).join('\n')
  })
  const checks = runChecks(branch, paths)
  const evidence = [
    '验收目标 ' + goal,
    '分支 ' + branch,
    '基线 ' + base,
    '提交 ' + head,
    '实测记录',
    ...checks,
    ...extracts,
    '完整改动',
    delta,
  ].join('\n')
  assert(Buffer.byteLength(evidence) < 64000, '超出本机评审预算，请按可独立验收的阶段拆分')
  assert(
    !/-----BEGIN [^-]*PRIVATE KEY-----|\b(?:gh[pousr]_[a-zA-Z0-9]{30,}|github_pat_[\w]{30,}|sk-[\w-]{28,})\b|(?:\/Users\/|\/home\/)[^/\s]+\/|https?:\/\/[^\s/:@]+:[^\s@/]+@/u.test(
      evidence,
    ),
    '请检查评审材料中的个人路径或凭据',
  )
  assert.deepEqual(current(), { branch, head })
  return {
    evidence,
    ticket: {
      branch,
      head,
      old,
      base,
      goal,
      context,
      checks,
      digest: digest(prompt(evidence, '000000000000')),
      votes: {},
    },
  }
}
function models() {
  const local = join(dirname(common()), '.tmp', 'team', 'models')
  return process.env.HUIYU_MODELS || (existsSync(local) ? local : join(homedir(), '.ollama', 'models'))
}
// A lock shared by all linked worktrees. SQLite releases the lock even on process exit.
export async function localSlot(file, task, timeout = 90 * 60_000) {
  const { DatabaseSync } = await import('node:sqlite')
  const lock = new DatabaseSync(file, { timeout })
  try {
    lock.exec('BEGIN IMMEDIATE')
    return await task()
  } finally {
    lock.close()
  }
}
async function review(goal, context) {
  const { evidence, ticket } = snapshot(goal, context)
  const { branch, head } = ticket
  const file = record(branch, head)
  if (existsSync(file)) {
    const previous = ticketFor(branch, head)
    if (previous.digest === ticket.digest && previous.old === ticket.old) ticket.votes = previous.votes
  }
  for (const role of ['deepseek', 'qwen']) {
    if (!ticket.votes[role]) {
      const challenge = randomUUID().replaceAll('-', '').slice(0, 12)
      const ask = (port) => runDsh(role, evidence, challenge, port)
      const vote =
        role === 'qwen'
          ? await localSlot(join(home(), 'qwen-slot.sqlite'), async () => {
              assert.deepEqual(current(), { branch, head })
              return withQwen(models(), ask)
            })
          : await ask()
      assert.deepEqual(current(), { branch, head })
      ticket.votes[role] = { ...vote, digest: ticket.digest, at: iso() }
      save(file, ticket)
    }
    const v = ticket.votes[role]
    console.log(v.model, v.verdict, v.evidence)
  }
  requireVotes(ticket, branch, head, ticket.old)
  console.log('双审通过，待推送', branch, head)
}

function network(...args) {
  const flags = ['-c', 'credential.interactive=false']
  const useGh = process.env.HUIYU_GH ?? git('config', '--local', '--get', '--default', '0', 'huiyu.useGh')
  if (useGh === '1')
    flags.push('-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential')
  return git(...flags, ...args)
}
function readBack(branch) {
  const ref = 'refs/heads/' + branch
  const row = network('ls-remote', '--refs', 'origin', ref)
  if (!row) return zero
  const [id, name] = row.split('\t')
  assert.equal(name, ref)
  assert.match(id, sha)
  return id
}
function board() {
  checkRemote()
  const refs = network('ls-remote', '--heads', 'origin').split('\n')
  const main = git('rev-parse', 'refs/heads/main')
  for (const [name, branch] of seats) {
    const ref = 'refs/heads/' + branch
    const head = git('for-each-ref', '--format=%(objectname)', ref)
    if (!sha.test(head)) {
      console.log(name, branch, '没有本地分支')
      continue
    }
    const remoteOK = refs.includes(head + '\t' + ref)
    let votes = '待验收'
    if (existsSync(record(branch, head))) {
      const ticket = ticketFor(branch, head)
      try {
        requireVotes(ticket, branch, head, ticket.old)
        votes = '双审通过'
      } catch {
        votes =
          ['qwen', 'deepseek']
            .map((role) => role + ' ' + (ticket.votes?.[role]?.verdict ?? '待验'))
            .join(' ') + ' · 待核对'
      }
    }
    const merged = branch === 'main' ? '主线' : git('merge-base', head, main) === head ? '已集成' : '待集成'
    console.log(name, branch, head.slice(0, 10), votes, remoteOK ? '远端一致' : '远端未同步', merged)
  }
}
function publish() {
  ensureHook()
  const { branch, head } = current()
  const ticket = ticketFor(branch, head)
  const before = readBack(branch)
  requireVotes(ticket, branch, head, before === head ? ticket.old : before)
  if (before !== head) {
    if (before !== zero) git('merge-base', '--is-ancestor', before, head)
    network(
      'push',
      '--porcelain',
      '--no-follow-tags',
      '--set-upstream',
      'origin',
      'refs/heads/' + branch + ':refs/heads/' + branch,
    )
  }
  assert.equal(readBack(branch), head, 'GitHub 回读失败')
  assert.deepEqual(current(), { branch, head })
  save(record(branch, head), { ...ticket, publishedAt: iso(), remoteHead: head })
  console.log('GitHub 已回读', branch, head)
}
async function main([cmd, ...args]) {
  if (cmd === 'guard') {
    assert.deepEqual(args, ['origin', remote], '只允许推送至洄语仓库')
    const input = readFileSync(0, 'utf8')
    if (!input.trim()) return
    const { branch, head } = current()
    const old = parseUpdate(input, branch, head)
    if (old !== zero) git('merge-base', '--is-ancestor', old, head)
    requireVotes(ticketFor(branch, head), branch, head, old)
  } else if (cmd === 'install') {
    current()
    ensureHook(true)
    console.log('洄语共享 pre-push 已就绪')
  } else if (cmd === 'review') {
    await review(args[0], args.slice(1))
  } else if (cmd === 'publish') {
    publish()
  } else if (cmd === 'board') {
    board()
  } else if (cmd === 'status') {
    const { branch, head } = current()
    const ticket = ticketFor(branch, head)
    requireVotes(ticket, branch, head, ticket.old)
    const upstream = readBack(branch)
    console.log(branch, head, upstream === head ? 'GitHub 已回读' : '待同步')
    assert.equal(upstream, head)
  } else throw Error('使用 install、review、publish、status 或 board')
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((e) => {
    console.error('洄语验收暂停', e.message.split('\n')[0].slice(0, 220))
    process.exitCode = 1
  })
}

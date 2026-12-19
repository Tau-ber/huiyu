import assert from 'node:assert/strict'
import { test } from 'node:test'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkRun, overlay, prompt, reviewers } from './stage-review.mjs'
import { localSlot, parseUpdate, requireVotes } from './stage.mjs'

const branch = 'dept/ux',
  head = 'a'.repeat(40),
  old = 'b'.repeat(40),
  hash = 'c'.repeat(64)
function ticket() {
  const votes = {}
  for (const [role, spec] of Object.entries(reviewers))
    votes[role] = {
      ...spec,
      sessionId: 'session-local-test-' + role,
      review: role === 'qwen' ? '123456789abc' : 'abcdef012345',
      verdict: 'PASS',
      evidence: '本地单元测试样例',
      digest: hash,
    }
  return { branch, head, base: old, old, digest: hash, checks: ['本地样例'], votes }
}

function isolated(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'huiyu git '))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const opts = {
    cwd,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: '1' },
  }
  const git = (...args) => execFileSync('git', args, opts).trim()
  git('init', '--quiet', '-b', 'main')
  const remote = 'https://github.com/Tau-ber/huiyu.git'
  git('remote', 'add', 'origin', remote)
  mkdirSync(join(cwd, 'scripts'))
  for (const name of ['stage.mjs', 'stage-review.mjs'])
    copyFileSync(join(import.meta.dirname, name), join(cwd, 'scripts', name))
  git('add', 'scripts')
  git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture')
  const install = () => spawnSync(process.execPath, ['scripts/stage.mjs', 'install'], opts)
  return { cwd, git, opts, remote, install, hook: join(cwd, '.git', 'hooks', 'pre-push') }
}
test('用户级和仓库级 core.hooksPath 均停止安装，不触碰现有钩子或默认目录', (t) => {
  const { cwd, git, install, hook, opts } = isolated(t)
  const custom = join(cwd, '.git', 'custom')
  mkdirSync(custom)
  const existing = join(custom, 'pre-push')
  writeFileSync(existing, '# owned by fixture\n')
  // HOME is the isolated repository. Nothing in the real Git profile is changed.
  const userConfig = join(cwd, '.git', 'fixture-global-config')
  opts.env.GIT_CONFIG_GLOBAL = userConfig
  for (const config of [userConfig, join(cwd, '.git', 'config')]) {
    git('config', '--file', config, 'core.hooksPath', custom)
    const denied = install()
    assert.equal(denied.status, 1)
    assert.match(denied.stderr, /core\.hooksPath/)
    assert.equal(existsSync(hook), false)
    assert.equal(readFileSync(existing, 'utf8'), '# owned by fixture\n')
    git('config', '--file', config, '--unset', 'core.hooksPath')
    if (config === userConfig) rmSync(config)
  }
})
test('隔离 Git 仓库实测钩子拒绝未审提交，并保留已有钩子', (t) => {
  const { git, opts, remote, install, hook } = isolated(t)
  assert.equal(install().status, 0)
  const id = git('rev-parse', 'HEAD')
  const input = 'refs/heads/main ' + id + ' refs/heads/main ' + '0'.repeat(40) + '\n'
  const refused = spawnSync('sh', [hook, 'origin', remote], { ...opts, input })
  assert.equal(refused.status, 1)
  assert.match(refused.stderr, /未找到本提交的双审记录/)
  if (process.platform !== 'win32') {
    chmodSync(hook, 0o600)
    assert.equal(install().status, 1)
    chmodSync(hook, 0o700)
  }
  writeFileSync(hook, '# Existing project hook\n')
  assert.equal(install().status, 1)
  assert.equal(readFileSync(hook, 'utf8'), '# Existing project hook\n')
})
test('多个工作树共用一个本地模型名额，失败后可重新取得', async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'huiyu-slot-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const file = join(cwd, 'slot.sqlite')
  await localSlot(file, async () => {
    await assert.rejects(
      localSlot(file, () => 1, 5),
      /locked/,
    )
  })
  await assert.rejects(
    localSlot(
      file,
      async () => {
        throw Error('校验故障')
      },
      10,
    ),
    /校验故障/,
  )
  assert.equal(await localSlot(file, () => 42, 10), 42)
})
test('不同模型、不同会话、相同材料和分支提交才能共同放行', () => {
  requireVotes(ticket(), branch, head, old)
  for (const edit of [
    (t) => delete t.votes.qwen,
    (t) => delete t.votes.deepseek,
    (t) => (t.votes.qwen.verdict = 'FAIL'),
    (t) => (t.votes.deepseek.verdict = 'UNAVAILABLE'),
    (t) => (t.votes.qwen.model = t.votes.deepseek.model),
    (t) => (t.votes.deepseek.provider = 'unknown'),
    (t) => (t.votes.deepseek.sessionId = t.votes.qwen.sessionId),
    (t) => (t.votes.deepseek.review = t.votes.qwen.review),
    (t) => (t.votes.qwen.digest = '0'.repeat(64)),
    (t) => (t.branch = 'main'),
    (t) => (t.head = old),
    (t) => (t.old = head),
    (t) => (t.checks = []),
    (t) => (t.votes.deepseek.evidence = ''),
  ]) {
    const value = ticket()
    edit(value)
    assert.throws(() => requireVotes(value, branch, head, old))
  }
})

test('拒绝换目标、删除、旧提交、批量更新和把部门提交推到主线', () => {
  const update = 'refs/heads/' + branch + ' ' + head + ' refs/heads/' + branch + ' ' + old
  assert.equal(parseUpdate(update + '\n', branch, head), old)
  for (const row of [
    update.replace(head, old),
    update.replace(head, '0'.repeat(40)),
    update + '\n' + update,
    update.replace('refs/heads/' + branch + ' ' + old, 'refs/heads/main ' + old),
    update.replace(old, 'unknown'),
  ]) {
    assert.throws(() => parseUpdate(row, branch, head))
  }
})

test('Qwen 只连本次回环端口，云端使用独立配置。评审禁用工具和会话日志上送', () => {
  for (const role of Object.keys(reviewers)) {
    const patches = JSON.parse(overlay(role, 'isolated', 31030))
    const config = (id) => patches.find((p) => p.id === id)
    for (const id of [
      'tool-bash',
      'tool-pwsh',
      'tool-fs',
      'tool-web',
      'tool-subagent',
      'plan-mode',
      'session-log-deepseek',
    ])
      assert.equal(config(id).disabled, true)
    assert.deepEqual(config('agent-default-model').config, reviewers[role])
    assert.equal(config('system-prompt').config.includeRuntimeContext, false)
    if (role === 'qwen')
      assert.equal(config('llm-pi-ai').config.providers['huiyu-qwen'].baseURL, 'http://127.0.0.1:31030/v1')
    else assert.equal(config('llm-pi-ai'), undefined)
  }
  assert.throws(() => overlay('qwen', 'dir', 0))
})

function transcript() {
  const id = '123456789abc'
  const question = prompt('合成用例', id)
  const text = JSON.stringify({ review: id, verdict: 'PASS', evidence: '核对了样例行为' })
  const model = reviewers.qwen
  const events = [
    { type: 'session', sessionId: 'session-01234567' },
    { type: 'status', phase: 'step_end', usage: { outputTokens: 2 } },
    { type: 'status', phase: 'turn_end', reason: { kind: 'completed' } },
    { type: 'final', text },
  ]
  const log = [
    {
      type: 'user/message',
      data: { source: { kind: 'user' }, content: [{ type: 'text', text: question }] },
    },
    { type: 'request/context', data: { ...model } },
    {
      type: 'assistant/message',
      data: { message: { source: { kind: 'model', ...model }, content: [{ type: 'text', text }] } },
    },
    { type: 'turn/end', data: { reason: { kind: 'completed' } } },
  ]
  return [events, log, 'qwen', question, id]
}
test('DSH 最后一条文本不能单独放行。核对实际输入、模型、终止状态与标识', () => {
  assert.equal(checkRun(...transcript()).verdict, 'PASS')
  for (const alter of [
    ([e]) => (e[2].reason.kind = 'error'),
    ([e]) => (e[1].usage.outputTokens = 0),
    ([e]) => e.unshift({ type: 'error' }),
    ([e]) => e.push(e.at(-1)),
    ([e]) => (e.at(-1).text = 'PASS'),
    ([, l]) => (l[0].data.content[0].text = '另一份材料'),
    ([, l]) => l.push({ type: 'user/message', data: { source: { kind: 'runtime-context' } } }),
    ([, l]) => (l[1].data.model = 'fallback'),
    ([, l]) => (l[2].data.message.source.provider = 'other'),
    ([, l]) => l[2].data.message.content.push({ type: 'toolCall' }),
    ([, l]) => l.pop(),
    (a) => (a[4] = 'abcdef012345'),
  ]) {
    const a = transcript()
    alter(a)
    assert.throws(() => checkRun(...a))
  }
})
test('评审结论后夹带其他文字时整份结果失效', () => {
  const run = transcript()
  const [events, log] = run
  events.at(-1).text += '\n需要改动'
  log[2].data.message.content[0].text = events.at(-1).text
  assert.throws(() => checkRun(...run), /未返回单个完整的 JSON/)
})

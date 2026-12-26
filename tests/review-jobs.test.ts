import assert from 'node:assert/strict'
import test from 'node:test'
import { ReviewJobs } from '../src/shared/review-jobs'
import type { Letter } from '../src/shared/social'

const a: Letter = {
  id: 'first',
  at: 1,
  platform: 'weixin',
  author: '小禾',
  group: false,
  peer: '小禾',
  text: '明天见',
  demo: true,
  state: 'unknown',
  attemptedAt: 2,
  attempt: '本机练习',
}
const b: Letter = { ...a, id: 'second', platform: 'qq' }

test('两平台可以分别提交，入口优先未保存项，全在保存仍能查看', () => {
  const jobs = new ReviewJobs()
  const both = [a, b]
  assert.equal(jobs.first(both), a)
  assert.equal(jobs.label(a), '待核实')
  const finishA = jobs.begin(a, 'seen')!
  assert.equal(jobs.begin(a, 'missing'), undefined)
  assert.equal(jobs.first(both), b)
  const finishB = jobs.begin(b, 'missing')!
  assert.equal(jobs.first(both), a)
  finishB(true)
  assert.equal(jobs.status(b), undefined)
  assert.equal(jobs.status(a), 'seen')
  finishA(true)
  assert.equal(jobs.status(a), undefined)
  assert.equal(jobs.first([]), undefined)
})

test('一次失败只属于本次尝试，重试后旧回包不能撤销新的选择', () => {
  const jobs = new ReviewJobs()
  const first = jobs.begin(a, 'missing')!
  const other = jobs.begin(b, 'missing')!
  first(false)
  assert.equal(jobs.status(a), 'failed')
  assert.equal(jobs.label(a), '保存失败')
  assert.equal(jobs.label(b), '保存中')
  assert.equal(jobs.label({ ...a, attemptedAt: 3 }), '待核实')
  assert.equal(jobs.first([b, a]), a)
  assert.equal(jobs.status({ ...a, attemptedAt: 3 }), undefined)
  assert.equal(jobs.status({ ...a, platform: 'qq' }), undefined)
  const second = jobs.begin(a, 'seen')!
  first(true)
  assert.equal(jobs.status(a), 'seen')
  other(false)
  second(true)
  assert.equal(jobs.status(b), 'failed')
  assert.equal(jobs.status(a), undefined)
})

test('旧窗口返回的低版本不能清掉另一个平台的新保存', () => {
  const jobs = new ReviewJobs()
  jobs.observe({ version: 10, letters: [a, b] })
  jobs.begin(b, 'missing')
  assert.equal(jobs.observe({ version: 9, letters: [a] }), false)
  assert.equal(jobs.status(b), 'missing')
  assert.equal(jobs.observe({ version: 11, letters: [a, { ...b, expired: true }] }), false)
  assert.equal(jobs.observe({ version: 12, letters: [a, { ...b, state: 'reviewed' }] }), true)
  assert.equal(jobs.status(b), undefined)
})

test('重连清理后迟到失败不复活，重用编号的新尝试不受影响', () => {
  const jobs = new ReviewJobs()
  const old = jobs.begin(a, 'seen')!
  jobs.begin(b, 'seen')!(false)
  assert.equal(jobs.observe({ version: 5, letters: [b] }), true)
  old(false)
  assert.equal(jobs.status(a), undefined)
  assert.equal(jobs.status(b), 'failed')
  const next = { ...b, attemptedAt: 100 }
  jobs.observe({ version: 6, letters: [next] })
  assert.equal(jobs.status(b), undefined)
  assert.equal(jobs.begin({ ...next, state: 'reviewed' }, 'missing'), undefined)
  const complete = jobs.begin(next, 'seen')!
  jobs.observe({ version: 7, letters: [{ ...next, state: 'reviewed' }] })
  complete(false)
  assert.equal(jobs.status(next), undefined)
})

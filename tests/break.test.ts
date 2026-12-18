import assert from 'node:assert/strict'
import test from 'node:test'
import { CompanionTime } from '../src/shared/break'

const minute = 60_000

test('只有陪伴聊天实际开始后才计时，输入、翻阅和仅等待均不会开始', () => {
  const clock = new CompanionTime()
  for (let t = 0; t <= 150; t += 10) {
    assert.deepEqual(clock.update(t * minute, true, 'activity'), { hours: 0, delay: undefined })
  }
  assert.deepEqual(clock.update(151 * minute, true, 'start'), { hours: 0, delay: 15 * minute })
})

test('每两小时独立提示，关闭后仍计算连续使用，连续多次发言不重置', () => {
  const clock = new CompanionTime()
  clock.update(0, true, 'start')
  for (let t = 10; t < 120; t += 10) assert.equal(clock.update(t * minute, true, 'start').hours, 0)
  assert.deepEqual(clock.update(120 * minute - 1, true), { hours: 0, delay: 1 })
  assert.equal(clock.update(120 * minute, true).hours, 2)
  assert.equal(clock.update(120 * minute, true, 'dismiss').hours, 0)
  for (let t = 121; t < 240; t += 10) assert.equal(clock.update(t * minute, true, 'activity').hours, 0)
  assert.equal(clock.update(240 * minute, true).hours, 4)
})

test('短时切出窗口或切换模式暂停，返回后只补足剩余时间', () => {
  const clock = new CompanionTime()
  clock.update(0, true, 'start')
  for (let t = 10; t <= 110; t += 10) clock.update(t * minute, true, 'activity')
  clock.update(115 * minute, false)
  clock.update(120 * minute, true, 'activity')
  assert.equal(clock.update(124 * minute, true).hours, 0)
  assert.equal(clock.update(125 * minute, true).hours, 2)
  assert.equal(clock.update(126 * minute, false).hours, 0)
  assert.equal(clock.update(127 * minute, true).hours, 2)
})

test('休眠、闲置超过上限及本机时钟回拨后重新开始，不补发或沿用旧提示', () => {
  for (const time of [125 * minute, 900 * minute, 0]) {
    const clock = new CompanionTime()
    clock.update(0, true, 'start')
    for (let t = 10; t <= 110; t += 10) clock.update(t * minute, true, 'activity')
    assert.deepEqual(clock.update(time, true, 'activity'), { hours: 0, delay: undefined })
    assert.deepEqual(clock.update(time, true, 'start'), { hours: 0, delay: 15 * minute })
  }
})

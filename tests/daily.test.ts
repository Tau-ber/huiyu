import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appendDaily, dailyAnswer, dailyTopics, localDay } from '../src/shared/daily'
import { demoReply } from '../src/shared/demo'

const star = { id: 'star', preset: 0 }
const day = localDay(new Date(2026, 11, 16))
const [first] = dailyTopics(day, star, 0)
const prompts = Array.from({ length: 16 }, (_, i) => dailyTopics(day, star, i)).flat()

test('按本机日期轮换，跨月、闰日和每年可能存在的夏令时变化不改动日间隔', () => {
  for (const at of [
    new Date(2024, 1, 29),
    new Date(2025, 11, 31),
    new Date(2026, 2, 8),
    new Date(2026, 10, 1),
  ]) {
    const y = at.getFullYear(),
      m = at.getMonth(),
      d = at.getDate()
    const morning = localDay(at)
    assert.equal(localDay(new Date(y, m, d, 23, 59, 59)), morning)
    assert.equal(localDay(new Date(y, m, d + 1)), morning + 1)
    const next = dailyTopics(morning + 1, star, 0)
    for (const item of dailyTopics(morning, star, 0)) assert.ok(!next.includes(item))
  }
})

test('三个预设首组互不重复，自建角色按 ID 稳定抽取，换一组可轮完全部 32 条', () => {
  const starts = [0, 1, 2].flatMap((preset) => dailyTopics(day, { id: String(preset), preset }, 0))
  assert.equal(new Set(starts).size, 6)
  const a = { id: 'a', preset: null }
  const b = { id: 'b', preset: null }
  assert.deepEqual(dailyTopics(day, a, 0), dailyTopics(day, { ...a }, 0))
  assert.notDeepEqual(dailyTopics(day, a, 0), dailyTopics(day, b, 0))
  assert.equal(new Set(prompts.map((t) => t.prompt)).size, 32)
  assert.equal(new Set(prompts.map((t) => t.title)).size, 32)
  assert.deepEqual(dailyTopics(day, star, 16), dailyTopics(day, star, 0))
})

test('题目只追加在草稿末尾，保留空格与换行，重复点按和超长不产生副本或截断', () => {
  const text = first.prompt
  assert.equal(appendDaily('', text), text)
  for (const draft of ['已有草稿', '开头🌙\n', '   \n\n', '中文 \t']) {
    const updated = appendDaily(draft, text)!
    assert.equal(updated, draft + (draft.endsWith('\n') ? '' : '\n') + text)
    assert.equal(appendDaily(updated, text), updated)
  }
  assert.equal(appendDaily(text, text), text)
  const length = 100000 - text.length - 1
  assert.equal(appendDaily('字'.repeat(length), text)!.length, 100000)
  assert.equal(appendDaily('字'.repeat(length + 1), text), undefined)
})

test('固定开场白逐条匹配本地示例，保留称呼和少追问偏好，不在编程模式或改写时套用', () => {
  const run = (prompt: string, mode = '陪伴', pref = '') =>
    demoReply([
      {
        role: 'system',
        content:
          '你是白龙星遥。\n模式：' +
          mode +
          '。\n请使用简体中文。你无法访问本机或执行操作。\n相处偏好：' +
          pref +
          '\n用户确认的长期记忆：\n- 叫我 小舟',
      },
      { role: 'user', content: prompt },
    ])
  for (const { prompt, answer, question } of prompts) {
    assert.equal(dailyAnswer(prompt)?.answer, answer)
    assert.equal(run(prompt), '小舟，' + answer + question)
    assert.equal(run(prompt, '陪伴', '引导偏好为少追问'), '小舟，' + answer)
    assert.equal(run(prompt, '编程').includes(answer), false)
    assert.equal(run(prompt + ' 我换个想法。').includes(answer), false)
  }
})

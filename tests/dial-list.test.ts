import assert from 'node:assert/strict'
import test from 'node:test'
import { phraseChoices, filterChoices, resumeChoices } from '../src/shared/dial-list'
import type { ResumeEntry, SavedTurn } from '../src/shared/resume'

const turn: ResumeEntry = {
  room: 'r1',
  line: 'q1',
  question: '去哪里？',
  answer: '美术馆',
  time: 10,
  mode: '陪伴',
  title: '周末计划',
}
const saved: SavedTurn = { ...turn, revision: 'v', note: '证件 A３', position: 1 }

test('旋钮回复保留个人排序与分行，桌面模式不影响社交回复，搜索不含桌面短语', () => {
  const entry = { id: 'p', revision: '2', title: '周末', text: '公园见\nＡ组', pinned: true }
  const rows = phraseChoices([entry], '陪伴', 'reply')
  assert.deepEqual(rows, phraseChoices([entry], '编程', 'reply'))
  assert.deepEqual(rows[0], { title: entry.title, text: entry.text, label: '置顶' })
  assert.equal(rows[1].title, '稍后回复')
  assert.equal(rows.length, 6)
  assert.ok(rows.slice(1).every((r) => r.label === '内置回复'))
  assert.deepEqual(filterChoices(rows, '周末  a组'), [rows[0]])
  for (const q of ['帮我理一理', '检查边界']) assert.deepEqual(filterChoices(rows, q), [])
})

test('旋钮续聊只按原提问去重，保留便签版本、同名会话和同会话不同轮次', () => {
  const recent = [turn, { ...turn, room: 'r2', line: 'q2' }, { ...turn, line: 'q3' }]
  const rows = resumeChoices({ saved: [saved], recent })
  assert.deepEqual(
    rows.map((row) => row.turn?.line),
    ['q1', 'q2', 'q3'],
  )
  assert.deepEqual(rows[0].turn, saved)
  assert.equal(rows[0].text, saved.note)
  assert.equal(rows[1].text, turn.answer)
  assert.equal(recent.length, 3)
  assert.deepEqual(resumeChoices({ saved: [], recent: [] }), [])
})

test('搜索同时匹配会话名、回答和便签，忽略全半角及大小写，顺序不变', () => {
  const rows = resumeChoices({ saved: [saved], recent: [{ ...turn, line: 'q2' }] })
  assert.deepEqual(filterChoices(rows, '周末  美术馆  ａ3'), rows.slice(0, 1))
  assert.deepEqual(filterChoices(rows, '去哪里？'), rows)
  assert.deepEqual(filterChoices(rows, ' '), rows)
  assert.deepEqual(filterChoices(rows, '不存在'), [])
})

test('旋钮常用语沿用个人顺序与正文格式，只追加当前模式的聊天示例', () => {
  const text = '第一行\n  缩进'
  const entries = [
    { id: 'p1', revision: '1', title: '助记', text, pinned: true },
    { id: 'p2', revision: '2', title: '假期', text: '行程', pinned: false },
  ]
  for (const mode of ['陪伴', '编程'] as const) {
    const rows = phraseChoices(entries, mode, 'chat')
    assert.equal(rows.length, 6)
    assert.deepEqual(
      rows.slice(0, 2).map((row) => row.label),
      ['置顶', '我的'],
    )
    assert.equal(filterChoices(rows, '助记 缩进')[0].text, text)
    assert.equal(rows[2].title, mode === '编程' ? '检查边界' : '帮我理一理')
    assert.ok(rows.slice(2).every((row) => row.label === mode + '示例'))
    assert.equal(filterChoices(rows, '稍后回复').length, 0)
  }
})

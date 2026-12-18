import assert from 'node:assert/strict'
import test from 'node:test'
import type { Memory } from '../src/shared/api'
import { defaultSettings, guessCategory } from '../src/shared/bond'
import { decisions } from '../src/shared/recall'

const settings = { ...defaultSettings, selective: true, maxRecall: 5 }
const make = (id: string, text: string, category = guessCategory(text)): Memory => ({
  id,
  text,
  category,
  enabled: true,
})
const preview = (facts: Memory[], query: string) => decisions(facts, settings, query, '', guessCategory)
function verify(facts: Memory[], cases: [query: string, wanted: string[]][]) {
  for (const [query, wanted] of cases) {
    const rows = preview(facts, query)
    const matches = rows.filter((r) => r.included)
    assert.equal(rows.length, facts.length)
    assert.deepEqual(rows.slice(0, matches.length), matches)
    assert.deepEqual(matches.map((r) => r.memory.id).sort(), wanted.toSorted(), query)
  }
}

test('主语与个人喜好分离，兼顾并列、转折和他人喜好记忆', () => {
  const facts = [
    make('soda', '我喜欢苏打水'),
    make('peach', '我最喜欢水蜜桃'),
    make('others', '我妹妹喜欢花生酱'),
  ]
  verify(facts, [
    ['同学喜欢苏打水，送他什么合适？', []],
    ['给朋友挑苏打水', []],
    ['你喜欢苏打水吗', []],
    ['我的妹妹最近特别喜欢水蜜桃', []],
    ['他喜欢苏打水，但我喜欢水蜜桃', ['peach']],
    ['我朋友喜欢水蜜桃而我喜欢苏打水', ['soda']],
    ['我和朋友都喜欢水蜜桃', ['peach']],
    ['你还记得我喜欢苏打水吗', ['soda']],
    ['我喜欢花生酱吗', []],
    ['我的喜好有哪些', ['soda', 'peach']],
  ])
})

test('地名与产品、机构边界双向检查，保留直接旅行话题', () => {
  const facts = [
    make('coast', '我们一起去过青岛'),
    make('drink', '我喜欢青岛啤酒'),
    make('city', '上次和你去过南京'),
    make('campus', '我在南京大学学习'),
  ]
  verify(facts, [
    ['青岛啤酒好喝吗', ['drink']],
    ['想再去青岛看海', ['coast']],
    ['青岛的天气怎么样', ['coast']],
    ['你还记得我们一起去过南京吗', ['city']],
    ['南京大学怎么样', ['campus']],
    ['南京的风景好看吗', ['city']],
    ['南京银行', []],
    ['南京的大学怎么样', ['campus']],
    ['我想喝青岛啤酒，之后去青岛看海', ['drink', 'coast']],
  ])
})

test('长词中的处所和句尾可以分开，避免仅共用前缀的两个名词串联', () => {
  const facts = [
    make('pot', '我在窗台摆了盆仙人掌'),
    make('music', '我想学古典吉他'),
    make('paper', '我喜欢手工折纸'),
  ]
  verify(facts, [
    ['在窗台上摆的是什么', ['pot']],
    ['吉他好用吗', ['music']],
    ['吉他要怎么弹', ['music']],
    ['折纸怎么样', ['paper']],
    ['古典诗词是什么', []],
    ['手工皮具适合入门吗', []],
    ['不要聊吉他，介绍一下折纸', ['paper']],
  ])
})

test('字面预筛兼容大小写、全角、点号、加号、长草稿与排除话题', () => {
  const facts = [
    make('cpp', '我在学习 Ｃ＋＋'),
    make('sharp', '我学习 C#'),
    make('web', '工作项目用 ＡＳＰ．ＮＥＴ'),
    make('db', '数据库里遇到了 IO_ERR'),
  ]
  const pasted = Array.from({ length: 120 }, (_, i) => 'tag' + i).join(' ')
  verify(facts, [
    ['c++', ['cpp']],
    ['C#', ['sharp']],
    ['c', []],
    ['asp.net', ['web']],
    ['NET', []],
    ['ＩＯ＿ＥＲＲ', ['db']],
    ['C++ 和 C#，不要提 C#', ['cpp']],
    [pasted + ' asp.NET', ['web']],
    ['x'.repeat(300) + ' io_err', ['db']],
  ])
})

test('同一组对象反复预览，原位编辑、停用、暂停和替换后不复用旧内容', () => {
  const facts = [make('live', '我在学架子鼓'), make('other', '我在学口琴')]
  verify(facts, [
    ['架子鼓', ['live']],
    ['口琴', ['other']],
  ])
  facts[0].text = '我在学钢琴'
  verify(facts, [
    ['架子鼓', []],
    ['钢琴', ['live']],
  ])
  facts[0].enabled = false
  facts[1].pinned = true
  verify(facts, [
    ['钢琴', ['other']],
    ['', ['other']],
  ])
  const blocked = decisions(facts, settings, '口琴', '已暂停', guessCategory)
  assert.ok(blocked.every((row) => !row.included))
  facts.splice(0, 2, make('live', '我在学琵琶'))
  verify(facts, [
    ['钢琴', []],
    ['口琴', []],
    ['琵琶', ['live']],
  ])
})

test('亲属与本人可以有不同安排，只有亲属称谓不足以匹配无关活动', () => {
  const facts = [
    make('self', '我每周日用水彩画写生', '习惯'),
    make('brother', '哥哥每周三练习水彩画', '习惯'),
    make('trip', '哥哥的新鞋是登山用的', '其他'),
  ]
  verify(facts, [
    ['我的水彩画一般什么时候练习', ['self']],
    ['我哥的水彩画什么时候练习', ['brother']],
    ['我和哥哥各自练水彩画的时间', ['self', 'brother']],
    ['我姐水彩画画得怎么样', []],
    ['哥哥喜欢滑雪吗', []],
  ])
})

test('同一工具的多条用途按第二个证据消歧，通用翻译不带入个人资料', () => {
  const facts = Array.from({ length: 500 }, (_, i) => make(String(i), '我的 Python 测试脚本编号 ' + i))
  facts.push(make('plot', '我的 Python 绘图工具使用矢量格式'))
  verify(facts, [
    ['我的 Python 绘图工具使用什么格式', ['plot']],
    ['把 Python 翻译成中文', []],
  ])
  assert.equal(preview(facts, '我的 Python 绘图工具使用什么格式')[1].reason, '有更具体的匹配')
})

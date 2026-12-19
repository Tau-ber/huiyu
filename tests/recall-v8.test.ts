import test from 'node:test'
import assert from 'node:assert/strict'
import { defaultSettings, guessCategory, type BondSettings } from '../src/shared/bond'
import { decisions } from '../src/shared/recall'
import type { Memory } from '../src/shared/api'

const on = { ...defaultSettings, selective: true, nameOnDemand: true, pinOnDemand: true }
function facts(...texts: string[]): Memory[] {
  return texts.map((text, i) => ({ id: String(i + 1), text, enabled: true }))
}
function pick(rows: Memory[], query: string, settings: BondSettings = on) {
  return decisions(rows, settings, query, '', guessCategory)
    .filter((row) => row.included)
    .map((row) => Number(row.memory.id))
    .sort()
}
test('称呼和置顶可独立按需，置顶的称呼按两者中较窄的范围，旧设置保持常带', () => {
  const rows = facts('叫我秋子', '我的昵称是小豆', '我喜欢抱石')
  rows[1].pinned = rows[2].pinned = true
  const old = { ...defaultSettings, selective: true }
  delete old.nameOnDemand
  delete old.pinOnDemand
  assert.deepEqual(pick(rows, '', old), [1, 2, 3])
  assert.deepEqual(pick(rows, '', { ...on, selective: false }), [1, 2, 3])
  assert.deepEqual(pick(rows, '', { ...on, nameOnDemand: false }), [1])
  assert.deepEqual(pick(rows, '', { ...on, pinOnDemand: false }), [3])
  assert.deepEqual(pick(rows, ''), [])
  assert.deepEqual(pick(rows, '今天去抱石吗'), [3])
  assert.deepEqual(pick(rows, '你还记得我的昵称吗？'), [1, 2])
  assert.deepEqual(pick(rows, '我的名字是什么？', { ...on, maxRecall: 1 }), [1])
  rows[0].enabled = false
  assert.deepEqual(pick(rows, '怎么称呼我？'), [2])
  assert.ok(decisions(rows, on, '怎么称呼我', '已暂停', guessCategory).every((row) => !row.included))
})

test('明确询问时，已停用的置顶称呼和事实不占用同类有效项的召回名额', () => {
  const settings = { ...on, maxRecall: 1 }
  for (const [query, first, second] of [
    ['我叫什么？', '叫我流云', '叫我青竹'],
    ['我想学什么？', '我想学陶艺', '我想学木雕'],
  ]) {
    const rows = facts(first, second)
    rows[0].pinned = true
    rows[0].updated = 100
    assert.deepEqual(pick(rows, query, settings), [1], query)

    rows[0].enabled = false
    assert.deepEqual(pick(rows, query, settings), [2], query)
    const preview = decisions(rows, settings, query, '', guessCategory)
    assert.equal(preview.find((row) => row.memory.id === '1')?.reason, '已停用', query)
  }
})

test('提及同名对象、否定、引用、翻译、起名和询问本人的称呼分开处理', () => {
  const rows = facts('叫我橙子')
  for (const query of [
    '橙子怎么剥皮？',
    '应该怎么称呼我姐姐？',
    '同事橙子住哪儿',
    '不要提我的名字',
    '别再叫我橙子了',
    '把“我叫什么”译成韩语',
    '给我取一个新的昵称',
    '继续',
  ])
    assert.deepEqual(pick(rows, query), [], query)
  for (const query of ['我叫什么？', '之前你怎么叫我？', '我叫啥？', '请用我的名字写封信'])
    assert.deepEqual(pick(rows, query), [1], query)
})
test('同一项目不同环境与数据库、登录事项分开，复合询问可以同时命中', () => {
  const rows = facts(
    '星野项目生产环境登录需要证书',
    '星野项目测试环境登录需要白名单',
    '星野项目预发布环境登录需要代理',
    '星野项目生产数据库使用 MySQL',
    '晨星野项目生产环境登录需要口令',
  )
  for (const [q, expect] of [
    ['星野项目生产环境怎么登录？', [1]],
    ['刚刚接管星野项目，测试环境怎么登录？', [2]],
    ['星野项目预发布环境登录要准备什么？', [3]],
    ['星野项目测试和生产环境怎么登录？', [1, 2]],
    ['晨星野项目的生产环境登录方式？', [5]],
  ] as const)
    assert.deepEqual(pick(rows, q), expect, q)
})
test('同姓同名的同事与亲属、同一关系不同人，按身份和姓名区分', () => {
  const rows = facts('同事杨青负责仓储', '同事杨帆负责财务', '表哥杨青负责采购')
  assert.deepEqual(pick(rows, '同事杨青负责什么？'), [1])
  assert.deepEqual(pick(rows, '表哥杨青负责什么？'), [3])
  assert.deepEqual(pick(rows, '同事杨帆负责什么？'), [2])
  assert.deepEqual(pick(rows, '两位杨青分别负责什么？'), [1, 3])
  assert.deepEqual(pick(rows, '同事杨松负责什么？'), [])
})

test('置顶目标参与按需召回并占用上限，预览区分询问称呼与普通命中', () => {
  const rows = facts('叫我青云', '我想学木雕', '我打算学滑板', '我今天下班要去书店')
  rows[1].pinned = true
  rows[1].updated = 100
  assert.deepEqual(pick(rows, '我想学什么？'), [2, 3])
  assert.deepEqual(pick(rows, '我想学什么？', { ...on, maxRecall: 1 }), [2])
  const preview = decisions(rows, on, '我叫什么？', '', guessCategory)
  assert.equal(preview[0].reason, '询问称呼')
  assert.equal(preview[0].memory.id, '1')
  assert.equal(preview[0].included, true)
  const plan = decisions(rows, on, '给我的木雕练习提建议', '', guessCategory)
  assert.equal(plan[0].memory.id, '2')
  assert.notEqual(plan[0].reason, '置顶')
  assert.equal(plan[0].included, true)
  assert.ok(plan.slice(1).every((row) => !row.included))
})

test('称呼按需补测，排除语句在名字前后均生效，尊称亲属和自己的小名不混淆', () => {
  const rows = facts('我叫小树')
  for (const q of [
    '我的名字不要提',
    '请把我的姓名保密',
    '不要提\n我的名字',
    '我该怎么叫我外婆？',
    '怎么称呼我好朋友？',
    '我该怎么称呼我的同学？',
    '这句“你之前叫我什么？”里有几个字？',
  ])
    assert.deepEqual(pick(rows, q), [], q)
  for (const q of ['我的小名叫什么？', '你平时都喊我啥？', '你之前怎么称呼我的？'])
    assert.deepEqual(pick(rows, q), [1], q)
})

test('同一项目下测试库和生产数据库的简称不串用，不取同环境登录信息', () => {
  const rows = facts(
    '新河项目生产数据库用了 MySQL',
    '新河项目测试数据库用了 PostgreSQL',
    '新河项目生产环境登录先认证',
    '新河项目测试环境登录用口令',
  )
  assert.deepEqual(pick(rows, '新河项目的生产数据库是什么？'), [1])
  assert.deepEqual(pick(rows, '新河项目生产环境的数据库是什么？'), [1])
  assert.deepEqual(pick(rows, '新河的测试库是哪种？'), [2])
  assert.deepEqual(pick(rows, '新河项目线上如何登录？'), [3])
  assert.deepEqual(pick(rows, '新河项目测试环境怎么登录？'), [4])
})

test('同名人物的生日、口味与任职信息分开，按题意筛掉电影和同字偏好', () => {
  const rows = facts(
    '同事齐宏出生在二月',
    '同事齐宏喜欢吃冰淇淋',
    '同学齐宏喜欢咸蛋黄',
    '同事齐宏在银行上班',
    '同学齐宏在书店上班',
    '我最近正在看《南山》这部电影',
    '我在看《白鲸》这本书',
    '妈妈喜欢花生',
    '妈妈喜欢菊花',
    '电脑是华为',
  )
  assert.deepEqual(pick(rows, '同事齐宏的生日是几月几号？'), [1])
  assert.deepEqual(pick(rows, '同事齐宏喜欢吃什么？'), [2])
  assert.deepEqual(pick(rows, '同事齐宏和同学齐宏分别在哪上班？'), [4, 5])
  assert.deepEqual(pick(rows, '我最近在看的书是什么？'), [7])
  assert.deepEqual(pick(rows, '妈妈喜欢什么花？'), [9])
  assert.deepEqual(pick(rows, '我的电脑是什么牌子？'), [10])
})

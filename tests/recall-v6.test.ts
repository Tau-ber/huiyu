import assert from 'node:assert/strict'
import test from 'node:test'
import type { Memory } from '../src/shared/api'
import { defaultSettings, guessCategory } from '../src/shared/bond'
import { decisions } from '../src/shared/recall'

const on = { ...defaultSettings, selective: true, maxRecall: 8 }
const fact = (id: string, text: string, category = guessCategory(text)): Memory => ({
  id,
  text,
  category,
  enabled: true,
})
function exercise(rows: Memory[], cases: [string, string[]][]) {
  for (const [query, wanted] of cases) {
    const result = decisions(rows, on, query, '', guessCategory)
    assert.equal(result.length, rows.length)
    assert.deepEqual(
      result
        .filter((r) => r.included)
        .map((r) => r.memory.id)
        .sort(),
      wanted.toSorted(),
      query,
    )
  }
}

test('翻译源文里的代词、亲属与偏好不触发选取，指明已有标题时保留引用', () => {
  const rows = [
    fact('nl', '我准备学荷兰语'),
    fact('me', '我喜欢冲浪'),
    fact('aunt', '姑姑常去冲浪'),
    fact('film', '我最喜欢的历史电影是《山海夜话》'),
  ]
  exercise(rows, [
    ['请把「我喜欢冲浪」翻译成荷兰语', []],
    ['请把“我喜欢冲浪”译成中文', []],
    ['『姑姑去冲浪了』用荷兰语怎么说？', []],
    ['练习：把下面这句话翻成荷兰语：我的姑姑常去冲浪。', []],
    ['我喜欢冲浪这句话英译，只给译文。', []],
    ['把我最喜欢的历史电影的片名译成英文。', ['film']],
    ['我喜欢冲浪吗？', ['me']],
  ])
})

test('常识、技术比较和个人问题分开，暂停与固定项继续优先', () => {
  const rows = [
    fact('db', '服务端用 MariaDB 和 SQLite'),
    fact('cam', '我家有一台单反相机'),
    { ...fact('fixed', '固定内容'), pinned: true },
    fact('name', '叫我小安', '称呼'),
    { ...fact('off', '我家用的是单反相机'), enabled: false, pinned: true },
  ]
  const fixed = ['fixed', 'name']
  exercise(rows, [
    ['介绍一下单反相机的成像原理。', fixed],
    ['MariaDB 和 SQLite 的主要区别有哪些？', fixed],
    ['简单科普一下 SQLite。', fixed],
    ['按我家的单反相机，解释一下怎么调光圈。', [...fixed, 'cam']],
    ['还记得我们用了 MariaDB 吗？', [...fixed, 'db']],
  ])
  for (const reason of ['角色记忆已暂停', '此会话未启用记忆']) {
    assert.ok(decisions(rows, on, 'MariaDB', reason, guessCategory).every((r) => !r.included))
  }
  const all = decisions(rows, defaultSettings, '请科普一下相机原理', '', guessCategory)
  assert.deepEqual(
    all.filter((r) => r.included).map((r) => r.memory.id),
    ['db', 'cam', 'fixed', 'name'],
  )
})

test('角色称谓和所问属性都要符合，父母并列不夹带其他人的偏好', () => {
  const rows = [
    fact('elder', '姐姐住在温州'),
    fact('work', '姐姐在上海做服装设计'),
    fact('orchid', '姐姐喜欢兰花'),
    fact('dad', '父亲喜欢肉松粽子'),
    fact('mom', '母亲爱吃豆沙粽子'),
    fact('friend', '姑姑喜欢蛋黄粽子'),
    fact('me', '我喜欢白米粽子'),
    fact('sport', '母亲常练瑜伽'),
  ]
  exercise(rows, [
    ['我姐是做什么的？', ['work']],
    ['我姐现在住哪？', ['elder']],
    ['我姐姐喜欢粽子吗？', []],
    ['姐姐住哪儿？', ['elder']],
    ['我妈爱吃哪种粽子？', ['mom']],
    ['我父母平时吃哪种粽子？', ['dad', 'mom']],
    ['爸爸和妈妈吃粽子，各喜欢哪种？', ['dad', 'mom']],
    ['我自己爱吃的粽子是哪种？', ['me']],
    ['我姐住哪，不要带入记忆。', []],
  ])
})

test('同名项目按事项和分工区分，项目名前后多字不沿用短名', () => {
  const rows = [
    fact('writer', '晨光项目的文案负责人是小楠。'),
    fact('sales', '晨光项目的销售负责人是阿辉。'),
    fact('meeting', '晨光项目周三开例会。'),
    fact('future', '新晨光项目的销售负责人是阿然。'),
    fact('oversea', '晨光海外项目的销售负责人是阿墨。'),
    fact('other', '野渡项目的销售负责人是阿辉。'),
  ]
  exercise(rows, [
    ['晨光项目的销售负责人是谁？', ['sales']],
    ['晨光海外项目的销售负责人是谁？', ['oversea']],
    ['新晨光项目的销售负责人是谁？', ['future']],
    ['野渡的销售负责人叫什么？', ['other']],
    ['暮色项目的销售负责人是谁？', []],
    ['晨光的例会几点开？', ['meeting']],
    ['新晨光项目的例会什么时候开？', []],
    ['阿辉负责哪几个项目？', ['sales', 'other']],
  ])
})

test('练习与考试范围分开，只有相同时长不触发其他主题', () => {
  const rows = [
    fact('music', '我下午练十五分钟的手风琴'),
    fact('word', '我常用十五分钟默写意大利语单词'),
    fact('exam', '我的目标是十一月通过意大利语考试'),
  ]
  exercise(rows, [
    ['按我的练习安排，给我一个十五分钟的手风琴练习方案。', ['music']],
    ['我准备备考的意大利语是什么时候考？', ['exam']],
    ['我默写意大利语单词一般多久？', ['word']],
  ])
})

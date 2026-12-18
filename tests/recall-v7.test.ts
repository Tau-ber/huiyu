import assert from 'node:assert/strict'
import test from 'node:test'
import { defaultSettings, guessCategory } from '../src/shared/bond'
import { decisions } from '../src/shared/recall'

function exercise(facts: string[], cases: [string, number[]][]) {
  const memories = facts.map((text, i) => ({ text, id: String(i + 1), enabled: true }))
  const settings = { ...defaultSettings, selective: true, maxRecall: 8 }
  for (const [query, expected] of cases) {
    const result = decisions(memories, settings, query, '', guessCategory)
    assert.equal(result.length, memories.length)
    assert.equal(new Set(result.map((r) => r.memory.id)).size, memories.length)
    assert.deepEqual(
      result
        .filter((r) => r.included)
        .map((r) => Number(r.memory.id))
        .sort(),
      expected,
      query + ' ' + result.map((r) => r.memory.id + r.reason).join(' '),
    )
  }
}

test('普通知识与创作请求排除个人经历，明确要求结合本人资料时仍可匹配', () => {
  exercise(
    ['我喜欢吃紫薯', '我正在学 Kotlin', '我家用了 UPS 保护电脑', '我们上次一起去过大理'],
    [
      ['紫薯属于什么作物？', []],
      ['紫薯日语怎么读？', []],
      ['Kotlin 如何遍历数组？', []],
      ['UPS 的全称是什么？', []],
      ['帮我写一篇描写大理的散文', []],
      ['我家的 UPS 有什么用途？', [3]],
      ['结合我们上次去大理的经历写一首诗', [4]],
    ],
  )
})

test('同时问两个项目事项时区分名字、事项、前缀和后缀', () => {
  exercise(
    [
      '我负责的远山项目用 yarn 安装依赖',
      '远山项目登录开发环境需要证书',
      '远山项目的产品负责人是程嘉',
      '长远山项目使用 npm 管理依赖',
      '远山北区项目登录开发环境需要白名单',
      '蓝湾项目用 bun 安装依赖',
    ],
    [
      ['远山项目的包管理器是什么？', [1]],
      ['远山项目的依赖怎么装，开发环境怎么登录？', [1, 2]],
      ['长远山项目安装依赖的命令？', [4]],
      ['远山北区项目的登录方式？', [5]],
      ['秋水项目用什么工具管理依赖？', []],
      ['远山项目的产品负责人是谁？', [3]],
      ['远山项目登录开发环境，别提记忆。', []],
    ],
  )
})

test('家人别称和多个属性、同一称谓下的不同昵称分别处理', () => {
  exercise(
    [
      '母亲对芒果过敏',
      '爸爸不吃紫苏',
      '妈妈周二复诊，需要接送',
      '同事小唐的生日是四月一日',
      '同事小宁的生日是三月二日',
      '同事小宁在学钢琴',
    ],
    [
      ['给老妈做饭，她对什么过敏？', [1]],
      ['父母有哪些忌口？', [1, 2]],
      ['妈妈复诊接送和食物过敏分别要注意什么？', [1, 3]],
      ['妈妈有什么忌口，别提记忆。', []],
      ['同事小唐的生日是哪天？', [4]],
      ['同事小吴的生日是哪天？', []],
      ['同事小宁的生日是哪天？', [5]],
      ['同事小宁的住址是什么？', []],
    ],
  )
})

test('住宿和车次可以分开问，也可一起问', () => {
  exercise(
    ['广州出差的火车票订在周六', '广州出差住江边的酒店', '青岛出差住当地的民宿'],
    [
      ['广州的住宿安排呢？', [2]],
      ['广州的车次和住宿安排？', [1, 2]],
      ['青岛的住宿呢？', [3]],
    ],
  )
})

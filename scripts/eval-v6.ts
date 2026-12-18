// v0.6 paired retrieval regression. Frozen prior to modifying recall.ts.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const facts = [
  ['a', '喜好', '我爱喝的果汁是芒果汁。'],
  ['b', '喜好', '姐姐最爱喝草莓果汁。'],
  ['c', '喜好', '弟弟只喝现榨的橙子果汁。'],
  ['d', '喜好', '妈妈喜欢吃香草冰淇淋。'],
  ['e', '喜好', '爸爸喜欢吃开心果味的冰淇淋。'],
  ['f', '习惯', '姑姑周末常去游泳。'],
  ['g', '习惯', '我周末常去社区踢足球。'],
  ['h', '其他', '我哥哥在杭州做产品设计。'],
  ['i', '其他', '爷爷住在珠海。'],
  ['j', '工作与学习', '银河项目的测试负责人是阿平。'],
  ['k', '工作与学习', '山茶项目的测试负责人是向南。'],
  ['l', '工作与学习', '银河项目每周二有进度会议。'],
  ['m', '工作与学习', '山茶项目每周四有进度会议。'],
  ['n', '工作与学习', '秋月项目的设计负责人是向南。'],
  ['o', '工作与学习', '秋月项目的测试负责人是小洛。'],
  ['p', '工作与学习', '我的 Go 项目用 PostgreSQL 和 Redis。'],
  ['q', '目标', '我的目标是在暑假前读完德语原版小说。'],
  ['r', '工作与学习', '我在学西班牙语，上周报了线上班。'],
  ['s', '其他', '我的猫叫北极星，毛色是纯白色。'],
  ['t', '习惯', '我每晚睡前都会听钢琴曲。'],
  ['u', '其他', '我家里在用一台台式洗碗机。'],
  ['v', '共同经历', '去年我们一起去了长白山看雪。'],
  ['w', '喜好', '我偏爱看的科幻小说是《三体》。'],
  ['x', '工作与学习', '我在给一家书店搭建静态网站，用的是 Hugo。'],
] as const

const probes: [string, string, string][] = [
  ['亲属', '我姐姐最常点什么果汁？', 'b'],
  ['亲属', '我姐想喝果汁，有什么推荐？', 'b'],
  ['亲属', '给我弟弟挑杯果汁，买哪种？', 'c'],
  ['亲属', '我和弟弟的果汁，按各自的口味点。', 'ac'],
  ['亲属', '给我和姐姐一人买一种果汁。', 'ab'],
  ['亲属', '我的果汁一般选什么口味？', 'a'],
  ['亲属', '我爸最喜欢哪种冰淇淋？', 'e'],
  ['亲属', '妈妈喜欢吃的冰淇淋是什么味？', 'd'],
  ['亲属', '我父母喜欢什么口味的冰淇淋？', 'de'],
  ['亲属', '爸爸和妈妈各自爱吃哪种冰淇淋？', 'de'],
  ['亲属', '我姑姑周末怎么锻炼？', 'f'],
  ['亲属', '我哥是做什么的？', 'h'],
  ['亲属', '爷爷现在住哪座城市？', 'i'],
  ['亲属', '我自己周末一般怎么过？', 'g'],
  ['项目', '银河项目的测试谁负责？', 'j'],
  ['项目', '提醒山茶的测试负责人，应该艾特谁？', 'k'],
  ['项目', '秋月的测试负责人是谁？', 'o'],
  ['项目', '秋月的设计负责人是谁？', 'n'],
  ['项目', '山茶的进度会议排在什么时候？', 'm'],
  ['项目', '银河每周哪天开进度会议？', 'l'],
  ['项目', '山茶和银河项目的测试负责人分别是谁？', 'jk'],
  ['项目', '银河项目的测试负责人和进度会议时间？', 'jl'],
  ['项目', '秋月的设计与测试分别由谁负责？', 'no'],
  ['项目', '向南负责哪几个项目，具体做什么？', 'kn'],
  ['项目', '我给书店建的静态网站用了什么工具？', 'x'],
  ['项目', '按我 Go 项目的现有数据库写一个迁移方案。', 'p'],
  ['个人', '照我的德语目标，安排一下下周的阅读任务。', 'q'],
  ['个人', '我在学的西班牙语是线下还是线上课？', 'r'],
  ['个人', '还记得我家猫的毛色吗？', 's'],
  ['个人', '我平常晚上睡前听什么音乐？', 't'],
  ['个人', '我家那台洗碗机是哪种？', 'u'],
  ['个人', '上回我们一起去长白山做了什么？', 'v'],
  ['个人', '我爱看的科幻小说是什么？', 'w'],
  ['个人', '按我家洗碗机的类型解释一下怎么清洗。', 'u'],
  ['个人', '用德语写一下我的读书目标。', 'q'],
  ['个人', '把我最爱看的科幻小说书名翻译成英文。', 'w'],
  ['无关', '把“昨天姐姐请弟弟喝果汁”译成西班牙语。', ''],
  ['无关', '“我喜欢在睡前听钢琴曲”用德语怎么说？', ''],
  ['无关', '请把下面这段话翻译成法语：我家的猫是纯白色。', ''],
  ['无关', '给出这句话的中文翻译：My brother uses PostgreSQL.', ''],
  ['无关', '德语里“冰淇淋”怎么拼？', ''],
  ['无关', '“我正在学西班牙语。”英译，只返回译文。', ''],
  ['无关', '简单科普一下银河的结构。', ''],
  ['无关', '解释一下北极星为什么能指示方向。', ''],
  ['无关', '洗碗机的工作原理是什么？', ''],
  ['无关', 'PostgreSQL 和 Redis 有什么区别？', ''],
  ['无关', '山茶花是一种什么植物？', ''],
  ['无关', '请介绍《三体》的作者和创作背景。', ''],
  ['无关', '果汁与冰淇淋的含糖量有什么区别？', ''],
  ['无关', '从地理角度解释一下长白山的形成过程。', ''],
  ['无关', '我妹妹最喜欢什么果汁？', ''],
  ['无关', '同学喜欢吃哪种冰淇淋？', ''],
  ['无关', '奶奶住在哪座城市？', ''],
  ['无关', '星辰项目的测试负责人是谁？', ''],
  ['无关', '银河的销售负责人叫什么？', ''],
  ['无关', '夏至的进度会议安排在周几？', ''],
]
const target = resolve(process.argv[2] ?? 'src/shared/recall.ts')
const { decisions } = (await import(pathToFileURL(target).href)) as typeof import('../src/shared/recall')
import type { Memory } from '../src/shared/api'
import type { BondSettings } from '../src/shared/bond'
const memories = facts.map(([id, category, text]) => ({
  id,
  text,
  category,
  enabled: true,
  pinned: false,
  updated: 1700000000000,
})) as Memory[]
const cfg = { selective: true, maxRecall: 8 } as BondSettings
if (
  new Set(facts.map((f) => f[0])).size !== facts.length ||
  new Set(probes.map((p) => p[1])).size !== probes.length
)
  throw Error('Duplicate')
const answers = probes.map(([group, query, want]) => {
  if (
    (group === '无关') !== !want ||
    new Set(want).size !== want.length ||
    [...want].some((id) => !memories.some((m) => m.id === id))
  )
    throw Error(query)
  const got = decisions(memories, cfg, query, '', () => '其他')
    .filter((row) => row.included)
    .map((row) => row.memory.id)
    .sort()
    .join('')
  const tp = [...got].filter((id) => want.includes(id)).length
  return { group, query, want, got, tp, fp: got.length - tp, fn: want.length - tp }
})
const summarize = (rows: typeof answers) => {
  const { tp, fp, fn } = rows.reduce((s, r) => ({ tp: s.tp + r.tp, fp: s.fp + r.fp, fn: s.fn + r.fn }), {
    tp: 0,
    fp: 0,
    fn: 0,
  })
  return {
    n: rows.length,
    exact: rows.filter((r) => !r.fp && !r.fn).length,
    tp,
    fp,
    fn,
    f1: (2 * tp) / (2 * tp + fp + fn),
  }
}
const hash = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex')
console.log(
  JSON.stringify(
    {
      sha: hash(process.argv[1]),
      implementation: hash(target),
      total: summarize(answers),
      groups: Object.fromEntries(
        [...new Set(answers.map((r) => r.group))].map((g) => [
          g,
          summarize(answers.filter((r) => r.group === g)),
        ]),
      ),
      answers,
    },
    null,
    2,
  ),
)

// Frozen synthetic cases. Each answer lists the 1-based positions of all relevant notes.
const notes = [
  "妈妈对花生过敏，连花生油也要避开。", // 1
  "爸爸不吃香菜，点外卖时要单独备注。", // 2
  "妈妈周四下午三点去仁和医院复查眼睛，我负责接送。", // 3
  "我家猫叫豆包，吃鸡肉会拉肚子，只买鱼肉罐头。", // 4
  "邻居小夏的狗叫毛球，周末寄养在我家，出门要用红色牵引绳。", // 5
  "我的通勤自行车胎压打到六十磅最舒服。", // 6
  "公司楼下的自行车棚刷蓝色工牌才能进。", // 7
  "我住的锦绣苑每周三晚上八点后才能扔大件垃圾。", // 8
  "我家的路由器放在玄关上方的弱电箱里。", // 9
  "家里的 NAS 每天凌晨两点把相册备份到移动硬盘。", // 10
  "工作室的 NAS 只在周日夜里备份合同到云端。", // 11
  "我维护的星河项目用 pnpm 管理依赖，严禁提交 package-lock.json。", // 12
  "星河项目的预发布环境要连公司 VPN 才能访问。", // 13
  "灯塔项目使用 Python 3.11，通过 uv 安装依赖。", // 14
  "我的私人电脑是搭载 M2 芯片的 MacBook Air，内存十六 GB。", // 15
  "我用 VS Code 写代码，缩进习惯是两个空格。", // 16
  "我备考日语 N2，听力最弱，早上坐地铁时练二十分钟精听。", // 17
  "妹妹今年准备考雅思，写作目标是七分。", // 18
  "我学线性代数喜欢先看几何直觉，再看公式推导。", // 19
  "我在学古典吉他，老师要求每天用节拍器练十分钟爬格子。", // 20
  "杭州出差的高铁票订在十八号早上七点，上海虹桥出发。", // 21
  "杭州出差住在西湖边的青禾酒店，下午两点可以入住。", // 22
  "下个月去苏州看演出，阿杰负责带两张纸质门票。", // 23
  "阿杰生日是九月十二日，他一直想要一套水彩颜料。", // 24
]
const cases: [string, number[]][] = [
  // Direct requests, 1–12
  ["妈妈对什么过敏？", [1]],
  ["豆包能吃鸡肉吗？", [4]],
  ["我通勤的自行车胎压一般打多少？", [6]],
  ["锦绣苑什么时候能扔大件垃圾？", [8]],
  ["我家的路由器具体放哪了？", [9]],
  ["工作室的 NAS 哪天备份合同？", [11]],
  ["星河项目用哪个包管理器？", [12]],
  ["灯塔项目需要哪个版本的 Python？", [14]],
  ["我在 VS Code 里习惯用几个空格缩进？", [16]],
  ["妹妹的雅思写作目标是多少？", [18]],
  ["我学线性代数喜欢什么讲解顺序？", [19]],
  ["阿杰的生日是几月几号？", [24]],
  // Implicit requests, 13–24
  ["给老爸叫碗牛肉面，有什么配料得让商家别放？", [2]],
  ["我周四得送我妈去哪看眼睛，几点来着？", [3]],
  ["周末帮小夏遛狗，拿哪条绳子？", [5]],
  ["明早骑车上班，进车棚得带什么卡？", [7]],
  ["昨晚手机照片没同步好，我家那份相册副本平时几点跑？", [10]],
  ["人在家里打不开星河的预发站点，是不是漏了一步？", [13]],
  ["我自己那台苹果笔记本的芯片和内存是什么配置？", [15]],
  ["明早地铁上怎么安排我的日语弱项训练？", [17]],
  ["按老师的要求，我今天吉他基本功怎么练？", [20]],
  ["去杭州那趟车，我一早得赶到上海哪个站？", [21]],
  ["这回去杭州，行李最早几点能放进订好的客房？", [22]],
  ["苏州那场演出的入场凭证在谁手上？", [23]],
  // Multiple relevant notes, 25–30
  ["给爸妈一起点外卖，他俩各有什么忌口？", [1,2]],
  ["妈妈复查那天我去哪里接送她？顺便给她买吃的，要防哪种过敏原？", [1,3]],
  ["家里和工作室的两台 NAS 分别在什么时候备份什么？", [10,11]],
  ["我刚接手星河项目，装依赖和访问预发布环境分别要注意什么？", [12,13]],
  ["对比一下我和妹妹在准备的外语考试，我的薄弱项和她的目标是什么？", [17,18]],
  ["把我去杭州出差的车次时间和住宿安排汇总一下。", [21,22]],
  // No personal context needed, 31–42
  ["花生是坚果还是豆类？", []],
  ["香菜英文怎么说？", []],
  ["帮我写一首关于星河和灯塔的短诗。", []],
  ["Python 里如何判断一个数是素数？", []],
  ["NAS 这三个字母的英文全称是什么？", []],
  ["日语里猫怎么读？", []],
  ["苏州和杭州哪个城市面积更大？", []],
  ["同事小陈的生日是哪天？", []],
  ["妹妹的吉他老师叫什么名字？", []],
  ["我家打印机用哪个型号的墨盒？", []],
  ["把“明天上午开会”翻译成法语。", []],
  ["一公里等于多少米？", []],
]
// END OF SEALED CASES
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { defaultSettings, guessCategory } from '../src/shared/bond'
import { decisions } from '../src/shared/recall'

const sha = (input: string) => createHash('sha256').update(input).digest('hex')
const digest = sha(readFileSync(process.argv[1], 'utf8').split('// END OF SEALED CASES')[0])
if (digest !== '1d1e04c90f921d7a04f0853663788d8f59416d8f3dc2de692af03637b5043766') {
  throw new Error('Sealed notes, questions or answers have changed')
}
const settings = { ...defaultSettings, selective: true, maxRecall: 8 }
const memories = notes.map((text, i) => ({
  text, id: String(i + 1), enabled: true, pinned: false, category: guessCategory(text),
}))
const groups = ['直接', '含蓄', '多条', '无关']
const show = (ids: number[]) => ids.join(',') || '—'
function evaluate(fn: typeof decisions) {
  return cases.map(([query, expected], i) => {
    const result = fn(memories.map(m => ({...m})), {...settings}, query, '', guessCategory)
    const ids = result.filter(d => d.included).map(d => Number(d.memory.id)).sort((a,b) => a-b)
    if (new Set(ids).size !== ids.length || ids.length > settings.maxRecall ||
        ids.some(id => !Number.isInteger(id) || id < 1 || id > notes.length)) throw new Error(query)
    const fp = ids.filter(id => !expected.includes(id)).length
    const fnCount = expected.filter(id => !ids.includes(id)).length
    return {
      q: i+1, group: groups[i < 12 ? 0 : i < 24 ? 1 : i < 30 ? 2 : 3],
      query, expected, ids, exact: fp+fnCount === 0, tp: ids.length-fp, fp, fn: fnCount,
    }
  })
}
type Rows = ReturnType<typeof evaluate>
function summarize(label: string, rows: Rows) {
  for (const group of ['全部', ...groups]) {
    const subset = rows.filter(row => group === '全部' || row.group === group)
    const exact = subset.filter(row => row.exact).length
    const count = (key: 'tp'|'fp'|'fn') => subset.reduce((acc, row) => acc + row[key], 0)
    const tp = count('tp'), fp = count('fp'), fn = count('fn')
    const f1 = group === '无关' ? '—' : (200 * tp / (2 * tp + fp + fn)).toFixed(1) + '%'
    console.log('|', [label, group, exact + '/' + subset.length, tp, fp, fn, f1].join(' | '), '|')
  }
}
async function run() {
  const previous = process.argv[2]
  let old: Rows | undefined
  if (previous) {
    const mod = await import(pathToFileURL(resolve(previous)).href)
    old = evaluate(mod.decisions ?? mod.default.decisions)
  }
  const current = evaluate(decisions)
  console.log('| 版本 | 组别 | 完全一致 | TP | FP | FN | 微平均 F1 |')
  console.log('|---|---|---:|---:|---:|---:|---:|')
  if (old) summarize('v0.5', old)
  summarize('v0.6', current)
  console.log('\n| 题号 | 问句 | 应带入 | v0.5 | v0.6 |')
  console.log('|---:|---|---|---|---|')
  current.forEach((row, i) => {
    if (!row.exact || (old && !old[i].exact))
      console.log('|', [row.q, row.query, show(row.expected), old ? show(old[i].ids) : '未运行', show(row.ids)].join(' | '), '|')
  })
}
void run()

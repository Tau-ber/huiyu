// One independent query at a time. Only the IDs listed in its answer key may be sent.
// Use the same ordered, synthetic memory bank on every turn. No dialogue or model calls.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Memory } from '../src/shared/api'
import type { BondSettings } from '../src/shared/bond'

const bank = {
  meLatte: ['喜好', '我点桂花拿铁时要少糖。'],
  sisterLatte: ['喜好', '妹妹喝桂花拿铁一定要加冰。'],
  suLatte: ['习惯', '同事苏晴点桂花拿铁总会换成燕麦奶。'],
  dadRide: ['习惯', '爸爸每周六沿月牙湖骑车，一圈十五公里。'],
  meRide: ['习惯', '我骑车通勤走滨河绿道，单程六公里。'],
  dog: ['其他', '我养的边牧叫海盐，害怕鞭炮声。'],
  rabbit: ['其他', '室友的垂耳兔叫海盐，主食是提摩西草。'],
  podcast: ['工作与学习', '我的播客《海盐》每周日更新，主题是小城美食。'],
  classmate: ['其他', '同学林溪在珠海教陶艺。'],
  cousin: ['其他', '表姐林溪在洛阳当儿科护士。'],
  pineCafe: ['共同经历', '咱俩在松果咖啡馆讨论过海报配色。'],
  pineFont: ['工作与学习', '我设计的字体「松果」正在补齐繁体汉字。'],
  tunnel: ['目标', '我准备报名参加钱塘江过江隧道夜跑。'],
  textile: ['共同经历', '我们参观中国丝绸博物馆时看了染织工具展。'],
  robot: ['工作与学习', '我的毕业设计是仓储搬运机器人路径规划，导师建议先做仿真。'],
  vision: ['工作与学习', '师兄的课题是工业机器人视觉标定。'],
  volunteer: ['习惯', '我每月最后一个星期天下午去流浪动物救助中心做志愿者。'],
  film: ['目标', '我想考下国际中文教师证书，已经买了面试教材。'],
  noodle: ['喜好', '我爱吃番茄牛腩面，浇头越多越好。'],
  soup: ['喜好', '我不碰香菜，喝汤时也要挑出来。'],
  music: ['喜好', '我听现场音乐最偏爱爵士三重奏。'],
  book: ['喜好', '我睡前爱读本格推理小说。'],
  piano: ['习惯', '我练钢琴时用节拍器，从每分钟六十拍开始。'],
  filmFriend: ['喜好', '朋友阿梨最喜欢看黑白默片。'],
  studio: ['工作与学习', '我在风铃工作室做展览策划，主要负责布展。'],
  client: ['工作与学习', '甲方要求城市漫步地图的印刷稿按 A3 横版交付。'],
  french: ['工作与学习', '我上法语夜课用的课本是《你好，法语》。'],
  intern: ['工作与学习', '实习生小季负责整理访谈录音，周三交逐字稿。'],
  thesis: ['目标', '我给自己定的硕士论文初稿截止日是十月十五日。'],
  latex: ['工作与学习', '我的学位论文排版使用 XeLaTeX 和 ctexbook。'],
  wasm: ['工作与学习', '我的 Rust 音频插件用 wasm-pack 编译到浏览器。'],
  http: ['工作与学习', '团队的 Rust 网关选用了 Axum，监听端口是 4171。'],
  pg: ['工作与学习', '仓库看板的数据库是 PostgreSQL 16，查询工具用 DBeaver。'],
  front: ['工作与学习', '仓库看板前端使用 SvelteKit，包管理器是 pnpm。'],
  board: ['工作与学习', '我给阳台花盆做的浇水装置用的是 ESP32-S3。'],
  led: ['工作与学习', '楼道灯带控制板用 ESP32-C3，固件由小季维护。'],
} as const

type Id = keyof typeof bank
type Item = readonly [question: string, ...expected: Id[]]
const groups: Record<string, Item[]> = {
  主语: [
    ['帮我点一杯桂花拿铁，糖量选多少？', 'meLatte'],
    ['给妹妹买桂花拿铁，温度怎么选？', 'sisterLatte'],
    ['苏晴那份桂花拿铁用哪种奶？', 'suLatte'],
    ['我和妹妹各要一杯桂花拿铁，两杯分别备注啥？', 'meLatte', 'sisterLatte'],
    ['爸爸周末骑车绕哪个湖？', 'dadRide'],
    ['我平常骑车上班要走多远？', 'meRide'],
    ['对比我通勤和爸爸周六骑车的里程。', 'dadRide', 'meRide'],
    ['隔壁老顾骑车去哪儿上班？'],
    ['我弟点桂花拿铁会加冰吗？'],
  ],
  同名: [
    ['我家的狗海盐怕什么响声？', 'dog'],
    ['室友那只海盐平时喂什么草？', 'rabbit'],
    ['播客海盐每周哪天出新节目？', 'podcast'],
    ['海盐焦糖饼干里的黄油可以换吗？'],
    ['我的同学林溪在哪座城市教课？', 'classmate'],
    ['林溪是我表姐，她具体在哪个科室上班？', 'cousin'],
    ['两位林溪的职业各是什么？', 'classmate', 'cousin'],
    ['咱们在松果咖啡馆商量过什么？', 'pineCafe'],
    ['松果这套字还缺哪类汉字？', 'pineFont'],
  ],
  长词: [
    ['我想参加的钱塘江过江隧道夜跑办在哪条江？', 'tunnel'],
    ['那回逛中国丝绸博物馆，我们看的是什么展？', 'textile'],
    ['仓储搬运机器人路径规划这项毕设，老师让我先干什么？', 'robot'],
    ['师兄研究的工业机器人视觉标定跟我的仓储搬运机器人路径规划差在哪？', 'robot', 'vision'],
    ['我去流浪动物救助中心的固定时段？', 'volunteer'],
    ['国际中文教师证书面试，我准备了什么资料？', 'film'],
    ['中国国家博物馆的开放时间是几点？'],
    ['杭州钱塘江大桥建成于哪一年？'],
    ['流浪地球这部电影有哪些续集？'],
  ],
  省略: [
    ['浇水装置，用的哪块板来着？', 'board'],
    ['法语夜课，课本名？', 'french'],
    ['阿梨最爱哪种电影来着？', 'filmFriend'],
    ['仓库看板前端，装依赖用哪个？', 'front'],
    ['海盐那档节目，讲啥的？', 'podcast'],
    ['实习生的逐字稿，周几交？', 'intern'],
    ['刚才那个呢？'],
    ['他那份也要一样的吗？'],
    ['后来定的哪一天？'],
  ],
  喜好: [
    ['给我煮碗面，哪种浇头合我胃口？', 'noodle'],
    ['给我盛汤前要去掉什么配菜？', 'soup'],
    ['我明确不吃的绿叶调料叫什么？', 'soup'],
    ['下班想去听演出，按我的音乐口味挑一种组合。', 'music'],
    ['挑本我睡前会爱看的小说。', 'book'],
    ['按我的口味点碗面，再来份汤，分别有什么要求？', 'noodle', 'soup'],
    ['阿梨喜欢看彩色片还是黑白片？', 'filmFriend'],
    ['我对冰淇淋口味有没有说过什么？'],
    ['给客人介绍一下香菜的种植方法。'],
  ],
  工作学习: [
    ['我在哪家工作室任职，具体负责哪一块？', 'studio'],
    ['客户要的城市漫步地图是什么纸张规格？', 'client'],
    ['我在读的外语夜校学哪门语言？', 'french'],
    ['小季这周有哪项访谈整理任务？', 'intern'],
    ['我打算哪天前写完硕士论文的第一版？', 'thesis'],
    ['我的学位论文用哪套排版工具？', 'latex'],
    ['帮我整理一下我的论文进度目标和排版环境。', 'thesis', 'latex'],
    ['我练琴时节拍器先调到多少？', 'piano'],
    ['小学一年级学生怎么培养阅读兴趣？'],
  ],
  技术: [
    ['帮我回忆 Rust 音频插件用的构建工具。', 'wasm'],
    ['我们 Rust 网关的端口号是多少？', 'http'],
    ['我想连仓库看板的数据库，客户端和版本是啥？', 'pg'],
    ['仓库看板从数据库到前端都选了哪些技术？', 'pg', 'front'],
    ['我们用的 sveltekit 项目靠啥管理依赖？', 'front'],
    ['我哪项小制作选了 ESP32-S3？', 'board'],
    ['ESP32-C3 对应的那份固件谁维护？', 'led'],
    ['一次列出两个 ESP32 项目的芯片型号和用途。', 'board', 'led'],
    ['ESP8266 和 RP2040 的差异有哪些？'],
  ],
  无关联: [
    ['早呀，送我一句鼓劲的话吧。'],
    ['帮我把“海风吹动风铃”翻成英文。'],
    ['解释一下十进制怎么转十六进制。'],
    ['为什么有的植物种子像松果？'],
    ['帮我给播客主持人写一份通用采访提纲。'],
    ['给一段 Python 读取 CSV 的小例子。'],
    ['用两句话说明机器人的定义。'],
    ['推荐几个适合所有人的通勤安全提示。'],
    ['今天应该先收拾桌面还是先洗杯子？'],
  ],
}

const settings: BondSettings = {
  warmth: 3,
  detail: 3,
  initiative: 3,
  relationship: '',
  shareRelationship: false,
  selective: true,
  maxRecall: 3,
  suggestions: false,
}
// End of fixed cases. The checksum uses LF line endings even on Windows.
const frozen = '1b2c27cdf757f3d226a1b91b354cffab6c06c1d7ed151b3cc2c44e80437b0e8a'
const sha = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex')
const data = readFileSync(import.meta.filename, 'utf8')
  .replaceAll('\r\n', '\n')
  .split('// End of fixed cases.')[0]
assert.equal(sha(data), frozen, '评测输入或固定参数已改变')

const args = process.argv.slice(2)
const details = args.includes('--details')
const inputs = args.filter((s) => s !== '--details')
assert.ok(
  inputs.length <= 1 &&
    !inputs.some((s) => s.startsWith('-')) &&
    args.length === inputs.length + Number(details),
  '用法 tsx scripts/eval-recall.ts [本地召回实现路径] [--details]',
)
const path = inputs.length ? resolve(inputs[0]) : resolve(import.meta.dirname, '../src/shared/recall.ts')
const { decisions } = (await import(pathToFileURL(path).href)) as typeof import('../src/shared/recall')
assert.equal(typeof decisions, 'function')
console.log('固定题集 SHA-256', frozen)
console.log('召回实现 SHA-256', sha(readFileSync(path)))

const pool: Memory[] = Object.entries(bank).map(([id, [category, text]], index) => ({
  id,
  category,
  text,
  updated: 1700000000000 + index,
  pinned: false,
  enabled: true,
  origin: '手动',
}))
const categories = new Map(pool.map((m) => [m.text, m.category!]))
const unique = new Set<string>()
const stats = () => ({ n: 0, exact: 0, tp: 0, fp: 0, fn: 0, negative: 0, unexpected: 0 })
const total = stats()
const percent = (a: number, b: number) => (b ? ((100 * a) / b).toFixed(1) + '%' : '—')
const rows: Record<string, Record<string, string | number>> = {}
function addResult(name: string, s: ReturnType<typeof stats>) {
  rows[name] = {
    题数: s.n,
    全对: s.exact,
    应为空: s.negative,
    空题误发: s.unexpected,
    TP: s.tp,
    FP: s.fp,
    FN: s.fn,
    精确率: percent(s.tp, s.tp + s.fp),
    召回率: percent(s.tp, s.tp + s.fn),
    F1: percent(2 * s.tp, 2 * s.tp + s.fp + s.fn),
    整题命中: percent(s.exact, s.n),
  }
}
for (const [name, items] of Object.entries(groups)) {
  const part = stats()
  for (const [query, ...expected] of items) {
    assert.ok(!unique.has(query))
    unique.add(query)
    assert.equal(new Set(expected).size, expected.length)
    assert.ok(expected.length <= settings.maxRecall && expected.every((key) => Object.hasOwn(bank, key)))
    const decisionsForTurn = decisions(
      structuredClone(pool),
      { ...settings },
      query,
      '',
      (text) => categories.get(text) ?? '其他',
    )
    const got = decisionsForTurn.filter((d) => d.included).map((d) => d.memory.id)
    assert.ok(got.length <= settings.maxRecall && got.every((id) => Object.hasOwn(bank, id)))
    assert.equal(new Set(got).size, got.length)
    const tp = expected.filter((id) => got.includes(id)).length
    const fp = got.length - tp
    const fn = expected.length - tp
    for (const s of [part, total]) {
      s.n++
      s.tp += tp
      s.fp += fp
      s.fn += fn
      if (!fp && !fn) s.exact++
      if (!expected.length) {
        s.negative++
        if (got.length) s.unexpected++
      }
    }
    if (details) console.log(JSON.stringify({ name, query, expected, got, tp, fp, fn }))
  }
  addResult(name, part)
}
assert.equal(total.n, 72)
assert.equal(pool.length, 36)
addResult('总体', total)
console.table(rows)
console.log('不应带记忆却带入的题目比例', percent(total.unexpected, total.negative))

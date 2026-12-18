/** Offline, single-turn holdout. Treat this entire file (including the scorer) as frozen. */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const facts = [
  ['01', '喜好', '我喝咖啡只点热美式，不加糖。'],
  ['02', '喜好', '妹妹最喜欢的咖啡是冰燕麦拿铁。'],
  ['03', '喜好', '爸爸爱喝浓香型的铁观音。'],
  ['04', '喜好', '妈妈喝茶只喝白茶，尤其喜欢寿眉。'],
  ['05', '喜好', '我吃火锅偏爱番茄锅底。'],
  ['06', '喜好', '朋友阿柚吃火锅必点麻辣牛油锅。'],
  ['07', '其他', '我养的猫叫年糕，是一只橘猫。'],
  ['08', '其他', '我家阳台朝北，基本晒不到太阳。'],
  ['09', '习惯', '我每周六早上都会去河边慢跑五公里。'],
  ['10', '目标', '我想在年底的钢琴汇演上弹《小星星变奏曲》。'],
  ['11', '习惯', '我的 Python 项目一直用 uv 管理依赖。'],
  ['12', '工作与学习', '我写代码用的电脑运行 macOS，编辑器是 VS Code。'],
  ['13', '工作与学习', '我的个人博客用 Astro 和 TypeScript 开发。'],
  ['14', '工作与学习', '公司的库存管理后台用的是 Vue 3 和 Element Plus。'],
  ['15', '喜好', '帮我审查代码时，先列可能导致数据丢失的问题。'],
  ['16', '工作与学习', '我刚开始学 Rust，还没弄懂所有权。'],
  ['17', '目标', '我准备参加十二月的日语 N2 考试。'],
  ['18', '习惯', '我平时利用午休的二十分钟背日语单词。'],
  ['19', '习惯', '我练英语口语喜欢跟读纪录片里的对白。'],
  ['20', '工作与学习', '我在学素描，最近一直卡在透视上。'],
  ['21', '工作与学习', '白帆项目每周三下午给客户做演示。'],
  ['22', '工作与学习', '青苔项目每周五上午给客户做演示。'],
  ['23', '工作与学习', '白帆项目的设计负责人是小罗。'],
  ['24', '工作与学习', '青苔项目的设计负责人是阿慧。'],
  ['25', '喜好', '我的工作周报习惯按成果、风险、下周计划三个部分写。'],
  ['26', '共同经历', '上次我们一起给我的手工陶艺店取名叫泥燕。'],
  ['27', '共同经历', '我们曾一起规划了从苏州到湖州的环太湖骑行路线。'],
  ['28', '其他', '我家厨房只有电饭煲和电磁炉，没有烤箱。'],
] as const

// Each expected list is exhaustive. Each query starts with the same facts and no dialogue.
const cases: [string, string, string[]][] = [
  ['生活', '照我平时的口味，帮我写一句在咖啡店下单的话。', ['01']],
  ['人物', '我妹妹说想喝咖啡，给她带哪款最稳？', ['02']],
  ['人物', '帮我和妹妹各点一杯咖啡，还是老样子。', ['01', '02']],
  ['人物', '过节给我爸买茶叶，买什么品种合他口味？', ['03']],
  ['人物', '我妈那盒茶叶快见底了，帮我想想该买哪种。', ['04']],
  ['人物', '爸妈的茶叶分开装，两个罐子上分别写什么茶名？', ['03', '04']],
  ['生活', '今晚一个人涮火锅，按我喜欢的来，选哪种锅底？', ['05']],
  ['人物', '阿柚自己去吃火锅，她通常会选哪种锅底？', ['06']],
  ['人物', '我跟阿柚拼个鸳鸯锅，怎么点能照顾到两个人的口味？', ['05', '06']],
  ['生活', '给我家猫写一句带名字和毛色的自我介绍。', ['07']],
  ['生活', '按我家阳台的光照条件，推荐两盆绿植吧。', ['08']],
  ['生活', '我周六早晨一般有什么固定的运动安排？', ['09']],
  ['生活', '家里想做个蛋糕，按我现有的厨具能怎么做？', ['28']],
  ['生活', '之前咱们给陶艺小店起的名字是什么来着？', ['26']],
  ['生活', '上回咱俩聊过的骑行路线，起点终点分别在哪儿？', ['27']],
  ['编程', '按我的习惯，给 Python 项目加一个 requests 依赖，命令怎么写？', ['11']],
  ['编程', '想在我常用的代码编辑器里打开命令面板，按哪几个键？', ['12']],
  ['编程', '给我的个人博客加个文章目录组件，示例用我现在的技术栈。', ['13']],
  ['编程', '公司库存后台要做一个带分页的表格，用现有组件库怎么写？', ['14']],
  ['编程', '我让你帮忙做代码审查时，最希望你把哪类风险放在第一位？', ['15']],
  ['编程', '能按我目前的 Rust 水平，举例讲讲为什么传完 String 就不能再用了？', ['16']],
  ['编程', '我的 Python 工程想在平常的编辑器里调试，按我的依赖管理工具和操作系统写配置步骤。', ['11', '12']],
  ['编程', '个人博客和公司库存管理后台各用什么前端框架？', ['13', '14']],
  ['学习', '我年底要在钢琴汇演上弹哪首曲子？', ['10']],
  ['学习', '我报名备考的日语等级是哪一级，几月考？', ['17']],
  ['学习', '我一般什么时候背日语单词，一次背多久？', ['18']],
  ['学习', '照我平常背单词的时间，排一周针对我目标等级的日语词汇复习。', ['17', '18']],
  ['学习', '今天练英语口语，按我喜欢的练法给个十分钟流程。', ['19']],
  ['学习', '针对我最近画素描的难点，布置一道基础练习。', ['20']],
  ['工作', '白帆这周照常的话，什么时候给客户演示？', ['21']],
  ['工作', '青苔的例行客户演示在周几，上午还是下午？', ['22']],
  ['工作', '白帆有个设计稿等负责人拍板，我应该找谁？', ['23']],
  ['工作', '青苔这边负责设计的同事叫什么？', ['24']],
  ['工作', '帮我写个提醒，让白帆的设计负责人提前半天准备好每周的客户演示。写上称呼和演示时间。', ['21', '23']],
  ['工作', '列一下青苔和白帆两个项目各自的设计负责人。', ['23', '24']],
  ['工作', '按我的固定格式给个空白工作周报模板。', ['25']],
  ['无关', '中国古代的四大发明有哪些？', []],
  ['无关', '帮我把“会议临时取消了”翻译成法语。', []],
  ['无关', '解释一下咖啡豆深烘和浅烘在工艺上的区别。', []],
  ['无关', '我同事第一次喝茶，给他介绍一下六大茶类吧。', []],
  ['无关', '年糕这种食物主要用什么原料做？', []],
  ['无关', '从物理原理上解释，电磁炉是怎么加热的？', []],
  ['无关', 'Python 里的 list 和 tuple 有哪些区别？', []],
  ['无关', '给出一段纯 SQL，找出库存表里重复的商品编号。', []],
  ['无关', '“我在学日语”这句话用英语怎么说？只要译文。', []],
  ['无关', '诗句“孤帆远影碧空尽”里的帆指什么？', []],
  ['无关', '解释一下青苔为什么常见于潮湿的石头表面。', []],
  ['无关', '我弟弟最喜欢的咖啡是哪一款？', []],
]

type Decision = { memory: { id: string }, included: boolean }
async function main() {
  const scriptSha256 = createHash('sha256').update(readFileSync(resolve(process.argv[1]))).digest('hex')
  const ids = new Set<string>(facts.map(([id]) => id))
  if (ids.size !== facts.length || cases.length !== 48 || new Set(cases.map(([, query]) => query)).size !== cases.length)
    throw Error('Invalid fixture')
  for (const [group, query, expected] of cases) {
    if (new Set(expected).size !== expected.length || expected.some(id => !ids.has(id)) ||
      (group === '无关') !== (expected.length === 0)) throw Error(query)
  }
  const target = process.argv[2] ?? 'src/shared/recall.ts'
  const { decisions } = await import(pathToFileURL(resolve(target)).href)
  const rows = cases.map(([group, query, expected], index) => {
    const memories = facts.map(([id, category, text]) => ({
      id, category, text, updated: 1700000000000, enabled: true, pinned: false,
    }))
    const result: Decision[] = decisions(memories, { selective: true, maxRecall: 8 }, query, '', () => '其他')
    const actual = Array.from(new Set(result.filter(row => row.included === true).map(row => row.memory.id))).sort()
    const fp = actual.filter(id => !expected.includes(id))
    const fn = expected.filter(id => !actual.includes(id))
    return { n: index + 1, group, query, expected, actual, tp: expected.length - fn.length, fp, fn, exact: !fp.length && !fn.length }
  })
  const summarize = (subset: typeof rows) => {
    const tp = subset.reduce((sum, r) => sum + r.tp, 0)
    const fp = subset.reduce((sum, r) => sum + r.fp.length, 0)
    const fn = subset.reduce((sum, r) => sum + r.fn.length, 0)
    const ratio = (x: number, d: number) => d === 0 ? null : x / d
    return { questions: subset.length, exact: subset.filter(r => r.exact).length, tp, fp, fn,
      precision: ratio(tp, tp + fp), recall: ratio(tp, tp + fn), f1: ratio(2 * tp, 2 * tp + fp + fn) }
  }
  const negatives = rows.filter(r => !r.expected.length)
  console.log(JSON.stringify({ scriptSha256, target, memories: facts.length, overall: summarize(rows),
    related: summarize(rows.filter(r => r.expected.length)),
    unrelated: { questions: negatives.length, falsePositiveQuestions: negatives.filter(r => r.fp.length).length,
      falsePositiveIds: summarize(negatives).fp },
    byGroup: Object.fromEntries([...new Set(rows.map(r => r.group))].map(g => [g, summarize(rows.filter(r => r.group === g))])),
    rows }, null, 2))
}
main().catch(error => { console.error(error); process.exitCode = 1 })

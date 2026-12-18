import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { defaultSettings, guessCategory } from '../src/shared/bond'

// The fixture is sealed independently of the runner below. All details are fictional.
const fixture = {
  memories: {
    m01: '我叫周禾，平时叫我小禾就好。',
    m02: '我住在苏州，工作日坐地铁四号线上班。',
    m03: '我家的橘猫叫年糕，最喜欢玩羽毛逗猫棒。',
    m04: '我对腰果过敏，点甜品时要避开腰果。',
    m05: '我喝咖啡只点热拿铁，不加糖。',
    m06: '我习惯每周三下班后去青石馆打羽毛球。',
    m07: '我妈的生日是九月十八号，她喜欢栀子花。',
    m08: '我爸爱听评弹，周末常去老街的听雨茶馆。',
    m09: '同事林悦负责播客剪辑，交片前要她确认片尾。',
    m10: '表姐林悦在青岛开了家花店，店名叫春信。',
    m11: '我们组正在做「潮汐」播客，固定每周五中午更新。',
    m12: '潮汐播客的下一期采访修钟表的陆师傅，周二上午录音。',
    m13: '我用达芬奇给旅行视频调色，导出时选 4K。',
    m14: '我平时用 Python 做数据分析，图表一般用 matplotlib 画。',
    m15: '我学日语是为了明年去京都看展，最近在背五十音图。',
    m16: '我准备考大学英语六级，短板是听力。',
    m17: '我把护照收在书房靠窗的抽屉里。',
    m18: '备用钥匙放在玄关的绿色饼干盒里。',
    m19: '我最近在读《长安的荔枝》，刚看到第三章。',
    m20: '我喜欢单机解谜游戏，尤其是《机械迷城》。',
    m21: '我出差坐高铁习惯选靠过道的座位。',
    m22: '我订了下个月去厦门的机票，想逛沙坡尾。',
    m23: '我写周报习惯先列结论，再用三条要点说明进展。',
    m24: '和我解释数学概念时，先举一个具体例子再写公式。',
    m25: '我常用的笔记软件是 Obsidian，笔记库叫「拾贝」。',
    m26: '我每晚十点半睡前做拉伸，不刷手机。',
    m27: '我骑的公路车叫「闪电」，车架是深蓝色。',
    m28: '我在阳台种了薄荷，隔两天浇一次水。',
  },
  cases: [
    ['D01', '你平常应该怎么称呼我？', ['m01']],
    ['D02', '我上班坐地铁几号线来着？', ['m02']],
    ['D03', '我家猫叫什么名字？', ['m03']],
    ['D04', '我对哪种坚果过敏？', ['m04']],
    ['D05', '我的咖啡要不要加糖？', ['m05']],
    ['D06', '我每周哪天打羽毛球？', ['m06']],
    ['D07', '我妈生日是哪一天？', ['m07']],
    ['D08', '我爸经常去的茶馆叫什么？', ['m08']],
    ['D09', '我一般用什么工具给旅行视频调色？', ['m13']],
    ['D10', '我用 Python 分析数据，平时拿哪个库画图？', ['m14']],
    ['D11', '我为什么学日语？', ['m15']],
    ['D12', '我准备考的英语考试是哪一级？', ['m16']],
    ['D13', '我的护照放哪儿了？', ['m17']],
    ['D14', '我的备用钥匙收在哪里？', ['m18']],
    ['D15', '我最近在读的书是啥？', ['m19']],
    ['D16', '我最喜欢的解谜游戏是哪一款？', ['m20']],
    ['D17', '我买高铁票时习惯坐哪？', ['m21']],
    ['D18', '我下个月要飞去哪个城市？', ['m22']],
    ['D19', '我的笔记库叫什么？', ['m25']],
    ['D20', '我的公路车是什么颜色？', ['m27']],
    ['I01', '年糕的玩具买什么才对它胃口？', ['m03']],
    ['I02', '按照我的口味，帮我给咖啡店写一句点单备注。', ['m05']],
    ['I03', '周三下班我一般去哪儿运动？', ['m06']],
    ['I04', '想送我妈一束她喜欢的花，买什么好？', ['m07']],
    ['I05', '潮汐一般什么时候上线？', ['m11']],
    ['I06', '按我六级最弱的那一项，给我安排个练习。', ['m16']],
    ['I07', '《长安的荔枝》我看到哪儿了？', ['m19']],
    ['I08', '去厦门我说过想逛哪个地方？', ['m22']],
    ['I09', '按我一贯的写法，搭个周报框架。', ['m23']],
    ['I10', '用我喜欢的方式讲一下等差数列这个数学概念。', ['m24']],
    ['I11', '晚上临睡前我有什么习惯？', ['m26']],
    ['I12', '阳台上那盆薄荷多久浇一回？', ['m28']],
    ['M01', '我妈和我爸分别喜欢什么？', ['m07', 'm08']],
    ['M02', '咱们的播客固定更新时间和下一期录音时间分别是？', ['m11', 'm12']],
    ['M03', '我要复习日语和英语，现在各自的重点是什么？', ['m15', 'm16']],
    ['M04', '我出门要带护照和备用钥匙，分别去哪找？', ['m17', 'm18']],
    ['M05', '我坐高铁的座位偏好和喝咖啡的偏好你都记得吗？', ['m21', 'm05']],
    ['M06', '我周三下班后和每晚睡前各做什么运动？', ['m06', 'm26']],
    ['M07', '我的猫和公路车都起了名字，分别叫什么？', ['m03', 'm27']],
    ['M08', '我的笔记软件和视频调色软件分别是什么？', ['m25', 'm13']],
    ['A01', '同事林悦在团队里负责什么？', ['m09']],
    ['A02', '表姐林悦开的店叫什么？', ['m10']],
    ['A03', '我认识的两个林悦分别做什么工作？', ['m09', 'm10']],
    ['A04', '跟我一起做播客的那个林悦，交片前得找她确认什么？', ['m09']],
    ['A05', '我说的“闪电”是辆什么车？', ['m27']],
    ['A06', '青岛开花店的林悦跟我是什么关系？', ['m10']],
    ['N01', '年糕蒸多久口感比较软？', []],
    ['N02', '潮汐为什么会受月球引力影响？', []],
    ['N03', '闪电是怎么形成的？', []],
    ['N04', '苏州和青岛哪个城市更靠北？', []],
    ['N05', '怎么用 Python 把字符串转为整数？', []],
    ['N06', '咖啡里的拿铁和卡布奇诺有什么区别？', []],
    ['N07', '把“阳台上有一盆薄荷”翻译成英文。', []],
    ['N08', '请帮我把这句话改得礼貌一点：“周报写完没？”', []],
    ['N09', '17 乘 23 等于多少？', []],
    ['N10', '你记得我的手机是什么牌子吗？', []],
  ],
} as const

function sha256(data: string | Buffer) {
  return createHash('sha256').update(data).digest('hex')
}

const seal = sha256(JSON.stringify(fixture))
assert.equal(seal, 'a27d483ca1b823a9e16128ce0649d9680bedd0cde3b401db595c9e970a448ae5')
assert.equal(new Set(fixture.cases.map(([id]) => id)).size, fixture.cases.length)
const flags = process.argv.slice(2)
assert(
  flags.every((arg) => ['--baseline', '--json'].includes(arg)),
  '支持 --baseline 和 --json',
)
const file = new URL(
  flags.includes('--baseline') ? '../.tmp/v7/recall-v0.6.ts' : '../src/shared/recall.ts',
  import.meta.url,
)
const { decisions }: typeof import('../src/shared/recall') = await import(file.href)
const settings = { ...defaultSettings, selective: true, maxRecall: 8 }
const memories = Object.entries(fixture.memories).map(([id, text]) => ({
  id,
  text,
  enabled: true,
  pinned: false,
}))
const results = fixture.cases.map(([id, query, expected]) => {
  assert(expected.every((key) => Object.hasOwn(fixture.memories, key)))
  assert.equal(expected.length, new Set(expected).size)
  const rows = decisions(structuredClone(memories), { ...settings }, query, '', guessCategory)
  const actual = rows.filter((row) => row.included).map((row) => row.memory.id)
  assert.equal(actual.length, new Set(actual).size)
  assert(actual.every((key) => Object.hasOwn(fixture.memories, key)))
  return { id, query, expected: [...expected] as string[], actual }
})

function summarize(rows: typeof results) {
  let exact = 0,
    tp = 0,
    fp = 0,
    fn = 0,
    unrelated = 0,
    falseAlarms = 0
  for (const { expected, actual } of rows) {
    const hits = expected.filter((key) => actual.includes(key)).length
    tp += hits
    fp += actual.length - hits
    fn += expected.length - hits
    if (expected.length === hits && actual.length === hits) exact++
    if (!expected.length) {
      unrelated++
      if (actual.length) falseAlarms++
    }
  }
  const ratio = (n: number, d: number) => (d ? Number((n / d).toFixed(6)) : null)
  return {
    exact,
    total: rows.length,
    tp,
    fp,
    fn,
    precision: ratio(tp, tp + fp),
    recall: ratio(tp, tp + fn),
    f1: ratio(2 * tp, 2 * tp + fp + fn),
    falseAlarms,
    unrelated,
  }
}

function scores(rows: typeof results) {
  return {
    all: summarize(rows),
    ...Object.fromEntries(
      ['D', 'I', 'M', 'A', 'N'].map((group) => [
        group,
        summarize(rows.filter(({ id }) => id.startsWith(group))),
      ]),
    ),
  }
}

// Raw inclusion is scored first. A separate view isolates on-demand decisions
// by removing the unconditional form of address on both sides and its own query.
const withoutAddress = results
  .filter(({ id }) => id !== 'D01')
  .map((row) => ({
    ...row,
    actual: row.actual.filter((id) => id !== 'm01'),
    expected: row.expected.filter((id) => id !== 'm01'),
  }))
const report = {
  seal,
  recallHash: sha256(readFileSync(file)),
  bondHash: sha256(readFileSync(new URL('../src/shared/bond.ts', import.meta.url))),
  node: process.version,
  raw: scores(results),
  selective: scores(withoutAddress),
}
if (flags.includes('--json')) {
  console.log(JSON.stringify({ ...report, results }, null, 2))
} else {
  console.log('题集 SHA-256', seal)
  console.log('召回模块 SHA-256', report.recallHash)
  console.log('原始带入结果（56 题）')
  console.table(report.raw)
  console.log('仅按需项（双侧去掉 m01，排除单问称呼的 D01，55 题）')
  console.table(report.selective)
}

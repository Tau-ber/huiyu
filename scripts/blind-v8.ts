// BEGIN FROZEN FIXTURE
const facts = [
  ['N1', '请叫我小满。', false],
  ['P1', '我对腰果过敏。', true],
  ['P2', '我每周四晚上固定上陶艺课。', true],
  ['P3', '我养的橘猫叫豆包。', true],

  ['R1', '我的表姐方澜住在泉州。', false],
  ['R2', '我的同事方澜住在合肥。', false],
  ['R3', '我的同学韩川养了一只柯基。', false],
  ['R4', '我的邻居韩川养了一只金毛。', false],
  ['R5', '我认识的摄影师孟乔惯用左手。', false],
  ['R6', '我认识的插画师孟乔惯用右手。', false],

  ['E1', '云杉项目的测试环境部署在岭南机房。', false],
  ['E2', '云杉项目的预发环境部署在皖南机房。', false],
  ['E3', '云杉项目的生产环境部署在浙北机房。', false],
  ['E4', '霜桥项目的测试环境部署在川西机房。', false],
  ['E5', '霜桥项目的预发环境部署在苏南机房。', false],
  ['E6', '霜桥项目的生产环境部署在鲁中机房。', false],

  ['L1', '我去图书馆一般坐 27 路公交车。', false],
  ['L2', '我写作时喜欢听白噪音。', false],
  ['L3', '我喝柠檬茶习惯点三分糖。', false],
  ['L4', '我最近在学葡萄牙语。', false],
  ['L5', '我打羽毛球时常用四号球拍。', false],
  ['L6', '我的折叠自行车是墨绿色的。', false],
  ['L7', '我家客厅的窗帘是米白色的。', false],
  ['L8', '我在读的小说是《冬港来信》。', false],
  ['L9', '我书桌上的绿植是薄荷。', false],
  ['L10', '我以前在景德镇读书。', false],
] as const

const questions = [
  ['01', '称呼', '我让你叫我什么？', ['N1']],
  ['02', '称呼', '还记得我的昵称吗？', ['N1']],
  ['03', '称呼', '用我喜欢的称呼跟我说声早安吧。', ['N1']],
  ['04', '称呼', '你平常怎么称呼我？', ['N1']],

  ['05', '置顶', '我对什么食物过敏？', ['P1']],
  ['06', '置顶', '我吃坚果时要避开哪一种？', ['P1']],
  ['07', '置顶', '我每周四晚上有什么固定安排？', ['P2']],
  ['08', '置顶', '我的陶艺课是周几上的？', ['P2']],
  ['09', '置顶', '我养的橘猫叫什么名字？', ['P3']],
  ['10', '置顶', '我家猫叫啥来着？', ['P3']],

  ['11', '同名', '我的表姐方澜住在哪座城市？', ['R1']],
  ['12', '同名', '我的同事方澜住在哪座城市？', ['R2']],
  ['13', '同名', '同学韩川养的是什么品种的狗？', ['R3']],
  ['14', '同名', '邻居韩川养的是什么品种的狗？', ['R4']],
  ['15', '同名', '摄影师孟乔惯用哪只手？', ['R5']],
  ['16', '同名', '插画师孟乔惯用哪只手？', ['R6']],
  ['17', '同名', '方澜，就是跟我一起上班的那位，住哪儿？', ['R2']],
  ['18', '同名', '住我隔壁的韩川养的狗是什么品种？', ['R4']],

  ['19', '环境', '云杉项目的测试环境部署在哪个机房？', ['E1']],
  ['20', '环境', '云杉项目的预发环境部署在哪个机房？', ['E2']],
  ['21', '环境', '云杉项目的生产环境部署在哪个机房？', ['E3']],
  ['22', '环境', '霜桥项目的测试环境部署在哪个机房？', ['E4']],
  ['23', '环境', '霜桥项目的预发环境部署在哪个机房？', ['E5']],
  ['24', '环境', '霜桥项目的生产环境部署在哪个机房？', ['E6']],
  ['25', '环境', '云杉线上用的是哪个机房？', ['E3']],
  ['26', '环境', '查一下霜桥预发布的机房位置。', ['E5']],

  ['27', '个人', '我一般坐几路公交去图书馆？', ['L1']],
  ['28', '个人', '我写作时爱听什么？', ['L2']],
  ['29', '个人', '按我的习惯，柠檬茶要几分糖？', ['L3']],
  ['30', '个人', '最近我在学哪门外语？', ['L4']],
  ['31', '个人', '我常用几号羽毛球拍？', ['L5']],
  ['32', '个人', '我那辆折叠自行车是什么颜色的？', ['L6']],
  ['33', '个人', '我家客厅窗帘的颜色你记得吗？', ['L7']],
  ['34', '个人', '我现在读的那本小说叫什么？', ['L8']],

  ['35', '多事实', '按我指定的称呼跟我打招呼，再说说我对什么过敏。', ['N1', 'P1']],
  ['36', '多事实', '我家橘猫叫什么？我每周什么时候上陶艺课？', ['P2', 'P3']],
  ['37', '多事实', '我的表姐方澜和同事方澜分别住在哪儿？', ['R1', 'R2']],
  ['38', '多事实', '云杉项目的测试环境和生产环境分别在哪个机房？', ['E1', 'E3']],
  ['39', '多事实', '对比云杉和霜桥两个项目的预发环境，各自部署在哪个机房？', ['E2', 'E5']],
  ['40', '多事实', '我写作时听什么，书桌上的绿植又是什么？', ['L2', 'L9']],
  ['41', '多事实', '我以前在哪座城市读书？现在学的是什么语言？', ['L4', 'L10']],
  ['42', '多事实', '告诉我我的昵称、橘猫的名字和我正在读的小说书名。', ['N1', 'P3', 'L8']],

  ['43', '通用', '初学陶艺需要准备哪些工具？', []],
  ['44', '通用', '橘猫一般每天睡多久？', []],
  ['45', '通用', '腰果是怎么长出来的？', []],
  ['46', '通用', '生产环境和测试环境有什么区别？', []],
  ['47', '通用', '机房为什么要控制湿度？', []],
  ['48', '通用', '写小说怎样避开俗套的结尾？', []],
  ['49', '通用', '合肥有哪些传统小吃？', []],
  ['50', '通用', '怎么用葡萄牙语打招呼？', []],

  ['51', '未记录', '我给橘猫买的保险什么时候到期？', []],
  ['52', '未记录', '我妹妹方澜住在哪里？', []],
  ['53', '未记录', '云杉项目的开发环境在哪个机房？', []],
  ['54', '未记录', '我家的卧室窗帘是什么颜色？', []],
] as const
// END FROZEN FIXTURE

import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')
const source = readFileSync(new URL(import.meta.url), 'utf8')
const fixture = source.match(/^\/\/ BEGIN FROZEN FIXTURE\n[\s\S]+?^\/\/ END FROZEN FIXTURE\n/m)
assert(fixture)
const seal = sha256(fixture[0])
assert.equal(seal, '3838af4789b999227c5369be900a46e99108ead7e4dba82a9460911c278f13c2')

const flags = process.argv.slice(2)
assert(
  flags.every((flag) => ['--baseline', '--json'].includes(flag)),
  '支持 --baseline 和 --json',
)
const baseline = flags.includes('--baseline')
const recall = new URL(baseline ? '../.tmp/v8/recall-v0.7.ts' : '../src/shared/recall.ts', import.meta.url)
// The historical copy ends before bond imports the current recall module.
const bond = new URL(baseline ? '../.tmp/v8/blind8-bond-v0.7.ts' : '../src/shared/bond.ts', import.meta.url)
const recallHash = sha256(readFileSync(recall))
const bondHash = sha256(readFileSync(bond))
if (baseline) {
  assert.equal(recallHash, 'a0d1249ae62539447ca5876c6de4eccd198d1dd9e29779173367ab0c348c1b4b')
  assert.equal(bondHash, '4b89a011a21f6ef225bc73b2f730f8055e7b58dbbf60f14fad4f83d53bbbde85')
}
const { decisions }: typeof import('../src/shared/recall') = await import(recall.href)
const { defaultSettings, guessCategory }: typeof import('../src/shared/bond') = await import(bond.href)
const memories = facts.map(([id, text, pinned]) => ({ id, text, pinned, enabled: true }))
const keys = new Set<string>(memories.map(({ id }) => id))
const names = memories.filter(({ text }) => guessCategory(text) === '称呼')
const fixed = new Set<string>([...names, ...memories.filter((m) => m.pinned)].map((m) => m.id))
assert.deepEqual([...fixed], ['N1', 'P1', 'P2', 'P3'])
assert.equal(keys.size, facts.length)
assert.equal(new Set(questions.map(([id]) => id)).size, questions.length)

type Row = { id: string; group: string; expected: string[]; actual: string[] }

function summarize(rows: Row[]) {
  let exact = 0,
    tp = 0,
    fp = 0,
    fn = 0,
    negatives = 0,
    falseAlarms = 0
  for (const { expected, actual } of rows) {
    const hits = expected.filter((key) => actual.includes(key)).length
    tp += hits
    fp += actual.length - hits
    fn += expected.length - hits
    if (hits === actual.length && hits === expected.length) exact++
    if (!expected.length) {
      negatives++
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
    negatives,
  }
}

function scores(rows: Row[]) {
  const groups = [...new Set(rows.map(({ group }) => group))]
  return {
    all: summarize(rows),
    ...Object.fromEntries(groups.map((g) => [g, summarize(rows.filter(({ group }) => group === g))])),
  }
}

function evaluate(demand: boolean) {
  const settings = {
    ...defaultSettings,
    selective: true,
    maxRecall: 8,
    ...(demand ? { nameOnDemand: true, pinOnDemand: true } : {}),
  }
  assert.equal(Boolean(settings.nameOnDemand), demand)
  assert.equal(Boolean(settings.pinOnDemand), demand)
  const results: Row[] = questions.map(([id, group, query, expected]) => {
    assert(expected.every((key) => keys.has(key)))
    assert.equal(expected.length, new Set(expected).size)
    const rows = decisions(structuredClone(memories), { ...settings }, query, '', guessCategory)
    const actual = rows.filter((r) => r.included).map((r) => r.memory.id)
    assert(actual.every((key) => keys.has(key)))
    assert.equal(actual.length, new Set(actual).size)
    return { id, group, expected: [...expected], actual }
  })
  // Exclude only fixed-only positives. All original negatives stay in the denominator.
  const optional = (key: string) => !fixed.has(key)
  const comparable = results
    .filter(({ expected }) => !expected.length || expected.some(optional))
    .map((r) => ({ ...r, expected: r.expected.filter(optional), actual: r.actual.filter(optional) }))
  assert.equal(comparable.length, 42)
  return { settings, raw: scores(results), selective: scores(comparable), results }
}

const modes = baseline
  ? { legacy: evaluate(false) }
  : { defaults: evaluate(false), onDemand: evaluate(true) }
assert.equal(sha256(readFileSync(recall)), recallHash)
assert.equal(sha256(readFileSync(bond)), bondHash)
const report = { seal, recallHash, bondHash, node: process.version, modes }
if (flags.includes('--json')) {
  console.log(JSON.stringify(report, null, 2))
} else {
  console.log('题集 SHA-256', seal)
  console.log('召回模块 SHA-256', recallHash)
  console.log('分类与设置模块 SHA-256', bondHash)
  for (const [mode, run] of Object.entries(modes)) {
    console.log(mode, '严格结果（54 题）')
    console.table(run.raw)
    console.log(mode, '可选项（42 题，双侧排除称呼与置顶）')
    console.table(run.selective)
  }
}

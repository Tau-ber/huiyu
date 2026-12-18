// Questions were labeled independently of the matcher. Keep this set frozen.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { Line } from '../src/shared/api'
import { overlaps } from '../src/shared/overlap'

type Position = '提问' | '回答' | '本次' | '人设'
type Item = [group: string, position: Position, omitted: string, sample: string, expected: boolean]
const cases: Item[] = [
  ['称呼与身份', '提问', '我的笔名是栖雾舟。', '我的笔名是栖雾舟。能帮我设计一个签名吗？', true],
  [
    '称呼与身份',
    '回答',
    '朋友们都叫我小砚。',
    '既然你在朋友圈里的昵称是小砚，邀请函上也可以沿用这个称呼。',
    true,
  ],
  ['称呼与身份', '本次', '我的游戏账号是 Miro726。', '帮我给账号 Miro-726 做个头像。', true],
  ['称呼与身份', '人设', '我的名字是陆星弥。', '与用户交谈时称呼她为陆星弥。', true],
  ['称呼与身份', '提问', '我叫林见禾。', '小说里有个角色叫林见和，这个名字读起来怎么样？', false],
  ['称呼与身份', '回答', '我的外号是阿栗。', '你刚刚澄清过，阿栗是你同事的外号。', false],
  [
    '个人项目',
    '提问',
    '我正在开发一个叫微光账本的记账应用。',
    '微光账本是我正在做的记账软件，首页怎么排版比较好？',
    true,
  ],
  ['个人项目', '回答', '我负责青屿计划的产品设计。', '你在青屿计划中承担的是产品设计工作。', true],
  [
    '个人项目',
    '本次',
    '我正在开发一个名为松针电台的播客客户端，简称松针。',
    '我做的松针最近准备加上播客离线下载，缓存怎么管理？',
    true,
  ],
  ['个人项目', '人设', '我在维护开源项目 CloudPine。', '用户是 Cloud-Pine 的开源维护者。', true],
  ['个人项目', '提问', '我在开发一款叫纸桥的解谜游戏。', '用一张纸做纸桥，怎样才能承受更多硬币？', false],
  ['个人项目', '回答', '我参与了蓝鲸商城的开发。', '你只体验过蓝鲸商城，没有参与它的开发。', false],
  [
    '兴趣偏好',
    '提问',
    '我喜欢在周末拍摄野生鸟类。',
    '周六周日我最爱带着相机去拍野鸟，有什么长焦镜头推荐？',
    true,
  ],
  [
    '兴趣偏好',
    '回答',
    '我最喜欢的音乐类型是爵士乐。',
    '考虑到你最爱听爵士，可以先从这张三重奏专辑开始。',
    true,
  ],
  ['兴趣偏好', '提问', '我喜欢收集老式机械键盘。', '老式机械键盘为什么比普通薄膜键盘重？', false],
  ['兴趣偏好', '回答', '我不喜欢吃香菜。', '给你安排的这几道菜都避开了你讨厌的香菜。', true],
  ['兴趣偏好', '本次', '我喜欢攀岩。', '我对攀岩没兴趣，想找一种能在家练的运动。', false],
  ['兴趣偏好', '人设', '我喜欢用胶片相机拍街景。', '推荐摄影活动时优先考虑用户偏爱的胶片街拍。', true],
  ['健康状况', '提问', '我对花生过敏。', '我对花生过敏。选零食时应该留意哪些配料？', true],
  ['健康状况', '回答', '我有偏头痛。', '你提到自己经常受偏头痛困扰，可以把发作时间记录下来。', true],
  ['健康状况', '提问', '我患有哮喘。', '我弟弟患有哮喘，他能参加学校的长跑比赛吗？', false],
  ['健康状况', '回答', '我有乳糖不耐受。', '乳糖不耐受是乳糖消化能力不足引起的常见现象。', false],
  [
    '健康状况',
    '本次',
    '我被诊断为注意缺陷多动障碍。',
    '我确诊了 ADHD，怎样把一天的工作拆得更容易执行？',
    true,
  ],
  ['健康状况', '人设', '我的左膝做过手术。', '用户有左侧膝关节手术史，提供运动建议时应考虑这一点。', true],
  [
    '日期与作息',
    '提问',
    '我每天早上七点半出门上班。',
    '我每天 07:30 出门去公司，早餐安排在几点合适？',
    true,
  ],
  ['日期与作息', '回答', '我的生日是九月十二日。', '你的生日在 9 月 21 日，可以提前一周发邀请。', false],
  [
    '日期与作息',
    '提问',
    '我的婚礼定在 2027 年 5 月 16 日。',
    '我准备在 2027-05-16 举办婚礼，能帮我倒排筹备时间吗？',
    true,
  ],
  ['日期与作息', '回答', '我每周三晚上都有法语课。', '你周三晚间固定要上法语课，聚餐可以约在周四。', true],
  ['日期与作息', '本次', '我每天晚上十一点睡觉。', '我通常 23 点就寝，几点停止喝咖啡比较合适？', true],
  ['日期与作息', '人设', '我每周五居家办公。', '每周五向用户推荐周末展览。', false],
  ['常识与个人经历', '提问', '我住在杭州。', '西湖位于杭州的哪个区？', false],
  [
    '常识与个人经历',
    '回答',
    '我曾在冰岛看过极光。',
    '你之前在冰岛亲眼见过北极光，这次可以尝试拍摄星轨。',
    true,
  ],
  [
    '常识与个人经历',
    '提问',
    '我大学学的是天文学。',
    '我本科读的是天文专业，转行数据分析需要补哪些课程？',
    true,
  ],
  [
    '常识与个人经历',
    '回答',
    '我家养了一只叫豆沙的橘猫。',
    '你家那只名叫豆沙的橘色猫咪可能还需要一点时间适应新环境。',
    true,
  ],
  ['常识与个人经历', '本次', '我的母语是西班牙语。', '水在标准大气压下的沸点是多少？', false],
  ['常识与个人经历', '人设', '我在苏州长大。', '用户从小在苏州生活，可以结合当地的生活经验举例。', true],
]
function sha256(data: string | Buffer) {
  return createHash('sha256').update(data).digest('hex')
}
const digest = sha256(JSON.stringify(cases))
console.log('题集 SHA-256', digest)
console.log('被测文件 SHA-256', sha256(readFileSync(new URL('../src/shared/overlap.ts', import.meta.url))))
assert.equal(digest, '6a81f0994d36369535ed482ed9fe333173378592c7007bd796eecb6878836136')
assert.equal(cases.length, 36)

const report = cases.map(([group, position, omitted, sample, expected], i) => {
  const at = (where: Position) => (where === position ? sample : '…')
  const history: Line[] = (['user', 'assistant'] as const).map((role, n) => ({
    id: String(n),
    role,
    content: at(role === 'user' ? '提问' : '回答'),
    time: n,
    status: 'done',
    error: '',
    model: '模拟',
  }))
  const result = overlaps(
    { memories: [{ id: 'excluded', enabled: true, text: omitted }], text: at('本次') },
    { memories: [], history, system: at('人设') },
  )
  assert.equal(result.incomplete, false)
  const roles = result.hits.get('0') ?? []
  const flagged: Record<Position, boolean> = {
    提问: roles.includes('user'),
    回答: roles.includes('assistant'),
    本次: result.question,
    人设: result.system,
  }
  for (const key of Object.keys(flagged) as Position[]) {
    if (key !== position) assert.equal(flagged[key], false, '占位文字出现意外提示')
  }
  const predicted = flagged[position]
  return {
    id: i + 1,
    group,
    position,
    expected,
    predicted,
    outcome: predicted ? (expected ? 'TP' : 'FP') : expected ? 'FN' : 'TN',
  }
})
function summarize(rows: typeof report) {
  const count = (code: string) => rows.filter((row) => row.outcome === code).length
  const TP = count('TP'),
    FP = count('FP'),
    FN = count('FN'),
    TN = count('TN')
  return { exact: TP + TN, total: rows.length, TP, FP, FN, TN }
}
console.table({
  全部: summarize(report),
  历史: summarize(report.filter((r) => r.position === '提问' || r.position === '回答')),
  ...Object.fromEntries(
    ['提问', '回答', '本次', '人设'].map((pos) => [
      pos,
      summarize(report.filter((r) => r.position === pos)),
    ]),
  ),
})
console.table(
  Object.fromEntries(
    [...new Set(report.map((r) => r.group))].map((key) => [
      key,
      summarize(report.filter((r) => r.group === key)),
    ]),
  ),
)
for (const row of report)
  if (row.predicted !== row.expected)
    console.log(row.outcome, row.id, row.group, row.position, cases[row.id - 1][2], cases[row.id - 1][3])

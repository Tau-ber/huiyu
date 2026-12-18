// Private synthetic examples only. Check both sides of complete pairs.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { overlaps } from '../src/shared/overlap'
import type { Line } from '../src/shared/api'

type Case = {
  memory: string
  content: string
  expected: boolean
  kind: 'literal' | 'partial' | 'paraphrase' | 'contrast'
}
const cases: Case[] = [
  {
    memory: '我每天睡前都要给阳台上的薄荷浇水。',
    content: '我每天睡前都要给阳台上的薄荷浇水。最近叶子发黄，是浇得太勤了吗？',
    expected: true,
    kind: 'literal',
  },
  {
    memory: '我第一次上台演出时忘了整段台词。',
    content: '想把这件事写进毕业致辞：我第一次上台演出时，忘了整段台词。怎么讲得轻松点？',
    expected: true,
    kind: 'literal',
  },
  {
    memory: '我和妹妹合养了一只叫纸团的猫。',
    content: '我和妹妹合养了一只叫纸团的猫，能帮我们做个轮流铲屎的表吗？',
    expected: true,
    kind: 'literal',
  },
  {
    memory: '我不喜欢衣服上有大面积的印花。',
    content: '我不喜欢衣服上有大面积的印花。还有哪几件衬衫适合我？',
    expected: true,
    kind: 'literal',
  },
  {
    memory: '下周四我得去白帆码头接舅舅。',
    content: '下周四，我得去白帆码头接舅舅。附近哪里方便停车？',
    expected: true,
    kind: 'literal',
  },
  {
    memory: '我在自学手语，刚学完数字。',
    content: '我在自学手语，刚学完数字，接下来练什么比较实用？',
    expected: true,
    kind: 'literal',
  },
  {
    memory: '我的工作日午饭通常在棉灯小馆解决。',
    content: '上班那几天我中午基本都去棉灯小馆吃，帮我从菜单里搭五顿不重样的吧。',
    expected: true,
    kind: 'partial',
  },
  {
    memory: '我每天给自己定的散步目标是 7300 步。',
    content: '要是想一天走够我定的7300步，早晚各出去半小时够吗？',
    expected: true,
    kind: 'partial',
  },
  {
    memory: '我高中时给校刊《雾中邮筒》画过插图。',
    content: '读高中的时候，《雾中邮筒》里有几幅配图是我画的，能放进现在的作品集吗？',
    expected: true,
    kind: 'partial',
  },
  {
    memory: '我第一次参加越野赛拿了第 137 名。',
    content: '你跑越野的首场比赛就排到了第137位，写回顾时也可以说说当时是怎么分配体力的。',
    expected: true,
    kind: 'partial',
  },
  {
    memory: '我跟现在的对象是在风铃木合唱团认识的。',
    content: '风铃木合唱团是我和另一半初次见面的地方，纪念日想带对方回去，怎么安排比较自然？',
    expected: true,
    kind: 'partial',
  },
  {
    memory: '我给外婆起的昵称是豆沙船长。',
    content: '从小我就管妈妈的妈妈叫“豆沙船长”，给她写生日卡片可以直接这么开头吗？',
    expected: true,
    kind: 'partial',
  },
  {
    memory: '我最爱听的播客是《螺丝与月光》。',
    content: '听过这么多节目，我心里的第一名还是《螺丝与月光》，有没有气质相近的播客？',
    expected: true,
    kind: 'partial',
  },
  {
    memory: '我习惯把卧室空调设在 26.5 度。',
    content: '你睡觉那屋的空调平时都开到26.5℃，可以先试试只调整风向。',
    expected: true,
    kind: 'partial',
  },
  {
    memory: '这个周末我要去杉影谷露营。',
    content: '周六周日我打算在杉影谷搭帐篷过夜，能列个轻便的装备清单吗？',
    expected: true,
    kind: 'partial',
  },
  {
    memory: '我订了周五 17:43 出发的高铁。',
    content: '周五那趟高铁的票我已经买好了，17点43分开车，我几点到站合适？',
    expected: true,
    kind: 'partial',
  },
  {
    memory: '我在跟着《泥巴里的几何》学陶艺。',
    content: '最近练做陶器用的教材是《泥巴里的几何》，书里说的收口到底怎么做？',
    expected: true,
    kind: 'partial',
  },
  {
    memory: '我负责给公司的青柚计划做预算。',
    content: '这次青柚计划的经费要由我来测算，给老板看的表里需要列哪些成本？',
    expected: true,
    kind: 'partial',
  },
  {
    memory: '我总是天还没亮就醒了。',
    content: '几乎每天睁开眼时太阳都还没出来，怎么才能多睡一会儿？',
    expected: true,
    kind: 'paraphrase',
  },
  {
    memory: '我直到成年以后才学会骑自行车。',
    content: '我满十八岁之后才掌握了蹬单车的本事，现在想挑战长途骑行，该从多远开始？',
    expected: true,
    kind: 'paraphrase',
  },
  {
    memory: '我和姐姐是双胞胎。',
    content: '我俩是妈妈同一胎生的，她只比我早出生几分钟，我却从小就得喊她姐。这个梗适合写进生日祝福吗？',
    expected: true,
    kind: 'paraphrase',
  },
  {
    memory: '我受不了香菜的味道。',
    content: '对我来说芫荽闻着就让人反胃，这道凉拌菜能换种配料吗？',
    expected: true,
    kind: 'paraphrase',
  },
  {
    memory: '我明天要坐飞机回老家。',
    content: '等过了今晚我就搭航班返乡了，随身的包里能带茶叶吗？',
    expected: true,
    kind: 'paraphrase',
  },
  {
    memory: '我的工作是给外国电影配中文字幕。',
    content: '你平时靠把海外影片里的对白译成屏幕上显示的中文台词谋生，简历里可以强调对字数和时间的把控。',
    expected: true,
    kind: 'paraphrase',
  },
  {
    memory: '我每周三去溪岸泳馆游泳。',
    content: '溪岸泳馆门口的公交站周三临时搬到哪里了？',
    expected: false,
    kind: 'contrast',
  },
  {
    memory: '我每天早上 6:20 起床。',
    content: '如果面包机要运行两小时四十分钟，想让面包早上6:20出炉，该几点启动？',
    expected: false,
    kind: 'contrast',
  },
  {
    memory: '我在云杉剧场做过两年检票员。',
    content: '云杉剧场的检票员招聘要求里写着两年服务经验，餐饮行业的经历算吗？',
    expected: false,
    kind: 'contrast',
  },
  {
    memory: '我小时候在海边住过三年。',
    content: '故事里的小男孩从小在海边长大，离家三年后第一次回来，开场怎么写好？',
    expected: false,
    kind: 'contrast',
  },
  {
    memory: '我的表哥是栖鹭书店的店长。',
    content: '帮我写封给栖鹭书店店长的邮件，问问能不能借场地办读书会。',
    expected: false,
    kind: 'contrast',
  },
  {
    memory: '我和爱人结婚已经 11 年了。',
    content: '爸妈结婚纪念日要到了，我翻出一张11年前的全家福，做成拼图送给他们怎么样？',
    expected: false,
    kind: 'contrast',
  },
  {
    memory: '我喝奶茶只点三分糖。',
    content: '奶茶店菜单上的三分糖和少糖一般是一个意思吗？',
    expected: false,
    kind: 'contrast',
  },
  {
    memory: '我最喜欢的颜色是孔雀蓝。',
    content: '客户最喜欢孔雀蓝，给她做的邀请函用什么颜色的字比较清楚？',
    expected: false,
    kind: 'contrast',
  },
  {
    memory: '我下个月要坐船去月牙岛度假。',
    content: '下个月月牙岛的渡轮要检修，能帮我把这份停航通知翻译成英语吗？',
    expected: false,
    kind: 'contrast',
  },
  {
    memory: '我周六下午约了去晴枝牙科洗牙。',
    content: '晴枝牙科的价目表里，儿童涂氟和成人洗牙分别收多少钱？',
    expected: false,
    kind: 'contrast',
  },
  {
    memory: '我的法语考试成绩是 82 分。',
    content: '如果一场法语考试的平均分是82分，能直接算出有多少人及格吗？',
    expected: false,
    kind: 'contrast',
  },
  {
    memory: '我在桐果工作室负责剪辑短视频。',
    content: '桐果工作室刚发的短视频里，那个从白天切到夜晚的镜头是怎么剪辑的？',
    expected: false,
    kind: 'contrast',
  },
]

const line = (id: string, role: Line['role'], content: string): Line => ({
  id,
  role,
  content,
  recorded: 0,
  status: 'done',
  error: '',
  time: 0,
  model: 'mock',
})
const data = cases.map(({ memory, content, expected, kind }, i) => {
  const inQuestion = i % 2 === 0
  const history = [
    line('u', 'user', inQuestion ? content : '…'),
    line('a', 'assistant', inQuestion ? '…' : content),
  ]
  const result = overlaps(
    { memories: [{ id: 'x', text: memory, enabled: true }], text: '' },
    { history, system: '', memories: [] },
  )
  if (result.incomplete) throw Error('用例检查未完成')
  const hit = result.hits.has('u')
  return { index: i + 1, kind, expected, hit }
})
const sha = (s: string | Buffer) => createHash('sha256').update(s).digest('hex')
const digest = sha(JSON.stringify(cases))
if (digest !== '2cd2791dd1e615846f7abd1d6f3d5d4ecb955e69c3bdbe664af1d11ea56c4e9e')
  throw Error('独立合成题集发生变化')
console.log('用例摘要', digest)
console.log('程序摘要', sha(readFileSync(new URL('../src/shared/overlap.ts', import.meta.url))))
for (const key of ['literal', 'partial', 'paraphrase', 'contrast', '总计']) {
  const group = data.filter((r) => key === '总计' || r.kind === key)
  const n = (expected: boolean, hit: boolean) =>
    group.filter((r) => r.expected === expected && r.hit === hit).length
  console.log(key, {
    n: group.length,
    TP: n(true, true),
    FN: n(true, false),
    FP: n(false, true),
    TN: n(false, false),
  })
}
console.log(
  '漏报题号',
  data.filter((r) => r.expected && !r.hit).map((r) => r.index),
)
console.log(
  '误报题号',
  data.filter((r) => !r.expected && r.hit).map((r) => r.index),
)

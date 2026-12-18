import test from 'node:test'
import assert from 'node:assert/strict'
import { context, chosen, type State, type Memory } from '../src/shared/api'
import { defaultSettings, explainRecall, guessCategory, recall, tone } from '../src/shared/bond'

// Frozen v0.3 baseline. Keep this implementation independent of the new matcher.
function terms(text: string) {
  const parts =
    text
      .normalize('NFKC')
      .toLowerCase()
      .replace(/我(?:最|很|比较)?(?:不喜欢|喜欢|偏爱|爱吃|讨厌|习惯|打算|想学|在学)/g, ' ')
      .match(/[\p{Script=Han}]+|[a-z0-9][a-z0-9_+#-]*/gu) ?? []
  const tokens = new Set<string>()
  for (const part of parts) {
    if (/^[a-z0-9]/.test(part)) {
      if (part.length > 1 || part === 'c' || part === 'r') tokens.add(part)
    } else {
      for (let i = 1; i < part.length; i++) {
        const pair = part.slice(i - 1, i + 1)
        if (
          !/^(我的|你的|这个|那个|我们|记得|什么|怎么|一下|一个|可以|喜欢|我想|我在|想要|一起|我是|帮我|之前)$/.test(
            pair,
          )
        )
          tokens.add(pair)
      }
    }
  }
  return tokens
}

const cues: Record<string, RegExp> = {
  喜好: /喜好|偏好|喜欢什么|爱吃什么|讨厌什么/,
  目标: /目标|计划|打算/,
  习惯: /习惯|作息/,
  工作与学习: /工作|职业|专业|学习|项目/,
  共同经历: /一起|经历|共同|回忆|上次|我们做过/,
}
function legacy(s: State, query = ''): { memories: Memory[]; prompt: string } {
  const owner = s.people.find((p) => p.id === s.person)
  const room = s.rooms.find((r) => r.id === s.room)
  if (!owner || !room || owner.paused || room.omitMemory) return { memories: [], prompt: '' }
  const settings = s.bond.settings
  const prompt = tone(settings, s.bond.relationship)
  const active = s.memories.filter((m) => m.enabled)
  if (!settings.selective) return { memories: active, prompt }

  const wanted = terms(query)
  const always: Memory[] = []
  const ranked: { memory: Memory; hits: number }[] = []
  for (const memory of active) {
    const category = memory.category ?? guessCategory(memory.text)
    if (memory.pinned || category === '称呼') {
      always.push(memory)
      continue
    }
    let hits = cues[category]?.test(query) ? 1 : 0
    for (const word of terms(memory.text)) if (wanted.has(word)) hits += 2
    if (hits) ranked.push({ memory, hits })
  }
  ranked.sort((a, b) => b.hits - a.hits || (b.memory.updated ?? 0) - (a.memory.updated ?? 0))
  return { memories: always.concat(ranked.slice(0, settings.maxRecall).map((item) => item.memory)), prompt }
}

const samples: [string, string, string][] = [
  ['tea', '喜好', '我喜欢乌龙茶'],
  ['music', '喜好', '我喜欢听交响乐'],
  ['mango', '喜好', '我爱吃芒果'],
  ['coffee', '喜好', '我不喜欢浓咖啡'],
  ['celery', '喜好', '我讨厌吃香菜'],
  ['language', '目标', '我的目标是学好日语，参加能力考试'],
  ['keyboard', '目标', '我计划完成机械键盘项目'],
  ['bike', '习惯', '我习惯周末骑自行车'],
  ['plant', '习惯', '我每天早上给多肉浇水'],
  ['ts', '工作与学习', '我正在学习 TypeScript'],
  ['node', '工作与学习', '开发工具用 Node.js'],
  ['vue', '工作与学习', '前端项目使用 Vue.js'],
  ['cpp', '工作与学习', '我的编程练习用 C++'],
  ['java', '工作与学习', '后端用 Java 写接口'],
  ['js', '工作与学习', '我在学 JavaScript 的异步函数'],
  ['job', '工作与学习', '我的职业是软件工程师'],
  ['mountain', '共同经历', '我们一起爬过黄山'],
  ['first', '共同经历', '我们一起跑通了第一个程序'],
  ['match', '共同经历', '我们一起在球赛上看过乌龙球'],
  ['garden', '其他', '我在阳台养了一盆薄荷'],
  ['coding', '工作与学习', '排查过 SQLITE_BUSY 错误，示例代码 const value = null'],
  ['build', '共同经历', '我们一起修复过键盘的固件问题'],
]

function fixture() {
  return {
    person: 'star',
    room: 'room',
    mode: '陪伴',
    limit: 8,
    people: [{ id: 'star', name: '星遥', prompt: '保持自然', paused: false }],
    rooms: [{ id: 'room', omitMemory: 0 }],
    lines: [],
    bond: {
      settings: { ...defaultSettings, selective: true, maxRecall: 8 },
      relationship: '初见',
      candidates: [],
    },
    memories: samples.map(([id, category, text], i) => ({
      id,
      category,
      text,
      updated: 100 + i,
      enabled: true,
    })),
  } as unknown as State
}
const ids = (list: Memory[]) => list.map((m) => m.id)
type Example = [query: string, wanted: string[]]
const examples: Record<string, Example[]> = {
  日常: [
    ['聊聊乌龙茶吧。', ['tea']],
    ['我喜欢乌龙茶', ['tea']],
    ['你知道交响乐吗', ['music']],
    ['周末骑自行车合适吗', ['bike']],
    ['多肉浇水要注意什么', ['plant']],
    ['薄荷适合室内种吗', ['garden']],
    ['我想学日语', ['language']],
    ['机械键盘的手感怎么样', ['keyboard', 'build']],
    ['我的目标是什么', ['language', 'keyboard']],
    ['我有哪些习惯？', ['bike', 'plant']],
    ['我的职业是什么？', ['job']],
    ['我有什么作息习惯？', ['bike', 'plant']],
  ],
  喜好与否定: [
    ['我喜欢什么？', ['tea', 'music', 'mango']],
    ['我不喜欢什么？', ['coffee', 'celery']],
    ['还记得我讨厌什么吗', ['coffee', 'celery']],
    ['我爱吃什么？', ['mango']],
    ['我喜欢什么饮料？', ['tea']],
    ['我的喜好有哪些', ['tea', 'music', 'mango', 'coffee', 'celery']],
    ['我不喜欢乌龙茶', []],
    ['我喜欢浓咖啡', []],
    ['我不喜欢浓咖啡', ['coffee']],
    ['不想聊乌龙茶，聊交响乐', ['music']],
    ['这次不要带入咖啡，讲讲黄山。', ['mountain']],
    ['先别提我的目标', []],
    ['不要提咖啡，我喜欢什么？', ['tea', 'music', 'mango']],
    ['我喜欢芒果，但是不喜欢浓咖啡', ['mango', 'coffee']],
  ],
  共同经历: [
    ['还有什么共同经历', ['mountain', 'first', 'match', 'build']],
    ['你还记得我们一起做过什么吗？', ['mountain', 'first', 'match', 'build']],
    ['上次黄山的经历', ['mountain']],
    ['我们一起看过的乌龙球', ['match']],
    ['回忆一下固件修复', ['build']],
    ['你还记得我们一起跑通的第一个程序吗', ['first']],
    ['我们一起喝杯水吧', []],
    ['一起研究一下这个问题', []],
    ['你上次怎么说的？', []],
    ['回忆是什么意思', []],
  ],
  编程: [
    ['typescript.', ['ts']],
    ['ＴｙｐｅＳｃｒｉｐｔ 这个报错怎么解决', ['ts']],
    ['Java 的接口怎么写', ['java']],
    ['JavaScript 异步调用？', ['js']],
    ['Node.js 的模块机制', ['node']],
    ['Vue.js 项目问题', ['vue']],
    ['Next.js 项目报错', []],
    ['C++ 编程', ['cpp']],
    ['C# 编程', []],
    ['SQLITE_BUSY 是什么', ['coding']],
    ['const value = null', []],
    ['写个程序看看', []],
    ['这个项目出错了', []],
    ['帮我做个学习计划', []],
    ['我想学习 Rust', []],
  ],
  负例与边界: [
    ['怎么修自行车', ['bike']],
    ['今天做什么好', []],
    ['继续', []],
    ['你好', []],
    ['请帮我制定工作计划', []],
    ['这个目标怎么制定？', []],
    ['我是第一次用这个程序', []],
    ['今天你喜欢什么？', []],
    ['我的植物怎么样了', ['plant', 'garden']],
    ['我平时喜欢喝什么', ['tea']],
    ['我想喝茶', ['tea']],
    ['学一门外语', ['language']],
    ['我在做的项目是什么？', ['vue', 'keyboard']],
  ],
  补充样本: [
    ['我之前打算做什么？', ['language', 'keyboard']],
    ['我以前想考什么？', ['language']],
    ['你知道乌龙茶是什么吗？', ['tea']],
    ['JavaScript原型链', ['js']],
    ['C++ 代码审查', ['cpp']],
    ['今天是学日语还是 TypeScript', ['language', 'ts']],
    ['我们当时遇到了什么固件问题', ['build']],
    ['聊聊上周工作', []],
    ['我喜欢哪种水果', ['mango']],
    ['不用考虑机械键盘，改聊黄山', ['mountain']],
    ['昨天写的程序有什么错误', []],
    ['一起看看我的旅行计划吧', []],
    ['我的电脑适合编程吗？', []],
    ['我们第一次跑的那个程序是什么', ['first']],
    ['我习惯周末做什么', ['bike']],
    ['喝乌龙茶有什么注意事项', ['tea']],
  ],
  歧义与变体: [
    ['乌龙茶还是乌龙球？', ['tea', 'match']],
    ['我的同事喜欢乌龙茶，与我无关', []],
    ['日语怎么说谢谢', ['language']],
    ['黄山毛峰好喝吗', []],
    ['球赛几点开始？', []],
    ['我喜欢什么音乐？', ['music']],
    ['我的口味偏好有哪些？', ['tea', 'mango', 'coffee', 'celery']],
    ['我不喝浓咖啡，爱吃芒果。', ['coffee', 'mango']],
    ['在阳台上种的是什么？', ['garden']],
    ['你还记得我平时不碰什么菜吗？', ['celery']],
    ['不想聊编程，黄山看日出？', ['mountain']],
    ['不要带入记忆，查一下 Node.js', []],
    ['安装 Nodejs', ['node']],
    ['从 Java 迁移到 C++', ['java', 'cpp']],
    ['我在跑 Java 项目，别提 JavaScript', ['java']],
    ['SQLite 锁定怎么处理', ['coding']],
    ['听说 C# 也支持 async', []],
    ['今天修车时碰到什么问题？', []],
    ['我近期在忙哪件事？', ['keyboard', 'language']],
    ['那天我们一起做的键盘还好吗', ['keyboard', 'build']],
  ],
}

test('合成评测 · v0.3 与当前版使用相同的记忆、分类、上限与人工预期', () => {
  const s = fixture()
  const totals = [
    { tp: 0, fp: 0, fn: 0, exact: 0 },
    { tp: 0, fp: 0, fn: 0, exact: 0 },
  ]
  const regressions: string[] = []
  let n = 0
  for (const [group, rows] of Object.entries(examples)) {
    const correct = [0, 0]
    for (const [query, wanted] of rows) {
      n++
      const baseline = ids(legacy(s, query).memories)
      const result = ids(recall(s, query).memories)
      const rows = explainRecall(s, query)
      assert.equal(rows.length, s.memories.length)
      assert.deepEqual(ids(rows.filter((r) => r.included).map((r) => r.memory)), result)
      const exact = [baseline, result].map((hits, i) => {
        const matched = hits.filter((id) => wanted.includes(id)).length
        totals[i].tp += matched
        totals[i].fp += hits.length - matched
        totals[i].fn += wanted.length - matched
        const ok = matched === hits.length && matched === wanted.length
        if (ok) {
          totals[i].exact++
          correct[i]++
        }
        return ok
      })
      if (exact[0] && !exact[1]) regressions.push(query)
      if (!exact[1] && process.env.SU7_RECALL_DETAILS) console.log({ query, wanted, baseline, result })
      // No topic should be introduced without v0.3 candidate evidence.
      const eligible = legacy(
        { ...s, bond: { ...s.bond, settings: { ...s.bond.settings, maxRecall: s.memories.length } } },
        query,
      )
      assert.ok(
        result.every((id) => ids(eligible.memories).includes(id)),
        query,
      )
    }
    console.log(group, rows.length, correct)
  }
  console.log({ n, totals, regressions })
  assert.equal(n, 100)
  assert.deepEqual(totals[0], { tp: 90, fp: 175, fn: 12, exact: 35 })
  assert.ok(totals[1].tp >= 89)
  assert.equal(totals[1].fp, 0)
  assert.ok(totals[1].exact >= 89)
})

test('解释与 HTTP 上下文同序，不改变原文、不发送原因，不允许摘选被排除的记忆', () => {
  const s = fixture()
  s.bond.settings.maxRecall = 1
  s.memories.unshift(
    { id: 'name', text: '叫我 Marlow', enabled: true },
    { id: 'pin', text: '固定', enabled: true, pinned: true },
  )
  s.memories.push({ id: 'off', text: '已停用的内容', enabled: false, pinned: true })
  s.memories[2].source = {
    line: 'private-line',
    room: 'private-room',
    title: '私有标题',
    mode: s.mode,
    time: 100,
    role: 'user',
  }
  const before = structuredClone(s)
  const query = '乌龙茶和咖啡'
  const rows = explainRecall(s, query)
  const reason = (id: string) => rows.find((row) => row.memory.id === id)?.reason
  const preview = context(s, false, query)
  assert.equal(rows.length, s.memories.length)
  assert.deepEqual(ids(rows.filter((r) => r.included).map((r) => r.memory)), ['name', 'pin', 'tea'])
  assert.deepEqual(
    rows.slice(0, 3).map((r) => r.memory),
    preview.memories,
  )
  assert.deepEqual(
    rows.slice(0, 3).map((r) => r.reason),
    ['称呼', '置顶', '匹配「乌龙茶」'],
  )
  assert.equal(reason('coffee'), '已达上限')
  assert.equal(reason('match'), '没有匹配')
  assert.equal(reason('off'), '已停用')
  assert.doesNotMatch(preview.system, /匹配「|按需召回|咖啡|乌龙球|私有标题|private-room|private-line/)
  assert.throws(() => chosen(preview, { turns: [], memories: ['off'], preference: false }))
  assert.deepEqual(s, before)
})

test('非选择模式保留启用项原序，角色和会话暂停优先于固定项与相处偏好', () => {
  const s = fixture()
  const fixed = s.memories[5]
  fixed.pinned = true
  s.memories[0].enabled = false
  s.bond.settings.warmth = 5
  s.bond.settings.selective = false
  assert.deepEqual(ids(recall(s, '').memories), ids(s.memories.slice(1)))
  assert.equal(explainRecall(s).at(-1)?.reason, '已停用')
  s.bond.settings.selective = true
  assert.deepEqual(ids(recall(s).memories), [fixed.id])
  for (const scope of ['role', 'room', 'missing']) {
    s.people[0].paused = scope === 'role'
    s.rooms[0].omitMemory = Number(scope === 'room')
    if (scope === 'missing') s.room = 'removed'
    assert.deepEqual(recall(s, '日语'), { memories: [], prompt: '' })
    assert.ok(explainRecall(s, '日语').every((r) => !r.included))
  }
})

test('宽泛问题不能触发全类，明确的偏好方向、共同经历与代码符号互相区分', () => {
  const s = fixture()
  const selected = (query: string) => ids(recall(s, query).memories).sort()
  assert.deepEqual(selected('能一起看看这段项目代码吗'), [])
  assert.deepEqual(selected('计划'), [])
  s.memories.push({ id: 'neutral', text: '口味清淡', category: '喜好', enabled: true })
  assert.deepEqual(selected('我不喜欢什么'), ['celery', 'coffee'])
  assert.deepEqual(selected('你喜欢什么？'), [])
  assert.deepEqual(selected('讲讲上次一起爬黄山的经历'), ['mountain'])
  assert.deepEqual(selected('typescript.'), ['ts'])
  assert.deepEqual(selected('C++ 和 Node.js'), ['cpp', 'node'])
  assert.deepEqual(selected('不要提到乌龙茶，想谈谈芒果'), ['mango'])
})

test('同分类并列按更新时间取舍，固定项不占上限，其他命中解释为已达上限', () => {
  const s = fixture()
  s.bond.settings.maxRecall = 1
  s.memories[0].pinned = true
  const rows = explainRecall(s, '我的目标是什么？')
  assert.deepEqual(
    rows.slice(0, 2).map((r) => [r.memory.id, r.reason]),
    [
      ['tea', '置顶'],
      ['keyboard', '询问目标'],
    ],
  )
  assert.equal(rows.find((row) => row.memory.id === 'language')?.reason, '已达上限')
})

// Captured before changing the v0.4 matcher. The 82 unlisted rows matched
// their original labels exactly. Keep this sparse snapshot out of the matcher.
test('v0.4 相同百题逐题对照，原先完全正确的结果不退化', () => {
  const previousMisses = new Map<string, string[]>([
    ['我的植物怎么样了', []],
    ['我平时喜欢喝什么', []],
    ['我想喝茶', []],
    ['学一门外语', []],
    ['我在做的项目是什么？', []],
    ['我以前想考什么？', []],
    ['我喜欢哪种水果', []],
    ['我们第一次跑的那个程序是什么', []],
    ['我的同事喜欢乌龙茶，与我无关', ['tea']],
    ['黄山毛峰好喝吗', ['mountain']],
    ['我喜欢什么音乐？', []],
    ['我的口味偏好有哪些？', []],
    ['在阳台上种的是什么？', []],
    ['你还记得我平时不碰什么菜吗？', []],
    ['安装 Nodejs', []],
    ['SQLite 锁定怎么处理', []],
    ['我近期在忙哪件事？', []],
    ['那天我们一起做的键盘还好吗', ['build']],
  ])
  const s = fixture()
  const stats = { tp: 0, fp: 0, fn: 0, exact: 0 }
  let recovered = 0
  for (const [query, wanted] of Object.values(examples).flat()) {
    const before = previousMisses.get(query) ?? wanted
    const after = ids(recall(s, query).memories)
    const matched = before.filter((id) => wanted.includes(id)).length
    stats.tp += matched
    stats.fp += before.length - matched
    stats.fn += wanted.length - matched
    if (matched === wanted.length && matched === before.length) {
      stats.exact++
      assert.deepEqual(after.toSorted(), wanted.toSorted(), query)
    } else if (after.length === wanted.length && after.every((id) => wanted.includes(id))) recovered++
  }
  console.log({ v04: stats, recovered })
  assert.deepEqual(stats, { tp: 80, fp: 2, fn: 22, exact: 82 })
  assert.ok(recovered >= 7)
})

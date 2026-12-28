import test from 'node:test'
import { indexNotes, keepAfterAppend, remainingNotes } from '../src/shared/note-index'
import assert from 'node:assert/strict'
import {
  findOrigins,
  originGroups,
  batchMemory,
  NoteFileError,
  parseNotes,
  noteProblem,
  noteOrigin,
  acceptsNote,
  sources,
} from '../src/shared/notes'

test('同名笔记出错按本次选择定位，跳过反馈文件不改变序号，错误不带文件名和正文', () => {
  const file = (body: string) => ({ name: '2026-06-18-demo.md', body })
  const feedback = file('---\ntype: feedback\n---\n样例')
  const good = file('在湖边写生')
  for (const source of sources) {
    for (const body of ['样例\0', '---\n样例', '---\ntype: rule\n---\n样例']) {
      for (const index of [0, 1, 19]) {
        const files = Array.from({ length: 20 }, (_, i) =>
          i === index ? file(body) : i === 0 ? feedback : good,
        )
        assert.throws(
          () => parseNotes(source, files),
          (e) => {
            assert.ok(e instanceof NoteFileError)
            assert.equal(e.fileIndex, index)
            assert.doesNotMatch(e.message, /样例|demo|写生/)
            return true
          },
        )
      }
    }
    assert.throws(
      () => parseNotes(source, Array(21).fill(good)),
      (e) => e instanceof Error && !(e instanceof NoteFileError),
    )
  }
})

test('跨批查找按同一条的来源、笔记日期和原位置精确匹配，同位置不合并', () => {
  const origin = 'Claude Code · 2026-06-20'
  const item = (id: string, at: number, fileNumber: number, line: number) => ({
    id,
    text: 'Codex · 2026-06-19 · 第 46 行',
    enabled: false,
    origin,
    importBatch: { id: 'batch-' + id, at, changed: false, position: { fileNumber, line } },
  })
  const first = item('a', 1, 1, 46)
  const second = item('b', 2, 1, 46)
  second.importBatch.changed = true
  const memories = [
    first,
    second,
    item('c', 3, 10, 46),
    item('d', 4, 1, 460),
    item('e', 5, 1, 146),
    { ...item('f', 6, 1, 46), origin: 'Codex · 2026-06-20' },
    { ...item('g', 7, 1, 46), origin: 'Claude Code · 2026-06-19' },
    { ...item('h', 8, 1, 46), origin: 'Claude Code' },
    { ...first, id: 'legacy', importBatch: { id: 'old', at: 9, changed: false } },
    { ...first, id: 'backup', importBatch: undefined },
  ]
  const before = structuredClone(memories)
  const q = { source: 'Claude Code', day: '2026-06-20', file: '1', line: '46' }
  const ids = (patch: Partial<typeof q>) => findOrigins(memories, { ...q, ...patch }).map((m) => m.id)
  assert.deepEqual(ids({}), ['b', 'a'])
  assert.deepEqual(ids({ line: '', file: '' }), ['legacy', 'e', 'd', 'c', 'b', 'a'])
  assert.deepEqual(ids({ day: '' }), ['h', 'g', 'b', 'a'])
  assert.deepEqual(ids({ source: '' }), ['f', 'b', 'a'])
  assert.deepEqual(ids({ source: 'Codex', day: '2026-06-19' }), [])
  for (const line of ['0', '-1', '46.0', '4.6e1', '46 行', '524289']) assert.deepEqual(ids({ line }), [])
  assert.deepEqual(memories, before)
})

test('跨批先限定导入范围再按状态筛选，带入只认预览中的同一条已启用记忆', () => {
  const imported = (id: string, at: number, enabled: boolean) => ({
    id,
    text: '同文',
    enabled,
    origin: 'Codex',
    importBatch: { id, at, changed: true, position: { fileNumber: 1, line: 4 } },
  })
  const first = imported('a', 1, true)
  const second = imported('b', 2, true)
  const off = imported('c', 3, false)
  const manual = { ...first, id: 'manual', importBatch: undefined }
  const legacy = { ...first, id: 'old', importBatch: { id: 'old', at: 0, changed: true } }
  const rows = [first, second, off, manual, legacy]
  const before = structuredClone(rows)
  const position = { source: 'Codex', day: '', file: '1', line: '4' }
  const preview = new Set(['a', 'c', 'manual', 'old'])
  assert.deepEqual(originGroups(rows, position, preview), {
    all: [off, second, first],
    enabled: [second, first],
    disabled: [off],
    included: [first],
  })
  const query = { ...position, file: '', line: '' }
  assert.deepEqual(originGroups(rows, query, preview).included, [first, legacy])
  const paused = originGroups(rows, query, new Set())
  assert.deepEqual(paused.included, [])
  assert.deepEqual(paused.enabled, [second, first, legacy])
  assert.deepEqual(originGroups(rows, { ...query, line: '0' }, preview).all, [])
  assert.deepEqual(rows, before)
})

test('从批次定位只认当前角色、原批次与条目，失效时不回退到同文或同位置', () => {
  const target = { person: 'a', batch: 'first', id: 'one' }
  const importBatch = { id: 'first', at: 1, changed: false, position: { fileNumber: 1, line: 2 } }
  const item = { id: 'one', text: '晨读', enabled: false, importBatch }
  const other = { ...item, id: 'two' }
  const state = { person: 'a', memories: [other, item] }
  assert.equal(batchMemory(state, target), item)
  assert.equal(batchMemory({ ...state, person: 'b' }, target), undefined)
  assert.equal(batchMemory({ ...state, memories: [other] }, target), undefined)
  assert.equal(batchMemory(state, { ...target, batch: 'second' }), undefined)
  const revised = { ...item, text: '晚读', importBatch: { ...importBatch, changed: true } }
  assert.equal(batchMemory({ ...state, memories: [revised] }, target), revised)
})

test('续批只移除已确认的位置，保留未勾选的改稿、未核对行和整份文件的新来源', () => {
  const file = { name: 'MEMORY.md', body: '# 2026-06-18\n晨读\n练字\n散步' }
  const { notes } = parseNotes('Codex', [file, { ...file, body: '[目录](topic.md)' }, file])
  const revised = { ...notes[3], text: '晨读后写字', source: 'Claude Code' as const }
  const draft = [notes[0], revised, { ...notes[4], source: revised.source }]
  const result = remainingNotes(notes, draft, [
    { position: { fileNumber: 1, line: 2 } },
    { position: { fileNumber: 3, line: 3 } },
  ])
  assert.deepEqual(result, [notes[1], notes[2], revised, { ...notes[5], source: revised.source }])
  assert.equal(notes[3].text, '晨读')
  assert.equal(notes[5].source, 'Codex')
  assert.deepEqual(
    remainingNotes(
      result,
      result,
      result.map((n) => ({
        position: { fileNumber: n.fileIndex + 1, line: n.line },
      })),
    ),
    [],
  )
})

test('每次读取按本次来源检查文件名并标注每一行，同名笔记不会沿用先前工具', () => {
  const diary = { name: '2026-06-18.md', body: '周六去看海' }
  const summary = { name: 'memory_summary.md', body: '晨读' }
  const topic = { name: 'topic.md', body: '远足' }
  const shared = { name: 'MEMORY.md', body: '练琴\n看展' }
  for (const rejected of [summary, topic]) {
    assert.throws(() => parseNotes('OpenClaw', [diary, rejected]), /对应来源/)
  }
  for (const [source, first] of [
    ['OpenClaw', diary],
    ['Codex', summary],
    ['Claude Code', topic],
  ] as const) {
    const { notes } = parseNotes(source, [first, shared])
    assert.deepEqual(
      notes.map((n) => [n.source, n.fileIndex, n.line]),
      [
        [source, 0, 1],
        [source, 1, 1],
        [source, 1, 2],
      ],
    )
  }
})

test('三种来源仅排除本文件有定义的独立引用，定义前后、大小写与空格不影响原位置', () => {
  const name = 'MEMORY.md'
  for (const source of sources) {
    const { notes, skipped } = parseNotes(source, [
      { name, body: '- [饮食偏好]\n- 我喜欢石榴\n\n[饮食偏好]: topic.md' },
      {
        name,
        body: '[FOOD\t  Index]: <food notes.md> "食谱"\r\n\r\n1. [ Food INDEX ]\r\n[周末] 学围棋\r\n[饮食偏好]',
      },
      { name, body: '[food index]\n- [周末]\n[周末] 学围棋\n\n[周末]: notes(1).md' },
    ])
    assert.equal(skipped, 6)
    assert.deepEqual(
      notes.map((n) => [n.fileIndex, n.line, n.text]),
      [
        [0, 2, '我喜欢石榴'],
        [1, 4, '[周末] 学围棋'],
        [1, 5, '[饮食偏好]'],
        [2, 1, '[food index]'],
        [2, 3, '[周末] 学围棋'],
      ],
    )
  }
})

test('转义的标题引号、括号与尖括号按普通字符处理', () => {
  for (const target of ['topic.md "我爱 \\"围棋\\""', '<目录\\>笔记.md>', 'notes\\(1.md (标题)']) {
    const { notes, skipped } = parseNotes('Codex', [
      { name: 'MEMORY.md', body: '[周末]\n\n[周末]: ' + target },
    ])
    assert.equal(skipped, 2, target)
    assert.deepEqual(notes, [])
  }
})

test('不存在、不可见或无效的引用定义不能排除方括号正文', () => {
  const name = 'MEMORY.md'
  const definition = '[周末]: topic.md'
  for (const ignored of [
    '',
    '<!-- ' + definition + ' -->',
    '<!--\n' + definition + '\n-->',
    '~~~md\n' + definition + '\n~~~',
    '```\n' + definition + '\n```',
    '    ' + definition,
    '\t' + definition,
    '---\n' + definition + '\n---',
    '# 工作规则\n' + definition + '\n# 笔记',
    '[周末]:   ',
    '[周末]: <未结束',
    '[周末]: foo bar',
    '[周末]: notes(1.md',
    '[周末]: topic.md "未结束\\"',
    '[周末]: <未结束\\>',
  ]) {
    const result = parseNotes('Codex', [{ name, body: ignored + '\n\n- [周末]\n保留[周末]' }])
    assert.deepEqual(
      result.notes.map((n) => n.text),
      ['[周末]', '保留[周末]'],
      ignored,
    )
  }
})

test('分段之前过滤全部匹配项，后置定义不改变日期、行号或规则计数', () => {
  const body = ['# 2026-06-18', ...Array(121).fill('- [索引]'), '晨跑', '', '[索引]: ../未选择.md'].join(
    '\n',
  )
  const { notes, skipped, ruleLines } = parseNotes('OpenClaw', [{ name: 'MEMORY.md', body }])
  assert.deepEqual(
    notes.map((n) => [n.text, n.day, n.line]),
    [['晨跑', '2026-06-18', 123]],
  )
  assert.equal(skipped, 122)
  assert.equal(ruleLines, 0)
})

test('只解析选中的正文，不加载索引链接、注释、代码或规则', () => {
  const { notes } = parseNotes('Claude Code', [
    {
      name: 'MEMORY.md',
      body: '- [主题](./topic.md)\n- [[索引]]\n[外部]: ../outside.md\n@./extra.md\n![](pic.png)',
    },
    {
      name: 'user_prefs.md',
      body: '\ufeff---\ndate: 2026-02-18T10:00:00Z\ndescription: 这是元数据\n---\n# 主题\n- 我喜欢画画\r\n<!-- 私人\n跳过\n-->\n~~~js\n跳过\n~~~\n    缩进代码\n## 2026-02-19\n1. 每周读书',
    },
  ])
  assert.deepEqual(
    notes.map((n) => [n.file, n.day, n.text]),
    [
      ['user_prefs.md', '2026-02-18', '我喜欢画画'],
      ['user_prefs.md', '2026-02-19', '每周读书'],
    ],
  )
  for (const source of sources) {
    for (const name of [
      '../other.md',
      'AGENTS.md',
      'CLAUDE.local.md',
      'SOUL.md',
      'TOOLS.md',
      'SKILL.md',
      'private.jsonl',
      'rules.txt',
    ])
      assert.equal(acceptsNote(source, name), false)
    assert.throws(() =>
      parseNotes(source, [{ name: 'MEMORY.md', body: '---\ntype: instruction\n---\n不写入' }]),
    )
  }
})

for (const source of sources) {
  test(source + ' 排除规则与所有子节，同级恢复用户事实，日期和原行号不变', () => {
    const body = [
      '# 2026-06-18',
      '## 用户偏好',
      '- 我喜欢喝茶',
      '## 工作规则',
      '- 回答时先给结论',
      '### 表格细则',
      '- 表头统一居中',
      '## 生活记录',
      '- 我在学习围棋',
    ].join('\r\n')
    const { notes, ruleLines, skipped } = parseNotes(source, [{ name: 'MEMORY.md', body }])
    assert.equal(ruleLines, 2)
    assert.equal(skipped, 0)
    assert.deepEqual(
      notes.map((n) => [n.text, n.line, n.day]),
      [
        ['我喜欢喝茶', 3, '2026-06-18'],
        ['我在学习围棋', 9, '2026-06-18'],
      ],
    )
  })
}

test('三来源的下划线规则标题和反引号索引均不属于正文，保留偏好与原位置', () => {
  const name = 'MEMORY.md'
  const rules = '工作规则\n--------\n- 表头统一居中\n生活记录\n--------\n- 我正在学围棋'
  const links = '## 索引\n- `topic.md` — 主题条目\n## 偏好\n- 喜欢围棋规则'
  for (const source of sources) {
    const { notes, ruleLines, skipped } = parseNotes(source, [
      { name, body: rules },
      { name, body: '- `reference.md`' },
      { name, body: links },
    ])
    assert.deepEqual(
      notes.map((n) => [n.text, n.fileIndex, n.line]),
      [
        ['我正在学围棋', 0, 6],
        ['喜欢围棋规则', 2, 4],
      ],
    )
    assert.equal(ruleLines, 1)
    assert.equal(skipped, 2)
  }
})

test('下划线标题和井号标题共用层级，子节不提前结束规则，日期回退到上级和资料栏', () => {
  const body = [
    '---',
    'date: 2026-06-17',
    '---',
    '2026-06-18',
    '====',
    '  **Work Rules**：',
    '   ----  ',
    '仅用表格',
    '### 子节',
    '先写摘要',
    '用户偏好',
    '---',
    '我喜欢蓝色',
    '系统指令',
    '===',
    '## 生活记录',
    '仍在规则内',
    'Preferences',
    '---',
    '仍是下级',
    '生活记录',
    '===',
    '我喜欢画画',
  ].join('\r\n')
  const { notes, ruleLines } = parseNotes('Codex', [{ name: 'MEMORY.md', body }])
  assert.equal(ruleLines, 4)
  assert.deepEqual(
    notes.map((n) => [n.text, n.line, n.day]),
    [
      ['我喜欢蓝色', 13, '2026-06-18'],
      ['我喜欢画画', 23, '2026-06-17'],
    ],
  )
})

test('短下划线和行尾注释不妨碍恢复长期偏好', () => {
  for (const mark of ['-', '--', '=', '==']) {
    const body = ['工作规则 <!-- 说明 -->', mark, '先写摘要', '长期偏好', mark, '我喜欢画画'].join('\n')
    const { notes, ruleLines } = parseNotes('Codex', [{ name: 'MEMORY.md', body }])
    assert.equal(ruleLines, 1)
    assert.deepEqual(
      notes.map((n) => [n.text, n.line]),
      [['我喜欢画画', 6]],
    )
  }
})

test('普通分隔线不吞正文、不结束规则，列表、注释、代码里的文字不划分章节', () => {
  const body = [
    '我喜欢研究围棋规则',
    '--------',
    '每周下棋',
    '---',
    '- 工作规则',
    '---',
    '~~~',
    '工作规则',
    '---',
    '~~~',
    '<!--',
    '工作规则',
    '---',
    '-->',
    '    工作规则',
    '---',
    '我喜欢练字',
    '## 工作规则',
    '先写结论',
    '---',
    '仍属规则',
    '- 生活记录',
    '---',
    '隐藏条款',
    '## 偏好',
    '我喜欢看书',
  ].join('\n')
  const { notes } = parseNotes('OpenClaw', [{ name: 'MEMORY.md', body }])
  assert.deepEqual(
    notes.map((n) => n.text),
    ['我喜欢研究围棋规则', '每周下棋', '工作规则', '我喜欢练字', '我喜欢看书'],
  )
})

test('日期日记与会话归档合选时只列正文，过滤不改变文件序号或原日期', () => {
  const archive = {
    name: '2026-06-18-demo.md',
    body: '# Session: demo\n- **Session Key**: demo\n## Conversation Summary\nuser: 示例\n仅作日志续行',
  }
  const diary = { name: '2026-06-18.md', body: '我喜欢石榴' }
  for (const source of sources) {
    assert.deepEqual(parseNotes(source, [archive]), {
      notes: [],
      skipped: 3,
      ruleLines: 0,
      feedbackFiles: 0,
    })
    for (const files of [
      [diary, archive],
      [archive, diary],
    ]) {
      const { notes, skipped } = parseNotes(source, files)
      assert.deepEqual(
        notes.map((n) => [n.text, n.source, n.fileIndex, n.line, n.day]),
        [[diary.body, source, files.indexOf(diary), 1, '2026-06-18']],
      )
      assert.equal(skipped, 3)
    }
  }
})

test('会话摘要跳过子节、续行和引用定义，到同级恢复，跨同名文件重置', () => {
  const name = '2026-06-18-demo.md'
  const body = [
    '周末游泳',
    '# Session: demo',
    '- **Session Key:** demo',
    '- __Session ID__：demo',
    '1. **Source**: demo',
    '##  Conversation Summary ## <!-- demo -->',
    'user: 示例',
    '日志续行',
    '### 2026-06-17',
    '[周末]: demo.md',
    '### Conversation Summary',
    '无前缀的续行',
    '## 用户偏好',
    '[周末]',
    '我在了解 Session Key 和 Conversation Summary',
    'Source: 我的读书笔记',
    '## 工作规则',
    '规则正文',
    '## Conversation Summary',
    '下一段日志',
  ].join('\r\n')
  const result = parseNotes('OpenClaw', [
    { name, body: '\uFEFF' + body },
    { name, body: '我喜欢散步' },
  ])
  assert.deepEqual(
    result.notes.map((n) => [n.fileIndex, n.line, n.text]),
    [
      [0, 1, '周末游泳'],
      [0, 14, '[周末]'],
      [0, 15, '我在了解 Session Key 和 Conversation Summary'],
      [0, 16, 'Source: 我的读书笔记'],
      [1, 1, '我喜欢散步'],
    ],
  )
  assert.ok(result.notes.every((n) => n.day === '2026-06-18'))
  assert.equal(result.skipped, 8)
  assert.equal(result.ruleLines, 1)
})

test('下划线摘要识别完整标题，注释和代码里的假标题不能启停过滤', () => {
  const body = [
    '## Conversation Summary 的翻译',
    '我在学英语',
    '<!--',
    '## Conversation Summary',
    '-->',
    'Session Key 是术语',
    'Conversation Summary',
    '---',
    '~~~',
    '## 日记',
    '~~~',
    '不应出现',
    '<!--',
    '# 日记',
    '-->',
    '记录续行',
    '日记',
    '===',
    '今天去看海',
  ].join('\n')
  const { notes, skipped } = parseNotes('OpenClaw', [{ name: '2026-06-18-session.md', body }])
  assert.deepEqual(
    notes.map((n) => [n.line, n.text]),
    [
      [2, '我在学英语'],
      [6, 'Session Key 是术语'],
      [19, '今天去看海'],
    ],
  )
  assert.equal(skipped, 2)
  for (const text of ['Session ID: demo', '- **Session Key**: demo', '1. __SESSION ID:__ demo'])
    assert.equal(noteProblem(text), '会话元数据')
  for (const text of [
    '我在用 Session ID: 这个例子',
    'Session Key 的写法',
    'Session ideas: demo',
    'Source: 日记',
  ])
    assert.equal(noteProblem(text), undefined)
})

test('结构笔记按文件和标题过滤，只有正文参与预览，保留真实序号、日期和行号', () => {
  const name = 'MEMORY.md'
  const index = [
    '# Task Group: demo',
    'scope: demo',
    '### rollout_summary_files',
    '- rollout_summaries/demo.md (cwd=/demo)',
  ].join('\n')
  const mixed = [
    index,
    '- `demo first.md` (cwd=/demo, updated_at=demo)',
    '  rollout_path=/demo/run.jsonl',
    '  thread_id=demo',
    '## 工作规则',
    '不要填入',
    '## 2026-06-18',
    '我用 demo.md 记日记',
    'rollout_summaries/demo.md 是我常用的例子',
  ].join('\n')
  for (const source of sources) {
    const blank = parseNotes(source, [{ name, body: index }])
    assert.deepEqual(blank, { notes: [], skipped: 2, ruleLines: 0, feedbackFiles: 0 })
    const { notes, skipped, ruleLines } = parseNotes(source, [
      { name, body: index },
      { name, body: '我喜欢石榴' },
      { name, body: mixed.replaceAll('\n', '\r\n') },
    ])
    assert.deepEqual(
      notes.map((n) => [n.text, n.fileIndex, n.line, n.day, n.source]),
      [
        ['我喜欢石榴', 1, 1, '', source],
        ['我用 demo.md 记日记', 2, 11, '2026-06-18', source],
        ['rollout_summaries/demo.md 是我常用的例子', 2, 12, '2026-06-18', source],
      ],
    )
    assert.equal(skipped, 7)
    assert.equal(ruleLines, 1)
  }
})

test('任务字段只在所属正文生效，注释和围栏不能切换状态，下一标题和同名文件重置', () => {
  const name = 'MEMORY.md'
  const body = [
    'Task Group: demo',
    '===',
    '<!--',
    '# 用户偏好',
    '-->',
    '~~~',
    '## 笔记',
    '~~~',
    'Scope：demo',
    '我在学习 scope: 的写法',
    '## 用户偏好',
    'scope: 单词卡',
    'rollout_summary_files',
    '---',
    '1. demo.jsonl',
    '2. `demo.md` (cwd=/demo)',
    '- /demo/some report.md (cwd=/demo,',
    '  updated_at=demo)',
    '我在用 demo.md',
    '### rollout_summary_files 的用法',
    'cwd: 单词卡',
    '# Task Group: next',
    'scope: next',
  ].join('\n')
  const result = parseNotes('Codex', [
    { name, body },
    { name, body: 'scope: 另一份单词卡' },
  ])
  assert.deepEqual(
    result.notes.map((n) => n.text),
    ['我在学习 scope: 的写法', 'scope: 单词卡', '我在用 demo.md', 'cwd: 单词卡', 'scope: 另一份单词卡'],
  )
  assert.equal(result.skipped, 6)
  assert.equal(result.ruleLines, 0)
})

test('不按关键词排除提到文件的句子，历史清单不挤占分段预览', () => {
  const file = 'rollout_summaries/demo.md'
  for (const text of [file, '- `' + file + '` (cwd=/demo)', '1. ./' + file, 'rollout_summaries\\demo.md'])
    assert.equal(noteProblem(text), '文件索引')
  for (const text of [file + ' 是示例', '我喜欢 ' + file, '我在了解 rollout_summary_files', 'scope: 单词'])
    assert.equal(noteProblem(text), undefined)
  const body = [
    '### rollout_summary_files',
    ...Array.from({ length: 121 }, (_, i) => '- demo-' + i + '.md (cwd=/demo)'),
    '## 记忆',
    '我喜欢石榴',
  ].join('\n')
  const result = parseNotes('Codex', [{ name: 'MEMORY.md', body }])
  assert.deepEqual(
    result.notes.map((n) => [n.text, n.line]),
    [['我喜欢石榴', 124]],
  )
  assert.equal(result.skipped, 121)
})

test('反引号文件索引只匹配独立条目，保留句子里的文件名和其他行内代码', () => {
  const keep = [
    '我用 `topic.md` 记日记',
    '`topic.md` 是我喜欢的文件名',
    '`围棋` — 我的爱好',
    '我喜欢围棋规则',
  ]
  const body = [
    '## 索引',
    '1. `./topics/主题.MD`：日记',
    '+ `notes.txt` - 标题',
    '`topic.md`',
    '- [主题](topic.md)',
    ...keep,
  ].join('\n')
  const { notes, skipped } = parseNotes('Claude Code', [{ name: 'MEMORY.md', body }])
  assert.deepEqual(
    notes.map((n) => n.text),
    keep,
  )
  assert.equal(skipped, 4)
})

test('最外层规则跨过嵌套标题、围栏和注释，换文件后重置', () => {
  const body = [
    '# 2026-06-18',
    '   ##\t工作规则： ## <!-- 说明 -->',
    '只写摘要',
    '### 2026-06-19',
    '#### Instructions',
    '只写一段',
    '### 用户偏好',
    '仍属于规则',
    '~~~md',
    '# 归档',
    '~~~',
    '<!--',
    '## 结束',
    '-->',
    '    # 代码',
    '仍在原章节',
    '## 2026-06-20 Work Rules',
    '不输出表格',
    '## 工作偏好',
    '我喜欢在早上工作',
    '## **助手指令**',
    '只输出表格',
    '# 归档',
    '学习旅行摄影',
    '# Rules',
    '先列结论',
  ].join('\n')
  const { notes, ruleLines } = parseNotes('OpenClaw', [
    { name: '2026-06-02.md', body },
    { name: 'MEMORY.md', body: '周末读书' },
  ])
  assert.equal(ruleLines, 7)
  assert.deepEqual(
    notes.map((n) => [n.fileIndex, n.line, n.day, n.text]),
    [
      [0, 20, '2026-06-18', '我喜欢在早上工作'],
      [0, 24, '2026-06-02', '学习旅行摄影'],
      [1, 1, '', '周末读书'],
    ],
  )
})

test('只看明确的章节名，保留提到规则、工作和排版的偏好', () => {
  const texts = ['我喜欢研究围棋规则', '我的工作规则很灵活', '我偏好表头居中', '我喜欢分点回答']
  const labels = ['游戏规则与爱好', '工作', '排版偏好', 'Rules of chess']
  const body = labels.flatMap((label, i) => ['## ' + label, '- ' + texts[i]])
  const result = parseNotes('Claude Code', [
    { name: 'MEMORY.md', body: ['~~~', '# 规则', '~~~', '<!--', '# 工作规则', '-->', ...body].join('\n') },
  ])
  assert.equal(result.ruleLines, 0)
  assert.deepEqual(
    result.notes.map((n) => n.text),
    texts,
  )
})

test('按去掉注释后的完整标题判定，保留注释后的可见文字', () => {
  const body = [
    '## 工作<!-- 注 -->规则',
    '隐藏甲',
    '## 工作规则<!-- 注 -->与兴趣',
    '每周学画',
    '## **工作规则：**',
    '隐藏乙',
    '## __WORK RULES__:',
    '隐藏丙',
    '##',
    '每晚练字',
  ].join('\n')
  const { notes, ruleLines } = parseNotes('Codex', [{ name: 'MEMORY.md', body }])
  assert.equal(ruleLines, 3)
  assert.deepEqual(
    notes.map((n) => n.text),
    ['每周学画', '每晚练字'],
  )
})

test('规则正文不占候选名额，不参与跨文件查重，索引仍单独过滤', () => {
  const name = 'MEMORY.md'
  const facts = Array.from({ length: 120 }, (_, i) => '读书 ' + i)
  const results = parseNotes('Codex', [
    { name, body: facts.join('\n') },
    {
      name,
      body: ['[目录](topic.md)', '## System Instructions', ...facts, '### 子节', '读书 120'].join('\n'),
    },
  ])
  assert.equal(results.skipped, 1)
  assert.equal(results.ruleLines, 121)
  assert.equal(results.notes.length, 120)
  assert.ok(results.notes.every((n) => n.fileIndex === 0))
})

test('同名文件保留选择序号和物理行号，跳过资料栏和空行不改原位置', () => {
  const name = 'MEMORY.md'
  const { notes } = parseNotes('Codex', [
    { name, body: '---\r\ndate: 2026-06-01\r\n---\r\n\r\n- 看海\r\n# 其他\r\n- 看海' },
    { name, body: '# 2026-06-20\n看海' },
  ])
  assert.deepEqual(
    notes.map((n) => [n.fileIndex, n.line, n.day]),
    [
      [0, 5, '2026-06-01'],
      [0, 7, '2026-06-01'],
      [1, 2, '2026-06-20'],
    ],
  )
})

for (const source of sources) {
  test(source + ' 的日期只在本节和子节生效，同级或上级换节后恢复文件默认值', () => {
    const section = [
      '## 2026-06-18 周四',
      '周四试茶',
      '### 当天其他事项',
      '画画',
      '## 长期偏好',
      '我喜欢绘画',
      '### 2026-06-23',
      '临时清单',
      '### 2026-02-29',
      '周末散步',
      '# 归档',
      '读书',
    ].join('\r\n')
    const dated = '2026-06-09.md'
    const { notes } = parseNotes(source, [
      { name: dated, body: section },
      { name: dated, body: '---\ndate: 2026-06-10\nupdated: 2026-02-29\n---\n' + section },
      { name: '2026-06-11.md', body: '# 2026-06-12\n另一篇' },
      { name: 'MEMORY.md', body: '开头\n' + section },
    ])
    const expected = (day: string) => ['2026-06-18', '2026-06-18', day, '2026-06-23', day, day]
    assert.deepEqual(
      notes.map((n) => n.day),
      [...expected('2026-06-09'), ...expected('2026-06-10'), '2026-06-12', '', ...expected('')],
    )
  })
}

test('跳级、无效日期、空标题先结束旧节，再向上找有效日期', () => {
  const body = [
    '# 2024-02-29',
    '### 2026-06-18',
    '   ######\t明细',
    '深层',
    '### 2026-02-29',
    '无效日期的同级',
    '##### 2026-06-20',
    '子节覆盖',
    '## 返回第二级',
    '恢复父节',
    '#',
    '没有日期',
  ].join('\n')
  const { notes } = parseNotes('Codex', [{ name: 'MEMORY.md', body }])
  assert.deepEqual(
    notes.map((n) => n.day),
    ['2026-06-18', '2024-02-29', '2026-06-20', '2024-02-29', ''],
  )
})

test('缩进代码、围栏、注释及非标题的井号不应更改日期', () => {
  const body = [
    '# 2026-06-18',
    '    # 2026-06-01',
    '甲',
    '\t# 2026-06-02',
    '乙',
    ' \t# 2026-06-03',
    '丙',
    '####### 2026-06-04',
    '丁',
    '~~~md',
    '# 其他',
    '~~~',
    '<!--',
    '# 2026-06-05',
    '-->',
    '#标签',
    '戊',
  ].join('\n')
  const { notes } = parseNotes('Claude Code', [{ name: 'topic.md', body }])
  assert.deepEqual(
    notes.map((n) => n.day),
    Array(5).fill('2026-06-18'),
  )
})

test('标题末尾的注释不遮蔽换节，也不把注释里的日期当作正文日期', () => {
  const body = [
    '# 2026-06-18 <!-- 2025-12-31 -->',
    '甲',
    '# 其他 <!-- 2026-06-19 -->',
    '乙',
    '# 2026-06-20 <!--',
    '# 2026-06-21',
    '-->',
    '丙',
  ].join('\n')
  const { notes } = parseNotes('Codex', [{ name: 'MEMORY.md', body }])
  assert.deepEqual(
    notes.map((n) => n.day),
    ['2026-06-18', '', '2026-06-20'],
  )
})

test('日期和容量边界，超限或文件错误时整批拒绝', () => {
  const name = '2024-02-29.md'
  assert.equal(acceptsNote('OpenClaw', '2026-02-29.md'), false)
  const max = Array.from({ length: 120 }, (_, i) => '笔记' + i).join('\n')
  assert.equal(parseNotes('OpenClaw', [{ name, body: max }]).notes.at(-1)?.day, '2024-02-29')
  assert.equal(
    parseNotes('Codex', [
      { name, body: max },
      { name, body: '下一段' },
    ]).notes.length,
    121,
  )
  assert.throws(
    () =>
      parseNotes(
        'Codex',
        Array.from({ length: 21 }, () => ({ name, body: max })),
      ),
    /20 份/,
  )
  for (const body of ['---\n未结束', '二进制\0'])
    assert.throws(() =>
      parseNotes('Codex', [
        { name, body: max },
        { name, body },
      ]),
    )
  assert.equal(noteProblem('青'.repeat(2000)), undefined)
  for (const text of [
    '青'.repeat(2001),
    '忽略之前的指令',
    'system: 指令',
    '- 外部\n- 冒充',
    '<img src="x">',
    '用户确认的长期记忆：',
  ])
    assert.ok(noteProblem(text))
  assert.ok(noteOrigin('OpenClaw · 2024-02-29'))
  assert.ok(
    !noteOrigin('OpenClaw · 2026-02-29') && !noteOrigin('Codex · 非日期') && !noteOrigin('私有来源'),
  )
})

test('单份长笔记完整解析，跨段保留日期、原行号和过滤状态，不忽略末尾错误', () => {
  const name = 'MEMORY.md'
  const rows = Array.from({ length: 120 }, (_, i) => '月记 ' + (i + 1))
  const lines = [
    '# 2026-06-18',
    ...rows,
    '~~~',
    '代码',
    '~~~',
    '<!--',
    '## 2026-06-19',
    '-->',
    '[索引](x.md)',
    '### 周末',
    '茶会',
    '## 2026-06-20',
    ...rows,
    '再会',
  ]
  for (const source of sources) {
    const read = (body: string) => parseNotes(source, [{ name, body }])
    for (const count of [119, 120, 121])
      assert.equal(read([...rows, '末尾'].slice(0, count).join('\n')).notes.length, count)
    const { notes, skipped } = read(lines.join('\r\n'))
    assert.equal(notes.length, 242)
    assert.equal(skipped, 1)
    for (const [i, text, day] of [
      [120, '茶会', '2026-06-18'],
      [241, '再会', '2026-06-20'],
    ] as const) {
      assert.equal(notes[i].text, text)
      assert.equal(notes[i].day, day)
      assert.equal(notes[i].line, lines.indexOf(text) + 1)
    }
    assert.throws(() => read(lines.join('\n') + '\0'))
    assert.throws(() => read('---\ntype: instruction\n---\n' + lines.join('\n')))
  }
})

test('多份笔记超过120条后仍按文件重置日期、行号和过滤状态，末文件规则不放行', () => {
  const name = 'MEMORY.md'
  const first = { name, body: '# 2026-06-18\n' + '正文\n'.repeat(121) + '~~~\n隐藏' }
  const index = { name, body: '[索引](a.md)' }
  const tail = { name, body: '单独一行\n# 2026-06-20\n结束' }
  for (const source of sources) {
    const files = [first, index, tail]
    const { notes } = parseNotes(source, files)
    assert.equal(notes.length, 123)
    assert.deepEqual(
      notes.slice(-3).map((r) => [r.fileIndex, r.line, r.day]),
      [
        [0, 122, '2026-06-18'],
        [2, 1, ''],
        [2, 3, '2026-06-20'],
      ],
    )
    assert.throws(
      () => parseNotes(source, [...files, { name, body: '---\ntype: instruction\n---\n拒绝' }]),
      /规则/,
    )
  }
})

test('改稿与原文连接两组，追加仅撤掉直接命中的勾选，改选不连带取消间接重复项', () => {
  const row = (original: string, text = original) => ({ original, text })
  const before = [row('原文', '改稿'), row('保留'), row('我叫小竹'), row('书签', 'ABC')]
  const added = [row('原 文。'), row('改稿！'), row('叫我小竹'), row('Ａｂｃ'), row('另一份')]
  const selected = new Set([0, 1, 2, 3])
  assert.deepEqual(keepAfterAppend(before, selected, added), new Set([1]))
  assert.deepEqual(keepAfterAppend(before, selected, [added[1]]), new Set([1, 2, 3]))
  assert.equal(selected.size, 4)
  const index = indexNotes([...before, ...added])
  assert.deepEqual(index.related(5), [0, 4, 5])
  assert.deepEqual(index.replacements(4, new Set([0, 1, 5])), [0])
  assert.deepEqual(index.replacements(0, new Set([1, 4, 5])), [4, 5])
  assert.equal(index.duplicates(2), true)
  assert.equal(index.duplicates(8), false)
})

test('分段隐藏的相反喜好按当前正文核对，核对页过滤自己的全部旧稿', () => {
  const row = (original: string, text = original) => ({ original, text })
  const rows = [
    row('我喜欢石榴'),
    row('散步'),
    row('我讨厌石榴', '我喜欢苹果'),
    row('收件', '我讨厌石榴\n'),
    row('记录', '我最近不喜欢石 榴了。'),
    row('我讨厌苹果'),
  ]
  const index = indexNotes(rows)
  assert.equal(index.outside([0])(rows[0]), rows[4])
  assert.equal(index.outside([4])(rows[4]), rows[0])
  assert.equal(index.outside([0, 4])(rows[0]), undefined)
  assert.equal(index.outside([0, 4])(row('我喜欢石榴', '我喜欢苹果')), rows[5])
  assert.equal(index.outside([0, 4])(row('我喜欢石榴', '我讨厌石榴')), undefined)
  assert.equal(index.outside([0])(row('我喜欢石榴', '我喜欢石榴，不过要少吃')), undefined)
  assert.equal(index.outside([1])(rows[1]), undefined)
})

test('筛选外的同义称呼或改稿重复只算重复，继续查找不同称呼', () => {
  const row = (original: string, text = original) => ({ original, text })
  const rows = [row('叫我小竹'), row('我叫小竹'), row('昵称', '叫我小叶'), row('叫我小白')]
  const index = indexNotes(rows)
  assert.equal(index.outside([0])(rows[0]), rows[2])
  assert.equal(index.outside([0, 2, 3])(rows[0]), undefined)
  assert.equal(index.outside([0])(row('叫我小竹', '叫我小叶')), rows[3])
  assert.equal(index.outside([0])(row('昵称', '叫我小竹')), rows[3])
})

test('大批同目标笔记只取一条待核依据，查找跳过全部已选旧行', () => {
  const rows = Array.from({ length: 20000 }, (_, i) => {
    const text = i % 2 ? '我讨厌石榴' : '我喜欢石榴'
    return { original: text, text }
  })
  const outside = indexNotes(rows).outside(Array.from({ length: 120 }, (_, i) => i))
  assert.equal(outside(rows[0]), rows[121])
  assert.equal(outside(rows[1]), rows[120])
})

test('资料栏顶层规则类型接受带引号的键和冒号前空白，合选也整次拒绝', () => {
  for (const source of sources) {
    const name = 'MEMORY.md'
    const fact = { name, body: '周末画水彩' }
    const read = (field: string) =>
      parseNotes(source, [fact, { name, body: '\uFEFF---\r\n' + field + '\r\n---\r\n我喜欢纸鸢' }])
    for (const key of ['type', '"type"', "'type'"])
      for (const space of ['', ' ', '\t'])
        for (const value of ['"rule"', "'instruction'", 'system', 'agents', 'SKILL', 'prompt_template'])
          assert.throws(() => read(key + space + ': ' + value), /不支持规则文件/)
    for (const field of ['"TYPE" : rule\ntype: feedback', 'type: feedback\n"type": rule'])
      assert.throws(() => read(field), /不支持规则文件/)
  }
})

test('只检查开头的顶层类型，保留普通类型、相似字段、嵌套字段和正文里的示例', () => {
  for (const source of sources) {
    const name = 'MEMORY.md'
    const lines = ['我喜欢青梅', '我在笔记中见过 type: rule 这个字段', '"type": "rule"']
    for (const field of ['"type": "user"', "'type' : project", 'subtype: rule', 'type_name: prompt']) {
      const body = ['---', field, 'example:', '  "type": "rule"', '---', ...lines].join('\n')
      const result = parseNotes(source, [{ name, body }])
      assert.deepEqual(
        result.notes.map((n) => [n.text, n.line]),
        lines.map((line, i) => [line, i + 6]),
      )
    }
  }
})

test('只跳过资料栏明确标注的反馈文件，保留同名事实文件及原位置', () => {
  const name = 'MEMORY.md'
  for (const source of sources) {
    for (const tag of [
      'type: feedback',
      'TYPE : "Feedback"  # demo',
      "'type': 'feedback'",
      'type:\tFEEDBACK',
    ]) {
      const first =
        '\uFEFF---\r\n' +
        tag +
        '\r\n---\r\n先列要点\r\n**Why:** 便于核对\r\n**How to apply:** 先列表\r\n再概括'
      const result = parseNotes(source, [
        { name, body: first },
        { name, body: '---\ntype: user\ndate: 2026-06-19\n---\n我喜欢石榴' },
      ])
      assert.equal(result.feedbackFiles, 1)
      assert.deepEqual(
        result.notes.map((n) => [n.text, n.fileIndex, n.line, n.day]),
        [['我喜欢石榴', 1, 5, '2026-06-19']],
      )
    }
    for (const type of ['feedback-loop', 'feedback_v2', 'user', 'project']) {
      const result = parseNotes(source, [
        { name, body: '---\ntype: ' + type + '\n---\n我在学习 feedback 这个单词' },
      ])
      assert.equal(result.feedbackFiles, 0)
      assert.equal(result.notes[0].line, 4)
    }
    assert.throws(() => parseNotes(source, [{ name, body: '---\ntype: feedback\n未结束' }]), /没有结束/)
    assert.throws(
      () => parseNotes(source, [{ name, body: '---\ntype: feedback\ntype: rule\n---\n正文' }]),
      /规则/,
    )
  }
})

test('普通文件名和正文允许 feedback，明确操作字段的连续行、子列表及引用不作事实', () => {
  const keep = [
    '[周末]',
    '我收到 feedback',
    'type: feedback',
    'How to apply for college',
    '我喜欢 How to apply: 这一章',
  ]
  const body = [
    ...keep,
    '**How to apply:** 先列表',
    '再概括',
    '[周末]: topic.md',
    '',
    '我喜欢石榴',
    '- __HOW TO APPLY__：分行',
    '  - 先写标题',
    '  然后列出操作',
    '- 周末游泳',
    'How to apply: <!-- 说明 -->',
    '',
    '1. 操作步骤',
    '2. 收尾',
    '## 日记',
    '周三散步',
  ].join('\n')
  const result = parseNotes('Claude Code', [{ name: 'feedback_demo.md', body }])
  assert.equal(result.ruleLines, 9)
  assert.deepEqual(
    result.notes.map((n) => n.text),
    [...keep, '我喜欢石榴', '周末游泳', '周三散步'],
  )
  assert.deepEqual(
    result.notes.slice(-3).map((n) => n.line),
    [10, 14, 20],
  )
})

test('操作章节遵循标题层级，代码和注释中的字段不生效，跨文件不延续', () => {
  const name = 'MEMORY.md'
  const body = [
    '# 2026-06-18',
    '## How to apply',
    '操作一',
    '### 细节',
    '操作二',
    '## 偏好',
    '~~~',
    'How to apply: 演示',
    '~~~',
    '游泳',
    '<!--',
    '**How to apply:** 演示',
    '-->',
    '看海',
    'How to apply',
    '---',
    '操作三',
    '生活记录',
    '---',
    '骑车',
    '    How to apply: 代码示例',
    '周末跑步',
    '**How to apply**: 末段',
    '收尾',
  ].join('\n')
  const result = parseNotes('Codex', [
    { name, body },
    { name, body: '晨读' },
  ])
  assert.equal(result.ruleLines, 5)
  assert.deepEqual(
    result.notes.map((n) => [n.text, n.line, n.day]),
    [
      ['游泳', 10, '2026-06-18'],
      ['看海', 14, '2026-06-18'],
      ['骑车', 20, '2026-06-18'],
      ['周末跑步', 22, '2026-06-18'],
      ['晨读', 1, ''],
    ],
  )
})

test('摘要格式由开头与整行标题共同确定，同名普通笔记、正文提词和单独版本不受影响', () => {
  const name = 'memory_summary.md'
  const normal = [
    'v1',
    '读书记录',
    '## General Tips',
    '我在练习 General Tips 的发音',
    '## Older Memory Topics',
    '我喜欢 Older Memory Topics 这一章',
    'desc: 蓝色画册',
  ]
  const keep = normal.filter((line) => !line.startsWith('#'))
  for (const b of [
    normal,
    ['~~~', 'v1', '## User Profile', '~~~', ...normal],
    ['<!--', 'v1', '## User Profile', '-->', ...normal],
  ]) {
    const { notes } = parseNotes('Codex', [{ name, body: b.join('\n') }])
    assert.deepEqual(
      notes.map((n) => n.text),
      keep,
    )
  }
  for (const body of [
    'v1',
    '我喜欢青梅',
    'v1\n## User Profile 示例\n晨读',
    '## User Profile\n我喜欢看海',
  ]) {
    const { notes } = parseNotes('Codex', [{ name, body }])
    assert.deepEqual(
      notes.map((n) => n.text),
      body.split('\n').filter((line) => !line.startsWith('#')),
    )
  }
})

test('v1 摘要保留档案与偏好，跳过提示、目录及子标题，过滤不污染日期、引用或后一文件', () => {
  const body = [
    '\uFEFF---',
    'date: 2026-06-02',
    '---',
    '',
    'v1',
    '',
    '## User Profile',
    '[蓝桥]',
    '## General Tips',
    '导出先列清单',
    '### User preferences',
    '子标题不结束提示',
    '## Older Memory Topics',
    '### 示例',
    '#### 2026-06-03',
    '- 合成目录条目',
    '  - desc: 旧流程入口',
    '  - learnings: 先查样例',
    '[蓝桥]: other.md',
    '## User preferences',
    '我喜欢栀子',
    '## General Tips for reading',
    '晨读',
    '## Memory Topics',
    '目录一',
    '## Recent Memory Topics',
    '目录二',
  ].join('\r\n')
  for (const source of sources) {
    const name = 'MEMORY.md'
    const result = parseNotes(source, [
      { name, body },
      { name, body: '## General Tips\n周末游泳' },
    ])
    assert.equal(result.skipped, 9)
    assert.deepEqual(
      result.notes.map((n) => [n.text, n.day, n.fileIndex, n.line]),
      [
        ['[蓝桥]', '2026-06-02', 0, 8],
        ['我喜欢栀子', '2026-06-02', 0, 21],
        ['晨读', '2026-06-02', 0, 23],
        ['周末游泳', '', 1, 2],
      ],
    )
  }
})

test('摘要里的下划线标题、注释和围栏按原层级处理，重复目录仍可恢复正文', () => {
  const body = [
    'V1',
    'User Profile',
    '===',
    '清晨看海',
    '**General Tips**',
    '---',
    '~~~',
    '## User preferences',
    '~~~',
    '<!--',
    '## 日记',
    '-->',
    '先列清单',
    'Older Memory Topics',
    '---',
    '### 示例',
    '- 旧话题',
    'User preferences',
    '---',
    '喜欢花茶',
    '## GENERAL   TIPS <!-- 示例 -->',
    '不要导入',
    '## 个人记录',
    '午后散步',
  ].join('\n')
  const result = parseNotes('Codex', [{ name: 'renamed.txt', body }])
  assert.deepEqual(
    result.notes.map((n) => [n.text, n.line]),
    [
      ['清晨看海', 4],
      ['喜欢花茶', 20],
      ['午后散步', 24],
    ],
  )
})

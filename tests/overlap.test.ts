import test from 'node:test'
import assert from 'node:assert/strict'
import type { Memory, Line } from '../src/shared/api'
import { overlaps } from '../src/shared/overlap'

const memory = (text: string): Memory => ({ text, id: text, enabled: true })
const lines = (...contents: string[]): Line[] =>
  contents.map((content, i) => ({
    id: String(i),
    content,
    role: i % 2 ? 'assistant' : 'user',
    status: 'done',
    time: 0,
    error: '',
    model: 'demo',
  }))

test('相同文字、称呼、短目标、代号与角色的回答都可以按整轮提示', () => {
  const memories = ['叫我Ｍarlow。', '我想学木雕。', '图纸代号是素白', '每周只在周三见面'].map(memory)
  const history = lines(
    '看一眼图纸',
    '好，Ｍａｒｌｏｗ。',
    '说说木 雕',
    '那就叫素白吧',
    '我每周只在周三见面。',
    '请慢点',
    '继续',
    '下一页',
  )
  const r = overlaps({ memories, text: '好了吗' }, { history, memories: [], system: '角色' })
  assert.deepEqual(
    [...r.hits],
    [
      ['0', ['assistant']],
      ['2', ['user', 'assistant']],
      ['4', ['user']],
    ],
  )
  assert.equal(r.incomplete, false)
  assert.equal(r.question, false)
  assert.equal(r.system, false)
})

test('检查原始来源、提问与保留的人设和记忆，已排除的整轮和未排除的事实不误报', () => {
  const original: Memory = {
    ...memory('旧码头'),
    source: { line: '1', role: 'assistant', room: 'a', title: '工作', mode: '编程', time: 0 },
  }
  const keep = memory('去过旧码头')
  const preview = { memories: [original, keep], text: '问一下旧码头。' }
  const outgoing = {
    history: lines('你好', '之前的事你记得吗', '下次呢', '到时候再说'),
    memories: [keep],
    system: '去过旧码头',
  }
  const r = overlaps(preview, outgoing)
  assert.deepEqual([...r.hits], [['0', ['assistant']]])
  assert.ok(r.question && r.system)
  assert.equal(overlaps(preview, { ...outgoing, history: outgoing.history.slice(2) }).hits.size, 0)
  assert.equal(overlaps(preview, { ...outgoing, memories: preview.memories }).hits.size, 0)
})

test('匹配长回答末尾和全角标点，用户文本中的特殊字符不解释为模式', () => {
  const history = lines('x', '不'.repeat(100000) + '鱼。池，合约', 'abc', '测试')
  const r = overlaps(
    { memories: [memory('鱼池合约'), memory('[xz]*?')], text: 'abc' },
    { history, memories: [], system: 'demo' },
  )
  assert.deepEqual([...r.hits], [['0', ['assistant']]])
  assert.equal(r.question, false)
})

test('大范围文字检查显式报告未扫完，仍核对保存时的来源', () => {
  const memories = Array.from({ length: 20000 }, (_, i) => memory('记忆' + i))
  memories.at(-1)!.source = {
    line: '3',
    role: 'assistant',
    room: 'a',
    title: '聊天',
    mode: '陪伴',
    time: 1,
  }
  const history = lines('甲'.repeat(100000), '乙', '丙', '丁')
  const r = overlaps({ memories, text: '测试' }, { history, memories: [], system: 'demo' })
  assert.ok(r.incomplete)
  assert.deepEqual([...r.hits], [['2', ['assistant']]])
})

test('只提到标识符、专名或两个独立短词时也能提示，不把单个普通词当成同一事实', () => {
  const memories = [
    '我给测试文件夹起名「北辰」',
    '我第一次去听室内乐四重奏是在冬天',
    '下周去南京吃汤包',
    '书签编号 WX-4918 暂不公开',
  ].map(memory)
  const history = lines(
    '北辰在哪里',
    '四重奏的安排待定',
    '只记得汤包',
    '南京也有那家汤包',
    '编号是４９１８',
    '下周有什么打算',
    '下周去南京吗',
    '好呀',
  )
  const r = overlaps({ memories, text: '新安排' }, { history, memories: [], system: '备忘' })
  assert.deepEqual(
    [...r.hits],
    [
      ['0', ['user', 'assistant']],
      ['2', ['assistant']],
      ['4', ['user']],
    ],
  )
  assert.equal(r.incomplete, false)
})

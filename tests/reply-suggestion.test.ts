import test from 'node:test'
import assert from 'node:assert/strict'
import { draftEdits, draftPreview, type DraftEdit } from '../src/shared/reply-suggestion'
import { insertText } from '../src/shared/phrase-book'
import { socialLimit, draftTones } from '../src/shared/social'
import { sampleDraft } from '../src/main/social/draft'

const range = (value: string, start = value.length, end = start) => ({ value, start, end })
const plan = (value: string, start?: number, end?: number) =>
  draftEdits(range(value, start, end)).map((x) => x.label)

test('有文字时默认保留原文，选中才替换，选中全文和空稿不显示重复选项', () => {
  assert.deepEqual(plan(''), ['填入草稿'])
  assert.deepEqual(plan(' '), ['接在末尾', '替换全文'])
  assert.deepEqual(plan('🍵好', 2), ['插到光标处', '接在末尾', '替换全文'])
  assert.deepEqual(plan('🍵好', 0, 2), ['替换选区', '接在末尾', '替换全文'])
  assert.deepEqual(plan('🍵好', 0, 3), ['替换全文', '接在末尾'])
})

test('所有可用方式的预览与实际写入、换行和光标一致，原始草稿与选区保持不变', () => {
  for (const text of ['', '我到了。', '🍮好呀', '在这儿\n', '  ']) {
    const offsets = [0]
    for (const char of text) offsets.push(offsets.at(-1)! + char.length)
    for (const start of offsets)
      for (const end of offsets.filter((v) => v >= start)) {
        const before = Object.freeze(range(text, start, end))
        for (const addition of ['好', '\n好', '收到\r\n🍑\r好', ' 好 ']) {
          const clean = addition.replace(/\r\n?/g, '\n')
          const tail = text.endsWith('\n') || clean.startsWith('\n') ? clean : '\n' + clean
          const expected: Record<DraftEdit, string> = {
            range: text.slice(0, start) + clean + text.slice(end),
            append: text + tail,
            replace: clean,
          }
          for (const { id } of draftEdits(before)) {
            const p = draftPreview(before, addition, id)
            assert.equal(p.issue, undefined)
            assert.equal(p.length, expected[id].length)
            const caret = id === 'range' ? start + clean.length : expected[id].length
            assert.deepEqual(insertText(p.range, p.addition, socialLimit), range(expected[id], caret))
            assert.deepEqual(before, range(text, start, end))
          }
        }
      }
  }
})

test('按实际输入框长度计算换行和表情，过长、空白、破损代理对或控制符不能采用', () => {
  const before = range('鱼'.repeat(1597))
  assert.equal(draftPreview(before, '🐟', 'append').issue, undefined)
  assert.match(draftPreview(before, '🐟。', 'append').issue!, /超出 1 字/)
  assert.match(draftPreview(before, '字'.repeat(20000), 'replace').issue!, /超出 18400 字/)
  assert.equal(draftPreview(before, '🐟'.repeat(800), 'replace').issue, undefined)
  assert.match(draftPreview(range('🐟', 1), '好', 'range').issue!, /位置/)
  for (const value of ['\n  \r', '\t', '\u0000a', '\u202e逃', '\ud800', '\udfff', '\u2069a'])
    assert.ok(draftPreview(before, value, 'replace').issue)
})

test('仅余两个 UTF-16 单元时，组合字符可插入，追加补换行会超限，原选区仍可替换', () => {
  const tail = '鱼'.repeat(socialLimit - 4)
  const value = '甲乙' + tail
  const before = Object.freeze(range(value, 1, 2))
  const combined = 'e\u0301'

  const insert = draftPreview(range(value, 1), combined, 'range')
  assert.equal(insert.length, socialLimit)
  assert.equal(insert.issue, undefined)
  assert.deepEqual(
    insertText(insert.range, insert.addition, socialLimit),
    range('甲' + combined + '乙' + tail, 3),
  )

  const append = draftPreview(before, combined, 'append')
  assert.deepEqual(append.range, range(value))
  assert.equal(append.addition, '\n' + combined)
  assert.equal(append.length, socialLimit + 1)
  assert.match(append.issue!, /超出 1 字/)
  assert.match(insertText(append.range, append.addition, socialLimit).error!, /超过/)

  const replace = draftPreview(before, '\r\n' + combined, 'range')
  assert.deepEqual(replace.range, range(value, 1, 2))
  assert.equal(replace.length, socialLimit)
  assert.equal(replace.issue, undefined)
  assert.deepEqual(
    insertText(replace.range, replace.addition, socialLimit),
    range('甲\n' + combined + tail, 4),
  )
  assert.deepEqual(before, range(value, 1, 2))
})

test('本地示例覆盖三平台与未知来信，区分四种方式和预设角色，不复述未识别的私信', () => {
  for (const example of ['加班', '日语', '.sort()', '明天方便吗', '其他']) {
    const messages = Object.keys(draftTones).map((tone) =>
      sampleDraft(example + '私密字串', tone as keyof typeof draftTones, 0),
    )
    assert.equal(new Set(messages).size, 4)
    for (const msg of messages) assert.doesNotMatch(msg, /私密字串|长期记忆|桌面/)
    assert.match(messages[3], /？$/)
  }
  assert.equal(new Set([0, 1, 2, null].map((n) => sampleDraft('日语', 'natural', n))).size, 4)
})

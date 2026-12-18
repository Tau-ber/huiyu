import test from 'node:test'
import assert from 'node:assert/strict'
import { insertText, phraseMatch, samples } from '../src/shared/phrase-book'
import { phraseTextLimit, phraseTitleLimit } from '../src/shared/phrases'
import { socialLimit } from '../src/shared/social'

test('常用语只按当前用途和模式提供，内置内容有标题、可检索、可装入空草稿', () => {
  const all = [samples('reply', '陪伴'), samples('chat', '陪伴'), samples('chat', '编程')]
  assert.deepEqual(all[0], samples('reply', '编程'))
  const titles = new Set()
  for (const group of all) {
    assert.ok(group.length >= 3)
    for (const item of group) {
      assert.ok(!titles.has(item.title))
      titles.add(item.title)
      assert.ok(item.title.trim() && item.title.length <= phraseTitleLimit)
      assert.ok(item.text.trim() && item.text.length <= Math.min(phraseTextLimit, socialLimit))
      assert.ok(phraseMatch(item.title)(item))
    }
  }
})
test('分词搜索支持半角和全角，忽略大小写，按字面匹配标题与多行正文', () => {
  const item = { title: 'HTTP 复盘', text: '检查 ４２９\n（重试）？' }
  for (const query of ['', ' 复盘 429 ', 'ｈｔＴｐ  重试', '(重试)?', '\n429\tHTTP'])
    assert.ok(phraseMatch(query)(item))
  for (const query of ['.*', '复盘 409', '4298']) assert.ok(!phraseMatch(query)(item))
})
test('插入不改两侧文字、表情、换行与缩进，光标紧随插入末尾', () => {
  const value = '🙂\n原字\n尾'
  const range = { value, start: 3, end: 5 }
  assert.deepEqual(insertText(range, '  你\n好', 99), { value: '🙂\n  你\n好\n尾', start: 8, end: 8 })
  for (const start of [0, 2, value.length]) {
    const result = insertText({ value, start, end: start }, '🌱', 99)
    assert.equal(result.value, value.slice(0, start) + '🌱' + value.slice(start))
    assert.equal(result.start, start + 2)
  }
  assert.equal(range.value, value)
})
test('超限和非法光标返回错误，不截断草稿与表情；替换按最终长度判断', () => {
  const value = '🍵' + '字'.repeat(socialLimit - 2)
  const change = (start: number, end: number) => insertText({ value, start, end }, '茶', socialLimit)
  assert.equal(change(2, 3).value?.length, socialLimit)
  for (const [a, b] of [
    [0, 0],
    [1, 2],
    [0, 1],
    [-1, 0],
    [3, 2],
    [2.5, 3],
    [4, 2001],
    [NaN, 4],
  ]) {
    assert.ok(change(a, b).error)
    assert.equal(change(a, b).value, undefined)
  }
})

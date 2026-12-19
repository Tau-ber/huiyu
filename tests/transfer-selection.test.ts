import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assessTransfer, type PortablePhrase } from '../src/shared/phrase-transfer'
import { phraseLimit, type PhraseScope } from '../src/shared/phrases'

function row(title: string, text: string, scope: PhraseScope = 'chat'): PortablePhrase {
  return { title, text, scope, pinned: false }
}

test('与本机比较时按 NFKC 和大小写核对标题，正文只认完全相同的文本', () => {
  const existing = [row('　Ｃafé ① ', '  Hello\n\t明天见')]
  const incoming = [
    row('CAFE\u0301 1', '不同的内容'),
    row('相同正文', existing[0].text),
    { ...existing[0], pinned: true },
    row('保留空格', 'Hello\n\t明天见'),
    row('保留大小写', '  hello\n\t明天见'),
    row('保留全角字符', '  Ｈello\n\t明天见'),
  ]
  const before = structuredClone({ existing, incoming })
  const result = assessTransfer(existing, incoming)
  assert.deepEqual(result.conflicts, ['title', 'text', 'title', null, null, null])
  assert.deepEqual({ existing, incoming }, before)
})

test('标记批内后出现的重复条目，聊天和社交回复分别判断', () => {
  const existing = [row('问候', '你好', 'chat')]
  const incoming = [
    row('问候', '你好', 'reply'),
    row('  问候  ', '晚上好', 'reply'),
    row('新问候', '你好', 'reply'),
    row('问候', '晚安', 'chat'),
    row('Bye', '再见', 'chat'),
    row('ＢＹＥ', '下次聊', 'chat'),
    row('告别', '再见', 'chat'),
    row('Bye', '再见', 'reply'),
  ]
  const result = assessTransfer(existing, incoming)
  assert.deepEqual(result.conflicts, [null, 'title', 'text', 'title', null, 'title', 'text', null])
  assert.deepEqual(assessTransfer([], [incoming[5]]).conflicts, [null])
})

test('只按本机已有条数计算各自余量，预览和重复条目均不占名额', () => {
  const build = (scope: PhraseScope, n: number) =>
    Array.from({ length: n }, (_, i) => row('标题' + i, '内容' + i, scope))
  const existing = [...build('chat', phraseLimit), ...build('reply', phraseLimit - 1)]
  const incoming = [
    existing[0],
    row('新聊天', '新正文'),
    row('新回复', '新正文', 'reply'),
    row('另一条', '另一条', 'reply'),
  ]
  const result = assessTransfer(existing, incoming)
  assert.deepEqual(result, { conflicts: ['title', null, null, null], free: { chat: 0, reply: 1 } })
  assert.deepEqual(assessTransfer([], incoming).free, { chat: phraseLimit, reply: phraseLimit })
  assert.deepEqual(assessTransfer(existing, []), { conflicts: [], free: { chat: 0, reply: 1 } })
})

test('聊天仅余一条、回复已满时，交错的候选仍按原顺序分用途查重且不改动输入', () => {
  const existing = [
    ...Array.from({ length: phraseLimit - 1 }, (_, i) => row(`Chat${i}`, `聊天正文${i}`)),
    ...Array.from({ length: phraseLimit }, (_, i) => row(`Reply${i}`, `回复正文${i}`, 'reply')),
  ]
  const incoming = [
    row('　ＣＨＡＴ０ ', '回复正文0'),
    row('　ＣＨＡＴ０ ', '回复正文0', 'reply'),
    row('Reply0', '新正文'),
    row('Reply0', '新正文', 'reply'),
    { ...row('问候', '早上好', 'reply'), pinned: true },
    row('问候', '早上好'),
    row('另一标题', '新正文'),
    row(' 问候 ', '晚上好', 'reply'),
  ]
  const before = structuredClone({ existing, incoming })
  assert.deepEqual(assessTransfer(existing, incoming), {
    conflicts: ['title', 'text', null, 'title', null, null, 'text', 'title'],
    free: { chat: 1, reply: 0 },
  })
  assert.deepEqual({ existing, incoming }, before)
})

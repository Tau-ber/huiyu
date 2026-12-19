import { insertText, type DraftRange } from './phrase-book'
import { socialLimit } from './social'

export type DraftEdit = 'range' | 'append' | 'replace'

export function draftEdits({ value, start, end }: DraftRange) {
  const edits: { id: DraftEdit; label: string }[] = []
  if (!value) return [{ id: 'replace', label: '填入草稿' }] as const
  const all = start === 0 && end === value.length
  if (!all && (start !== end || end !== value.length))
    edits.push({ id: 'range', label: start === end ? '插到光标处' : '替换选区' })
  if (all) edits.push({ id: 'replace', label: '替换全文' })
  edits.push({ id: 'append', label: '接在末尾' })
  if (!all) edits.push({ id: 'replace', label: '替换全文' })
  return edits
}

// The selection to restore on undo is always the original one, even if the
// user chooses a different insertion point in the comparison.
export function draftPreview(before: DraftRange, proposed: string, edit: DraftEdit) {
  const { value } = before
  const start = edit === 'range' ? before.start : edit === 'append' ? value.length : 0
  const end = edit === 'range' ? before.end : value.length
  const text = proposed.replace(/\r\n?/g, '\n')
  const lineBreak = edit === 'append' && value && !value.endsWith('\n') && !text.startsWith('\n')
  const addition = lineBreak ? '\n' + text : text
  const range = { value, start, end }
  const length = value.length - (end - start) + addition.length
  const result = insertText(range, addition, socialLimit)
  const issue = !text.trim()
    ? '请写下要采用的内容。'
    : /[\ud800-\udfff\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(text)
      ? '拟稿中有不可用的字符，请重新输入。'
      : length > socialLimit
        ? '超出 ' + (length - socialLimit) + ' 字，请缩短内容或调整插入方式。'
        : result.error
  return { range, addition, length, issue }
}

import assert from 'node:assert/strict'
import test from 'node:test'
import { exportCard, parseCard, presets, validateCard } from '../src/shared/personas.ts'

test('内置人格有两组对话，改过名称和多行提示词后仍能完整往返', () => {
  assert.deepEqual(
    presets.map((p) => p.name),
    ['白龙星遥', '澄海', '小满'],
  )
  for (const preset of presets) {
    assert.equal(preset.prompt.match(/^用户：/gm)?.length, 2)
    assert.equal(preset.prompt.match(/^你：/gm)?.length, 2)
    assert.deepEqual(parseCard(exportCard(preset)), preset)
    const edited = { ...preset, name: '同行者', prompt: '设定一\n设定二 🐟' }
    assert.deepEqual(parseCard('\ufeff' + exportCard(edited)), edited)
  }
})

test('导入和导出都排除私聊、长期记忆、本机标识、凭据及模型设置', () => {
  const local = {
    ...presets[0],
    id: 'id-local',
    service: { apiKey: 'fake-token' },
    model: 'model-local',
    memories: ['private-memory'],
    messages: [{ role: 'user', content: 'private-chat' }],
  }
  const exported = exportCard(local)
  assert.doesNotMatch(exported, /id-local|fake-token|model-local|private-memory|private-chat/)
  assert.deepEqual(JSON.parse(exported), {
    format: 'su7-companion.persona',
    version: 1,
    card: presets[0],
  })
  const untrusted = { ...JSON.parse(exported), card: local, key: 'fake-token' }
  assert.deepEqual(parseCard(JSON.stringify(untrusted)), presets[0])
})

test('拒绝未知格式、未来版本和损坏、超大的文件，报错不回显原文', () => {
  const record = JSON.parse(exportCard(presets[1]))
  for (const raw of [
    'null',
    '{}',
    '{ "fake-token": ',
    'x'.repeat(128 * 1024 + 1),
    JSON.stringify({ ...record, format: 'other' }),
    JSON.stringify({ ...record, version: 2 }),
    JSON.stringify({ ...record, version: '1' }),
    JSON.stringify({ ...record, card: null }),
  ]) {
    assert.throws(
      () => parseCard(raw),
      (e) => e instanceof Error && !e.message.includes('fake-token'),
    )
  }
})

test('人格字段严格校验，拒绝不受信任的外部头像', () => {
  const valid = presets[2]
  assert.equal(validateCard({ ...valid, name: '  小满  ' }).name, '小满')
  for (const patch of [
    { name: '  ' },
    { name: '甲\n乙' },
    { subtitle: 'a'.repeat(33) },
    { greeting: false },
    { prompt: '\u0000' },
    { prompt: 'a'.repeat(12001) },
    { avatar: 'https://example.invalid/avatar' },
    { avatar: '../../file' },
  ]) {
    assert.throws(() => validateCard({ ...valid, ...patch }))
  }
})

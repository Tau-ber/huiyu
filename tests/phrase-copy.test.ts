import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { Engine } from '../src/main/engine'
import { phrases } from '../src/main/phrases'
import { Store } from '../src/main/store'
import { Vault } from '../src/main/vault'
import { context } from '../src/shared/api'
import { phraseLimit, type Phrase, type PhraseCommand, type PhraseScope } from '../src/shared/phrases'

function fixture(t: TestContext) {
  const s = new Store(':memory:')
  const engine = new Engine(
    s,
    new Vault('.tmp/phrase-copy', {
      isEncryptionAvailable: () => false,
      getSelectedStorageBackend: () => 'basic_text',
      encryptString: () => assert.fail(),
      decryptString: () => assert.fail(),
    }),
  )
  t.after(() => engine.close())
  const source = s.profile.person
  const [, { id: person }, { id: third }] = s.people()
  const cmd = { op: 'phrases', person, source, scope: 'chat' } as const
  const read = (scope: PhraseScope = 'chat') => phrases(s, { ...cmd, scope, action: 'source' })
  const list = (scope: PhraseScope = 'chat') => phrases(s, { ...cmd, scope, action: 'list' })
  const save = (title: string, text = title + ' 正文', pinned = false, scope: PhraseScope = 'chat') =>
    phrases(s, {
      op: 'phrases',
      scope,
      person: s.profile.person,
      action: 'save',
      title,
      text,
      pinned,
    }).find((row) => row.title === title)!
  const copy = (rows: Phrase[], scope: PhraseScope = 'chat') =>
    phrases(s, { ...cmd, scope, action: 'copy', items: rows.map(ref) })
  return { s, engine, source, person, third, cmd, read, list, save, copy }
}
function ref({ id, revision }: Phrase) {
  return { id, revision }
}

test('同名角色按标识读取，仅返回所选用途，不切换角色、会话或服务，源私聊与便签不进入目标', async (t) => {
  const { s, engine, source, person, cmd, save, list } = fixture(t)
  const reply = s.begin('源角色的私人问题')
  s.run("UPDATE lines SET content='源角色的回复',status='done' WHERE id=?", reply)
  const [{ line }] = s.all<{ line: string }>("SELECT id line FROM lines WHERE role='user'")
  s.run("INSERT INTO resume_marks(line,note,revision) VALUES(?,'源角色的便签','mark')", line)
  const chat = save('聊天常用语专用')
  const social = save('社交常用语专用', '另一用途的正文', true, 'reply')
  s.putCard(s.card(source), person)
  s.select(person, '编程')
  s.run("INSERT INTO services VALUES('dummy','测试','http://127.0.0.1:8123','test','test-rev')")
  s.profile.service = 'dummy'
  s.save()
  const before = engine.state()
  assert.equal(s.card(person).name, s.card(source).name)
  const preview = await engine.run({ ...cmd, action: 'source' })
  assert.deepEqual(preview.phrases, [chat])
  assert.deepEqual((await engine.run({ ...cmd, action: 'source', scope: 'reply' })).phrases, [social])
  assert.deepEqual(list(), [])
  preview.phrases![0].text = '篡改预览'
  const copied = await engine.run({ ...cmd, action: 'copy', items: [ref(chat)] })
  assert.equal(copied.error, undefined)
  assert.equal(copied.phrases?.[0].text, chat.text)
  assert.deepEqual(copied.phrases, list())
  assert.deepEqual(list('reply'), [])
  for (const state of [preview.state, copied.state, engine.state()]) {
    assert.deepEqual({ ...state, version: before.version }, before)
    const visible = JSON.stringify([state, context(state), s.export(person)])
    for (const term of ['源角色的', chat.text, social.text, chat.id, chat.revision, copied.phrases![0].id])
      assert.ok(!visible.includes(term))
  }
})

test('复制只添加所选条目，保留源排序、置顶、多行缩进和原条目，复制后各自独立', (t) => {
  const { s, person, source, read, list, save, copy } = fixture(t)
  const a = save('普通一', '  先问好 🐟\n\t第二行\n')
  const b = save('置顶一', undefined, true)
  const c = save('普通二')
  const d = save('置顶二', undefined, true)
  save('不复制')
  s.select(person)
  const preview = read()
  const old = save('本机已有')
  const oldPin = save('已有置顶', undefined, true)
  const next = copy([a, d, b, c])
  assert.deepEqual(
    next.map((p) => p.title),
    [d.title, b.title, oldPin.title, c.title, a.title, old.title],
  )
  assert.deepEqual(next[2], oldPin)
  assert.deepEqual(next[5], old)
  for (const row of [a, b, c, d]) {
    const target = next.find((x) => x.title === row.title)!
    assert.notEqual(target.id, row.id)
    assert.notEqual(target.revision, row.revision)
    assert.deepEqual(target, { ...row, ...ref(target) })
  }
  assert.throws(() => copy([a, d, b, c]), /重复/)
  assert.deepEqual(list(), next)
  assert.deepEqual(read(), preview)
  s.run('DELETE FROM people WHERE id=?', source)
  assert.deepEqual(list(), next)
  assert.deepEqual(s.all('PRAGMA foreign_key_check'), [])
})

test('拒绝空选、重复项、篡改、跨角色或跨用途条目、无效来源和切换前的旧请求', async (t) => {
  const { s, engine, third, source, person, cmd, list, save } = fixture(t)
  const row = ref(save('有效条目'))
  const social = ref(save('社交', undefined, true, 'reply'))
  s.select(third)
  const wrong = ref(save('第三角色'))
  s.select(person)
  const base = { ...cmd, action: 'copy', items: [row] }
  const bad: unknown[] = [
    { ...base, scope: 'other' },
    { ...base, scope: 'reply' },
    { ...base, person: third },
    { ...base, source: third },
    { ...base, action: 'source', person: third },
  ]
  for (const source of [null, person, '', [], 123, '不存在']) {
    bad.push({ ...base, source }, { ...cmd, source, action: 'source' })
  }
  for (const items of [
    null,
    [],
    {},
    'a',
    new Array(1),
    Array(phraseLimit + 1).fill(row),
    [row, row],
    [row, null],
    [row, wrong],
    [row, social],
    [{ ...row, text: '伪造正文' }],
    [{ ...row, revision: [] }],
    [{ ...row, id: null }],
    [{ ...row, id: wrong.id }],
    [{ ...row, revision: wrong.revision }],
    [{ id: row.id }],
    [[row]],
  ])
    bad.push({ ...base, items })
  for (const request of bad) {
    const r = await engine.run(request as PhraseCommand)
    assert.ok(r.error)
    assert.equal(r.phrases, undefined)
  }
  assert.deepEqual(list(), [])
  assert.deepEqual(list('reply'), [])
  s.select(third)
  assert.ok((await engine.run({ ...cmd, action: 'copy', items: [row] })).error)
  s.select(person)
  s.run('DELETE FROM people WHERE id=?', source)
  assert.ok((await engine.run({ ...cmd, action: 'source' })).error)
  assert.ok((await engine.run({ ...cmd, action: 'copy', items: [row] })).error)
  assert.deepEqual(list(), [])
})

test('来源编辑、删除或改为置顶会使旧选择失效，重新读取后可复制新版本', (t) => {
  const { s, source, person, save, read, copy, list } = fixture(t)
  save('原始')
  save('保留')
  s.select(person)
  const [keep, original] = read()
  s.select(source)
  phrases(s, {
    op: 'phrases',
    scope: 'chat',
    person: source,
    action: 'save',
    ...original,
    pinned: true,
    text: '新版',
  })
  s.select(person)
  assert.throws(() => copy([keep, original]), /变化/)
  assert.deepEqual(list(), [])
  const [updated] = read()
  s.select(source)
  phrases(s, { op: 'phrases', scope: 'chat', person: source, action: 'delete', ...ref(keep) })
  s.select(person)
  assert.throws(() => copy([keep, updated]), /变化/)
  assert.deepEqual(list(), [])
  assert.equal(copy([updated])[0].text, '新版')
  assert.equal(list()[0].pinned, true)
})

test('目标在预览后出现全半角同名或相同正文，整批不覆盖，同内容可分别用于不同用途', (t) => {
  const { s, person, save, read, copy, list } = fixture(t)
  save('Hello', '  原文\n正文')
  save('独立')
  const reply = save('Hello', '  原文\n正文', false, 'reply')
  s.select(person)
  const selected = read()
  const existing = [save('ＨＥｌｌｏ', '其他文字')]
  assert.throws(() => copy(selected), /重复/)
  assert.deepEqual(list(), existing)
  assert.equal(copy([reply], 'reply')[0].text, reply.text)
  s.run("DELETE FROM phrases WHERE person=? AND scope='chat'", person)
  const sameBody = save('另一标题', '  原文\r\n正文')
  assert.throws(() => copy(selected), /重复/)
  assert.deepEqual(list(), [sameBody])
  assert.equal(copy([selected[0]])[0].title, '独立')
})

test('复制时重新核对目标剩余容量，59 条时两条一起复制失败，单条可填满', (t) => {
  const { s, person, save, read, copy, list } = fixture(t)
  save('一')
  save('二')
  s.select(person)
  const selected = read()
  for (let i = 0; i < phraseLimit - 1; i++) save('已有' + i)
  const before = list()
  assert.throws(() => copy(selected), /60/)
  assert.deepEqual(list(), before)
  assert.equal(copy([selected[0]]).length, phraseLimit)
  assert.throws(() => copy([selected[1]]), /60/)
  assert.deepEqual(list().slice(1), before)
})

test('多项复制写到一半数据库失败，整批回滚并释放写锁，源和目标列表不变', (t) => {
  const { s, person, save, read, copy, list } = fixture(t)
  save('先写入')
  save('中途失败')
  s.select(person)
  const old = save('已有')
  const selected = read()
  s.db.exec(
    "CREATE TRIGGER fail_copy BEFORE INSERT ON phrases WHEN NEW.title='中途失败' AND EXISTS(SELECT 1 FROM phrases WHERE person=NEW.person AND title='先写入') BEGIN SELECT RAISE(ABORT,'fixture'); END",
  )
  assert.throws(() => copy(selected), /fixture/)
  assert.equal(s.db.isTransaction, false)
  assert.deepEqual(list(), [old])
  assert.deepEqual(read(), selected)
  s.db.exec('DROP TRIGGER fail_copy')
  assert.equal(copy(selected).length, 3)
})

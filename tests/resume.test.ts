import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Engine } from '../src/main/engine'
import { Vault } from '../src/main/vault'
import { Store } from '../src/main/store'
import { resume } from '../src/main/resume'
import { archiveProcessor } from '../src/main/archive'
import { context } from '../src/shared/api'
import { appendNote, groupSaved, markLimit, noteLimit, type MarkRef } from '../src/shared/resume'

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'su7-resume-'))
  const db = join(dir, 'test.sqlite')
  const s = new Store(db)
  const engine = new Engine(
    s,
    new Vault(dir, {
      isEncryptionAvailable: () => false,
      getSelectedStorageBackend: () => 'basic_text',
      decryptString: () => assert.fail(),
      encryptString: () => assert.fail(),
    }),
  )
  t.after(() => {
    engine.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const { person, room } = s.profile
  const cmd = { op: 'resume', person } as const
  const list = () => resume(s, { ...cmd, action: 'list' }, false).resume!
  function add(question = '去海边散步', answer = '沿栈道走。', status = 'done') {
    const reply = s.begin(question)
    s.run('UPDATE lines SET content=?,status=? WHERE id=?', answer, status, reply)
    const [{ line }] = s.all<{ line: string }>(
      "SELECT id line FROM lines WHERE room=? AND role='user' ORDER BY rowid DESC LIMIT 1",
      s.profile.room,
    )
    return { line, reply }
  }
  const save = (line: string, note = '', revision?: string) =>
    resume(s, { ...cmd, action: 'save', room, line, note, revision }, false).resume!.saved[0]
  return { s, db, engine, room, person, cmd, add, list, save }
}

test('最近会话跨模式，每个会话仅最后一轮，忽略空会话，按提问顺序保留十二条', (t) => {
  const { s, list, add, person } = fixture(t)
  assert.deepEqual(list(), { recent: [], saved: [] })
  for (let i = 0; i < 14; i++) {
    s.newRoom()
    add('开头')
    add('问题' + i)
  }
  s.select(person, '编程')
  add('调试', '未完成的草稿', 'stopped')
  s.newRoom()
  s.run('UPDATE lines SET time=12345')
  const { recent } = list()
  assert.equal(recent.length, 12)
  assert.equal(recent[0].mode, '编程')
  assert.equal(recent[0].answer, '')
  assert.equal(recent[1].question, '问题13')
  assert.equal(recent.at(-1)?.question, '问题3')
})

test('返回跨模式的历史页，定位原轮，不新建分支，不中断正在生成的回复', (t) => {
  const { s, person, room, add, save, cmd } = fixture(t)
  const { line } = add()
  const { revision } = save(line)
  for (let i = 1; i < 96; i++) add('第' + i + '轮')
  s.select(person, '编程')
  const other = s.profile.room
  const open = { ...cmd, room, line, action: 'open', revision } as const
  assert.throws(() => resume(s, open, true), /回复结束/)
  assert.equal(s.profile.room, other)
  const result = resume(s, open, false)
  assert.equal(result.focus, line)
  assert.equal(result.page?.offset, 160)
  assert.equal(result.page?.lines[0].id, line)
  assert.equal(s.profile.mode, '陪伴')
  assert.equal(s.profile.room, room)
  assert.equal(s.rooms().length, 1)
})

test('留存更新、移除和带便签打开都校验版本，移除不改原问答', (t) => {
  const { s, room, save, list, add, cmd } = fixture(t)
  const { line } = add()
  const old = save(line, '  明天\r\n接着走  ')
  assert.equal(old.note, '明天\n接着走')
  assert.throws(() => save(line, '覆盖'), /变化/)
  const revised = save(line, '今天', old.revision)
  assert.notEqual(old.revision, revised.revision)
  for (const action of ['open', 'remove'] as const)
    assert.throws(() => resume(s, { ...cmd, room, line, action, revision: old.revision }, false), /变化/)
  assert.equal(list().saved[0].note, '今天')
  resume(s, { ...cmd, room, line, action: 'remove', revision: revised.revision }, false)
  assert.equal(list().saved.length, 0)
  assert.equal(list().recent[0].question, '去海边散步')
  assert.throws(() => save(line, '复活', revised.revision))
})

test('隔离其他角色、错误会话与回复 ID，原会话删除后标记清除', (t) => {
  const { s, person, room, add, save, cmd, list } = fixture(t)
  const { line, reply } = add()
  assert.throws(() => save(reply))
  const { revision } = save(line, '私有便签')
  s.newRoom()
  const otherRoom = s.profile.room
  assert.throws(() => save(line, '', revision), /会话已切换/)
  assert.throws(() => resume(s, { ...cmd, action: 'open', line, room: otherRoom }, false))
  const other = s.people().find((p) => p.id !== person)!.id
  s.select(other)
  assert.throws(list, /角色已切换/)
  assert.throws(() => resume(s, { ...cmd, action: 'open', person: other, line, room }, false))
  assert.throws(() => resume(s, { ...cmd, action: 'remove', person: other, line, room, revision }, false))
  assert.deepEqual(resume(s, { ...cmd, person: other, action: 'list' }, false).resume, {
    recent: [],
    saved: [],
  })
  s.select(person, '陪伴', otherRoom)
  assert.equal(list().saved.length, 1)
  s.run('DELETE FROM rooms WHERE id=?', room)
  assert.equal(s.all('SELECT line FROM resume_marks').length, 0)
  assert.throws(() => resume(s, { ...cmd, room, line, action: 'open' }, false))
})

test('便签字数和总量限制，达到上限仍可编辑，摘录不截断表情', (t) => {
  const { add, save, list } = fixture(t)
  const { line } = add('🐟'.repeat(128), '🌈'.repeat(180))
  for (const invalid of ['过'.repeat(noteLimit + 1), '含\0字符', '\ud800', '\u202e'])
    assert.throws(() => save(line, invalid))
  const first = save(line, '鱼'.repeat(noteLimit))
  assert.equal(first.question, '🐟'.repeat(120))
  assert.equal(first.answer, '🌈'.repeat(120))
  for (let i = 1; i < markLimit; i++) save(add().line)
  assert.throws(() => save(add().line), /最多/)
  save(line, '更新', first.revision)
  assert.equal(list().saved.length, markLimit)
  assert.equal(list().saved[0].note, '更新')
})

test('便签仅在清单中取回，不进入状态快照、模型上下文、人格卡或私人备份', async (t) => {
  const { db, s, person, engine, cmd, room, add } = fixture(t)
  const { line } = add()
  const note = '只给自己看的续聊便签'
  const result = await engine.run({ ...cmd, action: 'save', room, line, note })
  assert.equal(result.error, undefined)
  assert.deepEqual(result.state.marked, [line])
  assert.equal(result.resume?.saved[0].note, note)
  const backup = await archiveProcessor()({ op: 'encode', db, profile: s.profile })
  assert.ok('value' in backup && backup.value instanceof Uint8Array)
  for (const text of [
    JSON.stringify(engine.state()),
    JSON.stringify(context(engine.state())),
    s.export(person),
    Buffer.from(backup.value).toString(),
  ]) {
    assert.ok(!text.includes(note))
    assert.ok(!text.includes(result.resume!.saved[0].revision))
  }
})

test('追加便签保留原草稿、换行与缩进，重复追加与超长均不会丢失内容', () => {
  assert.equal(appendNote('', '继续'), '继续')
  assert.equal(appendNote('  前文  ', '下一行'), '  前文  \n\n下一行')
  assert.equal(appendNote('前文\n\n继续', '继续'), '前文\n\n继续')
  assert.equal(appendNote('继续', '继续'), '继续')
  assert.equal(appendNote('继续', ''), '继续')
  assert.equal(appendNote('文'.repeat(99997), '字')?.length, 100000)
  assert.equal(appendNote('文'.repeat(99998), '字'), undefined)
})

function collection(t: TestContext) {
  const data = fixture(t)
  const { s, save, add, person, cmd } = data
  const first = save(add('先散步').line, '周六')
  const second = save(add('再喝茶').line, '周日')
  s.select(person, '编程')
  const third = resume(
    s,
    { ...cmd, action: 'save', line: add('练习循环').line, room: s.profile.room, note: '周一' },
    false,
  ).resume!.saved[0]
  s.run("UPDATE rooms SET title='同名会话'")
  s.run('UPDATE lines SET time=1')
  const revise = ({ line, room, revision }: MarkRef, note: string) =>
    resume(s, { ...cmd, action: 'revise', room, line, revision, note }, false).resume!
  const remove = (...items: MarkRef[]) => resume(s, { ...cmd, action: 'removeMany', items }, false).resume!
  return { ...data, first, second, third, revise, remove }
}

test('按会话分组使用独立标识，同名与时间相同仍按消息顺序，编辑改变组顺序且不改原列表', (t) => {
  const { first, second, third, revise, list } = collection(t)
  const groups = () => groupSaved(list().saved).map((g) => g.map((q) => q.question))
  assert.deepEqual(groups(), [['练习循环'], ['先散步', '再喝茶']])
  revise(first, '优先看')
  assert.deepEqual(groups(), [['先散步', '再喝茶'], ['练习循环']])
  const { saved } = list()
  groupSaved(saved)
  assert.deepEqual(
    saved.map((q) => q.line),
    [first.line, third.line, second.line],
  )
  assert.deepEqual(
    groupSaved(saved.filter((q) => q.line === second.line))
      .flat()
      .map((q) => q.question),
    ['再喝茶'],
  )
})
test('原地改签只能编辑已有版本，不换会话和模式，不变更问答和授权，留空保留标记', (t) => {
  const { s, engine, first, revise, add } = collection(t)
  const { line } = add('未打标记')
  const before = engine.state()
  const edited = revise(first, '  明早\r\n散步  ').saved[0]
  assert.equal(edited.note, '明早\n散步')
  assert.notEqual(edited.revision, first.revision)
  assert.throws(() => revise(first, '过期修改'), /已变化/)
  assert.throws(() => revise({ ...first, room: s.profile.room }, '不匹配'))
  assert.throws(() => revise({ ...first, room: s.profile.room, line }, '凭空添加'))
  assert.throws(() => revise(edited, '鱼'.repeat(noteLimit + 1)))
  assert.throws(() => revise(edited, '坏\0字符'))
  const cleared = revise(edited, '  ')
  assert.equal(cleared.saved[0].note, '')
  assert.equal(cleared.saved.length, 3)
  const after = engine.state()
  assert.deepEqual({ ...before, version: after.version }, after)
})
test('批量移除只影响所选标记，跨模式、单条和重复提交，不删除历史', (t) => {
  const { s, first, second, third, remove, list, engine } = collection(t)
  const before = engine.state()
  const recent = list().recent
  assert.deepEqual(
    remove(first, third).saved.map((item) => item.line),
    [second.line],
  )
  assert.deepEqual(list().recent, recent)
  assert.deepEqual(engine.state().lines, before.lines)
  assert.equal(s.profile.room, before.room)
  assert.deepEqual(engine.state().marked, [])
  assert.throws(() => remove(first, third), /已变化/)
  assert.deepEqual(remove(second).saved, [])
})
test('批量移除遇到空选择、重复、无效版本、变更或跨角色时整批保留', (t) => {
  const { s, person, first, second, third, remove, list, revise } = collection(t)
  revise(third, '已更新')
  const before = list()
  assert.throws(() => remove())
  assert.throws(() => remove(...Array(markLimit + 1).fill(first)))
  for (const bad of [
    first,
    third,
    { ...second, room: third.room },
    { ...second, revision: '' },
    null as unknown as MarkRef,
  ]) {
    assert.throws(() => remove(first, bad))
    assert.deepEqual(list(), before)
  }
  const current = s.profile.room
  s.select(s.people().find((p) => p.id !== person)!.id)
  assert.throws(() => remove(first, second), /角色已切换/)
  s.begin('其他角色的提问')
  const [{ question }] = s.all<{ question: string }>(
    "SELECT id question FROM lines WHERE room=? AND role='user'",
    s.profile.room,
  )
  const foreign = resume(
    s,
    {
      op: 'resume',
      person: s.profile.person,
      room: s.profile.room,
      action: 'save',
      line: question,
      note: '其他便签',
    },
    false,
  ).resume!.saved[0]
  s.select(person, '编程', current)
  assert.throws(() => remove(first, foreign))
  assert.throws(() => revise(foreign, '不应写入'))
  assert.deepEqual(list(), before)
  assert.equal(s.all("SELECT line FROM resume_marks WHERE note='其他便签'").length, 1)
})
test('批量移除到最后一条发生写入错误，事务回滚并可重新操作', (t) => {
  const { s, first, second, third, remove, list } = collection(t)
  const before = list()
  s.db.exec(
    "CREATE TRIGGER reject_mark BEFORE DELETE ON resume_marks WHEN OLD.note='周一' BEGIN SELECT RAISE(ABORT,'test rollback'); END",
  )
  assert.throws(() => remove(first, second, third), /test rollback/)
  assert.deepEqual(list(), before)
  s.db.exec('DROP TRIGGER reject_mark')
  assert.deepEqual(remove(first, second, third).saved, [])
})

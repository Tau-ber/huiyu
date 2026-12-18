import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { archiveProcessor } from '../src/main/archive'
import { Engine } from '../src/main/engine'
import { SocialHub } from '../src/main/social/hub'
import { Store } from '../src/main/store'
import { Vault } from '../src/main/vault'
import type { Command } from '../src/shared/api'
import {
  phraseLimit,
  phraseTextLimit,
  phraseTitleLimit,
  type Phrase,
  type PhraseCommand,
} from '../src/shared/phrases'

function setup(t: TestContext) {
  mkdirSync('.tmp', { recursive: true })
  const dir = mkdtempSync('.tmp/phrases-')
  const db = join(dir, 'profile.sqlite')
  const vault = new Vault(dir, {
    isEncryptionAvailable: () => false,
    getSelectedStorageBackend: () => 'basic_text',
    encryptString: () => assert.fail(),
    decryptString: () => assert.fail(),
  })
  let engine = new Engine(new Store(db), vault)
  const store = () => engine.store
  const reload = () => {
    engine.close()
    engine = new Engine(new Store(db), vault)
  }
  t.after(() => {
    engine.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const chat = { op: 'phrases', person: store().profile.person, scope: 'chat' } as const
  const reply = { ...chat, scope: 'reply' } as const
  const run = async (c: Command) => {
    const result = await engine.run(c)
    assert.equal(result.error, undefined)
    return result
  }
  const ok = async (command: PhraseCommand) => {
    const result = await run(command)
    assert.ok(result.phrases)
    assert.equal('phrases' in result.state, false)
    return result.phrases
  }
  const reject = async (command: unknown) => {
    const result = await engine.run(command as Command)
    assert.ok(result.error)
    assert.equal(result.phrases, undefined)
  }
  return { db, vault, store, reload, chat, reply, run, ok, reject }
}

function value(title: string, text = title + ' 正文', pinned = false) {
  return { action: 'save' as const, title, text, pinned }
}
function remove({ id, revision }: Phrase) {
  return { action: 'delete' as const, id, revision }
}

test('在没有常用语附表的旧资料中初始化，中文和多行缩进重启后保留，两个聊天模式共享', async (t) => {
  const { chat, store, run, reload, ok } = setup(t)
  const room = store().profile.room
  store().run("UPDATE rooms SET title='原会话' WHERE id=?", room)
  store().db.exec('DROP TABLE phrases')
  reload()
  assert.deepEqual(await ok({ ...chat, action: 'list' }), [])
  const [p] = await ok({ ...chat, ...value(' 代码说明 ', '  先看这里 👩🏽‍💻\r\n\tif (a) {\r\n\t}\n') })
  assert.equal(p.title, '代码说明')
  assert.equal(p.text, '  先看这里 👩🏽‍💻\n\tif (a) {\n\t}\n')
  assert.deepEqual(Object.keys(p).sort(), ['id', 'pinned', 'revision', 'text', 'title'])
  await run({ op: 'mode', mode: '编程' })
  reload()
  assert.deepEqual(await ok({ ...chat, action: 'list' }), [p])
  const old = await run({ op: 'mode', mode: '陪伴' })
  assert.equal(old.state.room, room)
  assert.equal(old.state.rooms[0].title, '原会话')
})

test('置顶和非置顶分别按最近保存排序，编辑保留标识，过期编辑或删除无效', async (t) => {
  const { chat, ok, reject } = setup(t)
  const [first] = await ok({ ...chat, ...value('一') })
  const [pinned] = await ok({ ...chat, ...value('二', '置顶二', true) })
  await ok({ ...chat, ...value('三') })
  const [updated, second, third] = await ok({ ...chat, ...first, action: 'save', pinned: true })
  assert.equal(updated.id, first.id)
  assert.notEqual(updated.revision, first.revision)
  assert.deepEqual(second, pinned)
  assert.equal(third.title, '三')
  await reject({ ...chat, ...first, action: 'save', text: '过期修改' })
  await reject({ ...chat, ...remove(first) })
  const [a, b, c] = await ok({ ...chat, ...updated, action: 'save', pinned: false, title: '更名' })
  assert.deepEqual([a.title, b.title, c.title], ['二', '更名', '三'])
  assert.deepEqual(await ok({ ...chat, ...remove(b) }), [a, c])
  await reject({ ...chat, ...b, action: 'save' })
  assert.deepEqual(await ok({ ...chat, action: 'list' }), [a, c])
})

test('同名角色和两种用途相互隔离，切换前的操作失效，删除角色只移除其本人常用语', async (t) => {
  const { chat, reply, store, run, ok, reject } = setup(t)
  const [a] = await ok({ ...chat, ...value('常用') })
  const [b] = await ok({ ...reply, ...value('常用') })
  assert.notEqual(a.id, b.id)
  await reject({ ...reply, ...remove(a) })
  await reject({ ...chat, ...b, action: 'save' })
  const person = (await run({ op: 'card', card: store().card(chat.person) })).state.person
  assert.notEqual(person, chat.person)
  await reject({ ...chat, action: 'list' })
  await reject({ ...reply, ...value('旧窗口') })
  await reject({ ...chat, ...remove(a) })
  await reject({ ...chat, person, ...a, action: 'save' })
  await reject({ ...reply, person, ...remove(b) })
  assert.deepEqual(await ok({ ...chat, person, action: 'list' }), [])
  const [other] = await ok({ ...chat, person, ...value('常用') })
  await run({ op: 'deleteCard', id: chat.person })
  assert.deepEqual(await ok({ ...chat, person, action: 'list' }), [other])
  assert.deepEqual(
    store()
      .all<{ id: string }>('SELECT id FROM phrases')
      .map((r) => r.id),
    [other.id],
  )
  assert.deepEqual(store().all('PRAGMA foreign_key_check'), [])
})

test('拒绝无效操作、空白与单独的不可见字符、方向覆盖、非配对代理、长度越界和伪造修改', async (t) => {
  const { chat, ok, reject } = setup(t)
  const cmd = { ...chat, ...value('题'.repeat(phraseTitleLimit), '字'.repeat(phraseTextLimit)) }
  const [p] = await ok(cmd)
  for (const patch of [
    { scope: 'unknown' },
    { action: 'write' },
    { action: 'delete' },
    { id: null },
    { id: '' },
    { id: p.id },
    { revision: p.revision },
    { id: p.id, revision: '' },
    { pinned: 1 },
    { title: 5 },
    { text: [] },
    { title: cmd.title + '字' },
    { text: cmd.text + '字' },
    { title: '分\n行' },
    { title: '\t小标题' },
    { text: '\u0000文本' },
    { text: '\u202e文字' },
    { text: '末尾\uD800' },
    { text: '  \r\n\t ' },
    { title: '\u200b' },
    { text: '\u200d\ufe0f' },
  ])
    await reject({ ...chat, ...value('新标题'), ...patch })
  assert.deepEqual(await ok({ ...chat, action: 'list' }), [p])
})

test('标题按全半角和大小写去重，正文仅统一换行，编辑冲突不会覆盖任何一条', async (t) => {
  const { chat, ok, reject } = setup(t)
  const [a] = await ok({ ...chat, ...value('代码 ＡＢＣ', '原文\r\n示例') })
  await reject({ ...chat, ...value(' 代码 abc ', '另一条') })
  await reject({ ...chat, ...value('换标题', '原文\n示例') })
  const [b] = await ok({ ...chat, ...value('不同缩进', '  原文\n示例') })
  await reject({ ...chat, ...b, action: 'save', title: a.title })
  await reject({ ...chat, ...a, action: 'save', text: b.text })
  assert.deepEqual(await ok({ ...chat, action: 'list' }), [b, a])
})

test('单个用途存满后可修改和删除，释放的位置可复用，另一用途仍可添加', async (t) => {
  const { chat, reply, ok, reject } = setup(t)
  for (let i = 1; i <= phraseLimit; i++) await ok({ ...chat, ...value('短语' + i) })
  await reject({ ...chat, ...value('超限') })
  const [latest] = await ok({ ...chat, action: 'list' })
  const [p] = await ok({ ...chat, ...latest, action: 'save', pinned: true })
  assert.equal((await ok({ ...chat, ...remove(p) })).length, phraseLimit - 1)
  assert.equal((await ok({ ...chat, ...value('新加入') })).length, phraseLimit)
  assert.equal((await ok({ ...reply, ...value('新加入') })).length, 1)
})

test('列表仅显式查询可见，普通状态、聊天核对、社交拟稿、人格卡与默认私人备份均不含常用语', async (t) => {
  const { chat, reply, store, db, vault, run, ok } = setup(t)
  const noNetwork = () => assert.fail()
  const hub = new SocialHub(store(), vault, vault, {
    qq: noNetwork,
    weixin: noNetwork,
    telegram: noNetwork,
  })
  t.after(() => hub.close())
  const inbox = (await hub.run({ op: 'demo', platform: 'qq' })).inbox
  const [a] = await ok({ ...chat, ...value('聊天标记') })
  const [b] = await ok({ ...reply, ...value('回复标记') })
  const { state } = await run({ op: 'read' })
  assert.equal(state.lines.length, 0)
  const result = await run({
    op: 'send',
    room: state.room,
    service: state.service,
    text: '今天想说什么？',
    inspect: true,
  })
  assert.ok(result.review)
  const social = await hub.run({ op: 'draft', id: inbox.letters[0].id, history: true, local: true })
  assert.equal(social.review?.kind, 'draft')
  const backup = await archiveProcessor()({ op: 'encode', db, profile: store().profile })
  assert.ok('value' in backup && backup.value instanceof Uint8Array)
  const raw = [
    JSON.stringify(state),
    JSON.stringify(result),
    JSON.stringify(social),
    store().export(chat.person),
    Buffer.from(backup.value).toString('utf8'),
  ].join('\n')
  for (const p of [a, b])
    for (const token of [p.id, p.revision, p.title, p.text]) assert.ok(!raw.includes(token))
  assert.deepEqual(hub.snapshot(), inbox)
})

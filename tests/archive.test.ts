import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import type { BrowserWindow } from 'electron'
import { Store } from '../src/main/store'
import { Engine } from '../src/main/engine'
import { Vault } from '../src/main/vault'
import { memoryHash } from '../src/main/bond'
import { defaultSettings } from '../src/shared/bond'
import { handleArchive, imageSize } from '../src/main/archive'
import type { ArchiveCommand } from '../src/shared/archive'

function fixture(t: TestContext) {
  mkdirSync('.tmp', { recursive: true })
  const dir = mkdtempSync(resolve('.tmp/su7-archive-'))
  const path = join(dir, 'role.json')
  const s = new Store(join(dir, 'archive.sqlite'))
  const engine = new Engine(
    s,
    new Vault(dir, {
      isEncryptionAvailable: () => false,
      getSelectedStorageBackend: () => 'basic_text' as const,
      encryptString: (): never => assert.fail(),
      decryptString: (): never => assert.fail(),
    }),
  )
  t.after(() => {
    engine.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const runtime = {
    dialog: {
      async showSaveDialog() {
        return { canceled: false, filePath: path }
      },
      async showOpenDialog() {
        return { canceled: false, filePaths: [path] }
      },
    },
    nativeImage: {
      createFromBuffer: (): never => assert.fail(),
      createFromBitmap: (): never => assert.fail(),
    },
  }
  const person = s.profile.person
  const run = (c: ArchiveCommand) => handleArchive({} as BrowserWindow, engine, c, runtime)
  const base = { op: 'archive', person } as const
  async function backup() {
    const result = await run({ ...base, action: 'backup' })
    assert.equal(result.error, undefined)
    return readFileSync(path, 'utf-8')
  }
  async function preview() {
    const p = await run({ ...base, action: 'preview' })
    assert.equal(p.error, undefined)
    assert.ok(p.archivePreview && !p.archivePreview.locked)
    return p.archivePreview
  }
  return { person, base, path, s, engine, runtime, run, backup, preview }
}

test('私人备份隔离其他角色与服务，重建所有会话、分支标记和记忆关联', async (t) => {
  const { s, person, run, backup, preview, base, path, engine } = fixture(t)
  const other = s.people()[1].id
  s.run("INSERT INTO memories VALUES('other',?,'private-other',1)", other)
  s.run(
    "INSERT INTO services VALUES('local-service','test-host','http://127.0.0.1:9000','model-private','revision-secret')",
  )
  s.profile.service = 'local-service'
  s.run("INSERT INTO memories VALUES('saved',?,'叫我 小鱼',0)", person)
  s.run("INSERT INTO memory_meta VALUES('saved','称呼',1,1771285771000,'建议')")
  s.run("INSERT INTO memories VALUES('legacy',?,'我喜欢喝豆浆',1)", person)
  const prefs = { ...defaultSettings, warmth: 5, relationship: '老朋友', shareRelationship: true }
  s.run('INSERT INTO bond_settings VALUES(?,?)', person, JSON.stringify(prefs))
  const hash = memoryHash('我喜欢喝牛奶')
  s.run('INSERT INTO bond_ignored VALUES(?,?)', person, hash)
  function pair(text: string) {
    const id = s.begin(text)
    s.run("UPDATE lines SET status='done',content='已接收',error='request-secret' WHERE id=?", id)
  }
  pair('我想学素描')
  s.select(person, '编程')
  pair('示例 1')
  s.run('INSERT INTO copied SELECT id FROM lines WHERE room=?', s.profile.room)
  for (let i = 0; i < 41; i++) pair('检查函数 ' + i)
  s.run('UPDATE people SET paused=1 WHERE id=?', person)
  s.run('UPDATE rooms SET omitMemory=1 WHERE id=?', s.profile.room)
  const previous = engine.state()
  assert.equal(previous.bond.candidates.length, 1)
  const raw = await backup()
  assert.doesNotMatch(
    raw,
    /local-service|test-host|127\.0\.0\.1|model-private|revision-secret|request-secret|private-other/,
  )
  assert.ok(!raw.includes(person) && !raw.includes(previous.room))
  assert.doesNotMatch(s.export(person), /小鱼|素描|已接收|豆浆|老朋友/)
  const p = await preview()
  assert.equal(p.memories, 2)
  assert.equal(p.messages, 86)
  assert.equal(p.rooms, 2)
  assert.equal(p.candidates, 1)
  assert.equal(s.people().length, 3)
  writeFileSync(path, '{}')
  const restored = await run({ ...base, action: 'restore', token: p.token })
  assert.equal(restored.error, undefined)
  const next = restored.state
  assert.equal(next.mode, '编程')
  assert.equal(next.earlier, 4)
  assert.equal(next.rooms[0].omitMemory, 1)
  assert.equal(next.people.length, 4)
  assert.equal(next.service, 'demo')
  assert.notEqual(next.room, previous.room)
  assert.notEqual(next.person, person)
  assert.equal(s.card(next.person).preset, null)
  assert.equal(s.card(next.person).paused, true)
  assert.deepEqual(next.bond.settings, prefs)
  assert.equal(next.bond.conversations, 42)
  assert.equal(next.bond.candidates[0].text, previous.bond.candidates[0].text)
  assert.notEqual(next.bond.candidates[0].line, previous.bond.candidates[0].line)
  assert.equal(next.memories[0].pinned, true)
  assert.equal(next.memories[0].enabled, false)
  assert.equal(next.memories[0].origin, '建议')
  assert.equal(next.memories[1].category, '喜好')
  assert.equal(s.all('SELECT 1 FROM bond_ignored WHERE person=? AND hash=?', next.person, hash).length, 1)
  assert.equal(s.all("SELECT 1 FROM rooms WHERE person=? AND auth!=''", next.person).length, 0)
  s.profile.service = 'local-service'
  assert.ok(engine.state().needsConsent)
  s.run('DELETE FROM people WHERE id=?', person)
  s.select(next.person, '陪伴')
  assert.equal(engine.state().lines[0].content, '我想学素描')
  assert.equal(engine.state().bond.candidates.length, 1)
  assert.equal(s.all('PRAGMA foreign_key_check').length, 0)
})

test('取消、过期令牌、伪造路径、切换角色、写入失败均不覆盖数据', async (t) => {
  const { s, run, backup, preview, base, runtime, path } = fixture(t)
  await backup()
  const { token } = await preview()
  const other = await preview()
  assert.ok((await run({ ...base, action: 'restore', token })).error)
  assert.equal((await run({ ...base, action: 'cancel', token: other.token })).error, undefined)
  assert.ok((await run({ ...base, action: 'restore', token: other.token })).error)
  const next = await preview()
  s.db.exec(
    "CREATE TRIGGER failed BEFORE INSERT ON rooms BEGIN SELECT RAISE(ABORT, 'simulated error'); END;",
  )
  assert.ok((await run({ ...base, action: 'restore', token: next.token })).error)
  s.db.exec('DROP TRIGGER failed')
  assert.equal(s.profile.person, base.person)
  const forged = { ...base, action: 'preview', filePath: path } as const
  runtime.dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] })
  assert.equal((await run(forged)).archivePreview, undefined)
  runtime.dialog.showOpenDialog = async () => {
    s.select(s.people()[1].id)
    return { canceled: false, filePaths: [path] }
  }
  assert.match((await run(forged)).error!, /切换/)
  assert.equal(s.people().length, 3)
  assert.equal(s.all('SELECT 1 FROM bond_settings').length, 0)
})

test('校验结构、历史顺序、分类、图片和版本，拒绝角色卡与受损文件', async (t) => {
  const { s, run, backup, base, path } = fixture(t)
  const file = JSON.parse(await backup())
  for (const patch of [
    { version: 2 },
    { format: 'su7-companion.persona' },
    { rooms: [] },
    { active: 22 },
    { messages: [{ role: 'assistant', room: 0, time: 1, content: 'x', copied: false, status: 'done' }] },
    { memories: [{ origin: '自动', category: '隐藏' }] },
    { settings: { ...file.settings, apiKey: 'untrusted' } },
    { appearance: { avatarUrl: 'data:image/svg+xml;base64,AAAA' } },
    { appearance: { backgroundUrl: 'https://example.invalid/fetch' } },
    { appearance: { avatarUrl: 'data:image/png;base64,ABCD' } },
  ]) {
    writeFileSync(path, JSON.stringify({ ...file, ...patch }))
    const bad = await run({ ...base, action: 'preview' })
    assert.ok(bad.error)
    assert.doesNotMatch(bad.error, /untrusted|example\.invalid/)
    assert.equal(bad.archivePreview, undefined)
  }
  writeFileSync(path, '{broken-content')
  const bad = await run({ ...base, action: 'preview' })
  assert.ok(bad.error)
  assert.doesNotMatch(bad.error, /broken-content/)
  assert.equal(s.people().length, 3)
})

test('生成时禁止导出半条记录，恢复确认停止生成并隔离迟到片段', async (t) => {
  const { s, run, engine, base, preview, backup } = fixture(t)
  await backup()
  const { token } = await preview()
  const room = s.profile.room
  const sent = await engine.run({ op: 'send', room, text: '你是谁', service: 'demo' })
  assert.ok(!sent.error)
  assert.match((await run({ ...base, action: 'backup' })).error!, /生成/)
  const result = await run({ ...base, action: 'restore', token })
  assert.equal(result.error, undefined)
  assert.notEqual(result.state.person, base.person)
  assert.equal(s.all("SELECT 1 FROM lines WHERE room=? AND status='stopped'", room).length, 1)
  assert.equal(result.state.lines.length, 0)
})

test('先核对 PNG 和 JPEG 头，拦截超大或截断的图像，再调用原生解码器', () => {
  const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000500000002d0', 'hex')
  assert.deepEqual(imageSize(png), { width: 1280, height: 720 })
  png.writeUInt32BE(8193, 16)
  assert.throws(() => imageSize(png))
  png.writeUInt32BE(8000, 16)
  png.writeUInt32BE(6000, 20)
  assert.throws(() => imageSize(png))
  const jpg = Buffer.from('ffd8ffe0000600010002ffc2000b080175028001011100ffda', 'hex')
  assert.deepEqual(imageSize(jpg), { width: 640, height: 373 })
  assert.throws(() => imageSize(jpg.subarray(0, 10)))
  jpg.writeUInt16BE(0, 4)
  assert.throws(() => imageSize(jpg))
  assert.throws(() => imageSize(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" />')))
})

// Opt in on a desktop so headless CI can still run all SQLite and schema tests.
// Electron uses a fresh profile, synthetic pixels and stubbed file choosers only.
if (process.env.SU7_ARCHIVE_NATIVE === '1') {
  test('Electron 原生图片解码、缩放、备份、隔离、重置与删除', async (t) => {
    const { bundleMain } = await import('../scripts/desktop-bundle')
    const { checkImage } = await import('../scripts/quiet-electron.mjs')
    mkdirSync('.tmp', { recursive: true })
    const dir = mkdtempSync(resolve('.tmp/su7-image-test-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const outfile = join(dir, 'test-main.cjs')
    await bundleMain({
      outfile,
      stdin: {
        contents: `
        import {app,dialog,nativeImage} from 'electron'
        import {writeFileSync} from 'node:fs'
        import {join} from 'node:path'
        import assert from 'node:assert/strict'
        import {Store} from './src/main/store'
        import {Engine} from './src/main/engine'
        import {handleArchive} from './src/main/archive'
        app.setPath('userData',__dirname)
        app.whenReady().then(async()=>{
          const s=new Store(join(__dirname,'test.sqlite'))
          const e=new Engine(s,{status:()=> 'none'})
          const image=join(__dirname,'sample.png')
          const backup=join(__dirname,'test.json')
          const bitmap=nativeImage.createFromBitmap(Buffer.alloc(4*2000*1500,255),{width:2000,height:1500})
          writeFileSync(image,Buffer.concat([bitmap.toPNG(), Buffer.from('private-metadata')]))
          dialog.showOpenDialog=async(_,o)=>({canceled:false,filePaths:[o.filters[0].extensions.includes('json')?backup:image]})
          dialog.showSaveDialog=async()=>({canceled:false,filePath:backup})
          const archive=async args=>{
            const r=await handleArchive(null,e,{op:'archive',person:s.profile.person,...args})
            assert.equal(r.error,undefined)
            return r
          }
          const original=s.profile.person
          await archive({action:'photo',slot:'avatar'})
          await archive({action:'photo',slot:'background'})
          const check=()=> {
            const a=e.state().appearances[s.profile.person]
            assert.deepEqual(nativeImage.createFromDataURL(a.avatarUrl).getSize(),{width:144,height:144})
            assert.deepEqual(nativeImage.createFromDataURL(a.backgroundUrl).getSize(),{width:1600,height:1200})
            assert.ok(!Buffer.from(a.avatarUrl.split(',')[1],'base64').includes('private-metadata'))
          }
          check()
          assert.doesNotMatch(s.export(original),/base64/)
          await archive({action:'backup'})
          const preview=(await archive({action:'preview'})).archivePreview
          assert.ok(preview.avatar && preview.background)
          await archive({action:'restore',token:preview.token})
          check()
          assert.equal(e.state().appearances[original].backgroundUrl,undefined)
          await archive({action:'reset',slot:'avatar'})
          assert.ok(e.state().appearances[s.profile.person].backgroundUrl)
          await archive({action:'reset',slot:'background'})
          assert.equal(e.state().appearances[s.profile.person],undefined)
          s.run('DELETE FROM people WHERE id=?',original)
          assert.equal(s.all('SELECT 1 FROM appearance').length,0)
          e.close()
          app.exit(0)
        }).catch(err=>{console.error(err);app.exit(1)})
      `,
      },
    })
    checkImage(outfile)
  })
}

test('加密备份跨独立资料库恢复，密码和服务凭据不落入文件、预览或状态', async (t) => {
  const { randomUUID } = await import('node:crypto')
  const { unlockArchive } = await import('../src/main/archive-crypto')
  const input = fixture(t),
    output = fixture(t)
  const file = input.path + '.su7'
  const password = randomUUID() + '密码🐟'
  const key = randomUUID()
  input.runtime.dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })
  output.runtime.dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
  await input.engine.run({
    op: 'saveService',
    form: { name: 'private-service', baseUrl: 'http://127.0.0.1:7777/v1', model: 'private-model', key },
  })
  input.s.run("INSERT INTO memories VALUES('nickname',?,'叫我 柚子',1)", input.person)
  const id = input.s.begin('私聊秘密')
  input.s.run("UPDATE lines SET content='已接收',status='done' WHERE id=?", id)
  const save = await input.run({ ...input.base, action: 'protect', password })
  assert.equal(save.error, undefined)
  const blob = readFileSync(file)
  for (const secret of [password, key, '白龙星遥', '私聊秘密', '柚子']) assert.ok(!blob.includes(secret))
  const clear = JSON.stringify(await unlockArchive(blob, password))
  assert.ok(clear.includes('柚子') && clear.includes('私聊秘密'))
  for (const secret of [password, key, 'private-model', 'private-service', '127.0.0.1'])
    assert.ok(!clear.includes(secret))
  async function choose() {
    const p = await output.run({ ...output.base, action: 'preview' })
    assert.ok(p.archivePreview?.locked)
    assert.deepEqual(Object.keys(p.archivePreview).sort(), ['locked', 'token'])
    return p.archivePreview.token
  }
  const blocked = await choose()
  assert.ok((await output.run({ ...output.base, action: 'restore', token: blocked })).error)
  const token = await choose()
  const incorrect = await output.run({ ...output.base, action: 'unlock', token, password: password + 'x' })
  assert.match(incorrect.error!, /密码不正确或备份已损坏/)
  assert.ok(!incorrect.archivePreview)
  assert.equal(incorrect.state.people.length, 3)
  const verified = await output.run({ ...output.base, action: 'unlock', token, password })
  assert.ok(verified.archivePreview && !verified.archivePreview.locked)
  assert.equal(verified.archivePreview.messages, 2)
  assert.notEqual(token, verified.archivePreview.token)
  assert.equal(verified.state.people.length, 3)
  const restored = await output.run({
    ...output.base,
    action: 'restore',
    token: verified.archivePreview.token,
  })
  assert.ok(!restored.error)
  assert.equal(restored.state.people.length, 4)
  assert.equal(restored.state.memories[0].text, '叫我 柚子')
  assert.equal(restored.state.lines[0].content, '私聊秘密')
  assert.equal(restored.state.services.length, 1)
  output.s.select(output.person)
  assert.ok(
    (await output.run({ ...output.base, action: 'restore', token: verified.archivePreview.token })).error,
  )
  for (const result of [save, incorrect, verified, restored]) {
    assert.ok(!JSON.stringify(result).includes(password))
    assert.ok(!JSON.stringify(result).includes(key))
  }
  for (const f of [input, output]) {
    const db = readFileSync(resolve(f.path, '../archive.sqlite'))
    assert.ok(!db.includes(password) && !db.includes(key))
  }
})

test('每次加密使用独立盐和 IV，认证拒绝头、标签、密文损坏和截断', async () => {
  const { lockArchive, unlockArchive, isLocked } = await import('../src/main/archive-crypto')
  const { randomUUID } = await import('node:crypto')
  const password = randomUUID()
  const a = await lockArchive('{"test":"好"}', password)
  const b = await lockArchive('{"test":"好"}', password)
  assert.ok(!a.subarray(8, 24).equals(b.subarray(8, 24)))
  assert.ok(!a.subarray(24, 36).equals(b.subarray(24, 36)))
  assert.ok(!isLocked(a.subarray(0, 52)))
  for (const offset of [0, 7, 8, 24, 36, 52]) {
    const corrupt = Buffer.from(a)
    corrupt[offset] ^= 1
    await assert.rejects(unlockArchive(corrupt, password), /密码不正确或备份已损坏|格式无效/)
  }
  await assert.rejects(unlockArchive(a.subarray(0, -1), password), /密码不正确或备份已损坏/)
  for (const bad of ['', '比要求短', ' '.repeat(12), 'x'.repeat(257), 'x'.repeat(12) + '\ud800'])
    await assert.rejects(lockArchive('{}', bad), /无效/)
})

test('取消会使解锁令牌失效，限制并发和文件大小，失败不回退明文', async (t) => {
  const { maxLocked } = await import('../src/main/archive-crypto')
  const { truncateSync } = await import('node:fs')
  const { runtime, path, run, base } = fixture(t)
  const password = '测试临时模拟密码仅用于本地验证'
  assert.ok((await run({ ...base, action: 'protect', password })).error)
  const file = path + '.su7'
  runtime.dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })
  runtime.dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
  const first = run({ ...base, action: 'protect', password })
  assert.match((await run({ ...base, action: 'protect', password })).error!, /正在处理/)
  assert.ok(!(await first).error)
  const selected = await run({ ...base, action: 'preview' })
  const token = selected.archivePreview!.token
  const attempt = run({ ...base, action: 'unlock', password, token })
  await run({ ...base, action: 'cancel', token })
  const canceled = await attempt
  assert.equal(canceled.archivePreview, undefined)
  assert.match(canceled.error!, /已失效/)
  truncateSync(file, maxLocked + 1)
  assert.match((await run({ ...base, action: 'preview' })).error!, /64 MB/)
})

test('备份恢复角色的称呼、置顶按需开关，旧格式不变，异常开关拒绝导入', async (t) => {
  const { s, person, run, backup, preview, base, path, engine } = fixture(t)
  const old = JSON.parse(await backup())
  assert.ok(!Object.hasOwn(old.settings, 'nameOnDemand'))
  assert.ok(!Object.hasOwn(old.settings, 'pinOnDemand'))
  const flags = { selective: true, nameOnDemand: true, pinOnDemand: true }
  const r = await engine.run({ op: 'bond', person, action: 'settings', patch: flags })
  assert.equal(r.error, undefined)
  const json = JSON.parse(await backup())
  assert.deepEqual(json.settings, { ...defaultSettings, ...flags })
  const data = s.all<{ data: string }>('SELECT data FROM bond_settings WHERE person=?', person)[0].data
  assert.doesNotMatch(data, /OnDemand/)
  writeFileSync(path, JSON.stringify({ ...json, settings: { ...json.settings, nameOnDemand: 'true' } }))
  assert.ok((await run({ ...base, action: 'preview' })).error)
  writeFileSync(path, JSON.stringify(json))
  const p = await preview()
  const restored = await run({ ...base, action: 'restore', token: p.token })
  assert.equal(restored.error, undefined)
  assert.notEqual(restored.state.person, person)
  assert.deepEqual(restored.state.bond.settings, json.settings)
  const updated = await engine.run({
    op: 'bond',
    person: restored.state.person,
    action: 'settings',
    patch: { nameOnDemand: false },
  })
  assert.deepEqual(updated.state.bond.settings, { ...defaultSettings, selective: true, pinOnDemand: true })
  const other = s.all('SELECT * FROM recall_options')
  assert.equal(other.length, 2)
  await engine.run({ op: 'deleteCard', id: restored.state.person })
  assert.equal(s.all('SELECT * FROM recall_options').length, 1)
  assert.ok(!s.export(person).includes('OnDemand'))
})

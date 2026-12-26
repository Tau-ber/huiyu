import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setImmediate as tick } from 'node:timers/promises'
import { SocialHub } from '../src/main/social/hub'
import type { BotCredential, BotHooks, Connector, Incoming } from '../src/main/social/types'
import { Store } from '../src/main/store'
import { Vault } from '../src/main/vault'
import { inboxLimit, socialLimit, type SocialCommand, type SocialCount } from '../src/shared/social'

const platform = 'qq'
const account = { id: '10100001', secret: 'fake-qq-only-for-tests' }
const nextAccount = { id: '10100002', secret: 'fake-other-qq-only-for-tests' }
const endpoint = 'https://api.bot.qq.com'
const unavailable = {
  isEncryptionAvailable: () => false,
  getSelectedStorageBackend: () => 'basic_text' as const,
  encryptString: (): never => assert.fail(),
  decryptString: (): never => assert.fail(),
}

function fixture(t: TestContext, storage: ConstructorParameters<typeof Vault>[1] = unavailable) {
  const dir = mkdtempSync(join(tmpdir(), 'su7-hub-'))
  const botDir = join(dir, 'social')
  const store = new Store(join(dir, 'chat.sqlite'))
  const modelVault = new Vault(dir, unavailable)
  const sent: { key: string; text: string }[] = []
  const counts: SocialCount[] = []
  const connections: { hooks: BotHooks; credential: BotCredential; fail: (reason: Error) => void }[] = []
  const fake: Connector = (cred, hooks) =>
    new Promise((resolve, reject) => {
      assert.ok(cred)
      connections.push({ hooks, credential: cred, fail: reject })
      hooks.signal.addEventListener('abort', () => resolve(), { once: true })
    })
  const start = () =>
    new SocialHub(
      store,
      modelVault,
      new Vault(botDir, storage),
      {
        qq: fake,
        telegram: async () => assert.fail(),
        weixin: async () => assert.fail(),
      },
      (v) => counts.push(v),
    )
  let hub = start()
  t.after(() => {
    hub.close()
    store.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const run = async (c: SocialCommand, rejected = false) => {
    const r = await hub.run(c)
    if (rejected) assert.ok(r.error)
    else assert.equal(r.error, undefined)
    return r
  }
  const connect = async (cred = account, remember = false) => {
    const n = connections.length
    await run({ op: 'connect', platform, remember, ...cred })
    assert.equal(connections.length, n + 1)
    return connections[n]
  }
  const online = async (cred = account, remember = false) => {
    const c = await connect(cred, remember)
    c.hooks.ready(cred)
    return c
  }
  const snapshot = () => hub.snapshot()
  const link = () => snapshot().links.find((l) => l.platform === platform)!
  const incoming = (key: string, more: Partial<Incoming> = {}): Incoming => ({
    key,
    author: '同一个名字',
    peer: 'USER_0',
    group: false,
    text: '来信' + key,
    reply: async (text, signal) => {
      signal.throwIfAborted()
      sent.push({ key, text })
    },
    ...more,
  })
  const preview = async (id: string, text = '回信内容') => {
    const { review } = await run({ op: 'reply', id, text })
    assert.ok(review && review.kind === 'send')
    assert.equal(review.body, text)
    return { op: 'confirm', token: review.token, id } as const
  }
  return {
    botDir,
    store,
    modelVault,
    connections,
    sent,
    counts,
    run,
    connect,
    online,
    snapshot,
    link,
    incoming,
    preview,
    close: () => hub.close(),
    restart: () => {
      hub.close()
      hub = start()
    },
  }
}

test('社交凭据仅在 READY 后保存，系统加密不可用时仅限本次运行，模型凭据独立', async (t) => {
  const h = fixture(t)
  h.modelVault.set('qq', endpoint, 'synthetic-local-model')
  const c = await h.connect(account, true)
  assert.equal(h.link().phase, 'connecting')
  assert.equal(h.link().saved, 'none')
  c.hooks.incoming(h.incoming('before'))
  assert.equal(h.snapshot().letters.length, 0)
  c.hooks.ready(account)
  assert.equal(h.link().account, account.id)
  assert.equal(h.link().saved, 'session')
  assert.equal(existsSync(join(h.botDir, 'credentials')), false)
  assert.ok(!JSON.stringify(h.snapshot()).includes(account.secret))
  await h.run({ op: 'disconnect', platform })
  assert.equal(h.link().saved, 'session')
  await h.run({ op: 'connect', platform, remember: true, ...nextAccount }, true)
  await h.run({ op: 'restore', platform })
  const next = h.connections.at(-1)!
  assert.deepEqual(next.credential, account)
  next.hooks.ready(next.credential)
  assert.equal(h.link().phase, 'online')
  h.restart()
  assert.ok(next.hooks.signal.aborted)
  assert.equal(h.link().saved, 'none')
  await h.run({ op: 'restore', platform }, true)
  assert.equal(h.connections.length, 2)
  assert.equal(h.modelVault.get('qq', endpoint), 'synthetic-local-model')
})

test('社交凭据解密失效时明确标记不可用，移除后允许新账号登录，不会自动连接', async (t) => {
  let locked = false
  const h = fixture(t, {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptString: (s) => Buffer.from(s).reverse(),
    decryptString: (b) => {
      if (locked) throw Error('test-keyring-blocked')
      return Buffer.from(b).reverse().toString()
    },
  })
  await h.online(account, true)
  assert.equal(h.link().saved, 'saved')
  const folder = join(h.botDir, 'credentials')
  const file = join(folder, readdirSync(folder)[0])
  const raw = readFileSync(file, 'utf8')
  assert.ok(!raw.includes(account.secret))
  assert.ok(!raw.includes(Buffer.from(JSON.stringify(account)).toString('base64url')))
  h.restart()
  assert.equal(h.link().phase, 'off')
  assert.equal(h.connections.length, 1)
  locked = true
  const r = await h.run({ op: 'restore', platform }, true)
  assert.doesNotMatch(r.error!, /test-keyring|fake-qq/)
  assert.equal(h.link().saved, 'unavailable')
  assert.equal(h.connections.length, 1)
  await h.run({ op: 'forget', platform })
  assert.equal(existsSync(file), false)
  await h.online(nextAccount)
  assert.equal(h.link().account, nextAccount.id)
  assert.equal(h.link().saved, 'none')
})

test('社交收件按连接去重，切换账号后旧回调、旧确认和旧草稿均不能改变新连接', async (t) => {
  const h = fixture(t)
  const a = await h.online()
  a.hooks.incoming(h.incoming('same'))
  a.hooks.incoming(h.incoming('same', { text: '重放改写' }))
  assert.equal(h.snapshot().letters.length, 1)
  const old = h.snapshot().letters[0]
  assert.equal(old.text, '来信same')
  const token = await h.preview(old.id)
  await h.run({ op: 'connect', platform, remember: false, ...nextAccount }, true)
  await h.run({ op: 'disconnect', platform })
  assert.ok(a.hooks.signal.aborted)
  assert.equal(h.snapshot().letters.length, 0)
  const b = await h.online(nextAccount)
  b.hooks.incoming(h.incoming('same', { text: '新账号的来信' }))
  const fresh = h.snapshot()
  assert.equal(fresh.letters.length, 1)
  assert.notEqual(fresh.letters[0].id, old.id)
  a.hooks.ready(account)
  a.hooks.status('旧连接状态')
  a.hooks.incoming(h.incoming('late'))
  a.fail(Error('旧连接报错'))
  await tick()
  await h.run(token, true)
  await h.run({ ...token, id: fresh.letters[0].id }, true)
  assert.deepEqual(h.snapshot(), fresh)
  assert.equal(h.sent.length, 0)
  assert.equal(h.counts.at(-1)!.pending, 1)
  assert.doesNotMatch(JSON.stringify(h.counts), /账号|USER_0|same|来信|fake-qq/)
  assert.equal(h.store.all('SELECT * FROM lines').length, 0)
})

test('单删只接受最新版本，缺少版本、旧预览与重复请求均保留当前收件箱', async (t) => {
  const h = fixture(t)
  const { hooks } = await h.online()
  hooks.incoming(h.incoming('first'))
  const {
    version,
    letters: [{ id }],
  } = h.snapshot()
  hooks.incoming(h.incoming('second'))
  const before = h.snapshot()
  const command = { op: 'discard', version, id } as const
  for (const invalid of [command, { op: 'discard', id } as SocialCommand]) {
    const rejected = await h.run(invalid, true)
    assert.match(rejected.error!, /重新核对/)
    assert.deepEqual(rejected.inbox, before)
  }
  const { inbox } = await h.run({ ...command, version: before.version })
  assert.deepEqual(inbox, {
    ...before,
    version: before.version + 1,
    letters: before.letters.filter((m) => m.id !== id),
  })
  assert.deepEqual((await h.run({ ...command, version: inbox.version }, true)).inbox, inbox)
  assert.equal(h.sent.length, 0)
})

test('意外断线保留失效提示但不可再发，重连清除旧收件，关闭后拒绝新命令', async (t) => {
  const h = fixture(t)
  const a = await h.online()
  a.hooks.incoming(h.incoming('original'))
  const old = h.snapshot().letters[0]
  const token = await h.preview(old.id)
  a.fail(Error('连接失败 ' + account.secret))
  await tick()
  assert.equal(h.link().phase, 'error')
  assert.ok(a.hooks.signal.aborted)
  assert.ok(!JSON.stringify(h.snapshot()).includes(account.secret))
  assert.equal(h.snapshot().letters[0].expired, true)
  assert.equal(h.counts.at(-1)!.pending, 0)
  await h.run(token, true)
  await h.run({ op: 'reply', id: old.id, text: '失效回复' }, true)
  await h.run({ op: 'connect', platform, ...account, remember: false, replaceIds: [old.id] })
  const b = h.connections.at(-1)!
  b.hooks.ready(account)
  assert.equal(h.snapshot().letters.length, 0)
  b.hooks.incoming(h.incoming('original'))
  assert.equal(h.snapshot().letters.length, 1)
  h.close()
  assert.ok(b.hooks.signal.aborted)
  b.hooks.incoming(h.incoming('dropped'))
  await h.run({ op: 'connect', platform, remember: false, ...account }, true)
  assert.equal(h.snapshot().letters.length, 0)
  assert.equal(h.sent.length, 0)
})

test('社交回复需核对，确认绑定目标和文字，可取消、被新预览替换且 90 秒失效', async (t) => {
  const h = fixture(t)
  const { hooks } = await h.online()
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  hooks.incoming(h.incoming('a'))
  hooks.incoming(h.incoming('b', { group: true, peer: 'GROUP_0' }))
  const [b, a] = h.snapshot().letters
  for (const text of ['', '    ', '\u202e重排', '字'.repeat(socialLimit + 1)])
    await h.run({ op: 'reply', text, id: a.id }, true)
  const initial = await h.preview(a.id, '旧草稿')
  const edited = await h.preview(a.id, '修改草稿')
  await h.run(initial, true)
  await h.run({ ...edited, id: b.id }, true)
  await h.run({ ...edited, token: 'wrong' }, true)
  await h.run({ op: 'cancel', id: a.id })
  await h.run(edited, true)
  const group = await h.run({ op: 'reply', text: '群里可见', id: b.id })
  assert.match(group.review!.title, /群聊.*GROUP_0/)
  assert.match(group.review!.detail, /群内/)
  t.mock.timers.tick(90_000)
  await h.run({ op: 'confirm', id: b.id, token: group.review!.token }, true)
  const discarded = await h.preview(a.id)
  await h.run({ op: 'discard', version: h.snapshot().version, id: a.id })
  await h.run(discarded, true)
  assert.equal(h.sent.length, 0)
  const allowed = await h.preview(b.id, '已核对过的内容')
  await h.run(allowed)
  assert.deepEqual(h.sent, [{ key: 'b', text: '已核对过的内容' }])
  await h.run(allowed, true)
  assert.equal(h.sent.length, 1)
})

test('并发点击确认仅调用一次，发送中不能丢弃或覆盖，回执未知时不允许重发', async (t) => {
  const h = fixture(t)
  const { hooks } = await h.online()
  let calls = 0
  let fail!: (e: Error) => void
  hooks.incoming(
    h.incoming('ambiguous', {
      reply: async () => {
        calls++
        await new Promise<void>((_, reject) => {
          fail = reject
        })
      },
    }),
  )
  const { id } = h.snapshot().letters[0]
  const token = await h.preview(id)
  const pending = h.run(token, true)
  assert.equal(h.snapshot().letters[0].state, 'sending')
  await Promise.all([
    h.run(token, true),
    h.run({ op: 'discard', version: h.snapshot().version, id }, true),
    h.run({ op: 'reply', id, text: '重复回复' }, true),
  ])
  assert.equal(calls, 1)
  fail(Error('https://test.invalid/' + account.secret))
  const r = await pending
  assert.equal(r.inbox.letters[0].state, 'unknown')
  assert.ok(!JSON.stringify(r).includes(account.secret))
  assert.ok(!r.inbox.letters[0].answer)
  await h.run(token, true)
  await h.run({ op: 'reply', id, text: '重试' }, true)
  assert.equal(calls, 1)
})

test('发送时用户断开，回执即使迟到也不能写入重连后的同名会话', async (t) => {
  const h = fixture(t)
  const a = await h.online()
  let arrived!: () => void
  let request!: AbortSignal
  a.hooks.incoming(
    h.incoming('same', {
      reply: async (_, signal) => {
        request = signal
        await new Promise<void>((resolve) => {
          arrived = resolve
        })
      },
    }),
  )
  const first = h.snapshot().letters[0]
  const pending = h.run(await h.preview(first.id), true)
  await h.run({ op: 'disconnect', platform })
  assert.ok(request.aborted)
  const b = await h.online(nextAccount)
  b.hooks.incoming(h.incoming('same'))
  arrived()
  await pending
  const { letters } = h.snapshot()
  assert.equal(letters.length, 1)
  assert.notEqual(letters[0].id, first.id)
  assert.equal(letters[0].state, 'pending')
  assert.equal(letters[0].answer, undefined)
})

test('收件箱容量保护待处理项，优先移除已发送的旧项，拒收异常来源和过长内容', async (t) => {
  const h = fixture(t)
  const { hooks } = await h.online()
  for (const patch of [
    { peer: 'a\nb' },
    { author: 'a\tb' },
    { text: 'x'.repeat(8193) },
    { text: '\u0000' },
  ])
    hooks.incoming(h.incoming('bad', patch))
  assert.equal(h.snapshot().discarded, 4)
  for (let i = 0; i < inboxLimit; i++) hooks.incoming(h.incoming(String(i)))
  const full = h.snapshot()
  assert.equal(full.letters.length, inboxLimit)
  hooks.incoming(h.incoming('overflow'))
  assert.equal(h.snapshot().discarded, 5)
  assert.deepEqual(h.snapshot().letters, full.letters)
  const oldest = full.letters.at(-1)!
  await h.run(await h.preview(oldest.id))
  hooks.incoming(h.incoming('new'))
  const fresh = h.snapshot()
  assert.equal(fresh.letters.length, inboxLimit)
  assert.equal(fresh.letters[0].text, '来信new')
  assert.ok(!fresh.letters.some((m) => m.id === oldest.id))
  assert.equal(h.counts.at(-1)!.pending, inboxLimit)
  assert.equal(h.sent.length, 1)
})

test('社交去重记录轮换后，仍在收件箱的早期来信不会再次出现', async (t) => {
  const h = fixture(t)
  const { hooks } = await h.online()
  const original = h.incoming('long-lived')
  hooks.incoming(original)
  const oldest = h.snapshot().letters[0]
  for (let i = 1; i < inboxLimit; i++) hooks.incoming(h.incoming('pending-' + i))
  // Full-inbox drops never enter the cache. Make room for every new key
  // while keeping the original pending letter and rotating past 2048.
  for (let i = 0; i < 2100; i++) {
    const box = h.snapshot()
    await h.run({ op: 'discard', version: box.version, id: box.letters[0].id })
    hooks.incoming(h.incoming('rotate-' + i))
  }
  assert.equal(h.snapshot().discarded, 0)
  assert.equal(h.snapshot().letters[0].text, '来信rotate-2099')
  await h.run({ op: 'discard', version: h.snapshot().version, id: h.snapshot().letters[0].id })
  hooks.incoming(original)
  const survivors = h.snapshot().letters
  assert.equal(survivors.length, inboxLimit - 1)
  assert.deepEqual(
    survivors.filter((item) => item.text === original.text),
    [oldest],
  )
  hooks.incoming(h.incoming('replacement'))
  assert.equal(h.snapshot().letters[0].text, '来信replacement')
})

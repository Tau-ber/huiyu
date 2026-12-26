// Test-only transport for the isolated offlineWindow host. The normal QQ
// adapter builds each reply. No URL is ever passed to a network implementation.
import assert from 'node:assert/strict'

export async function qqWindow({ app, ipc, page, inspect }, wide = false) {
  await app.evaluate(() => {
    if (!Array.isArray(globalThis.network)) throw Error('只能在离线测试窗口中运行')
    const wire = (globalThis.qqTest = { sent: [], sequence: 1 })
    const socketURL = 'wss://api.bot.qq.com/websocket/'
    const blocked = () => {
      globalThis.network.push('unexpected QQ transport')
      throw Error('不在本地模拟范围')
    }
    globalThis.fetch = async (url, init) => {
      const u = new URL(url)
      if (u.origin !== 'https://api.bot.qq.com' || u.search || u.hash) return blocked()
      if (init.method === 'POST' && u.pathname === '/app/getAppAccessToken')
        return Response.json({ access_token: 'offline-qq-ticket', expires_in: 7200 })
      if (init.method === 'GET' && u.pathname === '/gateway/bot') return Response.json({ url: socketURL })
      if (init.method === 'POST' && /^\/v2\/(groups|users)\/[A-Z0-9_]+\/messages$/.test(u.pathname)) {
        const { msg_id, msg_seq, msg_type, content } = JSON.parse(init.body)
        wire.sent.push({ path: u.pathname, id: msg_id, seq: msg_seq, type: msg_type, content })
        const mode = wire.next
        delete wire.next
        const reply = { id: 'OFFLINE_' + wire.sent.length }
        if (mode === 'missing') return Response.json({})
        // Simulate a transport which can finish even after disconnection.
        if (mode === 'late')
          await new Promise((resolve) => {
            wire.release = resolve
          })
        return Response.json(reply)
      }
      return blocked()
    }
    globalThis.WebSocket = class {
      constructor(url) {
        if (url !== socketURL || wire.emit) return blocked()
        wire.emit = (packet) => this.onmessage?.({ data: JSON.stringify(packet) })
        queueMicrotask(() => wire.emit({ op: 10, d: { heartbeat_interval: 60000 } }))
      }
      send(data) {
        const op = JSON.parse(data).op
        if (op === 2)
          queueMicrotask(() => wire.emit({ op: 0, t: 'READY', s: 1, d: { session_id: 'offline-test' } }))
        else if (op === 1) queueMicrotask(() => wire.emit({ op: 11 }))
        else blocked()
      }
      close() {
        delete wire.emit
      }
    }
  })
  const output = () => app.evaluate(() => globalThis.qqTest.sent)
  async function connect(id = '123456') {
    await ipc({ op: 'connect', platform: 'qq', id, secret: 'sample-only-qq', remember: false })
    await page.waitForFunction(async () =>
      (await window.companion.social({ op: 'read' })).inbox.links.some(
        (l) => l.platform === 'qq' && l.phase === 'online',
      ),
    )
    const link = (await inspect()).links.find((l) => l.platform === 'qq')
    assert.equal(link.account, id)
  }
  await connect()
  const room = wide ? 'GROUP_' + 'X'.repeat(109) : 'STUDY'
  const text = '我想学日语。'
  const received = new Map()
  const packets = new Map()
  const emit = (packet) =>
    app.evaluate((_, p) => {
      const w = globalThis.qqTest
      w.emit({ ...p, s: ++w.sequence })
    }, packet)
  function delivery(
    key,
    name = key === 'B' ? '阿远' : '小禾',
    { group = key !== 'D', target = room } = {},
  ) {
    const actor = key === 'B' ? 'MEMBER_B' : 'MEMBER_A'
    const author = name + ' · ' + actor
    const peer = group ? target : actor
    const id = 'MSG_' + key
    const packet = {
      op: 0,
      t: group ? 'GROUP_AT_MESSAGE_CREATE' : 'C2C_MESSAGE_CREATE',
      d: {
        id,
        author: group
          ? { member_openid: actor, member_nickname: name }
          : { user_openid: actor, username: name },
        ...(group ? { group_openid: peer } : {}),
        content: text,
        timestamp: new Date().toISOString(),
      },
    }
    // Reuse the exact original packet, including its timestamp, after a full inbox.
    // For a packet that wakes the inbox, use the last pre-sleep snapshot.
    // Reading again before the packet would itself process all deadlines.
    return async (blocked = false, previous) => {
      const before = previous ?? (await inspect())
      await emit(packet)
      const after = await inspect()
      if (blocked) {
        assert.equal(before.letters.length, 60)
        assert.deepEqual(after.letters, before.letters)
        assert.equal(after.discarded, before.discarded + 1)
        assert.equal(after.replayed, before.replayed)
        assert.equal(after.capacity.rejected, (before.capacity?.rejected ?? 0) + 1)
        return
      }
      const fresh = after.letters.filter((x) => !before.letters.some((y) => y.id === x.id))
      assert.equal(fresh.length, 1)
      const [l] = fresh
      assert.deepEqual(
        [l.author, l.peer, l.group, l.platform, l.text, l.state, l.demo],
        [author, peer, group, 'qq', text, 'pending', false],
      )
      assert.ok(!received.has(l.id))
      packets.set(l.id, packet)
      received.set(l.id, { path: '/v2/' + (group ? 'groups' : 'users') + '/' + peer + '/messages', id })
      return l
    }
  }
  const add = (...args) => delivery(...args)()
  async function fill() {
    const n = (await inspect()).letters.length
    for (let i = n; i < 60; i++) await add('FILL_' + i)
  }
  async function check(target, content) {
    const sent = await output()
    if (!target) return assert.deepEqual(sent, [])
    assert.ok(received.has(target.id))
    assert.deepEqual(sent, [{ ...received.get(target.id), content, seq: 1, type: 0 }])
  }
  async function replay(l) {
    assert.ok(packets.has(l.id))
    const before = await inspect()
    await emit(packets.get(l.id))
    const after = await inspect()
    assert.deepEqual(after.letters, before.letters)
    assert.equal(after.replayed, before.replayed + 1)
    const stats = (b) => b.links.find((x) => x.platform === 'qq').stats
    assert.deepEqual(stats(after), { ...stats(before), replayed: stats(before).replayed + 1 })
    return after
  }
  async function next(mode) {
    assert.ok(['late', 'missing'].includes(mode))
    await app.evaluate((_, mode) => {
      const w = globalThis.qqTest
      if (w.next || w.release) throw Error('已有挂起的测试请求')
      w.next = mode
    }, mode)
  }
  const drop = () => emit({ op: 7 })
  async function release() {
    await app.evaluate(() => {
      const w = globalThis.qqTest
      w.release()
      delete w.release
    })
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    )
  }
  return { add, delivery, fill, check, output, replay, next, drop, release, connect }
}

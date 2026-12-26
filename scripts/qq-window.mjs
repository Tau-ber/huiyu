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
        return Response.json({ id: 'OFFLINE_' + wire.sent.length })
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
  await ipc({ op: 'connect', platform: 'qq', id: '123456', secret: 'sample-only-qq', remember: false })
  await page.waitForFunction(async () =>
    (await window.companion.social({ op: 'read' })).inbox.links.some(
      (l) => l.platform === 'qq' && l.phase === 'online',
    ),
  )
  const room = wide ? 'GROUP_' + 'X'.repeat(109) : 'STUDY'
  const text = '我想学日语。'
  const received = new Map()
  async function add(key, name = key === 'B' ? '阿远' : '小禾') {
    const group = key !== 'D'
    const actor = key === 'B' ? 'MEMBER_B' : 'MEMBER_A'
    const author = name + ' · ' + actor
    const peer = group ? room : actor
    const id = 'MSG_' + key
    const before = await inspect()
    await app.evaluate(
      (_, packet) => {
        const w = globalThis.qqTest
        packet.s = ++w.sequence
        w.emit(packet)
      },
      {
        op: 0,
        t: group ? 'GROUP_AT_MESSAGE_CREATE' : 'C2C_MESSAGE_CREATE',
        d: {
          id,
          author: group
            ? { member_openid: actor, member_nickname: name }
            : { user_openid: actor, username: name },
          ...(group ? { group_openid: room } : {}),
          content: text,
          timestamp: new Date().toISOString(),
        },
      },
    )
    const fresh = (await inspect()).letters.filter((x) => !before.letters.some((y) => y.id === x.id))
    assert.equal(fresh.length, 1)
    const [l] = fresh
    assert.deepEqual(
      [l.author, l.peer, l.group, l.platform, l.text, l.state, l.demo],
      [author, peer, group, 'qq', text, 'pending', false],
    )
    assert.ok(!received.has(l.id))
    received.set(l.id, { path: '/v2/' + (group ? 'groups' : 'users') + '/' + peer + '/messages', id })
    return l
  }
  async function check(target, content) {
    const sent = await output()
    if (!target) return assert.deepEqual(sent, [])
    assert.ok(received.has(target.id))
    assert.deepEqual(sent, [{ ...received.get(target.id), content, seq: 1, type: 0 }])
  }
  return { add, check, output }
}

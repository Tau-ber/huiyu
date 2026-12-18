import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type Server } from 'node:http'
import { setTimeout as wait } from 'node:timers/promises'
import {
  demoReply,
  streamChat,
  streamDemo,
  validateBaseUrl,
  validateKey,
  type Message,
} from '../src/main/transport'
import { createMockServer, type MockRequest } from '../scripts/mock'

const system: Message = {
  role: 'system',
  content: '你是白龙星遥。\n模式：陪伴\n用户确认的长期记忆：\n- 叫我 Marlow',
}
const user = (content: string): Message => ({ role: 'user', content })
const delta = (content: string) => 'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n'
const done = 'data: [DONE]\n\n'

async function serve(t: TestContext, server: Server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  return 'http://127.0.0.1:' + address.port + '/v1'
}

test('地址归一化，拒绝非回环明文、URL 中凭据、查询、片段和控制字符', () => {
  assert.equal(validateBaseUrl(' HTTPS://SERVICE.TEST:443/v1/// '), 'https://service.test/v1')
  for (const host of ['127.0.0.1', '[::1]', 'localhost'])
    assert.equal(validateBaseUrl('http://' + host + ':5000/v1/'), 'http://' + host + ':5000/v1')
  for (const raw of [
    'http://remote.test',
    'http://localhost.other.test',
    'file:///server',
    'https://a:b@test',
    'https://test?x=1',
    'https://test#',
    'https://test/x y',
    'https://te\nst/path',
    'https://test/v1/chat/completions/',
  ]) {
    assert.throws(() => validateBaseUrl(raw))
  }
  assert.throws(() => validateKey('x\r\nInjected: y'))
})

test('独立 HTTP 模拟服务连续三轮，流式接收中文，正文只有选定模型与消息', async (t) => {
  const seen: MockRequest[] = []
  const server = createMockServer((body) => seen.push(body))
  let authorization = false
  server.on('request', (req) => {
    authorization ||= !!req.headers.authorization
  })
  const baseUrl = await serve(t, server)
  const messages: Message[] = [system]
  for (const question of ['你好', '你记得我叫什么吗？', '继续']) {
    messages.push(user(question))
    const pieces: string[] = []
    await streamChat({ baseUrl, model: 'mock-chat' }, messages, new AbortController().signal, (part) =>
      pieces.push(part),
    )
    assert.ok(pieces.length > 1)
    const answer = pieces.join('')
    assert.match(answer, /Marlow/)
    assert.ok(answer.startsWith('【本地模拟 · 第 ' + seen.length + ' 轮】'))
    assert.deepEqual(seen.at(-1), { stream: true, model: 'mock-chat', messages })
    messages.push({ role: 'assistant', content: answer })
  }
  assert.equal(seen.length, 3)
  assert.equal(authorization, false)
})

test('SSE 逐字节 UTF-8、CRLF 拆包、单 CR、多行字段、注释、额外 usage 事件和同包多事件', async (t) => {
  const data = Buffer.from(
    ': ok\r\nevent: message\r\ndata: {"choices":\r\ndata:[{"delta":{"content":"龙🐉"}}]}\r\n\r\n',
  )
  const baseUrl = await serve(
    t,
    createServer(async (_, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      for (const b of data) {
        res.write(Buffer.of(b))
        await wait(1)
      }
      res.end(
        delta('你好').replaceAll('\n', '\r') +
          delta('！') +
          'data: {"choices":[]}\n\n' +
          done +
          delta('迟到'),
      )
    }),
  )
  const chunks: string[] = []
  await streamChat({ baseUrl, model: 'x' }, [user('test')], new AbortController().signal, (s) =>
    chunks.push(s),
  )
  assert.deepEqual(chunks, ['龙🐉', '你好', '！'])
})

test('发送 Bearer，隔离跨片回显密钥和私有字段，不把服务错误正文带到前端', async (t) => {
  const key = randomUUID()
  let validHeader = false,
    body = '',
    attempt = 0
  const baseUrl = await serve(
    t,
    createServer(async (req, res) => {
      validHeader = req.headers.authorization === 'Bearer ' + key
      for await (const chunk of req) body += chunk
      if (++attempt === 1) res.end(delta('内容 ' + key.slice(0, 9)) + delta(key.slice(9) + ' 尾') + done)
      else if (attempt === 2) res.writeHead(401).end(key)
      else res.end('data: {"error":{"message":"' + key + '"}}\n\n')
    }),
  )
  const connection = { baseUrl, model: 'x', key }
  const msg = { ...user('test'), privateField: key }
  let text = ''
  await streamChat(connection, [msg], new AbortController().signal, (s) => (text += s))
  assert.ok(validHeader)
  assert.ok(!body.includes(key))
  assert.ok(!text.includes(key))
  assert.equal(text, '内容 [密钥已隐藏] 尾')
  for (const pattern of [/401/, /服务/]) {
    await assert.rejects(
      streamChat(connection, [msg], new AbortController().signal, assert.fail),
      (err: Error) => pattern.test(err.message) && !err.message.includes(key),
    )
  }
})

test('请求取消后立即停止消费，服务端收到连接关闭，同包的迟到片段也被丢弃', async (t) => {
  let closed = false
  const baseUrl = await serve(
    t,
    createServer((_, res) => {
      res.on('close', () => {
        closed = true
      })
      res.write(delta('开始') + delta('迟到'))
    }),
  )
  const controller = new AbortController()
  let answer = ''
  await assert.rejects(
    streamChat({ baseUrl, model: 'slow' }, [user('test')], controller.signal, (s) => {
      answer += s
      controller.abort()
    }),
    { name: 'AbortError' },
  )
  for (let i = 0; i < 50 && !closed; i++) await wait(10)
  assert.equal(closed, true)
  assert.equal(answer, '开始')
})

test('HTTP 401、429 和断流，独立模拟服务不把断流判为成功', async (t) => {
  const baseUrl = await serve(t, createMockServer())
  for (const [model, message] of [
    ['401', /401/],
    ['429', /429/],
    ['cut', /中断/],
  ] as const)
    await assert.rejects(
      streamChat({ baseUrl, model }, [user('test')], new AbortController().signal, () => {}),
      message,
    )
})

test('禁止把密钥或私聊通过重定向转发到其他服务', async (t) => {
  let hits = 0
  const target = await serve(
    t,
    createServer((_, res) => {
      hits++
      res.end()
    }),
  )
  const baseUrl = await serve(
    t,
    createServer((_, res) => {
      res.writeHead(307, { Location: target }).end()
    }),
  )
  await assert.rejects(
    streamChat(
      { baseUrl, model: 'x', key: randomUUID() },
      [user('test')],
      new AbortController().signal,
      assert.fail,
    ),
    /重定向/,
  )
  assert.equal(hits, 0)
})

test('首包和流中空闲均有超时，损坏事件、无结果与超长内容报告失败', async (t) => {
  let count = 0
  const baseUrl = await serve(
    t,
    createServer((_, res) => {
      if (++count === 1) return
      if (count === 2) res.write(delta('起始'))
      if (count === 3) res.end('data: {bad}\n\n')
      if (count === 4) res.end(done)
      if (count === 5) res.end(delta('a'.repeat(512 * 1024 + 1)) + done)
    }),
  )
  for (const expected of [/超时/, /超时/, /兼容/, /兼容/, /过长/])
    await assert.rejects(
      streamChat(
        { baseUrl, model: 'x' },
        [user('test')],
        new AbortController().signal,
        () => {},
        expected.source === '超时' ? 150 : 3000,
      ),
      expected,
    )
})

test('兼容以 finish_reason 结尾的服务和显式 application/json 的单次回复', async (t) => {
  let count = 0
  const baseUrl = await serve(
    t,
    createServer((_, res) => {
      if (++count === 1)
        res.end(delta('你好') + 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n')
      else
        res
          .writeHead(200, { 'Content-Type': 'application/json' })
          .end('{"choices":[{"message":{"content":"你好"}}]}')
    }),
  )
  for (let i = 0; i < 2; i++) {
    let text = ''
    await streamChat(
      { baseUrl, model: 'x' },
      [user('test')],
      new AbortController().signal,
      (s) => (text += s),
    )
    assert.equal(text, '你好')
  }
})

test('内置演示仅按传入角色、模式、历史和记忆响应，可取消', async () => {
  const ask = user('你记得我叫什么吗？')
  assert.match(demoReply([system, ask]), /Marlow/)
  assert.doesNotMatch(demoReply([ask]), /Marlow/)
  assert.match(demoReply([user('叫我 Marlow'), ask]), /这段对话里/)
  assert.match(demoReply([{ ...system, content: '你是小满。' }, user('你好')]), /小满/)
  assert.match(demoReply([{ ...system, content: '你是澄海。' }, user('你好')]), /澄海/)
  assert.match(demoReply([{ ...system, content: '模式：编程' }, user('继续')]), /回归/)
  assert.match(demoReply([user('TypeError')]), /```ts/)
  const ctrl = new AbortController()
  let count = 0
  await assert.rejects(
    streamDemo([system, ask], ctrl.signal, () => {
      count++
      ctrl.abort()
    }),
    { name: 'AbortError' },
  )
  assert.equal(count, 1)
})

test('每个角色的试用示例都有相应回复，继续时沿用这轮主题', () => {
  const intro: Message = { ...system, content: '你是白龙星遥。' }
  assert.match(demoReply([intro, user('你好，叫我 Marlow 吧。')]), /Marlow.*\n\n.*记住/)
  const review = [
    { ...system, content: '你是澄海。' },
    user('请帮我审查这段代码：def append_id(v, ids=[]): ids.append(v); return ids'),
  ]
  assert.match(demoReply(review), /def append_id\(v, ids=None\)/)
  assert.match(demoReply([...review, user('继续')]), /assert append_id/)
  const study = [{ ...system, content: '你是小满。' }, user('想学日语，可以帮我安排今天的学习计划吗？')]
  assert.match(demoReply(study), /ください/)
  assert.match(demoReply([...study, user('继续')]), /店员/)
})

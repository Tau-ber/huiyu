import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { pathToFileURL } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'
import { demoReply, type Message } from '../src/main/transport'

export interface MockRequest {
  model: string
  messages: Message[]
  stream: true
}

async function handle(req: IncomingMessage, res: ServerResponse, onRequest?: (body: MockRequest) => void) {
  if (req.method === 'GET' && req.url === '/v1/models') {
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(
      JSON.stringify({
        object: 'list',
        data: ['mock-chat', 'slow', 'cut', '401', '429', 'markup'].map((id) => ({ id, object: 'model' })),
      }),
    )
    return
  }
  if (req.method !== 'POST' || req.url !== '/v1/chat/completions') {
    res.writeHead(404).end()
    return
  }
  const pieces: Buffer[] = []
  let bytes = 0
  for await (const piece of req) {
    bytes += piece.length
    if (bytes > 4 * 1024 * 1024) {
      res.writeHead(413).end()
      return
    }
    pieces.push(piece)
  }
  const body = JSON.parse(Buffer.concat(pieces).toString()) as MockRequest
  if (
    body.stream !== true ||
    !Array.isArray(body.messages) ||
    !body.messages.length ||
    !body.messages.every((m) => typeof m.content === 'string') ||
    typeof body.model !== 'string'
  ) {
    res.writeHead(400).end()
    return
  }
  onRequest?.(body)
  const { model, messages } = body
  if (model === '401' || model === '429') {
    res.writeHead(Number(model)).end()
    return
  }
  const count = messages.filter((m) => m.role === 'user').length
  const answer = Array.from(
    model === 'markup'
      ? '【本地模拟】安全测试\n\n<script>window.__executed=1</script>\n\n![remote](https://example.invalid/test.png) [link](javascript:void(0))'
      : `【本地模拟 · 第 ${count} 轮】\n\n${demoReply(messages)}`,
  )
  const delta = (content: string) =>
    'data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content } }] }) + '\r\n\r\n'
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store' })
  res.write(': local mock\r\n\r\n')
  for (let i = 0; i < answer.length; i += 3) {
    if (res.destroyed) return
    const packet = Buffer.from(delta(answer.slice(i, i + 3).join('')))
    if (i === 0) {
      const cut = packet.indexOf('【') + 1
      res.write(packet.subarray(0, cut))
      await wait(8)
      res.write(packet.subarray(cut))
    } else res.write(packet)
    await wait(model === 'slow' ? 220 : 32)
    if (model === 'cut') {
      res.end()
      return
    }
  }
  res.end('data: [DONE]\r\n\r\n')
}

export function createMockServer(onRequest?: (body: MockRequest) => void) {
  return createServer((req, res) => {
    handle(req, res, onRequest).catch(() => {
      if (!res.headersSent) res.writeHead(400)
      res.end()
    })
  })
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const port = Number(process.argv[2] ?? 8787)
  const server = createMockServer()
  server.on('error', () => {
    console.error('本地模拟服务启动失败。请检查端口，或用 npm run mock -- 8788 更换端口。')
    process.exitCode = 1
  })
  server.listen(port, '127.0.0.1', () => {
    const addr = server.address()
    if (addr && typeof addr !== 'string')
      console.log(
        `本地模拟服务已启动。Base URL 为 http://127.0.0.1:${addr.port}/v1，模型 ID 为 mock-chat，密钥留空。按 Ctrl+C 退出。`,
      )
  })
}

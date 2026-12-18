import test from 'node:test'
import assert from 'node:assert/strict'
import { diagnosis } from '../src/shared/diagnosis'
import { reminders } from '../src/shared/reminder'
import { socialCount, type LinkView } from '../src/shared/social'

test('诊断只给固定指引，不显示错误原文、二维码、账号或数字', () => {
  const secret = 'synthetic-field-only'
  const view: LinkView = { platform: 'qq', saved: 'none', phase: 'error', status: '', account: secret }
  function check(update: Partial<LinkView>, hint: RegExp) {
    const result = diagnosis({ ...view, ...update, status: update.status + secret }).join(' ')
    assert.match(result, hint)
    assert.ok(!result.includes(secret))
  }
  check({ status: '仅能连接沙箱' }, /正式环境/)
  check({ status: '鉴权失败' }, /AppID/)
  check({ status: 'QQ 请求过于频繁' }, /请求受限/)
  check({ status: '服务地址未通过校验' }, /地址异常/)
  check({ platform: 'telegram', status: '正在使用 Webhook' }, /占用/)
  check({ platform: 'weixin', status: '微信授权已失效' }, /重新扫码/)
  check({ platform: 'weixin', phase: 'connecting', pin: 'retry', step: secret }, /配对数字/)
  check({ platform: 'weixin', phase: 'connecting', qr: secret }, /等待扫码/)
  check({ phase: 'off', saved: 'unavailable' }, /无法读取凭据/)
  check({ phase: 'off', saved: 'saved' }, /手动/)
  check({ phase: 'error', status: '模拟连接已中断' }, /模拟连接中断/)
  check({ phase: 'demo' }, /本地模拟/)
  check({ phase: 'online' }, /已连接/)
  check({ phase: 'error' }, /连接中断/)
})
test('提醒按风险优先，包含模拟标识，隐藏一项仍可查看其他问题', () => {
  const c = {
    pending: 60,
    online: 0,
    demo: 1,
    version: 1,
    urgent: 2,
    unknown: 1,
    errors: 1,
    full: true,
    discarded: 3,
  }
  const all = reminders(c)
  assert.deepEqual(
    all.map((i) => i.kind),
    ['unknown', 'soon', 'full', 'errors', 'discarded'],
  )
  assert.match(all[1].label, /本地模拟/)
  assert.equal(reminders({ ...c, online: 1 })[1].label, '2 条 QQ 来信即将到期')
  assert.equal(reminders({ ...c, urgent: 0, full: false }).at(-1)?.kind, 'pending')
  assert.deepEqual(reminders({ version: 0, pending: 0, demo: 0, online: 0 }), [])
})
test('提醒资料不带原文、作者、回复正文或路由信息', () => {
  const hidden = 'private-letter-text'
  const letter = {
    id: hidden,
    peer: hidden,
    author: hidden,
    text: hidden,
    at: 1,
    platform: 'qq',
    demo: false,
    group: false,
  } as const
  const count = socialCount(
    {
      version: 10,
      discarded: 0,
      links: [{ phase: 'online' }],
      letters: [
        { ...letter, state: 'pending', expiresAt: 2 },
        { ...letter, state: 'unknown', answer: hidden },
      ],
    },
    1,
  )
  assert.equal(count.urgent, 1)
  assert.equal(count.unknown, 1)
  assert.ok(!JSON.stringify([count, reminders(count)]).includes(hidden))
})

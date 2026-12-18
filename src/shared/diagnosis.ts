import type { LinkView } from './social'

const setup = {
  qq: '使用正式环境的机器人 AppID 和 AppSecret。检查单聊或群内 @ 的事件权限。',
  weixin: '用支持 ClawBot 的手机微信扫码，在手机确认绑定。只接收配对本人发来的文字。',
  telegram: '使用专用机器人的 Bot Token。请确认没有其他程序同时轮询或使用 Webhook。',
}
const scope = {
  qq: '接收机器人单聊和群内 @ 文字，请从原会话发送并留意回复时限。',
  weixin: '仅接收配对本人发给 ClawBot 的文字。其他聊天不会出现在收件箱里。',
  telegram: '只接收发给机器人的私聊文字。回复仍会回到原会话和话题。',
}
// Only fixed guidance is rendered here. A connector's status can include a
// provider response. Do not put it, a login code or account data in this view.
export function diagnosis(l: LinkView): [string, string] {
  const { phase, saved, status, platform: p } = l
  if (phase === 'demo') return ['本地模拟', '收发只在本机演练。可通过「模拟断线」检查中断后如何核对来信。']
  if (phase === 'online') return ['已连接', scope[p]]
  if (phase === 'connecting') {
    if (l.pin) return ['等待配对数字', '回到微信设置，在配对页输入手机微信显示的数字。请勿发到聊天中。']
    if (l.qr) return ['等待扫码', '回到微信设置，用手机微信扫描二维码并确认。']
    return ['正在连接', '等待平台确认。如果长时间没有响应，可回到平台设置取消连接。']
  }
  if (phase === 'error') {
    if (status.includes('模拟连接'))
      return ['模拟连接中断', '请检查留下的模拟来信。回到平台设置，点「本地模拟」可以重新演练。']
    if (/过于频繁|次数已用完|次数过多/.test(status))
      return ['请求受限', '请稍后再试，避免反复连接。先确认平台上的连接次数和频率限制。']
    if (/地址未通过|不在允许范围/.test(status))
      return ['服务地址异常', '连接已停止。核实平台服务地址和客户端版本后再试。']
    if (p === 'telegram' && /轮询|Webhook/.test(status))
      return ['机器人正在被占用', '检查其他程序与 Webhook 配置，或换用独立的机器人。此处不会更改平台设置。']
    if (p === 'weixin' && /扫码|授权|绑定|二维码|配对|登录/.test(status))
      return ['需核对微信授权', '先在手机确认 ClawBot 绑定。若凭据已失效，请移除旧凭据后重新扫码。']
    if (p === 'qq' && /权限|沙箱|分片|停用/.test(status))
      return ['需核对机器人配置', '检查 QQ 开放平台的正式环境、机器人状态和事件权限。当前只支持单分片。']
    if (/鉴权|身份|凭据|授权|Token|AppID/.test(status)) return ['需核对凭据', setup[p]]
    return ['连接中断', '检查本机网络和平台状态，先核对已有消息，再手动连接。不会自动重发回复。']
  }
  if (saved === 'unavailable')
    return ['无法读取凭据', '请确认系统加密可用。在平台设置中移除失效的凭据后重新授权。']
  if (saved !== 'none') return ['尚未连接', '可在平台设置手动使用已保存的凭据。启动时不会自动登录。']
  return ['未连接', setup[p]]
}

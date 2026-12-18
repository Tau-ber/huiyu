# QQ 机器人接入

洄语通过 QQ 机器人的正式环境收取单聊和群内 @ 机器人的普通文字。只向原会话被动回复。没有个人 QQ 号登录、通讯录读取、群消息监听、联系人代发、主动推送、频道和附件下载。普通用户没有应用凭据时仍可试用本地模拟。

## 在电脑上连接

1. 在[QQ 开放平台](https://q.qq.com/)自行创建机器人，按开放平台要求完成认证、权限和发布设置。必要时查看[腾讯的创建指引](https://github.com/tencent-connect/openclaw-qqbot/blob/main/README.zh.md)。本客户端直接连接平台，无需另装 OpenClaw。
2. 在开发设置确认可使用 WebSocket，具备单聊及群 @ 事件对应的订阅资格。若服务端要求 IP 白名单，需在开放平台配置实际出口地址。此版本只支持正式环境、单分片和手动连接。
3. 在「社交消息 → QQ 机器人」填写应用的 AppID 和 AppSecret。请勿填个人 QQ 号或密码。只有希望保留凭据时才勾选保存。点连接，等 QQ 的 READY 回报后界面才显示已连接。
4. 用有权限的测试账号给机器人发纯文字，或在已添加机器人的测试群里 @ 它并附上文字。左侧收件箱选中来信，检查私聊或群聊标识、来源和内容。可以自己写回复或先拟稿，核对最终正文及目标再决定是否发送。**群聊回复会发回原群**。如需处理敏感数据，请先核对模型将获得的内容。
5. 拔网、退出或主动断开后，原来的回复入口失效。需要时手动重连，客户端不会补发或拉取断线期间的历史。若不再使用，可以移除本机凭据。需要撤销平台授权时到开放平台处理。

无需账号即可在上述页面选「本地模拟」。可以切换「模拟群聊 @」并添加另一条来信，核对发送目标是否正确。模拟消息不会发到 QQ。

## 发送范围和异常

- 按[消息收发规则](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/overview.html)，单聊和群 @ 被动回复从原消息发出时开始计时，有效期 60 分钟。测试机时钟应正确。客户端将回复限制为每条消息一次发送尝试。[收件箱](INBOX.md)可按到期时间排序，剩余 10 分钟会提醒。错过时限后，请等对方再发消息。[重连时](RECONNECT.md)不会因旧消息重投自动回复。
- 只接收 [C2C_MESSAGE_CREATE](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/c2c_message_create.html) 和 [GROUP_AT_MESSAGE_CREATE](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/group_at_message_create.html)。接收内容只取普通文本，忽略附件、结构化卡片和引用内容。昵称可能重复或变化，路由使用原始 OpenID。对方发来的文字不能触发系统操作。
- [单聊回复](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_users_user_openid_messages.post.html)使用原用户 OpenID，[群聊回复](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_messages.post.html)使用原群 OpenID。每次包含消息 ID 和固定序号 1。群内 @ 全部成员等控制标签会被拦截。只在成功响应含有效消息 ID 时确认平台接收，这不能证明收件人已读。网络超时或结果不明时，请先在 QQ 核对。
- 使用[访问凭证](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/interface-framework/api-use.html)与[网关发现](https://bot.q.qq.com/wiki/develop/api-v2/openapi/wss/shard_url_get.html)接口。鉴权和消息接口固定指向 api.bot.qq.com，拒绝 HTTP 重定向。只接受由发现接口返回的 api.bot.qq.com 或兼容旧部署的 api.sgroup.qq.com 的 WSS 网关，路径为 /websocket 或 /websocket/。
- [网关协议](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/event-emit/websocket.html)使用 Hello、Identify、Ready 和带序号的心跳确认。仅申请[单聊和群聊事件](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/event-emit/payload.html)这一项。无订阅权限、仅限沙箱、应用被停用和心跳超时会终止连接并提示检查。服务端原始错误不会回显给用户。

## 本机验证

在项目目录执行以下命令。

```sh
node_modules/.bin/tsx --test tests/social-qq.test.ts
```

[测试](../tests/social-qq.test.ts)使用虚构凭据和合成来信，覆盖单聊、群 @、固定收件人、重放标识、心跳丢失、授权取消、失效回复、令牌刷新和错误回执。其中一项在本机 127.0.0.1 创建 HTTP 和 WebSocket 服务，由 Node 原生客户端实际完成握手、中文消息接收和回复请求核对。[生产实现](../src/main/social/qq.ts)未在真实 QQ 机器人上登录，未使用任何个人凭据，也未对外发消息。正式环境权限和实际投递仍待授权后验证。

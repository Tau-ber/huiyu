# Telegram 机器人

在「社交消息 → Telegram」里使用一只专用的机器人接收私聊文字。想先看效果，可点「本地模拟」查看虚构来信，按「核对回复」检查内容并确认模拟回复。这一流程不访问 Telegram。

## 连接与回复

1. 在 Telegram 中找到官方 [@BotFather](https://t.me/BotFather)，使用 `/newbot` 创建机器人，保管好获取的 Bot Token。令牌能直接控制机器人，避免贴进聊天、截图或共享日志。泄露后应在 BotFather 撤销并重新签发。[官方机器人入门](https://core.telegram.org/bots/tutorial)
2. 确认该机器人没有交给别的应用处理。结束本地模拟，在「Bot Token」中输入机器人令牌，再点「连接 Telegram」。此处无需个人手机号、登录验证码或个人账号密码。按需勾选「在本机加密保存凭据，下次手动连接」。系统加密不可用时，凭据只在本次运行保留。
3. 登录状态通过 [getMe](https://core.telegram.org/bots/api#getme) 验证。核对机器人 ID，然后在 Telegram 中打开对应机器人发一条文字。收件箱只显示用户发给这只机器人的私聊文本，不读取个人账号聊天记录。其他人也可能给机器人发信。昵称可以重复，回复时核对数字 ID。
4. 选择来信，自己写回复，或先核对要交给模型的内容再拟稿。点「核对回复」并确认才会提交文字。回复绑定原消息，原消息带有私聊话题 ID 时一并携带，关闭链接预览。选择带入已回复历史时，同一人不同话题的记录分开处理。回执要包含原聊天 ID 和有效的正整数消息 ID。「平台已受理」不能证明对方已读。若显示「待核实」，请先查看 Telegram，客户端不会自动重发。[发送接口](https://core.telegram.org/bots/api#sendmessage)与[消息 ID 含义](https://core.telegram.org/bots/api#message)
5. 关闭社交消息窗口后，已连接的机器人仍在当前程序中接收更新。需要停止时选择「断开连接」，对应来信和草稿会从本机收件箱清除。移除已保存的凭据不会撤销 Telegram 平台的令牌。

## 为什么需要专用机器人

[Telegram 长轮询](https://core.telegram.org/bots/api#getupdates)会消费更新。客户端每轮最多请求 30 条消息，等待 25 秒，下一轮从已处理的最大更新 ID 加一开始。Telegram 收到更大的起始 ID 时就会确认此前的更新，即使其中有被客户端过滤的群消息或附件。程序关闭之后，本地未回复的来信也可能无法从平台重新取得。建议先处理完来信再退出。可在[收件箱](INBOX.md)里按话题查看来信。已尝试回复的原消息在本次运行内[手动重连](RECONNECT.md)后仍可拦截，退出会清空记录。

如果已配置 Webhook 或有其他程序在轮询，同一个机器人可能出现冲突。HTTP 409 会停止本次连接，客户端不替你删除 Webhook。请使用独立机器人。HTTP 401 时核对令牌，429 时稍后再试。连接需要本机能正常访问 Telegram Bot API。

## 本地验证

[连接器](../src/main/social/telegram.ts)只使用 Telegram Bot API 的 HTTPS 接口，拒绝网络重定向。官方接口将令牌放在请求路径里，分享排障材料时请勿包含完整地址。[请求格式](https://core.telegram.org/bots/api#making-requests)

在工程目录执行以下命令。

```sh
node --import tsx --test tests/social-telegram.test.ts
```

[协议测试](../tests/social-telegram.test.ts)使用独立的合成令牌、模拟响应和只在本机回环地址监听的 HTTP 服务。覆盖身份核对、私聊筛选、更新偏移、重复更新、原话题回复、Webhook 冲突、限流、异常响应、取消、令牌回显和无效回执。未使用真实 Telegram 账号或向平台发送消息。真实令牌及平台收发仍待授权后验证。

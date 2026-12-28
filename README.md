# 洄语 Huiyu

**换一个模型，也能和同一个角色接着聊。** 洄语是面向 macOS 和 Windows 的中文桌面 AI 客户端。你可以给每个角色留下不同的记忆，在日常聊天和编程之间切换，发送前查看模型会收到哪些内容。

名字取自鱼的洄游和人与人的对话。项目原名 **SU7 Companion**。没有 SU7 键盘、模型密钥或社交账号，也能用内置的本地模拟体验完整流程。

![洄语的聊天窗口与角色列表](docs/screens/home.png)

[快速试用](#快速试用) · [连接模型](docs/MODEL.md) · [QQ、微信与 Telegram](docs/SOCIAL.md) · [SU7 设备](docs/DEVICE.md) · [使用手册](docs/GUIDE.md) · [构建与测试](docs/BUILD.md) · [版本记录](STATUS.md)

## 快速试用

### 从源码启动

当前版本为 **v0.27.0**。准备好 **Node.js 24、npm 11**，再按下面任一方式取得源码。

- [下载当前主分支 ZIP](https://github.com/Tau-ber/huiyu/archive/refs/heads/main.zip)，解压后在包含 `package.json` 的目录依次执行 `npm ci` 和 `npm start`。
- 已有 Git 时，在 macOS 终端或 Windows PowerShell 中运行下列命令。Windows 如遇脚本执行限制，可将 `npm` 写成 `npm.cmd`。

```sh
git clone https://github.com/Tau-ber/huiyu.git
cd huiyu
npm ci
npm start
```

第一次安装依赖和准备 Electron 运行时需要联网。安装完成后可以离线使用本地模拟。[下载与启动排错](docs/BUILD.md)

### 带入自己的笔记

先选角色，再打开「长期记忆 → 导入笔记」。可以从 Codex、Claude Code 或 OpenClaw 的可读笔记里挑选、修改并保存记忆。预览会[跳过明确的规则章节及其子节](docs/BOND.md#笔记里同时有个人记录和工作规则)。要[把不同工具的笔记放进同一批](docs/BOND.md#多份笔记一起挑选)，先在「追加来源」选择下一个工具，再点「追加文件」。已有改稿和来源会保留。每批最多确认 120 条。[继续核对剩余笔记](docs/BOND.md#连续确认多批笔记)时不用重选文件，每一批都要单独确认。

新条目默认停用，可在本机按批撤销。重启后，点记忆卡片上的「查看本批」即可[核对来源工具、批内文件序号和原行号](docs/BOND.md#导入后查看来源)。文件名和路径不会随记忆保存。

### 用三分钟试试角色记忆

1. **留下称呼。** 首次打开默认选中白龙星遥。点「试用示例」，到「记忆 → 待确认」找到「叫我 Marlow」，点「确认保存」。也可以直接说「叫我小雨」，由你决定是否保存。
2. **重启再问。** 完全退出洄语后重新打开，用星遥新建会话，问「你记得我叫什么吗？」。切到澄海再问一遍，看看两位角色各自记住了什么。
3. **看看下一次请求。** 回到星遥，打开「记忆 → 下次请求」。查看将带入的记忆。回到「记忆」页取消勾选称呼，再看「下次请求」。已写在历史里的内容需要另外排除。

内置「本地模拟」用固定规则回复，适合验证交互。要进行真实推理，在「模型服务」中添加兼容 Chat Completions 的文本服务，填写接口地址和模型 ID。可以连接[本机 Qwen](docs/REAL-MODEL.md)，也可以使用自己信任的服务。外部服务可能计费，仓库不附模型权重或密钥。

## 可以做什么

| 想做的事 | 入口与操作 |
| --- | --- |
| 培养不同的角色 | [记忆与相处](docs/BOND.md)里调整语气、记录共同经历、确认或删除记忆。每个角色各自保存会话和记忆 |
| 和角色一起排错 | 切到「编程」，粘贴报错，点「排错」生成可编辑的提问。编辑旧问题、重新生成会保留原会话供[回看对照](docs/HISTORY.md) |
| 接着上次的话题 | 用 [续聊清单](docs/RESUME.md)保存原问题和便签。再次打开时定位到原会话 |
| 换模型或换电脑 | 查看[发送范围](docs/ONCE.md)，按需排除历史。换机可用[加密私人备份](docs/ARCHIVE.md)迁移角色，键位用[方案文件](docs/LAYOUT-FILES.md)单独迁移 |
| 少碰鼠标 | 在「SU7 设备」启用虚拟九键和旋钮，试用继续、停止、选择会话和选信。实体设备需授权、验证身份后手动启用映射 |

## 把机器人来信放进同一个收件箱

[跟着做一次「同名的四封信」](docs/MAIL-DEMO.md) · 用虚拟旋钮跨平台改稿，处理一条没有回执的模拟回复，再只清理指定记录。源码环境运行 `npm run demo:inbox` 可生成本次操作的离线图解。运行 `npm run demo:inbox -- --reconnect` 可改走[断线重连路线](docs/MAIL-DEMO.md#断线后手动重连)，核对 QQ 的同文新信和保留下来的微信草稿。

[静音结束，首页该显示几封信](docs/MAIL-DEMO.md#静音结束首页该显示几封信) · 运行 `npm run demo:inbox -- --restore`。QQ 恢复提醒时两封信恰好到期。跟着 20 步图解核对首页与全箱计数，再用虚拟旋钮找回原稿。

[满箱醒来，三封信同时到期](docs/MAIL-DEMO.md#满箱醒来三封信同时到期) · 运行 `npm run demo:inbox -- --wake`。模拟窗口跨过 QQ 回复截止时间，看看为什么临期数相同也要重新选信，以及如何在新信到达后核对清理范围。

[第 61 封信，谁来让位](docs/MAIL-DEMO.md#第-61-封信谁来让位) · 运行 `npm run demo:inbox -- --capacity`。跟着 20 步图解看满箱时哪些信会留下、怎样核对旧清单，以及来信被替换后去哪里找草稿。

[没有回执，还要再发吗](docs/MAIL-DEMO.md#没有回执还要再发吗) · 运行 `npm run demo:inbox -- --receipts`。两封同群来信完全一样，按收件序号分清它们。模拟 QQ 网关记录每次提交，演示核实、清理和重连后如何拦截旧信。

[同一句话，回复给谁](docs/MAIL-DEMO.md#同一句话回复给谁) · 运行 `npm run demo:inbox -- --authors`。群里又来一条相同的问题，先看拟稿和撤销是否跟随原信，再看模拟 QQ 网关实际收到的回复。全程离线。

[同一句话，私聊还是群聊](docs/MAIL-DEMO.md#同一句话私聊还是群聊) · 运行 `npm run demo:inbox -- --twins`。同一个人在 QQ 私聊和群聊里发来同一句话。用旋钮分清两封信，只清已核实的私聊，再回原群聊重试保存。

[两条待核实，谁先完成](docs/MAIL-DEMO.md#两条待核实谁先完成) · 运行 `npm run demo:inbox -- --pair`。从首页进入，先保存微信，后保存 QQ。观察 QQ 先完成时，如何从群聊草稿用旋钮找回剩下的微信记录。

[三封同名信，两次重连](docs/MAIL-DEMO.md#三封同名信两次重连) · 运行 `npm run demo:inbox -- --inflight`。用 20 步查看保存中的核实、迟到的本地拟稿和新信正在编辑的草稿，最后用旋钮找回微信原稿。

[重连后的同名来信](docs/MAIL-DEMO.md#重连后的同名来信) · 运行 `npm run demo:inbox -- --relay`。看微信断线前后的两封同名来信，比较重连前后打开的草稿，再用虚拟旋钮找回 QQ 私聊和群稿。

[静音结束时的五封信](docs/MAIL-DEMO.md#静音结束时的五封信) · 执行 `npm run demo:inbox -- --quiet`，在 19 步图解里对照侧栏和全箱计数。试着从提醒条打开静音期间收到的 Telegram 追问，再用虚拟旋钮切回 QQ 私聊和微信草稿。

[模拟唤醒时 QQ 恰好到期](docs/MAIL-DEMO.md#唤醒时恰好到期) · 执行 `npm run demo:inbox -- --expiry`，在同一收件箱看清确认页、改写中的拟稿和旋钮预选如何退出。全程使用临时资料，无需更改系统时间。

在「社交消息」分别为 QQ、微信、Telegram 选「本地模拟」。点「旋钮选信」，搜索 **日语**，按 ↑ ↓ 预览，回车打开。可以手写回复，或核对拟稿范围后请角色帮忙。**选信只打开原信，发出前还要核对对象和内容。**

![在不同平台的来信之间用键盘或旋钮选择](docs/screens/mail-dial.png)

**插入常用回复。** 在小禾的回复框里输入「小禾，先等等」，选中「先等等」。点「[旋钮选回复](docs/REPLY-DIAL.md)」，搜索「稍后回复」，按回车替换高亮部分。按 `⌘ Z` 或 `Ctrl Z` 可立即撤销，原来的三个字会重新选中。

**v0.27 可以对照两份草稿。** 保持刚才的选区，把「跟随角色」改成「先问一句」，点「角色拟稿 → 生成本地草稿」。检查下方的预览，点「采用到草稿」，就会得到「小禾，你最想在哪个场景用上日语？」。点「撤销采用」可恢复原文和选区。整个过程没有发出消息。

![原稿和角色拟稿并排显示，预览中只替换选中的一句话](docs/screens/mail-suggestion.png)

[对照拟稿](docs/REPLY-SUGGESTION.md)时可以先编辑建议，也可追加到末尾或替换全文。手写草稿不会随拟稿请求发给模型。没有 SU7 也能使用。接上键盘后可以导入[可选示例](docs/reply-layout.example.json)，用 K08 选信、K09 选回复。默认键位保持不变。

| 连接 | 支持的范围 |
| --- | --- |
| [QQ 机器人](docs/QQ.md) | 使用开放平台 AppID 与 AppSecret，接收机器人单聊和群内提及机器人的文字 |
| [微信 ClawBot](docs/WEIXIN.md) | 扫码配对，仅处理绑定本人发给机器人的文字 |
| [Telegram Bot](docs/TELEGRAM.md) | 使用专用 Bot Token，接收机器人私聊文字，按原会话和话题回复 |

默认不连接任何平台。实际连接需要相应账号权限和网络条件。客户端不读取个人聊天数据库或通讯录，也不会代发给任意联系人。

来信和回复草稿只在本次运行中暂存。**三个平台共用 60 个收件位置**。满箱且没有可清理的消息时，客户端会忽略新来信并显示计数，重要消息请回原平台核对。详见[收件箱管理](docs/INBOX.md)、[选信指南](docs/MAIL-DIAL.md)与[社交数据范围](docs/SOCIAL.md)。

## 本机数据与升级

- 从 SU7 Companion 升级，请先保留未发送的草稿并完全退出旧版。洄语沿用原资料目录，macOS 为 `~/Library/Application Support/SU7 Companion/`，Windows 为 `%APPDATA%\SU7 Companion\`。原有 `.su7` 备份、人格卡和键位文件可继续读取。
- 旧版真实凭据的跨版本读取尚未实机验证。如果提示无法读取系统保护的密钥，请检查系统授权，再按需重新填写模型或机器人凭据。聊天与记忆无须重建。
- 本机聊天库为 SQLite，未额外加密。保存模型或机器人凭据时使用系统加密能力。连接外部模型后，对方能看到你选择发送的内容。可以查看[数据与授权](docs/DATA.md)并撤回授权。
- 公开分享角色时选「导出已保存的人设」，先检查自填文字。私人备份含私聊和记忆，请勿把它、数据库、密钥、配对码或真实来信贴进公开 Issue。

## 开发与验证

洄语的 6 个开发部门使用独立工作树。每份阶段提交交由本地 Qwen 与云端 DeepSeek 分开复核，双审通过后推送对应分支，再从 GitHub 回读提交号。协作分工、操作命令与验收范围见[阶段交付说明](docs/TEAM.md)。普通试用、构建和本地测试无需安装评审工具。

想快速核对这份 README，在 `npm ci` 后运行 `npm run verify:readme`。它会从空白资料开始，在后台走完上述角色记忆、三平台选信、常用回复和对照拟稿的操作。完整开发检查可分步进行。

```sh
npm run check
npm test
npm run build
npm run verify:source
npm run smoke
```

交互测试需要可运行 Electron 的桌面环境，使用[独立的隐藏窗口](docs/BACKGROUND.md)。无需模型密钥、社交账号或实体键盘。`npm run mock` 可启动本机兼容接口进行开发联调。`npm run verify:source` 可检查文件范围、文档链接和章节跳转。

| 目标 | 打包命令 | 解压后打开 |
| --- | --- | --- |
| Apple 芯片 Mac | `npm run package -- mac` | `Huiyu.app` |
| Windows 11 x64 | `npm run package -- win` | 完整保留解压目录，打开 `Huiyu.exe` |

产物在 `release/<版本号>/`。Mac 在 macOS 上打包，使用本机签名，未经 Apple 公证。Windows 包未做发行签名。当前验证以 Mac 后台运行和模拟设备为主，Windows 实机、实体 SU7 和真实社交账号仍需单独联调。

界面使用 React、Phosphor Icons 和本地打包的 Markdown 组件。[图标和二维码的来源与许可](docs/THIRD-PARTY.md)随源码提供。当前主线构建生成的 `dist/THIRD_PARTY_NOTICES.md` 随应用一起打包。两端运行时的许可位置见[构建核对](docs/BUILD.md#核对本次构建)。

源码入口包括[主进程](src/main/main.ts)、[桌面界面](src/renderer/main.tsx)、[共享逻辑](src/shared/)、[设备适配](src/device/)和[测试](tests/)。继续开发请看[项目状态](STATUS.md)、[设计与迭代记录](docs/DEVELOPMENT.md)及[验收记录](docs/VALIDATION.md)。

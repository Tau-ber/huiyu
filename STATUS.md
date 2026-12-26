# 洄语 Huiyu 开发状态

## 主线 · 静音结束与满箱到期

首页在恢复提醒前检查计数是否仍有效，修复最后一次读取跨过 QQ 到期时刻又显示旧临期提醒的问题。[20 步图解](docs/MAIL-DEMO.md#静音结束首页该显示几封信)覆盖微信继续静音、旧提醒失效、两次自动让位和虚拟旋钮回到原稿。另有五组隔离窗口回归。未连接真实账号或实体设备。

## 主线 · 满箱时多封 QQ 同刻到期

[20 步图解](docs/MAIL-DEMO.md#满箱醒来三封信同时到期)串起首页提醒、旋钮预选、自动让位与手动清理。修复列表和角标一起延迟到达时显示旧收件箱的问题。核对提醒和选信使用同一时刻，处理积压显示接下来的让位顺序。只在隔离窗口推进模拟时钟，保留原安装包。

## 主线 · 满箱与核实并发

[第 61 封信](docs/MAIL-DEMO.md#第-61-封信谁来让位)串起虚拟旋钮、合成来信、核实、草稿和清理。处理积压显示最先让位的收件序号及满箱记录。只有投递计数变化时可继续核对待回复移出清单。原信被替换后提示重新选择。沿用 60 封的容量和本次运行的保存范围。

## 主线 · QQ 回执不明与重复来信

[20 步离线演示](docs/MAIL-DEMO.md#没有回执还要再发吗)核对两次用户确认和四次旧信重投。收件箱、旋钮、核实与清理页显示本次收件序号，修复断线后已手动核实仍被迟到的发送结果要求再次核实的问题。使用隔离窗口、模拟 QQ 网关和虚拟旋钮，不改变原有拦截时限或 v0.27.0 归档。

## 主线 · 同群多成员与回复对象

[20 步联调](docs/MAIL-DEMO.md#同一句话回复给谁)覆盖同文私聊、同群成员插入、旋钮切换与旧拟稿晚到。修复取消和撤销后反向选区丢失、较长的群标识挤掉拟稿对照页作者名的问题。十个独立窗口测试在本机模拟网关核对 QQ 回复路径与原消息。使用合成来信和内置拟稿，保留 v0.27.0 归档。

## 主线 · QQ 同名同文的群聊与私聊

[20 步核实和清理](docs/MAIL-DEMO.md#同一句话私聊还是群聊)从收件箱、旋钮到清理预览都标出会话类型。旋钮列表和预览区分保存中、保存失败和待核实。八个独立窗口交换先保存的会话，检查迟到回包、清单范围和提交时的版本变化。仅本机隔离模拟，保留 v0.27.0 归档。

## 主线 · 双平台核实

[20 步交错保存](docs/MAIL-DEMO.md#两条待核实谁先完成)核对首页、筛选和旋钮中的两条待办。正在保存时，重新进入核实会优先定位仍可处理的原信。失败提示跟随原尝试，切换或重开收件箱不会丢失。七个独立窗口场景覆盖失败重试、两种重连顺序、结果迟到及选信途中记录移出。仅使用本机隔离模拟，保留 v0.27.0 归档。

## 主线 · 拟稿和核实途中断线

[三封同名信，两次重连](docs/MAIL-DEMO.md#三封同名信两次重连)把一次人工核实和一次本地拟稿放在同一收件箱演练。核实保存期间按原信编号防止重复提交，已失效的拟稿不会重新弹窗或报错。九个独立场景检查请求执行前、执行后、取消重连、重新打开、未采用的改写和失败后重试。使用合成来信与虚拟旋钮，原 v0.27.0 归档保留。

## 主线 · 断线重连后的提醒定位

[20 步同名来信演示](docs/MAIL-DEMO.md#重连后的同名来信)把微信重连、免打扰恢复、旧计数迟到和旋钮选信放在同一窗口。点首页提醒后复核当前来信。对象已变时保留筛选并提示重新选择。另用六个隔离窗口分别检查点击、延迟读取、隐藏、跨更新按键和两种计数到达顺序。既有四条演示和原 v0.27.0 归档保留。

## 主线 · 免打扰结束与来信到期

[19 步静音演示](docs/MAIL-DEMO.md#静音结束时的五封信)核对全局与 QQ 同时恢复、微信仍静音时的跨平台来信和手动选信。恢复前刷新角标，按当前时间打开待办。两封信先后进入临期时，即使提示文字相同，隐藏前一封也不会挡住下一封。首页仅接收计数和更新序号。保留原有三条演示与 v0.27.0 归档。

## 主线 · 回复期限与模拟唤醒

[20 步到期演示](docs/MAIL-DEMO.md#唤醒时恰好到期)在同一收件箱检查三次到期。界面刷新前再次核对回复、确认、生成拟稿和写入草稿均检查当前期限。首页角标从同一个时间点生成版本与计数，收件箱和旋钮只标记 QQ 临期。保留 13 步清理与 17 步重连路线，原 v0.27.0 包保持不变。

## 主线 · 断线后手动重连

[17 步重连演示](docs/MAIL-DEMO.md#断线后手动重连)从 QQ 无回执走到断线、取消、核实和重连。重连清单防止重复提交，旧清单在核实结果改变后停止确认。重连结果迟到时，保留已切换的来信和新输入。断线导致的失效与超过回复期限分开显示。仅更新源码和复验工具，保留原 v0.27.0 归档。

## 主线 · 同名的四封信

新增[连续收件演示](docs/MAIL-DEMO.md)。在源码环境执行 `npm run demo:inbox`，可在独立资料中完成 13 步并生成包含实测画面、输入次数和全箱计数的离线图解。沿用现有本地模拟入口和默认按键，原 v0.27.0 安装包保持不变。

## 主线 · 单条来信删除

「确认删除」会列出原信、对象、草稿和回复记录。确认时复读原信，执行时再核对收件箱版本。重复确认只提交一次，旧结果返回时保留新信编辑和筛选条件。待核实的尝试仍可在查看警告后单独移除。[使用与复验](docs/INBOX.md#删除一条来信)。改动仅在源码主线，原 v0.27.0 归档未变。

## 主线 · 清理已处理来信

清理预览会显示接收时间、原信、回复或尝试发送的文字。确认时只复查原清单，核实结果、对象、连接或筛选变化后需要重新打开清单。读取期间按 Esc 可以取消，收件箱仍保持打开。核对期间新收到或刚处理的来信会留下。[清理与断线](docs/INBOX.md#清理与断线)列有复跑方法。原 v0.27.0 归档未变。

## 主线 · 批量移出来信前再核对

「处理积压」现在按勾选时的原信核对平台、对象和正文。确认时再读一次收件箱，有一封对不上就不移出整批。核对中写过草稿，即使又清空，也需要重新勾选那封信。其他未变化的选择可以保留。[查看核对和恢复步骤](docs/BACKLOG.md#清单有变化时)。改动仅在主线，原 v0.27.0 归档保持不变。

## 主线 · 切换来信与回复草稿

往返同名来信时，回复框和「有草稿」筛选都按原信核对。来信编号相同但群聊等信息有变化时，暂停编辑并隐藏旧稿，重新读到原信后可继续写。快速连按选信、选回复只打开先选的窗口，上一封的拟稿结果和失败提示也不会跟到下一封。[用本地模拟试一次](docs/REPLY-SUGGESTION.md#切换来信时核对草稿)。本次改动在主线，原 v0.27.0 归档保持不变。

## 主线 · 输入检查与键位试按

打开输入检查或键位方案时，未确认的旋钮预选会取消。退出后直接按确认不会切走原会话。重新选一项，快速转动并按下也能确认最后选中的位置。[联调步骤](docs/INPUT-CHECK.md#从检查返回日常键位)覆盖自定义键位、试按、按住退出和断开重连。

在「SU7 设备 → 输入检查 → 本轮记录」预览和复制本轮结果。输入覆盖与逐项核对分别计数，断开后保留未松开的位置。先纠正再打开记录也能看到原提示、实际输入和复测结果。[按 1、3、2 试一次](docs/INPUT-CHECK.md#把本轮记录交给联调人员)无需实体键盘。主线沿用客户端版本号，原 v0.27.0 归档没有此入口。

## 部门协作与首轮回归

[六个部门](docs/TEAM.md)各自在独立工作树提交。以下 6 份候选共新增 7 个回归用例，均已通过本机 Qwen 3.5 9B 与 DeepSeek 官方云端的独立验收。各分支推送后已回读 GitHub 提交号。总监的协作工具和集成提交按同一规则单独验收。

| 部门 | 新覆盖的场景 | 提交 |
| --- | --- | --- |
| 01 · 产品与交互 | 拟稿的组合字符、换行与光标 | [ab44e71](https://github.com/Tau-ber/huiyu/commit/ab44e71db9277eed9b97b132cf420827c0232636) |
| 02 · 角色记忆与模型 | 停用的记忆与可用召回名额 | [29af977](https://github.com/Tau-ber/huiyu/commit/29af97743480132b0aebe737dedc36d6b4eaad72) |
| 03 · 社交平台接入 | QQ 临期边界及三平台同屏计数 | [509b5bb](https://github.com/Tau-ber/huiyu/commit/509b5bb6ded9d3b3107a4615ae98ee99acba382d) |
| 04 · SU7 设备与输入 | 模拟按键与旋钮在序号回卷漏帧后的重新配对 | [a23e72e](https://github.com/Tau-ber/huiyu/commit/a23e72e1e75e1b2ce5d53bb4de5cbc9270f1ab90) |
| 05 · 本地数据与迁移 | 短语导入分用途查重与容量 | [104c76d](https://github.com/Tau-ber/huiyu/commit/104c76d8f2d0446aa331fdf018e854c8170b01df) |
| 06 · 质量与发布 | 新旧版本的安装包、源码包和程序名称 | [10dbf23](https://github.com/Tau-ber/huiyu/commit/10dbf23e80e8a80a5866f46d6b99b4eaa9c5e204) |

本轮维持客户端 v0.27.0 的功能和安装包。新增的是合成数据和模拟输入测试，Windows、实体键盘和真实机器人联调仍按[验收记录](docs/VALIDATION.md)跟进。

## v0.27.0

回复框已有文字时，点「角色拟稿」会先打开[对照拟稿](docs/REPLY-SUGGESTION.md)。可以编辑建议，预览替换选区、插入光标处、接到末尾或替换全文后的结果。采用后能用按钮或快捷键撤销，恢复原文和选区。要发给对方还需单独核对并确认。

- 四种方式为「跟随角色」「简短」「体贴」「先问一句」。桌面私聊、手写原稿和长期记忆都不随拟稿请求发送。空白回复仍可直接填入，超长结果完整保留在对照窗供修改。
- 在对照窗里转动旋钮可切换采用方式，按下只改草稿。没有硬件时可用普通键盘、鼠标或虚拟旋钮。原信或对象变化、中途取消、隐藏窗口时均不会接受迟到的采用操作。
- [本机 Qwen](docs/REAL-MODEL.md)完成三轮桌面聊天和一次社交拟稿。[回环模拟服务](scripts/verify-suggestion-http.mjs)核对了两种请求同时进行时的停止、编辑和独立确认。Telegram 接口由测试进程模拟。测试命令见[构建与验证](docs/BUILD.md#v027-对照拟稿)。
- 资料目录、键位和备份格式保持兼容。升级前先留存未发送文字，完全退出旧版。源码包不包含模型、账号、用户资料或其他工程。
- 类型检查与 433 项测试通过，Mac 成品和开发版各完成 195 组交互检查。从 v0.1.0 到 v0.26.0 的 26 份旧版 Mac 包已完成 204 组往返升级检查。

后续联调从[验收记录](docs/VALIDATION.md)开始。优先在 Windows 11 上复验中文输入与撤销，用实体 SU7 验证转动、按下和断连，再用获授权的机器人测试会话核对原信与实际回执。[本地模拟](docs/REPLY-SUGGESTION.md)可独立试用，无须这些设备和账号。

## v0.26.0

新功能与[选信](docs/MAIL-DIAL.md)连用。打开待回复来信，点「[旋钮选回复](docs/REPLY-DIAL.md)」。先预览整份草稿和将替换的文字，按下后仅插入。正常发送仍要独立核对和确认。

- [可选方案](docs/reply-layout.example.json)把 K08 设为选信、K09 设为常用语。默认键位和设备开关未变。试按使用固定示例，关闭即清空。
- [原信核对](src/renderer/ReplyDial.tsx)与[选信规则](src/shared/mail-dial.ts)共用来信身份判定。原信到期、移除、更换对象或变为待核实时停止插入。草稿重新打开后默认从末尾续写。
- [窗口与延迟测试](docs/BUILD.md#v026-旋钮选回复)覆盖普通键盘、虚拟旋钮、两种合成设备、慢读取、重试、重复确认、满库、缩放及与桌面模型同时使用。旧版回读可用 `--from-v25`。
- [本版验收](docs/VALIDATION.md)已通过 425 项逻辑测试、191 组成品交互检查和 25 个旧版本的往返升级。重新从独立源码构建后，两端成品目录与发布包一致。Windows 运行、真实机器人收发和实体键盘仍待联调。

## v0.25.0

洄语是原 SU7 Companion 的延续。使用 [README](README.md) 从源码启动。日常使用见[完整手册](docs/GUIDE.md)，代码结构、键位和存储约定见[开发文档](docs/DEVELOPMENT.md)。

- [桌面与资料目录](src/main/profile.ts)分别使用新名称和原本机资料位置。切换版本前先退出正在运行的应用。切勿同时写入同一个资料目录。
- [版本定位](scripts/artifacts.ts)同时支持原有 SU7 Companion 运行包与新的 Huiyu 包。[回读测试](scripts/verify-upgrade.mjs)检查 v0.24 的 K01、K08、K09 和第 2 版键位文件，早期版本继续检查不支持的选信键是否留空。
- [源码检查](scripts/verify-source.mjs)与[源码打包](scripts/package-source.mjs)使用相同的文件范围。只包含客户端、依赖锁、示例、当前说明、图片和测试。历史应用、旧验收快照、个人资料和硬件工程不随仓库分发。
- [交互回归](scripts/verify-smoke.mjs)与开发版同用 40 份场景脚本。开发版已通过 186 组交互检查和 419 项逻辑测试。

## 继续开发

1. 在客户端根目录运行 `npm ci`，然后运行 `npm run verify:readme` 快速体验。完整检查用 `npm run check`、`npm test` 和 `npm run smoke`。交互在独立的隐藏窗口执行，见[后台验证](docs/BACKGROUND.md)。个别专项还需要按[构建说明](docs/BUILD.md)提供旧版应用、本机模型或工程归档。
2. 通过 `npm run verify:source` 检查文档和源码范围。在独立 Git 仓库中备好提交后可执行 `npm run verify:source -- --staged`，逐项比较暂存内容。测试与已知限制见[验收记录](docs/VALIDATION.md)。
3. 有样机时，先保持映射关闭完成[输入检查](docs/INPUT-CHECK.md)，再用本地模拟连接检查按住、逐格旋转、拔插与休眠。真实平台联调使用专用机器人和明确的测试会话。Windows 还需核对中文输入法、凭据存储、文件框和 USB 授权。

## 关键模块

- [主进程](src/main/main.ts)校验窗口、IPC 来源、文件选择与进程退出。按 [Electron 安全指南](https://www.electronjs.org/docs/latest/tutorial/security)隔离渲染进程。CSP 禁止页面直连网络，Markdown 不执行 HTML。图片仅展示主进程处理的本机副本。
- [会话引擎](src/main/engine.ts)按任务、服务版本和会话固定生成目标及预览确认。流式更新只传发生变化的回复。请求组装共用 [context](src/shared/api.ts)。[模型列表](src/main/models.ts)、[传输](src/main/transport.ts)及[密钥](src/main/vault.ts)相互分离。
- [SQLite 存储](src/main/store.ts)使用 [Node 内置 SQLite](https://nodejs.org/api/sqlite.html)。[历史与分支](src/main/timeline.ts)、[角色记忆](src/main/bond.ts)和[私人备份](src/main/archive.ts)使用附加表，保留 v0.1 基础表。删除角色通过外键清理本机关联项。
- [界面](src/renderer/main.tsx)和[聊天](src/renderer/Chat.tsx)使用 React 与 TypeScript，Markdown 按需加载。鱼形应用图标来自 Phosphor FishSimple。构建内附第三方许可。
- [设备输入](src/device/index.ts)、[身份和报文](src/device/protocol.ts)、[选择器](src/device/permissions.ts)与[可选唤起键](src/main/shortcut.ts)分开。所有映射仅控制客户端。

- [记忆接续](src/shared/follow.ts)只处理明确的整句短问。[本轮记录](src/main/receipts.ts)管理本地引用和过期清除。[模拟规则](src/shared/demo.ts)供聊天和[本地试聊](src/renderer/Trial.tsx)使用。
- [社交收件箱](src/main/social/hub.ts)、[三平台连接器](src/main/social/)和[消息窗口](src/renderer/Social.tsx)独立于聊天与角色备份。社交接口不接受任意平台地址或收件人。
- [筛选规则](src/shared/inbox.ts)、[列表与时限](src/renderer/Inbox.tsx)和[窗口计数合并](src/main/social/updates.ts)只处理当前进程内的数据。回复时限、去重、目标和清理权限由主进程判定。
- [按需配置](src/main/recall-settings.ts)将新开关与旧版相处设置分别保存。[记忆选择](src/shared/recall.ts)、[常带判定](src/shared/priority.ts)和[请求记录](src/main/receipts.ts)使用同一规则。
- [社交诊断](src/renderer/Health.tsx)、[提醒顺序](src/shared/reminder.ts)与[固定诊断指引](src/shared/diagnosis.ts)不向平台或模型请求额外数据。模拟断线命令只接受本地模拟连接。

- [发送核对页](src/renderer/Share.tsx)与[可选范围列表](src/renderer/ScopePicker.tsx)复用主进程的范围校验。[本机文字检查](src/shared/overlap.ts)不决定发送内容。重试保护由 `retry_minimal` 和 `retry_omission` 关联清理。
- [提醒界面](src/renderer/SocialEntry.tsx)只在窗口内保存免打扰时限。核实状态属于当前运行中的[社交收件箱](src/main/social/hub.ts)，不写入聊天库。
- [积压列表](src/renderer/Backlog.tsx)与[统计](src/shared/backlog.ts)按平台计算可操作项。主进程仅在版本和整份清单校验通过后更改收件箱。
- [数据与授权](src/renderer/DataAccess.tsx)通过会话引擎撤回授权。[时长提醒](src/renderer/CompanionBreak.tsx)使用[本地计时](src/shared/break.ts)。
- [常用语列表](src/renderer/PhraseList.tsx)与[输入框入口](src/renderer/Phrases.tsx)共用[搜索与插入规则](src/shared/phrase-book.ts)。[主进程管理](src/main/phrases.ts)按角色、用途和版本校验操作。角色设置中的试聊按需加载。
- [今日话题](src/renderer/Daily.tsx)只出现在陪伴模式空白会话。[话题及配对回答](src/shared/daily.ts)供界面和本机模拟使用。

- [续聊查询与定位](src/main/resume.ts)按当前角色校验原会话与标记版本。[清单和便签编辑](src/renderer/Resume.tsx)按需加载，普通界面快照不含便签正文。
- [导入清单](src/renderer/Transfer.tsx)与[备份后端](src/main/archive.ts)共用[重复与余量判断](src/shared/phrase-transfer.ts)。常用语采用独立标识，原地址和授权不随文件迁移。

- [跨角色复制](src/renderer/PhraseCopy.tsx)只读取手动选中的来源角色和当前用途。提交时由[短语管理](src/main/phrases.ts)按 ID 和版本重新读取。原对话不会随短语迁入。
- [清单分组](src/shared/resume.ts)按会话标识区分同名记录。[标记操作](src/main/resume.ts)在同一事务内校验并移除所选标记。原地编辑要求有效版本，不会创建额外标记。

- [两类旋钮选项](src/shared/dial-list.ts)按当前角色、当前用途短语及原提问标识组装。普通旋钮在选择窗口关闭后恢复角色或会话预选。
- [虚拟操作脚本](scripts/smoke-dial.mjs)与[模拟 WebHID 脚本](scripts/smoke-dial-hid.mjs)覆盖两条独立输入路径，测试代码只在临时页面使用。

- [方案类型和差异](src/shared/layouts.ts)供主进程与设备面板共用，具名副本只在打开设备面板后读取。[布局单测](tests/layouts.test.ts)包含 240 步连续操作和 12 次重启，[窗口脚本](scripts/smoke-layouts.mjs)覆盖小窗口、长名称及损坏条目。
- [测试启动器](scripts/quiet-electron.mjs)校验临时目录和归档摘要，[测试入口](scripts/quiet-main.cjs)在临时宿主内隔离系统接口。[成品核对](scripts/verify-bundles.mjs)排除测试替代接口、临时标识和隐藏启动设置。

- [键位传输](src/main/layout-file.ts)只接收文件选择框返回的路径，限制 64 KiB，以本机版本和 15 分钟有效的预览凭据核对导入。与[备份](src/main/archive.ts)共用[文件读写](src/main/local-file.ts)，沿用原有键位库。导入操作不改动本机固定位置。
- [核对界面](src/renderer/LayoutFiles.tsx)和[冲突判断](src/shared/layout-file.ts)复用[键位图](src/renderer/LayoutDiagram.tsx)。[核心测试](tests/layout-file.test.ts)覆盖 48 轮双向迁移。[交互测试](scripts/smoke-layout-files.mjs)覆盖独立资料转移、取消、改名、预览后文件替换、重新启动和满库。

- [固定位置管理](src/main/layouts.ts)用方案编号关联 SQLite 位置。顺序与当前布局、恢复点及副本一起参与版本检查。[复合操作测试](tests/layout-pins.test.ts)包含 320 步操作、16 次重启、失败回滚及旧表兼容。
- [设备入口](src/renderer/LayoutPins.tsx)和[方案弹窗](src/renderer/KeyLayouts.tsx)共用差异预览与确认逻辑。[窗口专项](scripts/smoke-layout-pins.mjs)复验键盘操作、小尺寸、长名称和过期预览。[快速体验](scripts/verify-pin-guide.mjs)使用随附示例从空白资料走到旋钮插入草稿，再检查本机聊天与三平台模拟草稿的隔离。

- [选择与检索](src/shared/layout-compare.ts)按编号挑选两套有效方案，复用现有名称规范和差异规则。[双图与差异表](src/renderer/LayoutCompare.tsx)复用[单套键位图](src/renderer/LayoutDiagram.tsx)。[逻辑验证](tests/layout-compare.test.ts)覆盖 1,024 种位置差异和 240 种满库组合。
- [界面操作](scripts/smoke-layout-compare.mjs)覆盖空库、固定入口、搜索、返回、长名称、异常条目和重启。[组合验证](scripts/smoke-layout-matrix.mjs)逐一选择 16 套的 240 个有序组合，核对 4,800 个显示位置和每张差异表。

- [副本编辑](src/renderer/LayoutCopy.tsx)和[九键区](src/renderer/CopyBoard.tsx)只改动本地草稿。[历史与差异参数](src/shared/layout-copy.ts)与[事务](src/main/layouts.ts)按原件编号、版本和变化位置保存。[核心验证](tests/layout-copy.test.ts)覆盖 1,024 种位置组合、234 次实际保存、输入检查与失败回滚。
- [副本流程](scripts/smoke-layout-copy.mjs)检查从编辑到另存、对比、应用和恢复。[九键逐项验证](scripts/smoke-layout-copy-grid.mjs)独立核对界面中的 117 种选择、两个旋钮范围与 72 种对调。[单独导出和导入](scripts/verify-copy-transfer.mjs)检查键位文件内容和同名处理。[窗口缩放](scripts/verify-copy-resize.mjs)检查 18 种尺寸下的 6 种界面。

- [内置起点](src/renderer/LayoutStarters.tsx)、[预览与列表](src/renderer/KeyLayouts.tsx)和[新建编辑器](src/renderer/LayoutCopy.tsx)共用[建议命名与差异](src/shared/layout-copy.ts)。[保存事务](src/main/layouts.ts)只接受合法内置名称、可用的新名称、按键修改和旋钮范围，不接受来源键位表或附加设备设置。
- [核心验证](tests/layout-preset.test.ts)覆盖 3,072 种位置组合、702 次保存、39 次重开资料库。[窗口流程](scripts/smoke-layout-preset.mjs)核对 24 条入口路径、重名、满库、失败重试与应用恢复。[来信和缩放](scripts/verify-preset-live.mjs)覆盖 84 个窗口状态。[换机](scripts/verify-copy-transfer.mjs)检查两种来源的单独导出和同名导入。

- [组合规则](src/shared/layout-mix.ts)从草稿结果反算各位置来源，构造最小提交参数。[事务](src/main/layouts.ts)校验两个来源、版本与互斥位置。组合不会新增来源关联或迁移数据表。
- [选择与核对](src/renderer/LayoutMix.tsx)、[共用编辑器](src/renderer/LayoutCopy.tsx)和[比较入口](src/renderer/LayoutCompare.tsx)使用同一套[编辑历史](src/shared/layout-copy.ts)。[组合测试](tests/layout-mix.test.ts)、[窗口流程](scripts/smoke-layout-mix.mjs)和[消息与尺寸](scripts/verify-mix-live.mjs)覆盖保存、回退、核对与冲突。

- [成品回归](scripts/verify-smoke.mjs)按开发版脚本清单逐项运行。聊天、记忆和试按网络测试共用[独立测试资料](scripts/test-profile.mjs)。
- [试按逻辑](src/shared/layout-practice.ts)用固定示例模拟九键与旋钮，和[试按窗口](src/renderer/LayoutPractice.tsx)共用键位类型与动作名称。[逻辑测试](tests/layout-practice.test.ts)、[窗口流程](scripts/smoke-layout-practice.mjs)和[快速体验](scripts/verify-practice-live.mjs)检查三万步重放、依赖、数据库提交、窗口焦点、草稿和并发更新。

- [输入检查逻辑](src/device/input-check.ts)与[界面](src/renderer/InputCheck.tsx)使用独立的诊断状态。[合成工程板](scripts/hid-fixture.mjs)仅在测试页面启用，[主机端模拟](scripts/check-input-host.c)只供可选测试编译。见[测试矩阵](tests/input-check.test.ts)和[交互脚本](scripts/smoke-input-check.mjs)。

- [选信逻辑](src/shared/mail-dial.ts)与[选信窗口](src/renderer/MailDial.tsx)只接收原信字段和状态标记。[社交收件箱](src/renderer/Social.tsx)在打开前重新核对本机快照。[逻辑测试](tests/mail-dial.test.ts)、[键位兼容](tests/mail-layout.test.ts)、[窗口测试](scripts/smoke-mail-dial.mjs)与[体验脚本](scripts/verify-mail-guide.mjs)分别覆盖排序、设置回读、操作边界和示例文件。

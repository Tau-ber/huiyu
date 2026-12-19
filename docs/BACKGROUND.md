# 在后台验证客户端

从 v0.15 开始，项目的自动化窗口测试统一使用独立的隐藏窗口。正在正常使用的客户端可以继续保持打开。测试不调用系统鼠标，不接管用户的前台窗口，也不读取系统剪贴板。`npm start`、双击运行包和 `open` 会启动普通桌面客户端，留给手动使用。

## 快速验证

在已安装依赖的项目根目录执行以下命令。

```sh
npm run runtime
npm run build
node scripts/smoke-background.mjs
node scripts/smoke-layouts.mjs
node scripts/smoke-layout-preset.mjs
node scripts/smoke-input-check.mjs
node scripts/smoke-mail-dial.mjs
node scripts/verify-mail-races.mjs
```

[输入检查](INPUT-CHECK.md)用测试窗口内的合成 WebHID。`node scripts/verify-input-live.mjs` 会在临时资料里核对小窗口、模拟来信和连续报文。另有[可选 C 主机测试](BUILD.md)，只在项目临时目录编译，不访问实体 USB 接口。

完整回归使用 `npm run smoke`。打包后运行 `npm run verify:smoke`，会在同一平台的成品上按相同顺序重放所有场景。只想看清单可执行 `npm run verify:smoke -- --list`，它不会启动测试进程中的客户端。默认不保存测试画面。设置 `SU7_SHOTS=1` 时，测试仅截取自己的渲染页面，保存在项目 `.tmp` 目录。

只验证部分功能时，可以选 `npm run verify:background`、`npm run verify:core`、`npm run verify:layouts` 或 `npm run verify:layout-practice`。离线测试可用 [offlineWindow](../scripts/offline-window.mjs)。需要临时本机服务或同一资料重启时可以用 [launchProfile](../scripts/test-profile.mjs)，它通过[隐藏启动器](../scripts/quiet-electron.mjs)加载开发版或同平台成品，并核对版本、打包状态和资料路径。脚本均应明确使用独立的临时资料。

[旋钮选信专项](MAIL-DIAL.md)在临时资料中启用虚构的平台来信。模拟按键只注入测试页面的设备接口。回包延迟、失败和换群也只在这个进程中模拟。校验输入、显示、滚动位置和控件中心时不操作系统鼠标。尺寸检查与重新选信见[构建与验收](BUILD.md)。

[对照拟稿专项](BUILD.md#v027-对照拟稿)使用虚构私聊或群聊。模型联调只接入临时的本机端口，Telegram 接口由测试进程模拟。测试所说的「焦点」是隐藏页面的文本光标与控件焦点。按键和旋转仅送入测试窗口，不操作系统键盘、鼠标或剪贴板。

## 隔离范围

| 环节 | 做法 |
| --- | --- |
| 启动 | 只接受本项目 `.tmp` 下的独立真实目录，拒绝外部路径和目录链接。测试专用的运行时副本、数据库、缓存、临时密钥彼此隔离。退出时清理。准备失败即终止，不回退到直接打开应用。 |
| macOS 测试缓存 | 测试数据库、用户目录与运行时副本仍在项目 `.tmp`。每份测试资料单独在系统临时目录创建 `su7-companion-session-*`，只用于 Chromium 的 `sessionData`。启动时检查路径，测试进程退出时清理。这样可以避免关闭缓存时等待项目父目录的备份属性查询。普通客户端使用原有路径。 |
| 窗口 | macOS 的临时副本使用独立标识及 `LSUIElement`，启动时设置[后台应用激活策略](https://www.electronjs.org/docs/latest/api/app#appsetactivationpolicypolicy-macos)。[测试入口](../scripts/quiet-main.cjs)建立[隐藏且不可聚焦的窗口](https://www.electronjs.org/docs/latest/api/browser-window)，忽略原生鼠标事件，禁止显示、置顶、还原、激活及系统弹窗。出现显示或获焦事件即退出并将测试标为失败。 |
| 输入 | 自动化操作只投递到隐藏页面。允许输入框获得页面内部焦点，能验证草稿、组字事件和键盘操作。窗口的可见状态、系统焦点、可聚焦状态和事件次数在创建与关闭前分别核对。页面的 `document.visibilityState` 不能用来判断系统窗口是否可见。 |
| 系统接口 | 复制使用页面内的临时文本，快捷键使用内存注册表，系统密钥存储使用临时加密器。文件选择仅使用测试脚本指定的临时文件。默认屏蔽真实 HID，模拟板只在相应测试页生效。 |
| 数据与网络 | 应用资料为合成内容。按场景使用离线模拟或本机回环地址。社交验收不连真实账号。可选的本机模型测试单独起服务，不复用正在运行的账号或会话。 |
| 成品和旧版本 | 复制对应版本的运行时并核对应用归档与原始 `app.asar` 的 SHA-256。使用隐藏入口加载相同主进程、预加载和页面代码。macOS 仅对临时副本重新签名。原包的签名、ZIP、版本与内含文件另由 `npm run verify:bundles -- all` 检查。 |

[后台回归](../scripts/smoke-background.mjs)覆盖启动、编辑、取消、重启和模拟剪贴板。另有[测试入口检查](../tests/background.test.ts)，核对资料目录边界和交互脚本是否共用隐藏入口。[成品校验](../scripts/verify-bundles.mjs)核对应用标识、启动设置与应用归档，排除上述测试入口。原生图片专项加载测试代码时，Node 会提示测试进程的动态导入加载器仍为实验特性。正式客户端不使用这个测试加载器。

## 可选的 macOS 进程观察

如已装 Swift 命令行工具，可在同一终端增加一层独立检查。[观察程序](../scripts/observe-background.swift)每约 25 毫秒查一次专用测试进程是否处于前台，只记录汇总数量，不记录其他应用的名称、窗口内容或鼠标位置。以下示例在构建后执行，使用独立的结束标记。

```sh
mkdir -p .tmp
swiftc scripts/observe-background.swift -o .tmp/observe-background
(
  set -e
  scope=$(mktemp -d "$PWD/.tmp/watch-XXXXXX")
  .tmp/observe-background 300 "$scope/finish" &
  observer=$!
  trap 'touch "$scope/finish"; wait "$observer"' EXIT
  node scripts/smoke-background.mjs
)
```

观察到测试进程为前台、使用普通应用策略或没有取得样本都会返回失败。采样能补充窗口事件检查，无法证明两个采样点之间的系统状态。若要核对正常双击启动、系统级快捷键、原生钥匙串、中文输入法候选窗口或实体 USB 行为，需要单独的前台或真机验收。本次未为了验证这些项目打断用户操作。

# 洄语 Huiyu 本地构建与升级验证

目标为 Apple 芯片的 macOS 和 Windows 11 x64。请在包含 `package.json` 的项目根目录执行以下命令。开发环境使用 Node.js 24 和 npm 11，项目依赖版本由 `package-lock.json` 固定。打开打包好的应用无需另装 Node.js。

## 自动测试保持在后台

`npm run smoke`、名称以 `verify:` 开头的各项窗口测试、原生图片测试与成品备份基准均使用[隐藏测试入口](BACKGROUND.md)，不会移动系统指针。窗口内的输入、点击和截图只发生在临时测试页面。测试需要能运行 Electron 的图形环境。不要用 `npm start` 或 `open` 来跑自动化。它们用于你主动打开客户端。

## 本机试用三来源记忆

在 Apple 芯片 Mac 的干净 Git 检出中安装依赖后，执行 `node scripts/local-trial.mjs`。脚本只在临时导出的当前提交里填入试用标识、构建、验包和解压。原有版本目录保持不变。输出位于 `release/团队验收/本机试用-提交号前12位/试用/`，同一提交已有目录时直接复用，脚本拒绝覆盖。

从该目录的「洄语试用.app」开始，参照[试用说明](TRIAL.md)。这是本机临时签名的内部试用品，默认使用单独的资料、缓存和应用标识。不要配置真实账号或导入私人材料。ZIP 只包含应用，合成笔记和说明在同一目录。进入该目录可用 `shasum -a 256 -c SHA256SUMS.txt` 核验。`build.json` 分别记录 Git 提交号、该提交前 12 位构成的试用标识，以及应用归档和 ZIP 各自的文件摘要。

在项目根目录执行 `node scripts/verify-trial.mjs`。后台宿主加载已解压程序的归档，从隔离的空白资料开始，按文件路径向页面注入同一组合成笔记。它会核对三次模拟回复、来源、重启、停用、撤销和角色切换。Finder 启动、系统文件选择器和真实服务需另行验证。

## 从源码启动

首次安装执行以下命令。使用 Windows PowerShell 时可将 `npm` 写成 `npm.cmd`。

```sh
npm ci
npm run check
npm test
npm start
```

Electron 45.7.0 在首次运行时按需安装可执行文件。仅执行 `npm ci` 不会预装该文件。`npm start`、`npm run smoke` 和启用原生图片测试的 `npm test` 会先检查运行时。也可执行 `npm run runtime` 单独准备。npm 源为 registry.npmmirror.com 时自动沿用打包脚本的镜像选择，保留版本内置的校验值。如果 GitHub 下载失败，可先在当前终端设置镜像再重试。无需改全局配置。不要关闭校验或从镜像另取校验值。

macOS 终端

```sh
export ELECTRON_MIRROR=https://cdn.npmmirror.com/binaries/electron/
node node_modules/electron/install.js
npm start
```

Windows 11 PowerShell

```powershell
$env:ELECTRON_MIRROR = 'https://cdn.npmmirror.com/binaries/electron/'
node node_modules/electron/install.js
npm.cmd start
```

## 编译主进程与原生测试

`npm run build` 先用 Vite 生成页面，再由 [build-main.mjs](../scripts/build-main.mjs) 调用 [desktop-bundle.ts](../scripts/desktop-bundle.ts) 打包主进程、预加载脚本和备份工作线程。主进程和[原生图片测试](../tests/archive.test.ts)共用 esbuild 的解析器。它只读取本项目 `src` 下的 TypeScript 文件、显式提供的编译配置和测试入口，保留 Electron 与 Node 内置模块的运行时引用。这样可避免在 macOS 上为解析源码去遍历项目外层的文档目录。无需新依赖。

## 生成应用

退出正在运行的同名构建。打包会重新编译并覆盖 `release/<版本号>/` 中当前目标的输出目录、ZIP 和校验文件。版本号取自项目根目录的 `package.json`，例如 `release/0.27.0/`。

| 环境 | 命令 | 输出目标 |
| --- | --- | --- |
| macOS | `npm run package -- mac` | darwin-arm64 |
| macOS 或 Windows 11 | `npm run package -- win` | win32-x64 |
| macOS | `npm run package -- all` | 两个平台 |

省略目标时按本机操作系统选择上表中的单个平台。Mac 构建调用本机的 `codesign` 和 `ditto`，Windows 包在 macOS 用 `zip` 压缩，在 Windows 用系统自带的 `tar.exe`。脚本使用独立的临时目录，仅将 `dist` 内的应用代码、界面资源和最小化的包描述写入 `app.asar`。如提供 `build/icon.icns` 或 `build/icon.ico`，会使用对应的应用图标。

打包脚本会在 npm 源为 `registry.npmmirror.com` 时优先用该站的 CDN，也可以显式指定 `ELECTRON_MIRROR`。两平台下载都使用锁定的 Electron 包内置 SHA-256，即使命中缓存也会校验。运行时归档的校验值如下，与最终应用 ZIP 的校验值不同。

- `electron-v45.7.0-darwin-arm64.zip` 为 `6ccded869a1211225ae94258a0988429fe02aedbdafd979e09fb91c9445a01b3`
- `electron-v45.7.0-win32-x64.zip` 为 `911cf1d9f6f0af55971f53a3e316b5c22706eaba6c54095f976446932c3cfd82`

## 核对本次构建

在 macOS 生成两个平台的应用后，立即运行下列核验，期间保留同一次构建的 `dist/`。

```sh
npm run package -- all
node scripts/verify-bundles.mjs all
```

只打包一个平台时，改用 `node scripts/verify-bundles.mjs mac` 或 `node scripts/verify-bundles.mjs win`。省略目标会检查当前版本下已有的所有平台。检查仅读取本地文件，既不启动应用也不修改构建。

- 比较 `app.asar` 与本次 `dist/` 的文件清单和逐文件摘要，检查包名、版本、主进程入口、预加载脚本、授权说明、页面引用的 JS 与 CSS、动态加载的脚本和样式引用的文件。拒绝额外的目录、开发文件、缺失引用、链接和外置资源。校验脚本还会排除后台测试入口和模拟接口标记，并在 Mac 上核对正式应用标识与普通窗口启动设置。两个平台同时检查时，归档本身的 SHA-256 必须一致。
- 比对 ZIP 的文件名及随附 SHA-256，使用 macOS 的 `unzip` 或 Windows 的 `tar.exe` 读取整个归档，核对内部文件清单与应用目录，单独核对 ZIP 内的 `app.asar` 和本地副本。v0.26 起 Mac 包不附构建机的 AppleDouble 属性文件。只在核对 v0.25 及更早的快照时允许这类文件。
- 在 macOS 用 `codesign` 和 `plutil` 检查 Mac 本地签名、版本与 ICNS 图标。比对 Windows EXE 的文件版本、产品版本和全部尺寸的 ICO 图像。此步骤无需执行 Windows 程序。

- 源码包包含 [LICENSE](../LICENSE)、[NOTICE.md](../NOTICE.md) 与 [CLA.md](../CLA.md)。桌面包在 Mac 的 `Huiyu.app/Contents/Resources/` 或 Windows 的 `Huiyu-win32-x64/` 单独放置 `HUIYU-LICENSE.txt` 和 `HUIYU-NOTICE.md`。打包在签名前复制原文，验包时逐字节比对应用目录、ZIP 和源码。贡献协议仅随源码提供。
- 当前构建会核对 [Phosphor 和内嵌二维码生成器许可](THIRD-PARTY.md)及 qrcode.react 的声明。打包前端时，构建脚本在 Vite 的声明后补上 Project Nayuki 全文。验包时从 `app.asar` 读取 `dist/THIRD_PARTY_NOTICES.md`，缺署名或正文会报错。
- 在最终 ZIP 中逐份比对 Electron 的 `LICENSE` 和 `LICENSES.chromium.html`。Mac 位于 `Huiyu.app/Contents/Resources/`，Windows 位于 `Huiyu-win32-x64/`。升级 Electron 时，先核对两端原始下载包，再更新[平台文件摘要](../scripts/notices.ts)。该检查只验证随包文件。分发前仍要另核 FFmpeg 的构建选项、对应源码和动态库替换条件。

要复查旧版本，请保留原始应用目录、ZIP 和校验文件，运行 `node scripts/verify-bundles.mjs all --snapshot=0.27.0`，按需替换版本号。此模式仍核对摘要、项目名、图标和归档结构，跳过与工作区 `dist/` 和当前许可清单的比对。原 v0.27.0 两端包缺内嵌二维码生成器许可全文，Mac 包还缺两份运行时声明。复查旧包通过仅表示历史内容一致。v0.1.0 构建沿用 `release/` 根目录。

## 手动校验与打开

macOS 可用以下命令校验生成的 ZIP、检查应用签名和启动。也可在 Finder 双击生成的应用。

```sh
version=$(node -p "require('./package.json').version")
(cd "release/$version" && shasum -a 256 -c "Huiyu-$version-darwin-arm64.zip.sha256")
app="release/$version/Huiyu-darwin-arm64/Huiyu.app"
codesign --verify --deep --strict "$app"
open "$app"
```

Windows 11 可先在 PowerShell 比对 ZIP 随附的 SHA-256，再将整个目录解压到新的位置。保留 `resources`、DLL 和其他随附文件。

```powershell
$version = (Get-Content -Raw .\package.json | ConvertFrom-Json).version
$zip = ".\release\$version\Huiyu-$version-win32-x64.zip"
$expected = ((Get-Content "$zip.sha256" -Raw) -split '\s+')[0]
if ((Get-FileHash $zip -Algorithm SHA256).Hash -ne $expected) { throw 'ZIP 校验失败' }
Expand-Archive -LiteralPath $zip -DestinationPath '.\Huiyu-test'
& '.\Huiyu-test\Huiyu-win32-x64\Huiyu.exe'
```

在两个平台分别验证首次启动、中文输入法选词、跨行输入、模拟回复、保存记忆、关窗重启和切换角色。接着连接本机模拟服务，测试停止、重试和断网提示，最后测试虚拟设备。跨平台构建和解压校验无法覆盖另一平台的窗口、系统凭据及 USB 行为，需在相应平台单独记录。

Mac 包使用本机 ad hoc 签名，未经 Apple 公证。更新后钥匙串可能再次请求权限。Windows 包未进行发行签名。仅供本地试用。若系统策略阻止启动，可在可信源码目录按上文运行，无需修改系统安全设置。

实现依据为 [Electron 下载与缓存](https://www.electronjs.org/docs/latest/tutorial/installation)、[Packager 构建参数](https://electron.github.io/packager/main/interfaces/Options.html) 和 [Electron 签名与 macOS 钥匙串说明](https://www.electronjs.org/docs/latest/tutorial/code-signing)。核对日期为 2026 年 12 月 15 日。

## 成品专项测试

完成当前平台打包后，在项目根目录运行 `npm run verify:smoke`。Windows PowerShell 可用 `npm.cmd run verify:smoke`。只使用现有的同平台成品和独立测试资料，无需真实账号、实体设备或旧版程序。跨平台打包后仍须到目标系统执行。

也可以直接复验已经拿到的 ZIP。把同版本源码包解压到一个空目录，在里面运行 `npm ci`。按下表放入同版本客户端后，运行 `npm run verify:smoke`。不用运行 `npm start` 或重新编译。测试脚本会检查客户端版本，并在单独的后台进程中加载成品内容。

| 平台 | 在源码目录中的解压位置 |
| --- | --- |
| macOS | 把 Mac ZIP 中的 `Huiyu.app` 放进 `release/0.27.0/Huiyu-darwin-arm64/` |
| Windows 11 x64 | 把 Windows ZIP 中的 `Huiyu-win32-x64` 文件夹整体放进 `release/0.27.0/`，保留其中的 EXE、DLL 和资源目录 |

| 命令 | 用途 |
| --- | --- |
| `npm run verify:smoke -- --list` | 输出按运行顺序排列的 42 个脚本名。无需启动应用 |
| `npm run verify:smoke` | [完整成品检查](../scripts/verify-smoke.mjs)从开发版脚本清单取出所有交互场景，加上 `--packaged` 依次运行。跳过重新编译。任何一项失败都会给出脚本名并以非零状态退出 |
| `npm run verify:core` | 快速复验首次启动、重启、中文输入事件、九键与旋钮、历史翻页、模型切换、分享确认、记忆管理和角色隔离，共 9 组 |
| `npm run verify:input-check` | 检查九键、旋钮按压与双向旋转。覆盖演示、合成工程板、顺序、错位、跳过重测、断开与恢复 |
| `npm run verify:reply-suggestion` | 验证空白填入、先对照再采用、编辑与还原、撤销、虚拟旋钮和合成键盘 |
| `npm run verify:reply-dial` | 检查普通键盘、虚拟与合成实体旋钮选回复、草稿替换与撤销、到期关闭和发送核对隔离 |
| `npm run verify:mail-dial` | 检查旋钮选信、组字、三平台草稿、筛选与失效、合成实体连按和回复核对隔离 |
| `npm run verify:layout-practice` | 检查全部试按入口、确认与返回、234 种按键和旋钮配置、冲突与示例状态 |

当前版本的应用归档、图标和 ZIP 校验请另用 `npm run verify:bundles`。真实本机模型、旧版升级、额外尺寸、并发和回环 HTTP 检查有各自的命令，见下文。

`npm run verify:journey` 在隐藏测试进程中加载成品归档，验证按日期和轮次定位、修改称呼、回看原文、完成目标以及按需召回。`npm run bench:archive -- 40000 1 --packaged` 生成 4 万条合成消息，通过成品验证大文件预览、恢复和重新导出。自动文件选择仅使用测试目录。源码打包时保留 `src/main/archive-worker.ts`，成品校验还会核对 `dist/archive-worker.cjs` 的引用。

## 源码归档

`npm run verify:source` 检查文件范围、常见私密内容、文件名大小写冲突、本地文档链接及章节跳转。使用独立 Git 仓库时，可在暂存后运行 `npm run verify:source -- --staged`，逐项对照暂存文件的内容和数量。检查不会打开桌面应用，也不会对外上传内容。`npm run package:source` 会先执行同一项源码检查。

执行 `npm run package:source`，脚本会选择配置、锁文件、源代码、测试、文档、截图及图标，在临时目录生成并校验 ZIP。排除构建产物、依赖目录、本机模型、临时测试文件、旧版验收快照和本机日志。Git 不保存空目录，源码打包时会自动补上空的 `public/`。归档和 SHA-256 写入当前版本目录。此命令不会触碰其他版本。

## 回归与升级

快速走完 [README](../README.md#快速试用) 的两个示例，执行 `npm run verify:readme`。它会准备运行时、编译应用并在一个全新测试目录里按界面流程保存称呼、退出重开、换角色提问、暂停记忆，再用同一个资料目录模拟三平台选信、替换和撤销回复。已打包时可直接运行 `node scripts/verify-readme.mjs --packaged`。成功与失败都会清理临时资料。

- 在有图形桌面的环境运行 `npm run smoke`，会重建并顺序执行通用流程、长会话与模型、记忆与相处、外观与备份、逐轮分享、记忆修正与足迹、追问、社交模拟、收件箱、连接诊断、记忆范围、逐轮排除、核实、免打扰、积压、授权、时长提醒、聊天与社交常用语、今日话题、续聊、常用语迁移、续聊整理、同机复制、九键、旋钮、键位方案、导入导出、固定入口、方案对比、编辑副本、从内置方案新建、组合、试按、输入检查、选信和选回复。各脚本单独创建临时数据目录。macOS 的 `SU7_ARCHIVE_NATIVE=1 npm test` 还会创建隔离的 Electron 进程验证原生图片处理。Windows PowerShell 可先设置 `$env:SU7_ARCHIVE_NATIVE='1'`。
- 打包后，`npm run verify:package` 用临时加密器验证随机测试串的保存、退出、重启和本机请求认证。`npm run verify:shortcut` 检查模拟注册表的注册与释放以及页面内的唤起。两项均绕开操作系统的授权窗口与真实快捷键。`npm run verify:local -- --packaged` 需要已核验的本地权重和 Ollama，参考[本机真实推理](REAL-MODEL.md)。

- `npm run verify:privacy` 用成品归档复测按需分享、重启、历史与备份。对话和测试口令只在独立资料目录中使用。执行 `npm run bench:history` 可用合成数据测试常见词和罕见词搜索，不需要模型或 USB。

### 复现跨版本升级

公开仓库不附历史应用。以下升级专项只在已有对应版本完整运行包时执行，日常开发和 `npm run smoke` 不依赖旧包。

按需准备当前平台的完整旧版应用目录。v0.1.0 的平台目录直接放在 `release/` 下，v0.2.0 起放在 `release/<版本号>/` 下。v0.24 及更早版本的目录名为 `SU7 Companion-darwin-arm64` 或 `SU7 Companion-win32-x64`，从 v0.25 起改为 `Huiyu-darwin-arm64` 或 `Huiyu-win32-x64`。测试目标版本从 `package.json` 读取。

| 起点 | 先运行 `npm run build` 后验证开发版 | 打包后验证当前系统应用 |
| --- | --- | --- |
| v0.1.0 | `npm run verify:upgrade` | `npm run verify:upgrade -- --packaged` |
| v0.2.0 | `npm run verify:upgrade -- --from-v2` | `npm run verify:upgrade -- --from-v2 --packaged` |
| v0.3.0 | `npm run verify:upgrade -- --from-v3` | `npm run verify:upgrade -- --from-v3 --packaged` |
| v0.4.0 | `npm run verify:upgrade -- --from-v4` | `npm run verify:upgrade -- --from-v4 --packaged` |
| v0.5.0 | `npm run verify:upgrade -- --from-v5` | `npm run verify:upgrade -- --from-v5 --packaged` |
| v0.6.0 | `npm run verify:upgrade -- --from-v6` | `npm run verify:upgrade -- --from-v6 --packaged` |
| v0.7.0 | `npm run verify:upgrade -- --from-v7` | `npm run verify:upgrade -- --from-v7 --packaged` |
| v0.8.0 | `npm run verify:upgrade -- --from-v8` | `npm run verify:upgrade -- --from-v8 --packaged` |
| v0.9.0 | `npm run verify:upgrade -- --from-v9` | `npm run verify:upgrade -- --from-v9 --packaged` |
| v0.10.0 | `npm run verify:upgrade -- --from-v10` | `npm run verify:upgrade -- --from-v10 --packaged` |
| v0.11.0 | `npm run verify:upgrade -- --from-v11` | `npm run verify:upgrade -- --from-v11 --packaged` |
| v0.12.0 | `npm run verify:upgrade -- --from-v12` | `npm run verify:upgrade -- --from-v12 --packaged` |
| v0.13.0 | `npm run verify:upgrade -- --from-v13` | `npm run verify:upgrade -- --from-v13 --packaged` |
| v0.14.0 | `npm run verify:upgrade -- --from-v14` | `npm run verify:upgrade -- --from-v14 --packaged` |
| v0.15.0 | `npm run verify:upgrade -- --from-v15` | `npm run verify:upgrade -- --from-v15 --packaged` |
| v0.16.0 | `npm run verify:upgrade -- --from-v16` | `npm run verify:upgrade -- --from-v16 --packaged` |
| v0.17.0 | `npm run verify:upgrade -- --from-v17` | `npm run verify:upgrade -- --from-v17 --packaged` |
| v0.18.0 | `npm run verify:upgrade -- --from-v18` | `npm run verify:upgrade -- --from-v18 --packaged` |
| v0.19.0 | `npm run verify:upgrade -- --from-v19` | `npm run verify:upgrade -- --from-v19 --packaged` |
| v0.20.0 | `npm run verify:upgrade -- --from-v20` | `npm run verify:upgrade -- --from-v20 --packaged` |
| v0.21.0 | `npm run verify:upgrade -- --from-v21` | `npm run verify:upgrade -- --from-v21 --packaged` |
| v0.22.0 | `npm run verify:upgrade -- --from-v22` | `npm run verify:upgrade -- --from-v22 --packaged` |
| v0.23.0 | `npm run verify:upgrade -- --from-v23` | `npm run verify:upgrade -- --from-v23 --packaged` |
| v0.24.0 | `npm run verify:upgrade -- --from-v24` | `npm run verify:upgrade -- --from-v24 --packaged` |
| v0.25.0 | `npm run verify:upgrade -- --from-v25` | `npm run verify:upgrade -- --from-v25 --packaged` |
| v0.26.0 | `npm run verify:upgrade -- --from-v26` | `npm run verify:upgrade -- --from-v26 --packaged` |

脚本在独立的后台测试进程中先后加载旧版、新版、旧版和新版归档。v0.14 至 v0.26 另外测试旧版改键后回到新版。v0.15 至 v0.26 还检查原库中已存的方案、独立文件导入的副本、恢复点和新版固定位置。v0.16 至 v0.26 额外核对旧版导出文件经过新版读取后能保持原内容。v0.17 至 v0.26 还从已固定一套的旧资料开始，并在回读时核对两个位置。v0.15 至 v0.26 还要能读取并改名新版保存的三套结果，包括一套组合、一套从编程新建的方案和一套编辑后的副本。回到新版复查编号、内容、固定位置与恢复点。v0.16 起再将这三套一并导出，检查两版文件逐字节相同。每次启动核对应用版本与临时用户目录，退出后检查 SQLite 完整性、外键和凭据记录。测试用新建的临时资料与仅监听 `127.0.0.1` 的免密模拟服务，验证历史问答、记忆、授权、模型与设备偏好，以及新版续聊带入的上下文和会话置顶状态。另会确认升级前的历史消息没有凭空产生使用记录，新版生成的回复在旧版回读后仍有记录。结束时清理测试目录。

v0.1 至 v0.23 不识别选信动作。用新版本把 K01 与 K08 改为「旋钮选信」，建立一对旧版看起来相同、选信键所在位置不同的相邻布局。回到旧版时要求 K01 与 K08 只留空，不得回落到「继续」。在旧版保存上下文设置，v0.15 起另改名，v0.16 起还要拒绝新版第 2 版文件且保持方案库不变。再次打开新版，核对整套方案和恢复点，来回恢复两次，用两枚虚拟键分别进入空收件箱。检查草稿、原消息数和模型请求数。

v0.24 至 v0.26 已支持选信。旧版与新版应看到相同的 K01 和 K08，K09 恢复点与当前设置有区别。回读后试着预览第 2 版方案文件，取消、改名、重开并恢复。

每个旧版起点升级后都打开「输入检查」，核对旧键位标签。先故意按错，再完成 12 项，退出后重开。检查原聊天内容和草稿，另用 SQLite 提交版本确认输入检查没有写入。

从 v0.2.0 启动时，旧版会导出一份明文私人备份。选择 v0.3.0 至 v0.26.0 时，旧版会先置顶会话并启用「每次发给模型前都确认」，再使用随机测试密码导出加密的 `.su7` 文件。新版在原资料目录中核对置顶和确认设置，先取消一次发送，检查草稿仍在、没有新请求，再明确确认发送。回到旧版及再次打开新版后，都要能读到新回复和原设置。

二十五条备份测试均使用合成数据。脚本接管文件选择框，导出、预览、解锁和恢复均由应用完成。新版在另一个空白目录中恢复同一份备份，核对角色、头像、记忆、待确认建议、相处偏好和对话，并确认没有迁入模型服务。加密备份还会先测试错误密码无法解锁，再用正确密码恢复并重启复查。v0.3.0 至 v0.26.0 的会话置顶和逐次确认属于原资料目录中的设置，旧版备份未包含这两项。

从 v0.4.0 至 v0.26.0 升级的测试还会在旧版点消息下方的「记住」，保存一条可回查原文的记忆。升级、旧版回读和新版本重启后，脚本检查记忆指向的原会话、原消息和角色。恢复到独立目录后要重新分配记忆、会话和消息的 ID。脚本在原目录和恢复目录中分别点击「查看原文」，核实界面高亮的消息和 SQLite 中保存的关联都正确。

单轮按需召回另有[固定题集和复现说明](EVALUATION.md)。这组离线评测无需打开应用或配置模型。

正常使用时，各版共用同一用户数据目录和单实例锁。先完全退出旧版再开新版。如需保留升级前快照，可在退出后将原数据目录复制至私有位置。旧版无法识别新增字段和操作，以上往返测试仅覆盖表中路径。请勿用多个版本长期交替写入同一资料库。

## v0.5 多轮验证

在项目目录中执行。`verify:follow` 需要事先生成本机运行包。其他三项直接读取离线测试数据。

```sh
npm run verify:follow
npm run eval:recall
npm run eval:holdout
npm run bench:recall -- 20000
```

第一项在临时用户目录打开成品窗口，以本机 HTTP 核对实际范围。`eval:recall` 是已参与规则调整的 72 题回归。`eval:holdout` 是本轮冻结后才用于对比的 48 题，首次评测后应视为已知题。耗时基准只测选择计算，不包含传输或 React 绘制。详见[追问与带入范围](CONTINUITY.md)、[调试与性能](RECALL-V5.md)和[独立评测](HOLDOUT.md)。

## v0.6 社交消息与召回

```sh
npm run verify:social
npm run eval:v6
npm run eval:blind
```

第一项在当前系统的成品中用模拟平台复测。成品可执行文件本身不含模拟网络替换逻辑，该逻辑只在[窗口测试脚本](../scripts/smoke-social.mjs)的独立 Electron 进程运行。源码开发环境可在构建后用 `node scripts/smoke-social.mjs`。测试不需要真实账号。其余两项分别运行定向题及 v0.6 的盲测题。详见[复现步骤](BLIND-V6.md)。

成品核验兼容按需加载的社交窗口、备份面板和 Markdown。检查脚本读取构建中的动态模块索引与样式依赖，继续拒绝不存在的引用和未引用资源。v0.5、v0.6、v0.7 与 v0.8 升级测试要求原资料目录中能打开旧的「本轮带入」，备份导入不应复制该记录。

## v0.7 收件箱与新题盲测

```sh
npm run verify:inbox
npm run bench:inbox
npm run eval:blind7
```

第一项使用当前系统成品和新建临时目录，开发版构建后也能用 `node scripts/smoke-inbox.mjs`。脚本在专用进程中阻止平台联网，推进模拟时钟并触发唤醒事件。第二项测试主进程内的突发来信与满箱筛选。第三项用已封存的合成题单独评测，原始答案与按需项分开报告。详见[收件箱](INBOX.md)、[重连验证](RECONNECT.md)、[独立盲测](BLIND-V7.md)。

## v0.8 记忆开关和连接诊断

```sh
npm run verify:scope
npm run verify:health
npm run eval:blind8
```

前两项在打包后的当前系统运行。开发环境先编译，再使用 `node scripts/smoke-scope.mjs` 和 `node scripts/smoke-health.mjs`。两项使用独立资料目录。前者用本机回环核对 9 次实发内容，后者禁用测试进程中的平台网络并演练断线和重连。最后一项直接在本机执行已封存的单轮合成记忆测验，无需旧版或真实账号。参见[记忆回归](RECALL-V8.md)、[两轮评测](BLIND-V8.md)和[诊断说明](SOCIAL-HEALTH.md)。

v0.7 升级测试会在新版打开两个按需开关，旧版回读后再进入新版，确认开关仍然有效。开关单独保存在 `recall_options` 中。旧版无法执行新限制。使用带新选项的私人备份时，要在 v0.8 或更新版本恢复。

## v0.9 发送核对、核实结果与免打扰

```sh
npm run verify:omit
npm run verify:review
npm run verify:quiet
npm run eval:overlap
```

前三条分别对当前系统成品执行窗口验证，开发版在构建后可分别执行 `node scripts/smoke-omit.mjs`、`node scripts/smoke-review.mjs`、`node scripts/smoke-quiet.mjs`。局部发送使用独立的原服务与目标服务回环路径，比较预览与实际 HTTP 请求。社交测试仅使用本地模拟，并禁用外部平台请求。评测使用合成文本。见[本轮范围](ONCE.md)、[结果核实](SOCIAL-REVIEW.md)及[免打扰](QUIET.md)。

从 v0.8 进行原目录升级时，同时检查两个按需开关在新旧版本回读后保留。旧版无法执行 v0.9 的局部重试保护。请保留原资料备份，在新版核对待重试范围后再发送。

## v0.10 分平台免打扰、积压、授权与时长

在打包后运行以下命令。每次都使用临时资料和当前平台的本地成品。

```sh
npm run verify:mute
npm run verify:backlog
npm run verify:access
npm run verify:break
npm run verify:upgrade -- --from-v9 --packaged
```

[提醒](MUTE.md)和[积压](BACKLOG.md)使用模拟社交平台。[撤回授权](DATA.md)连接临时回环服务，核对重启后未再次授权时没有模型请求。[陪伴提醒](BREAK.md)推进窗口内测试时钟。升级脚本验证旧版服务的已授权会话数，保留原有授权。生成截图可在各窗口脚本前设置 `SU7_SHOTS=1`。

## v0.11 常用语与今日话题

打包后用临时资料执行以下验证。开发版可先运行 `npm run build`，再依次执行 `node scripts/smoke-phrases.mjs`、`node scripts/smoke-replies.mjs`、`node scripts/smoke-daily.mjs`。需要留图时设置 `SU7_SHOTS=1`。

```sh
npm run verify:phrases
npm run verify:replies
npm run verify:daily
npm run verify:upgrade -- --from-v10 --packaged
```

[聊天常用语](PHRASES.md)、[社交常用回复](REPLIES.md)和[今日话题](DAILY.md)的窗口验证禁用模型及平台外部请求。升级验证在每个起点的临时旧库中检查新版附表，分别创建聊天与社交短语，核实回读后内容保留，独立回环模型没有收到未使用的短语。

## v0.12 续聊与常用语迁移

开发版在 `npm run build` 后执行 `node scripts/smoke-resume.mjs` 和 `node scripts/smoke-transfer.mjs`。成品可执行以下命令。

```sh
npm run verify:resume
npm run verify:transfer
npm run verify:upgrade -- --from-v11 --packaged
```

[续聊](RESUME.md)检查两个模式、便签、重新加载和 720 × 550 小窗。[常用语迁移](TRANSFER.md)使用独立目录和临时密码，走加密导出、预览、取消、新角色恢复及选择性导入。两套脚本均拦截外部模型和平台请求。升级脚本在 v0.11 先创建两组常用语，在新版本另存便签及短语，再次启动后核对保留情况与本机请求。旧版运行目录只用于读取归档和复制运行时，用户数据由脚本另建。

补充验证可运行 `node scripts/verify-resume-long.mjs --packaged` 检查 80 条续聊标记、96 轮历史和输入上限。开发版省略 `--packaged`。

## v0.13 在本机复制常用语和整理续聊

先运行 `npm run build`，再执行 `node scripts/smoke-organize.mjs` 与 `node scripts/smoke-copy.mjs`。成品复验使用以下命令。验证发行包时需要逐文件比较 `dist/`，请等 `npm run smoke` 中的重新构建完成后再运行 `verify:bundles`。

```sh
npm run verify:organize
npm run verify:copy
npm run verify:upgrade -- --from-v12 --packaged
```

[整理](RESUME.md)覆盖同名会话、跨模式便签编辑、批量选择与原会话不变。[复制](COPY.md)覆盖明确选择来源、两种用途分离、草稿和收件人、重复项及并发冲突。升级脚本从 v0.12 读取原有便签，在新版修改并核对旧版回读和再次启动。测试使用临时资料和本机模拟。

## v0.14 九键与旋钮选择

在项目目录执行以下命令。最后三条需要本机当前平台的成品，最后一条还需要原版 v0.13.0。

```sh
npm run build
node scripts/smoke-dial.mjs
node scripts/smoke-dial-hid.mjs
npm run verify:dial
npm run verify:dial-hid
npm run verify:upgrade -- --from-v13 --packaged
```

[虚拟设备测试](../scripts/smoke-dial.mjs)操作隐藏的 Electron 窗口，覆盖组字、选区和撤销、超长草稿、续聊定位、生成结束后搜索新回答、停止和重启。[模拟工程板测试](../scripts/smoke-dial-hid.mjs)在隔离测试页内提供模拟接口，只向该接口发身份查询。无需连接硬件，实际按压和拔插仍需样机验证。两个脚本都已加入 `npm run smoke`。

[升级检查](../scripts/verify-upgrade.mjs)在临时用户目录保存自定义九键、旋钮、两组常用语和便签。用新版改绑 K01 和 K07，再让 v0.13 回读，检查这两键为空、其他键不变，最后重启新版检查恢复。该流程不会按下这两枚测试键。

## v0.15 本机键位方案和后台测试

```sh
npm run runtime
npm run build
node scripts/smoke-background.mjs
node scripts/smoke-layouts.mjs
npm run verify:background
npm run verify:layouts
npm run verify:dial-hid
npm run verify:upgrade -- --from-v14 --packaged
```

后四条命令需要当前系统的打包目录。升级验证还需要 v0.14 原应用目录。测试启动前用独立的临时副本装载与应用一致的 `app.asar`。macOS 需要本机 `plutil` 和 `codesign`。临时运行时复制使用支持写时复制的文件系统。本机窗口观察可按[后台验证说明](BACKGROUND.md)另外运行，不是构建依赖。

[方案专项](../scripts/smoke-layouts.mjs)复验整套保存与切换、逐键修改、确认和放弃、重启回退、草稿保留、过期预览、16 套上限、10 项差异和损坏条目隔离。[升级检查](../scripts/verify-upgrade.mjs)核对 v0.14 回读新增方案后的当前键位，回到新版后检查副本和上次设置，再到 v0.14 改键并验证失效的恢复点不会覆盖新键位。

## v0.16 单独导入和导出键位

```sh
npm run runtime
npm run build
npx --no-install tsx --test tests/layout-file.test.ts
node scripts/smoke-layout-files.mjs
npm run verify:layout-files
npm run verify:upgrade -- --from-v15 --packaged
```

后两条命令需要当前平台的成品目录，最后一条还要有完整的 v0.15 目录。[交互测试](../scripts/smoke-layout-files.mjs)将独立用户目录之间的交换限制在一份临时键位文件。验证[三套示例](key-layouts.example.json)导入后原样导出，再核对全选和单选、重名、换名、取消、文件被替换、重启、满库、小窗口和键位恢复。文件框在隐藏进程中替换，测试不会打开系统对话框。

[核心测试](../tests/layout-file.test.ts)覆盖字节和条数上限、UTF-8、格式版本、动作白名单、规范化名称、失效预览、跨库误用、批量回滚与写入失败清理。键位文件中只允许随附示例进入源码包。普通桌面版与[后台测试入口](BACKGROUND.md)分开核对。

## v0.17 在设备面板固定常用方案

完成依赖安装后，在工程根目录执行下列命令。第一组使用测试资料和当前开发版，第二组需要本平台成品。最后一条还需要 v0.16 的成品目录。

```sh
npx --no-install tsx --test tests/layouts.test.ts tests/layout-pins.test.ts tests/layout-file.test.ts
npm run build
node scripts/smoke-layout-pins.mjs
node scripts/verify-pin-guide.mjs

npm run verify:layout-pins
node scripts/verify-pin-guide.mjs --packaged
npm run verify:dial-hid
npm run verify:upgrade -- --from-v16 --packaged
```

[核心测试](../tests/layout-pins.test.ts)核对保存同时固定、排序、删除和引入旧版资料。模拟写入第二个位置时报错，断言原方案和两个位置一起保留。用固定种子重放 320 步操作，期间 16 次关闭和重开资料库，逐步对照独立维护的键位、固定顺序与恢复点。

[交互测试](../scripts/smoke-layout-pins.mjs)包含在 `npm run smoke` 中，复验满库、过期预览、手动替换、长名称、重启、回车和 Esc。[三分钟体验](../scripts/verify-pin-guide.mjs)独立运行，使用随附的示例，验证只选两套、预览和切换、保留草稿以及旋钮插入。随后在三个模拟平台各留一份回复，切换方案后逐条核对并取消，检查收件状态、各自的草稿和本机聊天草稿。只操作[隐藏测试窗口](BACKGROUND.md)，文件选择由测试进程代替。

## v0.18 对比两套已存键位

安装依赖后在工程根目录执行。前五条命令测试开发版。成品检查需要当前平台的对应应用目录，最后一条还要保留 v0.17.0 的同平台目录。测试使用[独立隐藏窗口](BACKGROUND.md)，不用前台启动客户端。

```sh
npx --no-install tsx --test tests/layout-compare.test.ts
npm run build
node scripts/smoke-layout-compare.mjs
node scripts/smoke-layout-matrix.mjs
node scripts/verify-compare-guide.mjs

npm run verify:layout-compare
node scripts/verify-compare-guide.mjs --packaged
node scripts/verify-pin-guide.mjs --packaged
npm run verify:dial-hid
npm run verify:upgrade -- --from-v17 --packaged
```

- [逻辑测试](../tests/layout-compare.test.ts)遍历单键动作搭配和 1,024 种位置差异，检查方案选择与名称匹配，核对 SQLite 修改计数和重启后资料。
- [交互脚本](../scripts/smoke-layout-compare.mjs)与[满库脚本](../scripts/smoke-layout-matrix.mjs)均已纳入 `npm run smoke`。`npm run verify:layout-compare` 依次加载同平台成品执行这两份脚本。前者覆盖两个入口、搜索、换边、返回位置、组字、窄窗与损坏项。后者独立计算预期结果，切换 16 套的全部 240 种左右组合，逐一核对图和表。
- [三分钟体验](../scripts/verify-compare-guide.mjs)从全新资料勾选三套示例，复查两组差异、换边与九种窗口尺寸下的完整显示。独立的只读 SQLite 连接用 `PRAGMA data_version` 观察提交。先验证能识别导入产生的写入，再检查从打开对比到退出期间的版本值保持不变。
- [固定与草稿](../scripts/verify-pin-guide.mjs)走完双方案示例，带着四份未发送的草稿再次对比和切换。另用[合成设备](../scripts/smoke-dial-hid.mjs)在两种视图里送入九键、旋转和确认，核对当前资料、发送计数与设备写入。
- [旧版升级](../scripts/verify-upgrade.mjs)对 v0.15 至 v0.17 复验同键异名、同名重建和单独 K04 改动，确认临时交换左右不影响已固定顺序。全程使用临时用户目录。

[三套键位文件](key-layouts.example.json)和[对比说明](LAYOUT-COMPARE.md)可用于手动复现。

## v0.27 对照拟稿

完成 `npm ci` 和 `npm run runtime` 后，按顺序运行下列命令。直接运行这些脚本使用开发版。在每个 `.mjs` 文件名后加 `--packaged` 会改用已打包的本机应用。测试进程使用独立资料目录，不需要实体键盘、社交账号或模型密钥。

```sh
npm run check
npm test
npm run build
node scripts/verify-readme.mjs
node scripts/smoke-reply-suggestion.mjs
node scripts/verify-suggestion-live.mjs
node scripts/verify-suggestion-races.mjs
node scripts/verify-suggestion-http.mjs
```

| 检查 | 如何判断 |
| --- | --- |
| [编辑与撤销](../scripts/smoke-reply-suggestion.mjs) | 输入框已有文字时先对照，保留或撤销后恢复原选区。长按或连按不会发送。桌面聊天和其他平台草稿不变 |
| [切信与草稿归属](../scripts/verify-mail-drafts.mjs) | 同名 QQ 群聊与微信私聊往返，反向和正向同批按键均只开一个窗口，核对对象、原文和草稿后取消。暂缓已生成的本地拟稿回包，切信、返回并改写，确认旧结果和错误不影响新稿，同时本次失败仍可见 |
| [尺寸与长文](../scripts/verify-suggestion-live.mjs) | 16 种窗口尺寸下检查超限、满额与撤销栏。长英文和长中文都能滚动到选区，显示完整结果。重复设备报告不会多走一格 |
| [延迟与失效](../scripts/verify-suggestion-races.mjs) | 在完成核对前暂停本次读取，分别取消、隐藏窗口、更换对象、插入新信、移除或模拟过期。G-ER.1 与 Rev D 均用合成输入 |
| [模型与机器人](../scripts/verify-suggestion-http.mjs) | 本机 `127.0.0.1` 临时端口接受模型请求。保持桌面回复正在生成，另行拟稿、停止、再拟稿，检查两边请求和草稿各自独立。Telegram 的响应在测试进程内模拟。只有单独确认回复后才记录一次投递 |

上面的编辑与撤销脚本会自动运行切信测试。构建后也能单独执行 `node scripts/verify-mail-drafts.mjs`。再运行 `node scripts/verify-reply-races.mjs` 和 `node scripts/verify-suggestion-races.mjs`，检查模拟同编号换群时旧稿不可见、不能核对回复，恢复原信后可继续编辑。这三项都支持 `--packaged`。

`npm run verify:readme` 从全新资料复现首页的角色记忆、选信、选短语、对照拟稿与撤销。使用说明见[对照拟稿](REPLY-SUGGESTION.md)。

## v0.26 旋钮选回复

先完成 `npm ci` 和 `npm run runtime`。开发版运行以下命令。成品复测时先生成本平台应用，逐个在 `node scripts/…` 后追加 `--packaged`。这些操作不需要实体设备、平台账号或模型密钥。

```sh
npm run check
npm test
npm run build
node scripts/smoke-reply-dial.mjs
node scripts/verify-reply-races.mjs
node scripts/verify-reply-live.mjs
node scripts/verify-mail-guide.mjs
node scripts/verify-practice-http.mjs
```

| 要验证的行为 | 观察方法 |
| --- | --- |
| [选句与撤销](../scripts/smoke-reply-dial.mjs) | 桌面和社交各建一条置顶短语。查看 QQ 回复选区，替换、撤销，切换平台，再检查草稿、核对对象和投递数 |
| [原信与过期](../scripts/verify-reply-races.mjs) | 在独立测试进程中延迟返回已经读取的收件箱，模拟读取失败、取消重开、同 ID 换群、移除和休眠，检查不会写入其他草稿 |
| [长列表](../scripts/verify-reply-live.mjs) | 保存 60 条常用回复。搜索 1,600 字正文末尾、预览第 62 项、缩小窗口、替换后撤销。逐项检查控件中心可点击 |
| [示例文件](../scripts/verify-mail-guide.mjs) | 分别导入只用 K08 和使用 K08、K09 的两套示例，核对差异、导出字节、试按、切换和恢复。虚拟开关需手动启用 |
| [模型并发](../scripts/verify-practice-http.mjs) | 仅连接临时回环地址。桌面模型授权前、生成中和生成后选择来信和回复。核对实际请求没有带入搜索词、来信和回复草稿 |

`npm run verify:reply-dial` 运行本平台成品的选句与撤销测试。`npm run verify:smoke` 包含此场景。`SU7_SHOTS=1` 可在 `.tmp/` 生成示例图片。请勿将真实消息、临时用户资料或测试日志加入提交。

## v0.24 旋钮选信

[使用指南](MAIL-DIAL.md) · [副本文件](LAYOUT-FILES.md) · [数据去向](DATA.md)

开发版在本目录执行以下命令。所有交互使用[隐藏测试入口](BACKGROUND.md)。设备、平台和系统文件选择均为模拟，不触及日常资料。

```sh
npm run runtime
npm run check
npm run build
npx --no-install tsx --test tests/mail-dial.test.ts tests/mail-layout.test.ts tests/layout-file.test.ts tests/layout-practice.test.ts
node scripts/smoke-mail-dial.mjs
node scripts/verify-mail-guide.mjs
node scripts/verify-mail-live.mjs
node scripts/verify-mail-races.mjs
node scripts/verify-mail-board.mjs
node scripts/verify-practice-http.mjs
```

当前系统的应用已放入上文对应目录时可直接复验成品。最后一行还需要 v0.23.0 的同平台应用。

```sh
npm run verify:mail-dial
node scripts/verify-mail-guide.mjs --packaged
node scripts/verify-mail-live.mjs --packaged
node scripts/verify-mail-races.mjs --packaged
node scripts/verify-mail-board.mjs --packaged
node scripts/verify-practice-http.mjs --packaged
npm run verify:upgrade -- --from-v23 --packaged
```

- [筛选与排序](../tests/mail-dial.test.ts)逐项核对临期与到期时间、已核实和待核实、草稿和全文检索。满箱 60 封逐一双向选择，检查同名同文和同标识不同群的情况。
- [设置与恢复](../tests/mail-layout.test.ts)覆盖全部 512 种选信键位置组合、旧格式投影、损坏记录与事务回滚。[文件测试](../tests/layout-file.test.ts)往返验证第 1 版与第 2 版。[按指南体验](../scripts/verify-mail-guide.mjs)使用[随附文件](mail-layout.example.json)导入、导出、试按、应用和还原。
- [选信流程](../scripts/smoke-mail-dial.mjs)使用本地模拟连接和合成设备，核对同名来信与草稿、组字保护、同时到达的旋转与确认、聊天及回复核对隔离。[满箱与缩放](../scripts/verify-mail-live.mjs)在 16 种尺寸下验证 9 个状态，包含最长正文、集中过期和重选。
- [连续转动与改键](../scripts/verify-mail-board.mjs)先按指南手动设置并恢复 K08，再在两种模拟工程板上分别装满 60 封来信。逐键绑定选信，快速正反转并注入重复信号，核对确认时实际打开的来信。最后比较草稿、聊天、映射和设备写入次数。
- [延迟与失败](../scripts/verify-mail-races.mjs)只在临时测试进程中延迟真实收件处理函数返回的快照，或替换本次测试回包。原入口的发送方检查仍运行。验证旧结果晚到、同一标识换群、重复按下、回复状态变化和断开后继续选信。测试依赖当前锁定的 Electron 进程内部注册表，运行时升级时需复查这个测试入口。
- [回环模型](../scripts/verify-practice-http.mjs)在模型授权前、流式回复中和结束后三次选信。检查请求次数和正文，核对两个聊天回合、三封来信、聊天草稿及社交草稿。只允许专用本机地址。

## v0.23 九键与旋钮输入检查

按照[输入检查指南](INPUT-CHECK.md)操作。先执行 `npm ci` 和 `npm run runtime`。以下测试使用[后台窗口](BACKGROUND.md)和独立资料，无需键盘、模型密钥、社交账号或硬件工程。

当前主线的输入检查测试包含[自定义映射与试按联调](../scripts/verify-input-routing.mjs)。构建后可用 `node scripts/verify-input-routing.mjs` 单独复跑。验证同版应用时加 `--packaged`，使用同一份源码在独立目录构建，避免覆盖已有归档。仅凭客户端版本号无法区分不同提交。

```sh
npm run check
npx --no-install tsx --test tests/device.test.ts tests/input-check.test.ts
npm run build
node scripts/smoke-input-check.mjs
node scripts/verify-input-live.mjs
node scripts/verify-practice-http.mjs
```

打包后在对应平台运行以下命令。仅最后一条还需同平台的 v0.22.0 旧版目录。

```sh
npm run verify:input-check
node scripts/verify-input-live.mjs --packaged
node scripts/verify-practice-http.mjs --packaged
npm run verify:upgrade -- --from-v22 --packaged
```

- [逻辑单测](../tests/input-check.test.ts)遍历 12 × 12 个提示与实测位置、4,096 种跳过组合和 262,144 个事件字段组合。另检查多键交错、回卷、长序列以及 9,999 次以上的显示。
- [窗口操作](../scripts/smoke-input-check.mjs)随两套完整回归运行，另有[窗口尺寸及来信](../scripts/verify-input-live.mjs)专项。合成设备只存在于测试页面。确认错误位置停留，跳过后补齐，断开不自动启用，关闭后恢复原映射。用只读连接监测提交，兼查草稿和恢复点。
- [本机 HTTP 测试](../scripts/verify-practice-http.mjs)在授权前、回复中以及授权后测试输入检查和方案试按。核对请求总数和两轮正文，确认检查时的停止和旋转不影响正常回复。

### 可选的 C 主机交叉验证

macOS 安装命令行编译工具后运行。默认只读 `../su7-codex/production/SU7-G-ER1-RB-lot-core.zip`。独立源码包可设置环境变量 `SU7_PROTOCOL_ARCHIVE` 指向同一份工程归档的绝对路径。所需 SHA-256 为 `4376f7d48a2b7ecaa80116f8aff23d4f5f8e0ba2e40f704f32a5a8e2b1feb7ae`。未随客户端或源码包分发硬件工程。

```sh
npm run verify:input-protocol
npm run verify:input-protocol -- --packaged
```

[主机测试](../scripts/verify-input-protocol.mjs)先核对摘要，只把指定的 C 源码和头文件解至客户端的临时目录。在主机用 `/usr/bin/cc` 编译身份应答程序和[模拟触点输入](../scripts/check-input-host.c)。独立探测主机就绪后，客户端发出的实际随机序号再交给同一进程回答。应用仍在 3 秒内核对身份。逐字节对照全部 12,288 帧后，在隐藏页面验证各位置次数和忽略数。结束时清理临时目录。全程不插拔 USB、不烧录，也不写入其他工程。

## v0.22 保存和切换前试按

按照[试按指南](LAYOUT-PRACTICE.md)复现。初次运行先执行 `npm ci` 和 `npm run runtime`。所有交互使用临时资料和[隐藏测试页面](BACKGROUND.md)，不需要实体设备、外部平台账号或模型密钥。

```sh
npm run check
npx --no-install tsx --test tests/layout-practice.test.ts
npm run build
node scripts/smoke-layout-practice.mjs
node scripts/verify-practice-live.mjs
node scripts/verify-practice-match.mjs
node scripts/verify-practice-http.mjs
node scripts/verify-pin-guide.mjs
node scripts/smoke-dial-hid.mjs
```

打包后在对应系统上执行以下命令。仅最后一条需要同平台 v0.21.0 应用目录。

```sh
npm run verify:layout-practice
node scripts/verify-practice-live.mjs --packaged
node scripts/verify-practice-match.mjs --packaged
node scripts/verify-practice-http.mjs --packaged
node scripts/verify-pin-guide.mjs --packaged
npm run verify:dial-hid
npm run verify:upgrade -- --from-v21 --packaged
```

- [单元测试](../tests/layout-practice.test.ts)核对转译后的代码与运行时依赖，验证动作、模式、示例草稿、停止和清单行为。重放三万次输入并检查示例会话数量上限。
- [交互](../scripts/smoke-layout-practice.mjs)已经纳入 `npm run smoke`。分别检查新建、已存、复制、组合、预览和恢复，遍历九键、十二个动作和两种旋钮目标。另开只读 SQLite 连接看提交版本，并核对键位、记录和草稿。
- [快速体验与并发](../scripts/verify-practice-live.mjs)从空白方案库操作「代码复查」，复测两个旋钮范围，再在试按时注入合成来信和后台聊天，验证停止只影响示例。16 种窗口尺寸 × 10 种状态，检查每个控件的可见区域和点击中心，以及退出时的编辑记录与滚动位置。
- [应用前后对照](../scripts/verify-practice-match.mjs)对同一套按键先试按、再确认保存和应用，检查旋钮和九键、连续插入、回复中续聊限制、停止、跳转和恢复。在示例中没有提交，普通虚拟设备只向内置模拟提交一次「继续」。
- [本机 HTTP 流](../scripts/verify-practice-http.mjs)在随机回环端口响应两次正常聊天。明确授权前、第一段到达后和整轮回复结束后，各试按一次未保存的方案。核对请求数、两轮请求正文、数据库状态和输入框内容，验证停止示例没有切断原连接。无需密钥，也不依赖其他已启动的服务。
- [模拟社交草稿](../scripts/verify-pin-guide.mjs)覆盖 QQ、微信、Telegram 与本机输入框。[合成设备](../scripts/smoke-dial-hid.mjs)核对试按不受实体报文干扰。[升级回读](../scripts/verify-upgrade.mjs)以 v0.15 至 v0.23 为起点时，在核对新版组合时试按 K09、选中清单项、返回并核对原方案，随后保存和回读。

## v0.21 从两套已存键位组合新方案

[三分钟示例](LAYOUT-MIX.md)使用[键位文件](key-layouts.example.json)。在源码目录执行以下命令，初次使用请先运行 `npm ci` 和 `npm run runtime`。自动交互使用临时资料和[隐藏测试窗口](BACKGROUND.md)，无需关闭普通聊天窗口。

```sh
npm run check
npx --no-install tsx --test tests/layout-mix.test.ts
npm run build
node scripts/smoke-layout-mix.mjs
node scripts/verify-mix-live.mjs
node scripts/verify-mix-usage.mjs
node scripts/verify-copy-transfer.mjs
node scripts/verify-pin-guide.mjs
node scripts/smoke-dial-hid.mjs
```

完成当前系统打包后，可直接检查成品。最后一条需要同平台 v0.20.0 解压目录。没有旧版程序时，前七条仍可独立运行。

```sh
npm run verify:layout-mix
node scripts/verify-mix-live.mjs --packaged
node scripts/verify-mix-usage.mjs --packaged
node scripts/verify-copy-transfer.mjs --packaged
node scripts/verify-pin-guide.mjs --packaged
npm run verify:layout-compare
npm run verify:dial-hid
npm run verify:upgrade -- --from-v20 --packaged
```

- [逻辑与存储](../tests/layout-mix.test.ts)检验 1,024 种选法的组装、逆向取值、撤销与保存，再检查 234 种动作和旋钮组合。用不同资料库、失效版本、写入中断和最后一格竞争核对事务。
- [操作流程](../scripts/smoke-layout-mix.mjs)独立构造两套十处不同的方案，逐次改变一处，穷举 1,024 种界面结果。另用独立 SQLite 连接确认选择和核对不落库。检查自由改键、当前键位变动后的重算、连续 Esc、重试、应用与恢复。
- [同时来信和窗口尺寸](../scripts/verify-mix-live.mjs)在 16 种尺寸检查 13 个界面状态。覆盖十处不同、仅一两处不同、长中英文名称和表格末行。按控件中心做页面内命中检测。测试时注入本机模拟回复及 QQ、微信和 Telegram 的四封模拟来信。
- [组合后试用](../scripts/verify-mix-usage.mjs)使用内置本地模拟和虚拟控制，按指南组合、应用、预选及确认角色、切换草稿、打开续聊清单、唤回输入框、继续、停止、恢复与重启。
- [换机](../scripts/verify-copy-transfer.mjs)用复制、新建、组合三种方式得到相同结果，分别检查文件字节与另一份资料的导入、切换、恢复和重启。[草稿](../scripts/verify-pin-guide.mjs)检查三个平台的回复内容及聊天输入。[合成设备](../scripts/smoke-dial-hid.mjs)在组合的三个步骤注入九键、旋转和确认，核对无额外聊天、设备写入或授权变化。

## v0.20 从三套内置方案新建

按照[使用说明](LAYOUT-PRESETS.md)从空库完成第一次新建。以下是源码目录中的针对性测试，使用隔离的隐藏页面。初次在本机测试先运行 `npm ci` 和 `npm run runtime`。

```sh
npm run check
npx --no-install tsx --test tests/layout-preset.test.ts
npm run build
node scripts/smoke-layout-preset.mjs
node scripts/verify-preset-live.mjs
node scripts/verify-copy-transfer.mjs
```

生成当前系统的应用包后再执行下面的命令。最后一项还需要同平台的 v0.19.0 程序目录。

```sh
npm run verify:layout-preset
node scripts/verify-preset-live.mjs --packaged
node scripts/verify-copy-transfer.mjs --packaged
node scripts/verify-pin-guide.mjs --packaged
npm run verify:dial-hid
npm run verify:upgrade -- --from-v19 --packaged
```

- [起点与写入](../tests/layout-preset.test.ts)逐一核对 3,072 种修改位置组合，实际保存和删除 702 套临时方案，39 次重开资料库。检查事务回滚、容量、名称避让、旧版本提交，以及模型请求和角色备份中不含键位数据。
- [界面流程](../scripts/smoke-layout-preset.mjs)检查四种当前键位、三个内置起点和两个入口。使用独立的数据库连接核对编辑或取消时的写入，覆盖最后一个位置、同名、同时保存和写入失败后重试。按 README 走完保存、对比、重启、应用和恢复。
- [消息和窗口尺寸](../scripts/verify-preset-live.mjs)在编辑中触发本机模拟流式回复及三个平台的四封模拟来信，核对名称框的选择范围、聊天草稿、各处修改和撤销记录。以 24 个字的名称和十处变化，在 12 种尺寸核对七个页面的边界、控件和表格末行。
- [换机测试](../scripts/verify-copy-transfer.mjs)分别从已存方案和内置方案创建相同结果，每次使用两份独立资料。两次导出的文件内容都与预期逐字节一致，导入仅增加一个新编号。[按键](../scripts/smoke-dial-hid.mjs)及[社交草稿](../scripts/verify-pin-guide.mjs)均使用模拟输入。

## v0.19 复制方案再编辑

先安装锁定依赖。下面六条命令验证[副本指南](LAYOUT-COPY.md)的开发版流程，使用临时资料和[隐藏窗口](BACKGROUND.md)。

```sh
npx --no-install tsx --test tests/layout-copy.test.ts
npm run build
node scripts/smoke-layout-copy.mjs
node scripts/smoke-layout-copy-grid.mjs
node scripts/verify-copy-transfer.mjs
node scripts/verify-copy-resize.mjs
```

生成当前平台的应用后，执行下列成品测试。最后一项还需要同平台 v0.18.0 应用目录。升级脚本也可按上表选用更早的版本。

```sh
npm run verify:layout-copy
node scripts/verify-copy-transfer.mjs --packaged
node scripts/verify-copy-resize.mjs --packaged
npm run verify:dial-hid
node scripts/verify-pin-guide.mjs --packaged
node scripts/verify-compare-guide.mjs --packaged
npm run verify:upgrade -- --from-v18 --packaged
```

- [副本单测](../tests/layout-copy.test.ts)覆盖 1,024 种变化位置、1,000 步编辑、100 步撤销与重做以及 234 次实际保存。检查输入、版本、事务回滚、重启、角色隔离与备份内容。
- [交互脚本](../scripts/smoke-layout-copy.mjs)从[三套示例](key-layouts.example.json)开始，完成改键、预览、另存、对比原件、重启、实际切换和恢复。只读连接观察取消时的提交数。另测满库、长名称、中文组字事件、原件改名或替换、写入失败及编辑时来信。
- [逐键检查](../scripts/smoke-layout-copy-grid.mjs)将九枚键初始动作设成互不相同。在最小窗口独立核对 117 种按键选择、两个旋钮范围和 72 种对调方向，检查每次高亮以及一步撤销后十个位置的值。
- [设备脚本](../scripts/smoke-dial-hid.mjs)在编辑器与修改明细中注入合成按键和旋钮事件。[模拟来信](../scripts/verify-pin-guide.mjs)验证另存后四份聊天与社交草稿没有互相覆盖，不使用真实账号。
- [副本换机](../scripts/verify-copy-transfer.mjs)使用本机两个独立的临时资料目录，只有一份 JSON 文件在两端之间传递。检查第一端仅导出所选副本，第二端遇到同名时核对差异、改名导入、应用后恢复、重启，并验证原有的固定位置和草稿。
- [窗口缩放](../scripts/verify-copy-resize.mjs)在 18 种窗口尺寸下各检查编辑、对调、旋钮、差异表、重名与放弃确认。检查可用按钮和输入框的中心是否被其他元素遮挡，并核对滚动后的列头和最后一行。

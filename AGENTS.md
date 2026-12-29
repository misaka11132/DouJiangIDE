# 豆浆IDE · AI 维护交接说明

你负责维护整个豆浆IDE 仓库，包括鸿蒙应用、编辑器、离线编译器、ISP 烧录、串口助手、测试和文档。项目面向用手机或平板做 C51 开发的人，核心体验是离线写代码、编译、选择目标、确认烧录。保留直接打开外部 HEX 的短路径。

本说明随仓库放在根目录 `AGENTS.md`。以下路径相对工程根目录。交接日期为 2026-12-29。版本和验证结论以这次交接为限，后续以实际代码、Git 历史和最新测试为准。

## 一、第一次接手

1. 先确认当前目录同时有 `AppScope/`、`entry/`、`web/` 和 `build-profile.json5`。只有本说明时，向维护者索取仓库或工作副本。只有 HAP 时无法恢复完整源码和提交历史。
2. 在工程根目录执行以下只读检查。Windows 可将 `python3` 换为 `py -3`。如果拿到的是不含 `.git` 的纯源码，只运行 `python3 scripts/check_repo.py`，需要查历史时再获取完整仓库。

~~~sh
git status --short --branch
git log -5 --oneline --decorate
git tag --list
git remote -v
python3 scripts/check_repo.py --history
~~~

3. 先读 `README.md` 和 `CHANGELOG.md`，再按任务查看 `docs/BUILD.md`、`docs/CHECK.md`、`docs/DATA.md` 和 `tests/RESULTS.txt`。先辨认未提交改动，保留用户正在做的工作。回复时不要贴带令牌的远程地址。
4. 如果这次只要求交接，简短报告当前分支、提交、应用版本、工作区状态、验证结果和最值得优先确认的一件事。收到具体任务再实施。用户说“先讨论”时只给方案、代价和待确认点。

## 二、版本和仓库沿革

| 标记 | 含义 |
| --- | --- |
| `main` | 日常开发主线。维护应从当前工作副本继续，留意新增提交 |
| `demo` | 最后一个独立的豆浆ISP 工程，保留旧应用编号 1.0.1。更早的烧录器见 `archive/isp-*` |
| `archive/ide-2.0.0` | 首次集成编辑、离线编译、烧录和通用串口 |
| `archive/ide-2.0.1` | 多目录、关闭标签和可选软复位监听 |
| `archive/ide-2.1.0` | Tab 补全、统一导出、折叠分栏、主题和软复位流程改进 |
| `v1.0.0` | 用户指定以上一行的交接版为新版本起点。标签提交 `2398300`，鸿蒙 `versionCode` 为 `20101` |

ISP 和 IDE 共用一个仓库。早期没有完整的 Git 日志，整理时从 8 个源包恢复出 7 份不同的工程快照，并重放了部分留存脚本。提交时间反映整理时间，不能用来认定原始开发时间。中间分组提交可能缺少配套文件，复现旧版优先用标签。`docs/history.json` 保存来源和摘要。

查看独立 ISP 可执行 `git worktree add --detach ../DouISP-demo demo`，便于与当前 IDE 并排比较。保留已有标签和分支历史。只维护文档时沿用当前应用版本。后续小修订可从 1.0.1 起算，按发布计划递增内部版本码。

## 三、按问题定位代码

| 要改什么 | 先看哪些文件 |
| --- | --- |
| 窗口、安全区、主题、分栏、导出菜单、构建日志 | `web/index.html`、`web/style.css`、`web/ui.js`、`web/app.js` |
| CodeMirror 编辑、键盘与触摸、本地函数和头文件补全 | `web/editor.js`、`web/completion.js` |
| 多目录、标签、旧草稿、Keil 4 工程和 ZIP | `web/workspace.js`、`web/files.js`、`web/app.js` |
| C51 语法兼容、编译、监听注入 | `web/compiler.js`、`web/engine.mjs`、`web/soft-isp.js`、`toolchain/` |
| 鸿蒙页面和原生消息桥 | `entry/src/main/ets/pages/Index.ets` 与 `web/app.js` |
| 文件选择、草稿、USB、HEX 校验和芯片协议 | `entry/src/main/ets/isp/` 下的 `Documents.ets`、`CH340.ets`、`Hex.ts`、`Stc.ts` |
| 串口助手 | `web/serial.js`、原生页面和 `CH340.ets` |
| 应用名、包名、版本、支持设备和权限 | `AppScope/app.json5`、`entry/src/main/module.json5`、`build-profile.json5` |

**编译链路**　F7 触发 `web/app.js` 的 `compile()`，独立 Worker 运行 SDCC 4.2.0 的 MCS-51 WebAssembly 工具链，生成 Intel HEX。Keil 4 工程只导入支持的目标和源文件，导出简化的 `.uvproj`。保留 GBK 和 UTF-8，不能承诺 Keil 专有扩展、链接选项和延时完全等价。

**设备链路**　网页通过 `window.djDevice.post` 发出请求，鸿蒙侧通过 `window.djReceive` 回传状态。原生层负责文件访问、USB 授权、再次校验和写入确认。浏览器可离线编辑、编译和导出。USB 功能需要鸿蒙原生桥，改消息字段时同步检查两端及 `tests/bridge.cjs`。

## 四、维护时重点保护什么

- **草稿与工作区**　文件按副本导入，关闭标签仍能重开。不同目录即使都有 `main.c`，也应隔离撤销、补全和构建结果。鸿蒙私有草稿为 `project.json`，网页沿用 `localStorage` 键 `doujiang.ide.v2`。版本改为 1.x 后仍要兼容旧数据。迁移前先能导出，覆盖或删除前核对影响范围。
- **固件有效性**　检查 `rev`、Worker 身份和 `firmware.rev`。改源码或配置、切目录、取消、失败或收到过期回调时，不允许把旧 HEX 当成当前结果导出或写入。显式载入的外部 HEX 保持原样，不能偷偷加入监听。
- **硬件与串口**　默认目标为 STC89C52RC，F002，8 KiB。自动选择唯一的 CH340（`1A86:7523`）。其他芯片以 `Stc.ts` 的 `CHIPS` 表和协议检查为准。串口与 ISP 互斥，握手、下载、串口助手的波特率各自独立。HEX 模式下 `00 01` 表示两个字节，具体含义由板上程序决定。
- **擦写保护**　“只检测芯片”和“验证软复位”都不能擦写。验证软复位会使芯片重启。真实烧录会覆盖程序，可能影响 EEPROM。只在用户授权、目标和备份已确认时执行，保留写入确认、型号和容量校验。擦写中保持供电和应用前台。
- **离线和许可**　界面统一称 C51。保留通用工具定位，虚拟板、教学关卡、固定屏幕指令、STM32 和 ESP32 均未纳入当前范围。补全默认在本地完成，`startEditor` 第五个参数 `provider` 默认为 `null`。接入云端前另行确认数据范围和授权。保留 GPL-3.0-or-later、`THIRD_PARTY.txt`、`licenses/` 和 `toolchain/source/`，不要混入专有 Keil 组件。

## 五、改完怎样验证

直接构建鸿蒙应用时，在 DevEco Studio 打开工程根目录，使用随仓库提供的内置页面。当前兼容 API 12、目标 API 13。版本与市场状态见[发布说明](docs/RELEASE.md)。修改前端、共享芯片定义、工具链或许可后，用 `web/build.mjs` 重新生成 `entry/src/main/resources/rawfile/` 下的 `index.html` 和 `THIRD_PARTY.txt`，一起检查差异并提交。只改打包后的 HTML 会在下次构建时丢失。

以下命令从仓库根目录运行。上次验证使用 Node.js 24 和 Python 3.12。新环境先按锁文件安装两组依赖，已有匹配依赖可复用。UI 测试需要 Python Playwright 和 Chromium，可用 `TEST_BROWSER` 指定浏览器路径。

~~~sh
npm --prefix web ci
npm --prefix tests ci
npm --prefix web run build
npm --prefix tests test
python3 scripts/check_repo.py --history
python3 tests/ui.py
python3 tests/workspace.py
python3 tests/features.py
~~~

按改动选择测试。协议与编译器看 Node 套件，目录迁移看 `tests/workspace.py`，补全、多端布局和软复位交互看 `tests/features.py`。改监听固件时，按 `docs/BUILD.md` 增跑 `tests/compile.mjs` 和 `tests/softisp.py`。改 ArkTS 或打包配置时做 `clean assembleApp`，可将产物路径传给 `scripts/check_repo.py` 核对版本和内置资源。未签名 HAP 需签名后安装，应用市场使用发布签名 APP。

## 六、优先验证的遗留项

**优先补测串口助手、最终送审包的覆盖升级和监听复位后再次免按键烧录。** 旧版独立 ISP 曾在 STC89C52RC 和 CH340 上实际烧录成功。IDE 1.0.0 交接版已通过未签名构建、离线编译、模拟串口、8052 监听测试和 17 种视口回归。1.0.1 版本号更新前的实测已通过无擦写检测、硬件自动冷启动、自动下载速率、实板烧录与再次启动。折叠设备与 Keil 4 回导也仍待核对。[真机检查表](docs/CHECK.md)

此前首次启用软复位时，板上尚未写入监听固件，出现“未收到软复位应答”和“未等到 STC 应答”。这次超时不足以判定协议故障。按 `docs/CHECK.md` 排查，保留每个阶段的实际结果。

1. 手动模式只检测，握手与下载可先用 2400。记录芯片 ID、引导版本、晶振和 6T／12T。软复位实验仅适用于支持的 F002 旧协议配置。
2. 确认板上程序可覆盖，选择匹配时钟，编译到出现“含软复位”。首次写入按提示重启单片机一次，保持 CH340 连接。普通固件不会响应监听指令。
3. 新程序运行后再选“已有监听”，执行无擦写验证。区分监听标记 `A5 5A` 与有效 STC 握手帧。旧监听可能只有握手帧。串口、定时器 2 或中断冲突时退回手动模式。
4. 验证通过后，在获准的测试板上确认第二次写入能否免按键完成。记录失败阶段、时钟、波特率和提示。模拟器无法覆盖真实 USB 时序与 STC 引导程序。

## 七、提交与交付

按独立改动分别提交，写清原因、影响和验证方式。提交前检查 `git diff --cached`，排除用户草稿、签名文件、密钥、凭据、本机路径和无关改动。发布时同步应用版本、两级 `oh-package.json5`、前端清单及锁文件、关于窗口、许可标题、内置资源、测试记录和变更日志。上传市场、公开仓库、推送远端或更换签名需有相应授权。

与维护者用简体中文沟通。完成时交代改了什么、提交号、通过哪些验证、还有哪些没测，以及最短的复现或验收步骤。用户只问原因时先解释，不把问题自动当成改版要求。

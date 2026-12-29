# 豆浆IDE 版本记录

项目从独立的豆浆ISP 演进而来。新版本从 **1.0.0** 起算。原 2.x 是早期开发编号，保留在 `archive/` 下，便于对照旧设备、草稿和测试记录。

## 未发布 · 1.0.1 开发预览（分支 `misaka11132/dev-1.0.1`）

以下内容位于独立开发分支 [`misaka11132/dev-1.0.1`](https://github.com/misaka11132/DouJiangIDE/tree/misaka11132/dev-1.0.1)（当前 `beta.1` 阶段，HEAD `3c21d4c`，[源码 ZIP](https://github.com/misaka11132/DouJiangIDE/archive/refs/heads/misaka11132/dev-1.0.1.zip)），**尚未合并至 `main`，也未打发布标签或正式发布**。已通过离线自动化与模拟验证，HarmonyOS 原生无签名 HAP 构建、真机与覆盖升级验证仍待完成。详见[开发路线图](https://github.com/misaka11132/DouJiangIDE/blob/misaka11132/dev-1.0.1/docs/ROADMAP.md)、[发布核对说明](https://github.com/misaka11132/DouJiangIDE/blob/misaka11132/dev-1.0.1/docs/RELEASE.md)、[构建说明](https://github.com/misaka11132/DouJiangIDE/blob/misaka11132/dev-1.0.1/docs/BUILD.md)与[验收清单](https://github.com/misaka11132/DouJiangIDE/blob/misaka11132/dev-1.0.1/docs/CHECK.md)。

- **`dev.1` · 工程配置对齐与版本自动注入**：开发分支包名对齐已上架工程 `com.doujiang.ide` 与已核实基线版本码 `10000`（正式升级版本码以发布前应用市场核对为准），`web/build.mjs` 自动读取 `AppScope/app.json5` 注入关于窗口版本，新增脱敏发布核对说明。
- **`dev.2` · 编辑器选区与 ISP 配置持久化**：修复鼠标精确选区（含 `detail === 0` 字符级拖选），补齐右键剪贴板菜单、查找替换、光标与滚动记忆、中文输入法防护及 ISP 配置跨项目/重启持久化（不持久化写入确认态或残留 HEX）。
- **`dev.3` · 大型多级工作区与多工程隔离**：支持多级目录懒加载树、文件/目录增删改移复制、工作区文件名/内容搜索、最近工作区记忆、未保存脏标记，以及自动/手动工程范围指定与防误烧隔离。
- **`dev.4` · 多格式编辑、安全 ZIP 与系统互通**：支持 `TXT`/`JSON`/`ASM` 编辑、纯 DOM 安全 Markdown 预览（无 `innerHTML`）、带路径穿越/符号链接/解压上限校验的 ZIP 预览与往返、UTF-8/GBK 保护及鸿蒙打开/分享桥接。
- **`dev.5` · C51 兼容与头文件增强**：增强 `reg52.h`/`intrins.h`/`absacc.h` 兼容头，支持多行与并列 `sbit`/`sfr`/`sfr16`、多行 `interrupt`/`using`、`_at_` 绝对地址定位、关键字冲突与非 small/内联汇编边界报错及链接器 `unitN` 原文件名映射。
- **`dev.6` · 全离线中文诊断与快速修复**：将预处理器、编译器、汇编器与链接器报错映射为中文说明（保留英文原文），提供后台静态检查 Worker、编辑器波浪线、问题面板筛选/导航/复制与可单步撤销的快速修复。
- **`dev.7` · 智能烧录与安全确认**：默认「智能推荐」分层烧录、DTR/RTS 冷启动安全确认门控、分阶段速率协商与有限降级、芯片参数记忆及「编译并烧录」闭环（硬件与引导时序待真机验收）。
- **`dev.8` · 串口终端增强与本地历史快照**：串口增加常用指令收藏、暂停显示且计数保持、UTF-8 日志导出、参数记忆与多场景停发保护；新增按工程/文件隔离的本地历史快照（差异预览、恢复前自动备份、配额保护与异常退出草稿恢复）。
- **`beta.1` · 综合修复与构建脚本**：修复编辑后过期编译诊断残留、切工程过期日志混入、子目录复制/移动遗漏编码与资源元数据、同名工作区恢复未清状态、前导块注释行补分号偏移及原生桥接冷启动确认兜底；新增可复用无签名 HAP 构建脚本 [`scripts/build_hap.sh`](https://github.com/misaka11132/DouJiangIDE/blob/misaka11132/dev-1.0.1/scripts/build_hap.sh)。
- **测试范围与缺口**：已通过离线 Node 套件（`run.cjs` 56、`bridge.cjs` 8、`compile.mjs`、`serial.mjs`、`dev4`–`dev6`、`dev7.cjs` 12、`dev8.mjs` 8）、`beta.1` 量化压力回归、Playwright 离线浏览器测试与 `uCsim s51` 8052 模拟（详见[开发分支回归记录](https://github.com/misaka11132/DouJiangIDE/blob/misaka11132/dev-1.0.1/tests/RESULTS.txt)）。**待验**：HarmonyOS SDK 无签名 `assembleHap` 构建、`.md` UTD 系统打开方式、CH340/STC89 实机烧录与免按键复位、串口高频实测、折叠屏多端适配、覆盖升级与 Keil 4 实机回导。

## 1.0.0 · 2026-12-28

基于 `archive/ide-2.1.0`。显示版本改为 1.0.0，鸿蒙内部版本码由 20100 增至 20101。`main` 与 `v1.0.0` 标签保留历史归档包名 `com.doujiang.stcisp` 与版本码 `20101`；已上架鸿蒙应用市场的 `1.0.0` 使用正式包名 `com.doujiang.ide`（开发分支已对齐其 `10000` 基线）。

- 同步应用、模块、前端依赖清单、关于窗口和随包网页。保留原有开源许可和编译器对应源码。
- 新增仓库历史及版本校验脚本。已复测离线编译、工作区迁移、串口与 ISP 模拟、编辑器和 17 种视口。见[测试记录](tests/RESULTS.txt)。
- 当时构建产物为未签名 HAP 和 APP；真实设备的 USB、烧录、免按键复位和 Keil 4 回导仍需按[检查表](docs/CHECK.md)复测。

## 开发快照

下表按开发先后排列。每个标签的工程文件与对应压缩包逐一核对过。对照旧工程时优先使用这些标签。

| Git 标签 | 工程文件数 | 可以找回的内容 |
| --- | ---: | --- |
| `archive/isp-initial` | 27 | 最早留存的豆浆烧录，支持 Intel HEX 校验、CH340 通信、芯片检测与写入 |
| `archive/isp-store` | 30 | 分层图标和启动图，调整 SDK 构建配置 |
| `archive/isp-renamed` | 30 | 改为豆浆ISP，主页标题跟随应用名称资源 |
| `demo` | 30 | 独立 ISP 工程，沿用原 1.0.1、10001。与上一份只有说明文件的入口不同 |
| `archive/ide-2.0.0` | 107 | C51 编辑、Keil 工程导入、离线 SDCC 编译、HEX 导出、ISP、通用串口 |
| `archive/ide-2.0.1` | 111 | 多目录、可关闭标签、草稿迁移、可选软复位监听 |
| `archive/ide-2.1.0` | 113 | 本地 Tab 补全、主题、分栏折叠、统一导出、选择和删除记录、多端布局、首次写入与监听验证 |

## 历史是怎样恢复的

此前没有留存原始 Git 日志。2026-12-28 整理时，从 8 份压缩包中提取了 7 份不同的工程目录。早期两个 ISP 包内工程完全相同，共用第一份快照。保留全部工程源码、测试、文档、工具链与授权文件。外层上架材料、课程工程、签名和安装包没有放入源码历史。

- **归档** 表示按相邻快照的文件差异分组提交。同一文件在两次快照之间没有保留下来的编辑，无法还原。分组顺序不能用来推断实际开发顺序。
- **重放** 表示在上一版副本中应用留存的改动脚本或格式化步骤。包括监听协议、窗口适配、菜单和部分控制器修改。脚本覆盖的文件以最后留存工程为准。
- **版本、仓库、校验、测试和文档** 是本次整理产生的改动。提交者与时间记录此次整理过程。中间的分组提交可能尚未同步所有依赖和内置网页。请使用标签构建完整阶段。

[历史清单](docs/history.json)记录每个旧标签的提交、源包 SHA-256 和工程摘要。摘要按相对路径排序，每行由文件 SHA-256、两个空格、相对路径和 LF 组成，再对全部行计算 SHA-256。使用 `python3 scripts/check_repo.py --history` 可离线校验。

## 常用 Git 操作

查看演进、比较版本和追踪某个文件的修改。

~~~sh
git log --graph --oneline --decorate --all
git diff --stat demo v1.0.0
git diff archive/ide-2.1.0 v1.0.0 -- AppScope/app.json5 web/app.js
git log --follow -p -- entry/src/main/ets/isp/Stc.ts
~~~

把独立 ISP 导出为只有源码的 ZIP。历史说明中提到的商店资料位于当年的分发包里。

~~~sh
git archive --format=zip --prefix=DouISP/ -o ../DouISP-demo.zip demo
~~~

## 以后如何记录一次改动

修改会保留在工作区，执行 `git commit` 后才进入历史。每完成一项功能或修复，先按[构建文档](docs/BUILD.md)重建受影响的网页并测试，再查看差异。用 `git add -p` 分批选取现有文件的改动。新文件和重新生成的网页可用 `git add` 逐个指定路径。确认暂存内容不含本机路径、密钥、签名配置或私人草稿。

~~~sh
git status --short
git diff
git add -p
git diff --cached --stat
git commit
~~~

发布下一版时同步修改版本名，继续递增内部版本码，更新测试记录和本页，再为通过验证的提交添加新标签。保留 `demo` 和已有标签的指向，方便以后复查。

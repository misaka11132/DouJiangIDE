# 豆浆IDE 发布与上架脱敏核对说明

本说明用于指导正式构建、版本号同步与应用市场提审前自查，**不含任何证书、密钥、签名指纹、开发者个人联系方式、本机路径或私有包信息**。

> 相关文档：[项目说明](../README.md) · [构建与测试](BUILD.md) · [真机检查](CHECK.md) · [本地数据](DATA.md) · [开发路线图](ROADMAP.md)

## 一、包名与版本码核对原则

- **在架基线**　已核实应用市场的 `com.doujiang.ide` 为 `1.0.0`，`versionCode` 为 `10000`。后台另列的「构建版本」为 `1`，与应用版本码分开记录。
- **1.0.1 送审**　`AppScope/app.json5` 沿用同一包名，`versionName` 为 `1.0.1`，`versionCode` 为 `10001`。维护者确认已完成构建并提交华为应用市场审核，审核结果尚未确认。本次仓库校验覆盖源码配置和内置资源，送审实包未经本次校验。
- **保留历史快照**：不修改既有 `archive/*`、`demo`、`v1.0.0` 标签及历史快照。旧历史调试包曾使用 `com.doujiang.stcisp`（`20101`），与当前正式包名不同。
- **跨包名数据迁移**：不同 `bundleName` 的鸿蒙应用拥有独立私有沙盒目录，无法直接互相读取 `project.json`。从旧包名迁移到 `com.doujiang.ide` 前，须先在旧版执行「导出 -> 工作区备份 ZIP」，再在新版通过「打开」导入还原。

## 二、版本同步与自动注入步骤

正式切版（`rc` / 正式发布）时按顺序同步以下位置：

1. 更新 `AppScope/app.json5` 中的 `versionName` 与经 AGC 核实后的递增 `versionCode`。
2. 同步根目录 `oh-package.json5`、`entry/oh-package.json5`、`web/package.json`、`web/package-lock.json`（含 `packages[""].version`）与 `THIRD_PARTY.txt` 中的显示版本号。
3. 运行 `npm --prefix web run build`：构建脚本 `web/build.mjs` 自动读取 `AppScope/app.json5` 的 `versionName` 并以 `__APP_VERSION__` 注入 `web/app.js` 关于窗口，同时重新生成 `entry/src/main/resources/rawfile/index.html` 与 `THIRD_PARTY.txt`。
4. 运行离线校验与回归测试：
   ~~~sh
   python3 scripts/check_repo.py --history
   npm --prefix tests test
   python3 tests/ui.py
   python3 tests/workspace.py
   python3 tests/features.py
   ~~~
5. 使用本地发布签名构建正式包后，将产物传给校验脚本核对包名、版本与内置资源（签名另行校验）：
   ~~~sh
   python3 scripts/check_repo.py path/to/output.app path/to/output.hap
   ~~~

## 三、应用市场提审前脱敏核对项

- **基本信息**：应用名称 `豆浆IDE`，包名 `com.doujiang.ide`，定位为离线 C51 源码编辑、MCS-51 编译、STC89 ISP 烧录与 CH340 串口调试工具；支持设备以 `entry/src/main/module.json5` 的 `deviceTypes`（`tablet`、`phone`、`2in1`）与真机实测结果为准。
- **权限与网络声明**：当前模块无网络访问权限、无账号登录、无广告与统计 SDK、无云端 AI 或代码上传逻辑；仅在用户主动触发时通过系统选择器访问文件，并通过系统 USB 授权连接单个 CH340（`1A86:7523`）。
- **隐私与本地数据**：依据 [本地数据说明](DATA.md) 如实填写隐私声明并补齐维护者实际主体、联系方式与生效日期（该信息仅在发布后台填写，不提交至公开代码仓库）。
- **开源许可合规**：原创源码采用 `GPL-3.0-or-later`，随包内置 `THIRD_PARTY.txt` 与对应依赖许可；发布页面或说明中须标明同版本源码及 `toolchain/source/` 的获取方式。
- **审核与真机验收**：提审前按 [真机检查表](CHECK.md) 在真实鸿蒙设备上核对离线编辑编译、导出、CH340 识别、无擦写检测与烧录确认流程；审核备注应说明无硬件连接时亦可离线体验编辑、F7 编译与 HEX/ZIP 导出，USB 烧录需外接 CH340 与目标单片机。

## 四、仓库提交安全检查

提交或归档源码前执行 `git status` 与 `git diff --cached`，确认不包含以下内容：

- `build-profile.json5` 中的 `signingConfigs` 真实签名配置、密码或证书路径；
- `*.p12`、`*.cer`、`*.p7b`、`*.jks`、`*.keystore`、`*.hap`、`*.app`；
- `.hvigor/`、`.idea/`、`entry/.preview/`、`build/`、`node_modules/`、`oh_modules/` 等构建与 IDE 缓存；
- 个人本地绝对路径、私有草稿或未脱敏的测试工程。

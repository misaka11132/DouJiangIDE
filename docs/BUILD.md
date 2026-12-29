# 构建与验证

## 快速构建

DevEco Studio 直接打开上一级工程目录。界面和编译器预先打包在 entry/src/main/resources/rawfile/index.html。构建 HAP 不需运行下面的工具链重建步骤。用自己的调试签名在测试设备上运行。上传应用市场前另行构建发布签名的 APP。

用户已在版本号更新前完成 HAP 构建，未提供该次构建的哈希值或警告明细。请在 DevEco Studio 重新构建，用 `python3 scripts/check_repo.py path/to/output.hap` 核对新包为 `com.doujiang.ide`、`1.0.1`、`10001`。

此前的 Linux 命令行验证使用 HarmonyOS SDK 5.0.1.106 Beta3，目标 API 13，兼容 API 12。示例命令在已经配好 SDK、Node、Java 和 Hvigor 的环境运行。`SDKROOT` 指向本机 HarmonyOS 命令行工具根目录。

~~~sh
node "$SDKROOT/hvigor/hvigor/bin/hvigor.js" --mode project -p product=default -p buildMode=release clean assembleApp --no-daemon
~~~

也可直接调用仓库内可复用的无签名 HAP 构建脚本（默认自动探测 `$HOME/.local/opt/` 下的隔离 JDK 与 `command-line-tools`，将产物输出至仓库外 `../doujiangide-hap-out` 并自动执行 `scripts/check_repo.py` 校验）：

~~~sh
./scripts/build_hap.sh --check
./scripts/build_hap.sh --cli /path/to/commandline-tools --release
~~~

官方 `Command Line Tools`（`>= 26.0.0` 推荐 JDK 21，`< 26.0.0` 推荐 JDK 17）须在浏览器登录华为开发者帐号后从 `https://developer.huawei.com/consumer/cn/download/command-line-tools-for-hmos` 下载并核对页面完整性校验值；官方指引见 `https://developer.huawei.com/consumer/cn/doc/HarmonyOS-Guides/ide-command-line-building-app/`。

## 前端与工具链

更新版本时同步调整 `AppScope/app.json5` 的 `versionName` 与核实后的递增 `versionCode`、两级 `oh-package.json5`、`web/package.json`、`web/package-lock.json` 和 `THIRD_PARTY.txt`。`web/build.mjs` 在打包时自动读取 `AppScope/app.json5` 的 `versionName` 并注入 `web/app.js` 关于窗口；调整版本或前端代码后须重新执行 `npm --prefix web run build` 并提交 `rawfile/` 产物。上架与发布核对见 [发布说明](RELEASE.md)。

架构从上到下为 CodeMirror 编辑器、C51 适配层、SDCC WebAssembly 工具、Intel HEX 校验，以及 ArkTS 的 CH340 和 STC89 协议。前端和原生层共用 Hex.ts 与 Stc.ts 中的配置。工程源代码传给独立 Worker，构建阶段不接收来自工程的任意命令。读写文档通过系统文件选择器，原生层再次校验 HEX 并显示覆盖确认框。

修改 web 目录、芯片定义或工具链以后，在工程根目录执行以下命令。依赖锁文件来自 npm，首次获取依赖需要网络或已有缓存。网页用 esbuild 打包，生成文件已纳入工程。

~~~sh
cd web
npm ci
npm run build
cd ..
~~~

toolchain/bin 的四个文件由 Emscripten 3.1.69 生成，各自内嵌 Wasm。上游 SDCC 4.2.0+dfsg 源码、Debian 规则包和对应 sdcc-libraries 4.2.0+dfsg-1 分发包都在 toolchain/source。重建脚本不依赖任何私有补丁。使用 Linux、Bash、GNU make、gcc/g++、Python 3、m4、Flex 2.6.4、Bison 3.8.2、Boost 1.83、LLVM/Clang 19、Binaryen 120、Emscripten 3.1.69 和可用的 Node/Acorn。已在 Debian 工具环境执行过一次独立重建。

~~~sh
# BOOST_ROOT 目录下应有 boost/。可以换成实际 Boost 头文件根目录。
BOOST_ROOT=/usr/include bash toolchain/build.sh
bash toolchain/restore-sdk.sh
node web/build.mjs
~~~

build.sh 只选 mcs51，按 wasm32 修正配置头中的 long 宽度，关闭宿主回溯和资源限制探测。单独构建 sdcpp 所需的 libiberty 对象，未链接系统的宿主二进制。restore-sdk.sh 从随附的 Debian 包提取 small 模型及标准头。上游运行库源码位于 orig.tar.xz 内的 device/lib，打包规则位于 debian.tar.xz。reg51.h、reg52.h、intrins.h 和 absacc.h 是工程自带的兼容头。若替换工具或依赖，亦请同步更新许可与对应源码。

## 回归测试

Node 测试使用 TypeScript 5.6.3。先安装 web 和 tests 两组依赖，串口测试也会加载 web 下的模块。此次用 Node.js 24 和 Python 3.12 复测。UI 测试额外使用 Python Playwright 与本机 Chromium，浏览器上下文设为离线。未设置 TEST_BROWSER 时使用 Playwright 的默认 Chromium。默认使用测试时临时创建的小工程。也可把自己的 Keil 点灯 ZIP 路径作为 ui.py 的第一个参数。

~~~sh
npm --prefix web ci
npm --prefix tests ci
npm --prefix web run build
npm --prefix tests test
node tests/beta1.mjs
python3 tests/ui.py
python3 tests/workspace.py
python3 tests/features.py
python3 tests/menus.py
python3 tests/selection.py
python3 tests/dev4.py
python3 tests/dev6.py
python3 tests/dev7.py
python3 tests/dev8.py
python3 tests/beta1.py
~~~

如已安装 uCsim 的 s51，可额外模拟验证 11.0592 MHz、12T 的点灯固件。下面的 HEX 输出仅供测试。

~~~sh
node tests/compile.mjs "" standard.hex soft.hex
python3 tests/softisp.py soft.hex
~~~

- run.cjs 覆盖 Intel HEX 解析、扇区边界、异常包、握手、取消、不同芯片容量与串口寄存器。
- bridge.cjs 使用真实页面控制器逻辑替换外部设备及系统对象，检查取消确认、USB 互斥、草稿读写、收发与离开前台。
- compile.mjs 执行完整工具链，检查位操作、旋转、空操作、中断、多文件、头文件、标准整数、链接库与编译错误。可选参数依次为 GBK 编码的点灯 C 文件、普通 HEX 输出路径和带监听的 HEX 输出路径。
- serial.mjs 检查原始字节、编解码、换行和输入校验。
- ui.py 验证编辑器、导入导出、F7、错误定位、草稿恢复、布局、模拟 USB 桥接以及断网运行。
- workspace.py 验证旧版草稿迁移、关闭与重开标签、同名 main.c 隔离、嵌套头文件、整个工作区 ZIP 往返、外部 HEX 保护、冲突拦截及减弱动效偏好。
- features.py 覆盖真实键鼠输入、Tab 插入及撤销、离线编译、工程符号隔离、主题与布局持久化、长目录的关闭按钮、记录复制删除、模拟软复位状态和 17 种视口。
- menus.py 与 selection.py 覆盖主题下拉、键盘焦点、触控长按、旋转时的活动标签，以及缩放和滚动后的拖选、引用高亮与剪贴板。
- dev4.py、dev6.py、dev7.py、dev8.py 分别检查文档与 ZIP、诊断、ISP、串口与草稿。beta1.mjs 和 beta1.py 覆盖大型工作区及跨功能回归。
- softisp.py 将实际编译产物放入 8052 模拟器，检查普通数据、指令截断、错字节、完整指令和噪声后的重试。通用模拟器可以检查新应答字节与寄存器写入，无法模拟 STC 专有 ROM 的复位流程。

历次离线回归见[测试记录](../tests/RESULTS.txt)。[本轮真机复验](CHECK.md)仅覆盖实测环境，C7 串口助手和覆盖升级仍待验证。

## 核对版本和仓库

用 Python 3 标准库即可检查版本号、资源标识和 SDCC 源码包。Windows 可以将 `python3` 换成 `py -3`。带 `--history` 时需在完整克隆中运行，Git 会逐个读出历史标签并比对归档。普通源码导出包没有 `.git`，可以省略此选项。

~~~sh
python3 scripts/check_repo.py
python3 scripts/check_repo.py --history
~~~

需要核对本机构建产物时，把一个或多个 HAP、APP 文件路径附在命令末尾。脚本会比对包名、两个版本字段、内置网页及许可文件。签名与真机安装另行检查。

SDK 可能提示文件夹选择能力未覆盖全部设备。应用在运行时检查相应系统能力。若设备没有此能力或不能读取所选目录，使用 ZIP 导入。未配置签名时构建仅产生未签名包。

## 补全扩展

web/completion.js 的 createCompletions 使用当前编译目录内的 C 源码与头文件，按文件内容缓存。函数和宏采用规则提取。模板由用户明确接受才会写入编辑器。

web/editor.js 的 startEditor 第五个参数可传入异步函数 provider({prefix, suffix, signal})，默认值为 null。显式打开补全时将传入光标前最多 2048 个字符、光标后最多 768 个字符和取消信号。返回 string 或 null。超过 4096 个字符、异常或已取消的结果会丢弃。可先用本地固定字符串测试，再更换为设备端的代码填空模型。上层应限制耗时，异步推理放入独立 Worker 或原生模块。

此版本没有集成模型、API 密钥、网络请求或网络访问权限。若后续计划接云服务，需另行实现传输、授权、数据最小化和密钥管理，更新应用声明并让用户明确选择。不要把服务密钥写进 HAP。

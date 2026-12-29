# 豆浆IDE · C51

在鸿蒙手机、平板和适配的电脑窗口中编辑 C51 源码，离线编译为 Intel HEX，通过 CH340 烧录或收发串口数据。

> **1.0.1 开发预览已在分支 [`misaka11132/dev-1.0.1`](https://github.com/misaka11132/DouJiangIDE/tree/misaka11132/dev-1.0.1) 更新至 `beta.1`（尚未合并至 `main`，非正式发布）**
>
> [1.0.1 分支源码](https://github.com/misaka11132/DouJiangIDE/tree/misaka11132/dev-1.0.1) · [1.0.1 源码 ZIP](https://github.com/misaka11132/DouJiangIDE/archive/refs/heads/misaka11132/dev-1.0.1.zip) · [开发路线图](https://github.com/misaka11132/DouJiangIDE/blob/misaka11132/dev-1.0.1/docs/ROADMAP.md) · [构建说明](https://github.com/misaka11132/DouJiangIDE/blob/misaka11132/dev-1.0.1/docs/BUILD.md) · [HAP 构建脚本](https://github.com/misaka11132/DouJiangIDE/blob/misaka11132/dev-1.0.1/scripts/build_hap.sh) · [验收清单](https://github.com/misaka11132/DouJiangIDE/blob/misaka11132/dev-1.0.1/docs/CHECK.md) · [回归记录](https://github.com/misaka11132/DouJiangIDE/blob/misaka11132/dev-1.0.1/tests/RESULTS.txt) · [发布核对](https://github.com/misaka11132/DouJiangIDE/blob/misaka11132/dev-1.0.1/docs/RELEASE.md)

| 状态 | 版本 / 分支 | 包名与版本码 | 说明 |
| --- | --- | --- | --- |
| **已上架** | 鸿蒙应用市场 `1.0.0` | `com.doujiang.ide`（基线 `10000`） | 正式上架版本。跨包名迁移数据请先导出工作区备份 ZIP。 |
| **当前默认分支** | `main` / 标签 [`v1.0.0`](https://github.com/misaka11132/DouJiangIDE/tree/v1.0.0) | `com.doujiang.stcisp` / `20101` | `1.0.0` 历史归档源码，保留历史标签、构建配置与离线页面，不混入未验收开发代码。 |
| **开发预览（未发布）** | [`misaka11132/dev-1.0.1`](https://github.com/misaka11132/DouJiangIDE/tree/misaka11132/dev-1.0.1) | `com.doujiang.ide`（基线 `10000`） | 已完成 `dev.1`–`dev.8` 与 `beta.1` 离线综合验收；正式升级版本码以发布前应用市场核对为准。 |

### 1.0.1 开发预览主要改进

- **工程与编辑体验**（`dev.1`–`dev.3`）：对齐正式包名并自动注入版本号，补充脱敏[发布核对说明](https://github.com/misaka11132/DouJiangIDE/blob/misaka11132/dev-1.0.1/docs/RELEASE.md)；修复鼠标精确选区，完善右键剪贴板、查找替换、光标滚动记忆与 ISP 配置跨项目持久化；支持多级目录懒加载、文件增删改移复制、工作区搜索与多工程严格隔离。
- **多格式、安全 ZIP 与 C51 兼容**（`dev.4`–`dev.5`）：支持 `TXT`/`JSON`/`ASM` 编辑、纯 DOM 安全 Markdown 预览、带路径穿越与解压上限校验的 ZIP 预览往返、鸿蒙打开/分享桥接；增强 `reg52.h`/`intrins.h`/`absacc.h` 兼容头、多行 `sbit`/`sfr`/`interrupt`/`using`、`_at_` 地址定位及链接器 `unitN` 原文件名映射。
- **离线中文诊断与快速修复**（`dev.6`）：将预处理器/编译器/汇编器/链接器报错映射为中文说明（保留英文原文），提供后台静态检查 Worker、编辑器波浪线与问题面板、以及可单步撤销的快速修复。
- **智能烧录、串口增强与本地历史**（`dev.7`–`dev.8`）：默认「智能推荐」分层烧录、DTR/RTS 冷启动安全确认门控与分阶段速率协商；串口终端增加常用指令、暂停显示计数保持与日志导出；新增按工程/文件隔离的本地历史快照、差异预览、配额保护与异常退出草稿恢复。
- **`beta.1` 缺陷修复与构建脚本**：即时清除过期编译诊断、隔离过期编译日志、保留目录复制/移动编码元数据、修复带前导块注释行的补分号位置、原生桥接补充冷启动确认兜底，并新增可复用的 [`scripts/build_hap.sh`](https://github.com/misaka11132/DouJiangIDE/blob/misaka11132/dev-1.0.1/scripts/build_hap.sh) 无签名 HAP 构建脚本。

**测试范围与待验项**：`1.0.1` 分支已通过离线 Node 套件（协议、桥接、编译、串口与 `dev4`–`dev8`）、`beta.1` 量化压力回归、Playwright 离线浏览器测试与 `uCsim s51` 8052 监听模拟（详见[开发分支回归记录](https://github.com/misaka11132/DouJiangIDE/blob/misaka11132/dev-1.0.1/tests/RESULTS.txt)）。**尚未正式发布**：HarmonyOS SDK 无签名 `assembleHap` 构建、真实 CH340/STC89 硬件烧录与免按键复位、串口高频实测、折叠屏多端适配、覆盖升级与 Keil 4 实机回导仍待验收（详见[开发分支验收清单](https://github.com/misaka11132/DouJiangIDE/blob/misaka11132/dev-1.0.1/docs/CHECK.md)）。

---

**本分支（`main` · `v1.0.0` 归档源码）文档**：[维护交接](AGENTS.md) · [版本历史](CHANGELOG.md) · [构建与测试](docs/BUILD.md) · [真机检查](docs/CHECK.md) · [本地数据](docs/DATA.md) · [回归记录](tests/RESULTS.txt)

**直接试用**　用桌面浏览器打开 [内置离线页面](entry/src/main/resources/rawfile/index.html)（`main` 的 `1.0.0` 归档版本），按 F7 编译示例。想试用 `1.0.1` 开发预览，请下载 [1.0.1 源码 ZIP](https://github.com/misaka11132/DouJiangIDE/archive/refs/heads/misaka11132/dev-1.0.1.zip) 后用浏览器打开包内 `entry/src/main/resources/rawfile/index.html`。USB 功能需使用鸿蒙应用。

**打开工程**　用 DevEco Studio 打开仓库根目录。离线页面与编译器已包含在工程中。用自己的签名运行，先按检查表做无擦写检测。

**版本与历史**　`main` 从豆浆ISP 的 `demo` 延续到豆浆IDE `v1.0.0` 历史归档（`com.doujiang.stcisp` / `20101`）；已上架的鸿蒙应用 `1.0.0` 使用包名 `com.doujiang.ide`；`1.0.1` 开发预览在独立分支 [`misaka11132/dev-1.0.1`](https://github.com/misaka11132/DouJiangIDE/tree/misaka11132/dev-1.0.1) 推进。历史按留存源码和修改脚本重建，详见[版本记录](CHANGELOG.md)。

在仓库根目录执行以下命令可查看提交，并把独立的 ISP 工程检出到相邻目录，当前 IDE 工程保持不变。

~~~sh
git log --oneline --decorate --graph --all
git worktree add --detach ../DouISP-demo demo
~~~

![编辑器与本地编译结果，来自离线网页版](docs/editor.png)

> 以下操作说明对应当前 `main` 分支（`v1.0.0` 归档快照）。`1.0.1` 最新功能与真机验收说明请查阅 [`misaka11132/dev-1.0.1` 的 README](https://github.com/misaka11132/DouJiangIDE/blob/misaka11132/dev-1.0.1/README.md) 与[验收清单](https://github.com/misaka11132/DouJiangIDE/blob/misaka11132/dev-1.0.1/docs/CHECK.md)。

## 从开发版迁移

先在旧版导出工程 ZIP 留底。相同包名且同签名安装时，可以读取 2.0.0 单工程草稿和 2.0.1 多目录草稿，升级后整份工作区按新格式保存。跨包名（例如从历史 `com.doujiang.stcisp` 迁移至已上架的 `com.doujiang.ide`）应用沙盒相互独立，请通过工作区备份 ZIP 导入迁移。回退前请先导出。网页版更换文件名或位置后，浏览器可能会分配新的本地存储，用 ZIP 迁移最稳妥。

## 第一次使用

1. 先核对实物型号。默认目标为 STC89C52RC。初始 main.c 将 P2.0 拉低。若 LED 低电平有效且接在 P2.0，运行后第一盏灯亮。
2. 点「编译」或按 F7。构建成功后可导出 main.hex。改动源码、语法模式或目标型号后要重新编译。点输出里的源文件错误可跳到对应行。
3. 鸿蒙版中只接一块 CH340，关闭占用它的其他应用。首次保留握手和下载均为 2400，点「只检测芯片」并允许 USB 访问。看到提示后重启单片机电源，保持 USB 串口供电。检测不会擦写。
4. 确认芯片和固件匹配，备份原有程序和数据。点「烧录」并确认，再按提示给单片机重新上电。擦写开始后保持前台，不能拔线。烧录会覆盖程序，EEPROM 也可能随芯片选项被清除。完成提示基于协议应答，实际功能要看板上运行结果。
5. 也可以「载入 HEX」直接使用其他编译器的固件。开始烧录前请看程序文件名和有效数据大小。

单文件网页位于 entry/src/main/resources/rawfile/index.html，编译器、编辑器和许可证都在文件内。用允许本地 JavaScript、WebAssembly 和 Blob Worker 的浏览器打开。若文件管理器只做预览，请换用浏览器。独立网页可编辑、编译、导出，USB 由鸿蒙版提供。部分浏览器会限制本地文件下载或草稿存储，请及时导出 ZIP。

## 标签和工作区

- 点标签右边的 ×、鼠标中键或 Ctrl+W 关闭标签。关闭后文件和草稿还在，随时从左侧重开。浏览器可能会优先处理 Ctrl+W，网页版建议点 ×。文件夹右边的 × 用来移出整个目录，有二次确认。
- 左栏「添加文件夹」可以重复使用，也可一次选中多个实验的上级目录。若设备不支持系统目录选择，请把目录压成 ZIP，通过「打开」导入。导入的是本地副本，源目录不会被改写。
- 展开目录，点文件名或标签切换当前编译目录。多个 main.c 会标出所属目录。每个目录有独立的源码、目标型号、语法、编码和软复位设置。切换根目录会清掉前一个待烧录文件。导入同名目录时会添加数字后缀。
- 直接选择文件夹会导入其中的 .c 和 .h。程序用 .uvproj 所在位置和分散在不同子目录的 main.c 或常见 main 函数识别独立实验，保留每个实验内的子目录和相对头文件路径。如果分组不符合预期，请分次选择每个实验的根目录。每个编译目录需有且仅有一个入口。
- ZIP 含 .uvproj 时按每个目录的首个目标导入 C 文件及头文件。ZIP 中原有 HEX 不参与编译。也可打开单个或多个 .c 和 .h，再选并入当前目录或新增目录。支持 UTF-8 和常见 GBK 中文源码。
- 工作区上限为 32 个根目录、192 个源码和头文件、约 120 万字符。每个编译目录最多 16 个 C 文件，合计不超过 48 个文件。一次导入最多 2 MiB。大资料包请只选择需要的源码目录。仅打开可信来源的文件。
- Ctrl+S 保存整个工作区的本地草稿，Ctrl+F 查找，Ctrl+O 打开，F7 编译当前目录。Ctrl+Shift+S 打开顶部导出菜单，可导出当前源文件、HEX、纯源码 ZIP、Keil 4 工程或工作区备份。Keil 4 工程包含源码、简化的 .uvproj 和仍有效的本次编译 HEX。外部 HEX 单独导出。工作区备份包含各目录的源码与 .uvproj，不包含布局、设备设置或固件。ZIP 重新导入后需复核目标型号、时钟和编译设置。
- 不执行外部工程命令。导出无法保留原工程的所有目标、宏、调试器、汇编和链接配置。未在 Keil 4 实机验证回导。
- 文件夹展开、标签切换、侧栏进出和编译按钮带轻量动效。浏览器或系统传递减少动态效果偏好时关闭这些动画。

## 编辑与布局

- 在函数体中另起一行输入 del，按 Tab 接受首选项。方向键切换，Ctrl+空格主动打开候选。当前文件、同一编译目录的声明和常见 C51 片段优先。查看候选来源，按需补上头文件、前向声明和实参。函数识别采用词法规则，无法完整解析宏、条件编译和复杂类型。
- 如果目录里没有同名函数，选 delay_10us 或 delay_ms 可一次插入函数定义与调用，Ctrl+Z 同时撤销两处。默认参数仅作示例。软件空循环的延时受时钟、指令周期和编译优化影响，不能直接用来保证精确时序。输入 main、while、func、for 等可展开常用代码，Tab 跳到下一处待填内容。触屏可用代码下方的 ƒ 和 ⇥。
- 鼠标跨行拖选后用 Ctrl+C 复制、退格删除。Ctrl+Shift+K 删除选中行，Ctrl+D 向下复制行，Ctrl+/ 切换注释。Ctrl+滚轮调整字号。输出及串口记录可拖选，Ctrl+A 选中本面板，Delete 或退格删除选中记录的整行，复制按钮在无选区时复制当前记录。点击编译错误仍可定位，拖选不跳转。单独删除串口记录不清零收发计数。
- 顶部左右两侧图标分别控制工作区与 ISP。点「编译配置」折叠，在宽屏拖动分隔线改变宽度，双击恢复。F11 或顶部专注按钮放大编辑区域，Esc 退出。编译会重新显示输出。系统或浏览器占用快捷键时可点界面按钮。
- 调色板提供薄荷白、深海青、深空蓝、暮色紫、橄榄黑、暖砂白。主题、布局和字号随草稿保存。窄屏使用侧边抽屉，展开折叠屏、旋转或调整窗口后按可用宽度切换。系统状态栏、挖孔和手势区保留避让空间。电脑、折叠和三折叠等形态需在目标设备实测。

## STC89C52RC 免手动断电烧录（实验功能）

默认沿用手动上电流程。软复位依赖板上正在运行的监听程序，不能唤醒未带监听的固件。单片机会复位，RAM 里的运行状态不能依赖。每次写入仍须确认。

1. 接好 CH340，关闭串口助手。右侧「ISP 烧录」选 STC89C52RC，保持「手动重新上电」，点「只检测芯片」。按提示给单片机重新上电，保持 CH340 连接。记录检测信息中的「软复位参考」，也可点「采用检测值」。没有参考时请保留手动模式。
2. 打开点灯源码。在「进入 ISP」选择匹配的晶振和 6T 或 12T 模式，确认后检查重新编译的结果。程序文件卡片应有「含软复位」。若刚载入外部 HEX，请明确点「编译」才能改为当前目录源码。首次测试建议握手和下载均用 2400。
3. 「板上程序」保持「首次写入」。确认备份完毕，点「开始烧录」并确认。出现「首次写入 · 请重新上电一次」后，只开关一次单片机电源，保持 CH340 连接。擦写开始后一直保持供电和应用前台。等完成后先核对点灯效果。
4. 成功后本次会话自动切到「已有监听」。等新程序运行后点「验证软复位」，期间不要操作电源。它会复位单片机并检测 ISP，不写程序。看到「监听与 ISP 验证通过」后，再改动代码，重新编译并确认烧录。设备端正常监听时由串口指令触发复位，无需操作电源开关或复位键。若没应答，按提示手动重上电或取消。若一直失败，切回手动模式重新编译。
5. 要撤除监听，请烧入手动模式重新编译的普通固件。关闭选项本身不会改变板上程序。外部 HEX 保持原样，加载普通 HEX 后重新烧入会覆盖监听，下次仍需手动上电。

重启 IDE 或检测到 USB 断开后，不再假设接入的芯片已有监听。若确定板上仍是含监听的固件，重新选「已有监听」即可。对旧版监听，可能只有 STC 帧，没有新的监听标记。仅收到监听应答表示固件收到了触发指令，还需核对有效 STC 帧。两者都没收到时，先核对是否真的烧入含监听的版本，再查时钟和串口。验证模式不回退到手动等待，正常烧录超时仍允许手动重上电。

适用范围为 F002 旧版协议、约 11.0592 MHz 或 12 MHz、6T 或 12T。IDE 会在擦除前核对目标和本次编译的软复位参数。切换了目录需再次核对设置。使用串口、定时器 2、串口中断、P3.0/P3.1、全局中断控制或对时序特别敏感的程序，建议使用普通模式。编译器会拦截常见冲突，不能识别所有间接访问。

启用后，编译器只在本次编译的中间代码里加入初始化和接收中断，不改用户源文件。导出的 HEX 含该功能，在 Keil 中编译未改动的源码不会带上它。固件以 2400 8N1 接收八字节指令，完整匹配后先发 A5 5A 作为诊断标记，再把 0x60 写入 ISP_CONTR，由芯片自带的 ISP 程序继续处理。固定指令没有身份认证，仅建议在可信、独占的串口连线上做实训。请勿在生产固件上启用。

参考宏晶 [STC89C51RC 系列指南第 35 页](https://stcmicro.com/datasheet/STC89C51RC-cn.pdf#page=35)的热启动复位说明和[第 170 页](https://stcmicro.com/datasheet/STC89C51RC-cn.pdf#page=170)的定时器 2 波特率公式。当前测试覆盖 8052 模拟器中的串口接收及寄存器写入，STC 实物引导程序和 USB 时序仍待验证。

## 编译器

应用内置 SDCC 4.2.0 的 MCS-51 后端、sdcpp、sdas8051、sdld 与 small 模型运行库。由 WebAssembly 在本机运行，编译源文件无需联网。每次构建使用独立 Worker 和临时文件系统。超时或失败时清除当前可烧录结果。

默认的「C51 兼容模式」处理常见的 reg51.h、reg52.h、sbit、sfr、sfr16、bit、code、data、idata、xdata、pdata、interrupt、using、reentrant、_nop_、_crol_、_cror_ 等写法。引脚定义宜写在一行，如 sbit LED1 = P2^0;。普通异或运算保持原义。在「SDCC 原生 C」模式下可直接使用 SDCC 语法。

这是一套独立工具。未打包 Keil 编译器、厂商头文件或专有库。C51 方言兼容有限，尤其是 bdata、内联汇编、特殊存储模型、启动代码、精确延时和专有库。编译通过也要在硬件上核对时序。若教师要求 Keil C51 编译结果，请以授课环境复编为准。

## 芯片与串口

| 型号 | 协议 ID | 程序区 |
| --- | --- | --- |
| STC89C52RC | F002 | 8 KiB |
| STC89C51RC | F001 | 4 KiB |
| STC89C51RD+ | F101 | 4 KiB |
| STC89C52RD+ | F102 | 8 KiB |
| STC89C54RD+ | F104 | 16 KiB |
| STC89C58RD+ | F108 | 32 KiB |

这些是协议配置，六种型号均有模拟通信测试。上一版的硬件反馈仅覆盖 STC89C52RC 和 CH340，本版尚未实机烧录。不同后缀可能共享同一协议 ID，请核对芯片丝印。保留原有引导协议限制，宽校验帧仅接受 F002 的 7.2.5C 分支。F051、STC12、STC15、STC8、AT89 系列等不能用本版 ISP 写入。

- 自动选择唯一的 1A86:7523。握手、ISP 下载与串口助手分别设置波特率。若连接不稳先试 2400 / 2400。切速失败、未知型号、型号不符、校验失败或超出容量均阻止继续擦写。
- 在「串口助手」选择串口参数后打开。发送和接收分别支持 HEX、UTF-8、GBK。默认 HEX 加「不追加」输入 00 01 会发送两个字节 0x00、0x01。没有预设设备命令。TX 表示发送，RX 表示接收。可选时间戳、定时发送、自动滚动和结束符。每条不超过 512 字节，显示保留最近 480 帧。
- 串口与 ISP 互斥。切换到 ISP 前请先关闭串口。离开应用后定时发送停止，串口调试会话释放。烧录开始后请保持前台。

## 构建和发布

用 DevEco Studio 打开本目录，根目录可见 AppScope、entry、hvigor 和 build-profile.json5。编辑器成品已随包提供，直接构建无需重新安装前端依赖或编译 SDCC。工程延续原先的 API 12 兼容设置和 API 13 目标设置。请按本地 SDK 和分发要求核对配置。

先在本机为项目配置自己的鸿蒙调试签名，选中测试设备后运行。包名与旧版相同，同签名安装可能替换旧版，签名不一致可能导致安装失败。上课前请保留已验证的可用版本。请妥善保管以前的工程与签名材料。

`1.0.0`（`com.doujiang.ide`）已上架鸿蒙应用市场，本仓库源码已公开于 GitHub。`main` 分支保留 `v1.0.0` 历史归档源码（`com.doujiang.stcisp` / `20101`）；`1.0.1` 处于开发预览阶段，位于 [`misaka11132/dev-1.0.1`](https://github.com/misaka11132/DouJiangIDE/tree/misaka11132/dev-1.0.1) 分支，尚未正式发布，需在完成 HarmonyOS 原生构建、真机验收及发布签名后上架。发布升级版本码须以应用市场核对为准。提交仓库前核对 build-profile.json5 等文件，移除签名配置和本机路径。

- [1.0.1 开发分支（`misaka11132/dev-1.0.1`）](https://github.com/misaka11132/DouJiangIDE/tree/misaka11132/dev-1.0.1) · [源码 ZIP](https://github.com/misaka11132/DouJiangIDE/archive/refs/heads/misaka11132/dev-1.0.1.zip)
- [1.0.1 开发路线图](https://github.com/misaka11132/DouJiangIDE/blob/misaka11132/dev-1.0.1/docs/ROADMAP.md) · [1.0.1 发布核对说明](https://github.com/misaka11132/DouJiangIDE/blob/misaka11132/dev-1.0.1/docs/RELEASE.md)
- [重建编译器、界面与测试](docs/BUILD.md)（[1.0.1 构建说明](https://github.com/misaka11132/DouJiangIDE/blob/misaka11132/dev-1.0.1/docs/BUILD.md) · [HAP 构建脚本](https://github.com/misaka11132/DouJiangIDE/blob/misaka11132/dev-1.0.1/scripts/build_hap.sh)）
- [本地数据说明](docs/DATA.md)（[1.0.1 本地数据说明](https://github.com/misaka11132/DouJiangIDE/blob/misaka11132/dev-1.0.1/docs/DATA.md)）
- [实机检查表](docs/CHECK.md)（[1.0.1 验收清单](https://github.com/misaka11132/DouJiangIDE/blob/misaka11132/dev-1.0.1/docs/CHECK.md)）
- [授权文本](LICENSE) · [第三方清单](THIRD_PARTY.txt)

本工程原创代码采用 GPL-3.0-or-later。第三方代码保留各自的授权。编译器源码包、构建脚本与运行库来源位于 toolchain。分享二进制时请同时提供对应版本的源码和许可。勿将含个人信息的本地工程、测试素材或签名文件提交到公开仓库。

## English

DouJiang IDE is an offline C51 editor, MCS-51 compiler, STC89 programmer and CH340 serial terminal for HarmonyOS. Version `1.0.0` (`com.doujiang.ide`) is published on the HarmonyOS AppGallery; this default `main` branch preserves the `v1.0.0` historical archive (`com.doujiang.stcisp` / `20101`). Active `1.0.1` preview work (`beta.1`, unreleased) lives on [`misaka11132/dev-1.0.1`](https://github.com/misaka11132/DouJiangIDE/tree/misaka11132/dev-1.0.1) ([ZIP](https://github.com/misaka11132/DouJiangIDE/archive/refs/heads/misaka11132/dev-1.0.1.zip) · [Roadmap](https://github.com/misaka11132/DouJiangIDE/blob/misaka11132/dev-1.0.1/docs/ROADMAP.md) · [Build](https://github.com/misaka11132/DouJiangIDE/blob/misaka11132/dev-1.0.1/docs/BUILD.md) · [Checklist](https://github.com/misaka11132/DouJiangIDE/blob/misaka11132/dev-1.0.1/docs/CHECK.md)), with offline regression suites passing while unsigned HAP builds and on-device validation remain pending. The app bundles the SDCC toolchain as WebAssembly and uses ArkTS for file access and USB. The separate offline HTML edition supports editing, local builds and export; hardware features require the native app. Original application code is licensed under GPL-3.0-or-later.

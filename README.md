# 豆浆IDE · C51

在鸿蒙手机和平板上编辑 C51 源码，离线编译为 Intel HEX，通过 CH340 烧录或收发串口数据。2.0.0 是待实机验证的开发版。包名沿用 com.doujiang.stcisp，versionCode 为 20000。

![编辑器与本地编译结果，来自离线网页版](docs/editor.png)

## 第一次使用

1. 打开工程，保留默认的 STC89C52RC。初始 main.c 将 P2.0 拉低。若 LED 低电平有效且接在 P2.0，运行后第一盏灯亮。
2. 点「编译」或按 F7。构建成功后可导出 main.hex。改动源码、语法模式或目标型号后要重新编译。点输出里的源文件错误可跳到对应行。
3. 鸿蒙版中只接一块 CH340，关闭占用它的其他应用。首次保留握手和下载均为 2400，点「只检测芯片」并允许 USB 访问。看到提示后重启单片机电源，保持 USB 串口供电。检测不会擦写。
4. 确认芯片和固件匹配，备份原有程序和数据。点「烧录」并确认，再按提示给单片机重新上电。擦写开始后保持前台，不能拔线。烧录会覆盖程序，EEPROM 也可能随芯片选项被清除。完成提示基于协议应答，实际功能要看板上运行结果。
5. 也可以「载入 HEX」直接使用其他编译器的固件。开始烧录前请看程序文件名和有效数据大小。

单文件网页位于 entry/src/main/resources/rawfile/index.html，编译器、编辑器和许可证都在文件内。用允许本地 JavaScript、WebAssembly 和 Blob Worker 的浏览器打开。若文件管理器只做预览，请换用浏览器。独立网页可编辑、编译、导出，USB 由鸿蒙版提供。部分浏览器会限制本地文件下载或草稿存储，请及时导出 ZIP。

## 编辑和工程

- 支持 C 语法高亮、行号、查找替换、缩进、基础补全、撤销重做、深浅主题和字号调整。窄屏下从左上角展开工程，从右上角或底部型号进入 ISP。
- Ctrl+S 保存当前草稿，Ctrl+F 查找，Ctrl+O 打开，Ctrl+Shift+S 导出工程 ZIP。草稿只有一份。新建或替换前请先导出。导出源码可选 UTF-8 或 GBK。
- 把 .uvproj、.c、.h 一起压缩成 ZIP 再打开。自动读取首个目标的源文件清单，识别 GBK 中文注释。也能直接打开多个 .c/.h。ZIP 中既有的 HEX 不参与编译。
- 文件按基本文件名导入，不支持跨目录重名。一次导入不超过 2 MiB，最多 16 个 .c 和总计 48 个 .c/.h。只接受可信来源的工程。
- 工程导出包含源码、简化的 Keil 4 .uvproj 和仍有效的本次编译 HEX。导入不会执行工程命令。不会保留原工程的全部目标、路径、宏、调试器、汇编和链接配置。导出后的工程请在 Keil 中核对芯片和参数。未在 Keil 4 实机验证回导。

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

本次产物未签名，未上传应用市场或 GitHub。发布需在自己的环境使用正确的发布签名，按实际功能更新商店名称、介绍、截图和隐私说明。提交仓库前核对 build-profile.json5 等文件，移除签名配置和本机路径。

- [重建编译器、界面与测试](docs/BUILD.md)
- [本地数据说明](docs/DATA.md)
- [实机检查表](docs/CHECK.md)
- [授权文本](LICENSE) · [第三方清单](THIRD_PARTY.txt)

本工程原创代码采用 GPL-3.0-or-later。第三方代码保留各自的授权。编译器源码包、构建脚本与运行库来源位于 toolchain。分享二进制时请同时提供对应版本的源码和许可。勿将含个人信息的本地工程、测试素材或签名文件提交到公开仓库。

## English

DouJiang IDE is an offline C51 editor, MCS-51 compiler, STC89 programmer and CH340 serial terminal for HarmonyOS. The app bundles the SDCC toolchain as WebAssembly and uses ArkTS for file access and USB. Open this directory in DevEco Studio and configure your own signing identity. The separate offline HTML edition supports editing, local builds and export. Hardware features require the native app. This development build still needs on-device validation. The original application code is available under GPL-3.0-or-later.

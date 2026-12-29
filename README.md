# 豆浆IDE 1.0.1 · C51

面向鸿蒙手机、平板和适配电脑窗口的离线 C51 开发工具。编辑源码、编译 Intel HEX、通过 CH340 烧录 STC89 芯片并调试串口。

华为应用市场已上架 `1.0.0`（`10000`）。同包名 `com.doujiang.ide` 的 `1.0.1`（`10001`）已完成构建并提交审核，审核结果尚未确认。[发布说明](docs/RELEASE.md)

## 1.0.1 亮点

- **离线编辑与编译**　支持 UTF-8 和 GBK，扩展 C51 兼容语法，提供中文诊断、跳转和快速修复。
- **多工程工作区**　支持多级目录、全局搜索、ZIP 导入预览与本地历史快照，可导入和导出简化的 Keil 4 工程。
- **ISP 烧录与串口**　支持无擦写检测、自动协商下载速率、编译并烧录和直接载入外部 HEX。串口助手支持收藏命令、暂停显示和导出日志。

## 试用

1. **离线网页**　在 GitHub 的 Code 菜单下载源码 ZIP 并解压，或克隆仓库。用桌面浏览器打开[内置离线页面](entry/src/main/resources/rawfile/index.html)，按 F7 编译示例，再从「导出」保存 HEX。
2. **鸿蒙设备**　用 DevEco Studio 打开仓库根目录，按[构建说明](docs/BUILD.md)配置本地调试签名后运行。连接 CH340 后先点「只检测芯片」，确认目标并备份已有程序后再烧录。[真机检查](docs/CHECK.md)

![编辑器与本地编译结果](docs/editor.png)

[使用指南](docs/USAGE.md) · [版本历史](CHANGELOG.md) · [回归记录](tests/RESULTS.txt) · [本地数据](docs/DATA.md) · [开发路线图](docs/ROADMAP.md) · [维护交接](AGENTS.md)

原创代码采用 GPL-3.0-or-later。[授权文本](LICENSE) · [第三方清单](THIRD_PARTY.txt) · [工具链源码](toolchain/source/)

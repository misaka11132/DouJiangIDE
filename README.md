# 豆浆ISP 1.0.1

鸿蒙 Stage 工程，包名 com.doujiang.stcisp，版本号 10001。应用入口位于 entry/src/main/ets/pages/Index.ets。

请用 DevEco Studio 26.0.0 Release 打开本文件所在目录。应用商店提交流程见压缩包根目录的START.txt。项目不包含用户签名信息或可直接上传的发布包。

## 调整与验证

- 保留原工程烧录逻辑、最低兼容 API 12 和目标 API 13。省略 compileSdkVersion，让 DevEco Studio 使用随附编译 SDK。若平台提出新的目标 API 要求，应按提示适配并重新测试。
- 启动及桌面图标改用两层 1024 × 1024 PNG，保留界面内的原图。授权声明见 THIRD_PARTY.txt。
- 使用现有测试环境的命令行工具及 5.0.1.106 Beta3 SDK 完成 Release 模式的未签名打包检查。35 项本地测试通过，结果见 tests/RESULTS.txt。测试环境生成物未附在此包内。尚未用 26.0.0 正式工具签名或在目标设备上复测修改后的工程。正式提交前请检查实际安装、外观、文件选择、USB 授权、只检测及烧录。
- 本工具会覆盖原有程序，EEPROM 数据也可能随芯片配置被清除。请先备份。只放行受支持的 F002 芯片，写入成功依据协议应答判断，未进行全片读回比对。

[分层图标规范](https://developer.huawei.com/consumer/cn/doc/design-guides/application-icon-0000001953444009/)　[SDK 编译版本说明](https://developer.huawei.com/consumer/cn/doc/harmonyos-releases/app-compatibility-influence-factor/)

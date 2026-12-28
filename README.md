# 豆浆烧录 1.0.1 · 普中 A2

适配目标是华为鸿蒙平板、板载 CH340 和 STC89C52RC（40I-PDIP40，90C 版）。这是独立的 ArkTS 调试应用。程序在平板本地读取 Intel HEX，经 USB 发送，不申请联网权限，也不需要串口终端。已经完成编译和离线测试，尚未在 HarmonyOS 7.0.0.130 和这块实训板上实测。

## 首次安装

交付的 HAP 没有签名，不能在平板上点开直装。工程中不包含签名材料。若目前没有可用的开发电脑，可在实训室用一台装有 DevEco Studio 的电脑完成首次调试安装。请使用自己的开发者账号，勿把私钥、账号或验证码交给他人。

1. 解压工程压缩包，使用华为官方 DevEco Studio 打开包含 `AppScope` 和 `build-profile.json5` 的 `DouISP` 目录。等待工程同步完成。本项目没有额外的应用库依赖。
2. 工程最小 API 为 12，此次编译使用 HarmonyOS 5.0.1（API 13）。若新版 IDE 提示缺少此 SDK，可在项目设置中将编译与目标 SDK 设为本机已安装的兼容 HarmonyOS SDK，再同步。保留最低兼容 API 12。新版 SDK 构建未在本次环境验证。
3. 先断开开发板。平板开启开发者模式和 USB 调试，接到电脑，允许本机调试，确认 IDE 设备栏能选中平板。
4. 在 DevEco Studio 的 File → Project Structure → Project → Signing Configs 中启用自动签名（Automatically generate signature），按提示登录并选择开发团队。若提示包名被占用，可修改 `AppScope/app.json5` 的 bundleName 为自己的唯一包名。不同 IDE 版本的入口可能略有差异。
5. 选择平板与 entry，点击 Run，等待签名安装完成。首次安装后断开电脑，在签名有效期内直接在平板打开「豆浆烧录」。若借用电脑，完成后退出账号，按开发环境规范处理本机签名材料，不要共享带签名配置的工程。

华为文档 · [真机签名](https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/ide-hmos-signing/) · [手动调试 Profile](https://developer.huawei.com/consumer/cn/doc/App/agc-help-debug-profile-0000002248181278/)

## 用平板给 A2 烧录

1. 先退出 Serial USB Terminal 等占用 USB 的应用。用支持数据的 USB 线或 OTG 转接头接入 A2，仅连接一块。顶部的「CH340 已接入」表示系统已枚举 USB 设备，单片机握手需下一步确认。
2. 首次点 **只检测芯片**，同意 USB 授权。看到「请将单片机断电再上电」后，保持线缆连接，用 A2 左下角 USB 接口旁的电源开关关一次再打开。不要按复位键代替。识别和握手成功会显示芯片 ID、引导程序版本及估算晶振频率。检测操作会重启单片机，不会擦写 Flash。
3. 点 **选择 HEX 文件**，选 Keil 导出的完整 `.hex` 程序。核对文件名和数据范围。每次重新编译固件后都要重新选文件，应用保留的是选择时读入的内容。
4. 确认原程序和重要数据有备份后，点 **开始烧录 → 确认烧录**。出现上电提示时再关开一次板上电源。此后保持应用在前台，勿拔线或断电。等待写入完成后核对板上实际功能。应用采用固定 2400 波特率，写满 8 KiB 可能需要约一分钟。
5. 再次烧录可直接选择文件并开始，每次都会重新核验设备。只有握手前和握手期间可取消，发出擦除命令后请等操作结束。

**擦写会覆盖已有程序。** 仅写程序地址 0000H 至 1FFFH，不提供 EEPROM 数据写入功能。芯片原有配置仍可能导致擦除时清空 EEPROM。原有程序无法通过此应用备份。写入按 512 字节对齐，空洞填充 FF，各块为 128 字节。旧协议核对每块返回的校验和，新协议检查应答及帧校验。没有进行全片读回比对。

## 故障排查

| 显示 | 处理 |
| --- | --- |
| 等待 CH340 | 核对 USB 数据线、OTG 方向和授权，先关闭占用串口的应用。当前识别的 VID/PID 为 1A86/7523。 |
| USB 已断开 | 确认只操作板上电源开关，保持 CH340 供电。若开关同时关闭了 CH340，应用会停止，请核对该版 A2 的供电方式。 |
| 未等到 STC 应答 | 按提示重新冷启动，核对板上串口跳帽及 P3.0、P3.1 是否被外设占用。上电时单个 00 不代表握手成功。 |
| 识别到其他 ID 或引导版本 | 记录完整提示。此版只放行 F002，遇到 F051 或 F022 等会在擦除前停止。丝印 X90C 表示硬件版本，不能单独确定串口 ID。不要强制改芯片型号。 |
| 未能确认烧录完成 | 如果已经进入擦除或写入，原程序可能不完整。请检查供电、线缆后重新烧入已知正确的 HEX 并实测。 |

## 核验和工程信息

- 包名为 `com.doujiang.stcisp`。HarmonyOS Stage 工程，入口在 `entry/src/main/ets/pages/Index.ets`。USB 通信使用 `@kit.BasicServicesKit` 的 usbManager，通过系统请求设备授权。
- `isp/Hex.ts` 校验记录长度、校验和、数据范围与复位入口。`isp/Stc.ts` 对 F002 区分经典 00 应答协议和 50 应答的 7.2.5C 分支。后一分支只用模拟的 F002 帧测试，公开的新版 F051 样本用于验证拒绝写入。协议和驱动参考的开源项目、许可在 THIRD_PARTY.txt。
- 本次使用 Linux HarmonyOS Command Line Tools 5.0.5.200 的构建组件（[镜像来源](https://huggingface.co/csukuangfj/harmonyos-commandline-tools/blob/main/commandline-tools-linux-x64-5.0.5.200.zip)），Hvigor 5.10.3，SDK 5.0.1.106 Beta3。建议在本地用华为官方 DevEco Studio 从本工程重新编译并签名。交付的未签名 HAP 的 SHA-256 为 `89a63bd5b12f512ad0d7e8737a90f50bf9da0b20e51e6eaae65bb24be2d31ef7`。签名或重新打包会改变摘要。
- 不需要运行测试才能安装。要复查，在电脑上安装 Node.js 18 以上版本，进入 tests 目录执行 `npm install --ignore-scripts` 和 `npm test`。35 项结果见 tests/RESULTS.txt。脚本使用内存中的 USB、文件接口和芯片模拟器，含公开通信样本。模拟不验证真实硬件时序、授权弹窗、平板系统兼容性和实际写入结果。

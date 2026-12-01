---
description: "通过可信的 HTTPS 地址，将原生客户端和微信小程序接入工作节点。"
---

# 移动工作区客户端

[English](README.md) | 中文

## 摘要

iOS 和 Android 应用可将核对过的文本附件提交给远程工作节点，查看任务结果，并通过系统分享面板发送报告。微信小程序可打开有权访问的任务和团队文件，确认后可以停止远程任务。

## 目录

- [连接工作区](#connect)
- [iOS](#ios)
- [Android](#android)
- [微信小程序](#wechat)
- [部署与恢复](#recovery)

<a id="connect"></a>
## 连接工作区

使用手机信任其证书的[工作节点 HTTPS 入口](../../packages/bundle/workplace-worker/README.zh.md#mobile-web)，输入工作区地址、账号和访问密钥。客户端保存登录产生的会话，与工作区地址关联。iOS 使用钥匙串，Android 使用由系统密钥库保护的加密存储。网络中断后可重新打开应用核对权限。

选择 UTF-8 文本或 Markdown 文件，核对任务标题和附件后确认提交。打开已完成任务可分享报告，接收方可以保留副本。`dsh-workplace://task/<uuid>` 格式的任务链接会在保存的工作区内核对访问权限，再定位任务。设备通知携带任务编号。提供方配置和结果恢复见[原生通知](../../packages/workflow/cloud-execution/README.zh.md#native-notifications)。

<a id="ios"></a>
## iOS

在配备 iOS SDK 的 Xcode 中打开 `ios/Workplace.xcodeproj`，选择 Workplace 方案、iOS 17 或更新的目标、开发团队和已开通的应用标识。使用通知时，为该标识开启推送能力，确保工作节点的 APNs topic 和环境相符。开发版本安装到已登记的设备。App Store 分发另需分发身份、发布描述文件和匹配的 App Store Connect 应用记录。

<a id="android"></a>
## Android

使用 JDK 17、Android SDK 35 和 `android/` 中的 Gradle Wrapper。运行 `./gradlew :app:assembleDebug` 生成开发 APK，最低系统版本为 Android API 26。启用通知时，将与应用包名匹配的 Firebase 客户端配置保存为 `app/google-services.json`，在工作节点配置 FCM，并在手机上允许通知。正式分发需要部署方的签名密钥和对应的 Play Console 应用。

<a id="wechat"></a>
## 微信小程序

在微信开发者工具中导入 `wechat/` 目录。将 `project.config.json` 中的游客 AppID 替换为获授权的应用 AppID，在微信后台登记 HTTPS 请求合法域名，在 `deployment.js` 填写同一地址。AppSecret 仅保存在工作节点。在节点私有配置的 `wechat` 内设置 `appId`、指向 AppSecret 的绝对路径 `secretFile`，以及 `bindings` 列表。每条记录将该 AppID 下的一个 OpenID（字段 `openid`）与工作区的 `org`、`user` 对应。

使用已绑定的工作区账号登录。工作节点向微信核验临时登录码，将返回的 OpenID 与已配置成员比对。小程序把会话保存在内存中。打开已完成任务可读取结果，打开团队文件可读取最新版本。停止运行中的移动任务前，页面会显示账号、任务和文件名供确认。

<a id="recovery"></a>
## 部署与恢复

变更绑定、设备凭据或节点配置前，在 HTTPS 入口停止接收新的移动请求。保留工作区数据库、私有文件及原始任务编号。撤销受影响账号或会话，轮换已暴露的提供方凭据，使用运维核验过的账号和存储设置重启。重试中断的操作前先检查历史。重新开放入口前，验证获授权成员可读原结果，已撤权会话的读取请求被拒绝。

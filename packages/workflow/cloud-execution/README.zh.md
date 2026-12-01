---
description: "隔离的文档任务"
kind: "package-reference"
---

# @deepseek-ai/dsh-cloud-execution

[English](README.md) | 中文

## 概述

已登录的办公客户端可以提交 UTF-8 文档，获取字节数、换行符数、C 区域设置下的词数及 SHA-256 摘要。工作节点独立于提交任务的客户端运行。

## 目录

- [提交与读取](#api)
- [状态与产物](#result)
- [内部用量与对账](#usage)
- [租约与执行提供者](#provider)
- [跨设备同步](#sync)
- [移动工作区](#mobile)
- [原生通知](#native-notifications)
- [飞书远程助理](#assistant)
- [模型体验](#model-experience)
- [已知限制与延后工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="api"></a>
## 提交与读取

启用组织治理后，并发配额统计该组织全部成员的活动任务。调低为正数影响新提交，设为零会在工作节点核查时取消已有任务并拒绝新任务。成员撤权后，即使恢复成员资格，已有任务也会被取消。启用治理前接收的任务缺少成员代次，工作节点核查时会取消这些任务。

安装[工作节点组合](../../bundle/workplace-worker/README.zh.md#launch)。携带有效的办公账号 Bearer 会话访问任务入口。选择小写 UUIDv4，向 `/jobs/{id}` PUT application/json，含 text 和可选的 delaySeconds。成功响应表示请求已经持久化。用相同编号和内容可重取状态，更换内容返回 409。

<a id="result"></a>
## 状态与产物

GET 任务可查看状态及已观测的租约时间，DELETE 请求取消。GET `/jobs/{id}/result` 可读已结算的报告。POST `/jobs/{id}/publish` 先按编号和摘要核对私有对象，再通过[对象接口](../../storage/storage-workplace/README.zh.md#api)上传缺失的内容。若响应丢失，已登录的所有者可以再次发布。

<a id="usage"></a>
## 内部用量与对账

在工作节点私有设置中加入 `metering` 即可启用任务内部用量。为各组织设置累计额度，并为一次成功文档任务的单位数指定版本。更改单价时使用新版本。未配置的组织额度为零。内部单位没有货币面值。

```json
{"metering":{"priceVersion":"trial-v1","unitsPerJob":2,"organizationLimits":{"north":10},"acceptNewJobs":true}}
```

服务端接收任务时按任务 ID 预占当时的单位数，核验工作节点报告并释放资源后结算。取消或节点丢失会释放预占。重复提交同一请求保留原计量版本和结果。启用计量前接收的任务沿用原有未定价状态。调低额度仅影响新预占。

在 `/mobile` 打开**用量明细**，可查看本人的记录和组织剩余额度。携带办公账号 Bearer 句柄请求 GET `/mobile/usage`，即可按任务 ID 将报告摘要与 `/jobs/{id}/result` 的实际字节核对。选择宿主绑定的会话可查看本会话的逐轮模型用量。GET `/mobile/usage/model?session=…` 返回提供者已报告的词元分类和可归属的模型。用量缺失或中断的轮次显示待核对。派生会话继承的轮次从明细中排除。模型用量单独统计。

本组织有效管理员可携带 Bearer 句柄，将 JSON 字段 `owner`、`id` 通过 POST 发至 `/mobile/usage/refund`，退回已结算任务的全部内部单位。账本保留原结算、退回时间和操作者，重复操作沿用原结果。恢复时将 `acceptNewJobs` 设为 false，保留原计量设置并重启。对照提供者租约核查未结任务，用已验证报告核对明细，并核实备份之后的额度退回，再开放[成套恢复的服务](../../bundle/workplace-server/README.zh.md#recovery)。

可选的 `metering.receiptKeyFile` 指向至少 32 字节的专用适配器密钥。受信任的支付适配器将统一 JSON 发送到 `/mobile/usage/payment-events`，在 `x-dsh-signature` 中提供针对原始请求字节计算的十六进制 HMAC-SHA256。字段包括 `provider`、`event`、`order`、`org`、`user`、`kind`（付款或全额退款）、`currency` 和正整数最小货币单位 `amountMinor`。每笔订单每种回执保存一次，相同事件重发会得以确认，标识或金额冲突需要核对。成员只能查看本账号回执，任务额度独立计算。

集团用量页逐笔读取公司作业，显示提交时的部门、内部计量版本、预占单位和结算单位。旧作业缺少部门快照时保留未知。

<a id="provider"></a>
## 租约与执行提供者

SQLite workplace_jobs v1 记录受理、单次创建意图、启动标记、运行观测、结算与回收。回执将原文摘要及报告绑定到本次任务凭据。节点丢失、被终止、观察到重启或回执无法核对时，回收后进入 review，原编号继续保留。提供者暂时不可达时保留回收记录。可在加载插件前通过 `ctx.workplaceExecutionProvider` 挂载其他提供者，并在配置中选择 adapter。提供者须保持后端标识稳定，并在释放前保留已完成的输出。

WorkplaceDispatch 携带租约、单次任务凭据、UTF-8 输入和延迟秒数。WorkplaceWorkerObservation 报告 missing、created、running、lost 或 exited。运行中和已退出的观测均含本次启动的稳定时间标识。成功回执含两行以 LF 结尾的 ASCII 文本。第二行按单空格分隔字节数、换行符数、词数和 SHA-256。将 UTF-8 凭据、一个半角冒号和去掉行尾的第二行拼接，计算小写 SHA-256，作为第一行。服务根据提供者资源清单回收已退役租约对应的迟到资源。

<a id="sync"></a>
## 跨设备同步

打开工作节点的同步地址，在每台设备用同一账号注册。可以新建会话、专家或云端文档任务。导入现有会话时，选择导出的 Session JSONL 并核对可见的用户和助手文字。导入专家时，选择已保存的专家记录并核对最新版名称和指令。点击保存后，服务端持有这份账号副本。原设备继续管理本地工具、连接器、工作区权限、原生会话恢复及专家启用状态。

每台设备在该站点保存独立的可撤销凭据、账号游标和待同步修改。断连后修改保存在本机。在线访问并缓存公共页面后，离线也能重新打开同一地址。重连时，冲突界面显示两个版本供选择。在设备列表中撤销设备后，它的下次授权请求会被拒绝，浏览器随即清除副本。离线设备在重连前仍可保有先前下载的文字。

云端文档任务由服务端按显示时间执行，可执行一次或以至少 60 秒的固定间隔重复。停机后只处理最近一次错过的周期。每次到期都使用一个持久的工作任务 ID。两个设备都可以打开校验过的报告，重试通知后仍指向同一结果。页面处于前台时刷新通知。本地 Schedule 提醒保持原投递目标。

<a id="mobile"></a>
## 移动工作区

使用工作区账号打开工作节点的 `/mobile`。手机通过[运维提供的 HTTPS 入口](../../bundle/workplace-worker/README.zh.md#mobile-web)访问。选择 UTF-8 TXT 或 Markdown 附件，核对组织、账号、标题、文件名、字节数和服务端执行操作后批准提交。在任务历史中查看该账号通过移动页提交的任务，打开已完成任务可读取校验后的统计结果。

工作节点将输入写入私有对象，并以同一 UUID 在现有作业表中记录任务。提交中断时，输入对象可能已写入而任务仍待接收。先检查历史，再于同一浏览器标签页使用原始标题、文件名和字节重试，相同请求沿用原作业。关闭标签页会清除该次本地重试记录。跨设备计划和通知继续通过已注册设备的同步页访问。

团队资料库按当前账号的文档授权提供内容。所有者可核对建议正文、提出人、目标文档、基础版本和操作结果，再决定采用或拒绝修订。浏览器从后台恢复时先核对登录和资源权限，再显示受保护内容。登录失效会清除任务、审批与结果视图。本地工作区文件和桌面控制需要电脑上的桌面端。

原生客户端安装、微信身份绑定、HTTPS 接入和账号恢复见[移动工作区客户端](../../../apps/mobile/README.zh.md)。

<a id="native-notifications"></a>
## 原生通知

在工作节点的私有配置文件中设置 `nativePush`，可以启用一个或两个平台。iOS 的环境、应用标识、PEM 格式提供者证书及其私钥须与应用签名和 APNs 权利一致。Android 令牌的签发身份须具备目标 Firebase 项目的 FCM v1 消息发送权限。运维凭据进程负责在过期前把 Firebase Messaging 授权范围的短期 OAuth 访问令牌更新到私有文件。工作节点每次尝试投递时读取当前令牌。

```json
{
  "nativePush": {
    "timeoutMs": 10000, "retryMs": 60000,
    "ios": { "environment": "sandbox", "bundleId": "org.example.work", "certificateFile": "/run/secrets/apns-cert.pem", "privateKeyFile": "/run/secrets/apns-key.pem" },
    "android": { "projectId": "example-work", "accessTokenFile": "/run/secrets/fcm-access-token" }
  }
}
```

原生客户端使用工作区登录凭据对 `/mobile/push/device` 发起 PUT 或 DELETE，提交平台 `platform` 与系统注册令牌 `token`。绑定仅在当前工作区登录有效时存续。取消注册、退出、到期、撤权和节点关闭会中止该注册的待发请求。重新登录或重启节点后须重新注册。注册期间完成的移动任务会发送通用通知和任务编号。推送服务只尝试即时投递。打开通知时，客户端重新核查结果读取权限。系统未展示通知或结果未确认时，可在任务历史中查看。

提供者报错时，核对发送身份、应用或项目及当前凭据。明确拒绝的请求按重试间隔和提供者的 Retry-After 再次尝试。结果不确定时保留历史记录，等待用户查看。暂停投递时从工作节点配置停用相应平台并重启。保留作业账本和私有对象存储，轮换提供者凭据后重新启用并注册设备。参见 [Apple APNs 请求](https://developer.apple.com/documentation/usernotifications/sending-notification-requests-to-apns)和 [Firebase HTTP v1](https://firebase.google.com/docs/cloud-messaging/send/v1-api)。

<a id="assistant"></a>
## 飞书远程助理

成员在工作节点地址的 `/assistant` 登录，确认运维人员预先登记的飞书私聊并选择“绑定私聊”。向机器人发送文本，或在启用附件权限后发送 UTF-8 TXT、Markdown 文件，文档统计工作节点会把字节数、换行数、词数及 SHA-256 回到原消息。点“刷新”可查看本账号待处理、运行、已回复、需核对或撤权的任务。

签名、请求时效、应用、租户、发送者和私聊都通过检查后，服务用原消息 ID 保存一张回执。在同一应用和租户下，重复投递复用原任务。附件与回信均绑定原消息；群消息、设备操作和面向其他人的群发没有执行入口。解除绑定后，后续请求及尚未发出的回信重新检查授权。已提交的隔离计算可能继续完成。恢复组织成员资格后须再次确认绑定。

运维人员按[工作节点配置和恢复流程](../../bundle/workplace-worker/README.zh.md#assistant)启用。回信结果未知或服务在发信中途重启时，页面显示“需要核对结果”。在飞书原私聊核对实际送达情况，原任务 ID 和回执会保留。

飞书路由可在 `additionalExperts` 中列出额外允许的任务。成员在绑定私聊前选择专家。未勾选任务专家统计以列表符号和空复选框开头的文本行，并返回这些行统一使用 LF 换行后的摘要。更换专家需要重新绑定，原授权下的未完成任务会失效。

集团诊断提供本公司的作业数、审计编号、时间与状态。设备、后台作业和渠道绑定执行操作前会复核员工所在的开放批次及当前任职。

<a id="model-experience"></a>
## 模型体验

### 文档任务

#### 模型看到什么

只有已登录的 HTTP 客户端能读取 `/jobs/{id}/result`。插件不提供智能体工具或 Session 事件。

#### Token 影响

任务操作不增加模型输入。

#### KV Cache 影响

模型请求前缀保持不变。

## 已知限制与延后工作

<a id="known-limitations-and-deferred-work"></a>

- 一个 profile 独占任务记录。内置文档工具在私有工作目录中运行固定命令，容器无法访问外部服务。发布需要所有者当前的登录会话。

<a id="dev-note"></a>
### 开发备注

无。

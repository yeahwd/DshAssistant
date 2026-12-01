---
description: "配置飞书用户授权，以及限定资源范围的日历、文档和群消息操作。"
kind: "package-reference"
---

# @deepseek-ai/dsh-connector-feishu

[English](README.md) | 中文

## 概述

通过现有连接管理器接入飞书日历、文档和群聊。每个连接仅允许指定的资源 ID，可选择开放需要审批的写入。

## 目录

- [使用此包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用此包

办公组合加载此提供者，但 `connections` 默认为空。在配置补丁中设置 `connector-feishu`；补丁会替换整份配置。明确填写 HTTPS 签发方、授权、令牌、撤销、用户信息端点、`apiOrigin`、请求及授权期限和响应大小限制。回环 HTTP 仅用于受控测试，必须设置 `allowLoopbackHttp: true`。

每个连接需要小写 ID（最多 24 个字符，由字母开头，仅含字母、数字、连字符）、标题、`family`（`calendar`、`documents` 或 `messaging`）、`clientId`、私密的 `clientSecretRef`、非空的 `resourceIds` 和 `allowWrites`。在飞书应用中登记 `<Web origin>/connectors/feishu/<id>`，并使用固定的 Web 端口。在连接页面逐卡授权。提供者申请 `offline_access` 及已开放操作所需的权限；须先在飞书申请这些权限。

日历读取支持显式分页令牌与事件查询；创建要求 Unix 秒数和有效的 IANA 时区，取消需指定事件。文档支持读取纯文本和追加一段文字。消息支持分页读取群聊历史及发送一条文本。联网前检查资源 ID 白名单；只读配置不注册任何修改工具。

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节</summary>

维护中的 MCP OAuth 客户端提供 PKCE S256 和令牌校验。飞书 v3 令牌请求使用 JSON。用户信息接口核验租户和用户，刷新拒绝账号变化，并通过现有凭据服务保存轮换后的令牌。授权回调校验 state 及可选签发方，只接受一次授权码；取消后的请求不能提交本地授权。

连接服务负责审批、脱敏和持久化写入回执。日历创建使用 `idempotency_key`，段落追加使用 `client_token`，消息发送使用 `uuid`。提供者使用固定 API 路径，拒绝重定向并校验 HTTP 状态和飞书响应码。

</details>

已存令牌的撤权请求成功后，适配器返回飞书通过 `x-tt-logid` 提供的请求编号，供企业审计回执使用。

<a id="model-experience"></a>
## 模型体验

间接影响：连接服务发布固定的飞书工具参数定义和脱敏结果。

#### KV 缓存影响

连接配置与读写选项会改变可用的工具参数定义。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 真实飞书账号验证尚未完成。受控 HTTP 测试不能证明应用审核、实际授权、资源可见范围或外部结果。

- `list_attachments` 分页返回获准群组中的文件名、消息 ID 和文件标识。飞书资源下载需要机器人身份，此用户授权连接器提供文件引用。

- 读取遇到 HTTP 429 时，如果 Retry-After 指定的等待未超过原期限，可以重试一次。写操作只提交一次。取消日程时若响应丢失，可凭同一账号对原日历和日程的读取权限核对取消状态。其他未知写入仍须独立确认。

<a id="dev-note"></a>
### 开发备注

无。

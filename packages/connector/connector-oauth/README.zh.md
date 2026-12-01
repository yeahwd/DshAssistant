---
description: "配置 OAuth 授权码流程和固定 HTTP 操作，凭据不进入模型输入。"
kind: "package-reference"
---

# @deepseek-ai/dsh-connector-oauth

[English](README.md) | 中文

<a id="summary"></a>
## 概述

配置 OAuth 授权码流程和固定 HTTP 操作，凭据不进入模型输入。

<a id="table-of-contents"></a>
## 目录

- [使用此包](#use-this-package)
- [实现说明](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用此包

在 `connections` 中配置标识、标题、签发者、授权/令牌/撤销/用户信息端点、API 来源、客户端标识、请求范围及账号字段名。机密客户端通过凭据服务解析 `clientSecretRef`。操作声明固定路径、GET 或 POST 方法、允许的字符串字段及必需范围。设置请求/授权期限和响应字节限制。除显式允许回环 HTTP 测试外均要求 HTTPS。在平台登记回调 `<Web origin>/connectors/oauth/<id>`，端口须与运行中的配置一致。

<a id="understand-the-implementation"></a>
## 实现说明

<details>
<summary>实现内部细节</summary>

维护中的 MCP 客户端实现 PKCE S256 和授权码交换。每次尝试使用随机 state、一次性回调及受取消检查保护的凭据提交。刷新在凭据存储锁内轮换授权并检查账号一致性。GET 字段成为查询参数，可显式传入分页游标；POST 字段成为 JSON。稳定的记录标识作为 `idempotency-key` 发送。可选 `reconcilePath` 接收 GET `operation_id`，返回 JSON `status`，值为 `succeeded`、`absent` 或 `unknown`。

</details>

企业撤权要求刷新令牌（如有）和访问令牌的撤销请求均成功。适配器返回平台通过 `x-request-id` 提供的请求编号。限流时保留该次失败记录，供管理员重试。

<a id="model-experience"></a>
## 模型体验

间接通过连接器管理服务发布已配置的工具参数和脱敏结果。

#### KV Cache 影响

可用操作变化影响后续工具描述。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 此适配器支持固定 HTTP 操作，不提供 MCP 传输发现。已有 MCP 服务仍由 MCP 管理器管理。不支持动态客户端注册、自动分页、自动重试写入或平台专属同意设置。没有核查端点时，未知写入持续阻止后续写入。取消可防止本机发布授权，但不能保证回滚远端已签发的授权；必要时应在平台撤销。

<a id="dev-note"></a>
### 开发备注

无。

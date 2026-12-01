---
description: "在可选办公配置中管理账号授权、启停及外部写入结果核查。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-connectors

[English](README.md) | 中文

<a id="summary"></a>
## 概述

在可选办公配置中管理账号授权、启停及外部写入结果核查。

<a id="table-of-contents"></a>
## 目录

- [使用此包](#use-this-package)
- [实现说明](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用此包

打开连接器可授权管理员配置的提供者、进入浏览器同意页面、取消待处理授权、刷新或撤销授权。撤销需要明确确认。已有 MCP 配置在插件管理器打开。空列表提示需要先配置提供者。

<a id="understand-the-implementation"></a>
## 实现说明

<details>
<summary>实现内部细节</summary>

类型化回调只暴露公共账号元数据，所有者事件触发显示状态刷新。未知写入持续显示，直到外部核查确认结果；页面不会重新提交写入。导航、语言和插槽贡献均可移除。

</details>

<a id="model-experience"></a>
## 模型体验

无，因为账号管理在模型请求之外运行。

#### KV Cache 影响

账号元数据和授权操作不会改变模型上下文。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 提供者仍在办公覆盖配置中设置。验证真实授权需要平台账号和已登记的 OAuth 应用，管理页面不代表平台专属操作已获验收。

<a id="dev-note"></a>
### 开发备注

无。

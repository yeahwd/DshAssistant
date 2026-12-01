---
description: "连接器注册、账号授权和外部操作的包组。"
kind: "package-group"
---

# connector/

[English](README.md) | 中文

## 概述

连接器组管理授权和逐操作准入。

## 目录

- [包列表](#packages)
- [相关文档](#related-documentation)

<a id="packages"></a>
## 包列表

| 包 | 职责 | ctx 键 |
|---|---|---|
| [connector](connector/README.zh.md) | 账号和操作管理服务 | `ctx.connectors` |
| [connector-oauth](connector-oauth/README.zh.md) | OAuth HTTP 提供者 | 注册到 `ctx.connectors` |
| [connector-feishu](connector-feishu/README.zh.md) | 限定资源范围的飞书提供者 | `ctx.connectors` |

<a id="related-documentation"></a>
## 相关文档

- [MCP 和连接器](../../docs/subsystems/mcp.zh.md)
- [凭据](../../docs/subsystems/credentials.zh.md)

### 开发备注

无。

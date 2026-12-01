---
description: "Account authorization and external operation packages."
kind: "package-group"
---

# connector/

English | [中文](README.zh.md)

## Summary

The connector group owns authorization and per-operation admission.

## Table of Contents

- [Packages](#packages)
- [Related documentation](#related-documentation)

<a id="packages"></a>
## Packages

| Package | Role | ctx key |
|---|---|---|
| [connector](connector/README.md) | Account and operation owner | `ctx.connectors` |
| [connector-oauth](connector-oauth/README.md) | OAuth HTTP provider | registers on `ctx.connectors` |
| [connector-feishu](connector-feishu/README.md) | Scoped Feishu provider | `ctx.connectors` |

<a id="related-documentation"></a>
## Related documentation

- [MCP and connections](../../docs/subsystems/mcp.md)
- [Credentials](../../docs/subsystems/credentials.md)

### Dev Note

None.

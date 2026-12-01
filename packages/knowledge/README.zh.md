---
description: "Local source registration and retrieval package map."
kind: "package-group"
---

# knowledge/ — 资料库与检索

[English](README.md) | 中文

## 概述

导入项目来源并获取可校验的引用。资料库接口允许替换存储提供者；本地实现负责文件访问和索引，工具负责面向模型的检索。

## 目录

- [Packages](#packages)
- [Related documentation](#related-documentation)
- [Dev Note](#dev-note)

<a id="packages"></a>
## Packages

三个包分别负责接口、本地来源和模型检索。

| Package | Role |
|---|---|
| [`library`](library/README.zh.md) | 来源管理接口 |
| [`library-local`](library-local/README.zh.md) | 本地索引 |
| [`library-tools`](library-tools/README.zh.md) | 模型检索 |

<a id="related-documentation"></a>
## Related documentation

- [Core subsystem](../../docs/subsystems/core.zh.md)

<a id="dev-note"></a>
## Dev Note

无。

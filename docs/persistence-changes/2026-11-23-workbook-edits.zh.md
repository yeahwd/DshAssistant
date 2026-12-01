---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-23-workbook-edits

[English](2026-11-23-workbook-edits.md) | 中文

## 概述

在编辑会话中记录工作簿选区的类型化修改建议、所有者决定和 XLSX 副本的发布结果。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-23-workbook-edits
baseline: false
changes:
  - root: "event:document-edit/workbook"
    previous: null
    after: "d6960d2bb66da5d2e1009149c9ac1888ab3e41f588481622c3970c4e20e752e3"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

旧会话不含工作簿建议。无法解释该必读事件的读取器会拒绝会话。回放只恢复待审建议。

<a id="verification"></a>
## 验证

SDK 预期输出保留选区 JSON、审阅决定和发布记录。工作簿浏览器测试核对实际决定与发布的副本。

<a id="dev-note"></a>
## 开发备注

无。

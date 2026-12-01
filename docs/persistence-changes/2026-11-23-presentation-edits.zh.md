---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-23-presentation-edits

[English](2026-11-23-presentation-edits.md) | 中文

## 概述

记录演示文稿选区的修改建议、所有者决定及 PPTX 副本发布结果。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-23-presentation-edits
baseline: false
changes:
  - root: "event:document-edit/presentation"
    previous: null
    after: "aacd822b311da1ba5f67155e75e80bd88ea13c739535fef6889a3c668637c1dc"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

旧会话中没有演示文稿审阅。不能解释该必读事件的读取器会拒绝会话。回放仅恢复待审建议。

<a id="verification"></a>
## 验证

SDK 预期保留建议、决定、导出意图与发布记录。办公组合浏览器用例检查主编辑器和独立预览产生的会话事件。

<a id="dev-note"></a>
## 开发备注

无。

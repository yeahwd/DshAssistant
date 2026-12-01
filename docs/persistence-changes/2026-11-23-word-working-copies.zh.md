---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-23-word-working-copies

[English](2026-11-23-word-working-copies.md) | 中文

## 概述

在编辑会话中记录 Word 选区建议、用户决定，以及 DOCX 副本的导出意图与发布结果。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-23-word-working-copies
baseline: false
changes:
  - root: "event:document-edit/word"
    previous: null
    after: "ee43482d13a0c96dfc90529c530477791ee30a5381ba13ba46ddda6efe406d99"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

旧会话中没有 Word 审阅记录。无法识别该必读事件的读取器会拒绝打开会话。回放这些事实不会重新编辑或导出文档。

<a id="verification"></a>
## 验证

编辑历史测试从检查点恢复待审建议，并验证无关决定不会清除该建议。TypeScript SDK 预期输出保留四种 Word 记录。

<a id="dev-note"></a>
## 开发备注

无。

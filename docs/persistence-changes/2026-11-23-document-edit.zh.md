---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-23-document-edit

[English](2026-11-23-document-edit.md) | 中文

## 概述

记录 Markdown 选区请求、审阅决定和文件版本修改。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-23-document-edit
baseline: false
changes:
  - root: "event:document-edit/change"
    previous: null
    after: "f2d7d60af37155b0ac821fad20a70133b2e1d2155b00f060c4504ae930f37887"
    decision: same-version
  - root: "event:document-edit/request"
    previous: null
    after: "3bcbd044887c091efeee7b27d50e37db33cbf690b0376d74963f7096223f1d7c"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

已有会话没有编辑历史。新增事件有独立的必读标识，旧读者遇到陌生必读事件会拒绝加载。回放恢复审阅和撤销状态，文件不会重复写入。

<a id="verification"></a>
## 验证

Markdown 单元测试核对建议、拒绝、接受和撤销的完整回放及检查点后缀回放。

<a id="dev-note"></a>
## 开发备注

无。

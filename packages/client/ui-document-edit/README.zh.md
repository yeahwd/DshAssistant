---
description: "选择 Markdown 选区、审阅建议和保存文件。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-document-edit

[English](README.md) | 中文

## 概述

办公组合在文件查看方式菜单中提供 Markdown 编辑器。

对于 DOCX，在同一菜单选择 **Word 编辑器**。私有部署不可用时，编辑区会显示连接提示。[Word 部署](../../document/document-editor-office/README.zh.md)

对于 XLSX，在查看方式菜单选择 **Excel 编辑器**。选择一个连续矩形区域并输入修改要求，按单元格地址审阅数值与公式。选区内容仍匹配时，可撤销最近一次接受的修改。使用编辑器工具栏保存后，选择 **查找最近保存的副本**。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [Model Experience](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

打开会话文件，在查看方式菜单选择“Markdown 编辑器”。手动修改后先保存，选中一段正文，输入改写要求。审阅原文和建议，再选择接受或拒绝。

在 PPTX 的查看方式中选择**演示文稿编辑器**。在同一页选中文字形状或图片，输入修改要求。接受前，在预览页核对字体、裁切、层级和图片位置。若原页已变动，请重新生成建议。撤销会恢复上次接受的属性，同时保留其他人工修改。通过编辑器工具栏保存后，可下载最近确认的副本。

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

编辑器同时保留草稿和读取时的版本。发生冲突时可以读取新版本，与仍在编辑的草稿对照，再决定是否采用磁盘版本。

</details>

编辑器保存最近一次可撤销的写入。只要文件版本仍然匹配，重新打开文件后仍可撤销或重做。

<a id="model-experience"></a>
## Model Experience

### 改写请求

#### What the model sees

`document-edit/request` 事件记录提交审阅的模型输入。仅选中的正文和改写要求进入当前会话模型的独立请求。模型返回替换文本，接受建议后才写入文件。

#### Token effect

每次申请建议发送一次有输出上限的请求。人工保存、拒绝、撤销和重做均在本机处理。

#### KV Cache effect

审阅请求与对话请求分开，已记录的对话上下文保持原样。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 浏览器标签页的会话存储可用时，刷新后会恢复草稿。关闭标签页前应保存或复制草稿。外部文件版本变更会使原建议和撤销失效。

<a id="dev-note"></a>
### 开发备注

无。

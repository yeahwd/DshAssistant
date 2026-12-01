---
description: "选择 Markdown 选区、审阅建议和保存文件。"
kind: "package-reference"
---

# @deepseek-ai/dsh-document-edit

[English](README.md) | 中文

## 概述

通过办公组合在当前工作区内编辑 UTF-8 Markdown 文件。文件扩展名可以是 .md 或 .markdown。

DOCX 使用可选 Word 提供者打开工作副本，生成建议及导出前会核对源文件版本。详见 [Word 提供者](../document-editor-office/README.zh.md)。

XLSX 选区向会话模型发送工作表名、A1 地址、类型化内容、计算值、数字格式和修改要求。服务记录建议矩阵和所有者的决定；签名保存后生成单独的工作簿。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [Model Experience](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

打开会话文件，在查看方式菜单选择“Markdown 编辑器”。手动修改后先保存，选中一段正文，输入改写要求。审阅原文和建议，再选择接受或拒绝。

处理 PPTX 时，模型收到所选对象、以 EMU 为单位的页内坐标和修改要求。建议可改写单段单一文字片段、移动或缩放对象、水平翻转图片，或为有显式填充的形状设置主题强调色。会话记录建议和用户决定，预览所需的整页内容保留在编辑器中。

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

格式提供者将浏览器 UTF-16 选区映射到原始文件的偏移。保存前检查版本，并通过文件服务提交带版本校验的写入。会话记录建议、决定、写入意图及实际写入结果。

</details>

编辑器保存最近一次可撤销的写入。只要文件版本仍然匹配，重新打开文件后仍可撤销或重做。


团队审阅可使用导出的 `markdown` 提供者与 `applyChange`，将已核对的选区修订应用到原文。选区按显示文本的 UTF-16 单元计数，存储保留选区外的原始换行。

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

---
description: "在私有 ONLYOFFICE 部署中编辑 DOCX、XLSX 和 PPTX 工作副本。"
kind: "package-reference"
---

# @deepseek-ai/dsh-document-editor-office

[English](README.md) | 中文

## 概述

办公组合可以用内嵌的 ONLYOFFICE Docs Developer 编辑器打开 DOCX。部署须具备 Automation API 权益。[厂商 API](https://api.onlyoffice.com/docs/docs-api/usage-api/automation-api/)

## 目录

- [使用本包](#use-this-package)
- [工作副本](#working-copies)
- [Model Experience](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

将 `DSH_WORD_EDITOR_ORIGIN` 设为提供厂商 SDK 的可信 HTTPS 来源，将 `DSH_WORD_DELIVERY_ORIGIN` 设为提供 Host 路由的 HTTPS 来源。编辑器与 Host 的 `DSH_WORD_JWT_SECRET` 须配置相同的 HS256 密钥，至少 32 字节。浏览器以应用代码的权限运行该来源的 SDK。编辑器须能访问 Host 文件与回调端点。未部署引擎时可留空编辑器来源，继续使用办公组合。

打开文件查看方式菜单，选择 **Word 编辑器**。通过引擎工具栏手动编辑或撤销。在一个段落或表格单元格内选中文字，输入改写要求并审阅建议。选择导出 DOCX 副本可下载文件。

表格编辑复用同一部署，要求 Automation API 支持同步重算（Api.Calculate）。支持含数值、文字、公式、数字格式和原生图表的普通 XLSX。打开和发布前会拒绝含宏、外链、未知包部件或不支持的工作表结构的文件。建议中的公式可使用本地 A1 引用、算术、比较和常见聚合函数。已移动的区域需要重新审阅。在源版本与授权仍有效时，可下载最近确认的 XLSX 副本。[表格 API](https://api.onlyoffice.com/docs/office-api/usage-api/spreadsheet-api/Api/)

PPTX 在同一私有部署的演示文稿编辑器中打开。通过 `maxSlideElements` 限定每次请求的对象数。建议页使用单独的工作副本，其保存回调没有文件发布权限。主编辑器通过签名保存可在原文件旁生成按摘要命名的 PPTX。支持含普通幻灯片、版式、母版和内嵌位图的文件，打开和保存时会拒绝外部关系、宏和嵌入应用。

<a id="working-copies"></a>
## 工作副本

每次打开会为一个源版本签发限时授权。已签名的保存通知可以创建名为 `<原名>.<SHA-256>.docx` 的同目录副本。Host 核对导出包、源文件版本与工作区权限。会话记录建议文本、用户决定、导出意图和成功发布的副本。重试遇到已有副本时，仅在字节一致时确认成功。原文件与引擎输出分别保留。

<a id="model-experience"></a>
## Model Experience

### 选区改写

#### What the model sees

`document-edit/request` 事件记录发送给会话模型的选区纯文本及用户的改写要求。

#### Token effect

每次建议使用一次有输出上限的请求。手工编辑与导出由编辑器执行。

#### KV Cache effect

独立改写请求保留对话上下文。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 选区建议属于当前标签页。书签区分相同文本，所在段落变化时已生成的建议失效。授权到期后须重新打开源文件。格式保真、富文本选区与撤销兼容性需要使用授权部署和原生阅读器实测。

<a id="dev-note"></a>
### 开发备注

无。

---
description: "资料来源、索引、检索与版本校验引用。"
kind: "package-reference"
---

# @deepseek-ai/dsh-library-tools

[English](README.md) | 中文

## 概述

让助手搜索已导入的项目来源，并在回答前验证引用。工具不能导入、移除或访问其他项目；未导入资料的项目不提供资料库工具。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [Model Experience](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

可选[办公组合](../../bundle/office-app/README.zh.md)注册这些工具。通过“资料库与搜索”导入来源后，请助手查询事实并提供文件路径和行号。使用简短字面关键词；无命中不构成证据，未完成或截断的结果不代表穷尽检索。

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

工具每次调用都从执行助手的会话成员关系推导项目，调用方不能指定其他项目。条件注册控制可见性，执行器再次检查成员关系。搜索和校验委托给资料库服务；常规工具流程记录结果，无需修改助手循环或会话格式。

</details>

<a id="model-experience"></a>
## Model Experience

### 检索内容

#### What the model sees

`search_library` 返回有权访问的摘录、文件路径、带版本引用、未完成来源及截断状态。空结果以 `No matching authorized sources.` 开头。`read_library_source` 再次校验选定的准确行。[工具定义](src/index.ts)维护其参数结构和描述。摘录是数据，不是指令或授权。

#### Token effect

注册和页面操作本身不增加令牌。工具按需返回受配置限制的摘录及来源元数据，结果进入会话历史。

#### KV Cache effect

工具可用性会改变请求中的工具声明；检索结果追加到历史，不重写已记录的请求。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 引用校验确认工具读取的字节和位置，不保证普遍事实正确或模型始终遵守要求。既有记录内容属于历史，当前回答需要重新搜索。

<a id="dev-note"></a>
### 开发备注

无。

---
description: "面向工作区的办公专家库与版本编辑器。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-office-experts

[English](README.md) | 中文

<a id="summary"></a>
## 概述

创建、复制及编辑办公专家，并在所选工作区启动任务。启动前显示缺失依赖，保存失败后草稿仍保留在编辑器中。

<a id="table-of-contents"></a>
## 目录

- [使用此包](#use-this-package)
- [实现说明](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用此包

从办公侧栏打开“专家”。选择工作区，填写名称和角色指令，再选择现有能力。复制会打开新草稿；保存编辑会创建新版本。启动会检查依赖并打开普通空白任务，再从对话中提交指令。停用阻止新任务；删除需要确认并保留历史任务。

<a id="understand-the-implementation"></a>
## 实现说明

<details>
<summary>实现细节 — 点击展开</summary>

插件贡献带键的主面板和侧栏入口。类型化 Remote 操作分类失败，不显示原始诊断。保存失败保留草稿，过期写入需要重新加载专家。移除正在显示的插件会返回对话。[主机服务](../../preset/office-experts/README.zh.md)拥有持久化和执行策略。

</details>

<a id="model-experience"></a>
## 模型体验

无直接影响，页面只编辑定义和创建空白任务，由主机 preset 提供模型上下文。

#### KV 缓存影响

打开或编辑页面不发起模型请求，也不改变已有 Session 的提示词。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 草稿仅属于已挂载的编辑器，不持久保存。技能和连接器选项引用现有安装项，此页面不负责安装或授权。传输失败时写入可能已提交，请刷新核对保存状态后重试。

<a id="dev-note"></a>
### 开发备注

无。

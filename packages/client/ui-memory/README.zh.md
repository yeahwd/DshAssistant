---
description: "记忆编辑器、范围选择、删除确认及编辑冲突恢复。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-memory

[English](README.md) | 中文

## 概述

在同一页面管理个人与项目记忆。保存或删除前可阅读范围与历史提示。办公组合提供所需服务。

## 目录

- [使用此包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与待办工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用此包

在可选的[办公组合](../../bundle/office-app/README.zh.md)中打开“记忆”。选择个人范围或现有工作区，填写主题和事实后保存。“纠正”替换一条记忆；条目与范围开关可停用后续检索而不删除内容。删除需要确认。

提取默认关闭。勾选试用开关后，助手可以在该范围提取候选。候选显示“待确认”，点击“确认并使用”或纠正时勾选“使用这条记忆”后才生效。任务中产生的候选需刷新查看。关闭提取保留候选和已确认事实。

页面解释范围优先级、敏感内容拒绝和历史保留。过期编辑会保留草稿并阻止盲目重试：复制草稿、取消编辑后刷新。编辑或写入期间范围选择器保持锁定。读取失败会隐藏旧范围数据并提供刷新操作。

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 — 点击展开</summary>

插件通过既有插槽注册导航和主面板。普通回调调用生成的[个人记忆](../../context/personal-memory/README.zh.md)远程 API。组件内部草稿与带范围标记的读取结果防止切换后显示旧范围。卸载移除贡献并忽略迟到的界面结果；已确认写入仍然持久保存。

</details>

<a id="model-experience"></a>
## 模型体验

间接影响模型，通过 personal-memory 使用明确保存的事实。

#### KV 缓存影响

打开页面或编辑草稿不改变模型输入。只有已提交修改可能改变后续召回上下文；请求历史行为由服务负责。

## 已知限制与待办工作

<a id="known-limitations-and-deferred-work"></a>

- 其他窗口中的修改需要刷新才能显示；修订号阻止过期写入。草稿只属于已挂载页面，离开页面会丢失。

<a id="dev-note"></a>
### 开发备注

无。

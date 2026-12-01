---
description: "资料来源、索引、检索与版本校验引用。"
kind: "package-reference"
---

# @deepseek-ai/dsh-library

[English](README.md) | 中文

## 概述

通过资料库接口管理来源登记和带版本的引用。办公组合提供本地实现，其他存储提供者可以实现相同操作。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [Model Experience](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

在可选[办公组合](../../bundle/office-app/README.zh.md)中打开“资料库与搜索”，选择项目、导入相对路径及分类，再搜索。远程管理和检索仅对本机所有者开放。重复导入路径会保留来源身份并更新分类；移除登记会保留原文件和历史会话摘录。

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

服务将存储和访问检查交给一个已注册提供者，解析器保留原始行号。提供者及解析器注册均返回清理函数，由调用方通过 Cordis effect 持有。提供者缺失时明确失败。[本地资料库](../library-local/README.zh.md)负责文件新鲜度，[资料库工具](../library-tools/README.zh.md)负责任务范围及模型输出。

</details>

运维人员设置 DSH_WORKPLACE_LIBRARY_URL 后，办公资料库页显示[团队资料库](../../storage/storage-workplace/README.zh.md#collaboration)入口。成员在团队资料库单独登录，以组织账号的权限访问共享资料。


只读资料源通过 `registerCollection` 注册，提供者在检索前核验工作区授权，并按原版本与行号解析引用。引用携带资料源名称，两个来源使用相同文档 ID 时仍可区分。注销资料源会使其引用失效。

<a id="model-experience"></a>
## Model Experience

### 检索内容

#### What the model sees

`search_library` 是检索消费者。仅此消费者向模型发送摘录；管理操作不增加模型输入。

#### Token effect

注册和页面操作本身不增加令牌。工具按需返回受配置限制的摘录及来源元数据，结果进入会话历史。

#### KV Cache effect

工具可用性会改变请求中的工具声明；检索结果追加到历史，不重写已记录的请求。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 本地索引仅服务本机所有者。ima、乐享远程提供者尚未接入。

<a id="dev-note"></a>
### 开发备注

无。

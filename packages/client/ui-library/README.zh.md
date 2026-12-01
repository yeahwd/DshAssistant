---
description: "资料来源、索引、检索与版本校验引用。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-library

[English](README.md) | 中文

## 概述

导入并分类项目文本、检查索引失败，同时检索资料库来源及可访问会话。打开引用可验证当前内容与位置。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [Model Experience](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

在[办公组合](../../bundle/office-app/README.zh.md)中打开“资料库与搜索”。选择资料库所属项目，填写相对路径及可选分类后导入。搜索将项目资料库或文件结果与所有可访问项目的会话分组显示。移除来源需要确认，并保留原文件。请求失败会保留输入并提供刷新。

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

页面使用现有主区域、侧栏插槽和生成的远程回调。引用详情复用共享资源模型的 `dsh-resource://library/` 协议；每次显式打开都选择新的校验批次。资源失败时绝不把保留值展示为已验证摘录。卸载忽略页面迟到结果，但主机已经接收的修改仍可能完成。

</details>

运维人员设置 DSH_WORKPLACE_LIBRARY_URL 后，办公资料库页显示[团队资料库](../../storage/storage-workplace/README.zh.md#collaboration)入口。成员在团队资料库单独登录，以组织账号的权限访问共享资料。

<a id="model-experience"></a>
## Model Experience

### 检索内容

#### What the model sees

仅 `search_library` 和 `read_library_source` 向模型发送摘录。打开或搜索页面不增加模型输入。

#### Token effect

注册和页面操作本身不增加令牌。工具按需返回受配置限制的摘录及来源元数据，结果进入会话历史。

#### KV Cache effect

工具可用性会改变请求中的工具声明；检索结果追加到历史，不重写已记录的请求。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 结果是上次搜索的快照；来源变化后请选择“验证引用”或重新搜索。此页面不替换现有侧栏会话搜索。草稿仅在页面内保存，离开后会丢失。

<a id="dev-note"></a>
### 开发备注

无。

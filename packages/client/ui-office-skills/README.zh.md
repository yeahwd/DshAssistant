---
description: "浏览搜索已安装技能指令，导入本地副本并管理版本。打开专家编辑器为专家选择技能，或前往插件管理器管理可执行扩展。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-office-skills

[English](README.md) | 中文

<a id="summary"></a>
## 概述

浏览搜索已安装技能指令，导入本地副本并管理版本。打开专家编辑器为专家选择技能，或前往插件管理器管理可执行扩展。

<a id="table-of-contents"></a>
## 目录

- [使用此包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用此包

办公组合提供技能页面。选择工作区查看已有来源，填写 Host 目录路径导入或更新，并核对已安装版本与缺失依赖。移除前会确认。操作失败保留路径并刷新实际安装状态，响应中断时明确要求先核对结果再重试。

“导入前检查”展示静态提示项及检查局限。“版本历史”允许所有者读取早期指令。两项操作均不执行技能，也不改变工具权限。

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

类型化 Remote 回调为页面提供数据。本地状态保存搜索及私有输入，插槽副作用负责导航、字典与卸载。专家编辑及插件安装流程仍由现有页面负责。

</details>

<a id="model-experience"></a>
## 模型体验

间接影响来自托管技能提供者，页面本身不增加模型输入。

#### KV 缓存影响

浏览搜索不改变请求，更新或禁用技能会影响后续目录发布及指令加载。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 本地路径指运行 Host 的电脑，不是远程浏览器设备。外部文件系统条目只读。页面进入或手动刷新时更新可用性，其他窗口可能改变状态，版本检查会拒绝过期修改。

<a id="dev-note"></a>
### 开发备注

无。

---
description: "基于现有 preset 与存储服务的版本化办公专家。"
kind: "package-reference"
---

# @deepseek-ai/dsh-office-experts

[English](README.md) | 中文

<a id="summary"></a>

受管理账号引用使用 `connector:<id>`，不带前缀的名称选择已有 MCP 服务。准备任务和每次模型步骤都要求所选连接就绪，每个操作仍检查自身所需范围。

## 概述

保存包含明确技能和连接器选择的可复用角色。专家编辑或删除后，每个任务仍保留所选版本。可选办公组合提供编辑器和服务。

<a id="table-of-contents"></a>
## 目录

- [使用此包](#use-this-package)
- [实现说明](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用此包

可选的[办公组合](../../bundle/office-app/README.zh.md)挂载 `ctx.officeExperts`。创建或保存名称、按字面处理的角色指令、技能名称、连接器身份和本地文件/终端能力。`prepare` 在普通 Session 创建前检查所选工作区与依赖。停用、删除和被替代的版本不能启动新任务。创建及每个模型步骤再次检查依赖；缺失技能或断开的连接器会停止执行。

在 office-experts 条目上将 `instructionMaxBytes` 设置为每条工作区指令链的正数字节上限。办公组合设置为 65536。版本挂载时应用此部署设置。

已启用专家的当前版本通过 `schedule/presets` 提供给自动化任务。保存后的计划在重启后保留精确的 preset id；创建会话时采用与交互任务相同的专家可用性和依赖检查。更新或停用该版本可能使后续定时会话被拒绝。

在办公对话的模型菜单中启用**智能体团队协作**，提供完整材料并要求专家团评审。协调者把事实分析、风险审阅和编辑分别委派给三个新的纯文本子会话。每位专家收到材料及自己的分工。团队面板展示子会话与共享任务，报告保存在相应子会话。协调者合并完全相同的报告，保留每位贡献者的角色。失败、中断和超时的评审会与成功报告一同保留，可供后续处理。

<a id="understand-the-implementation"></a>
## 实现说明

<details>
<summary>实现细节 — 点击展开</summary>

每次保存向 `office_experts` 存储域追加不可变配置。冲突令牌保护并发编辑。删除写入墓碑记录；启动时注册所有保留版本，由现有 Session 格式保存其 preset ID。Agent 作用域内的技能发现、工具可见性、执行检查和 MCP 指令过滤落实各版本配置。访问仍受现有权限和文件系统服务控制。UI 将复制后的草稿作为新专家提交。 卸载会拒绝新写入，等待已接收写入结束并移除预设注册，最后关闭存储域。

</details>

<a id="model-experience"></a>
## 模型体验

间接通过 preset 角色指令、所选技能提供者和允许的工具定义影响模型。

#### KV 缓存影响

已有 Session 保留版本身份，保存其他版本不会为它增加请求 token。引用的技能内容或连接器 schema 变化可改变后续请求内容，并使相应缓存前缀失效。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 版本保留引用，不复制技能文件或连接器安装。缺失依赖需要使用者恢复。不开放连接器资源工具，仅开放选定连接器的工具。终端权限允许调用其他本地程序，不构成针对这些程序的沙箱。关闭办公组合保留记录和日志；恢复组合前无法冷启动专家历史任务。

<a id="dev-note"></a>
### 开发备注

无。

---
description: "导入本地技能指令、查看缺失程序，并在替换被拒绝时保留已安装版本。启停及移除结果在办公配置重启后保持。"
kind: "package-reference"
---

# @deepseek-ai/dsh-office-skills

[English](README.md) | 中文

<a id="summary"></a>
## 概述

导入本地技能指令、查看缺失程序，并在替换被拒绝时保留已安装版本。启停及移除结果在办公配置重启后保持。

<a id="table-of-contents"></a>
## 目录

- [使用此包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用此包

[办公组合](../../bundle/office-app/README.zh.md)提供技能库。使用 Host 上包含 `SKILL.md` 的绝对目录或该文件路径导入。导入会复制配套文件，不运行脚本。前置信息中的技能名称是调用身份，独立的技能库身份及冲突标记保护编辑。更新必须保留同名，并追加编号版本。已有文件系统技能只读；可执行 npm 包使用现有插件管理器。

在 `metadata.dsh.requires` 中声明依赖：`commands` 填写程序名称，`bundles` 填写需要启用的组合包名称。缺失依赖时安装记录显示为不可用，并从发现及直接加载中排除。检查使用当前 Host 的子进程提供者和实时插件清单。专家准备及每次模型步骤通过既有技能服务重新检查。

导入前检查本地技能包，可查看带文件和行号的可执行资源、部分指令模式及缺失依赖。检查不安装或执行资源，可能漏报风险或误报无害文字；空结果不是安全认证，也不授予执行权限。版本历史展示保留的指令，不改变当前选定版本。

配置正数 `maxFiles`、`maxBytes` 和 `maxInstructionBytes` 限额。可选的 `directory` 指定私有资源目录，省略时使用 `$DSH_HOME/office-skills`。备份时同时保存导入资源和 `office_skills` 存储域。重新启用组合可恢复保留的安装。移除技能会阻止后续调用，但保留任务历史引用的资源。

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

文件系统技能提供者先验证复制的目录，随后一次元数据写入选定当前版本。验证或写入失败只清理未发布目录。写入串行执行，并在卸载关闭存储前完成。提交及模型步骤前使目录缓存失效，直接加载重新核对依赖。共享会话访客不能访问管理接口。

</details>

<a id="model-experience"></a>
## 模型体验

间接影响，通过现有技能目录和已记录的指令加载产生。

#### KV 缓存影响

可用技能描述或已加载指令的变更会影响后续请求内容。只导入而不调用不会向请求加入指令正文。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 导入仅接受本地目录，不支持压缩包或远程市场。符号链接及特殊文件被拒绝。依赖检查确认程序存在和插件已激活，不验证程序版本兼容性或远程工作区就绪情况。禁用后已加载的指令仍保留在任务历史中。资源和移除记录保留且不自动回收；导入中断可能留下未发布目录。非托管文件系统来源沿用原有依赖语义。

<a id="dev-note"></a>
### 开发备注

无。

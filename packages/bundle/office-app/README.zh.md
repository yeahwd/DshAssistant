---
description: "在 Web 上按需启用办公预设，供从已准备好的源码工作区组合独立 profile 的用户参考。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-office-app

[English](README.md) | 中文


组合包含连接器管理服务和页面，默认不配置账号。通过 `connector-oauth` 配置 OAuth 端点和私有凭据引用；未知写入在外部核查前保持阻止状态。已有 MCP 服务继续使用原管理器。

[飞书提供者](../../connector/connector-feishu/README.zh.md)同样默认不配置账号；授权前需指定专用日历、文档和群聊资源。

## 概述

这个可选 bundle 为 Web profile 添加 `office` 智能体预设和办公首页，并将该预设设为配置默认值。它将现有的文件、命令、技能、提问及交付物工具与办公助手角色组合使用。普通内置 profile 不包含这一层。按照[办公 profile 指南](../../../docs/user/guide/office-profile.zh.md)安装到独立 profile，或试用源码 overlay。

私有 DOCX 编辑的配置见 [Word 部署说明](../../document/document-editor-office/README.zh.md)。

配置私有编辑器后，办公组合还可通过 **Excel 编辑器** 打开支持的 XLSX。[部署与工作簿范围](../../document/document-editor-office/README.zh.md)

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与待办](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

办公桌面安装包内置本组合与本地化插件名称。本组合在 Web profile 和私有办公桌面中禁用桌面产品分析。

安装版办公桌面通过专用的 workplace 模型路由从集团服务端获取目录。会话模型选择器显示本公司已获授权的模型，客户端用于调用模型的凭据仅限模型目录和推理请求使用。[集团统一模型配置](../../identity/workplace-identity/README.zh.md#use)

启动前将 `DSH_OFFICE_MEDIA_IMAGE`、`DSH_OFFICE_MEDIA_AUDIO`、`DSH_OFFICE_MEDIA_VIDEO` 或 `DSH_OFFICE_MEDIA_DOWNLOAD` 设为 `1`，可分别启用对应能力。生成使用 `MINIMAX_CN_API_KEY` 凭据引用。每次生成或修改都需要确认。停止等待视频后，MiniMax 仍可能计费。在原任务中使用提交调用编号可以继续取回视频。

与组织治理共同部署时，在办公宿主设置 `DSH_WORKPLACE_GOVERNANCE=1`，并在同一 Cordis 上下文安装可信的会话授权提供者。模型和连接器都会拒绝未绑定身份的调用。

[记忆服务](../../context/personal-memory/README.zh.md)及其[页面](../../client/ui-memory/README.zh.md)支持明确保存个人与工作区事实。停用组合保留已存事实及历史请求快照。

组合包含[专家库](../../preset/office-experts/README.zh.md)及其[编辑器](../../client/ui-office-experts/README.zh.md)。仅办公组合启用的全局文件系统技能提供者负责按工作区发现技能；各专家按保存的选项限制发现与执行。

[托管技能库](../../skill/office-skills/README.zh.md)及其[页面](../../client/ui-office-skills/README.zh.md)支持本地导入及版本保留。可执行扩展继续使用现有插件管理器。

独立运行的 Web 办公配置档关闭自动弹出的官方 DeepSeek 凭据对话框。模型设置支持 API 密钥提供者及可选账号路由，办公功能不要求账号服务。设置页底部可创建有记录的模型测试任务，显示图像及上下文信息；工具支持明确保持未验证，需通过文件任务验证。

办公预设包含内置 DOCX、XLSX、PPTX 技能及网页搜索和抓取工具。搜索使用所配置的 Web 提供者及其凭据。将 `DSH_PRIMARY_RUNTIME` 指向已准备的[主运行时](../../skill/tool-workspace-dependencies/README.zh.md)可启用 `load_workspace_dependencies`；未配置时，生成文档需要已有的 Python 环境。可通过 `DSH_BUNDLED_OFFICE_SKILLS`、`DSH_BUNDLED_OFFICE_NODE`、`DSH_BUNDLED_OFFICE_CLI` 选择打包资源；CLI 值为空时禁用渲染操作。

构建源码工作区，从 `web` 初始化独立 profile，再运行 `dsh plugin --profile office add link:<absolute-package-directory>`。[指南](../../../docs/user/guide/office-profile.zh.md)提供完整命令。本包不是 CLI 的内置依赖；本地安装通过已准备好的源码工作区解析依赖。

此层要求按顺序包含 `dsh-base` 和 `dsh-web-app`。它添加 `office` 预设，并将 `agent-preset-registry.config.default` 设为 `office`；用户显式选择的默认预设仍优先。会话存储、工作区访问、权限、模型设置及会话输入继续由原有层负责。

通过 profile 的插件管理器关闭，或运行 `dsh plugin --profile office remove @deepseek-ai/dsh-office-app` 移除。预设和办公界面消失，Web 层的配置默认值与品牌恢复。工作区文件和持久化 Session 保留。继续使用保存了 `office` 预设的 Session 前，需要重新启用此 bundle。

本地自动化复用现有 Schedule 服务，禁止同一任务运行重叠、合并补发最新错过时点，并在投递未确认时持久暂停。恢复结果不明的工作前请阅读 [Schedule 策略](../../schedule/schedule/README.zh.md)。关闭本组合保留底层任务、投递历史、会话及用户文件；任务采用剩余 profile 的策略。

配置私有编辑器后，在文件面板打开 PPTX 并选择**演示文稿编辑器**，可在所选页的副本上审阅 AI 修改。[私有编辑器配置](../../document/document-editor-office/README.zh.md)

设置 `DSH_OFFICE_BROWSER=1` 后，每个新会话使用独立的 Chromium 配置。若浏览器安装在默认位置以外，可用 `DSH_OFFICE_CHROMIUM` 指定可执行文件。在 macOS 上，设置 `DSH_OFFICE_DESKTOP=1` 可为办公预设启用电脑操作。原生助手需要辅助功能和屏幕录制权限。使用 `/device-control permissions` 查看原生助手报告的权限，在 macOS「隐私与安全性」中授权，并在会话内确认目标应用。修改提供者配置后重启办公组合。 浏览器与 macOS 的可选提供者由 dsh 安装包供应。

在会话输入 `/device-control status` 可查看提供者和持有桌面的任务。输入 `/device-control pause` 可接管操作，系统会撤销待确认请求、取消设备调用，并等候这些调用结束后释放办公桌面。每次导航或输入均需用户单次确认。拒绝、调用中断或设备返回操作失败时会暂停自动化。检查页面或窗口后，可输入 `/device-control resume` 接受新操作。浏览器连接丢失后，新建或重新激活会话以取得新浏览器配置。重试前请向站点核对已发出的提交。

需要三位专家共同评审时，在模型菜单启用**智能体团队协作**，将材料交给办公助手并要求专家团评审。协调者调用现有共享任务板和本地子智能体。可在办公预设的 expert-team 配置项配置成员名称、分工及等待时限。停用该项可关闭新评审，保留 office-team-member 预设可继续打开历史子会话。

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 — 点击展开</summary>

[`cordis.patch.yml`](cordis.patch.yml)负责注册表配置和 `preset-office` 条目。[示例 overlay](../../../apps/cli/config/examples/office.patch.yml)链接到同一文档。一次启动选择安装或 overlay 其中一种方式；同时使用会重复添加预设条目。补丁条目替换目标的整个配置，因此后续覆盖必须完整列出所需设置。

预设在智能体作用域内挂载现有插件。macOS/Linux 使用 Bash，Windows 使用 PowerShell。角色前缀为 `You are an office assistant powered by the {{model}} model.`，占位符由 persona 插件解析。本包[入口](src/index.ts)不提供运行时 API。

</details>

[资料库页面](../../client/ui-library/README.zh.md)可导入项目文本，并分组检索来源引用与会话。本地提供者和工具随组合卸载，原文件及来源登记会保留。

在会话文件面板中打开 Markdown 文件，从查看方式菜单进入 [Markdown 编辑器](../../client/ui-document-edit/README.zh.md)，即可保存手动修改或审阅所选段落的改写建议。

<a id="further-exploration"></a>
## 延伸阅读

- [Bundle 索引](../README.zh.md) — 应用组合层。
- [Profile 组合](../../boot/app-boot/README.zh.md) — 初始化及层顺序。
- [智能体预设](../../preset/agent-preset/README.zh.md) — 作用域组合与释放。

私有模型适配器为每次发起的推理调用添加请求编号，网关用它将传输重试关联到同一请求。

<a id="model-experience"></a>
## 模型体验

通过每个插入条目所属的包间接影响模型；具体模型可见行为由各包负责。

#### KV Cache 影响

办公助手角色会改变组合后的系统前缀。工具 schema 和后续请求头由所选插件负责。

## 已知限制与待办

<a id="known-limitations-and-deferred-work"></a>

- [办公首页](../../client/ui-office-home/README.zh.md)提供可编辑模板和最近工作，不包含 Office 文档编辑器。独立运行的 Web 配置档使用 Web 模型设置。
- 本地包链接要求源码工作区持续可用。
- 移除 bundle 会保留历史，但不会为其中保存的预设提供替代实现。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>

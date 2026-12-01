# DshAssistant

[English](README.md) | 中文

## 概要

DshAssistant 是面向文件办公任务和企业私有化部署的 AI 工作台，基于 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 及其 Cordis 插件架构。你可以在 Web 工作台处理任务，通过 Office profile 配置可复用的助手，或部署集团管理台管理跨公司访问。

## 功能

| 领域 | 支持的操作 |
| --- | --- |
| Web 工作台 | 按工作区组织任务，让智能体处理本地文件，检查交付物并重新打开历史任务。[Web UI 指南](docs/user/guide/index.zh.md) |
| Office profile | 配置模型，创建带版本的专家，导入技能，并使用已配置的 OAuth 连接。[办公 profile 指南](docs/user/guide/office-profile.zh.md) |
| Office 文档编辑 | 配置私有 ONLYOFFICE 服务后，可在工作副本中编辑受支持的 DOCX、XLSX 和 PPTX 文件。[编辑器配置与格式支持](packages/document/document-editor-office/README.zh.md) |
| 集团管理 | 管理公司、部门、成员、角色和席位，向具备权限的员工发布已审批的模型和文档助手，并查看用量与审计记录。[集团管理台指南](docs/user/guide/group-console.zh.md) |
| 私有办公部署 | 在单主机上运行文档作业，分享 Markdown 和纯文本供团队审阅。[部署与恢复](docs/user/guide/office-profile.zh.md) |

<a id="run"></a>

## 运行

从源码启动需要 Node.js 24.9 或更高版本、pnpm 11.28.5，以及本仓库的访问权限。运行前请阅读[安全说明](SAFETY.zh.md)。

<a id="run-from-source"></a>

### 从源码运行

```sh
git clone https://github.com/yeahwd/DshAssistant.git
cd DshAssistant
pnpm install
pnpm run build
pnpm dsh web --no-open
```

在浏览器中打开启动器输出的地址。在**设置 → 模型**中配置模型，然后添加工作区并启动任务。需要办公能力时，按[办公 profile 配置指南](docs/user/guide/office-profile.zh.md)启用相应功能。

## 部署范围

本仓库处于开发者预览阶段。Office 文档编辑依赖已配置的 ONLYOFFICE Docs Developer 服务及 Automation API 权限。Office 原生协同编辑、移动真机流程、公网分发和支付需要单独验收。[办公 profile 部署指南](docs/user/guide/office-profile.zh.md)

## 开发

[架构文档](docs/architecture.zh.md)介绍 profile 和插件组合，[开发指南](docs/development.zh.md)提供构建与测试命令，[贡献指南](CONTRIBUTING.zh.md)说明贡献约定。

## 许可证与上游

DshAssistant 基于 DeepSeek AI 开发的 DeepSeek Harness。插件系统使用 [Cordis](https://github.com/cordiverse/cordis)。

本仓库采用 [MIT 许可证](LICENSE)。依赖项的许可信息见[第三方声明](THIRD_PARTY_NOTICES.md)。

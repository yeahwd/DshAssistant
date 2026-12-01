# DshAssistant

English | [中文](README.zh.md)

## Summary

DshAssistant is an AI workspace for file-based office tasks and private workplace deployments. It builds on [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) and its Cordis plugin architecture. Use the Web workspace to run tasks, add the Office profile for reusable assistants, or deploy the group console to govern access across companies.

## Capabilities

| Area | What you can do |
| --- | --- |
| Web workspace | Organize tasks by workspace, run an agent on local files, review its outputs, and reopen task history. [Web UI guide](docs/user/guide/index.md) |
| Office profile | Configure models, create versioned experts, import skills, and use configured OAuth connections. [Office profile guide](docs/user/guide/office-profile.md) |
| Document editing | Edit supported DOCX, XLSX, and PPTX files in working copies with a configured private ONLYOFFICE deployment. [Editor setup and file support](packages/document/document-editor-office/README.md) |
| Group administration | Manage companies, departments, members, roles, and seats. Publish approved models and document assistants to eligible employees, and inspect usage and audit records. [Group console guide](docs/user/guide/group-console.md) |
| Private workplace | Run document jobs on a single host and share Markdown and plain-text documents for team review. [Deployment and recovery](docs/user/guide/office-profile.md) |

## Run

The source checkout requires Node.js 24.9 or later, pnpm 11.28.5, and access to this repository. Review the [safety notice](SAFETY.md) before running the application.

### Run from source

```sh
git clone https://github.com/yeahwd/DshAssistant.git
cd DshAssistant
pnpm install
pnpm run build
pnpm dsh web --no-open
```

Open the URL printed by the launcher. Configure a model in **Settings → Models**, then add a workspace and start a task. For office-specific features, follow the [Office profile setup](docs/user/guide/office-profile.md).

## Deployment scope

This repository is a developer preview. Office editing requires a configured ONLYOFFICE Docs Developer deployment with Automation API access. Native Office co-editing, mobile workflows on physical devices, public distribution, and payment processing require separate qualification. [Office profile deployment guide](docs/user/guide/office-profile.md)

## Development

See [architecture](docs/architecture.md) for profiles and plugin composition, the [development guide](docs/development.md) for build and test commands, and [CONTRIBUTING.md](CONTRIBUTING.md) for contribution conventions.

## License and upstream

DshAssistant builds on DeepSeek Harness, developed by DeepSeek AI. Its plugin system uses [Cordis](https://github.com/cordiverse/cordis).

The repository is licensed under the [MIT License](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for dependency licenses.

---
description: "Optional office preset over Web, for users composing a separate profile from a prepared source checkout."
kind: "package-bundle"
---

# @deepseek-ai/dsh-office-app

English | [中文](README.zh.md)


The connection owner and management page are included with no configured accounts. Configure OAuth endpoints and private credential references through `connector-oauth`; unknown writes remain blocked until external reconciliation. Existing MCP servers keep their existing manager.

The [Feishu provider](../../connector/connector-feishu/README.md) also loads without accounts; configure dedicated calendar, document and chat resources before authorization.

## Summary

This optional bundle adds an `office` agent preset and an office home to a Web profile, and makes that preset the configured default. It combines existing file, shell, skill, question, and deliverable tools with an office assistant persona. Ordinary shipped profiles do not include this layer. Follow the [office profile guide](../../../docs/user/guide/office-profile.md) to install it into a separate profile or try its source overlay.

Private DOCX editing is available via the [Word deployment settings](../../document/document-editor-office/README.md).

The office profile also offers **Spreadsheet editor** for a supported XLSX when the private editor is configured. [Setup and supported workbooks](../../document/document-editor-office/README.md)

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

The Office Desktop installer includes this bundle and its translated plugin name. The bundle disables desktop product analytics in Web profiles and private Office Desktop.

Installed Office Desktop loads the company catalog through the workplace model route. The conversation picker lists authorized models. Its inference credential grants access only to the model catalog and inference endpoint. [Group model configuration](../../identity/workplace-identity/README.md#use)

Enable media per capability with `DSH_OFFICE_MEDIA_IMAGE`, `DSH_OFFICE_MEDIA_AUDIO`, `DSH_OFFICE_MEDIA_VIDEO`, or `DSH_OFFICE_MEDIA_DOWNLOAD` set to `1` before launch. Generation uses the `MINIMAX_CN_API_KEY` credential reference. Each new generation or revision asks for approval. Stopping a submitted video stops local waiting and MiniMax may still charge. Use its submission call ID to retrieve it in the same task.

When deployed with workplace governance, set `DSH_WORKPLACE_GOVERNANCE=1` on the office host and install its trusted session admission provider in the same Cordis context. Model requests and connector actions refuse unbound calls.

The [memory service](../../context/personal-memory/README.md) and its [page](../../client/ui-memory/README.md) support explicit personal and workspace facts. Disabling the bundle retains saved facts and historical request snapshots.

The composition includes the [expert library](../../preset/office-experts/README.md) and its [editor](../../client/ui-office-experts/README.md). A global office-only filesystem skill provider supplies workspace-aware discovery; each expert limits discovery and execution to its saved selections.

The [managed instruction library](../../skill/office-skills/README.md) and its [page](../../client/ui-office-skills/README.md) support local imports and retained versions. Executable extensions continue through the existing plugin manager.

The standalone Web office profile disables the automatic official-DeepSeek credential dialog. Models settings supports API-key providers and an optional account route; office use requires no account service. The footer creates recorded model checks and shows image/context facts, while tool support remains unverified until exercised by a file task.

The office preset includes the bundled DOCX, XLSX and PPTX skills and web search/fetch tools. Search uses the configured Web provider and its credentials. Set `DSH_PRIMARY_RUNTIME` to a prepared [primary runtime](../../skill/tool-workspace-dependencies/README.md) to expose `load_workspace_dependencies`; without it, authoring requires an already configured Python environment. Optional `DSH_BUNDLED_OFFICE_SKILLS`, `DSH_BUNDLED_OFFICE_NODE` and `DSH_BUNDLED_OFFICE_CLI` values select packaged resources; an empty CLI value disables rendering operations.

Build the checkout, initialize a separate profile from `web`, then run `dsh plugin --profile office add link:<absolute-package-directory>`. The [guide](../../../docs/user/guide/office-profile.md) gives the complete commands. This package is not an in-box CLI dependency; local installation resolves its dependencies from the prepared checkout.

The layer requires `dsh-base` followed by `dsh-web-app`. It adds the `office` preset and sets `agent-preset-registry.config.default` to `office`; an explicit user-selected default still takes precedence. Session storage, workspace access, permissions, model settings, and conversation input remain owned by those existing layers.

Disable it through the profile's plugin manager or remove it with `dsh plugin --profile office remove @deepseek-ai/dsh-office-app`. The preset and office UI disappear, and the Web layer's configured default and branding return. Workspace files and persisted Sessions remain. Re-enable the bundle before continuing a Session that names the `office` preset.

Local automation uses the existing Schedule service with forbidden overlapping runs, latest-only catch-up, and durable pause after unconfirmed delivery. See [Schedule policies](../../schedule/schedule/README.md) before resuming uncertain work. Disabling this bundle keeps the underlying tasks, delivery history, conversations and user files; tasks follow the remaining profile policy.

With the private editor configured, open a PPTX from Files and choose **Presentation editor** to review AI changes on a copy of the selected page. [Private editor setup](../../document/document-editor-office/README.md)

Set `DSH_OFFICE_BROWSER=1` to launch a separate Chromium profile for each new Session. Set `DSH_OFFICE_CHROMIUM` to the executable if the browser is installed outside the default location. On macOS, `DSH_OFFICE_DESKTOP=1` enables Computer Use for the office preset. The helper requires Accessibility and Screen Recording permissions. Use `/device-control permissions` to check the native helper’s observations. Grant system access in macOS Privacy & Security and approve the target application in the conversation. Restart the office profile after changing provider configuration. The dsh installation supplies the optional browser and macOS providers.

Use `/device-control status` to see the providers and the task holding the desktop. Use `/device-control pause` for manual takeover. It withdraws pending approvals, cancels device calls and waits for them to settle before releasing the office desktop. Each navigation or input requires a one-time decision. Rejection, interruption or a reported device failure pauses automation. Inspect the page or window before choosing `/device-control resume` to admit new calls. To recover a lost browser connection, create or reactivate a Session with a fresh browser profile. Check the site for submissions already delivered before retrying.

For a three-expert review, enable **Agent teamwork** in the model menu and ask the office assistant to review the supplied material with its expert team. The scoped coordinator calls the existing shared board and local subagents. Configure the member names, assignments and maximum wait on the expert-team row in the office preset. Disable that row to stop offering new reviews. Keep the office-team-member preset available for historical child Sessions.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

[`cordis.patch.yml`](cordis.patch.yml) owns the registry configuration and `preset-office` row. The [example overlay](../../../apps/cli/config/examples/office.patch.yml) links to that same document. Choose installation or the overlay for an invocation; applying both duplicates the preset row. Patch entries replace the target's entire configuration, so later overrides must restate required settings.

The preset mounts existing plugins in its agent scope. Bash applies on macOS/Linux and PowerShell on Windows. The persona prefix is `You are an office assistant powered by the {{model}} model.`; the persona plugin resolves the placeholder. The package [entry](src/index.ts) exposes no runtime API.

</details>

The [library page](../../client/ui-library/README.md) imports project text and searches source citations alongside conversations. The local provider and tools unload with this bundle while retaining original files and registrations.

Open a Markdown file in the Session file panel and choose [Markdown editor](../../client/ui-document-edit/README.md) from the viewer menu to save manual edits or review a replacement for the selected passage.

<a id="further-exploration"></a>
## Further Exploration

- [Bundle map](../README.md) — application layers.
- [Profile composition](../../boot/app-boot/README.md) — initialization and layer order.
- [Agent presets](../../preset/agent-preset/README.md) — scoped composition and disposal.

The private model adapter assigns a request identifier to each outgoing inference call. The gateway uses this identifier to associate transport retries with the original request.

<a id="model-experience"></a>
## Model Experience

Indirectly, through each inserted row's package, which owns that row's model-facing behavior.

#### KV Cache effect

The office persona changes the assembled system prefix. Tool schemas and subsequent request headers are owned by the selected plugins.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The [office home](../../client/ui-office-home/README.md) supplies editable templates and recent work. It is not an Office document editor. The standalone Web profile uses Web model settings.
- Local package links require the checkout to remain available.
- Removing the bundle preserves history but does not provide a replacement for its saved preset.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>

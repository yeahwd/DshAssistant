---
description: "Versioned office experts over the existing preset and storage services."
kind: "package-reference"
---

# @deepseek-ai/dsh-office-experts

English | [中文](README.zh.md)

<a id="summary"></a>

Managed account references use `connector:<id>`; unprefixed names select existing MCP servers. Preparation and every model step require the selected connection to be ready, while each action still checks its own scopes.

## Summary

Save reusable roles with explicit skills and connections. Each task keeps its selected version after the expert is edited or deleted. The optional office bundle supplies the editor and services.

<a id="table-of-contents"></a>
## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

The optional [office bundle](../../bundle/office-app/README.md) mounts `ctx.officeExperts`. Create or save a name, literal role instructions, skill names, connector identities and local file/shell capabilities. `prepare` checks the selected workspace and dependencies before ordinary Session creation. Disabled, deleted and superseded versions reject new tasks. Creation and every model step repeat dependency checks; missing skills or disconnected connectors stop execution.

Set `instructionMaxBytes` on the office-experts row to the positive byte limit for each workspace instruction chain. The office bundle sets 65536. This deployment setting applies when a version is mounted.

Enabled current expert versions are offered to Schedule through `schedule/presets`. A saved automation keeps its exact preset id across restart; creating its Session runs the same expert availability and dependency checks as an interactive task. Updating or disabling that version can refuse a future scheduled Session.

In an office conversation, enable **Agent teamwork** in the model menu and ask for an expert team review of a self-contained brief. The coordinator delegates factual analysis, risk review and editing to three fresh text-only Sessions. Each child receives the brief and its assignment. The team panel shows the child Sessions and shared tasks. Each child Session retains its report. The coordinator groups identical reports and credits every contributing role. Failed, interrupted and timed-out reviews remain visible for follow-up alongside completed reports.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Each save appends an immutable configuration in the `office_experts` storage domain. A conflict token protects concurrent edits. Deletion writes a tombstone; startup registers all retained versions, whose preset IDs are stored by the existing Session format. Agent-scoped skill discovery, tool visibility, execution guards and MCP instruction filtering enforce each version. Existing permission and filesystem services still govern access. The UI owns copying by submitting an edited draft as a new expert. Unload rejects new writes, drains accepted writes and removes preset publications before closing the storage domain.

</details>

<a id="model-experience"></a>
## Model Experience

Indirectly, through the preset persona, selected skill provider and admitted tool definitions.

#### KV Cache effect

An existing Session retains its version identity. Saving another version adds no request tokens to it. Changes to referenced skill contents or connector schemas can change future request content and invalidate the affected cache prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Versions retain references, not copies of skill files or connector installations. Restoring missing dependencies remains an operator task. Connector resource tools are excluded; selected connector tools remain available. Shell access permits other local programs and is not a sandbox for those programs. Disabling the office bundle keeps records and logs but makes cold expert recovery unavailable until the bundle is restored.

<a id="dev-note"></a>
### Dev Note

None.

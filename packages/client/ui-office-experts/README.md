---
description: "Workspace-aware office expert library and version editor."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-office-experts

English | [中文](README.zh.md)

<a id="summary"></a>
## Summary

Create, copy and edit office experts, then start tasks in a selected workspace. Missing dependencies are shown before startup. Drafts remain in the editor after a failed save.

<a id="table-of-contents"></a>
## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

Open Experts in the office sidebar. Choose a workspace, create a name and role instructions, and select existing capabilities. Copy opens a new draft; saving an edit creates a new version. Starting checks dependencies and opens an ordinary blank task. Submit its prompt in the conversation. Disable stops new launches; delete requires confirmation and keeps historical tasks.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The plugin contributes a keyed main panel and sidebar entry. Typed Remote operations classify failures without displaying raw diagnostics. Failed saves retain the draft, and stale writes require reloading the expert. Removing the active plugin returns to the conversation. The [host service](../../preset/office-experts/README.md) owns persistence and execution policy.

</details>

<a id="model-experience"></a>
## Model Experience

None, as the page only edits definitions and creates blank tasks; the host preset supplies model context.

#### KV Cache effect

Opening or editing the page makes no model request and does not alter an existing Session prompt.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Drafts are private to the mounted editor and are not durable. Skill and connector choices refer to existing installations; this page does not install or authorize them. A failed transport may have committed a write: refresh and inspect the saved state before retrying.

<a id="dev-note"></a>
### Dev Note

None.

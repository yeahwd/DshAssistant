---
description: "Browse and search installed skill instructions, import a local copy, and manage its versions. Open the expert editor to choose skills per expert, or the plugin manager for executable extensions."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-office-skills

English | [中文](README.zh.md)

<a id="summary"></a>
## Summary

Browse and search installed skill instructions, import a local copy, and manage its versions. Open the expert editor to choose skills per expert, or the plugin manager for executable extensions.

<a id="table-of-contents"></a>
## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

The optional office bundle adds a Skills page. Choose a workspace for existing source discovery, enter a Host folder path to import or update, and inspect the installed version and missing prerequisites. Removal asks for confirmation. Failed operations retain the path and refresh installed state; an interrupted response explicitly asks the person to verify the result before retrying.

Inspect before importing shows static review indicators and their limitations. Version history lets the owner read earlier instructions. Neither action executes a skill or changes tool permissions.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Typed Remote callbacks supply the page. Local state owns search and private inputs; slot effects own navigation, dictionaries and teardown. The existing expert editor and plugin manager remain the owners of their workflows.

</details>

<a id="model-experience"></a>
## Model Experience

Indirectly, through the managed skill provider; the page itself adds no model input.

#### KV Cache effect

Browsing and searching do not change requests. Updating or disabling skills affects later catalog publication and instruction loads.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Local paths refer to the computer running the Host, not a remote browser device. External filesystem entries are read-only. Availability is refreshed on page entry or explicit refresh; other windows may change it, and revision checks reject stale mutations.

<a id="dev-note"></a>
### Dev Note

None.

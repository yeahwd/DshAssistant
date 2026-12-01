---
description: "Memory editor, scope selection, deletion confirmation and recovery from conflicting edits."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-memory

English | [中文](README.zh.md)

## Summary

Manage personal and workspace memories from one page. Read the scope and history notice before saving or deleting. The office bundle provides the required service.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

Open Memory in the optional [office bundle](../../bundle/office-app/README.md). Select personal scope or an existing workspace, add a topic and fact, then save. Correct replaces one entry, while per-entry and scope controls disable later recall without deletion. Deletion requires confirmation.

Extraction is off by default. Enable the trial checkbox to let the assistant propose candidates in this scope. Candidates display “Awaiting review” and remain unused until Confirm and use, or correction with Use this memory selected. Refresh to see candidates created during a task. Turning extraction off retains candidates and accepted facts.

The page explains scope priority, sensitive content rejection and retained history. A stale edit retains its draft and blocks blind retries: copy the draft, cancel and refresh. The scope selector remains locked during editing or writes. Read failures hide stale scope data and offer refresh.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The plugin registers navigation and a main panel through existing slots. Plain callbacks call the generated [personal memory](../../context/personal-memory/README.md) Remote API. Component-local drafts and scope-tagged read results prevent an old scope from rendering after selection changes. Unmount removes contributions and ignores late UI results; acknowledged writes remain durable.

</details>

<a id="model-experience"></a>
## Model Experience

Indirectly, through explicitly saved facts consumed by personal-memory.

#### KV Cache effect

Opening or editing a draft does not change model input. Only a committed mutation can change later recalled context; the service owns its request-history behavior.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Changes made in another window require Refresh; revisions prevent stale writes. Drafts are local to the mounted page and are lost when leaving it.

<a id="dev-note"></a>
### Dev Note

None.

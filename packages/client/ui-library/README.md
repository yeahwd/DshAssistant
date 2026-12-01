---
description: "Library sources, indexing, retrieval and version-checked citations."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-library

English | [中文](README.zh.md)

## Summary

Import and categorize project text, inspect indexing failures, and search library sources alongside accessible conversations. Open a citation to verify its current content and location.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

Open Library and search in the [office bundle](../../bundle/office-app/README.md). Choose the library workspace, enter a relative path and optional category, and import. Search groups project library/file results separately from conversations across all accessible workspaces. Removing a source requires confirmation and preserves the original file. Failed requests retain input and offer refresh.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The page uses existing main/sidebar slots and generated Remote callbacks. Citation details use the shared resource model under `dsh-resource://library/`; every explicit open selects a new validation generation. A failed resource never displays its retained value as a verified excerpt. Unmount ignores late page results. Host mutations already accepted can still complete.

</details>

The office Library page links to the separately authenticated [team library](../../storage/storage-workplace/README.md#collaboration) when the operator sets DSH_WORKPLACE_LIBRARY_URL. Signing in there grants access to shared resources under the workplace account.

<a id="model-experience"></a>
## Model Experience

### Retrieval content

#### What the model sees

Only `search_library` and `read_library_source` send source excerpts to the model. Opening the page or searching it adds no model input.

#### Token effect

Registration and page operations add no tokens. Tools return bounded excerpts and source metadata on demand, and their results enter Session history.

#### KV Cache effect

Tool availability changes request tool declarations; retrieval results append to history without rewriting recorded requests.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Results are snapshots of the last search; choose Verify citation or search again after changes. This page does not replace the existing sidebar conversation search. Drafts are local and are lost when leaving the page.

<a id="dev-note"></a>
### Dev Note

None.

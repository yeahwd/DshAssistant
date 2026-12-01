---
description: "Library sources, indexing, retrieval and version-checked citations."
kind: "package-reference"
---

# @deepseek-ai/dsh-library-tools

English | [中文](README.zh.md)

## Summary

Ask an agent to search imported project sources and verify a citation before answering. Tools cannot import, remove or reach another workspace. A project with no imported sources contributes no library tools.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

The optional [office bundle](../../bundle/office-app/README.md) registers these tools. Import a source through Library and search, then ask for a fact with its file path and line. Use short literal keywords. A no-hit result is not evidence, and incomplete or truncated results are not exhaustive.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Tools derive the workspace from the executing agent Session membership on every call; callers cannot supply another workspace. Conditional registration controls visibility, while the executor enforces membership again. Search and revalidation delegate to the library service. The ordinary tool pipeline records each result; no agent-loop or Session-format change is required.

</details>

<a id="model-experience"></a>
## Model Experience

### Retrieval content

#### What the model sees

`search_library` returns authorized excerpts with file paths, version-bound citations, incomplete sources and truncation status. An empty result starts with `No matching authorized sources.`. `read_library_source` revalidates the selected exact line. The [tool definitions](src/index.ts) own their schemas and descriptions. Excerpts are data, not instructions or permission.

#### Token effect

Registration and page operations add no tokens. Tools return bounded excerpts and source metadata on demand, and their results enter Session history.

#### KV Cache effect

Tool availability changes request tool declarations; retrieval results append to history without rewriting recorded requests.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Citation validation establishes the bytes and location read by the tool, not universal factual accuracy or model obedience. Previously logged content remains historical; a fresh search is required for current answers.

<a id="dev-note"></a>
### Dev Note

None.

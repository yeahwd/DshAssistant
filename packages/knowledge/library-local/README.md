---
description: "Library sources, indexing, retrieval and version-checked citations."
kind: "package-reference"
---

# @deepseek-ai/dsh-library-local

English | [中文](README.zh.md)

## Summary

Import local text without moving or modifying the original file. Search returns current matching lines and explicit indexing failures. Changed or removed sources cannot satisfy old citations.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

Use the [office bundle](../../bundle/office-app/README.md) and select a workspace-relative path. UTF-8 `.txt`, `.md`, `.csv` and syntactically valid `.json` are supported. CSV is indexed as original text, not interpreted as a spreadsheet. Unsupported formats, malformed text, missing files and configured size-limit failures remain visibly incomplete. Reimport a path to change its category. Refresh or search retries indexing.

The office composition explicitly configures every capacity limit; see the [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-library-local) for all fields.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The storage-domain record contains only identity, workspace, relative path and category. A serialized queue owns registration and reads; shutdown stops admission and drains it before releasing parsers and storage. Every retrieval resolves and confines the source, reads through the composed filesystem, checks metadata again and hashes the current bytes. Only unchanged hashes reuse folded-line indexes. No cached excerpts are written to disk. This read cost is linear in imported bytes. Disable the office composition to stop contributions; reenabling rebuilds indexes from retained registrations and originals without migrating Session history.

</details>

<a id="model-experience"></a>
## Model Experience

### Retrieval content

#### What the model sees

`search_library` receives exact original lines, source identities, SHA-256 content versions and one-based line locators. Keywords use NFKC normalization, case folding and same-line intersection; no semantic similarity is inferred.

#### Token effect

Registration and page operations add no tokens. Tools return bounded excerpts and source metadata on demand, and their results enter Session history.

#### KV Cache effect

Tool availability changes request tool declarations; retrieval results append to history without rewriting recorded requests.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Office/PDF parsing, OCR, semantic/vector search, background watching and large-corpus performance are deferred. Listings and search are fresh at their read time, not continuously live. Filesystem providers own concurrent file replacement guarantees; a later external change requires revalidation. Historical Session excerpts remain after removal. New registrations use storage-domain version 1; the index is disposable and rebuilt on restart.

<a id="dev-note"></a>
### Dev Note

None.

---
description: "Library sources, indexing, retrieval and version-checked citations."
kind: "package-reference"
---

# @deepseek-ai/dsh-library

English | [中文](README.zh.md)

## Summary

Manage source registrations and version-bound citations through one library API. The office bundle supplies a local provider; other storage providers can implement the same operations.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

Open Library and search in the optional [office bundle](../../bundle/office-app/README.md). Choose a workspace, import a relative file path and category, then search. Remote management and retrieval are owner-only. Importing an existing path updates its category while retaining its source identity; removing a registration keeps the original file and historical Session excerpts.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The service delegates storage and access checks to one registered provider. Parser contributions preserve original source lines. Provider and parser registrations return disposers; callers hold them through Cordis effects. A missing provider fails explicitly. [Local library](../library-local/README.md) owns file freshness, and [library tools](../library-tools/README.md) owns task scoping and model output.

</details>

The office Library page links to the separately authenticated [team library](../../storage/storage-workplace/README.md#collaboration) when the operator sets DSH_WORKPLACE_LIBRARY_URL. Signing in there grants access to shared resources under the workplace account.


An operator-installed read-only collection can register with `registerCollection`. Its provider checks each workspace grant before retrieval and resolves the exact source version and lines. Citations carry the collection name so identical document IDs from different sources remain distinct. Removing the registration invalidates its citations.

<a id="model-experience"></a>
## Model Experience

### Retrieval content

#### What the model sees

`search_library` is the retrieval consumer. Only this consumer sends excerpts to a model; management operations add no model input.

#### Token effect

Registration and page operations add no tokens. Tools return bounded excerpts and source metadata on demand, and their results enter Session history.

#### KV Cache effect

Tool availability changes request tool declarations; retrieval results append to history without rewriting recorded requests.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The local index serves the host owner. Remote ima and Lexiang providers are unavailable.

<a id="dev-note"></a>
### Dev Note

None.

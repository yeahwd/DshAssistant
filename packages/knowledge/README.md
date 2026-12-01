---
description: "Local source registration and retrieval package map."
kind: "package-group"
---

# knowledge/ — library and retrieval

English | [中文](README.zh.md)

## Summary

Import project sources and retrieve verifiable citations. The library API accepts replaceable storage providers; the local implementation owns file access and indexing, and tools expose retrieval to agents.

## Table of Contents

- [Packages](#packages)
- [Related documentation](#related-documentation)
- [Dev Note](#dev-note)

<a id="packages"></a>
## Packages

Three packages separate the API, local sources and model retrieval.

| Package | Role |
|---|---|
| [`library`](library/README.md) | Source management API |
| [`library-local`](library-local/README.md) | Local indexing |
| [`library-tools`](library-tools/README.md) | Model retrieval |

<a id="related-documentation"></a>
## Related documentation

- [Core subsystem](../../docs/subsystems/core.md)

<a id="dev-note"></a>
## Dev Note

None.

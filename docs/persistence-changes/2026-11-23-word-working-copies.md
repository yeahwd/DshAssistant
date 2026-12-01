---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-23-word-working-copies

English | [中文](2026-11-23-word-working-copies.zh.md)

## Summary

Record Word selection proposals, owner decisions and immutable DOCX export intents and receipts in the editing Session.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-11-23-word-working-copies
baseline: false
changes:
  - root: "event:document-edit/word"
    previous: null
    after: "ee43482d13a0c96dfc90529c530477791ee30a5381ba13ba46ddda6efe406d99"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Older Sessions have no Word reviews. Readers that do not recognize the required word event refuse the Session. Replaying these facts never edits or exports a document.

<a id="verification"></a>
## Verification

The document-edit replay test restores an outstanding proposal from a checkpoint and rejects an unrelated decision. The TypeScript SDK expected output retains all four Word event kinds.

<a id="dev-note"></a>
## Dev Note

None.

---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-23-document-edit

English | [中文](2026-11-23-document-edit.zh.md)

## Summary

Records the tool-free Markdown request, review decision and versioned file change.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-11-23-document-edit
baseline: false
changes:
  - root: "event:document-edit/change"
    previous: null
    after: "f2d7d60af37155b0ac821fad20a70133b2e1d2155b00f060c4504ae930f37887"
    decision: same-version
  - root: "event:document-edit/request"
    previous: null
    after: "3bcbd044887c091efeee7b27d50e37db33cbf690b0376d74963f7096223f1d7c"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing Sessions have no editor state. Each new event has a distinct required discriminator. Readers lacking that event refuse the Session. Replay reconstructs review and undo state without rewriting the external file.

<a id="verification"></a>
## Verification

The document-edit Markdown suite checks checkpoint plus suffix replay against full replay for proposals, rejection, acceptance and undo.

<a id="dev-note"></a>
## Dev Note

None.

---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-23-presentation-edits

English | [中文](2026-11-23-presentation-edits.zh.md)

## Summary

Record selection-scoped presentation proposals, owner decisions and PPTX publication receipts.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-11-23-presentation-edits
baseline: false
changes:
  - root: "event:document-edit/presentation"
    previous: null
    after: "aacd822b311da1ba5f67155e75e80bd88ea13c739535fef6889a3c668637c1dc"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Earlier Sessions do not contain presentation reviews. Readers unable to interpret this required event refuse the Session. Replay restores the pending review without editing slides or publishing a file.

<a id="verification"></a>
## Verification

The SDK expectations cover proposal, decision, export intent and publication. The office browser test observes the Session events while exercising the primary and isolated preview editors.

<a id="dev-note"></a>
## Dev Note

None.

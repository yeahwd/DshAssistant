---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-23-workbook-edits

English | [中文](2026-11-23-workbook-edits.zh.md)

## Summary

Record typed workbook range proposals, owner decisions and saved XLSX copy receipts in the editing Session.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-11-23-workbook-edits
baseline: false
changes:
  - root: "event:document-edit/workbook"
    previous: null
    after: "d6960d2bb66da5d2e1009149c9ac1888ab3e41f588481622c3970c4e20e752e3"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Older Sessions contain no workbook proposals. Readers that cannot interpret this required event refuse the Session. Replay restores pending reviews without applying a range or publishing a file.

<a id="verification"></a>
## Verification

The SDK expectations preserve typed range JSON, review decisions and export receipts. The workbook browser test checks the matching decisions and published copies.

<a id="dev-note"></a>
## Dev Note

None.

---
description: "Review selected Markdown replacements and save versioned file edits."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-document-edit

English | [中文](README.zh.md)

## Summary

The office profile adds a Markdown editor to the file viewer menu.

For a DOCX, select **Word editor** in the same menu. The editor displays a connection notice when the private deployment is unavailable. [Word deployment](../../document/document-editor-office/README.md)

For an XLSX, choose **Spreadsheet editor**. Select one rectangle, enter a cell edit instruction, and review the proposed values and formulas by cell address. You can undo the last accepted range change while its cells still match. Use the editor toolbar to save, then choose **Find last saved copy**.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

Open a Session file and select Markdown editor from the viewer menu. Save manual edits, select the passage and enter a rewrite instruction. Review the original and replacement before accepting or rejecting the change.

Choose **Presentation editor** for a PPTX. Select one or more text shapes or pictures on one page and describe the change. Check fonts, clipping, stacking and picture placement on the proposed slide before accepting. If the original slide has changed, request a fresh review. Undo restores the last accepted fields while preserving other manual edits. Save with the editor toolbar and download the last confirmed copy.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The editor keeps the draft with its base version. On conflict, read from disk to compare the current file with the draft before choosing the disk version.

</details>

The latest saved edit can be undone or redone after reopening the file while its version still matches.

<a id="model-experience"></a>
## Model Experience

### Rewrite request

#### What the model sees

The `document-edit/request` event records exactly the input sent for review. Only the selected passage and instruction enter a separate request to the Session model. Accepting the proposed replacement writes it to the file.

#### Token effect

Each suggestion sends one request with an output token cap. Manual saves, rejection, undo and redo run locally.

#### KV Cache effect

Review requests run separately from conversation requests and preserve recorded conversation contexts.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The browser tab keeps unsaved drafts through reload while its session storage is available. Save or copy the draft before closing the tab. An external file revision invalidates the old proposal and undo operation.

<a id="dev-note"></a>
### Dev Note

None.

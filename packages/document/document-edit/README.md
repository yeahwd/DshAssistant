---
description: "Review selected Markdown replacements and save versioned file edits."
kind: "package-reference"
---

# @deepseek-ai/dsh-document-edit

English | [中文](README.zh.md)

## Summary

Edit UTF-8 Markdown files in the current Session workspace through the office composition. Supported extensions are .md and .markdown.

For DOCX files, an optional Word provider opens a working copy and checks its source revision before suggestions and export. See the [Word provider](../document-editor-office/README.md).

For XLSX selections the service sends the worksheet, A1 address, typed inputs, calculated values, number formats and instruction to the Session model. It records the proposed matrix and owner decision. A signed save creates a separate workbook.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

Open a Session file and select Markdown editor from the viewer menu. Save manual edits, select the passage and enter a rewrite instruction. Review the original and replacement before accepting or rejecting the change.

For PPTX the model receives the selected objects, their page coordinates in EMUs and the instruction. A proposal can edit a single text run, move or resize a drawing, flip a picture horizontally or apply a theme accent to an explicitly filled shape. The Session records the proposal and owner decision. The full slide used for preview stays in the editor.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

A format provider maps browser UTF-16 selections into exact source offsets. The service checks the version before submitting a guarded file write. Session events record proposals, decisions, write intents and successful writes.

</details>

The latest saved edit can be undone or redone after reopening the file while its version still matches.


Team review can use the exported `markdown` provider and `applyChange` to apply a verified selection to its original text. Selection offsets count UTF-16 units in the display text. Storage retains the original line endings outside the selection.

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

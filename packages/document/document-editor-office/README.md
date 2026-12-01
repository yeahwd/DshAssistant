---
description: "Edit DOCX, XLSX and PPTX working copies on a private ONLYOFFICE deployment."
kind: "package-reference"
---

# @deepseek-ai/dsh-document-editor-office

English | [中文](README.zh.md)

## Summary

The office profile can open a DOCX in an embedded ONLYOFFICE Docs Developer editor. The deployment needs the Automation API entitlement. See the [vendor API](https://api.onlyoffice.com/docs/docs-api/usage-api/automation-api/).

## Table of Contents

- [Use this package](#use-this-package)
- [Working copies](#working-copies)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

Set `DSH_WORD_EDITOR_ORIGIN` to the trusted HTTPS origin serving the vendor SDK and `DSH_WORD_DELIVERY_ORIGIN` to the HTTPS origin serving the Host routes. Configure the same HS256 secret of at least 32 bytes on the editor and in `DSH_WORD_JWT_SECRET` on the Host. The browser runs the configured SDK as trusted application code. The editor needs access to the Host’s file and callback routes. Leave the editor origin unset to use the office profile without the service.

Open the file viewer menu and choose **Word editor**. Use the editor toolbar for manual edits and undo. Select text in one paragraph or table cell, enter an instruction and review the replacement. Export a DOCX copy to download it.

Spreadsheet editing uses the same deployment and requires the Automation API with synchronous workbook calculation (Api.Calculate). The supported XLSX subset includes ordinary worksheets with numbers, text, formulas, number formats and native charts. The editor rejects macros, external links, unrecognized package parts and unsupported worksheet structures before opening or publishing a copy. New range formulas support local A1 references, arithmetic, comparisons and common aggregation functions. A moved range requires a new review. The last confirmed XLSX is downloadable by its digest while its source revision and grant remain valid. [Spreadsheet API](https://api.onlyoffice.com/docs/office-api/usage-api/spreadsheet-api/Api/)

A PPTX opens in the presentation editor on the same private deployment. Set `maxSlideElements` to limit how many drawings a request can include. Each proposed page uses a separate working copy whose save callbacks cannot publish files. A signed save for the primary editor can publish a digest-named PPTX sibling. The supported package contains ordinary slides, layouts, masters and embedded raster images. External relationships, macros and embedded applications are rejected.

<a id="working-copies"></a>
## Working copies

Each opening grants temporary access to one source revision. A signed save notification can create a sibling named `<stem>.<SHA-256>.docx`. The Host validates the exported package and checks the source revision and workspace permissions. The Session records proposed text, owner decisions, export intents and successful publications. An existing copy is accepted on retry only when its bytes match. Editor output stays separate from the original file.

<a id="model-experience"></a>
## Model Experience

### Selection rewrite

#### What the model sees

The `document-edit/request` event records the selected plain text and the user’s instruction sent to the Session model.

#### Token effect

Each suggestion uses one bounded request. Manual edits and exports use the editor.

#### KV Cache effect

The separate rewrite request preserves the conversation context.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Selection review belongs to the open tab. Bookmarks identify duplicate text and paragraph changes invalidate an outstanding edit. Reopen the source after a grant expires. Fidelity, rich-text selection behavior and undo interoperability require validation against the licensed deployment and a native reader.

<a id="dev-note"></a>
### Dev Note

None.

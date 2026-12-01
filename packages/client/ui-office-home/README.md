---
description: "Optional office home with editable templates and host-backed recent work."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-office-home

English | [中文](README.zh.md)

## Summary

The [office bundle](../../bundle/office-app/README.md) loads this browser presentation: an office headline and wordmark, editable task templates, recent work, and a sidebar destination. Ordinary profiles do not load it. Conversation input, workspace selection, model settings, permissions, and task history keep their existing owners. On a signed-in Office desktop, the sidebar footer shows the username, company and role. If the directory has no company name, the footer displays the organization ID.

Cover, voiceover and short-video templates open editable drafts. Sending a draft starts the task. Generating a paid artifact requires a separate approval.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

The Models settings footer creates a recorded connection check using saved configuration. It creates a separate office Session, selects the model and ordinary default, and submits a visible prompt. Admission opens the task without claiming successful inference. Failed preparation retains any created task and stops dependent operations. Closing settings suppresses later navigation but does not cancel an admitted task. Stop it from the task view. No credential literal enters these operations. Image/context facts come from the exact route; missing metadata and unverified tool support remain explicit.

Choose a workspace, then select a document, research, or recurring-task planning template. The text appends to the current blank task's draft. You edit its bracketed parameters and send it explicitly. The recurring-task template requests a plan; selecting it creates no schedule. The sidebar page returns to the current task without clearing its draft.

Recent work uses the Session catalog, excluding blank, subagent, and archived tasks. Running tasks are labeled Running. Other rows use the recorded Session outcome to distinguish Completed, Stopped, Failed, Blocked, Output limit reached and Incomplete. A missing outcome remains Saved and makes no success claim. Connection or Workspace-stream failures retain visible rows, disable dependent actions, and offer Reconnect. Initial catalog loading and confirmed empty results have distinct copy. Creating tasks requires the existing `session/create` permission.

## Understand the implementation

The package fills the generic `conversation.hero.heading` and `conversation.hero.footer` slots on standalone blank homes, plus sidebar brand and navigation slots. The resident composer stays mounted. A keyed main panel reuses the same templates and recent-work view. The plugin's registrations and dictionaries dispose with its Cordis scope; removing an active panel returns to the conversation. Styles use shared theme tokens and wrap at narrow widths. English is the fallback language; Simplified Chinese has a complete dictionary.

## Model Experience

Indirectly, through explicit template submissions and requested model checks, both recorded as ordinary user messages.

#### KV Cache effect

Template selection adds no Session event or model request. Submitted template text is logged as ordinary user input and consumes input tokens only when sent; existing request assembly owns cache behavior. Model checks also append ordinary user input and make a model request.

## Known Limitations and Deferred Work

- This package supplies no document editor, research connector, or scheduler. Templates describe tasks the user may ask the configured model to perform; tool availability and approval still govern execution. The Session catalog exposes arrival, running state and recorded turn outcomes, but no distinct list-fetch error; the UI does not infer that error. Connection and Workspace errors provide the available retry signal.

### Dev Note

Component tests cover drafts, navigation, loading, unavailable/retry, empty, and retained rows. Browser acceptance uses the office composition over the shipped Web stack; it does not replace the conversation runtime.

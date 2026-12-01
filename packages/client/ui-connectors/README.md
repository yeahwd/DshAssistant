---
description: "Manage account authorization, enablement and uncertain external-write recovery from the optional office profile."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-connectors

English | [中文](README.zh.md)

<a id="summary"></a>
## Summary

Manage account authorization, enablement and uncertain external-write recovery from the optional office profile.

<a id="table-of-contents"></a>
## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

Open Connections to authorize an administratively configured provider, follow its browser consent link, cancel a pending attempt, refresh a grant or revoke access. Revocation requires an explicit confirmation. Existing MCP configuration opens in the plugin manager. Empty lists explain that a provider must be configured first.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals</summary>

Typed callbacks expose public account metadata only. Owner events invalidate displayed state. Unknown writes remain listed until an external lookup confirms the outcome; the page never resubmits a write. All navigation, locale and slot contributions are removable.

</details>

<a id="model-experience"></a>
## Model Experience

None, as account management operates outside model requests.

#### KV Cache effect

Account metadata and consent actions do not change model context.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Provider configuration remains in the office overlay. A real platform account and registered OAuth application are required to validate live authorization. The management page does not certify platform-specific actions.

<a id="dev-note"></a>
### Dev Note

None.

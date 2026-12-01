---
description: "Authorize accounts, check current permissions and retain uncertain external-write receipts."
kind: "package-reference"
---

# @deepseek-ai/dsh-connector

English | [中文](README.zh.md)

<a id="summary"></a>
## Summary

Authorize accounts, check current permissions and retain uncertain external-write receipts.

<a id="table-of-contents"></a>
## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

With `requireAdmission`, each provider action needs a task accepted by `connectorAdmission`. This includes reads and the final dispatch after write approval. An unbound direct read is refused. Credential consent and action approval continue to apply.

The optional office profile supplies `ctx.connectors`. Providers register an identity, a private credential key, scoped actions and authorization, refresh, revocation and reconciliation methods. Set positive `requestTimeoutMs` and `maxResultBytes`. Only account metadata crosses the owner Remote; shared-session guests cannot manage connections. Disablement aborts local requests and survives restart. Re-enabling does not undo revocation.

The owner contributes account choices and pre-delivery checks to Schedule. References pin the connector and account id without tokens. Missing providers, disabled connections, failed refresh and changed accounts reject delivery. The checked account context enters the logged reminder. This preflight does not replace authorization on each tool call or approval for external writes.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals</summary>

Tools and direct reads resolve the current grant and scopes on every call. External writes additionally require task approval. A pending or unknown receipt blocks later writes for that connection, including after login or restart. Reconciliation checks the same account and never resubmits the request. Failed remote revocation blocks access locally and retains the credential for explicit retry. Failed refresh requires a new authorization. Unloading drains accepted calls before closing storage.

</details>

A workplace assistant read checks its published action, employee enrollment and external account before dispatch and again before returning provider data. The provider validates arguments and scopes.

Employee departure pins the external account and grant before dispatch. Enterprise receipts require an explicit acknowledgement from the provider. After persisting it, the host conditionally removes the original grant. A rotated credential requires reconciliation and survives cleanup of an older grant.

<a id="model-experience"></a>
## Model Experience

### Declared actions and results

#### What the model sees

Registered `connector__<id>__<action>` descriptions and schemas, followed by sanitized JSON tool results or classified failures. OAuth URLs, access tokens and refresh tokens are not model inputs. The standard tool card renders the same declared action and result.

#### Token effect

Action schemas accompany requests while registered. Tool arguments and bounded results remain in logged history until compaction. Authorization management adds no history entry.

#### KV Cache effect

Unchanged schemas preserve the request prefix. Registering or removing actions changes later schemas; tool results append to existing history.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Providers must classify only confirmed no-effect failures as expired authorization or insufficient scope. All other post-submission failures remain uncertain. The receipt ledger retains completed entries; there is no automatic retention cleanup or manual bypass for unresolved writes.

<a id="dev-note"></a>
### Dev Note

None.

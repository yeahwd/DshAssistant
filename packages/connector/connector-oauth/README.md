---
description: "Configure OAuth code authorization and fixed HTTP actions without putting secrets in model inputs."
kind: "package-reference"
---

# @deepseek-ai/dsh-connector-oauth

English | [中文](README.zh.md)

<a id="summary"></a>
## Summary

Configure OAuth code authorization and fixed HTTP actions without putting secrets in model inputs.

<a id="table-of-contents"></a>
## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

Configure `connections` with an id, title, issuer, authorization/token/revocation/user-info endpoints, API origin, client id, requested scopes and account field names. Confidential clients use `clientSecretRef`, resolved through credentials. Actions declare a fixed path, GET or POST method, allowed string fields and required scopes. Set request/attempt deadlines and response byte limits. HTTPS is required except explicit loopback HTTP test configurations. Register the callback `<Web origin>/connectors/oauth/<id>` with the provider; its port must match the running profile.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals</summary>

The maintained MCP client implements PKCE S256 and code exchange. Each attempt has one random state, one callback consumption and a cancellation-guarded credential commit. Refresh rotates the grant inside the credential store lock and checks account continuity. GET fields become query parameters, including explicit pagination cursors; POST fields become JSON. A stable receipt id is sent as `idempotency-key`. Optional `reconcilePath` accepts GET `operation_id` and returns a JSON `status` of `succeeded`, `absent` or `unknown`.

</details>

Enterprise withdrawal requires successful responses for the refresh token, when present, and the access token. The adapter returns any request references supplied in `x-request-id`. A rate limit leaves an attempt available for explicit retry.

<a id="model-experience"></a>
## Model Experience

Indirectly, through the connection owner, which publishes configured tool schemas and redacted results.

#### KV Cache effect

Changes to available actions affect future tool descriptions.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- This adapter supports fixed HTTP actions, not MCP transport discovery. Existing MCP servers remain owned by the MCP manager. There is no dynamic client registration, automatic pagination, automatic write retry or provider-specific consent setup. Without a reconciliation endpoint an unknown write stays blocked. Cancellation prevents local grant publication but cannot promise rollback of a grant already issued remotely; revoke it at the provider if necessary.

<a id="dev-note"></a>
### Dev Note

None.

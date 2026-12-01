---
description: "Configure Feishu user authorization and scoped calendar, document and group-message operations."
kind: "package-reference"
---

# @deepseek-ai/dsh-connector-feishu

English | [中文](README.zh.md)

## Summary

Connect Feishu calendars, documents and group chats through the shared connection manager. Each configured connection admits exact resource ids and can expose approval-gated writes.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

The Office bundle loads this provider with an empty `connections` list. Configure `connector-feishu` in the profile patch; patches replace the entire configuration. Supply explicit HTTPS issuer, authorization, token, revocation and user-info endpoints, `apiOrigin`, request/authorization deadlines and response limits. Loopback HTTP requires `allowLoopbackHttp: true` and is for controlled tests.

Each connection needs a lowercase id (at most 24 characters, letters/digits/hyphens), title, `family` (`calendar`, `documents` or `messaging`), `clientId`, private `clientSecretRef`, nonempty `resourceIds` and `allowWrites`. Register `<Web origin>/connectors/feishu/<id>` in the Feishu application. Use a stable Web port. Authorize each card in Connections. The provider requests `offline_access` plus the scopes of its exposed actions; apply for those permissions in Feishu first.

Calendar reads support explicit page tokens and event lookup; creation requires Unix seconds and a valid IANA time zone, and cancellation targets an explicit event. Documents support plain-text reads and appending one paragraph. Messaging supports paged group history and sending one text message. Allowed resource ids are checked before network calls. Read-only configurations omit every mutation tool.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals</summary>

The maintained MCP OAuth client supplies PKCE S256 and token validation. Feishu v3 token requests use JSON. User-info verifies tenant and user identity; refresh rejects an account change and stores rotated tokens through the shared credential owner. The authorization callback validates state and optional issuer and accepts a code once. Cancelled attempts cannot publish a local grant.

The connection service owns approval, redaction and durable write receipts. Calendar creation sends `idempotency_key`, document append sends `client_token` and messaging sends `uuid`. The provider uses fixed API paths, refuses redirects and validates both HTTP status and the Feishu response code.

</details>

After successful withdrawal of the stored tokens, the adapter returns any request references supplied by Feishu in `x-tt-logid` for the enterprise audit receipt.

<a id="model-experience"></a>
## Model Experience

Indirectly, through the connection owner, which publishes fixed Feishu tool schemas and redacted results.

#### KV Cache effect

Configured connections and read/write choices change the available tool schemas.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Live Feishu account verification is pending. Controlled HTTP tests do not establish application review, granted permissions, resource visibility or external results.

- `list_attachments` returns file names, message IDs, file keys and pagination for one permitted chat. Reading file bytes through the Feishu resource API requires the bot identity. This user-authorized provider supports file references.

- A read receiving HTTP 429 may retry once when Retry-After fits the original deadline. Writes run once. A lost event cancellation can be checked against the same account, calendar and event with read permission. Other unresolved writes require independent confirmation.

<a id="dev-note"></a>
### Dev Note

None.

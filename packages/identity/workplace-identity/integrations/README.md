---
description: "Private directory sources, identity connections and OAuth applications: configuration, persistence and operational limits."
---

# Enterprise identity integrations
English | [中文](README.zh.md)

## Summary

This reference covers company-owned directory sources, authentication sources, workbench entries and open applications in the private workplace profile. Company administrators manage them from the console. Directory synchronization and verified sign-in use the existing member, department and seat owners. No public cloud account is required for local password login. [Package overview](../README.md).

## Contents

- [Deployment and recovery](#deployment)
- [Directory sources](#sources)
- [Identity and workbenches](#identity)
- [Open applications](#applications)
- [Limitations](#limitations)

<a id="deployment"></a>

## Deployment and recovery

Launch through the `workplace-server` dsh profile with one writer per data root. Integration configuration, source bindings, receipts, authorization grants and signing state live in the independent `workplace_integrations` storage domain. Private credentials and signing material are encrypted with the 32-byte `workplace-integration.key` file in DSH home, created with owner-only permissions. Stop the writer before backing up or restoring this key, account data, group data, integration data and object storage together. A lost or mismatched key prevents credential recovery; do not replace it to make an existing installation start.

Set `integrationPublicOrigin` to the trusted external HTTPS origin when using a reverse proxy. Preserve that origin's Host header. Register the exact callback shown by each authentication source. `integrationAllowedOrigins` controls outbound identity and directory HTTP origins; add private identity-provider origins explicitly. Redirects are rejected, credentials remain server-side, and plain HTTP is limited to loopback fixtures. LDAP requires TLS except on loopback. The listener itself remains on IPv4 loopback.

| Setting | Meaning and default |
|---|---|
| `integrationTimeoutMs` | Per-request timeout, 15000 milliseconds. |
| `integrationResponseBytes` | Maximum upstream response, 8388608 bytes. |
| `integrationMaxRows` | Combined members and departments per source read, 10000. |
| `integrationScheduleTickMs` | Schedule polling interval, 60000 milliseconds. |
| `integrationAuthTtlMs` | Pending login lifetime, 300000 milliseconds; pending count uses `maxSessions`. |

<a id="sources"></a>

## Directory sources

The console separates connection settings, field mapping and synchronization policy. Mappings select an attribute path and bounded string conversion, trimming, case conversion, prefix or suffix. They do not execute JavaScript. The private bridge returns `{complete, departments, members, cursor?}`; each department has `id`, `name` and optional `parent`, and each member has `id`, `departments` and `attributes`. A full run requires `complete: true`. The bridge receives the configured secret as a bearer token. Native readers cover Feishu, DingTalk, WeCom, private WeCom, Entra and LDAP/AD; service-provider WeCom requires a separately registered reader.

Run full synchronization before incremental synchronization. Incremental runs add or update and never remove missing members or departments. Native readers currently fetch the permitted directory again; this is not a vendor delta subscription. Full deletion plans exceeding either configured member or department limit stop before writes. External IDs retain explicit local bindings; local profile edits, conflicting identifiers and protected resources produce per-row failures without silently overwriting them. Removal revokes members through the directory owner. Returning revoked identities and deletion of departments with retained membership records require administrative reconciliation.

Each successful row commits independently and is retained if a later row fails. Account and group writes are not one cross-domain transaction. A source permits one active run; edits and overlapping runs are rejected. Disabling stops future runs; deleting a source retains imported people and departments. Scheduled runs recheck the consenting administrator's current membership generation. Receipt-storage failure stops the scheduler visibly. Restart marks unfinished runs interrupted; administrators review the receipt and retry.

Extension plugins register readers with `ctx.workplaceDirectoryReaders.register(provider, reader)` and give the returned disposer to `ctx.effect()`. A reader receives settings, the decrypted credential, synchronization mode and a cancellation signal, and returns a validated directory snapshot. Readers own request and row bounds. Duplicate registration is rejected; unregistering makes that provider unavailable.

<a id="identity"></a>

## Identity and workbenches

Authentication sources are independent of directory sources. OIDC, OAuth 2.0, CAS, JWT, SAML and LDAP/AD use protocol-specific settings. Feishu and DingTalk use their native token and user-information requests and require an expected tenant identifier. Enabled sources appear on the private login page. Browser challenges are bound to source revision, browser cookie, state and expiry; signed assertions also check the applicable issuer, audience, nonce, signature and replay identifiers. Disabling a source invalidates pending callbacks. Existing bindings cannot silently switch issuer, client or tenant.

Association requires one unambiguous current member. Conditions within one group use AND; groups use OR. Unmatched identities are rejected unless the administrator selects just-in-time creation and a target department. Only use contact-field association when the upstream organization controls those attributes. Verified sign-in applies current account status and seat policy. Workbench entries reuse an authentication source and choose a local landing page; disabling or editing an entry invalidates its pending sign-ins.

<a id="applications"></a>

## Open applications

Applications have independent credentials, callback allowlists, token lifetimes, scopes, directory grants and employee visibility. Creation and rotation return the secret once; snapshots never return it. The server exposes discovery, JWKS, authorization, token, user-info, revocation and introspection endpoints under `/open/oidc`. Authorization codes require PKCE and consent; refresh tokens rotate. Client-credential tokens use application directory grants, while delegated employee tokens also use the employee's current permissions and visibility. Empty selection grants no member access.

`POST /open/directory/{operation}` accepts a bearer access token and JSON. Read operations require `directory.read`; writes require `directory.write` and authorization for every target. The built-in `/open/docs` reference lists current company, department, user and group operations, pagination and fields. `GetCompany` returns the department revision required for department writes. Department and member mutations use stable request identifiers; batch results retain per-item failures. Group updates use optimistic revisions. Configuration edits, disabling and credential rotation revoke server-checked tokens. Offline consumers of signed JWTs must still enforce expiry; server revocation cannot recall a JWT they validate without consulting the server.

<a id="limitations"></a>

## Limitations

Native WeCom authentication is unavailable. SAML metadata import and generated SP metadata, desktop workbench handoff, source/auth credential reuse and delegated subadministrator management are not provided. Workbench setup reuses a saved authentication source rather than the reference product's independent credential wizard. The service has no SMS or email alert provider for synchronization failures. Local protocol tests are not certification of real tenant authorization, LDAP/SAML deployment, customer networks or logout-notification delivery.

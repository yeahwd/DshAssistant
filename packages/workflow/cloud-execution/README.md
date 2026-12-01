---
description: "Isolated document jobs"
kind: "package-reference"
---

# @deepseek-ai/dsh-cloud-execution

English | [中文](README.zh.md)

## Summary

Authenticated workplace clients can submit a UTF-8 document and retrieve its byte count, newline count, C-locale word count and SHA-256 digest. The worker runs independently of the submitting client.

## Table of Contents

- [Submit and retrieve](#api)
- [Status and artifacts](#result)
- [Internal usage and reconciliation](#usage)
- [Lease and provider](#provider)
- [Sync across devices](#sync)
- [Mobile workspace](#mobile)
- [Native notifications](#native-notifications)
- [Feishu remote assistant](#assistant)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="api"></a>
## Submit and retrieve

In a governed profile the organization quota counts active jobs across all owners. A positive reduction affects new submissions. Zero cancels existing jobs on reconciliation and blocks new ones. Revocation invalidates queued and running work even if membership is restored. Jobs admitted before governance lack an enrollment generation and are cancelled during reconciliation.

Install the [worker layer](../../bundle/workplace-worker/README.md#launch). Send the active workplace Bearer handle to the job origin. Choose a lowercase UUIDv4 and PUT application/json to `/jobs/{id}` with text and optional delaySeconds. A successful response acknowledges a durable request. Repeat the same ID and input to recover its status. A changed request returns 409.

<a id="result"></a>
## Status and artifacts

GET the job for state and observed lease timestamps. DELETE requests cancellation. GET `/jobs/{id}/result` returns the committed report. POST `/jobs/{id}/publish` reconciles its private object by ID and digest before uploading any missing bytes through the [object API](../../storage/storage-workplace/README.md#api). The authenticated owner can repeat publication after losing a response.

<a id="usage"></a>
## Internal usage and reconciliation

To enable internal job units, add `metering` to the private worker settings. Give each organization a cumulative allowance and assign a version to the cost of one successful document job. New rates require a new version. Missing organizations have zero allowance. These units carry no currency value.

```json
{"metering":{"priceVersion":"trial-v1","unitsPerJob":2,"organizationLimits":{"north":10},"acceptNewJobs":true}}
```

A job ID reserves its quoted units at admission. Only a verified worker report followed by resource release settles them. Cancellation and worker loss release the reservation. Replaying the same request preserves its original quote and outcome. Jobs admitted before metering keep their original unpriced status. A lower allowance applies to new reservations.

Open **Usage** at `/mobile` to see your own entries and the organization’s available units. GET `/mobile/usage` with the workplace Bearer handle to compare a job ID and its report digest with the bytes from `/jobs/{id}/result`. Select a host-bound Session for its local turn totals. GET `/mobile/usage/model?session=…` provides reported token buckets and routes when available. A missing or interrupted sample stays pending reconciliation. Inherited turns are excluded. Session measurements do not consume job units.

An active organization administrator can return the full internal units of a settled job via POST `/mobile/usage/refund` with a Bearer handle and JSON fields `owner` and `id`. The ledger retains the original settlement, refund time and administrator. Repeated refunds return the original outcome. For recovery, set `acceptNewJobs` to false and restart with the existing price settings. Reconcile pending jobs against provider leases, compare statements with verified reports and check subsequent refunds before reopening the restored [coordinated backup](../../bundle/workplace-server/README.md#recovery).

The optional `metering.receiptKeyFile` identifies a dedicated adapter key of at least 32 bytes. A trusted payment adapter posts normalized JSON to `/mobile/usage/payment-events` with HMAC-SHA256 over the exact body in `x-dsh-signature` (hex). Fields are `provider`, `event`, `order`, `org`, `user`, `kind` (payment or full refund), `currency` and a positive integer `amountMinor`. One receipt per kind and order is retained. Matching repeated events are acknowledged, conflicting IDs or amounts require review, and each member sees only their own notices. Receipts grant no job allowance.

The group usage page reads each job by company, with the submission department, internal rate version, reserved units and settled units. Historical jobs without a department snapshot keep an unknown department.

<a id="provider"></a>
## Lease and provider

The SQLite workplace_jobs v1 ledger records admission, one create intent, a start fence, observations, settlement and release. A valid receipt binds the original document digest and report to the attempt credential. A missing, killed, restarted or unverifiable worker enters review after cleanup. Its ID stays retired. A provider outage retains outstanding cleanup. Bind an alternative provider through `ctx.workplaceExecutionProvider` before loading the plugin and select adapter in its settings. The provider must preserve the identity of its backing store and retain completed output until release.

WorkplaceDispatch carries the lease, a one-attempt secret, the UTF-8 input and delay in seconds. WorkplaceWorkerObservation reports missing, created, running, lost or exited. Running and exited observations include a stable start timestamp for that incarnation. A successful exit returns two LF-terminated ASCII lines. The second line contains bytes, lines, words and SHA-256 separated by single spaces. The first contains the lowercase SHA-256 of the UTF-8 secret, a colon and the second line without its line ending. The provider inventory lets the server reclaim late resources for retired leases.

<a id="sync"></a>
## Sync across devices

Open the worker profile’s sync address and register each device using the same account. Add a conversation, expert or cloud document task. To bring in an existing conversation, select its exported Session JSONL and review the visible user and assistant text. For an expert, select a saved expert record and review the latest name and instructions. Save to publish the reviewed text. The server owns this account copy. Local tools, connectors, workspace permissions, native Session recovery and expert activation remain on the originating Host.

Each device stores a revocable credential, an account cursor and pending edits at this origin. A disconnect keeps edits on that device. After an online visit has cached the public page, reopening the same address offline also works. On reconnect, conflicting edits show both versions for an explicit choice. Revoke a device from the device list. Its next authenticated request fails and clears the browser replica. An offline device can retain previously downloaded text until it reconnects.

A cloud document task runs on the server at the displayed time, once or at a fixed interval of at least 60 seconds. After downtime, the latest missed interval is eligible. The worker receives one persistent job ID per occurrence. Both devices can open its verified report, including after retrying notification delivery. Notifications refresh while this page is active. Local Schedule reminders keep their original delivery target.

<a id="mobile"></a>
## Mobile workspace

Open `/mobile` on the worker origin with your workplace account. On a phone, use the [operator’s HTTPS entry](../../bundle/workplace-worker/README.md#mobile-web). Choose a UTF-8 TXT or Markdown attachment, review the organization, account, title, filename, byte count and server operation, then approve submission. Task history shows the account’s mobile uploads. Open a completed result to read the worker’s verified report.

The worker stores the input as a private object and records the task in the existing job ledger under the same UUID. An interrupted submission can leave the object awaiting job admission. Check history, then retry with the original title, filename and bytes in the same browser tab. Matching retries retain the same job. Closing the tab ends its local retry record. Existing device-sync plans and notifications stay on the device-authenticated sync page.

The team library uses the current account’s document grants. Owners can review the proposed text, author, document, base version and effect before accepting or rejecting a revision. On return from the background, the browser checks the session and current resource access before displaying protected content. Expiry clears task, review and result views. Local workspace files and desktop control require the desktop host.

For native installation, Mini Program identity bindings, TLS setup and account recovery, see [mobile workplace clients](../../../apps/mobile/README.md).

<a id="native-notifications"></a>
## Native notifications

Set `nativePush` in the private worker settings file. Select either or both platforms. The iOS environment, application bundle ID, PEM provider certificate and private key must match the signed app and its APNs entitlement. For Android, give the token issuer permission to send FCM v1 messages in the specified Firebase project. An operator-managed credential process must refresh the private file with a short-lived OAuth access token scoped for Firebase Messaging before it expires. The worker reads the current token for each attempt.

```json
{
  "nativePush": {
    "timeoutMs": 10000, "retryMs": 60000,
    "ios": { "environment": "sandbox", "bundleId": "org.example.work", "certificateFile": "/run/secrets/apns-cert.pem", "privateKeyFile": "/run/secrets/apns-key.pem" },
    "android": { "projectId": "example-work", "accessTokenFile": "/run/secrets/fcm-access-token" }
  }
}
```

Authenticated native clients use PUT or DELETE on `/mobile/push/device` with `platform` and the OS registration `token`. The binding lasts for the current workplace login. Unregistering, signing out, expiry, revocation and worker shutdown cancel outstanding registration requests. Re-register after signing in or restarting the worker. A mobile job completed during registration generates a generic notification with its ID. Delivery uses zero offline retention. Opening a notification requires current access to the result. The history remains available when the OS suppresses an alert or delivery is uncertain.

For provider errors, check the sending identity, application or project, and current credentials. Explicit rejections respect the retry interval and the provider's Retry-After. Unknown outcomes stay in history without an automatic repeat. To stop delivery, disable the affected provider in the worker settings and restart the profile. Preserve the job ledger and private object store, rotate the provider credentials, then re-enable and re-register the device. See [Apple's APNs requests](https://developer.apple.com/documentation/usernotifications/sending-notification-requests-to-apns) and [Firebase HTTP v1](https://firebase.google.com/docs/cloud-messaging/send/v1-api).

<a id="assistant"></a>
## Feishu remote assistant

Sign in at `/assistant` on the worker origin. Confirm the operator-provisioned Feishu direct conversation and choose Bind chat. Send the bot text, or a UTF-8 TXT or Markdown file when attachments are enabled. The document statistics worker replies to the original message with byte, newline and word counts and the SHA-256 digest. Refresh to see your received, processing, delivered, review and revoked tasks.

After verifying the signature, request time, app, tenant, sender and chat, the gateway records the original message ID. Repeated deliveries in that app and tenant reuse the same task. Both attachment reads and replies address the original message. Group messages, device control and broadcasts have no execution route. Unbinding is checked on subsequent requests and before sending outstanding replies. Previously admitted isolated computation may complete. Restored workplace members must confirm the binding again.

Use the [worker setup and recovery procedure](../../bundle/workplace-worker/README.md#assistant) to enable the channel. An uncertain reply or a restart during delivery leaves a review receipt. Check the original Feishu conversation for delivery and retain the task ID and receipt.

A Feishu route can allow additional document tasks through `additionalExperts`. A member selects an admitted expert before binding the chat. The open-task expert counts lines that start with a bullet and an unchecked box and reports the digest of those lines using LF endings. Changing the active expert requires a new binding and invalidates pending work from the old grant.

Group diagnostics expose company job counts and audit references with timestamps and states. Devices, background jobs and channel bindings recheck the employee's rollout wave and current enrollment before acting.

<a id="model-experience"></a>
## Model Experience

### Document jobs

#### What the model sees

Only the authenticated HTTP client receives `/jobs/{id}/result`. The plugin contributes no agent tools or Session events.

#### Token effect

Job operations add no model input.

#### KV Cache effect

The model request prefix stays unchanged.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- One profile owns the ledger. The built-in document tool runs a fixed command in its private workspace. Containers cannot reach external services. Publication requires the owner’s current session.

<a id="dev-note"></a>
### Dev Note

None.

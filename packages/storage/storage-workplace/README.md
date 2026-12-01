---
description: "Private organization objects"
kind: "package-reference"
---

# @deepseek-ai/dsh-storage-workplace

English | [中文](README.zh.md)

## Summary

The workplace server accepts immutable binary uploads and verifies their SHA-256 digest before releasing committed metadata or downloaded bytes. Each object belongs to the authenticated account in its organization.

## Table of Contents

- [Object operations](#api)
- [Upload and download](#upload)
- [Durability and recovery](#durability)
- [Team library](#collaboration)
- [App publishing](#publication)
- [Extension distribution](#catalog)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="api"></a>
## Object operations

On each governed startup the writer completes interrupted expiry operations before opening storage, team, site or catalog admission. While running, it retries pending cleanup and checks for expired objects every `retentionSweepMs` milliseconds (default 3600000). Age starts at upload. Legacy objects receive a first-observed date on their first governed startup. The organization’s retention days cover private bytes in S3, library revisions, document grants, published-version pointers and catalog listings. Reserved object IDs and package versions remain retired. Backups and job ledgers have separate lifetimes.

Use the [workplace server](../../bundle/workplace-server/README.md) to launch the service. Send the current workplace login handle in the Authorization Bearer header on every request. A trusted host can read the bound loopback URL from `ctx.workplaceObjectOrigin`.

<a id="upload"></a>
## Upload and download

Choose a lowercase UUIDv4 and PUT a complete application/octet-stream body to `/objects/{id}`. Retain the ID across retries. The same owner and bytes may repeat a PUT. A different digest or retired ID returns 409. GET the same path for metadata, or GET `/objects` for the first page. Use the returned next ID as the after query parameter. DELETE retires the ID and removes the remote object.

POST `/objects/{id}/link` to obtain a relative content path and an absolute expiry in milliseconds. GET the path with the original active session. Expiry, revocation, deletion or restart invalidates use. Responses use private, no-store caching. No client receives the S3 key or credentials.

<a id="durability"></a>
## Durability and recovery

The workplace_objects v1 domain uses the existing SQLite backend. A complete bounded request enters the database with a pending state and its bytes. The worker writes the tenant object, reads it back and verifies size and digest before replacing the pending entry with committed metadata. Delete records an intent before removing the object. Both operations are safe to repeat after an unknown outcome. An interrupted request body creates no record.

On activation the service validates the bucket binding, reads committed objects, then reconciles pending uploads and deletions. Recovery refuses to overwrite or delete unexpected content. Missing or damaged committed content, reappearing retired objects, an incompatible schema or an unavailable bucket prevents object admission. The [operator procedure](../../bundle/workplace-server/README.md#recovery) covers paired backup and restoration.

<a id="collaboration"></a>
## Team library

The company sharing setting controls issuance and acceptance of new invitations. Existing grants and the owner’s ability to revoke them are preserved.

Open `/library` on the object service and sign in. Select an existing object ID and filename or upload a file once. Version 0 retains its original UTF-8 text, including a BOM and uniform LF or CRLF endings. Markdown and plain text support collaboration. Binary files, mixed line endings and Office formats are refused.

An owner can invite a same-organization user as an editor or viewer for the library or one document. An explicit document grant takes precedence, including a denial. Recipients accept invitations with their own account. Editors can publish, comment or propose complete revisions. The owner alone accepts or rejects proposals. Each accepted revision and author is stored in SQLite under the same object ID. The bucket retains the original bytes.

The browser keeps unpublished text in its tab. Upon reconnect, independent line edits merge against the draft’s base version using node-diff3. For overlapping changes, compare the draft with the accepted text before rebasing or discarding it. Reusing an operation ID with identical content is safe. A revoked editor loses server access immediately and the visible editor refreshes on its next poll. A disconnected device may still hold previously downloaded text.

<a id="publication"></a>
## App publishing

Open /publication on the private object origin, or follow the link from the enabled team library. Sign in, select a generated single-file UTF-8 HTML document or its existing private object ID, name the site and save a draft. Choose a version by its digest and prepare a temporary preview. A confirmed publish, update or rollback makes the selected bytes accessible to anyone with the site link. Taking a site offline makes that link return 404.

A site has one owner and a sequence of immutable object references. Changing the active version compares the observed revision and atomically updates workplace_publications v1 in SQLite. A conflicting edit requires a refresh. Deleting a source object removes access to versions referring to it. Revocation disables delivery; restoring membership requires a fresh publication. Preview grants expire after linkTtlMs and are invalidated by sign-out or restart.

Generated HTML runs on the dedicated content host in an opaque browser origin. Pages can run inline scripts and styles and display embedded images. They cannot use the management session, application secrets, persistent origin storage, network APIs or a tenant database. Bundle needed resources into the HTML file.

The Weixin section exports a single native information page as a ZIP project. Extract it and import the project into Weixin Developer Tools. The guest AppID supports local preparation. To upload a development version, select a registered AppID, sign in as an authorized developer and confirm the target account. Check the version in the platform console before submitting for review. Formal release requires separate owner approval after platform review.

<a id="catalog"></a>
## Extension distribution

Enable one organization and a reserved npm scope in the [server settings](../../bundle/workplace-server/README.md#catalog). The loopback origin serves a read-only format-1 index and an npm registry. Treat every published archive as available to all clients that can reach this origin. Keep the management and object routes on the private listener.

Upload an npm pack archive through the object API. With the same bearer login, POST JSON to `/catalog/submit` with `object`, `title` and `category` (expert, skill, template or connector). Each name belongs to its original submitter. The archive requires a scoped name, exact version, engines.dsh range and an existing dsh.bundle.patch YAML file. Supply regular package files and registry SemVer dependencies. Use the configured registry for required dependencies and provision any required peers on the consumer.

GET `/catalog/reviews` for records visible to the caller. Before approving, an administrator reads the exact archive via `/catalog/review-archive?name=<encoded-name>&version=<version>`, checks its code, patch, dependencies and SHA-256, then POSTs `action`, `name`, `version` and `sha256` to `/catalog/decide`. A different administrator from the submitter may approve or reject a submitted version and publish an approved one. An administrator can withdraw a published version. Conflicting decisions return 409. Rejected and withdrawn version numbers stay reserved.

Enable the [custom plugin indexes bundle](../../experimental/plugin-market-bundle/README.md) on the consumer profile and add the full `/catalog/index.json` URL as a trusted Discover index. The local installer confirms the exact package and registry and checks the running DSH version. The registry serves SHA-512 integrity for pnpm. Select a previously published compatible version to roll back. Withdrawal removes the version from the index and registry and returns 410 for its download URL. Previously downloaded copies stay on their devices. Disable or uninstall them in the local plugin manager.


A member can suggest a change to selected Markdown text at a specific version. Owners review it through the existing suggestion controls. The publication page also saves private mini program project versions and exports a selected version as a reproducible ZIP. Saving uses the last observed revision and rejects conflicting edits.

The group assistant publisher lists exact published skill versions for the catalog organization. Withdrawal, retired ownership or loss of the source archive makes that dependency unavailable at the next assistant request.

When group governance is installed, this plugin registers company document counts and accepted revision references in the audit console. Migration compares sharing grants, source digests and accepted versions; diagnostic responses omit document text.

Registered company documents retain their object ID, original bytes and revision history on handover. The recipient can edit, share and download that document. Document-specific grants continue to apply. The previous employee’s private library and library-wide grants stay separate.

<a id="model-experience"></a>
## Model Experience

### Object storage

#### What the model sees

Object bytes retrieved from `/objects/{id}/content` are delivered only to the authenticated HTTP client. With collaboration enabled, a signed-in task can read permitted documents and suggest revisions for owner review. Tool calls and results enter the Session log.

#### Token effect

Document reads return the requested accepted text or listing. Proposals include the submitted text in the tool call.

#### KV Cache effect

Binding an account may change available tools on the next request. Previously recorded results stay in history.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- One writer uses a private, unversioned bucket with exclusive write access. Upload bytes are bounded and buffered. IDs remain retired after deletion. The Session log, workspace paths and the desktop library index retain their existing owners.

<a id="dev-note"></a>
### Dev Note

None.

---
description: "A dedicated workplace storage profile"
kind: "package-bundle"
---

# @deepseek-ai/dsh-workplace-server

English | [中文](README.zh.md)

## Summary

Install this layer over dsh-base to serve organization accounts and private stored objects through separate loopback listeners.

## Table of Contents

- [Start a dedicated profile](#launch)
- [Private settings](#settings)
- [App publishing](#publication)
- [Extension distribution](#catalog)
- [Stop, back up and restore](#recovery)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="launch"></a>
## Start a dedicated profile

Prepare the checkout with its normal installation and build. Set DSH_HOME to a dedicated absolute directory with a single writer. Configure the [account file](../../identity/workplace-identity/README.md#use) and the object settings below using absolute paths in DSH_WORKPLACE_ACCOUNTS_FILE and DSH_WORKPLACE_OBJECTS_FILE. Run these commands from the repository root.

```sh
pnpm dsh plugin --profile workplace-server add "link:$PWD/packages/bundle/workplace-server"
pnpm dsh --profile workplace-server
```

The default account port is 17824. The object port comes from the private settings. Authenticate via POST /api/login on the account origin, then use the returned session in the [object API](../../storage/storage-workplace/README.md#api). The workplace_objects and workplace_collaboration domains route to workplace.sqlite. Organization membership stays in the profile’s identity data.

<a id="settings"></a>
## Private settings

Include the tenant ledger in the workplace SQLite backup. An optional partnerApplications array in the group file imports the company ID, application ID, name, provider, HTTPS URL, license flag and optional user and enrollment-generation seats. Administrators manage visibility in AI resources.

Set `DSH_WORKPLACE_GOVERNANCE=1` to open the [group console](../../../docs/user/guide/group-console.md) and require bound model requests on this profile. For single sign-on set `DSH_WORKPLACE_OIDC_FILE` to the absolute private settings path and register the account listener’s exact `/sso/callback` URI. See [identity and policy settings](../../identity/workplace-identity/README.md#resources).

Use a dedicated private bucket. The service credential needs bucket HEAD and object HEAD, PUT, GET and DELETE, including permission to distinguish a missing key. Stop the object server before replacing its underlying files when restoring a filesystem-backed service. Limit the settings file to its operator. Set endpoint to an HTTPS origin or loopback HTTP origin, bucket to its name, region to the signing region, and accessKeyId and secretAccessKey to the private storage credentials. Supply positive integers for maxUploadBytes, maxConcurrent, pageSize, timeoutMs and linkTtlMs. Set port to a loopback port, or zero for an assigned port. Example limits for small files are 1048576 bytes, 8 requests, 50 items, 30000 ms and 60000 ms respectively.

Enable the team library by adding `"collaboration": {"maxTextBytes": 131072, "maxLines": 2048, "pollMs": 2000}` to the private object settings. Open `/library` on the object listener. To show its sign-in link in the office Library page, set DSH_WORKPLACE_LIBRARY_URL to the complete library URL when starting the office profile. Each team member signs in with a workplace account. See [team roles and revisions](../../storage/storage-workplace/README.md#collaboration).

<a id="publication"></a>
## App publishing

To enable the manager, add the following publication settings to the private object configuration. The visitor listener binds to IPv4 loopback on port (zero selects a temporary port). Use a stable port for links that must work after restart. maxVersions bounds drafts per site and maxPreviews bounds concurrent temporary grants. The object limits also apply.

```json
{"publication": {"target": "preview-only", "port": 0, "maxVersions": 32, "maxPreviews": 64}}
```

Use preview-only for private draft review, loopback for explicitly local links, or a dedicated HTTPS origin for visitors. For HTTPS, forward only the visitor listener with the original Host, configure valid DNS and TLS, and disable edge caching. Use a separate site with no shared cookies or workplace API routes. The manager checks the advertised origin before issuing a preview or publishing. The operator owns hosting and TLS; the browser receives no environment credentials. See [release controls](../../storage/storage-workplace/README.md#publication).

<a id="catalog"></a>
## Extension distribution

In the private object settings file, add `"catalog":{"organization":"north","scope":"@workplace","maxExpandedBytes":8388608,"maxFiles":512,"maxVersions":64}`. Use your own organization and a dedicated namespace. The byte limit applies after gzip expansion; the upload limit applies to compressed bytes. The server retains at most maxVersions per package, including rejected and withdrawn releases. Read the [submission and moderation API](../../storage/storage-workplace/README.md#catalog).

To recover, stop the workplace listener and back up the SQLite database, roster and private bucket together. Restore a matched set while offline. Reconcile reviews, withdrawn versions and revoked accounts against decisions made after the backup. Before reopening, compare reviewed SHA-256 and registry SHA-512 with downloaded bytes and verify that withdrawn URLs return 410. Removing the catalog settings while stopped disables distribution and preserves records.

<a id="recovery"></a>
## Stop, back up and restore

Stop the profile, verify the writer has exited and exclude other bucket writers. Take a coordinated backup of the entire private Harness home, account and object settings, and all bucket keys. Include SQLite journal sidecars if present. Record the bucket name, backup identity and SHA-256 of selected files externally. Store secrets separately with restricted access.

Restore all components from the same point to an isolated home and private bucket copy. Keep the configured bucket name and embedded namespace; a separate test endpoint can serve that copy. Check membership, deletions and external changes since backup before allowing access. Sign in again, list metadata, download control samples and compare hashes. Reopen the original profile only after reconciling external changes. For a failed upgrade retain both media, use the compatible binary and coordinated backup, or apply an explicit forward migration. Never lower the database version manually. An unclean exit can leave the [identity writer lock](../../identity/workplace-identity/README.md#resources).

For collaboration, compare the restored original digest, latest accepted revision, pending suggestions, and both library and document grants. Reconcile all subsequent revocations before reopening. Removing the collaboration setting after stopping the writer disables new review requests and preserves committed records.

Before restoring publication data, disconnect the public route and stop accepting changes. Restore SQLite with the matching private objects and identity data. Reconcile each active version, withdrawal and membership revocation since the backup. Check the visitor link and digest with a separate client before reopening. Removing the publication settings while stopped disables both listeners’ publication routes and preserves drafts.

Governed deployments keep model attempts, desktop policies and device receipts in the workplace SQLite backup. [Group console configuration](../../identity/workplace-identity/README.md#resources) describes the private catalog and reconciliation fields.

For a mapped group, Operations exports a company baseline from the authoritative source. Freeze changes, export every selected company and store these JSON objects as one private JSON array outside the candidate. It contains employee and resource identifiers, decision fingerprints and withdrawal history. Store its checksum through a trusted operational channel. Setting `governance: false` in the group file disables the service-account and migration controls. A configured migration target requires governance and an explicitly designated headquarters controller.

The bundled [recovery utility](operations/recovery.py) supports a stopped local installation with `accounts.json`, `group.json`, private `home/` data and a local `objects/` bucket mirror under one root. Run `python3 operations/recovery.py backup SOURCE BACKUP` and keep the printed SHA-256 independently. Run `python3 operations/recovery.py restore BACKUP NEW_TARGET --sha256 DIGEST --controller USER --baseline /absolute/source.json`. Both destinations must be new. The utility excludes runtime profiles. Provision compatible application packages, external settings and signing material separately. Stop other bucket writers and isolate auxiliary ingress. Verify the complete production backup, retention and restore times under the deployment's own recovery policy.

After restore, only the designated headquarters controller can log in. Review differences in Operations and replay subsequent account closures, revocations, demotions, withdrawn service credentials and review permits. The service checks the exact source journal prefix before applying membership changes. Resolve any remaining policy, credential, document or release differences against the source before opening a pilot. Open an exact department, test the employee flow, then activate that company. Each wave pins an employee set and enrollment generations. Pausing admission closes affected logins. Other companies retain their own wave. Keep the previous compatible binary and a coordinated backup for a binary rollback.

<a id="model-experience"></a>
## Model Experience

### Object storage

#### What the model sees

The account plugin can contribute `read_workplace_roster` to a separately bound agent. The optional team library registers read_shared_document and suggest_shared_document for bound tasks.

#### Token effect

Document reads return the requested accepted text or listing. Proposals include the submitted text in the tool call.

#### KV Cache effect

Binding an account may change available tools on the next request. Previously recorded results stay in history.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- This profile serves one host and one private bucket. Hosted ingress, enterprise identity and multi-writer recovery require separate deployment capabilities.

<a id="dev-note"></a>
### Dev Note

None.

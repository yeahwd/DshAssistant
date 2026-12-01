---
description: "Local workplace accounts"
kind: "package-reference"
---

# @deepseek-ai/dsh-workplace-identity

English | [中文](README.zh.md)

## Summary

Sign in with an individual access key to view or download your organization’s roster. Administrators can revoke or restore a member and inspect their organization’s administration history. Closing your own account requires entering its name.

## Table of Contents

- [Run the local account service](#use)
- [Resource access and recovery](#resources)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use"></a>
## Run the local account service

Install this optional plugin in the Web profile. Use a dedicated Harness home with one writer and its own storage backend. Set `DSH_WORKPLACE_ACCOUNTS_FILE` to the absolute path of an operator-owned JSON array. Each item has a globally unique `user`, one `org`, a `role` of `admin` or `member`, and a `keyDigest`. Each organization needs an administrator. Generate a separate random 32-byte key per person, encode it as lowercase hexadecimal, and store only the SHA-256 digest of that encoded string in the file. Deliver keys privately.

For a password, replace that account’s `keyDigest` with `passwordHash`. The command below prompts without echo and prints a salted scrypt verifier. Store the verifier in the private provisioning file and restart the service. The same password signs in to the console and Office Desktop.

```sh
python3 -c 'import getpass,hashlib,secrets; salt=secrets.token_bytes(16); password=getpass.getpass().encode(); assert 0<len(password)<=1024; print("scrypt-v1:"+salt.hex()+":"+hashlib.scrypt(password,salt=salt,n=131072,r=8,p=1,maxmem=201326592,dklen=32).hex())'
```

From the checkout run `pnpm dsh web --patch apps/cli/config/examples/workplace-identity.patch.yml --no-open`. Open `http://127.0.0.1:17824/`. Set `DSH_WORKPLACE_PORT` to choose another port. The listener has its own sign-in form, session lifetime and allowlisted operations. Login keys are loaded at startup. Membership is seeded only on first use. Login, membership changes and account closure apply to the local service.

### Members, delegation and eligibility

The tenant console saves company publications, landing rules, app distribution and their administrative history with an expected revision. The employee portal checks department scope, current membership and partner seats on each read.

Management pages share a fixed header, grouped sidebar, page title, compact controls and independently scrolling tables. The account remains visible at the bottom of the sidebar. At narrow widths, the navigation becomes a disclosure that closes with Escape or an outside click; focus follows the visible navigation when the width changes. Model management separates the existing catalog, company policies and effective policy into keyboard-accessible tabs. Model editors open in a right drawer with fixed actions; Escape and Cancel return focus to the trigger. Knowledge library and Deployment operations are private extensions and do not link to unrelated vendor articles. Organization and members contains Organization directory, Directory sources, Authentication sources and Directory visibility. Member import is under the directory’s bulk actions. Directory visibility provides hidden, outside-department and restrict-all rules with explicit target, allowed and exempt audiences.

In **Organization and members → Organization directory**, select a department and choose **Add member**. Enter a name, primary department and at least one phone number, email or username. User ID, employee number, job title and start date are optional; a blank user ID is generated and cannot be changed. Select additional departments and an optional seat grant in the same drawer. Row editing retains identity, credentials and the primary department; changing a seat requires a separate seat permission. Invalid inputs remain visible, stale revisions are rejected, and identical retries return the original receipt. Column settings affect display only; exports use the fixed workbook schema and the current filtered or selected member set. Public activation invitations are unavailable in this private deployment. In member details, issue a temporary password and deliver it privately. Employees set a personal password on the sign-in page. Resets invalidate sessions; duplicate aliases across companies require the company ID at sign-in.

In **Access and delegation**, grant employee eligibility, optionally set a company limit, or delegate inspection and eligibility management to a department. Choose descendants explicitly and enter the expiry with its time zone. Delegates can inspect only their assigned branches. Company administrators retain credential management; Role management owns custom-role delegation. Member details and the reverse model lookup show effective access and blocking reasons. Deactivation ends sessions and removes enrollment-bound grants. Restoration evaluates current seat policies without restoring old manual grants or roles. Audit references identify the reviewed changes.

`POST /api/member-update` accepts the member fields plus `target`, the reviewed ledger `revision` and a stable `requestId`. It requires a current company administrator or a live `members.write` grant covering the target, and local-password mode. Custom administrators cannot edit super-administrator profiles. The user ID and primary department must match the existing member; stale revisions and conflicting aliases return 409. A successful update stores the profile and audit receipt together; failed writes preserve the prior profile, and identical retries return the original receipt.

**Role management** provides a role tree, three-step editor, module permission tree, member selection and scope editing. Directory, seats and visibility permissions use live department identities; company-wide model, resource, client, security, usage, audit, settings and application actions require all-company scope. Headquarters retains the model catalog ceiling. `POST /api/roles` returns visible roles; `POST /api/role-change` accepts `org` and a JSON `payload` containing `revision`, `requestId` and a `save`, `assign`, `remove` or `delete` command. Definitions, enrollment-bound grants and receipts commit together. Child permissions cannot exceed their parent, and delegated bindings cease when the parent grant is removed. Occupied roles and roles with children cannot be deleted. Account storage reads versions 1–5 and writes version 6; follow the [account upgrade guide](../../../docs/upgrade-guide/v0.2.2-rc.1/office-workplace-login/guide.md) before rollback.

Host plugins register additional destinations with `ctx.workplaceConsolePages.register(page)` in an effect. Pages supply localized titles, required actions, availability and authorized display fields; every read checks live authority. `registerPermission` contributes effect-owned `app.<id>.<action>` permissions and their dependencies. The owning application must also check `directory.permitsModule` in each protected operation. Unregistered permissions and missing dependencies stop authorizing immediately.

### Departments, workbooks, seats and visibility

Department details show the immutable ID, name, parent and leader. Editing rejects duplicate siblings, cycles, excessive depth and foreign-company leaders. Moving a member writes the company assignment and then the identity ledger; failure of the second write is reported as unsuccessful. Retry the original request to reconcile both records without duplicating the company receipt. This operation is not a cross-domain atomic transaction.

**Bulk actions → Import / update members** accepts `.xlsx` files with the `Members` sheet and fixed headers: `userId`, `name`, `department`, `otherDepartments`, `username`, `phone`, `email`, `employeeNumber`, `position`, `joinedOn`, `password`. The template includes department IDs. Rows match by immutable user ID and independently create or update accounts. Blank cells clear profile fields; blank passwords retain credentials. Existing personal passwords cannot be overwritten. Failures retain successful rows, support failed-row retries and export password-redacted failure workbooks. Batch management separately moves, enables, disables or closes selected members with per-member receipts. `maxBodyBytes` bounds the encoded request and compressed and inflated workbook content; operators must allow sufficient room for the template and payload encoding.

**Seat management** separates assigned members, department policies and the blacklist. Automatic policies cover current and new members; login policies allocate after verified sign-in. Multiple sources consume one seat, capacity exhaustion leaves members pending, and the blacklist overrides every source. Automatic grants cannot be individually released. Deleting policies individually or in a batch either retains their grants as manual allocations or reclaims only those sources. A batch validates every selected policy and commits once; an invalid policy or failed write leaves all policies unchanged. Department management limits the roster and picker to the selected branch. Export uses selected members or the current filtered list, with server-side scope checks. Seat mutations and member seat choices commit with their receipts in the identity ledger.

**Directory visibility** filters employee roster reads, exports, watches and model-visible directory tools. Restrict-all rules take priority; otherwise restrictions intersect. Hidden departments can be bypassed through a separate visible department identity, but an explicitly hidden person remains hidden except to exempt viewers. Self remains visible. Department-scoped outside restrictions apply only when all viewer identities are covered; explicit member targets always apply. These rules do not grant resource access and do not hide the administrator’s authorized management roster.

### Identity sources and open applications

Company administrators configure independent directory and authentication sources, field mappings, synchronization policies, account association, workbench entries and OAuth applications. Credentials remain encrypted on the server. See [enterprise identity integrations](integrations/README.md) for deployment settings, recovery requirements, directory API access and limitations.

### Group-managed models

Under **AI resources → Models → Model list**, a headquarters administrator chooses **Add model** and enters a model ID, display name, OpenAI-compatible base URL, upstream model ID and API key, then publishes the model to the group baseline. Each model has a context window and maximum output. Changing the upstream address requires a fresh credential or an explicit choice of an unauthenticated private endpoint.

Select a company and grant access under Company model access. Employees discover authorized models in Office Desktop; the workplace forwards conversation and tool requests. Unpublishing a model, withdrawing company access or ending a login blocks subsequent inference. Upstream credentials remain in the private workplace data file `workplace-models.json`; restrict access to this file and its backups.

On first upgraded startup, the service freezes published routes admitted to each mapped company. Headquarters controls that ceiling; companies may narrow it. Existing eligibility migrates to manual seats. New employees receive a manual grant or a current department-policy grant. Employee model discovery checks model publication, company admission and personal eligibility together.

In Operations, company administrators issue, rotate and withdraw expiring service accounts. A service key is displayed once and can call only the company diagnostic counts at `POST /api/service-diagnostics`. Audit exports include a disclosure receipt. In Account, a document owner may grant a named company auditor or administrator access to one accepted revision until a UTC deadline. Reading through governance also requires current library access and the original active enrollments. The audit receipt records the permit identifier. For admission after restoring an installation, see [company migration](../../bundle/workplace-server/README.md#recovery).

<a id="resources"></a>
## Resource access and recovery

For browser single sign-on, select `identityMode: oidc`. Set `oidcFile` to an absolute private JSON file containing `issuer`, `clientId`, optional `clientSecret`, positive `loginTimeoutMs` and `subjects` entries with unique `sub` and pre-provisioned `user`. Register the account origin plus `/sso/callback` as an exact redirect. The authorization code flow checks PKCE, state, nonce and the signed ID token. Use HTTPS for the provider, or IPv4 loopback HTTP for an isolated deployment. Password or local key login is disabled in OIDC mode.

Enable `governed` to let an administrator replace connector and model allowlists, concurrent job limits and private object retention days. Administrators can promote or demote active members. Existing sessions immediately use the new role and the last active administrator is protected. Each policy save requires the displayed revision. Model and connector lists start empty. An asterisk allows all routes and an empty list denies all. Search the organization audit by acting account and outcome. Existing sessions use new rules at their next dispatch. The policy history records actor, organization, revision, time and outcome. Membership generation stays in the separate membership journal.

The governed console aggregates membership, pending distributions and companies with model access across the administrator's scope. Headquarters model administrators can open a company's authorization page from the access matrix. Each company owns a department tree. Its directory includes descendants when filtering by department, while assistant distribution checks the exact department assignment. The console also provides resource policies, audit exports and deployment status. Employees see personally accessible sources and released departmental assistants. Usage shows the registered worker ledger and identifies disconnected providers. See the [group console guide](../../../docs/user/guide/group-console.md) for the operating steps.

Before enabling retention, stop the profile and back up its complete directory, SQLite database and private bucket together. Rehearse on an isolated copy. Keep governance enabled when reopening a directory with saved policies. Older binaries can ignore policies or reject newer role or retention records. Use a coordinated pre-activation backup to roll back. After a cleanup interruption, keep the original media paired, reconcile the object journal and restart to finish its recorded intent. Reconcile all later revocations and expiry decisions before reopening a restored copy. Leave the original writer stopped until the copy has been verified.

The host grants a task access through `directory.bindAgent` using an authenticated workplace session. Its durable task binding limits future use to the original subject. Calls, downloads, stream updates and asynchronous roster exports check live membership inside the resource owner. The management log records organization, actor, subject, action and UTC time in the same durable write as the membership change. An external Cordis provider can supply `workplaceAuthenticator.authenticate` in adapter mode. It authenticates subjects already provisioned in the local directory.

Before enabling, record the configured storage backend, data root and accounts file. Stop the profile, verify the process exited, and copy the entire storage root and provisioning file to restricted backup storage. For a recovery rehearsal restore the stopped copy to a separate home, start against that copy, check the scoped audit and revoked/closed identities, and confirm the old session fails. A snapshot taken before revocation can restore old authority. Reconcile subsequent changes with the administrator before allowing sign-in. After an abnormal exit remove the empty `.workplace-identity.lock` directory only after confirming the original writer is stopped. Disabling the plugin ends sessions and retains committed records.

For device enrollment, `Directory.enrolledMember(org, user)` returns current membership and the count of committed revocations or closures. Store that generation with the enrollment and check it on each request and scheduled dispatch. Restoring membership requires a fresh enrollment.

A shared-resource provider calls `directory.agentMember(sessionId)` for each Agent operation. It returns the live member bound to that Session and rejects expired or revoked bindings. The resource provider applies its own document permissions.

A signed-in account can list its original host-bound Session IDs for [usage reconciliation](../../workflow/cloud-execution/README.md#usage). The list survives logout and restart. Each read checks current membership.

For a department pilot, preview its direct and additional members, then select whether to include descendants. The approver sees the current audience and the counts with source and execution access. A rollback creates a new review of the prior source revision. The catalog supplies exact skill versions. Optional `connectorBindings` in the group file identify the company, user, enrollment generation, connector, read action and external account. The connector provider must report that account ready with the required scopes.

The usage page shows individual gateway attempts and job settlements. Private clients may send `x-workplace-request` for retries. An assistant run supplies its approved release and model. Missing provider token counts remain unknown.

For desktop delivery, set `delivery.directory`, `delivery.publicKey` (absolute paths) and `delivery.heartbeatSeconds` in the group file. The directory contains the installer files, `index.json` and its binary Ed25519 signature `index.sig`. Each array entry has `id`, `platform`, `version`, `file` and lowercase `sha256`. After platform signing, use [the catalog signer](../../../apps/desktop/scripts/sign-workplace-catalog.mjs) with the index and publisher private-key paths, then deploy the catalog and reload the service. The server needs only the public key. A paused departmental pilot blocks the company fallback. Download completion, installed-version reports and observed zoom reports are recorded separately.

On the account page, a document owner can register a team document for company handover. Under Access and delegation, select an active colleague in the same company to receive registered documents and department assistants when an employee leaves. Company audit shows the handover, the responsible administrator, each withdrawal attempt and available provider references. Check uncertain results with the provider before retrying. Other active users retain shared external accounts.

<a id="model-experience"></a>
## Model Experience

### Organization membership

#### What the model sees

The model sees `read_workplace_roster` only for a host-bound agent. It receives visible roster rows through the ordinary logged tool result. For an authorized departmental assignment, `read_department_assistant` lists published assistants or reads a specified source revision. The account key and login handle stay outside model input.

#### Token effect

A tool declaration adds request tokens only for bound tasks. Returned roster rows and approved document text add tokens in proportion to their size.

#### KV Cache effect

Binding or revocation can change the next request’s tool list. Previously recorded tool results remain historical.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- This local deployment supports one organization per subject and requires a private data root. Its listener binds only to IPv4 loopback. Group administration uses explicit company delegation; document access also requires the resource owner’s grant. Desktop owner RPC requires separate access controls. Opaque login sessions, open streams and export results expire on restart.

<a id="dev-note"></a>
### Dev Note

None.

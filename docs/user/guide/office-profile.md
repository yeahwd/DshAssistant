# Start a separate office profile

English | [中文](office-profile.zh.md)

This tutorial creates an optional office composition from a prepared source checkout. It uses the existing Web application with an office assistant preset for file tasks. You need installed workspace dependencies, a supported Node version, and a model configured through Web settings.


Connections manages configured OAuth accounts, cancellation, refresh and revocation. Unknown external writes require reconciliation before later writes. Add provider endpoints and credential references to the `connector-oauth` overlay configuration; live account validation is platform-specific.

## Create and install

Run from the checkout root. Choose an unused profile name if `office` already exists.

```sh
pnpm run build
pnpm dsh --profile office --from-default-profile web --dump-config
pnpm dsh plugin --profile office add "link:$PWD/packages/bundle/office-app"
pnpm dsh --profile office --no-open
```

The second command initializes the profile and prints its configuration without starting a server. Installation adds the local bundle after base and Web. Keep the checkout available while referenced. The final command prints the authenticated Web URL; open it, configure a model, choose a workspace, and start a new Session with the `office` preset.

Try “Create a meeting agenda in agenda.md.” Inspect the actual file before treating the task as complete. Writes use the existing permission policy. The [bundle reference](../../../packages/bundle/office-app/README.md) describes scope and limitations.

In Settings > Models, save a provider and its API key; account sign-in is optional. Under Verify a model, select a saved model and create its test task. This also selects the ordinary default model and may incur provider charges. A text reply confirms only that request. Inspect image/context declarations and run a file task in a temporary workspace to verify tools. Correct missing or rejected keys in Models; sign in again for expired account authorization. Reopened tasks retain their selected model.

## Manage tasks and projects

Create a workspace from the sidebar directory picker, then start its task. Use row actions to rename tasks and workspaces, pin tasks, or archive them. Search finds task names; View options switches between one list and workspace groups and can show archived tasks. Unarchive returns a task to its recorded project position. Delete workspace removes its registration; its directory and task history remain, and retained tasks appear under Ungrouped.

While a task runs, send another instruction to queue it or use Stop generating to stop the active turn. Pending queue items remain available for explicit continuation. Open the task to inspect a failure or stopped turn before continuing. Recent work distinguishes running, completed, stopped, failed, blocked, output-limited and incomplete turns; Saved means no outcome is available. A completed turn does not verify its file contents. Restart with the same profile and home to reopen projects and history.

For separate file ownership, create tasks in separate workspace directories. Two tasks in the same directory can edit the same files. Git users can enable the optional experimental Change requests & worktrees bundle and ask each task to create its own worktree. Each checkout starts from a committed revision; existing staged, unstaged and untracked files stay in the source checkout. A duplicate branch or checkout path fails rather than replacing it.

## Save and reuse experts

Open Experts in the sidebar and choose a workspace. Select Create expert, enter a name and role instructions, and select the installed skills, connections and local capabilities it may use. Save, then start a task and enter its request in the conversation. Missing dependencies prevent startup; restore the named skill or connection before trying again.

Edit and save to create another version. Copy creates a separate draft. Existing tasks retain their saved version after editing, disabling or deleting the expert. Definitions retain references to skills and connections, not copies of their contents. See the [expert service limitations](../../../packages/preset/office-experts/README.md#known-limitations-and-deferred-work) before granting shell access or removing the bundle.

## Import and manage skills

Open Skills to browse instructions and search by name or description. Enter an absolute Host folder containing SKILL.md and select Import skill. Use the same entry to disable, update or remove the copied installation. A failed update retains its installed version. Missing programs or plugins appear on the card and prevent managed-skill invocation. Choose for an expert opens the versioned expert editor; Manage executable plugins opens the existing package manager. See the [library limits and dependency format](../../../packages/skill/office-skills/README.md#use-this-package).

## Try the overlay

For an invocation-only trial, use the example overlay instead of installation. A separate home isolates trial settings and history from ordinary DSH.

```sh
DSH_HOME="$PWD/.office-trial" pnpm dsh web --patch apps/cli/config/examples/office.patch.yml --no-open
```

Configure model settings and credentials in that separate home. Use the same home and overlay to continue the trial. Do not apply this overlay to a profile that already includes the bundle.

## Disable or remove

Disable the bundle in the profile's plugin manager to remove its preset and office home while keeping the package installed. To remove the installation, stop that profile and run:

```sh
pnpm dsh plugin --profile office remove @deepseek-ai/dsh-office-app
pnpm dsh --profile office --no-open
```

New Sessions use the Web configured default unless you selected another default explicitly. Files and history remain. Reinstall or re-enable the bundle before continuing an `office` Session. For an overlay trial, omit `--patch` on the next launch to remove its contribution; retain its home to keep history.

## Deploy and recover a single-host workplace

1. Prepare a separate absolute `DSH_HOME` for the workplace service. Pin the checkout and worker image, build the checkout, and limit private configuration to its operator. Set `DSH_WORKPLACE_ACCOUNTS_FILE`, `DSH_WORKPLACE_OBJECTS_FILE` and `DSH_WORKPLACE_WORKER_FILE` to absolute paths. Use a private bucket and a single writer. Keep the office Web profile in its own home. [Server settings](../../../packages/bundle/workplace-server/README.md#settings) · [Worker settings and launch commands](../../../packages/bundle/workplace-worker/README.md#launch)
2. On the service host, install the server and worker layers into the same workplace-worker profile using the linked launch commands. Start that profile. Enable the team library in object settings and configure `DSH_WORKPLACE_LIBRARY_URL` in the office profile when sharing text. For offline device sync, set `DSH_WORKPLACE_SYNC_PORT` before starting the worker. Sign in with two test accounts, verify that each sees its own private file, then submit a document job and compare the downloaded report with its input digest. [Library and device access](../../../packages/bundle/workplace-worker/README.md#launch)
3. Before upgrading, close external routes and pause writers, timers and new jobs. For metered jobs, set `metering.acceptNewJobs` to false and restart the profile. Resolve running jobs against their leases and external results. Stop the profiles and other bucket writers. Save the checkout/package versions, image ID, profile settings, account files, entire home including SQLite journal sidecars, private bucket, and user workspaces under one backup ID. Preserve secrets privately. Record file and object SHA-256 values outside the backup. [Coordinated backup](../../../packages/bundle/workplace-server/README.md#recovery)
4. Restore that set into a separate home and private bucket endpoint, keeping its bucket name and namespace. Start a single writer with external routes closed. Check files and history, tenant access and revoked members, worker results, outstanding reservations, refunds and withdrawn releases against the cutoff and later decisions. Restore the office bundle before resuming an office Session. If any comparison fails, keep admission closed and retain both copies. To roll back, start the earlier build on a matching pre-upgrade backup, reconcile later changes, then reopen only the checked routes. [Job recovery](../../../packages/workflow/cloud-execution/README.md) · [Release withdrawal](../../../packages/bundle/workplace-server/README.md#recovery)

This deployment supports local document jobs and team review of Markdown and plain text. Browser storage belongs to each registered browser. Native Office co-editing, physical mobile workflows, public distribution and payment processing require separate qualification. Provider tokens, worker runtime and stored bytes are distinct usage units. A currency estimate requires the selected provider rates, infrastructure costs and billing period.

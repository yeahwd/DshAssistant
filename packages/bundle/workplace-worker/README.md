---
description: "Workplace worker profile layer"
kind: "package-bundle"
---

# @deepseek-ai/dsh-workplace-worker

English | [中文](README.zh.md)

## Summary

Add this layer to a dedicated workplace server to dispatch private document jobs to independently running workers.

## Table of Contents

- [Start a worker profile](#launch)
- [Mobile browser access](#mobile-web)
- [Execution settings](#settings)
- [Feishu remote assistant](#assistant)
- [Isolation and operator access](#isolation)
- [Stop and recover](#recovery)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="launch"></a>
## Start a worker profile

Prepare the [server profile settings and private home](../workplace-server/README.md#launch). Set DSH_WORKPLACE_WORKER_FILE to the absolute path of a private JSON file. Run from the built repository.

```sh
pnpm dsh plugin --profile workplace-worker add "link:$PWD/packages/bundle/workplace-server"
pnpm dsh plugin --profile workplace-worker add "link:$PWD/packages/bundle/workplace-worker"
pnpm dsh --profile workplace-worker
```

To enable [device sync](../../workflow/cloud-execution/README.md#sync), set `DSH_WORKPLACE_SYNC_PORT=17827` before starting the profile. Open `http://127.0.0.1:17827` in each browser. From another machine, forward that local port to the server’s loopback listener over an authenticated tunnel. Use a dedicated, stable port on each device so its existing registrations and offline edits remain accessible.

<a id="mobile-web"></a>
## Mobile browser access

On a host running the worker profile, configure a dedicated HTTPS virtual host in Apache HTTP Server 2.4. Enable its TLS, proxy, HTTP proxy, headers and authorization modules. Use an address reachable from the phone, a certificate trusted by the phone, and an existing HTTPS listener. Set the authority to the exact public host, including its port when using a nondefault port. Set the worker port to its private loopback job listener. Replace the certificate and include paths with deployment paths.

```apache
Define DSHMobileAuthority mobile.example.org
Define DSHWorkerPort 17826
<VirtualHost *:443>
    ServerName ${DSHMobileAuthority}
    SSLEngine on
    SSLCertificateFile "/etc/ssl/mobile/fullchain.pem"
    SSLCertificateKeyFile "/etc/ssl/mobile/privkey.pem"
    Include "/srv/workplace/worker/mobile-httpd.conf"
</VirtualHost>
```

The [configuration shipped with this bundle](./mobile-httpd.conf) checks the browser host and origin before forwarding mobile requests to the local worker. Open `https://mobile.example.org/mobile` in the phone browser and sign in with a workplace account. The worker checks access to each task, result and library document. Enable the team library in the private object settings to offer document review. See the [worker service](../../workflow/cloud-execution/README.md) for its supported document tasks.

To suspend mobile access, take the virtual host out of service. Stop the worker before restoring a matched backup of the workplace database, private bucket and account settings. Compare submitted task IDs, confirmed approvals and completed results with the restored records before retrying an interrupted operation. Verify the mobile login and a scoped result, then reopen the virtual host.

<a id="settings"></a>
## Execution settings

Select a trusted Linux image containing sh, base64, wc, tr, sleep and sha256sum, with no declared volumes. Preload it and replace the image value with the immutable ID from docker image inspect. Use the Unix socket of the intended engine. The size limits are in bytes. Choose a lease longer than the polling interval and the expected observation delay at full capacity.

```json
{
  "provider": "docker",
  "socketPath": "/var/run/docker.sock",
  "image": "sha256:<64 lowercase hex digits>",
  "port": 17826,
  "pollMs": 500,
  "leaseMs": 30000,
  "timeoutMs": 8000,
  "maxPending": 12,
  "maxBodyBytes": 8192,
  "maxDelaySeconds": 60,
  "memoryBytes": 33554432,
  "nanoCpus": 250000000,
  "pidsLimit": 24,
  "workspaceBytes": 1048576
}
```

<a id="assistant"></a>
## Feishu remote assistant

Set `DSH_WORKPLACE_CHANNEL_FILE` to an absolute, operator-private JSON file. Verify each workplace account and its actual Feishu app-scoped open_id and direct chat_id. Each configuration serves one self-built app and tenant, with one private conversation per account. The member confirms the route at `/assistant` on the worker origin.

```json
{
  "appId": "cli_example",
  "tenant": "example_tenant",
  "apiOrigin": "https://open.feishu.cn",
  "appSecret": "<private app secret>",
  "encryptKey": "<private event encryption key>",
  "verificationToken": "<private event verification token>",
  "freshnessSeconds": 300,
  "routes": [{
    "org": "north", "user": "sam", "openId": "ou_example", "chatId": "oc_example",
    "expert": "document-statistics", "attachments": true
  }]
}
```

Enable the bot, receipt of direct messages, access to authorized message attachments and replies. Publish the test app, subscribe to im.message.receive_v1 and enable event encryption. Forward only POST /assistant/events/feishu over HTTPS to the worker. Preserve the original request bytes and Feishu signature headers and set Host to the actual upstream loopback host and port. Keep management and job endpoints private. See [remote assistant](../../workflow/cloud-execution/README.md#assistant) for member binding.

<a id="isolation"></a>
## Isolation and operator access

The [execution provider](../../workflow/cloud-execution/README.md#provider) uses Docker Engine API v1.45. Each attempt gets a non-root container, no external network, a read-only root, dropped capabilities, resource limits and a private tmpfs. The filesystem, shell and utilities all run there. The trusted Docker administrator can inspect the task input and short-lived credential until the container is removed. Restrict access to the socket, private home, database and backups.

<a id="recovery"></a>
## Stop and recover

Stopping the profile closes admission. Accepted containers continue. Restart the same private home against the same engine to reconcile outstanding leases; completed receipts survive shutdown on the engine. Preserve the server backup, job ledger, engine identity and object store together. Before restoring snapshots or resubmitting a review case, check worker state and external object IDs and digests with the owner. A mismatched engine blocks admission. Restore the original environment or perform an audited forward migration.

To suspend sync, stop the profile and unset `DSH_WORKPLACE_SYNC_PORT` before restarting. This closes device admission and cloud scheduling. Existing worker jobs can still settle. Keep the complete workplace database, account directory, object store and original execution engine. Before resuming with the same port, check outstanding job IDs and receipts on the engine. Restoring an older database can roll back revocations and cursors. Keep the listener isolated until the operator has reapplied missing revocations and reconciled outstanding external jobs.

To suspend the assistant, close callback forwarding, stop the worker and unset DSH_WORKPLACE_CHANNEL_FILE. Retain the private configuration, account directory, and coordinated workplace.sqlite, object store and execution engine. Before reopening, compare sending and review receipts against the original conversation. Reconcile unbindings, membership revocations and jobs created after the backup. Apply outstanding authorization changes while isolated and confirm recipients before reopening admission.

<a id="model-experience"></a>
## Model Experience

### Document jobs

#### What the model sees

Job submission through `/jobs/{id}` is a client operation.

#### Token effect

Job operations add no model input.

#### KV Cache effect

The model request prefix stays unchanged.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- One trusted Docker Engine provides process isolation. This profile serves loopback clients and does not provision a hosted cluster.

<a id="dev-note"></a>
### Dev Note

None.

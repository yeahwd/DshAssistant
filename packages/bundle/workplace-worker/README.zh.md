---
description: "办公工作节点配置组合"
kind: "package-bundle"
---

# @deepseek-ai/dsh-workplace-worker

[English](README.md) | 中文

## 概述

在独立办公服务上安装本组合，可将私有文档任务派发至独立运行的工作节点。

## 目录

- [启动独立工作节点](#launch)
- [移动浏览器接入](#mobile-web)
- [执行设置](#settings)
- [飞书远程助理](#assistant)
- [隔离与运维权限](#isolation)
- [停服与恢复](#recovery)
- [模型体验](#model-experience)
- [已知限制与延后工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="launch"></a>
## 启动独立工作节点

准备[服务端配置和独立数据目录](../workplace-server/README.zh.md#launch)，将 DSH_WORKPLACE_WORKER_FILE 指向私有 JSON 文件的绝对路径。在已构建的工程根目录运行。

```sh
pnpm dsh plugin --profile workplace-worker add "link:$PWD/packages/bundle/workplace-server"
pnpm dsh plugin --profile workplace-worker add "link:$PWD/packages/bundle/workplace-worker"
pnpm dsh --profile workplace-worker
```

如需启用[设备同步](../../workflow/cloud-execution/README.zh.md#sync)，在启动前设置 `DSH_WORKPLACE_SYNC_PORT=17827`。在浏览器打开 `http://127.0.0.1:17827`。从其他机器访问时，使用经过认证的隧道，将本机端口转发至服务器的回环监听地址。每台设备使用固定的专用端口，以便继续使用已有注册和离线修改。

<a id="mobile-web"></a>
## 移动浏览器接入

在工作节点所在主机上为 Apache HTTP Server 2.4 配置专用 HTTPS 虚拟主机，启用 TLS、代理、HTTP 代理、请求头和授权模块。使用手机可访问的域名、手机信任的证书和已配置的 HTTPS 监听端口。公开主机名须与手机地址栏一致，使用非默认端口时包含端口号。工作节点端口填写本机回环任务监听端口，证书与 Include 路径替换为部署路径。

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

[随组合包分发的配置](./mobile-httpd.conf)先校验浏览器主机名和来源，再将移动请求转给本机工作节点。在手机浏览器中打开 `https://mobile.example.org/mobile`，使用工作区账号登录。每次读取任务、结果及团队文档都由服务端核验权限。要使用团队文档审阅功能，须在私有对象配置中启用团队资料库。支持的文档任务见[工作节点服务](../../workflow/cloud-execution/README.zh.md)。

暂停移动访问时，先下线该虚拟主机。恢复前停止工作节点，成套还原工作区数据库、私有存储桶和账号配置。重试中断的操作前，对照原任务编号、已确认的审批和结果核查恢复记录。验证移动登录和当前账号可读取的结果后，再开放入口。

<a id="settings"></a>
## 执行设置

选择含 sh、base64、wc、tr、sleep 和 sha256sum 且未声明卷的可信 Linux 镜像。预先加载，用 docker image inspect 查到的不可变标识替换 image，并填写目标引擎的 Unix 套接字。容量单位为字节。租期须大于轮询间隔，并覆盖满载时观察所有节点所需的时间。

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
## 飞书远程助理

将 `DSH_WORKPLACE_CHANNEL_FILE` 指向仅运维人员可读的私有 JSON 文件。核对每个组织账号及其真实飞书应用内 open_id 和私聊 chat_id。一套配置对应一个企业自建应用和租户，每个账号对应一个私聊。由成员在工作节点地址的 `/assistant` 再次确认绑定。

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

在飞书应用中启用机器人、私聊收信、读取获准附件和回复权限，发布测试版本，订阅 im.message.receive_v1，开启事件加密。以 HTTPS 单独转发 POST /assistant/events/feishu 至工作节点，保留上游请求体和飞书签名请求头，将 Host 设置为该节点实际的回环主机和端口。管理页面及任务接口仅对已授权客户端开放。配置与成员绑定见[远程助理](../../workflow/cloud-execution/README.zh.md#assistant)。

<a id="isolation"></a>
## 隔离与运维权限

[执行提供者](../../workflow/cloud-execution/README.zh.md#provider)使用 Docker Engine API v1.45。每次任务独占一个非 root 容器，禁用外网，根文件系统只读，移除 Linux capabilities，限制资源，使用私有 tmpfs。文件、Shell 和工具均位于该容器。受信任的 Docker 管理员在容器被释放前可以检查任务输入及短期凭据。限制对套接字、私有目录、数据库和备份的访问。

<a id="recovery"></a>
## 停服与恢复

停止 profile 会关闭受理入口，已启动的容器可以继续运行。使用原私有目录和原引擎重启以核对未结租约；已完成的回执保留在引擎。成套保留服务端备份、任务记录、引擎身份和对象存储。在恢复快照或重新提交 review 任务前，与所有者核对节点状态及外部对象编号、摘要。引擎身份不匹配会阻止受理，须恢复原环境或执行可审计的前向迁移。

要暂停同步，停止配置，取消设置 `DSH_WORKPLACE_SYNC_PORT` 后重启。设备请求和云调度随之关闭，已提交的工作任务仍可结算。保留完整办公数据库、账号目录、对象存储和原执行引擎。恢复相同端口前，按任务 ID 在引擎核对在途任务和回执。恢复旧数据库可能回退设备撤权和游标。请先隔离监听地址，补齐缺失的撤权记录，并核对外部在途任务后再开放。

暂停助理时关闭飞书事件转发，停止工作节点并取消设置 DSH_WORKPLACE_CHANNEL_FILE。保留私有配置、组织账号目录及同一时点的 workplace.sqlite、对象存储和任务引擎。重新开放前，对照原私聊核对所有发信中或需核对的回执，核对备份以后的解绑、成员撤权及已创建的任务。在隔离状态恢复这些授权变更，确认目标接收者后再启用入口。

<a id="model-experience"></a>
## 模型体验

### 文档任务

#### 模型看到什么

通过 `/jobs/{id}` 提交任务属于客户端操作。

#### Token 影响

任务操作不增加模型输入。

#### KV Cache 影响

模型请求前缀保持不变。

## 已知限制与延后工作

<a id="known-limitations-and-deferred-work"></a>

- 此组合由一个受信任的 Docker 引擎提供进程隔离，服务通过回环地址提供给客户端。托管集群需另行部署。

<a id="dev-note"></a>
### 开发备注

无。

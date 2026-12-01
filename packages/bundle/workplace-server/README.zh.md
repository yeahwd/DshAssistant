---
description: "独立组织存储服务配置"
kind: "package-bundle"
---

# @deepseek-ai/dsh-workplace-server

[English](README.md) | 中文

## 概述

将本组合安装在 dsh-base 上，通过两个独立的回环地址提供组织账号与私有对象存储服务。

## 目录

- [启动独立服务](#launch)
- [私有配置](#settings)
- [应用发布](#publication)
- [扩展分发](#catalog)
- [停服、备份与恢复](#recovery)
- [模型体验](#model-experience)
- [已知限制与延后工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="launch"></a>
## 启动独立服务

按仓库常规流程安装并构建。将 DSH_HOME 设为独立绝对目录，只运行一个写入进程。准备[账号文件](../../identity/workplace-identity/README.zh.md#use)及下述对象配置，将各自绝对路径赋给 DSH_WORKPLACE_ACCOUNTS_FILE、DSH_WORKPLACE_OBJECTS_FILE。在仓库根目录运行以下命令。

```sh
pnpm dsh plugin --profile workplace-server add "link:$PWD/packages/bundle/workplace-server"
pnpm dsh --profile workplace-server
```

账号默认端口为 17824，对象端口由私有配置指定。先在账号入口 POST /api/login，再使用返回的登录会话访问[对象接口](../../storage/storage-workplace/README.zh.md#api)。workplace_objects 和 workplace_collaboration 领域路由至 workplace.sqlite，组织成员关系保留在 profile 的身份数据中。

<a id="settings"></a>
## 私有配置

办公 SQLite 备份包含租户管理台账。集团配置文件可通过 partnerApplications 数组导入合作方应用的公司标识、应用标识、名称、来源、HTTPS 地址、授权状态和可选的成员席位及任职代次。管理员在 AI 资源管理中设置展示范围。

设置 `DSH_WORKPLACE_GOVERNANCE=1` 打开[集团管理台](../../../docs/user/guide/group-console.zh.md)，并要求此配置中的模型调用绑定成员身份。单点登录需要将 `DSH_WORKPLACE_OIDC_FILE` 设为私有配置绝对路径，在身份提供者登记账号入口精确的 `/sso/callback` 地址。参阅[身份与策略配置](../../identity/workplace-identity/README.zh.md#resources)。

准备独占的私有桶，服务凭据需要桶 HEAD 及对象 HEAD、PUT、GET、DELETE 权限，并能区分对象不存在。若对象服务使用本地文件作为介质，还原底层文件前须停止对象服务。将配置文件的读权限限制为运维账号。JSON 字段 endpoint 采用 HTTPS 源地址或回环 HTTP 源地址，bucket 为桶名，region 为签名区域，accessKeyId 和 secretAccessKey 为私有存储凭据。maxUploadBytes、maxConcurrent、pageSize、timeoutMs 和 linkTtlMs 均为正整数。port 指定回环端口，填零由系统分配。小文件场景的限制示例依次为 1048576 字节、8 个请求、50 项、30000 毫秒和 60000 毫秒。

在私有对象配置中加入 `"collaboration": {"maxTextBytes": 131072, "maxLines": 2048, "pollMs": 2000}` 可启用团队资料库。在对象服务地址打开 `/library`。启动办公 profile 时将 DSH_WORKPLACE_LIBRARY_URL 指向完整资料库地址，办公资料库页即可显示登录入口。每名成员使用自己的组织账号登录。参见[团队角色与修订](../../storage/storage-workplace/README.zh.md#collaboration)。

<a id="publication"></a>
## 应用发布

在私有对象配置文件中加入以下 publication 设置可启用发布管理。访客服务在 IPv4 回环地址监听 port 端口，零表示系统分配。需跨重启使用同一链接时，应设置固定端口。maxVersions 限制每个网站的版本数，maxPreviews 限制同时有效的限时预览数。文件大小和请求时限沿用对象配置。

```json
{"publication": {"target": "preview-only", "port": 0, "maxVersions": 32, "maxPreviews": 64}}
```

选择 preview-only 可审阅草稿，loopback 生成仅本机可访问的链接。对外托管需设置专用 HTTPS 源地址，配置有效 DNS 和 TLS，仅将访客服务转发到该域名，保留原 Host 并关闭边缘缓存。访客站点应使用独立站点域，隔离组织接口和登录 Cookie。发放预览或执行发布前会检查目标地址能否访问当前服务。托管及 TLS 由运维方管理，环境凭据仅保存在服务端。参见[发布管理](../../storage/storage-workplace/README.zh.md#publication)。

<a id="catalog"></a>
## 扩展分发

在私有对象配置文件中加入 `"catalog":{"organization":"north","scope":"@workplace","maxExpandedBytes":8388608,"maxFiles":512,"maxVersions":64}`，按实际部署替换组织及专用作用域。字节限额约束 gzip 解压后的大小，上传限额约束压缩包大小。每个包最多保留 maxVersions 个版本，包括拒绝和撤回的记录。参见[提交与审核接口](../../storage/storage-workplace/README.zh.md#catalog)。

恢复前停用工作区监听器，并成套备份 SQLite、组织名册和私有存储桶。离线还原同一批备份，对照备份之后的实际决定核对审核结果、撤回版本和已撤权账号。重新开放前，核对下载内容与审核 SHA-256、仓库 SHA-512 一致，检查撤回地址返回 410。停服时移除 catalog 配置可关闭分发并保留记录。

<a id="recovery"></a>
## 停服、备份与恢复

停止 profile，确认写入进程已经退出，并排除其他桶写入者。成套备份完整的 Harness 私有目录、账号与对象配置和桶内所有对象，包括尚存在的 SQLite 日志边车文件。另行记录桶名、备份编号与样本文件的 SHA-256，限制凭据备份的访问范围。

将同一时点的全部组件恢复到隔离目录和私有桶副本。保持配置的桶名与数据库记录的命名空间，可由独立测试端点提供副本。重新放开访问前核对成员权限、删除记录及备份后的外部变更。重新登录、列出元数据、下载样本并比对摘要。核对外部变更后再启用原 profile。升级失败时保留两份介质，使用兼容程序和成套备份，或执行有明确版本的前向迁移。禁止手工降低数据库版本。异常退出可能留下[身份写入锁](../../identity/workplace-identity/README.zh.md#resources)。

恢复协作资料时核对原件摘要、最后一个正式版本、待审建议以及资料库和文档两级授权。重新开放前逐项核对备份之后的撤权。停止写入进程后移除协作配置即可关闭新请求并保留已提交记录。

恢复发布数据前，断开公开路由并停止接收更改。成套还原 SQLite、私有对象和身份数据，核对备份后的上线版本、下线操作和成员撤权。重新开放前，用独立客户端核对访客链接与内容摘要。停服后删除 publication 配置可关闭发布管理和访客入口，并保留草稿。

启用集团治理后，办公 SQLite 备份包含模型调用尝试、客户端策略和设备回执。[集团管理台配置](../../identity/workplace-identity/README.zh.md#resources)说明私有目录和对账字段。

集团管理员在权威源端的「部署运维」导出各公司的授权基线。冻结变更后，将所选公司的导出对象组成一个 JSON 数组，在候选环境外私有保存，通过可信运维渠道保留校验值。基线包含员工和资源标识、权限指纹及撤权历史。集团配置中设置 `governance: false` 可关闭服务账号和迁移入口。启用迁移须保留治理功能，并指定一名总部管理员作为迁移负责人。

随包提供的[恢复工具](operations/recovery.py)适用于已停写的本机安装，同一根目录下有 `accounts.json`、`group.json`、私有 `home/` 数据及本地桶镜像 `objects/`。执行 `python3 operations/recovery.py backup SOURCE BACKUP`，单独保存输出的 SHA-256。执行 `python3 operations/recovery.py restore BACKUP NEW_TARGET --sha256 DIGEST --controller USER --baseline /绝对路径/source.json`。备份与恢复目标均须为新目录。工具仅处理数据，运行配置档、兼容程序包、外部配置和签名材料需要单独准备。先停止其他桶写入者并隔离辅助入口。生产环境需按其恢复策略核验全量备份、保留期限和恢复耗时。

恢复后只有指定总部负责人能登录。在「部署运维」查看差异，重放备份后的停用、销号、降权、服务账号撤销和正文许可撤销。服务会先核对成员日志是否与源端具有同一段历史。策略、凭据、文档或发布版本仍有差异时，须对照源端处理，才能开放试点。先开放一个明确部门，验证员工流程后再切换该公司。每批固定员工名单和任职代次。暂停时结束受影响的会话，其他公司保留各自的批次。服务程序回退需保留上一兼容版本及同一时点的配套备份。

<a id="model-experience"></a>
## 模型体验

### 对象存储

#### 模型看到什么

账号插件可以向单独绑定的智能体提供 `read_workplace_roster`。可选团队资料库为已绑定任务提供 read_shared_document 和 suggest_shared_document。

#### Token 影响

读取工具返回正式正文或目录。修订工具调用记录提交的正文。

#### KV Cache 影响

绑定账号可能改变下一次请求的工具清单。已记录的结果保留在历史中。

## 已知限制与延后工作

<a id="known-limitations-and-deferred-work"></a>

- 此 profile 服务于一台主机和一个私有桶。公网入口、企业身份和多写入者恢复需要独立部署能力。

<a id="dev-note"></a>
### 开发备注

无。

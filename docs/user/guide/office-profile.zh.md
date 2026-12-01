# 启动独立办公 profile

[English](office-profile.md) | 中文

本教程从已准备好的源码工作区创建可选的办公组合。它使用现有 Web 应用，通过办公助手预设处理文件任务。开始前需要安装工作区依赖、使用受支持的 Node 版本，并通过 Web 设置配置模型。


连接器管理已配置的 OAuth 账号、取消、刷新和撤销。未知外部写入须先核查，才能继续写入。在 `connector-oauth` 覆盖配置中添加平台端点和凭据引用；真实账号验收须逐平台进行。

## 创建与安装

在源码工作区根目录运行。如果 `office` 已存在，请选择未使用的 profile 名称。

```sh
pnpm run build
pnpm dsh --profile office --from-default-profile web --dump-config
pnpm dsh plugin --profile office add "link:$PWD/packages/bundle/office-app"
pnpm dsh --profile office --no-open
```

第二条命令初始化 profile 并打印配置，不启动服务。安装操作将本地 bundle 添加在 base 和 Web 之后。引用期间需保留源码工作区。最后一条命令打印带认证信息的 Web 地址；打开后配置模型、选择工作区，并使用 `office` 预设创建 Session。

可以尝试“在 agenda.md 中创建会议议程”。将任务视为完成前，请检查实际文件。写入沿用现有权限策略。[Bundle 参考](../../../packages/bundle/office-app/README.zh.md)说明范围与限制。

在设置的模型页面保存提供者与 API 密钥，账号登录为可选项。在“验证模型连接”中选择已保存模型并创建测试任务；这也会选择普通默认模型，且可能产生提供者费用。文本回复只确认此次请求。请核对图像及上下文声明，并在临时工作区运行文件任务验证工具。缺失或被拒绝的密钥需在模型设置中修正；失效的账号授权需重新登录。已有任务重新打开时保留所选模型。

## 管理任务与项目

从侧栏目录选择器创建工作区，再启动其中的任务。通过行操作重命名任务和工作区、置顶任务或归档。搜索可查找任务名称；视图选项可以切换平铺列表与工作区分组，并显示已归档任务。取消归档后，任务回到已记录的项目位置。删除工作区只移除注册项，目录和任务历史保留，保留的任务显示在「未分组」中。

任务运行时，发送另一条指令可将其加入队列，也可以使用停止按钮停止当前轮次。待处理的队列项会保留，供显式继续。继续之前，打开任务检查失败或停止的轮次。最近工作会区分进行中、已完成、已停止、失败、已阻止、达到输出上限及未完成；「已保存」表示没有可用的结果状态。轮次完成不代表文件内容已通过核对。使用相同 profile 和 home 重启，即可重新打开项目与历史。

需要分别管理文件时，在不同工作区目录创建任务。同一目录中的两个任务可能修改同一文件。Git 用户可以启用可选的实验性「变更请求与工作树」bundle，让各任务创建独立工作树。每个检出目录从已提交的版本开始；原有暂存、未暂存及未跟踪文件保留在源检出目录。分支或检出路径重名会报错，不会替换已有内容。

## 保存与复用专家

从侧栏打开“专家”并选择工作区。点击“创建专家”，填写名称和角色指令，选择允许使用的已安装技能、连接器和本地能力。保存后启动任务，再在对话中输入请求。缺失依赖会阻止启动，请先恢复提示的技能或连接器，再重试。

编辑并保存会创建新版本，复制则创建独立草稿。编辑、停用或删除专家后，已有任务仍保留所选版本。定义只保留技能和连接器的引用，不复制其内容。在授予终端权限或移除组合前，请阅读[专家服务限制](../../../packages/preset/office-experts/README.zh.md#known-limitations-and-deferred-work)。

## 导入与管理技能

打开“技能”浏览指令，按名称或描述搜索。填写 Host 上包含 SKILL.md 的绝对目录并点击“导入技能”。在对应条目禁用、更新或移除副本。更新失败保留已安装版本。卡片展示缺失程序或插件，并阻止托管技能调用。“为专家选择技能”打开版本化专家编辑器；“管理可执行插件”打开现有包管理器。参阅[技能库限额与依赖格式](../../../packages/skill/office-skills/README.zh.md#use-this-package)。

## 试用 overlay

仅在本次启动试用时，可使用示例 overlay，而不安装。独立 home 可将试用设置和历史与普通 DSH 分开。

```sh
DSH_HOME="$PWD/.office-trial" pnpm dsh web --patch apps/cli/config/examples/office.patch.yml --no-open
```

在该独立 home 中配置模型设置及凭据。继续试用时使用相同 home 和 overlay。不要将此 overlay 应用到已包含 bundle 的 profile。

## 关闭或移除

在 profile 的插件管理器中关闭 bundle，可以移除其预设与办公首页并保留已安装的包。需要移除安装时，先停止该 profile，再运行：

```sh
pnpm dsh plugin --profile office remove @deepseek-ai/dsh-office-app
pnpm dsh --profile office --no-open
```

新 Session 使用 Web 配置默认值，除非你显式选择了其他默认预设。文件和历史会保留。继续已有 `office` Session 前，需要重新安装或启用 bundle。使用 overlay 试用时，下次启动去掉 `--patch` 即可移除其贡献；保留其 home 可保留历史。

## 部署与恢复单机团队服务

1. 为团队服务准备独立的绝对路径 `DSH_HOME`，固定源码版本和工作节点镜像，构建工作区，并将私有配置限制为运维人员可读。用绝对路径设置 `DSH_WORKPLACE_ACCOUNTS_FILE`、`DSH_WORKPLACE_OBJECTS_FILE` 和 `DSH_WORKPLACE_WORKER_FILE`。使用私有存储桶并保证只有一个写入实例。办公 Web profile 使用独立 home。[服务配置](../../../packages/bundle/workplace-server/README.zh.md#settings) · [工作节点配置及启动命令](../../../packages/bundle/workplace-worker/README.zh.md#launch)
2. 在服务主机按启动命令将服务端和工作节点两个组合安装到同一个 workplace-worker profile，再启动该 profile。共享文本时，在对象配置中启用团队资料库，并在办公 profile 设置 `DSH_WORKPLACE_LIBRARY_URL`。需要设备离线同步时，在启动工作节点前设置 `DSH_WORKPLACE_SYNC_PORT`。用两个测试账号分别确认各自的私有文件，再提交文档任务，核对下载报告里的输入摘要。[资料库与设备访问](../../../packages/bundle/workplace-worker/README.zh.md#launch)
3. 升级前关闭外部入口，暂停写入、定时任务和新作业。对计量作业，将 `metering.acceptNewJobs` 设为 false 并重启 profile。核对运行中作业的租约和外部结果，再停止各 profile 及其他存储桶写入方。用同一备份编号保存源码及软件包版本、镜像 ID、profile 配置、账号文件、含 SQLite 日志边车的完整 home、私有存储桶及用户工作区。凭据单独限制访问。在备份外记录文件及对象的 SHA-256。[成套备份步骤](../../../packages/bundle/workplace-server/README.zh.md#recovery)
4. 将同一组数据恢复到独立 home 和私有存储端点，沿用原桶名及命名空间。保持外部入口关闭，启动单个写入实例。对照备份时点和此后的决定，核查文件与历史、租户权限与撤权、工作节点结果、未结预占、退款和已撤回版本。继续办公 Session 前恢复办公组合。任一项不符时保持暂停并保留两份数据。回滚时，用旧构建打开与之配套的升级前备份，核对并补齐后续变更，然后逐项开放已验收的入口。[作业恢复](../../../packages/workflow/cloud-execution/README.zh.md) · [发布撤回](../../../packages/bundle/workplace-server/README.zh.md#recovery)

此部署支持本地文档作业，以及 Markdown 和纯文本的团队审阅。每个已注册浏览器分别保留自己的离线数据。Office 原生协同编辑、移动真机流程、公网分发和支付仍需分别验收。模型词元、工作节点运行时间和存储字节分别计量；估算金额还需提供者单价、基础设施费用及计费周期。

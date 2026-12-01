---
kind: upgrade-guide
description: "Schedule 写入版本 3 任务存储，旧调度器读取方会拒绝该版本。"
---

# 调度任务存储与投递策略

[English](guide.md) | 中文

## 变更

Schedule 读取版本 1、2 存储时不会在打开阶段重写数据，下次任务变更写入版本 3。版本 3 保存可选资源引用，并在 `deliveryFailurePolicy: pause` 暂停任务时保存未确认投递的时间。旧读取方拒绝版本 3 存储，不提供降级写入。Session 日志格式与 SQLite 物理结构不变。

办公组合选择 `overlapPolicy: forbid`、`missedExecutionPolicy: latest` 和 `deliveryFailurePolicy: pause`。每个任务等待上次执行结束，包括每次新建会话的任务。未获确认的投递会暂停计划，不会取消已投递消息。其他组合不显式配置时保留既有默认行为。

## 迁移

1. 首次写入前停止 Host，按已配置后端备份 Schedule 存储，同时保留 Session 历史。
2. 检查 profile 或办公覆盖中的三个策略字段。`missedExecutionPolicy: skip` 不投递 Host 启动前已过期的执行，而是推进到后续时间；正常计时器延迟不因此跳过。
3. 投递未获确认后，先检查目标会话及外部结果，再选择立即运行或恢复。暂停阻止后续自动尝试，但不能撤回已经入队的消息，也不能将分开的存储提交变为原子操作。
4. 写入版本 3 后继续使用升级后的读取方。只有在 Host 停止且核对备份后发生的外部操作后，才能恢复升级前备份；不要删除当前任务或 Session 数据来绕过版本检查。

---
description: "资料来源、索引、检索与版本校验引用。"
kind: "package-reference"
---

# @deepseek-ai/dsh-library-local

[English](README.md) | 中文

## 概述

无需移动或修改原文件即可导入本地文本。搜索返回当前匹配行及明确的索引失败状态。修改或移除的来源无法通过旧引用校验。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [Model Experience](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

使用[办公组合](../../bundle/office-app/README.zh.md)选择项目内相对路径。支持 UTF-8 的 `.txt`、`.md`、`.csv` 和语法有效的 `.json`。CSV 按原文索引，不解释为电子表格。不支持的格式、损坏文本、缺失文件和大小超限均明确保留为未完成。重新导入路径可修改分类，刷新或搜索会重试索引。

所有容量限制都由办公组合显式配置；完整字段见[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-library-local)。

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

存储域记录只包含身份、项目、相对路径及分类。串行队列管理登记和读取；卸载先停止接收请求并等待队列结束，再释放解析器与存储。每次检索都解析并限制来源范围，通过已组合文件系统读取，复核元数据并计算当前字节摘要。仅摘要不变时复用规范化行索引，不把摘录缓存写入磁盘。读取开销与已导入字节量成正比。关闭办公组合可停止贡献；重新启用后从保留的登记和原文件重建索引，不迁移会话历史。

</details>

<a id="model-experience"></a>
## Model Experience

### 检索内容

#### What the model sees

`search_library` 获得原始行、来源身份、SHA-256 内容版本及从 1 开始的行位置。关键词使用 NFKC 规范化、大小写折叠和同一行交集，不推断语义相似度。

#### Token effect

注册和页面操作本身不增加令牌。工具按需返回受配置限制的摘录及来源元数据，结果进入会话历史。

#### KV Cache effect

工具可用性会改变请求中的工具声明；检索结果追加到历史，不重写已记录的请求。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- Office/PDF 解析、OCR、语义或向量搜索、后台监听及大语料性能尚未验收。列表和搜索反映读取时状态，不连续实时更新。文件系统提供者负责并发文件替换保证；后续外部修改需要重新校验。移除来源后历史会话摘录仍保留。新登记使用存储域版本 1，索引可丢弃并在重启时重建。

<a id="dev-note"></a>
### 开发备注

无。

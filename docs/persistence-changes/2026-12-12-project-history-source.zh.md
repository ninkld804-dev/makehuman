---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-12-project-history-source

[English](2026-12-12-project-history-source.md) | 中文

## 概述

在记录的模型上下文中加入 project-history 来源；记录位于分支对同一批根的记录之后。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-12-project-history-source
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-12-01-wasdengine-sources"
    after: "e77ba88b89e45ca546ee24396988d4b1c13aa2fd66a6bdc21878a4a3fb92574f"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-12-01-wasdengine-sources"
    after: "f470069415ce702df6723893677120ceaedb01541b7e1a3dd43c966767b4fea3"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-12-01-wasdengine-sources"
    after: "bcca07cf275896fd70e98b632b56b8ceb50e3fef47bc70860f4abd15b3378b94"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-12-01-wasdengine-sources"
    after: "f43c97f359ba8348377d6d55a0ea8b1820eb04caf1606a75b58c72743d40809d"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

已有消息与记录保持不变。当用户恢复游戏项目的某个版本或其中部分文件、撤销一个回合，或另一台电脑的版本替换或合并了这些文件之后，project-history 插件会在项目内每个运行中的顶层智能体的下一次请求中注入一条说明，作为一条普通用户消息，其来源是 notice 形式的新 project-history 类型，并带有单行摘要；从账户下载的游戏中的第一个会话以同样方式获得一条交接说明。没有该插件的读取方会保留该来源类型及其 JSON 元数据，将消息显示为 notice 行或不透明的上下文，并把记录的文本作为普通模型上下文推导。只有生产者写入该来源；它不授予任何权限，也不改变回放的解释方式。

<a id="verification"></a>
## 验证

pnpm exec vitest run packages/gamedev/project-history：11 个文件、83 个测试通过，其中 tests/loader-composition.spec.ts 通过 Loader 和真实的 Agent loop 启动该插件，检查记录的撤销说明和交接说明（均带 project-history 的 notice 来源）进入下一次请求，tests/notes.spec.ts 检查两种说明的文本与来源。

<a id="dev-note"></a>
## 开发备注

无。

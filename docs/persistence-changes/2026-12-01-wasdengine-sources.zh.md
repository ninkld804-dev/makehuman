---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-01-wasdengine-sources

[English](2026-12-01-wasdengine-sources.md) | 中文

## 概述

在记录的模型上下文中加入 todo-continuation、wasd-plugins 和 new-game-guidance 来源，并在插入的用户提示上记录它是用户对智能体提问所作回答的一部分；记录位于上游对同一批根的记录之后。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-01-wasdengine-sources
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-11-24-session-auto-resume-source"
    after: "d63a4e8f8fa168aac273168a5dde4b2e5961bb66976ca059fdd2adb1d50cc6ec"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-11-24-session-auto-resume-source"
    after: "e15a81a9a86cac8132ee8aa1bd7bbac8dc7cf95513242aae25d8fb587202d3be"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-11-24-session-auto-resume-source"
    after: "3dd561f5d5009d10512e4ed76c07f0c3f9c0c3a70f62eb0cd7279408fe05423b"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-11-24-session-auto-resume-source"
    after: "b679c73af13a9526868474fd8c089f532e22cff53f6f38a1babc4faad31c2450"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

已有消息与记录保持不变。todo-continuation 插件以 steering 方式插入一条普通用户消息作为提醒，其来源是 notice 形式的新 todo-continuation 类型，并带有单行摘要。没有该插件的读取方会保留该来源类型及其 JSON 元数据，将消息显示为 notice 行或不透明的上下文，并把记录的文本作为普通模型上下文推导。只有生产者写入该来源；它不授予任何权限，也不改变回放的解释方式。

已有消息和记录不变。仅当客户端把提示标记为用户对智能体 `ask_user_question` 调用所作回答的一部分（例如用户附在回答上的图片）时，Session 控制器才在普通用户提示的来源上加入可选的 `answersQuestion: true`；排队或内容为空的提示带此字段会被拒绝。该字段既不改变消息内容，也不改变任何模型请求。不认识该字段的读取方随来源一起保留它，并照旧把消息当作普通用户消息；todo continuation 插件读取它，使这条回答不被算作用户插话改变本轮。旧读取方以同样方式处理新记录；不带该字段的来源即普通用户消息。

已有消息与记录保持不变。当 Web 检查阻止一次发布时，WASD Engine 插件的 wasd_release_game 工具会在失败的结果之后附上检查的截图，作为一条普通用户消息，其来源是 notice 形式的新 wasd-plugins 类型，并带有单行摘要。没有该插件的读取方会保留该来源类型及其 JSON 元数据，将消息显示为 notice 行或不透明的上下文，并把记录的文本和图片作为普通模型上下文推导。只有生产者写入该来源；它不授予任何权限，也不改变回放的解释方式。

已有消息与记录保持不变。当顶层 Session 中用户的第一条提示进入一个步骤、而该 Session 的项目文件夹只含隐藏条目和系统文件时，WASD Engine 的 gamedev 预设中的 new-game-guidance 插件会紧接在这条提示之后加入配置的指引，作为一条普通用户消息，其来源是不带 form 的新类型。没有该插件的读取方会保留该来源类型，将消息显示为不透明的上下文，并把其中的文本作为普通模型上下文推导；WASD Engine 插件的浏览器部分不会在 Chat 中显示它。只有生产者写入该来源；它不授予任何权限，也不改变回放的解释方式。

<a id="verification"></a>
## 验证

vitest run packages/gamedev/todo-continuation：10 个测试通过，覆盖真实的 Agent loop、工具运行时、会话投影与 todo_write 工具，包括记录的提醒来源以及回放它的请求。

vitest run packages/api/session-controller：53 个文件、1139 个测试通过，其中 tests/wasdengine-question-answer.host.spec.ts 检查记录的来源和拒绝情形，另有 tests/wasdengine-question-answer.client.spec.ts。vitest run packages/gamedev/todo-continuation packages/client/ui-user-questions：在真实的 Agent 循环和经 Loader 启动的 gamedev 预设中，回答插入的消息不会中止提醒，而普通插话仍会中止。

pnpm exec vitest run packages/gamedev/wasd-plugins/tests/tools.spec.ts packages/gamedev/wasd-plugins/tests/browser-composition.spec.ts：39 个测试通过，其中包括一次经由真实工具流水线被拒绝的发布，其带 wasd-plugins notice 来源的截图上下文跟在失败结果之后。

pnpm exec vitest run packages/gamedev/new-game-guidance packages/gamedev/wasd-plugins/tests/new-game-guidance.client.spec.ts：15 个测试通过，其中包括经由真实 Agent 循环和经 Loader 启动的 gamedev 预设、紧接在第一条提示之后记录的指引，以及不显示该指引的 Chat 组装。

<a id="dev-note"></a>
## 开发备注

无。

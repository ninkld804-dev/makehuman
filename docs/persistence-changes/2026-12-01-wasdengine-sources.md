---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-01-wasdengine-sources

English | [中文](2026-12-01-wasdengine-sources.zh.md)

## Summary

Adds the todo-continuation, wasd-plugins, and new-game-guidance sources to logged model context, and records on a steered user prompt that it carries part of the user's answer to the agent's question, on top of upstream's records of the same roots.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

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
## Compatibility

Existing messages and records are unchanged. The todo-continuation plugin steers a reminder as an ordinary user message whose source is the new todo-continuation kind in the notice form, with a one-line summary. Readers without the plugin preserve the source kind and its JSON metadata, present the message as a notice row or as opaque context, and derive the recorded text as ordinary model context. Only the producer writes the source; it grants no authority and does not change replay interpretation.

Existing messages and records are unchanged. The Session controller adds the optional `answersQuestion: true` to an ordinary user prompt's source only when the Client marks the prompt as part of the user's answer to the agent's `ask_user_question` call, such as the images the user attaches to the answer, and it refuses the field on a queued or empty prompt. The field changes neither the message's content nor any model request. Readers that do not know the field preserve it with the source and treat the message as an ordinary user message, as before; the todo continuation plugin reads it so that the answer does not count as the user steering the turn. Older readers handle new records the same way, and a source without the field is an ordinary user message.

Existing messages and records are unchanged. When its Web check stops a release, the wasd_release_game tool of WASD Engine Plugins attaches the check's screenshot after the failed result as an ordinary user message whose source is the new wasd-plugins kind in the notice form, with a one-line summary. Readers without the plugin preserve the source kind and its JSON metadata, present the message as a notice row or as opaque context, and derive the recorded text and image as ordinary model context. Only the producer writes the source; it grants no authority and does not change replay interpretation.

Existing messages and records are unchanged. When the user's first prompt in a top-level Session enters a step while the Session's project folder holds only hidden entries and system files, the new-game-guidance plugin of WASD Engine's gamedev preset enters the configured guidance right after that prompt as an ordinary user message whose source is the new kind, with no form. Readers without the plugin preserve the source kind, present the message as opaque context, and derive its text as ordinary model context; WASD Engine Plugins' browser half leaves it out of Chat. Only the producer writes the source; it grants no authority and does not change replay interpretation.

<a id="verification"></a>
## Verification

vitest run packages/gamedev/todo-continuation: 10 tests passed through the real Agent loop, tool runtime, session projections, and todo_write tool, including the logged reminder source and the request that replays it.

vitest run packages/api/session-controller: 53 files, 1139 tests passed, including tests/wasdengine-question-answer.host.spec.ts, which checks the recorded source and the refusals, and tests/wasdengine-question-answer.client.spec.ts. vitest run packages/gamedev/todo-continuation packages/client/ui-user-questions: the answer's steered message keeps the reminder in the real Agent loop and in the Loader-booted gamedev preset, while a plain steer still stops it.

pnpm exec vitest run packages/gamedev/wasd-plugins/tests/tools.spec.ts packages/gamedev/wasd-plugins/tests/browser-composition.spec.ts: 39 tests passed, including a refused release through the real tool pipeline whose screenshot context, with the wasd-plugins notice source, follows the failed result.

pnpm exec vitest run packages/gamedev/new-game-guidance packages/gamedev/wasd-plugins/tests/new-game-guidance.client.spec.ts: 15 tests passed, including the guidance logged right after the first prompt through the real Agent loop and through a Loader-booted gamedev preset, and a Chat assembly that leaves it out.

<a id="dev-note"></a>
## Dev Note

None.

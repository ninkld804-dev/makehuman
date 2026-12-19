---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-12-project-history-source

English | [中文](2026-12-12-project-history-source.zh.md)

## Summary

Adds the project-history source to logged model context, on top of the fork's record of the same roots.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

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
## Compatibility

Existing messages and records are unchanged. After the user restores a game project's version or some of its files, undoes a turn, or a version from another computer replaces or combines with the files, the project-history plugin injects a note into the next request of each live top-level agent whose folder is in the project, as an ordinary user message whose source is the new project-history kind in the notice form, with a one-line summary; the first conversation in a game downloaded from the account gets a hand-off note the same way. Readers without the plugin preserve the source kind and its JSON metadata, present the message as a notice row or as opaque context, and derive the recorded text as ordinary model context. Only the producer writes the source; it grants no authority and does not change replay interpretation.

<a id="verification"></a>
## Verification

pnpm exec vitest run packages/gamedev/project-history: 11 files, 83 tests passed, including tests/loader-composition.spec.ts, which boots the plugin through the Loader with the real Agent loop and checks that the logged undo note and hand-off note, each with the project-history notice source, reach the next request, and tests/notes.spec.ts, which checks both notes' text and source.

<a id="dev-note"></a>
## Dev Note

None.

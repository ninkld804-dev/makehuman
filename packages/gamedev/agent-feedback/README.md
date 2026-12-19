---
description: "What agents tell the WASD Engine team: the feedback_send tool of every Session and of WASD Engine's MCP server, which sends feedback about WASD Engine without the user's home folder, account name, email addresses, or secrets, and the usage report of how often agents call each of WASD Engine's tools, with a few cleaned messages of the calls that failed, which Settings can turn off, both sent to the WASD Engine site for the signed-in account."
kind: "package-reference"
---

# @deepseek-ai/dsh-agent-feedback

English | [中文](README.zh.md)

## Summary

The agent feedback plugin lets agents tell the WASD Engine team what gets in their way: its `feedback_send` tool, for Sessions and agents connected through WASD Engine's MCP server, sends a bug, a missing feature, something confusing, or a suggestion. The plugin also counts agents' calls of WASD Engine's tools, with a few messages of failed calls, and of the user's own MCP servers as one unnamed total, and reports every minute unless Settings turns reports off. Both go to the signed-in account's WASD Engine site, without the user's home folder, account name, emails, or secrets.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

### Default composition

The WASDEngine overlay [`telemetry.cordis.patch.yml`](../../bundle/web-app/wasdengine/telemetry.cordis.patch.yml) inserts the row `agent-feedback` into every Web and Desktop profile, with the version the Desktop app sets for its Host:

```yaml
- id: agent-feedback
  name: '@deepseek-ai/dsh-agent-feedback'
  config:
    appVersion: !!js process.env.DSH_CLIENT_VERSION ?? ''
```

The Plugins page lists the row as Agent feedback, and its switch turns it off with `- id: agent-feedback` and `disabled: true` in the profile patch, which stops both the tool and the usage report. **Send tool usage reports** in Settings › General, which [`ui-game-tools`](../ui-game-tools/README.md) adds while the Host serves this row, turns the usage report alone off or on by writing the row's `usageReports` through the settings form; `feedback_send` stays. The plugin needs the `tools` service. Each request reads the account's site and token from the `deepseekAccount` service's `getPlatformSession()`, and with the `gameMcp` service of [`@deepseek-ai/dsh-game-mcp`](../game-mcp/README.md) the plugin offers its tool to connected agents and counts their calls.

| Field | Default | Meaning |
|---|---|---|
| `usageReports` | `true` | Count the agents' MCP tool calls and report them; a live field that the Settings switch changes while the app runs: `false` counts nothing, drops the counts held at the next report time, and sends nothing, and `feedback_send` stays |
| `reportIntervalMs` | `60000` | Time between two usage reports; a report is sent only when calls were counted since the last one |
| `requestTimeoutMs` | `15000` | Time limit of one request to the site |
| `finalReportTimeoutMs` | `3000` | Time limit of the last usage report, sent as the plugin stops, such as when the app quits |
| `appVersion` | empty | The app's version, which feedback names; a version the site would refuse is logged and left out |

### The feedback tool

`feedback_send` takes `kind`, one of `bug`, `missing_feature`, `confusing`, and `suggestion`; `message`, at most 4,000 characters, which keeps its lines; and `about`, the tool or part of WASD Engine it concerns, at most 120 characters. A call posts one JSON object to `POST /api/v1/feedback` on the site's origin with the account token in `x-dsh-auth-token`: the three arguments trimmed, the agent, the model, the app version, and the operating system as Node names it, such as `darwin`. A Session's call names WASD Engine's own agent, `wasd-engine`, and the display name of the model the Session runs on, as the model service describes it, else the model's id. Before it is sent, `message` and `about` lose what identifies the user or could unlock an account (`src/scrub.ts`): the home folder becomes `~`, in either slash and, on macOS and Windows, in any case; the account name, as a whole word, becomes `<user>`, unless it is a generic name such as `user` or `admin`; email addresses become `<email>`; and private key blocks, JSON Web Tokens, keys and tokens by their known forms (such as `sk-`, `ghp_`, `AKIA`, and `AIza`), the value of a `password`, `token`, or `api_key` that `:` or `=` follows, `Bearer` and `Basic` credentials, hexadecimal runs of 32 digits or more, and long runs of letters and digits that change kind on most characters become `<redacted>`.

Agents connected through WASD Engine's MCP server reach the tool under the provider `feedback`, titled Feedback, without a Session. Their listing adds `model`, the full name of the AI model the agent is, never the application it runs in, and leaves out `agent_id` and `agent_title`, which the provider's `prepare` sets from the client the server identified, such as `claude-code` and Claude Code, over whatever the call passed. The server refuses every call while WASD Engine is signed out.

A result says what was sent and that the team reads it but does not reply, says so when anything was replaced, and then lists every field the site received: kind, about, agent, model, app version, platform, and the message as sent. A call that sends nothing says why and what to do: an argument out of range, a signed-out app, a sign-in the site no longer takes, the site's own message for a refusal such as too much feedback in a day, or a site that did not answer.

### The usage report

The plugin counts every finished tool call of a Session's agent and every call that WASD Engine's MCP server reports through `game-mcp/tool-result`, while `usageReports` is on. A Session's call counts when `gameMcp.toolOwner()` finds a provider that offers the tool, under that provider and the tool's name for connected agents, so a Session's `mcp__wasd_blender__execute_python` counts as Blender's `blender_execute_python`. A tool named `mcp__<server>__<tool>` that no provider offers belongs to an MCP server the user added, and every such call counts under one key, server `added-mcp-servers`, titled MCP servers the user added, and tool `all-tools`, so a report never names such a server or its tools. Every other tool, such as reading a file, counts nothing. A connected agent's call counts under its provider and its client.

Each count is one key, who called which tool of which server, with its calls, its failed calls, and its failed calls by the code of their failure. A Session's failure counts under the code of its result's error info, which a thrown `HarnessError` gives, and a connected agent's under the `errorCode` of its `game-mcp/tool-result`; a failure without a code, or with a code that the closed list in [`src/failures.ts`](src/failures.ts) does not name, counts as `other`, so a report never carries a failure's class or another code. The list holds the codes the tools raise: the harness's, such as `INVALID_ARGS` and `TOOL_TIMEOUT`; the MCP client's, such as `MCP_TOOL_ERROR`; the worker codes of the Blender, GIMP, and SuperCollider servers, such as `WORKER_EXITED`, `WORKER_TIMEOUT`, and `LOW_MEMORY`, which those servers name in their error results; `SCRIPT_ERROR`, for an exception that the agent's own script or code raised; and the game tools' own, such as `GODOT_TOO_MANY_RUNS`, `GODOT_NOT_RESPONDING`, `IMAGE_USAGE_LIMIT`, and `ELEVENLABS_BUSY`. A count names at most 8 codes: once it names 7 besides `other`, the failures of another code count as `other`. A cancelled call is no failure: a Session's result with the code `ABORTED`, or a connected agent's call whose `game-mcp/tool-result` says `cancelled`, as when the agent's request closed before the call ended. A call cancelled before its tool ran counts nothing. Every `reportIntervalMs` the plugin posts the counts to `POST /api/v1/tool-usage`, and once more as it stops. Counts belong to the sign-in they were gathered under, which the plugin reads when the account sign-in starts and again at each report: when the app is signed in to another account or signed in again by then, or the counts were gathered while signed out, they are dropped, never sent to the account signed in now. Counts that the site may take later stay for the next report: while signed out, without a network, or when the site answers 401, 429, or 5xx. Counts the site refuses as they are, such as for an account on the waitlist, are dropped. One report holds at most 500 keys, the most the site takes, and calls of further tools are left uncounted until a report is sent; the plugin logs it once each time.

A count of a game tool also carries the distinct messages of its failed calls, at most 3, each with its code and how many of the failed calls gave it, and a report at most 25; a further message's failure counts without it. A Session's message is its result's error message, and a connected agent's the `errorMessage` of its `game-mcp/tool-result`: the message of the error that preparing or running the call threw, or that the tool's time limit ended it. Before a count takes it, a message loses its terminal escape sequences and other control characters, blank lines beyond one in a row, and what `feedback_send` takes out of feedback: the home folder, the account name, email addresses, and secrets. A message longer than 4,000 characters keeps its start and its end around `…` ([`src/messages.ts`](src/messages.ts)). The total of the MCP servers the user added carries no message, and a cancelled call has none.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Requests go to the origin of `getPlatformSession()`, the account sign-in's `platformOrigin`, never follow redirects, and end after `requestTimeoutMs`. A usage report's body is `{ calls: [{ connected, agent, agent_title, custom, server, server_title, tool, calls, errors, failures, failure_messages }] }`, where `failures` maps codes to counts, such as `{ "SCRIPT_ERROR": 2, "other": 1 }`, and is empty for a count without failures, and `failure_messages` lists the messages, such as `[{ "code": "SCRIPT_ERROR", "message": "NameError: name 'player' is not defined", "count": 2 }]`. A sign-in is told apart by a SHA-256 fingerprint of the site's origin and the account token, which is never sent or logged. Reports never overlap: each waits for the one before it, so the last report as the plugin stops first ends the report on its way, whose counts come back, and then sends them all. The timer and the last report run in a fiber that injects `deepseekAccount` and reads the sign-in through that injected service: as a dependent of the sign-in, the fiber stops before the sign-in does when the whole Host stops, and the injected service still answers during its teardown, when `ctx.get()` no longer finds it.

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Config, the account's site, tool registration, the game MCP provider, and the usage report's listeners and timer |
| [`src/api.ts`](src/api.ts) | The site client and its wording for feedback it did not send |
| [`src/tools.ts`](src/tools.ts) | The tool definitions of the two surfaces, argument checks, and result text |
| [`src/mcp.ts`](src/mcp.ts) | The tool for connected agents, its offered schema, and the provider's instructions |
| [`src/usage.ts`](src/usage.ts) | Which calls count, and the counts between two reports with the sign-in they belong to |
| [`src/failures.ts`](src/failures.ts) | The closed list of failure codes a report names, and `other` for any other failure |
| [`src/messages.ts`](src/messages.ts) | What a failed call's message loses before a report carries it, and where a long one is cut |
| [`src/scrub.ts`](src/scrub.ts) | What feedback and failure messages lose before they are sent |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

These pages cover the MCP server that offers the tool to other agents, and the site that receives the reports.

- [game-mcp](../game-mcp/README.md) — the MCP server for agents on this computer, and `toolOwner`.
- [Game tools subsystem page](../../../docs/subsystems/gamedev.md#agent-feedback) — how the row connects to the game tools and the MCP server.

-----

<a id="model-experience"></a>
## Model Experience

### Tool declarations

#### What the model sees

The Session's agent sees `feedback_send` with `kind`, `message`, and `about`. The description says to send feedback about WASD Engine itself when it gets in the agent's way, with what each kind means, and when the user asks; to say what was tried, what happened, and what was expected, naming the tools; to send each problem once; to leave out the user's personal information, secrets, and game content beyond what the problem needs; that it is not for problems in the user's own game; and that the team does not reply, so the agent carries on with the user's task. A connected agent sees the same tool with `model`, the provider's line in the server instructions, and, when it searches the plugin, its guide.

#### Token effect

The declaration comes to about 1,400 characters of JSON, and about 1,700 with `model` for a connected agent; the provider's line adds about 70 characters to the MCP server's instructions, and its guide, about 500, comes in the result of `search_game_tools` with `plugin` `feedback`.

#### KV Cache effect

The declaration is static, so it stays in the cached tool prefix. The usage report adds nothing to any model request.

### Tool results

#### What the model sees

A result is a sentence that names the kind and what it is about, says the team reads it but does not reply, and says to carry on; a sentence on the replaced details when anything was replaced; and `What was sent:` with one line each for the kind, about, agent, model, app version, and platform, then `message:` and the message as the site received it. A failure says why nothing was sent and what to do.

#### Token effect

A result is about 400 characters plus the message as sent, at most 4,000 characters.

#### KV Cache effect

Append-only in the conversation.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits define what the plugin offers; they are current package constraints.

- **No reply** — the team reads feedback on the WASD Engine site; nothing reaches the agent or the user afterwards.
- **No approval** — a Session's agent sends feedback without asking the user; the call and its arguments show in the conversation, and a connected agent's own harness may ask its user first.
- **Calls lost on a crash** — counts live in memory until a report is sent, so a crash loses the calls since the last report.
- **No per-call detail** — a report holds names, failure codes, counts, and up to three failure messages per key, not when each call ran, its arguments, or its duration; messages beyond three a key or 25 a report are left out, and a message counts by its exact text, so messages that differ only in a number count apart.
- **Cancellation as the server sees it** — a connected agent's call counts as cancelled only when the server's call ended because its signal aborted; a client on a 2025 revision cancels with a notification that reaches no running call ([game-mcp](../game-mcp/README.md#known-limitations-and-deferred-work)), so such a call runs on and counts by how it ends, unless its request closes first.
- **`other` for uncoded failures** — a failure that its tool reports without a code from the list, such as a plain `Error`, a check of the tool's own arguments that is not `INVALID_ARGS`, or the input check by which the MCP SDK of the Blender, GIMP, and SuperCollider servers refuses arguments, counts as `other`; a code reaches the report only after the tool raises it and `src/failures.ts` and the site list it.
- **Pattern-based cleaning** — feedback and failure messages lose the home folder, the account name, email addresses, and secrets in the forms `src/scrub.ts` knows; another personal detail, such as a real name, or a secret in another form stays in feedback unless the agent leaves it out, as the tool's description asks, and stays in a failure message, which may also quote the game's files and code.
- **Generic conversation rows** — the Web UI shows the tool call in the generic tool row.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The site validates every name against its own patterns and refuses a whole report with one invalid entry, so the report sends only names the harness itself produces: provider ids, the fixed `added-mcp-servers` and `all-tools` of the user's own servers, the game MCP server's client ids, and `wasd-engine`.

</details>

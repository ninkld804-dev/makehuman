---
description: "Build an MCP server that runs a desktop application headless, for application packages such as Blender, GIMP, and SuperCollider: the shared plugin Config fields, registration with the MCP manager and the source launch through tsx, the server process body, tool helpers and the execute_python tool, the JSON-lines worker protocol and restarts, tool result bounds, and copies of shipped files outside app.asar."
kind: "package-reference"
---

# @deepseek-ai/dsh-app-mcp

English | [中文](README.zh.md)

## Summary

Run a desktop application such as Blender, GIMP, or SuperCollider without a window behind MCP tools. A Host plugin spreads the shared `AppMcpConfig` fields into its Config and calls `registerAppMcpPlugin`; its server entry calls `runAppMcpServer` with the tools. Each calling Session gets its own long-lived worker, which runs its calls in turn. A timeout, crash, or protocol violation stops a worker: the failed call reports the lost state, queued calls that need it fail without running, and a later call starts a fresh worker. Shared helpers, `execute_python`, and `materializePayload`, which copies shipped scripts out of `app.asar`, complete the package.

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

This library is a dependency of application plugin packages: it has no plugin entry and no `cordis.yml` row, and the Config fields it defines belong to the plugins that include them. An application package uses it in two processes. Its Host plugin registers an MCP server, and the server process that the MCP client starts serves the tools and owns the application worker.

### When to use it

The Blender, GIMP, and SuperCollider packages depend on the library for their MCP servers; [Blender's plugin](../blender/src/index.ts) and [server entry](../blender/src/worker.ts) show a complete consumer. SuperCollider's language cannot answer the JSON-lines requests itself, so its [worker](../supercollider/README.md#understand-the-implementation) is a bridge process that drives sclang. The Godot package uses only `materializePayload`, to copy its harness scripts. Use the library when an external application must run headless behind tools that the agent calls, and a script inside the application, or a bridge process beside it, can answer the JSON-lines requests described below.

### Configure the plugin

A plugin's `Config` interface extends `AppMcpConfig`, and its schema spreads `AppMcpConfig.dict` into its own object schema, so every app MCP plugin offers these fields with the same defaults and bounds. Each budget is a whole number of milliseconds from 1 to 2,147,483,647, and the memory and processor fields are whole numbers from 0.

| Field | Default | Meaning |
|---|---|---|
| `toolCallTimeoutMs` | `900,000` | Budget of one tool call, including a worker start and its first-use setup; a worker request, including an `execute_python` timeout, may use all of it but the last 30 s, and ends at least 5 s before this has passed since the call reached the [worker pool](#one-worker-per-session), however long the wait for a worker and its start took |
| `requestTimeoutMs` | `600,000` | Default budget of one worker request, at least 30 s less than `toolCallTimeoutMs`; when it expires, the worker stops and its state is lost |
| `graceMs` | `3,000` | Time the worker gets to exit after the `shutdown` request, and again after SIGTERM, before SIGKILL |
| `maxLogBytes` | `65,536` | Bytes of recent worker output, and of setup command output, kept for error messages; a positive whole number |
| `maxWorkers` | `4` | Most workers that run at once on any computer, one for each calling Session, from 1 to 16; the [worker limit](#one-worker-per-session) of a computer can be lower, and the calls of further Sessions wait until a worker stops |
| `workerMemoryBytes` | `8,589,934,592` (8 GiB) | Physical memory of the computer for each worker: the worker limit is at most the computer's memory divided by this, rounded to the nearest whole number; `0` leaves memory out |
| `workerCores` | `4` | Logical processors for each worker: the worker limit is at most the computer's logical processors divided by this, rounded down; `0` leaves processors out |
| `minAvailableMemoryBytes` | `1,073,741,824` (1 GiB) | Memory that the computer must have available to start a worker; a start that finds less first stops idle workers of other Sessions, then fails with `LOW_MEMORY`; `0` turns the check off |
| `workerIdleTimeoutMs` | `1,800,000` | Time without a call after which a Session's worker stops and its state is lost |
| `workerReclaimIdleMs` | `120,000` | Time without a call after which a call of another Session that waits for a worker may take a Session's worker, which stops, and its state is lost |

The plugin declares and documents `dataRoot`, the absolute directory it owns, and `startupTimeoutMs` itself, because their meaning differs between applications. WASD Engine's game tools set `workerMemoryBytes` and `workerCores` for each application by what its workers hold, 3 GiB and 2 logical processors for a Blender worker and 1 GiB and 1 for a GIMP or SuperCollider worker ([process limits](../../../docs/subsystems/gamedev.md#process-limits)).

### Register the server

`registerAppMcpPlugin(ctx, config, plugin)` is the whole `apply` of such a plugin, whose `inject` must include `mcpManager`:

- `dataRoot` and the Config fields that `plugin.paths` names must be absolute paths or empty; otherwise it throws an error that starts with `<plugin.app> plugin:` and names the field.
- `requestTimeoutMs` must be at most `toolCallTimeoutMs` less 30 s; otherwise it throws an error that starts with `<plugin.app> plugin:` and names both budgets. The 30 s cover a worker start and the return of the result, so a request that runs out of time fails with its own error before the MCP client gives up on the call and cancels it with a generic timeout.
- The server receives `dataRoot`, `requestTimeoutMs`, `toolCallTimeoutMs`, `graceMs`, `maxLogBytes`, `maxWorkers`, `workerMemoryBytes`, `workerCores`, `minAvailableMemoryBytes`, `workerIdleTimeoutMs`, `workerReclaimIdleMs`, and the Config fields that `plugin.options` names, each under its Config name.
- The server entry is `worker.ts` beside `plugin.module`, the plugin's `import.meta.url`, when that URL ends in `.ts`, and `worker.js` beside it otherwise.
- The registration is `registerAppMcpServer` with `plugin.serverName` and the Config's `toolCallTimeoutMs` and `startupTimeoutMs`.
- With `plugin.gameMcp`, an `AppGameMcpIdentity` of `id`, `title`, `description`, and `instructions`, the server's tools also reach agents connected through WASD Engine's MCP server, [`@deepseek-ai/dsh-game-mcp`](../game-mcp/README.md), while that server and the tool registry exist: each tool that the MCP client registered as `mcp__<serverName>__<name>` is offered as `<id>_<name>`, runs the same registered definition, and returns the server's text and images; other content blocks become `[<type> content omitted]`. Each offered tool takes the server's arguments and two of its own, `session` and `project`, which choose the worker that runs the call ([connected agents' Sessions](#connected-agents-sessions)). The provider's instructions are the identity's `instructions` (the server's instructions or, as for Blender, those followed by text that only connected agents read), then a note that connected agents share one application session among themselves, and that agents that work at the same time each get one of their own by passing `session` to every call and `project` to the first. The provider reports `ready` while the server is connected, `starting` before it connected and while it reconnects, and `unavailable` with the last error after it failed or while it is off.

The compiler checks the field names against the plugin's Config, and only string fields fit `plugin.paths`.

`registerAppMcpServer(ctx, registration)` takes these fields directly, for a plugin with its own entry. It registers the server inside `ctx.effect`, so disposing the plugin removes the server and its tools. The manager starts the server process once the registration settles; the server starts no worker until the first tool call.

| Registration field | Meaning |
|---|---|
| `serverName` | Manager key and tool namespace: tools become `mcp__<serverName>__<tool>`. The manager accepts 1 to 32 ASCII letters, digits, `_`, or `-` |
| `entry` | `file:` URL of the package's server entry: built JavaScript, or TypeScript in a source checkout |
| `options` | JSON object that the entry reads with `decodeServerOptions(process.argv)` |
| `toolCallTimeoutMs` | Milliseconds the MCP client waits for one tool call |
| `startupTimeoutMs` | Milliseconds the MCP client gives one connection attempt, including tool discovery |

From these fields it builds this MCP manager entry:

| Entry field | Value |
|---|---|
| `transport` | `stdio` |
| `command` | `process.execPath`, the Host's own executable |
| `args` | The entry's file path, then the encoded options; for an entry whose path ends in `.ts`, `--import` and the URL of the `tsx/esm` loader come first |
| `env` | `ELECTRON_RUN_AS_NODE=1` and empty `PYTHONPATH`, `PYTHONHOME`, and `VIRTUAL_ENV`, and for a `.ts` entry `TSX_TSCONFIG_PATH` naming the repository's `tsconfig.base.json`, merged over the MCP client's scrubbed Host environment |
| `cwd` | Empty, so the server process starts in the Host's working directory |
| `toolCallTimeoutMs`, `startupTimeoutMs` | The registration's values |
| `closeTimeoutMs` | 15,000 ms, longer than the server's 10 s shutdown budget |
| `reconnect` | Enabled: the first retry after 1 s, each delay doubling up to 30 s, and at most 5 consecutive failed attempts |

In the Desktop app the Host's executable is Electron, which `ELECTRON_RUN_AS_NODE=1` runs as Node, so the Desktop app needs no separate Node installation. The empty Python variables keep a Python setup from the user's shell out of the workers that the server starts.

A `.ts` entry is what a source launch of the harness registers, such as `pnpm dsh web`: the plugin module is then `src/index.ts`, so its entry is `src/worker.ts`. The server runs through tsx's ESM hook like the source launch itself, and `TSX_TSCONFIG_PATH` maps workspace imports to their sources whatever the server's working directory is. The loader is resolved only for a `.ts` entry, so the packaged Desktop app, which registers built `.js` entries, needs no tsx.

`encodeServerOptions` passes the options as one argument, `argv[2]`: unpadded base64url text of their UTF-8 JSON. The MCP manager reads `${…}` in `command`, `args`, `env` values, and `cwd` as a [credential template](../../mcp/mcp-client/README.md#runtime-templates-and-credentials): it refuses every `${…}` that is not a `${credential:REF}` token and resolves the tokens. Base64url text never contains `${`, so option values reach the server unchanged. `decodeServerOptions` throws a `TypeError` that names `argv[2]` when the argument is missing, is not canonical unpadded base64url, or does not decode to a UTF-8 JSON object.

`registerAppMcpServer` throws a `TypeError` when `entry` is not a `file:` URL. The manager throws when the server name is invalid or already taken, including by a configured server with the same name. Either error fails the plugin.

<a id="run-the-server-process"></a>
### Run the server process

`runAppMcpServer(definition, process.argv)` is the whole body of a server entry. `definition` gives the server's `name`, `version`, and `instructions`, the `file:` URL of the shipped `workerScript`, and three functions:

- `parseOptions(value)` validates the decoded options. A server builds its strict schema from `AppServerOptionFields`, which hold the `AppServerOptions` fields that every server receives, and its own fields, and calls `parseAppServerOptions(app, schema, value)`. That throws an error that starts with `<app> MCP server options are invalid:` and names each missing, invalid, or unknown field.
- `workers(options, dependencies)` creates the application's `AppWorkers`. Its `start(signal, scope)` prepares the application and starts one worker for one Session with `dependencies.start`, which is `JsonLineWorker.start`; `scope.directory` is the worker's own folder, for files such as an application profile, and starts never overlap, so setup that every worker shares runs once at a time. `dependencies.workerScript()` returns the real path of a `materializePayload` copy of the worker script under `dataRoot`. Its `takeNotes()` hands over the setup notes gathered since the previous call, such as the version of a worker that started. Its optional `close()` stops the processes that the starter runs besides the workers, such as Blender's script runs.
- `tools(dependencies, workers, options)` builds the tools with `AppToolDependencies`, the starter that `workers` created, which the server keeps for its lifetime, so tools can reach what the starter runs for the whole server, such as Blender's script runs, and the validated options, such as the size of Blender's `execute_python` preview. The server builds them once for its tool list and again for each tool call, for the calling Session, and runs the called tool of that build, so every build must give the same names and `afterLostState` declarations: `call` runs a worker method on that Session's worker, whose budgets are `requestTimeoutMs` and `graceMs`, with the called tool's `afterLostState`; `takeNotes` reads the notes of that Session's worker starts; `stopWorker` stops that Session's worker, so that another Session can have its place, and resolves whether one was running; and `dataRoot`, `requestTimeoutMs`, and `maxTimeoutMs`, which is `toolCallTimeoutMs` less 30 s, carry the paths and budgets. A tool call whose worker call tells the Session about a stop that lost the worker's state ([one worker per Session](#one-worker-per-session)) starts its result, or its error result, with the notice and a blank line; an error result keeps its failure's code.

The definition's `app`, such as `Blender`, names the application in the messages of [one worker per Session](#one-worker-per-session). The server gives its worker pool the worker limit `processLimit({ max: maxWorkers, memoryBytes: workerMemoryBytes, cores: workerCores }, machine)` and checks `minAvailableMemoryBytes` against the memory that `machine` reports available; `machine`, an optional fifth argument, defaults to `nodeMachine()`, this computer's `os.totalmem()`, `os.availableParallelism()`, and `process.availableMemory()`. It returns once the server is serving, and the server's shutdown calls the starter's `close` and closes the worker pool, which stops every worker. An `argv[2]` that holds no options, or options that `parseOptions` refuses, rejects before anything is served.

<a id="serve-the-tools"></a>
### Serve the tools

`runAppMcpServer` serves the tools with `serveAppMcp({ name, version, instructions, tools, scopedTool, onClose })`, which a server entry can also call directly. It first points the global `console` at stderr, so stdout carries only MCP frames, and it restores the console at shutdown. The server answers tool discovery at once and starts nothing else; a tool runs only when the client calls it. Duplicate tool names make `serveAppMcp` reject before it serves.

With `scopedTool`, the server lists the experimental capability `io.github.wasdengine/session-scope`, and the Host's MCP client ([`@deepseek-ai/dsh-mcp-client`](../../mcp/mcp-client/README.md)) then adds the calling agent's Session id to each tool call's `_meta` under `io.github.wasdengine/session`; a call made without an agent carries none. Each call runs the tool that `scopedTool(sessionId, name)` returns for the called tool's name, with `undefined` for the Session when the call names none or the value is not a non-empty string of at most 200 characters; `tools` then sets what the server lists, and runs a call for which `scopedTool` returns none. `SESSION_SCOPE_CAPABILITY`, `SESSION_SCOPE_META_KEY`, and `sessionOf(meta)` export these names and the reading.

Each `AppTool` has a `name`, an optional `title`, a `description`, an `input` Zod raw shape, against which the SDK validates the arguments, and `afterLostState`, what its call does after the calling Session's worker stopped and lost the state that earlier calls left in it, such as open files, a scene, or defined variables: `fail` for a tool whose meaning depends on that state, whose call then fails without running, and `run` for a tool that needs none of it, such as one that replaces the state, reads all of it, or does not use it, whose call then runs in a fresh worker ([one worker per Session](#one-worker-per-session)). Its `run(args, signal)` returns an `AppToolResult`. The signal aborts when the server shuts down and when the client cancels the call, which the MCP client also does when its `toolCallTimeoutMs` expires.

The server maps an `AppToolResult` to MCP content:

- `text` becomes the first text block. Text whose JSON encoding exceeds 1 MiB keeps its first 174,762 UTF-16 code units, without splitting a surrogate pair, followed by `[output truncated: <n> more characters]`.
- `images` follow in order, as `image/png` or `image/jpeg`. Each comes from its `data` bytes or, without them, from the file at `path`, which the server reads and leaves in place. The server does not resize images.
- An image above 4 MiB as base64 (3 MiB of bytes), or one that would bring the result's images above 6 MiB of base64, becomes an `[image omitted: …]` text notice that asks for a smaller image; a later image that fits is still included. An unreadable file, or an image with neither `data` nor `path`, becomes `[image unavailable: <reason>]`.
- `isError: true` marks the result as a failure. The MCP client then fails the call with the result's text, so its images reach the model only as the client's text diagnostics.
- `failure`, on a result with `isError: true`, names the failure's code, such as `SCRIPT_ERROR`, under the result's `_meta` key `io.github.wasdengine/failure` (`FAILURE_CODE_META_KEY`). The Host's MCP client fails the call with that code ([`@deepseek-ai/dsh-mcp-client`](../../mcp/mcp-client/README.md)), and [agent feedback](../agent-feedback/README.md) counts the failure under it.

A thrown error becomes an error result with one text block: the error's message and, for a `WorkerError`, the last 4,000 characters of the worker's traceback, the last 2,000 characters of its log tail after `Recent worker output:`, and `Error code: <code>`. Its `_meta` names the code of a `WorkerError`, or `WORKER_PROTOCOL` for a `WorkerReplyError`, under the same key; any other thrown error names none.

The server shuts down on the first of these: stdin ends or closes; the MCP transport closes itself, which it does when a stdout write fails, such as with EPIPE after the client went away, and when an incoming message overflows its read buffer; or SIGTERM or SIGINT arrives. It closes the MCP connection, which aborts running tool calls, and then awaits `onClose` for at most 10 s, once. It reports a failing or unfinished `onClose` on stderr and exits with code 0. The signal listeners stay until the process exits, so a repeated SIGTERM, which the MCP client sends when it escalates a close, cannot end the process before `onClose` finished. Writes to stderr are best effort: a failed one is ignored. The consumer stops its worker in `onClose`, for example with `supervisor.close()`.

<a id="build-the-tools"></a>
### Build the tools

These helpers carry what the application tool sets share:

- `defineAppTool(tool)` types a tool's `run` arguments by its `input` shape and returns the tool for the tool list.
- `workerParams(args)` turns validated arguments into worker parameters, leaving out the omitted ones.
- `replyParser(app)` returns a function that validates a worker reply against a Zod schema; a mismatch throws a `WorkerReplyError` whose message starts with `The <app> worker sent an unexpected <method> reply:` and names each mismatch.
- `withSetupNotes(dependencies, result)` puts the pending setup notes before the result's text, each followed by a blank line; `takeNotes` hands each note over once.
- `formatBytes(bytes)` writes a file or memory size as `512 bytes`, `2.0 KiB`, `5.0 MiB`, or `1.5 GiB`.
- `listFolderFiles(root, limit)` lists the files in a folder and its subfolders as `/`-separated paths relative to it in name order, at most `limit` of them, with `totalFiles`, how many it holds; a folder that is gone holds none. The Blender and Godot servers report the files of their script runs with it.
- `processLimit(options, machine)` returns the most processes of one kind that run at once on a computer: the smallest of `options.max`, the computer's memory divided by `options.memoryBytes` and rounded to the nearest whole number, and its logical processors divided by `options.cores` and rounded down, and at least 1; a `memoryBytes` or `cores` of 0 leaves that part out. Rounding the memory quotient keeps a computer sold with 16 GB, whose operating system reports a little less, at the limit of 16 GiB. `memoryShortage(requiredBytes, available)` reads the memory available and returns `{ availableBytes, requiredBytes }` when it is less than `requiredBytes`, and `lowMemoryMessage(what, shortage, waited)` is the model-facing refusal of such a start, with the optional sentence `waited` on how long the start waited for memory before what to do. Godot's plugin uses them for its game runs.
- `executePythonTool(dependencies, { app, title, description })` is the `execute_python` tool of a Python-scripted application; [Model Experience](#model-experience) shows its declaration and result text. A result for code that raised names the failure `SCRIPT_ERROR`.
- `AGENT_IMAGE_MAX_EDGE`, 1,568 pixels, and `AGENT_IMAGE_MAX_BYTES`, 3 MiB, whose base64 form fills the 4 MiB that one image may take, size the images that tools ask their workers for.

<a id="find-the-application"></a>
### Find the application

A server finds its application through a `SetupHost`: the platform, environment, and home directory of the server process, `isExecutable` for regular files the user may execute, `listDirectory`, which lists a missing or inaccessible directory as empty, and `makeDirectory`. `nodeSetupHost()` binds it to this machine; tests pass a fake host. `firstExecutable(candidates, host)` returns the first candidate that passes `isExecutable`, and `newestFirst` sorts names by the numbers in them, newest first, so `Blender 4.10` precedes `Blender 4.2` and `GIMP 3.0.1` precedes `GIMP 3.0`. `CommandArgv` types an absolute executable followed by its arguments.

A runtime that the Desktop app ships inside a plugin package lives in the package's `runtime/<platform>-<arch>/` folder, which `shippedRuntimeRoot(packageRoot)` names, reading a package inside `app.asar` from `app.asar.unpacked`; `unpackedFolder(packageRoot, folder)` names any other folder that the app keeps there, such as the add-on archives and the source of the plugin that WASD Engine compiles for the user's Unreal Engine. The app ships no game engine: the Godot plugin downloads its runtime and export templates itself. `readShippedRuntime(root, host, schema, invalid)` reads that folder's `runtime.json` for the host's platform and architecture through a `ShippedRuntimeHost`, a setup host with `arch` and `readTextFile`, which `nodeShippedRuntimeHost()` binds to this machine. It returns nothing when the file is missing, and the folder, the record, and a `resolve` function for the record's paths otherwise; a record that is not JSON, does not match the schema, or describes another platform or architecture fails with the error that `invalid` builds. A runtime's schema spreads `ShippedRuntimeFields`, the `format`, `version`, `platform`, and `arch` of every record, and types its paths as `ShippedRuntimePath`, a relative `/`-separated path without `.` or `..` parts. Where the app ships a runtime's archive instead of its files, `readPackedRuntime` reads the folder's `archive.json` the same way and returns the archive's path, size, and SHA-256 and the fields of its `runtime.json`, for the server to unpack. `unpackPackedRuntime(packed, program, dataRoot, host, signal, failures)` unpacks it into `<dataRoot>/runtime/<version>`, which `unpackedRuntimeDirectory` names and where even a long user name keeps a runtime's deepest files inside Windows' path length limit, unless that folder already holds a `runtime.json` with every field of the archive's and the record's `program` as an executable file. It runs the `tar` that `findTar` finds, Windows' own `tar.exe` in `%SystemRoot%\System32` or `/usr/bin/tar` and then `tar` on `PATH` elsewhere, in a `.partial-<8 hex digits>` sibling folder, with the archive as its standard input and no path among its arguments, because Windows' `tar.exe` reads its arguments in the ANSI code page, which cannot hold every character of a profile folder; it then checks the unpacked `runtime.json`, and renames the folder into place with `moveIntoPlace`, which replaces a folder there whose program is not executable, accepts a working one that a concurrent server moved there first, and, while nothing is at the destination, retries a rename refused with `EPERM`, `EACCES`, or `EBUSY` for about 10 s, as Windows refuses one while a program such as a virus scanner reads the new files; `renameHeldFolder` is that rename alone, for a package that moves a folder of its own into place. `removeLeftover`, which a server that builds a folder of its own calls too, then deletes the sibling, and a folder that `moveIntoPlace` moved aside, as far as it can be: one that holds a file in use on Windows stays, without failing the call or replacing its error, until a runtime of another version is in place. Once the runtime is in place, found or unpacked, it removes every other entry of `<dataRoot>/runtime/`, such as the folder of a runtime version that an earlier app unpacked, except the `.partial-` and `.stale-` siblings of its own version, which a concurrent unpack may still use; an entry that cannot be removed, such as a folder with a file in use on Windows, stays without failing the call until a later call removes it. A missing archive or tar, a failing tar, or an archive of another runtime fails with the error that `failures.invalid` builds, and a folder that cannot be moved into place with `failures.moveFailed`'s. Unpacking needs a `RuntimeUnpackHost`, a `ShippedRuntimeHost` with `rename`, `remove`, and `run`, which `nodeRuntimeUnpackHost(outputLimit)` binds to this machine; its `run` is `runCommand`, which runs a command without a shell or a window, gives it the file that `stdinFile` names as its standard input, and keeps the tail of its output. `findOnPath(name, host)` finds a program on the absolute `PATH` entries, with `.exe` on Windows. The Blender and GIMP servers read their runtimes both ways and unpack them this way.

<a id="run-the-worker"></a>
### Run the worker

`JsonLineWorker.start(spec, signal)` spawns one worker from `spec.argv`, whose first element is the absolute executable path, in `spec.cwd` with the complete environment `spec.env`; a caller that wants the worker to inherit `process.env` merges it there. The worker and the client exchange UTF-8 JSON lines:

```text
stdin  request   {"id": 1, "method": "<method>", "params": {"<name>": <JSON value>}}
fd 3   ready     {"ready": true, "protocol": 1, "app": "<app>", "version": "<app version>", "python": "<Python version>"}
fd 3   success   {"id": 1, "ok": true, "result": <JSON value>}
fd 3   failure   {"id": 1, "ok": false, "error": {"type": "<exception class>", "message": "<text>", "traceback": "<text>"}}
```

- `python` names the Python version of a Python worker; a worker that runs no Python leaves it out.
- The worker's first line on fd 3 must be the ready line, written within `spec.readyTimeoutMs`. Otherwise the client kills the worker and its process group, drains their output, and rejects the start with `WORKER_START_FAILED`, whose `readyTimedOut` is true when the time ran out before the worker wrote a line on fd 3, and false when it could not be spawned, exited, or wrote another line first; a cancelled start rejects with the abort reason after the same cleanup.
- Requests run one at a time in call order, and each reply carries the id of the pending request; `traceback` is optional. A request's `timeoutMs` starts when the request is written to stdin.
- Replies use fd 3, so the application's own output on stdout and stderr cannot mix with them. The client keeps the last `spec.logTailBytes` bytes of that output as the log tail for diagnostics.
- Cancelling a queued request only removes it from the queue. Cancelling a dispatched request stops the worker, as a timeout does, because the worker's state is then unknown.
- `close(graceMs)` sends a `shutdown` request and closes stdin. Without an exit after `graceMs` it sends SIGTERM to the worker's process group, and SIGKILL after another `graceMs`. A worker may answer the `shutdown` request before it exits. A worker already stopped, for example by a timeout, was sent SIGKILL then, so `close` sends it no SIGTERM and waits for its exit.
- On POSIX the worker leads its own process group. When the worker exits or is stopped, the client sends SIGKILL to every process left in that group.
- `signalProcessGroup(child, signal)` sends these signals: to the worker and every process of its group on POSIX, and on Windows, which has no process groups, it ends the worker's process tree with `taskkill /T /F` first. The Blender server stops its script runs with it.

Worker failures are `WorkerError`s with a `code`, and only `WORKER_REMOTE` leaves the worker running. A stopped worker rejects later requests with its first failure; its owner starts a new one. Out-of-range budgets, such as a zero `timeoutMs`, throw a `RangeError`.

| `code` | Cause | Worker afterwards |
|---|---|---|
| `WORKER_REMOTE` | The worker replied `ok: false`; the error carries `remoteType` and `traceback` | Keeps running with its state |
| `WORKER_TIMEOUT` | No reply within the request's `timeoutMs`, a call whose wait for earlier calls spent it, a call whose wait for a free worker ([one worker per Session](#one-worker-per-session)) ran out, or a call whose waits and worker start left no time before its `deadline`; such a call did not run | Killed and state lost, unless the call did not run |
| `WORKER_PROTOCOL` | A line that is not a valid reply, a reply to an id that is not pending, or a line over 32 MiB | Killed; state lost |
| `WORKER_EXITED` | The worker exited, was shut down, or was stopped after a dispatched request was cancelled; or, for a call that did not run, a stop before the call lost the state that the call needs | Gone; state lost |
| `WORKER_START_FAILED` | The worker could not be spawned, or its first line on fd 3 was not a valid ready line in time | Killed |
| `LOW_MEMORY` | A worker start found less memory available than `minAvailableMemoryBytes`, also after stopping the idle workers of other Sessions ([one worker per Session](#one-worker-per-session)) | No worker started |

<a id="one-worker-per-session"></a>
### One worker per Session

`WorkerPool({ app, root, start, takeNotes, maxWorkers, minAvailableMemoryBytes, idleTimeoutMs, reclaimIdleMs, requestTimeoutMs, maxTimeoutMs, callDeadlineMs, closeGraceMs })` keeps one `WorkerSupervisor` per scope, and `call(scope, method, params, options)` runs one worker method on the scope's worker. `runAppMcpServer` names the scope `session:<id>` for a call that names its Session ([Serve the tools](#serve-the-tools)) and `shared` for one that does not, gives the pool `<dataRoot>/workers/` as its `root`, `toolCallTimeoutMs` less 30 s as its `maxTimeoutMs`, the longest budget that a call may name, and `toolCallTimeoutMs` less 5 s as its `callDeadlineMs`, and gives it as `maxWorkers` the worker limit that it sized from the computer's memory and processors ([Run the server process](#run-the-server-process)). On the library's default settings a computer with 8 GiB of memory runs one worker of each application, one with 16 GiB and 8 logical processors two, and one with 32 GiB and 16 logical processors four. The optional `availableMemory()` reads the memory available now and defaults to `process.availableMemory()`.

- Calls of one scope run in order; calls of different scopes run at the same time.
- A scope's first call creates its supervisor, whose start makes a numbered folder `<root>/<pid>/<n>` in the folder of the pool's process and calls `start(signal, { key, directory })`. Starts run one at a time across scopes, each after the workers that the pool stopped before it have exited, so a worker never starts beside the one whose place it took, and the notes that `takeNotes` hands over right after a start belong to that scope; `takeNotes(scope)` hands them to the scope's next result.
- A worker that has run no call for `idleTimeoutMs` stops, and its folder is deleted after it exits.
- At most `maxWorkers` scopes hold a worker's place at once. A call of another scope waits, behind the scopes' calls that came before it, until a place is free: the idle stop or the memory check stopped a scope's worker, a scope with no call running whose worker is not running gives its place up at once, whether the worker never started, such as after a failed start, exited by itself, or was stopped with `stopWorker`, or else the least recently used scope whose worker has had no call for `reclaimIdleMs` gives its place up, and its worker stops as the idle stop stops one. A waiting call takes such a place as soon as a worker has had no call for that long, and no worker that runs a call or ran one within `reclaimIdleMs` stops to make room for another scope. The wait may last what the call's `timeoutMs` leaves of `maxTimeoutMs`, and a call that gets a place runs with its whole `timeoutMs`, so the wait and the call's `timeoutMs` together come to at most `maxTimeoutMs`; the start of the scope's worker, which such a call needs, comes on top, as a worker start does for any call, out of the 30 s that `maxTimeoutMs` leaves of `toolCallTimeoutMs`. A pool given `callDeadlineMs` bounds that as well: the call's worker must answer within `callDeadlineMs` of the call's arrival, so a call whose waits and worker start, with the earlier starts and stops that the start waits for, leave less than its `timeoutMs` runs with what is left, and one that they leave no time fails with `WORKER_TIMEOUT` without running, its worker kept for the scope's next call. A call whose wait runs out fails with `WORKER_TIMEOUT` without running, and one that names a `timeoutMs` above `maxTimeoutMs` throws a `RangeError`. A cancelled call stops waiting with its abort reason, and `close()` refuses the waiting calls with `WORKER_EXITED`.
- `stopWorker(scope, signal)` stops a scope's worker at the request of the scope's own tool, in turn after the scope's earlier calls, and resolves whether the worker was running. A waiting call of another scope then takes the scope's place at once, unless the scope has later calls, which start a fresh worker in the scope's folder. No call of the scope is told that the state was lost, nor about a stop of its worker that it had not heard of yet. A cancelled `signal` ends only the wait for the earlier calls, and after `close()` the stop rejects with `WORKER_EXITED`.
- Each start, a scope's first or one after its worker stopped, first reads the memory available. While it is less than `minAvailableMemoryBytes`, the start stops the least recently used running worker of another scope that runs no call, waits until it has exited, and reads again; when no such worker is left, the call fails with `LOW_MEMORY` and starts nothing. The figure covers the whole computer, so the processes of other applications' servers, Godot's games, and other programs count against it. A `minAvailableMemoryBytes` of 0 reads nothing.
- A scope whose worker stopped for any of these reasons is told on its next calls, as its supervisor tells a scope whose worker exited by itself between calls or was stopped when a running call was cancelled ([Restart after a stop](#restart-after-a-stop)), also after it gave its place up. A call that declares `afterLostState: 'run'` takes a place like any call and runs in a fresh worker, and the first such call hands its `onLostState` the notice, such as `The Blender worker of this conversation stopped after 30 minutes without calls; its state (open files, scene, unsaved changes) was lost.`; a call that does not fails with `WORKER_EXITED` without running, at once when the scope holds no place, with a message that ends `; its state (open files, scene, unsaved changes) was lost, so this call did not run. Open or rebuild what it needs, then call it again.` Either call tells the scope: every call that does not declare `run` and was issued before then fails the same way, also one issued together with a call that failed at once, such as another call of a batch that an agent sent together, and every `run` call issued by then runs in a fresh worker without the notice; the calls issued after it run. A call that is cancelled before it fails tells the scope nothing and leaves the stop to the scope's other calls, also to one that started a fresh worker meanwhile. The pool remembers an untold stop for the 256 most recent scopes that gave their place up.
- `prepare()` deletes the folders in `root` of server processes that have exited, and a folder of its own process id, which a former process with that id left behind; it keeps the folders of running processes, such as an old server that is still shutting down, and names that are not process ids. `close()` refuses further calls with `WORKER_EXITED`, closes every supervisor, and deletes the folder of its process.

<a id="connected-agents-sessions"></a>
### Connected agents' Sessions

A call from an agent connected through WASD Engine's MCP server runs the MCP client's tool definition without a Session, so it names none and runs in the `shared` worker, unless it passes `session`, a name. Then the offer resolves the agent's Session of that name in the game project that `project` names with game-mcp's `call.session(project, session)`, which creates the Session on first use, and runs the definition as that Session, so the call runs in that Session's own worker. Agents that work at the same time through one connection, such as the subagents of one Claude Code session, pass different names and keep the application state of their own, as each name also keeps a game of its own in the Godot tools. `project` is an absolute folder path that game-mcp registers as a game project unless a registered one contains it. A name's first call without `project` uses the project of the agent's previous call with that name, or else with any name; the provider remembers them while it is loaded, and a call that finds none fails with `Pass project, the absolute path of the game project folder, with your first call that names a session.` A call that gives `project` without `session` fails and says to pass `session` or leave `project` out, since the project alone picks no worker. The offer removes both arguments before it runs the definition, so a server's own tools must not take arguments of these names.

<a id="restart-after-a-stop"></a>
### Restart after a stop

`WorkerSupervisor(start, { requestTimeoutMs, closeGraceMs, onExit, lost })` owns the worker of one scope, and `call(method, params, { timeoutMs, deadline, signal, afterLostState, onLostState })` runs one worker method through it:

- Calls run one at a time in call order, and a call starts a worker through `start(signal)` when none is running. `timeoutMs` defaults to `requestTimeoutMs` and counts from the call, like the MCP client's tool-call budget: a call that waited for earlier calls gets what is left, and one whose wait spent it all rejects with `WORKER_TIMEOUT` without running and leaves the worker and its state alone. `deadline`, a time on the clock of `performance.now()`, also bounds the request: a call that reaches its worker with less time before `deadline` than its `timeoutMs` leaves runs with that time, and one with none left rejects with `WORKER_TIMEOUT` without running and leaves the worker running.
- `WORKER_REMOTE` passes through, and the worker keeps its state.
- Any other `WorkerError` of a running call waits until the worker process is gone, then rejects with the same code and a message that ends with `; its state (open files, scene, unsaved changes) was lost, and the next call starts a fresh worker`. That tells the caller about the stop: every `fail` call issued before then fails without running, as after a stop between calls, with a message that starts with the failed call's, such as `blender worker: did not answer "save" within 600000 ms, so it was stopped`, and every `run` call issued by then runs in a fresh worker without a notice.
- When the worker exits between calls, also as it answers a call, or a running call is cancelled, the stop lost the worker's state, and the first later call that fails or runs because of it tells the caller. A call that declares `afterLostState: 'fail'`, the default, fails with `WORKER_EXITED` without running, with a message that says what stopped the worker, such as `blender worker: exited with code 1 after the previous call`, and ends `; its state (open files, scene, unsaved changes) was lost, so this call did not run. Open or rebuild what it needs, then call it again.`, and with the exited worker's log tail. A call that declares `run` starts a fresh worker, and hands its `onLostState` the notice, which ends `; its state (open files, scene, unsaved changes) was lost.`, as its request goes out. Every `fail` call issued before the caller was told fails the same way, and every `run` call issued by then runs in the fresh worker without the notice, so calls issued together report the stop once; a `run` call that ends before its request goes out, such as one that its `deadline` leaves no time, leaves the stop for the next call. The `lost` option hands a new supervisor such a stop of an earlier worker of the same caller, which its first calls act on the same way, and `addLostState(state)` hands it to a supervisor that exists.
- A failed or cancelled start reports no lost state, and the next call tries to start a worker again. Cancelling a call before it reaches the worker leaves the worker running.
- `stop(signal)` stops the worker on request, in turn after the calls issued before it, and resolves whether a worker was running. It drops a stop that no call has told the caller about yet, and the call after it starts a fresh worker without a notice. `takeLostState()` hands such a stop, a `LostState` whose `failure()` and `notice()` give a call's error and notice, to an owner who discards the supervisor, such as the pool when the scope gives its place up, and the optional `onExit` callback runs once a worker that exited without failing a call left its stop, after the call that waited on it, if any, ended.

`close()` refuses further calls with `WORKER_EXITED`, cancels the running call, waits until every call has settled, and shuts the worker down with `closeGraceMs`.

`untilTurn(turn, signal)` is the wait of a queued call: it resolves once `turn`, a promise that never rejects, settles, and rejects as soon as `signal` aborts with `abortError(signal)`, the signal's reason when that is an `Error` and an `AbortError` otherwise. The Blender server waits for earlier worker preparations with it.

### Copy shipped files to real paths

A packaged Desktop app keeps package files inside its `app.asar` archive, which only Electron's `fs` can read; Blender, GIMP, Godot, and SuperCollider need ordinary files. `materializePayload(source, dataRoot)` reads the `file:` URL `source`, a file or a folder, through its path, which Electron's `app.asar` support resolves, and returns the real path of a copy at `<dataRoot>/payload/<first 16 hex digits of a SHA-256>/<name>`. The SHA-256 is that of the file's bytes, or of each file in the folder and its subfolders, by its path relative to the folder and its bytes; Blender's server copies its model library folder this way.

- A copy with identical bytes is reused without a write; a copy with other bytes is replaced. A folder copy counts as identical while every shipped file in it is, whatever files were added to it, such as the bytecode caches that a Python writes.
- A file goes to a temporary file, and a folder to a temporary folder, in the same directory, which is then renamed into place, so readers never see a partial copy. A folder copy with other bytes is moved aside, replaced, and deleted; one that another server process put in place first stays. The files have mode `0o644` before the umask.
- Each content version gets its own directory.
- A `source` that is not a `file:` URL throws a `TypeError`; read and write failures reject with the filesystem error.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Three processes take part: the Host, the server process that the MCP client starts from the entry, and the worker that the server starts inside the application. Only the server process speaks MCP. Keeping the application out of the MCP stream lets the server answer discovery without starting the application, return a worker crash as a tool result instead of a lost connection, and restart the worker without reconnecting MCP. The MCP SDK's stdio client can start a short-lived copy of the server before the serving process; because no worker starts before the first tool call, that copy never starts the application.

| File | Contents |
|---|---|
| [`src/index.ts`](src/index.ts) | The shared `AppMcpConfig` fields and the package exports; the Config schema lives here so that the config catalog can read the plugins' spreads |
| [`src/plugin.ts`](src/plugin.ts) | `registerAppMcpPlugin`: path checks, server options from the Config, and the entry beside the plugin module |
| [`src/register.ts`](src/register.ts) | Host registration, the source launch through tsx, and the fixed manager entry fields |
| [`src/options.ts`](src/options.ts) | The `argv[2]` options codec, the shared option fields, and their validation |
| [`src/app-server.ts`](src/app-server.ts) | The server process body: options, worker script copy, worker pool, and the tools of each tool call with its lost-state notices |
| [`src/game-mcp.ts`](src/game-mcp.ts) | The tools for agents connected through WASD Engine's MCP server: names, the `session` and `project` arguments, results, readiness, and the note in the instructions |
| [`src/pool.ts`](src/pool.ts) | One supervisor per Session scope, worker folders, serialized starts, the idle stop, stops on request, the wait for a free place, the places that waiting calls take from workers without calls, the memory check before a start, and lost-state notices |
| [`src/machine.ts`](src/machine.ts) | The computer's memory and processors, the process limit they allow, the memory check, and its message |
| [`src/session-scope.ts`](src/session-scope.ts) | The Session scope capability and `_meta` key, and reading the calling Session from a call |
| [`src/mcp-server.ts`](src/mcp-server.ts) | Console routing, tool registration, result mapping and bounds, failure text, and shutdown |
| [`src/tools.ts`](src/tools.ts) | Tool helpers and the `execute_python` tool |
| [`src/setup-host.ts`](src/setup-host.ts) | The setup host and the executable and version helpers |
| [`src/shipped-runtime.ts`](src/shipped-runtime.ts) | The runtime folder of a plugin package and the `runtime.json` lookup |
| [`src/supervisor.ts`](src/supervisor.ts) | Lazy start, serialized calls, stops on request, lost-state failures and notices, and close |
| [`src/json-line-worker.ts`](src/json-line-worker.ts) | Spawn, line parsing, timeouts, cancellation, process-group signals, and the log tail |
| [`src/materialize.ts`](src/materialize.ts) | Content-addressed payload copies |
| [`src/folder-files.ts`](src/folder-files.ts) | The listing of the files that a script run left in its folder |
| [`tests/fixtures/fake-worker.mjs`](tests/fixtures/fake-worker.mjs) | Protocol fixture that stands in for a Python worker |
| [`tests/fixtures/source-server.ts`](tests/fixtures/source-server.ts) | TypeScript server entry that runs only through the source launch |
| [`tests/fixtures/scoped-server.mjs`](tests/fixtures/scoped-server.mjs) | Server fixture whose tool names the Session scope that a call reached |
| [`tests/composition.spec.ts`](tests/composition.spec.ts) | The whole chain with the real MCP manager, MCP client, and tool runtime, and connected agents' calls reaching the scope of the Session they name |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Game development tools](../README.md) — the package group and how its packages connect.
- [MCP manager](../../mcp/mcp-manager/README.md) — configured and plugin-registered servers.
- [MCP client](../../mcp/mcp-client/README.md) — tool naming, result projection, images, and reconnection.

-----

<a id="model-experience"></a>
## Model Experience

### Registered server tools and instructions

#### What the model sees

This package adds no system-prompt text of its own, and its only tool definition is the `execute_python` tool below. While a consumer's registration is active, the model sees the tools of that server, such as `mcp__wasd_blender__<tool>`, with the descriptions and input schemas of its `AppTool` entries, and the server's `instructions` in the system prompt, as the [MCP client](../../mcp/mcp-client/README.md#model-experience) projects them. The server lists its tools without starting a worker, so they appear whether or not the application can start.

#### Token effect

The consumer's tool descriptions, input schemas, and instructions enter every request while the server is connected; this package adds only the `execute_python` argument descriptions to them.

#### KV Cache effect

The tool definitions and instructions keep the request prefix stable while the server stays connected with an unchanged tool list. Loading or unloading the plugin, or exhausting the five reconnect attempts, adds or removes them and can invalidate reuse from the first changed tool definition or system-message text onward.

### Tool result text and images

#### What the model sees

A successful result is one text block followed by the tool's images in order. Cut text ends with `[output truncated: <n> more characters]`, and each image that cannot be sent becomes a text notice in its position: `[image omitted: as base64 it exceeds the 4 MiB limit for one image; request a smaller image]`, `[image omitted: as base64 the images of this result exceed their 6 MiB total limit; request fewer or smaller images]`, or `[image unavailable: <reason>]`. The MCP client decides whether the images that are sent enter context as images or as its text diagnostics.

#### Token effect

The text block is capped at 1 MiB of JSON-encoded text, and the images at 4 MiB of base64 each and 6 MiB per result; the text and the admitted images stay in context until compaction.

#### KV Cache effect

Append-only: each result follows the existing request prefix and changes no earlier request text.

### The `execute_python` tool

#### What the model sees

The consumer gives the tool its title and description. Its input schema has `code`, a required string of 1 to 200,000 characters described as `Python source to run.`, and `timeout_seconds`, an optional whole number from 1 to `maxTimeoutMs` in whole seconds (at least 1) described as `Seconds before <app> is stopped and restarted (default <requestTimeoutMs in seconds>).`. The result text has up to three parts, separated by blank lines: the traceback when the code raised, or `<type>: <message>` when the traceback is empty; `result: ` and the JSON of `result` when it is not null; and `output:` followed by the printed output when there is any. Without any part the text is `Done. The code assigned no result and printed nothing.`. A raised exception makes the result an error result. Pending setup notes come first, and a reply that does not match fails the call with `The <app> worker sent an unexpected execute_python reply:` and the mismatches.

#### Token effect

The two argument schemas come to about 240 characters of JSON beside the consumer's title and description. The result text holds what the worker returned, whose printed output and `result` the worker bounds, and stays in context until compaction.

#### KV Cache effect

One configuration yields one declaration, so the tool-definition prefix stays stable; a change of `requestTimeoutMs` or `toolCallTimeoutMs` changes the `timeout_seconds` schema. Results are append-only.

### Worker failure results

#### What the model sees

A failed call reaches the model as a failed tool call that carries the error message and, for a worker failure, the end of the worker's traceback, `Recent worker output:` with the end of its stdout and stderr, and `Error code: <code>`, separated by blank lines. When the worker stopped during the call, the message ends with `; its state (open files, scene, unsaved changes) was lost, and the next call starts a fresh worker`, and the Session's calls of tools that declare `afterLostState: 'fail'` issued before that failure fail without running, with its message and `; its state (open files, scene, unsaved changes) was lost, so this call did not run. Open or rebuild what it needs, then call it again.` When it stopped between calls, by exiting, because a running call was cancelled, after `workerIdleTimeoutMs` without calls, for another Session's waiting call after `workerReclaimIdleMs` without calls, or to free memory, the Session's next call of a tool that declares `afterLostState: 'fail'`, and each such call issued together with it, fails with `WORKER_EXITED` without running: `<stop>; its state (open files, scene, unsaved changes) was lost, so this call did not run. Open or rebuild what it needs, then call it again.`, where `<stop>` says what stopped the worker, such as `The <app> worker of this conversation stopped after 30 minutes without calls`. A tool that declares `run` instead runs in a fresh worker, and the first such call's result, or error result, starts with `<stop>; its state (open files, scene, unsaved changes) was lost.` and a blank line. A call whose wait for a free worker ran out fails with `WORKER_TIMEOUT` without running: `This computer runs <n> <app> worker(s) at once, and other conversations hold them; a worker is freed for a waiting call after <duration> without calls. Call "<method>" waited <ms> ms for a free one, as long as its <timeoutMs> ms budget leaves of the <maxTimeoutMs> ms that a call may take, so it did not run. Pass a shorter timeout_seconds to let the call wait longer, call the tool again later, or have fewer agents use <app> at the same time.`, where `<duration>` is the shorter of `workerIdleTimeoutMs` and `workerReclaimIdleMs` in minutes or seconds, `<maxTimeoutMs>` is `toolCallTimeoutMs` less 30 s, a computer that runs one worker reads `1 <app> worker at once, and another conversation holds it`, and a call that named no budget, such as an `execute_python` call without `timeout_seconds`, ends `Call the tool again later, or have fewer agents use <app> at the same time.` A call whose wait for a worker and the worker's start took the whole tool-call budget fails with `WORKER_TIMEOUT` without running: `call "<method>" did not run: waiting for its worker and starting it took the time that the call had; the worker keeps running for the next call`. A start that the memory check refuses fails with `LOW_MEMORY`: `The computer has <available> of memory available, less than the <required> that starting a <app> worker needs, so it did not start.`, followed by advice to stop unneeded games, wait for other work, or ask the user to close programs.

#### Token effect

The traceback part adds at most 4,000 characters and the worker output part at most 2,000; the whole text is cut at 1 MiB of JSON like result text, and the failed call stays in context until compaction. A stop that lost the worker's state adds about 140 characters to the one result that tells the Session about it.

#### KV Cache effect

Append-only, like other tool results; a failure changes no earlier request text.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These constraints apply to every server built on the library.

- **Connected agents share one worker unless they name Sessions** — a call from an agent connected through WASD Engine's MCP server names no Session unless it passes `session`, so every connected agent that passes none uses the `shared` worker and its application state, and their calls queue behind the running one. The provider's guide, which `search_game_tools` returns, says so.
- **A named Session's images are stored** — a connected agent's call with `session` runs as that Session, so the MCP client also saves the images of its results in the attachment store when the Session's model takes images, as it does for the Session's own calls, although no transcript refers to them.
- **Each Session's worker is a process** — up to the worker limit of application processes run at once, each with its own memory, and CPU-heavy work such as renders in several Sessions slows each of them. One Blender render of the default scene at 1280×720 peaked at 1.5 GiB (Cycles) to 1.7 GiB (EEVEE) on an Apple M3 Pro, which is why the library's default `workerMemoryBytes` budgets 8 GiB of the computer for each worker. WASD Engine's game tools budget each application by what its workers usually hold instead, so a large scene, image, or render can take its worker past that budget, which the memory check catches only at the next start ([process limits](../../../docs/subsystems/gamedev.md#process-limits)).
- **Each application has its own limit** — Blender, GIMP, and SuperCollider each size their worker limit separately, so the three can run up to three times the limit of one, besides Godot's games. What they share is the memory check, which reads the whole computer.
- **The memory check covers starts only** — a worker that grows after it started, such as one that loads a large scene or renders, is not stopped; the check refuses the next start instead. The figure is the operating system's: on macOS free plus inactive, speculative, and purgeable pages, which leaves out memory that the system could free by compressing or swapping.
- **A subagent has its own worker** — a subagent's Session has its own id, so it does not see the scene or images of the Session that started it; work passes between them through saved files.
- **The idle stop, a waiting call, and the memory check lose state** — a worker stopped after `workerIdleTimeoutMs` without calls, for another Session's waiting call after `workerReclaimIdleMs` without calls, or to free memory for another Session's start, loses what it had not written to disk. The Session's next call runs in a fresh worker when its tool declares `afterLostState: 'run'`, and fails without running otherwise, so an agent that relied on the lost state opens or rebuilds it.
- **A free worker comes after a pause or a close** — while as many Sessions hold a worker as the worker limit allows, a further Session's calls wait until one of those workers has gone `workerReclaimIdleMs` without calls, a tool of its Session stops it with `stopWorker`, or it exits, since the server cannot tell when an agent has finished. The waiting call then takes the place, so a Session that pauses that long while another waits loses its application state, and one whose calls keep coming keeps its worker however long the other waits. Only Blender has such a tool, `close_session`, which its guide tells agents to call when they finish; a GIMP or SuperCollider worker keeps its place until it has gone `workerReclaimIdleMs` without calls while another Session waits, or until the idle stop. A call whose wait runs out fails, and the agent calls again. game-mcp's instructions name no such limit, which would make an agent start its helper agents in turns, so a helper's call can wait for a worker that other agents hold; the workers of WASD Engine's own Sessions take places from the same limit.
- **A stop loses the application state** — a timeout, a crash, a protocol violation, or the cancellation of a running call stops the worker. The library saves and restores nothing, so work that the application has not written to disk is lost.
- **Console routing only** — `serveAppMcp` reroutes the global `console` when it starts. Output written before that call, or written to `process.stdout` directly, enters the MCP stream, which must carry only MCP frames.
- **Fixed result bounds** — text is cut at 1 MiB of JSON, and images are limited to PNG and JPEG within 4 MiB of base64 each and 6 MiB per result. The library does not downscale images, so the worker must produce them within these bounds. A reply line over 32 MiB stops the worker.
- **Fixed connection policy** — consumers cannot change the 15 s close budget or the reconnect policy. After five consecutive failed reconnect attempts the MCP client removes the server's tools until the server is restarted through the MCP manager, the plugin reloads, or the Host restarts.
- **Payload copies accumulate** — every content version of a shipped file keeps its own directory under `<dataRoot>/payload/`; the library never deletes earlier versions.
- **Source entries need the checkout's tsx** — a `.ts` server entry resolves `tsx/esm` from the repository's `node_modules` and reads the repository's `tsconfig.base.json`, so only a source checkout of the harness can register one; a built or packaged harness registers `.js` entries.
- **A long wait and start shorten the request** — a worker request ends at least 5 s before `toolCallTimeoutMs` has passed since the call reached the worker pool, so a call whose wait for a free worker and worker start, with the starts and stops of other Sessions' workers that the start waits for, take more than its `timeout_seconds` leaves of that runs for less than its `timeout_seconds`, and code that needs all of it is stopped and loses the worker's state. The bound covers one worker call: a tool that makes another in the same tool call, as Blender's `execute_python` does for its preview, can still reach the MCP client's budget, and the client then cancels the call.
- **Windows process trees** — Windows has no process groups. Stopping a worker runs `taskkill /T /F` on its process tree, so the SIGTERM step of a shutdown is already a forced kill, and processes that a worker leaves running after it exits on its own are not stopped.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>

# Game tools

English | [中文](gamedev.zh.md)

The fork-owned [`packages/gamedev/`](../../packages/gamedev/README.md) group lets the agent make game assets with Blender, GIMP, and SuperCollider and run, test, and play the Session's game, with [the game engine that the user chose](#game-engines): Godot, which the app downloads, or Unreal Engine, which the user installed or, on a Mac without it, the app downloads as WASD Engine's own build once the user accepted Epic's license. Blender, GIMP, and SuperCollider run without a window behind MCP servers; each server serves its tools to every Session and runs one long-lived application worker for each Session that calls them. Godot runs each Session's game as its own process through LibGodot, never through an installed Godot editor, gives the agent native `godot_*` tools, and streams the game to the Game tab in the right sidebar, where the user watches and plays it; Unreal Engine's games run in the same tab, with native `unreal_*` tools; the Assets tab beside it shows the project's images and models with their animations and details, which native `asset_*` tools let agents find and see as that tab draws them, and the Audio tab plays the project's sound effects, dialogue, and music, which native `audio_*` tools let agents list and measure. Native `polyhaven_*` tools find CC0 HDRIs, textures, and 3D models in Poly Haven's library and download them into the game project, and native `ambientcg_*` tools do the same for the CC0 PBR materials, decals, atlases, and HDRIs of ambientCG. Native `elevenlabs_*` tools find or clone voices for characters and save speech, a game's sound effects in one call, and music into the game project, made by the WASDEngine API with ElevenLabs, or for an instrumental piece of 10 seconds or more with [ACE Music](https://acemusic.ai) v1 Flash on WASD Engine's own servers while one of them is free, and charged to the signed-in account's plan. The native `image_generate` tool makes game art, UI pieces, concept art, and textures with Google's Nano Banana 3, a whole set in one call on a transparent background and at an exact size when asked, saves them into the game project, and shows one numbered picture of the set, made by the WASDEngine API and charged the same way. Native `reference_*` tools find reference images, animations, and video posters on the web for the art the agent is about to make and save the chosen ones into the game project, and a system prompt section has the agent gather them before it makes art. The native `devlog_add` tool keeps the game's devlog, a dated entry in the project's `devlog/DEVLOG.md` for each substantive change with the videos of the changes that show on screen, and a system prompt section asks the agent for one after each such change; the Create devlog button turns chosen entries and clips into a devlog video, which a new Session narrates, scores, and edits with Blender's `edit_video`. The `game_addons` tool installs curated third-party Godot and Blender add-ons into a game project, and only that project's Sessions see their usage guides as skills. Project history saves versions of each game project around agent turns, restores them and undoes turns from the History tab, and, once the user turns on backups, syncs games through the signed-in account so they continue on another computer. An MCP server of its own offers the same tools to other agents on the computer, such as Claude Code or Codex, whose games play in the same Game tab. The `feedback_send` tool lets the Session's agent and connected agents send feedback about WASD Engine to its team, and a usage report, which the user can turn off in Settings › General, counts how often agents call each game tool and, as one total, the tools of the MCP servers the user added; both go to the WASDEngine site for the signed-in account. This page describes how the packages connect and the formats their processes exchange; the package READMEs own configuration, tool catalogs, model-visible text, and limitations.

## Composition

The WASDEngine patch file [`game-tools.cordis.patch.yml`](../../packages/bundle/web-app/wasdengine/game-tools.cordis.patch.yml) is the last entry of the `@deepseek-ai/dsh-web-app` bundle's `dsh.bundle.patch` list, so every Web and Desktop profile inserts its rows: the ten tool rows below, `game-engines`, which mounts the [choice of game engines](#game-engines), `ui-game-tools`, which mounts the [Game tools tabs](#game-tools-tabs) and takes no configuration, `ui-game-assets` and `game-assets`, which mount the [Assets tab and the asset tools](#assets-tab), `ui-game-audio` and `game-audio`, which mount the [Audio tab and the audio tools](#audio-tab), `art-references`, which mounts the [reference tools](#art-references), `graphics-review`, which mounts the [graphics review](#graphics-review), `devlog`, which mounts the [devlog](#devlog), `project-history`, which mounts [project history](#project-history), and `game-mcp` and `ui-game-mcp`, the [MCP server for other agents](#mcp-server-for-other-agents) and its browser half. Each application row sets `dataRoot` to `dshHomePath('<row>')`: the row's folder under the harness home, `~/.wasdengine/<row>`, or `$DSH_HOME/<row>` when `DSH_HOME` is set; the `ambientcg` and `polyhaven` rows keep no files there and set no configuration, the `elevenlabs` row keeps no files there and sets only `apiOrigin`, the expression of the account sign-in's `inferenceOrigin`, and the `image-generation` row sets that `apiOrigin` and its `dataRoot`, where it keeps for 7 days the images as generated of the images it changed and the pictures of sets outside game projects. The `game-addons` row also names its catalog, `wasdengine/addons/` of the `@deepseek-ai/dsh-web-app` package, and its Blender add-on store, `dshHomePath('game-addons', 'blender')`, which the `blender` row's `addonStore` names too. A profile patch turns a row off with `- id: <row>` and `disabled: true`, the entry that the switch on the Plugins page's Game tools tab also writes; without the `godot` row there are no Unreal games either, since they run through it. [FORK.md](../../wasdengine/FORK.md#game-tools) records the fork change and what to check after an upstream merge.

| Row | Package | Agent tools | Application process |
|---|---|---|---|
| `ambientcg` | [`@deepseek-ai/dsh-ambientcg`](../../packages/gamedev/ambientcg/README.md) | Native `ambientcg_search`, `ambientcg_asset`, and `ambientcg_download` | None: the Host requests the ambientCG API, downloads an asset's archive, and writes the map pictures it unpacks |
| `blender` | [`@deepseek-ai/dsh-blender`](../../packages/gamedev/blender/README.md) | `mcp__wasd_blender__<tool>`, from the MCP server `wasd_blender` | For each calling Session, one Python worker: the `bpy` module that the Desktop app ships, which the Windows app unpacks on first use, or that a managed virtual environment holds, or an installed Blender in background mode |
| `elevenlabs` | [`@deepseek-ai/dsh-elevenlabs`](../../packages/gamedev/elevenlabs/README.md) | Native `elevenlabs_voices`, `elevenlabs_speech`, `elevenlabs_sound_effect`, `elevenlabs_music`, `elevenlabs_clone_voice`, and `elevenlabs_delete_voice` | None: the Host requests the WASDEngine API with the account token, up to `maxConcurrent` sounds at once, and cuts, levels, and writes the audio files |
| `game-addons` | [`@deepseek-ai/dsh-game-addons`](../../packages/gamedev/game-addons/README.md) | Native `game_addons`, and the usage guides of a project's add-ons as skills | None: the Host downloads and unpacks add-on archives, edits `project.godot`, and imports the project through the `godot` row |
| `gimp` | [`@deepseek-ai/dsh-gimp`](../../packages/gamedev/gimp/README.md) | `mcp__wasd_gimp__<tool>`, from the MCP server `wasd_gimp` | For each calling Session, one GIMP 3 `gimp-console` process that runs the worker as a Python batch command: the runtime that the Desktop app ships on macOS and Windows, or an installed GIMP 3 |
| `godot` | [`@deepseek-ai/dsh-godot`](../../packages/gamedev/godot/README.md) | Native `godot_*` tools and a `godot` system-prompt section, while the user [builds games with Godot](#game-engines) | One game process per Session: `godot_runner` hosting LibGodot |
| `image-generation` | [`@deepseek-ai/dsh-image-generation`](../../packages/gamedev/image-generation/README.md) | Native `image_generate` | None: the Host requests the WASDEngine API with the account token, up to `maxConcurrent` images at once, and cuts out, sizes, converts, and writes the image files and draws the picture of a set with sharp |
| `polyhaven` | [`@deepseek-ai/dsh-polyhaven`](../../packages/gamedev/polyhaven/README.md) | Native `polyhaven_search`, `polyhaven_asset`, and `polyhaven_download` | None: the Host requests the Poly Haven API and writes the downloaded files |
| `supercollider` | [`@deepseek-ai/dsh-supercollider`](../../packages/gamedev/supercollider/README.md) | `mcp__wasd_supercollider__<tool>`, from the MCP server `wasd_supercollider` | For each calling Session, one bridge process with one sclang, which runs scsynth offline for each render: the runtime that the Desktop app ships, or a headless sclang that `sclangPath` names |
| `unreal` | [`@deepseek-ai/dsh-unreal`](../../packages/gamedev/unreal/README.md) | Native `unreal_*` tools and an `unreal` system-prompt section, while the user [builds games with Unreal Engine](#game-engines) | One game process per Session, which the `godot` row runs, and one windowless editor per project that an agent works in, both of the Unreal Engine that the user installed |

Activation installs, downloads, and starts no application, except for a [chosen game engine](#game-engines) that is missing. The Blender, GIMP, and SuperCollider rows start only their MCP server process, which starts the application at the first tool call, and the Godot row starts a game only when a tool or the Game tab asks for one, and the ambientCG, Poly Haven, ElevenLabs, and image generation rows make their first request at their first tool call, and the game add-ons row downloads an add-on only when one is installed; a call that needs a missing application fails with installation steps, and an ElevenLabs or image generation call while signed out asks for a sign-in. The three MCP servers are built on the library [`@deepseek-ai/dsh-app-mcp`](../../packages/gamedev/app-mcp/README.md). Its `materializePayload` copies each script or folder that a package hands to an application, such as Blender's `wasd_model` library with its texture sets, to `<dataRoot>/payload/<digest>/<name>`, where `<digest>` is the first 16 hexadecimal digits of a SHA-256 of the content: the file's bytes, or each file of the folder by its path and bytes. The copy is needed because a packaged Desktop app keeps package files inside `app.asar`, which only Electron's `fs` can read; the Godot package uses the function for its two GDScript files. The MCP server names carry a `wasd_` prefix so that they stay apart from `blender`, `gimp`, or `supercollider` servers that a user configures. The fork's bundled `godot-web` skill says how a Godot game looks and runs in browsers, where WASD Engine releases play it, and its `godot-project` skill directs the agent to the `godot_*`, `mcp__wasd_blender__*`, `mcp__wasd_gimp__*`, `mcp__wasd_supercollider__*`, `polyhaven_*`, `ambientcg_*`, `elevenlabs_*`, `game_addons`, and `godot_script` tools when they are present.

| Process | Started by | Ends | Talks to |
|---|---|---|---|
| Blender, GIMP, or SuperCollider MCP server, the package's built `lib/worker.js` under the Host's executable, or `src/worker.ts` through tsx in a source launch | The MCP client, from the server entry that the plugin registers | When the MCP client closes the connection, for example after the plugin is disposed | The MCP client over stdio; its worker over stdin and file descriptor 3 |
| Blender, GIMP, or SuperCollider worker | The MCP server, at a Session's first tool call that finds no running worker for that Session | When it exits, when the server shuts down, or when the server stops it after a timeout, a protocol violation, a cancelled call, `workerIdleTimeoutMs` without calls, `workerReclaimIdleMs` without calls while another Session's call waits for a worker, to free memory for another Session's worker, or when a tool of its Session asks, as Blender's `close_session` does | Its MCP server; the SuperCollider worker also its sclang |
| sclang, and scsynth during a render | The SuperCollider worker, at its start; sclang runs scsynth through a shell for each render | sclang when the worker closes its input, when code exits it, or when the worker's process group is stopped; scsynth when its render ends | sclang: the worker, over its standard input and output; scsynth: none, sclang reads its output file and log |
| Godot game | `ctx.godot`, through `ctx.subprocess`, once per run | When the run is stopped or the game quits; the harness script also quits when its connection closes, and `godot_runner` exits with the Host process | `ctx.godot` over one loopback TCP connection |
| Godot import step, script check, script, or Web export | `ctx.godot`: the import step before a run, before a `godot_check` or `godot_script` whose project changed since its last import, and for each `ctx.godot.importProject` call, the check for each `godot_check` call, the script for each run of a `godot_script` call, and the export for each Web export; at most `maxHeadlessProcesses` checks, imports for other plugins and before scripts, and exports run at once, and at most the script limit of script runs, `maxScripts` lowered by `scriptMemoryBytes` and `scriptCores` | When Godot finishes, or after `importTimeoutMs` (`exportTimeoutMs` for an export) | None; `ctx.godot` reads its output |

## Application MCP servers

Blender, GIMP, and SuperCollider use the same process model, which `@deepseek-ai/dsh-app-mcp` implements:

1. The Host plugin calls `registerAppMcpPlugin`, which checks its path settings and registers a stdio server entry with `ctx.mcpManager` ([MCP](mcp.md)) for the plugin's lifetime. The entry runs the package's server entry with the Host's own executable, which `ELECTRON_RUN_AS_NODE=1` runs as Node in the Desktop app, through tsx when a source launch registers the TypeScript entry, and passes the plugin configuration as one base64url JSON argument.
2. The server entry calls `runAppMcpServer`. The server process answers MCP tool discovery without starting the application, so the tools are listed whether or not the application is installed. The MCP client exposes them as `mcp__<server>__<tool>` and adds the server's instructions to the system prompt.
3. The server lists an experimental capability that makes the Host's MCP client name the calling Session in each tool call; a subagent calls as its own Session, and calls that name none, such as those of the agents connected through the [MCP server for other agents](#mcp-server-for-other-agents), share one worker, and a connected agent's call that gives a `session` name runs as the agent's Session of that name. A Session's first tool call prepares the application, copies the worker script out of the package, and starts a worker for that Session in a folder of its own under `<dataRoot>/workers/`; Blender may first install the `bpy` module with uv and keeps its user resources in the worker's folder, GIMP gets a profile folder that all its workers share, and SuperCollider gets user folders and a class library configuration in the worker's folder. A `WorkerPool` gives each Session a `WorkerSupervisor`, which runs that Session's calls one at a time against its worker and application state, while the workers of different Sessions run at the same time. Workers start one at a time. A worker without calls for `workerIdleTimeoutMs` stops. The server runs at most as many workers as the [process limits](#process-limits) allow this computer: when that many Sessions hold one, the calls of another Session wait in arrival order until a worker stops or exits, or until one has had no call for `workerReclaimIdleMs`, when the least recently used such worker stops and the waiting call takes its place, and they stop no worker that runs a call or ran one within that time; a call's wait may last as long as its budget leaves of `toolCallTimeoutMs` less 30 s, after which it fails with `WORKER_TIMEOUT` without running, and a call that waited runs with its whole budget. Each start first needs `minAvailableMemoryBytes` of memory available on the computer; while less is available, it stops idle workers of other Sessions, least recently used first, and fails with `LOW_MEMORY` when none is left. The stopped worker's Session learns on its next call that the state was lost: each tool declares whether its call needs the state that earlier calls left, and the call of a tool that does fails without running, while the call of one that does not, such as Blender's `new_scene` or GIMP's `open_image`, runs in a fresh worker and its result begins with the notice. Facts about a start, such as the application version or a first-use installation, precede the text of the Session's next tool result.
4. Each tool sends one request to the worker method of the same name and turns the reply into text and images. Blender's `run_script` instead runs a Python file in Blender processes of its own, once or many times at once within a limit of its own, and keeps each call's output and files in a folder under `<dataRoot>/script-runs/` ([script runs](../../packages/gamedev/blender/README.md#script-runs)); `edit_video` runs the package's video renderer the same way, which cuts clips, narration, and music into an `.mp4` file in Blender's Video Sequence Editor ([video edits](../../packages/gamedev/blender/README.md#video-edits)), and `build_models` runs its driver the same way, once for each model and once for the batch's sheet ([model builds](../../packages/gamedev/blender/README.md#model-builds)). An exception that the worker reports leaves the worker and its state in place. A timeout, a protocol violation, or an exit during a call stops the worker, and that call fails saying that the worker's state was lost; when the worker exits between calls, or a running call is cancelled, the Session's next call learns of it as after the stops of step 3. The Session's next call that runs starts a new worker.
5. When its stdin closes, when its MCP transport closes itself after a failed stdout write or an incoming message that overflows its read buffer, or when SIGTERM or SIGINT arrives, the server stops its workers and exits; a repeated signal does not cut that shutdown short.

The [app-mcp README](../../packages/gamedev/app-mcp/README.md#use-this-package) owns the registration fields, the result bounds, the error codes, and the restart rules.

### Worker protocol

A server and its worker speak protocol 1: one UTF-8 JSON object per line, requests on the worker's stdin and replies on its file descriptor 3. The worker's stdout and stderr carry only application logs, of which the server keeps the newest `maxLogBytes` bytes for failure messages.

```text
stdin  request  {"id": <integer>, "method": "<method>", "params": {<parameters>}}
fd 3   ready    {"ready": true, "protocol": 1, "app": "<blender, gimp, or supercollider>", "version": "<application version>", "python": "<Python version>"}
fd 3   success  {"id": <integer>, "ok": true, "result": <JSON value>}
fd 3   failure  {"id": <integer>, "ok": false, "error": {"type": "<exception class>", "message": "<text>", "traceback": "<text>"}}
```

- The ready line comes first on fd 3, within the server's ready budget: Blender's `startupTimeoutMs`, or the `readyTimeoutMs` of GIMP and SuperCollider. `python` names the Python version of the Blender and GIMP workers; the SuperCollider worker leaves it out. The server kills a worker that exits first, writes another line, or stays silent, and the call fails with `WORKER_START_FAILED`.
- The server writes one request at a time, numbering them from 1, and waits for the reply that carries that id; `traceback` is optional. A line that is not a valid reply, a reply to another id, or a line longer than 32 MiB makes the server stop the worker.
- Method names are the tool names, except that `analyze_audio` sends `decode_audio`. Every worker also answers `shutdown` and then exits, and exits when stdin closes; the Blender worker also answers `ping`.
- A failure reply reports an exception that the worker caught while it handled the request, and the worker keeps running. `execute_python` reports an exception raised by the agent's code inside a success reply, and the tool turns it into an error result.
- While `execute_python` runs the agent's code, the Blender and GIMP workers replace `sys.stdin` with an empty stream, so the code cannot consume requests, and return the code's captured Python output in the reply.
- On POSIX the worker leads its own process group. The server stops a worker with a `shutdown` request and a closed stdin, then sends SIGTERM and SIGKILL to the group after grace periods, and it sends SIGKILL to the group whenever the worker exits, which ends the processes that the worker left behind. On Windows it ends the worker's process tree with `taskkill /T /F`.

| | Blender worker | GIMP worker |
|---|---|---|
| Script | [`wasd_blender_worker.py`](../../packages/gamedev/blender/py/wasd_blender_worker.py) | [`wasd_gimp_worker.py`](../../packages/gamedev/gimp/py/wasd_gimp_worker.py) |
| Command | `<runtime python> -I -X utf8 -B -u <script>` for the `bpy` module inside the app, `<python> -I -X utf8 -u <script>` for the one that the Windows app unpacks or a managed environment holds, or `<Blender> --background --factory-startup -noaudio --python-exit-code 1 --python <script>` | `<gimp-console> -n -i -s -c --batch-interpreter=python-fu-eval -b 'import runpy; runpy.run_path("<script>", run_name="__main__")' --quit`, with `GIMP3_DIRECTORY` set to `<dataRoot>/profile` |
| Requests | Read from file descriptor 0 directly, because Blender can replace `sys.stdin` | Read by GIMP's Python plug-in process, which inherits stdin and fd 3 |
| Exit | `os._exit(0)` after the `shutdown` reply, because Blender can crash in its exit handlers after some exporters ran. At the end of stdin without a `shutdown` request, or once nothing reads fd 3, which a worker thread checks every second also during a request, the server is gone, and the worker kills its process group with SIGKILL when it leads one, or exits | The script returns and GIMP quits through `--quit`. On POSIX a watchdog process kills GIMP when the plug-in process ends without finishing, because GIMP keeps running and holds fd 3 open |

<a id="supercollider-bridge"></a>
### SuperCollider bridge

sclang reads commands from its terminal input and cannot capture the text that its code posts, so the SuperCollider worker is a bridge process between the protocol above and one sclang child. The bridge is the server entry itself, run with the bridge plan, a base64url JSON object like the server options, in `argv[2]` and `--sclang-bridge` in `argv[3]`. sclang runs in its IDE mode, which reads standard input in chunks that each end with ESC (0x1b), with `XDG_CONFIG_HOME` and `XDG_DATA_HOME` under `<dataRoot>/home/` and a class library configuration that adds the worker class [`WasdWorker.sc`](../../packages/gamedev/supercollider/sc/WasdWorker.sc). Parameters travel in JSON files in `<dataRoot>/scratch/`, because sclang string literals hold at most 8,191 bytes, and replies are lines of post output that start a new line with a token of 32 random hexadecimal digits:

```text
stdin of sclang   WasdWorker.boot("<token>", "<boot parameters file>")<ESC>
stdout of sclang  <token> READY {"version": "<SuperCollider version>", "helpSource": "<folder>"}
stdin of sclang   WasdWorker.dispatch(<id>, "<method>", "<parameters file>")<ESC>
stdout of sclang  <token> END <id> {"ok": true, "result": {<fields>}}
stdout of sclang  <token> END <id> {"ok": false, "error": {"type": "<error class>", "message": "<text>", "traceback": "<text>"}}
```

- After `READY`, the bridge writes the protocol's ready line with `app` `supercollider` and the version. Output before `READY` stays in the log; an `ERROR: Command line parse failed` line before it means that the worker class did not load, and the bridge ends.
- The bridge sends one request at a time. It answers a method name with characters other than lowercase letters, digits, and underscores, and strings with NUL characters, with a failure itself. The worker class deletes each parameter file after reading it, runs the method's handler in a Routine on the AppClock, and posts the reply after a newline.
- The text that sclang posts between two replies belongs to the second: the bridge adds it to the result as `output`, or to the failure's `traceback`, keeps at most 20,000 characters as the first and last halves, and drops one trailing newline and each `<name> : setting clientID to <n>.` line.
- A reply to a request that is not pending, a reply that is not JSON of these forms, or a request while another is pending ends the bridge with exit code 1, and sclang's exit ends it with sclang's exit code.
- A render runs `exec <scsynth> -N <score> _ <float WAV> <sample rate> WAV float <options> > <log> 2>&1` through sclang's shell, with `-U <plugins>` for the runtime that the Desktop app ships; the worker class posts the log's lines other than scsynth's start and packet notices.

<a id="game-engines"></a>
## Game engines

The app ships no game engine. `ctx.gameEngines`, the service that [`@deepseek-ai/dsh-game-engines`](../../packages/gamedev/game-engines/README.md) exports by default, saves whether the user builds games with Godot, Unreal Engine, or both, as chosen in the Desktop introduction or in Settings › General. The plugin of each engine registers how its engine installs with `ctx.gameEngines.provide`; the service has the chosen engines that are missing installed and shows the user how far each one is. An engine whose view names a license, as WASD Engine's own build of Unreal Engine does, installs only after the user accepted it through the owner-only `gameEngines/acceptTerms` Remote, which the provider's `accept` records. A plugin gives agents its tools while `ctx.gameEngines.offers` answers true for its engine, which it asks when it starts and at each `game-engines/changed` event: for a chosen engine, and for Godot also before the user chose. In a Host without the service, agents get the Godot tools.

The games of every engine are runs of `ctx.godot`. The plugin of another engine registers with `ctx.godot.registerEngine`, and the [run lifecycle](#run-lifecycle), the [harness protocol](#harness-protocol), the [process limits](#process-limits), the [frame stream](#frame-stream), and the [Game tab](#game-tab) then apply to its games. Only the start and the stream's settings differ: the plugin's `open` names the project, the map, the picture size, and, where it wants its own, the frames per second and the width of the frame stream, its `prepare` gets the game ready in place of Godot's import step, and its `argv` is the command line, which hands the port and the token to the harness inside the game. The [Godot README](../../packages/gamedev/godot/README.md#other-engines) describes these members and how a Session's folder decides its engine.

## Godot runs

`ctx.godot`, the `GodotController` service that `@deepseek-ai/dsh-godot` exports by default, owns every game run of the Host. It keeps one current run per live Agent, so each Session has its own game, and refuses to start a run while the run limit of runs have not ended, counting a closed Session's run until its game process ended, unless it may first stop the game that an agent started and that has gone unused, shown in no Game tab and serving no request, for `idleRunStopMs`, or while the computer has less than `minAvailableMemoryBytes` of memory available ([process limits](#process-limits)). An agent's start first waits for a run to end or become stoppable, up to `runSlotWaitMs`, and for memory, up to `memoryWaitMs`; a start from the Game tab fails at once. A run of a project that is set up for C# and has a C# script fails before it starts, since the runtime runs no C#. Starts and stops of one Session run one at a time, and a start stops the Session's current run before it launches the next. Disposing an Agent stops its run, after which the Session has no run until a later Agent starts one; disposing the plugin stops every run, ends every follow stream, and cancels a running runtime install. The `godot_*` tools and the Game tab's `godot` Remote act on the same runs.

### Runtime resolution

A run launches the first runtime that resolves:

1. `runnerPath` and `libgodotPath`, when configured.
2. A runtime in the package's `libgodot/<platform>-<arch>/` folder, where only a source checkout keeps one, when its `runtime.json` has format 1, names this version, platform, and architecture, and the runner and library that it names exist.
3. The managed runtime in `<dataRoot>/runtime/<runtimeVersion>/`, under the same conditions.

The Desktop app and the npm package hold no runtime. A configured path that is not a usable file is a configuration failure and is never skipped. No Godot editor is ever started, because an editor runs the game in a window. When nothing resolves, `godot_run` and `godot.run` wait for the managed runtime's install when the user chose Godot or an install runs, and otherwise fail with a message that names the Game tab's install action and these settings.

Every Godot process starts as `godot_runner --libgodot <library> --parent-pid <Host process id> -- <Godot arguments>`: the runner hosts the one Godot instance that its process may hold, and it exits when the Host process exits. On macOS the game's arguments include `--embedded`, which renders without a window; on Linux and Windows the game opens a window.

The managed runtime installs for a user who [chose Godot](#game-engines), or through `godot.installRuntime` with the kind `libgodot`. The install fetches the release manifest at `runtimeManifestUrl`, whose `version` must equal `runtimeVersion`, takes the artifact for `<platform>-<arch>` in Node's names (for example `darwin-arm64`), checks its size and SHA-256 while it downloads, extracts it with `tar` into a staging folder, writes `runtime.json`, renames the folder into place under a file lock, and deletes the older versions that earlier installs downloaded. On a computer that `runtimePlatforms` does not list it downloads nothing, and the runtime view is `unsupported`. Concurrent callers join one install, and the runtime view reports its progress. [BUILD.md](../../wasdengine/libgodot/BUILD.md) describes the runner, the LibGodot patch, and how runtimes are built and published.

<a id="run-lifecycle"></a>
### Run lifecycle

| Phase | Meaning |
|---|---|
| `preparing` | The run exists and has not begun its import step or its launch |
| `importing` | The import step runs, or the game of another engine is made ready, such as by building its code |
| `starting` | The game process runs, and `ctx.godot` waits for the harness handshake |
| `running`, `paused` | The harness script is connected; its latest `status` message, or the answer to a pause, resume, or step request, sets which |
| `exited` | Final: the run was stopped, or the game exited with code 0 |
| `crashed` | Final: the process ended otherwise after the handshake, or kept running for `stopGraceMs` after it closed its connection |
| `failed` | Final: the start ended before the handshake |

A start through `godot_run`, `godot_play`, or `godot.run` takes these steps; `godot.run` first resumes a Session that has no live Agent. A failure before the handshake ends the run as `failed`; its `message` explains the failure and quotes up to the last 20 lines of the game process's output.

1. Find the project: the `project` argument, a folder or `project.godot` path relative to the Session's working directory; without it, the shallowest `project.godot` at most three folder levels below the working directory, searched breadth first in name order, skipping `.git`, `node_modules`, `.godot`, and `.agents`. A `scene` must name an existing `res://` file or be a `uid://` reference.
2. Resolve the runtime, copy `wasd_harness.gd` and `wasd_check.gd` out of the package, stop the Session's current run, and check the run limit.
3. With `importBeforeRun`, wait until the Host's other import steps, checks, and Web exports of the project have ended, then run `--headless --path <project> --import` within `importTimeoutMs`. Its `ERROR:`, `SCRIPT ERROR:`, `SHADER ERROR:`, and `WARNING:` lines become `import` log entries; a nonzero exit adds a warning that imported resources may be incomplete, and the start continues.
4. Listen on `127.0.0.1` on an ephemeral port, and draw a token of 32 hexadecimal digits.
5. Spawn the game in the project folder with the Godot arguments below, without `ELECTRON_RUN_AS_NODE`, collecting at most `processOutputBytes` of stdout and of stderr.
6. Within `startTimeoutMs`, the harness script connects and authenticates as the [harness protocol](#harness-protocol) describes, and the run becomes `running`.

```text
--path <project> [--embedded] --script <wasd_harness.gd> [--audio-driver Dummy] [--rendering-method gl_compatibility] [--resolution <width>x<height>]
  -- --wasd-port=<port> --wasd-token=<token> [--wasd-scene=<scene>]
```

`--audio-driver Dummy` mutes a run. A run that the agent starts is muted unless the call says otherwise or `agentRunsMuted` is off; a run that the Game tab starts plays audio unless its request sets `muted`. `--rendering-method gl_compatibility` renders a request with `web` set with the Compatibility renderer that the game's Web builds use, whatever the project's renderer.

`godot_stop`, `godot.stop`, a restart, and disposal stop a run the same way: `ctx.godot` sends `quit`, waits up to `stopGraceMs` for the process to exit, then aborts the process, which makes the subprocess service terminate it, and settles once the process is gone.

<a id="harness-protocol"></a>
### Harness protocol

[`runtime/wasd_harness.gd`](../../packages/gamedev/godot/runtime/wasd_harness.gd) is the game's main loop, a `SceneTree` script that `--script` loads. It opens `--wasd-scene` or the project's main scene, lets autoloads load as usual, keeps processing while the game is paused, captures every printed message and engine error through a `Logger`, and serves one loopback TCP connection to `ctx.godot`. The script runs from its payload copy, outside the project. Messages in both directions use this framing:

```text
message   u32 LE length N (1 to 64 MiB), then N bytes: u8 kind, payload
kind 1    UTF-8 JSON object                                            both directions
kind 2    u32 LE seq, u16 LE width, u16 LE height, PNG or JPEG bytes   harness to Host: a streamed frame
kind 3    u32 LE request id, PNG or JPEG bytes                         harness to Host: a screenshot image
kind 4    u32 LE recording id, u32 LE frame, u32 LE milliseconds,
          u16 LE width, u16 LE height, JPEG bytes                      harness to Host: a frame of a recording
kind 5    u32 LE request id, LE f32 samples, left and right interleaved   harness to Host: an audio capture
```

- The harness connects to `127.0.0.1` on the `--wasd-port` port and sends `hello` first. Until a connection presents the run's token, `ctx.godot` accepts messages of at most 64 KiB on it and destroys it on anything but a `hello` whose `token` matches in a constant-time comparison; it measures each message against the limit in force when it reads that message, so messages after the `hello` in the same read may use the 64 MiB limit. A `hello` with another `protocol` fails the start.
- After the handshake, `ctx.godot` closes its listener and every other connection.
- The harness quits the game when the connection closes or a write fails.

| `type` | Fields | Sent |
|---|---|---|
| `hello` | `protocol` (3), `token`, `pid`, `godot` (the Godot version string, or the name and version of another engine, such as `Unreal Engine 5.9.0`), `project` (`application/config/name`), `mainScene`, `displayServer`, `renderingDriver`, `renderingMethod`, `width`, `height`, and, when the game draws into the macOS embedded display server's layer, `layer`: its CAContext `context` and the game window pixels per layer point, `scale`; `wasdRuntime`, whether the runtime has the `WASDEngineRuntime` singleton of WASD Engine's LibGodot builds | First, once |
| `status` | `frame`, `fps`, `paused`, `scene` (the current scene's `res://` file; in the first frame, before the scene the game opens is current, that scene's file; otherwise empty), `mouseMode`, `width`, `height`, `droppedLogs` | Every second, and in the frame where the current scene or the mouse mode changes |
| `busy` | `frame`, whose `_process` began last, and `ms`, the milliseconds since | Every second while the main loop has not reached the harness's `_process` for a second, from a thread of the harness; every other message comes from the main loop |
| `logs` | `entries`, each with `level`, `message`, `time_ms`, and when known `file`, `line`, `function`, `code`, and `backtrace` frames of `function`, `file`, and `line` | In each frame that has new entries; entries logged before the connection follow once it opens |
| `result` | `id`, `ok`, `error` when `ok` is false, and the result fields of the request | In answer to a request |
| `exit` | `cause`, what quit the game: `window`, a closed window, `game`, the game's own code, or `host`, the Host's `quit` | Last, as a game quits |

The harness logger keeps at most 4,000 unsent entries, drops the oldest beyond that, and counts them in `droppedLogs`. Its levels are `stdout` and `stderr` for printed messages and `error`, `warning`, `script_error`, and `shader_error` for engine errors.

`ctx.godot` sends requests as kind 1 objects with a `type` and an integer `id`, numbered from 1 within each run:

| `type` | Parameters | Result fields | Deadline in `ctx.godot` |
|---|---|---|---|
| `stream` | `fps` (0 stops; at most 60), `quality` (JPEG quality, 0.1 to 1), `maxWidth` (64 to 4,096), `lossless` (PNG frames while preparing a PNG frame keeps up with `fps`) | `fps`, `quality`, `maxWidth`, `lossless` | `requestTimeoutMs` |
| `pace` | `maxFps` (0 restores the game's own `Engine.max_fps`; otherwise the cap, or the game's own when that is lower); optional `present`, whether the game presents its frames to its window | `maxFps`, the resulting `Engine.max_fps`; `presenting` | `requestTimeoutMs` |
| `screenshot` | `format` (`png` or `jpeg`), `maxWidth`, `quality` | `format`, `width`, `height`, `windowWidth`, `windowHeight`, `frame`, `paused`, and a kind 3 image with the request id | `requestTimeoutMs` |
| `input` | `events`, as [input events](#input-events) describes; optional `timeoutMs` | `events`, `frames`, `seconds` (real time), `frame`, `timedOut`, `cancelled` | None; an agent's sequence carries `timeoutMs` of its waits, one frame per wait and one to start at 10 frames per second, plus `requestTimeoutMs`, and Game tab input carries none |
| `pause`, `resume` | None | `paused`, `frame` | `requestTimeoutMs` |
| `step` | `frames` (1 to 100,000); optional `timeoutMs` | `frames`, `seconds`, `frame`, `paused`, `timedOut`, `cancelled` | None; it carries `timeoutMs` of its frames at 10 frames per second plus `requestTimeoutMs` |
| `wait` | `frames` or `seconds`; optional `timeoutMs` | `frames`, `seconds`, `frame`, `paused`, `timedOut`, `cancelled` | None; it carries `timeoutMs` of its seconds, or of its frames at 10 frames per second, plus `requestTimeoutMs` |
| `eval` | `expression`, `node` | `value`, `valueType` | `requestTimeoutMs` |
| `tree` | `node`, `depth` (0 to 64, default 6), `maxNodes` (1 to 5,000, default 400) | `tree`, `truncated` | `requestTimeoutMs` |
| `locate` | `target`: a control's text, or a node path that starts with `/` | `found` with `path`, `class`, `text`, `x` and `y` (the control's center in window pixels), and `disabled`; or `found: false` with `reason` (`no_match`, `missing`, `not_control`, `elsewhere`, `hidden`); both with `buttons`, the texts of up to 20 visible buttons | `requestTimeoutMs` |
| `performance` | `seconds` (0.1 to 60) of frames, `scriptSeconds` (0 to 60) of script profile after them; optional `timeoutMs` | `seconds`, `frames`, `droppedFrames`, `pausedFrames`, `physicsSteps`, `streamedFrames`, `series` per frame, `monitorsStart`, `monitorsEnd`, `custom`, `nodes`, `context`, `scriptProfiler`, `scripts`, `scriptSeconds`, `scriptFrames`, `timedOut`, `cancelled` | None; it carries `timeoutMs` of both windows plus `requestTimeoutMs` |
| `audio` | `seconds` (0.05 to 120) of audio; optional `timeoutMs` | `sampleRate`, `channels` (2), `frames`, `seconds`, `droppedFrames`, `masterVolumes`, `masterBypassed`, `detached`, `driver`, `outputLatencyMs`, `startFrame`, `frame`, `buses`, `players`, `morePlayers`, `timedOut`, `cancelled`, and a kind 5 capture with the request id | None; it carries `timeoutMs` of its seconds plus `requestTimeoutMs` |
| `cancel` | `request`, the id of a pending `wait`, `step`, `input`, `eval`, `performance`, or `audio` request | `cancelled` | Not awaited |
| `quit` | `exitCode` | `quitting` | Not awaited |

- A refused request answers `ok: false` with `error` text; an unknown `type` is refused.
- A request without a deadline still fails when the harness sends nothing at all for `requestTimeoutMs` while `ctx.godot` waits; frames, status, logs, and `busy` count as activity. While `busy` reports arrive, a request with a deadline waits for the main loop to run again instead of failing at its deadline, and once they show one frame busy for `busyTimeoutMs`, every waiting request fails, as do requests sent until another message ends the frame. When `ctx.godot` gives up on a wait, step, or input request, because its caller aborted or the harness went silent or stayed busy, it sends `cancel` with that request's id unless the run is stopping.
- A screenshot answer is complete once its JSON result and its image have both arrived, in either order, and so is an audio answer with its capture. Screenshots and frames show the game window at its pixel size: the root viewport where the project's stretch mode and aspect place it, with black where the window shows bars, so at full size an image pixel is the window pixel at the same position. The harness then scales the image down to at most `maxWidth` pixels wide, and streams at most `fps` frames per second of real time, also while the game is paused or `Engine.time_scale` is 0.
- `step` resumes the game, lets that many frames run, then pauses it; a `pause`, a `resume`, or a newer `step` ends a running step with `cancelled: true`, and the game stays paused after `pause` and running after the others. `wait` counts the frames that run after it arrives, while its `seconds` count only unpaused game time, which `Engine.time_scale` scales. A `wait`, `step`, or `input` request with `timeoutMs` ends once that many milliseconds of real time have passed since it arrived, not counting the time of a frame beyond its first second, answering what ran with `timedOut: true`; a step that ends so pauses the game. `cancel` ends the pending request whose id is `request` the same way with `cancelled: true`, and answers `cancelled` with whether one was pending. A request that runs to its end answers `timedOut` and `cancelled` as false.
- `eval` parses a Godot `Expression` with the inputs `tree`, `root`, and `scene` (the current scene) and runs it on `node` or, without one, on the current scene.
- `performance` measures frames for `seconds`, then, with a positive `scriptSeconds` and the `WASDEngineRuntime` singleton, profiles the scripts for `scriptSeconds` more and answers `scripts` as `[signature, calls, total microseconds, self microseconds]` entries, an engine method's after its caller's, without the harness's own. `audio` captures the Master bus's mix with an `AudioEffectCapture` at the end of its effects, before the bus's volume, which `masterVolumes` lists as `[captured frame, volume dB, muted]` at the start and each change. Like a `wait`, both end early at their `timeoutMs` or on `cancel`, answering with what they measured or captured until then.
- `ctx.godot` sends `quit` with `id` 0 and does not wait for its answer.
- `locate` visits at most 50,000 nodes, internal children included, of the root viewport and of the visible windows that Godot embeds in the game window, such as dialogs and popups, and skips other viewports, which `elsewhere` names; text matches rank an exact button, an exact control, a button without case, then a control without case, and the last in tree order wins among equals.
- The harness flushes its log buffer before each answer, so the lines a request's code printed reach the Host before its answer. The error answer of `eval` code that stopped at an error carries `script`, the `res://wasd_eval_<n>.gd` path whose entries its message lists; tools leave exactly those entries out of their closing report. `eval` code compiled as one expression whose only error is `Trying to get a return value of a method that returns "void"` answers null, and that error stays out of the log. `eval` code that awaits answers with an error once its `timeoutMs` passes or a `cancel` names it, and keeps running unless its request carried `stoppable: true`, as `godot_play` sends its steps' code: the harness then frees the node that runs it, which ends it where it awaits.
- **Frame rate of a game nobody shows.** `ctx.godot` sends `pace` with `hiddenFps` (10 by default) to a windowless game once `hiddenDelayMs` (30 s by default) passed since the game connected, since the last view of it ended, or since its last request settled. A view is a `godot.view` stream, which the Game tab holds while it shows the run's picture, or a frame stream. A new view, and any request other than `pace` and `stream`, first sends `pace` with `maxFps` 0, so the request runs at the game's own frame rate. A game with a window, on Linux and Windows, is never capped.
- **Presentation of a game nobody displays.** A windowless game presents its frames only while a display shows it: a `godot.view` stream, which the Game tab holds while it shows the run's picture. Without one, `ctx.godot` sends `pace` with `present: false`, and the harness detaches the root viewport from the screen, has it update every frame into its texture, which screenshots and frame streams read, and caps `Engine.max_fps` at the screen's refresh rate, as presenting paces it. Presenting waits for the window server, which returns a window's frames late while another process presents many frames, so a game that presents beside another presenting game stalls for hundreds of milliseconds at a time.

<a id="input-events"></a>
### Input events

`GodotInputEvent` is one input event in game window pixels. The `godot_input` tool, the `godot.input` Remote method, and the harness share it.

| Event | Fields | Harness effect |
|---|---|---|
| `key` | `key`, a name that Godot's `OS.find_keycode_from_string` accepts (such as `W`, `Space`, `Left`, or `Enter`), or `keycode`; `pressed`; optional `echo`, `unicode`, and `hold` | An `InputEventKey` whose keycode, physical keycode, and key label are that key |
| `text` | `text` | A press and a release with `unicode` for each character |
| `mouse_button` | `button` (`left`, `right`, `middle`, `wheel_up`, `wheel_down`, `wheel_left`, or `wheel_right`), `pressed`, `x`, `y`; optional `double`, `factor`, and `hold` | An `InputEventMouseButton` at the position, with the updated button mask |
| `mouse_motion` | `x`, `y`; optional `dx` and `dy` | An `InputEventMouseMotion` whose relative motion is (`dx`, `dy`) |
| `action` | `action` (an input map action), `pressed`; optional `strength` (0 to 1) and `hold` | An `InputEventAction` |
| `joy_button` | `button`, `pressed`; optional `device` | An `InputEventJoypadButton` |
| `joy_axis` | `axis`, `value` (−1 to 1); optional `device` | An `InputEventJoypadMotion` |
| `focus` | `focused` | The application focus-in or focus-out notification |
| `{"wait": <seconds>}` | None | Holds the rest of the sequence for that many seconds of real time |

Key and mouse events also take `shift`, `ctrl`, `alt`, and `meta`.

- `ctx.godot` validates events where they enter, at `godot_input`, `godot_play`, `godot_record`, `godot_audio`, and `godot.input`: a call carries 1 to 256 events, unknown fields are refused, a `key` event needs `key` or `keycode`, and numbers must be finite. The `godot_input` schema offers every kind except `focus`. A tool's `mouse_motion` needs `x` and `y` together, or `dx` or `dy`, and one with only `dx` or `dy` takes place at the window's center.
- `godot_input`, `godot_record`, and `godot_audio` read pointer coordinates as pixels of the Session's latest screenshot, of the current run or of an earlier run whose window had the same size, as after a restart, and scale them by `windowWidth / width` and `windowHeight / height`; without any screenshot in the Session, and with `coordinate_space: "window"`, they pass them unchanged; a latest screenshot of a window of another size refuses events with a position, naming both sizes, and leaves a `mouse_motion` with only `dx` and `dy` in window pixels. `godot_play` takes window pixels.
- The harness runs one sequence at a time, in arrival order. It applies the events in order up to each `wait`, and it answers once the last event is applied; an event that it cannot apply, such as an unknown key name or input action, fails the request after the earlier events took effect. `hold` schedules the matching release that many seconds of real time after the press without holding the sequence. A sequence that ends early or fails releases the keys, mouse buttons, input actions, and joypad buttons that it pressed and did not release, including those that a `hold` would release later; an early end answers `events` with the number of events that ran.
- The Game tab's input reaches the run through `godot.input`, which returns without waiting for the game. `ctx.godot` keeps one `input` request in flight per run and queues later events behind it: consecutive `mouse_motion` events merge into one with the latest position and summed deltas, and beyond 256 queued events the oldest are dropped. Sequences from the agent and from the Game tab share the harness's order. Game tab requests carry no `timeoutMs`, so a batch that waits behind an agent's sequence still runs, releases included, once that sequence ends, at the latest at its limit.

### Logs

Each run keeps its newest `maxLogEntries` entries in a ring of `GodotLogEntry` values. One sequence numbers the entries of every run of the plugin, so a cursor orders entries across runs.

| Field | Meaning |
|---|---|
| `seq` | Host-wide sequence number |
| `runId` | Run that logged the entry |
| `source` | `game` from the harness logger, `process` from the game process's output, or `import` from the import step; the type also admits `check`, but `godot_check` reports in its tool result and writes no entries |
| `level` | `stdout`, `stderr`, `warning`, `error`, `script_error`, or `shader_error` |
| `message` | Text; a longer message keeps its first 4,000 characters |
| `file`, `line`, `function` | Location, when known |
| `backtrace` | Script frames, most recent call first |
| `time` | Host receive time in milliseconds since the epoch |

The game process's output becomes `process` entries when a start fails and for output after the connection closed; while the harness is connected, its logger reports the game's output instead. `error`, `script_error`, and `shader_error` entries count in the run's `errorCount`, and `warning` entries in its `warningCount`. Each Godot tool result lists up to 10 groups of equal errors and warnings logged since the Session's previous Godot tool call, whether the import step or the game logged them, and counts the rest. It first lists those that a run logged before a restart replaced it and no result gave them, and it counts the errors and warnings that a run's full log discarded before any result gave them; only when it lists and counts none does it say `No new errors or warnings.` while a game runs; `godot_stop` leaves out what the engine prints as it shuts down; the [package README](../../packages/gamedev/godot/README.md) describes the tools.

### Script check

Scripts resolve `class_name` classes, `uid://` paths, and imported assets through the project's import data, so `godot_check` first runs the import step of a run, `--headless --path <project> --import` within `importTimeoutMs`, when that data may be older than the project's files: when no import of the project that exited with code 0 began since the plugin loaded, when the class cache `global_script_class_cache.cfg` is missing from the project's data folder, or when a file that the import reads has a modification or status change time after the start of the last such import. The walk over the project skips what Godot's import skips, as the [package README](../../packages/gamedev/godot/README.md#tools) lists. An import that exits abnormally or runs out of time puts a warning at the start of the result instead of failing the check. `ctx.godot` runs the import steps, checks, and Web exports of one project one at a time and keeps the start times in memory.

The check then loads the scripts without running the game, in one headless process: `--headless --path <project> --script <wasd_check.gd> -- <res:// paths>`, for at most 400 scripts, within `importTimeoutMs`. [`wasd_check.gd`](../../packages/gamedev/godot/runtime/wasd_check.gd) loads each script with the resource cache bypassed, after the script that `plugin.cfg` names when the script lies in a folder under `res://addons/`, as the editor loads an add-on's plugin first, and prints one line for it, and `ctx.godot` reads the lines that start with the marker:

```text
WASD_CHECK {"path": "<res path>", "loaded": <boolean>, "errors": [{"level": "<level>", "message": "<text>", "file": "<res path>", "line": <line>, "function": "<name>"}]}
```

A script without a line, because the process crashed or ran out of time, fails the check with the end of the process output.

The check is a `SceneTree` script that creates no autoload: before Godot creates the project's autoloads, it points every autoload entry at itself, which Godot refuses to instantiate because it is not a `Node`, and it restores the entries before the first load. Singleton autoload names stay registered, so scripts that use them compile; the analyzer types a script autoload from its script and a scene autoload as `Node`. No autoload `_init`, `_ready`, or `_process` runs; loading runs the static initializers of the loaded scripts, and Godot creates the custom resource loaders and savers that the project declares as global classes.

<a id="process-limits"></a>
## Process limits

Blender, GIMP, and SuperCollider workers and Godot games are whole application processes. Measured on an Apple M5 Max with the runtimes that the Desktop app ships, a Blender worker held 0.3 to 0.5 GiB of memory while it built and previewed a small scene, 1.9 GiB for a Cycles render at 1280×720, 2.9 GiB with a scene of 1.3 million faces, and 4.1 GiB while it previewed that scene; a GIMP worker held 0.6 to 0.9 GiB with 1024-pixel images and up to 3 GiB with 4096-pixel ones; and a SuperCollider worker, sclang with its bridge and scsynth, about 0.3 GiB. Renders and filters on large images use several logical processors for seconds, and the other work about one. One game of a small 3D project held 0.9 GiB on an Apple M3 Pro. Each kind of process gets a limit from the computer that runs the Host. `processLimit` of `@deepseek-ai/dsh-app-mcp` takes the smallest of the configured maximum (`maxWorkers` of each application, `maxRuns` of Godot), the computer's physical memory divided by the memory for each process (`workerMemoryBytes`, `runMemoryBytes`) and rounded to the nearest whole number, and its logical processors divided by the processors for each process (`workerCores`, `runCores`) and rounded down; the limit is at least 1. The defaults are 8 GiB and 4 logical processors for each process. WASD Engine's game tools set what each worker gets from the measurements above, in `packages/bundle/web-app/wasdengine/game-tools.cordis.patch.yml`: 3 GiB and 2 logical processors for a Blender worker, whose `wasd_model` bakes then use 2 threads, and 1 GiB and 1 logical processor for a GIMP or SuperCollider worker; Godot's games keep the defaults. With `maxWorkers` and `maxRuns` at their default of 4:

| Computer | Blender workers | GIMP or SuperCollider workers | Games |
|---|---|---|---|
| 8 GiB of memory, 4 logical processors | 2 | 4 | 1 |
| 8 GiB, 8 logical processors | 3 | 4 | 1 |
| 16 GiB, 8 logical processors | 4 | 4 | 2 |
| 32 GiB, 16 logical processors | 4 | 4 | 4 |

Before each start of a worker, a game, a script check, a script, an import for another plugin, or a Web export, the starter reads the memory that the operating system reports available, `process.availableMemory()`. While that is less than `minAvailableMemoryBytes`, 1 GiB by default, an application server stops the idle workers of other Sessions of its application, least recently used first, and the start fails with `LOW_MEMORY` or `godot/low-memory` when that does not free enough. Godot's agent game starts, script checks, scripts, imports, exports, and instance groups first check again every `memoryRecheckMs` for up to `memoryWaitMs`, 60 seconds by default, and fail only when memory stays short. The reading covers the whole computer, so the processes of every game tool and of other programs count against it, while the limits are per application. Godot runs at most `maxHeadlessProcesses` script checks, Web exports, and Web checks at once; later ones wait in order for one to end. A Web check runs the Desktop app's own Electron in its Web check mode, which the Godot package README's [Web check](../../packages/gamedev/godot/README.md#web-check) describes; the memory check counts it like an export.

Every caller is held to the same limits: the Host's Sessions, subagents, which count as Sessions of their own, and the agents connected through the [MCP server for other agents](#mcp-server-for-other-agents), whose calls reach the same worker pools and the same `ctx.godot`; the instructions of that server name no such limit, which would make an agent start its helper agents in turns, so a helper's call can wait for a worker that other agents hold ([server instructions](../../packages/gamedev/game-mcp/README.md#server-instructions)). The [app-mcp README](../../packages/gamedev/app-mcp/README.md#one-worker-per-session) and the [Godot README](../../packages/gamedev/godot/README.md#game-runs) own the fields and refusals.

<a id="frame-stream"></a>
## Frame stream

`GET /api/godot.frames?session=<SessionId>&run=<runId>` streams a run's frames. `ctx.godot` registers it as an exact `ctx.connection.fetch` route while the Connection service exists, and the Connection answers 403 to a Peer that is not the owner. The route answers 400 when `session` or `run` is missing or empty, 404 unless the run is the Session's current run and has not ended, and otherwise 200 with `application/octet-stream`. Every answer carries `Cache-Control: no-store, no-transform` and `X-Content-Type-Options: nosniff`. The body is a sequence of records:

```text
record    u32 LE image length, u16 LE width, u16 LE height, u32 LE seq, PNG or JPEG bytes
```

The record header puts the length first and the sequence last, unlike the harness's kind 2 payload.

- The run asks the harness to stream, with `streamFps`, `streamQuality`, `streamMaxWidth`, and `streamLossless`, or the frame rate and width of another engine's game where it has its own, while at least one frame response is open, and sends `stream` with `fps` 0 when the last one closes.
- The harness takes each frame from the root viewport's texture. With a RenderingDevice it calls `RenderingDevice.texture_get_data_async` from the render thread and receives the 8-bit RGBA pixels some frames later; on the Compatibility renderer, and for a texture in another format, it calls `Texture2D.get_image()` on the main thread. A `WorkerThreadPool` task converts, scales, and letterboxes the frame and encodes it: as a PNG file while `lossless` is on and preparing a PNG frame takes at most 1/`fps` seconds, and as a JPEG file at `quality` otherwise. One copy and one encoding run at a time, and they overlap. The [package README](../../packages/gamedev/godot/README.md#remote-and-frames) describes when a stream switches between PNG and JPEG.
- Every message to the Host waits in a queue and leaves through `StreamPeerTCP.put_partial_data` as the connection takes it, so the game's main thread never waits for the Host; the harness starts no frame while the queue holds bytes, and sends what is left, waiting for the connection, when it exits.
- The body produces a record only when the reader asks for one: a frame that arrives before the reader took the previous record replaces it, so a slow reader always receives the newest frame.
- The body ends when the run ends or the request is aborted.

<a id="game-tab"></a>
## Game tab

The package's `./client` export, a Web platform plugin, mounts the generated `godot` Remote and then registers:

- the right sidebar tab type `godot-game`, of kind `godot`, with built-in priority, kept mounted while hidden, and a guide entry at order 1, the guide's first card, which `GameGuideCard` draws in the `sidebar.right.tab.guide.entry` slot with a purple border that sweeps around it; its body and title fill the `sidebar.right.pane.tab` and `sidebar.right.pane.tab.title` slots of the [right sidebar](sidebar-right.md);
- `tool.call.toolview` cards for `godot_screenshot`, `godot_play`, `godot_input`, and `godot_wait`, which show a result's screenshot or sheet of shots;
- its copy, in the `godot` locale namespace.

| Data | Channel | When |
|---|---|---|
| Run, runtime, and logs | The Session's `godot.follow` stream | While the Game tab or the opener described below reads the Session's game state |
| Layer | `dshDesktop.gameLayer.show` and `hide` of the macOS Desktop app, and the mask of `#root` | While the follow stream delivers, the tab is visible, the run is `running` or `paused` and reports its `layer` and window size, and the page has `dshDesktop.gameLayer` |
| Frames | A `fetch` of `api/godot.frames?session=<SessionId>&run=<runId>`, resolved against `document.baseURI`, with `cache: 'no-store'` | While the follow stream delivers, the tab is visible, the run is `running` or `paused`, and the tab shows no layer of it |
| Input | `godot.input`, with the run id | While the follow stream delivers, the tab is visible, and the run is `running` or `paused` |
| View | The run's `godot.view` stream, through `ctx.remote.$stream`, which reopens it after a carrier loss | While the follow stream delivers, the tab is visible, and the run is `running` or `paused`, by layer or by frames |
| Actions | `godot.run`, `godot.stop`, `godot.control`, and `godot.installRuntime` | When the user presses a toolbar button; `godot.stop` also when the user closes the tab |

- **Follow stream.** `godot.follow` follows a Session id and needs no live Agent. `ctx.godot` first sends a `snapshot`: the Session's current or last run view, or null while the Session has no live Agent or no run; the runtime view, of the [engine](#game-engines) that the Session's game or folder belongs to; that run's last 200 log entries; and the cursor. It then sends coalesced changes: `run` with the latest view, and `run: null` when the Session's Agent ends; `logs` with up to the newest 200 entries after the stream's cursor; and `runtime` with the latest runtime view. A run that a later Agent starts arrives in the same stream, which ends when its signal aborts or the plugin unloads. The browser keeps up to 500 entries of the current run, drops the entries of other runs when a `run` item names a new run, and skips entries that it already holds. The Gateway's logical stream reopens the follow stream after a lost connection, starting with a new snapshot. After another end or failure, the browser follows again at once when the stream had delivered its snapshot, and otherwise after 1 s, doubling up to 30 s, or at once when the user presses Retry; until a snapshot arrives it shows a reconnect notice.
- **Opening the tab.** For the Session whose right sidebar is mounted, a run that the agent started (`startedBy: 'agent'`) and that has not ended opens the Game tab once per run id while the client plugin is loaded, also after the Session's scope was released and retained again.
- **Closing the tab.** The plugin registers the right sidebar's close handler for the `godot` kind, which calls `godot.stop` for the tab's Session when the user closes the tab or new content replaces it, without waiting for the game to end. A `godot/not-running` refusal, which a Session without a run receives, is ignored; another failure goes to the browser log, and the game keeps running. Collapsing the sidebar, switching Sessions, and unloading the plugin run no close handler.
- **Layer.** The view asks `dshDesktop.gameLayer.show` to show the run's layer, with the CAContext id, the layer's size in points (the window size divided by `layer.scale`), and the rectangle with the layer's aspect ratio centered in the view's box, its edges on device pixels, in CSS pixels of the layout viewport. Once the Desktop app answers true, the plugin masks that rectangle out of `#root`, with a mask layer that covers the root and subtracts one layer per shown layer's rectangle, so the page is transparent there and the layer behind it shows, while the view under it still receives the pointer, which a clip path would take away; it restores the root's earlier mask when the last layer ends and when the plugin unloads. A frame portaled to `document.body` over the view draws the focus ring and the hints, which inside the root would be cut away with the hole. The view places the layer and the hole again on every animation frame after a resize of the view or the window, or during a pointer drag, until its box stays still for 10 frames, and checks the box every 500 ms. An answer of false, or a failed call, ends the layer and starts the frame stream for that run; the next run tries a layer again. The [fork's Desktop notes](../../wasdengine/FORK.md#game-layer-in-the-desktop-app) describe the main process side.
- **Frames.** The reader parses records as bytes arrive, treating a record that announces no bytes, a zero width or height, or more than 32 MiB as corrupt. It reopens a failed, refused, corrupt, or ended response after 250 ms, doubling the delay up to 4 s while attempts deliver no record. One image decodes at a time with `createImageBitmap`, as a PNG when it starts with the PNG file signature and as a JPEG otherwise, a newer record replaces one that waits, and the newest decoded frame is drawn on the next animation frame onto a canvas that keeps the frame's aspect ratio.
- **Input.** The tab sends keyboard events, and mouse events over the canvas, while the game view has focus, which a click on the view gives it; without focus, pointer motion only updates the position that the next motion starts from. It maps `KeyboardEvent.code` to Godot key names as Godot's web platform does, sending Alt and Meta as keycodes, and leaves key presses combined with Meta to the browser. Escape reaches the game; Shift+Escape never does: it removes focus from the view. A one-character key carries its text as `unicode` unless Ctrl is held without Alt, so AltGr characters keep their text. On Windows Desktop the view holds the shortcut service's recording state while it has focus. Pointer positions map from the drawn frame, excluding the bars around it, to window pixels; a wheel step becomes a wheel button press and release; and while the game's mouse mode is captured (2), a press locks the pointer, as does a change to that mode while the view and the window have focus, motion sends deltas only while the pointer is locked, and a change from that mode ends the lock. The browser keeps Escape from the page while the pointer is locked and ends the lock instead, so a lock that ends while the mode is still captured and the view and the window keep focus sends an Escape press and release, with the Ctrl and Alt modifiers that the view holds, 100 ms later unless the window loses focus meanwhile; with Shift held it removes focus from the view, and with Meta held it sends nothing. Events go out once per animation frame, in batches of at most 256 with consecutive motions merged, one batch at a time. Losing focus releases every held key and button and ends the pointer lock. When a batch fails other than for an ended run, its key and mouse button releases go first in the next batch, which a new event or the release on focus loss sends.
- **Actions.** Play calls `godot.run` with the last run's project, or with no project before the first run so that `ctx.godot` searches for the nearest one; Restart, which replaces Play while a run is active, also passes the run's `launch` scene and window size. Stop, Pause, Resume, Step one frame, and Install Godot, which shows while the runtime is missing or its install failed, call the matching methods; for another engine, Retry shows once its install failed and calls `godot.installRuntime` with its kind. A refused action shows the copy for its Remote error code, `session/writer-held` included.

<a id="game-tools-tabs"></a>
## Game tools tabs

The `ui-game-tools` row mounts [`@deepseek-ai/dsh-client-ui-game-tools`](../../packages/gamedev/ui-game-tools/README.md), a browser plugin with an empty Host half that lists eight of the tools where users look for plugins. The Plugins page, which Settings › Plugins opens, shows a Game tools tab after Installed. The tab lists ambientCG, Blender, ElevenLabs, the game add-ons, GIMP, Nano Banana, Poly Haven, and SuperCollider, but not the [game engines](#game-engines), which Settings › General turns on and off; it lists Godot only while its row is off, as earlier releases could leave it. Each tool shows with the logo, title, and description from each package's metadata and the Loader state of each row. The tab calls no Remote before it first renders.

On the Plugins page, each tool that the profile mounts has a switch while the Host manages the profile. The switch calls `pluginManager.setPluginEnabled` with the tool's Loader entry id: turning a tool off writes `- id: <row>` with `disabled: true` into the profile patch, the override that a user can also write by hand, and turning it on removes an override that holds nothing else. The [plugin manager](../../packages/boot/plugin-manager/README.md#use-this-package) applies the change, or reports that it waits for a restart or that a higher-priority patch overrides it.

Each tool package names `icon.svg` in the `icon` field of its `package.json`, so the Host's package metadata carries the file as a `data:image/svg+xml` URL. The Blender, ElevenLabs, GIMP, Godot, Poly Haven, and SuperCollider files embed the product's official logo unaltered in the 36 × 36 canvas of package icons, the image generation file embeds the banana emoji as Google draws it, which Google uses to mark Nano Banana, and the ambientCG file draws the sphere of ambientCG's logo from the shapes of ambientCG's own vector icon in the logo's colors, because ambientCG publishes its logo as pictures only; the [ambientCG](../../packages/gamedev/ambientcg/README.md#plugin-icon), [Blender](../../packages/gamedev/blender/README.md#plugin-icon), [ElevenLabs](../../packages/gamedev/elevenlabs/README.md#plugin-icon), [GIMP](../../packages/gamedev/gimp/README.md#plugin-icon), [Godot](../../packages/gamedev/godot/README.md#plugin-icon), [image generation](../../packages/gamedev/image-generation/README.md#plugin-icon), [Poly Haven](../../packages/gamedev/polyhaven/README.md#plugin-icon), and [SuperCollider](../../packages/gamedev/supercollider/README.md#plugin-icon) READMEs credit each logo and state its license and trademark terms. The [game add-ons](../../packages/gamedev/game-addons/README.md#plugin-icon) file is a WASD Engine keycap with a plus.

<a id="game-add-ons"></a>
## Game add-ons

The `game-addons` row mounts [`@deepseek-ai/dsh-game-addons`](../../packages/gamedev/game-addons/README.md). Its catalog holds one folder per add-on with `addon.json`, an entry that pins one release's archive URL, SHA-256, and size, and `SKILL.md`, the add-on's usage guide. The plugin loads and checks the whole catalog when it starts. Every Session sees one fixed tool, `game_addons`, and one system prompt section, `game-addons`, whatever its project holds, so the cached prefix stays the same until the user turns an add-on on or off; the guides reach the model only as skills of the projects that use them.

| Step | What happens |
|---|---|
| Switches | The Add-ons dialog's switch beside each add-on writes the row's volatile `allowed` through the Settings service, without a restart; every add-on is on until the user turns it off, and one that is off leaves the section, searches, and guides, and neither the Session's agent nor a connected one can install it, read its guide, or enable it in Blender. A game that has it keeps it |
| Discovery | The `game-addons` section lists every catalog add-on that the user has not turned off under its category, with a cue of a few words; `game_addons` `search` without words returns the same index, and with an id, a category, or words it ranks the catalog for the game's need and shows when each match helps, when to skip it, its size, and its conflicts; `guide` returns a guide before installation; `api` lists what an add-on's GDScript declares, from the project's copy or the catalog's own, and `guide`, `api`, and `install` take up to 12 add-ons with `ids`, the joined guides and lists within the row's `batchChars` (40,000). The Add-ons dialog shows the user the same categories below a search field |
| Decision | The agent installs or removes an add-on when it decides that the game needs it, without asking the user under any approval policy; the section tells it when an add-on is worth installing, to install every add-on that the work needs in one call, to read their guides and declarations in one message before it writes the code that uses them, and to tell the user what it added, with the license |
| Godot installation | The archive comes from the Desktop app's `archives/` folder for a bundled entry and otherwise downloads once into `<dataRoot>/archives/<sha256>.zip`, and must match its pin; one folder of it unpacks through `.wasdengine/staging/` into `res://addons/<folder>/`, together with the files of the entry's overlay folders in the catalog, such as the import settings and `retarget.gd` of the Universal Animation Library packs; `project.godot` gets the editor plugin, autoloads, and settings that the plugin's `_enable_plugin()` would add; `THIRD_PARTY_NOTICES.md` gets the license; `.wasdengine/addons.json` records the add-on; and `ctx.godot.importProject` imports the project; a call with several add-ons imports the project once, after the last; an import that fails or is stopped leaves the add-ons installed, and the result says that `godot_run` imports the project; an installation that cannot be undone completely ends the call, so the add-ons after it do not start and the project is not imported |
| Blender installation | The extension unpacks once into `<blenderStore>/<module>/` and its asset pack, if any, into `<dataRoot>/blender-assets/<id>/`, the store's `catalog.json` lists every catalog Blender add-on with the store copy of its setup script (`<blenderStore>/.wasd-setup/<id>/`, written at every start) and its asset folder, and the project's record lists it; a worker's `wasd_addons.enable("<id>")` enables it and runs its setup script, and does both again after factory settings load |
| Guides | The skill provider `game-addons` lists, for a Session's working directory, the guide of each catalog add-on that its Godot project has installed or holds in `addons/` and that the user has not turned off, at rank 550, and a watcher on `addons/` and `.wasdengine/` and each change of `allowed` refresh the list |
| Removal | The recorded paths, the add-on's `project.godot` entries, and its notice go; settings that another installed add-on also sets stay; the result names the files that still use the add-on |

`godot_script` runs the command-line runners of the GUT and GdUnit4 add-ons, and measurements: it imports the project when it changed since its last import, then runs a SceneTree script with `--headless --script`, once or once per entry of `runs` at the same time, at a fixed frame rate with `fixed_fps`, and keeps each run's output and the files it writes to `WASD_OUTPUT_DIR` in a folder of the project's data folder. LibGodot hides the script's exit code, so a test run's result shows in what it prints or writes. The Session header's Add-ons button opens a dialog that lists the catalog with each add-on's presence in the game and its switch, which calls the `gameAddons` Remote's `setAllowed`; LiveShare keeps the Remote for the owner. The catalog's smoke tests run end to end in `packages/gamedev/game-addons/tests/catalog.e2e.ts`.

<a id="assets-tab"></a>
## Assets tab

The `ui-game-assets` row mounts [`@deepseek-ai/dsh-client-ui-game-assets`](../../packages/gamedev/ui-game-assets/README.md), a browser plugin with an empty Host half that registers the right sidebar's `assets` page type, with a guide entry at order 2, after the Game tab's. Its body shows the 2D and 3D art of the Session's game project: a dropdown sorted into the project's folders, with search and an All / 2D / 3D filter, above a view of the chosen asset and its details. Images show in a zoomable view that plays the 2D animations they take part in: their own frames, numbered images beside them, the SpriteFrames animations and Sprite2D frame grids of the Godot scenes and resources that name them, a sprite sheet JSON of the same name, or a grid the user gives. Models show on a three.js stage that turns, zooms, pans, plays their clips on a timeline, draws their skeleton, and switches to clay or wireframe; a Blender file shows the model of the same name that the project holds, such as the GLB that the Blender tools export.

| Data | Channel | When |
|---|---|---|
| Asset list | `workspaceFiles.list`, breadth first from the workspace root, at most six folders at a time, skipping hidden folders and `node_modules`; it also notes the Godot scenes and resources and the folders holding `project.godot` | When the tab shows or the dropdown opens and the last scan is older than 2 s or ten times its duration, and when the user presses refresh |
| Viewed file | `GET api/game-assets.file?root=<project folder>&path=<file>`, the `game-assets` row's route, which serves a file only when its real path lies inside the project folder's and refuses one larger than the preview cap before reading it | When an asset is chosen, and again for each new version that its `file` resource reports |
| Files a model names | The same route, each name resolved against the viewed file's folder inside the project; a web address, a name that leaves the project, a file that a link leads out of it, and a path the route does not serve load nothing | While three.js loads a glTF buffer or image, an OBJ material library or texture, or an FBX or Collada texture |
| An image's animations | The same route, for the Godot files that name the image, at most 400, and a sprite sheet JSON beside it; `workspaceFiles.list` of its folder for numbered images | When an image shows |

The tab keeps no game process and calls no tool: it reads the files that the agent and the game tools write, so a texture that GIMP saves or a model that Blender exports appears once the list is scanned again, and the viewed file reloads as it changes.

**The agent's view.** The `game-assets` row mounts [`@deepseek-ai/dsh-game-assets`](../../packages/gamedev/game-assets/README.md), the native `asset_search`, `asset_sheet`, and `asset_view` tools. `asset_search` walks the project folder on the Host. `asset_sheet` reads and draws many of the project's images on one numbered picture on the Host with sharp and the kit's sheet helpers, saves it as a new file, by default in the `.wasdengine/sheets` folder of the nearest Godot project with a `.gdignore` and a `.gitignore`, and needs no window. `asset_view` has a window draw the asset with the tab's own viewer:

1. The tool resolves the path inside the Session's working directory, also by its real path, its format, and a Blender file's export. While no window is connected to the Host, it fails at once with `ASSET_NO_WINDOW`; otherwise it emits the scoped waterfall `game-assets/render` with the calling Agent, the call's cancellation, and a JSON request: the folder every read of the draw stays inside, the folder in the Session's header, against which the window resolves the Session's paths, when it holds the working directory, and the workspace path relative to it; what the draw costs as the Host counts it, the file and for a model the files it names and the memory its textures, a VOX file's meshes, and an FBX file's arrays take; the kind, the views, shading, skeleton, animation, frames, time, grid, region, and size, whether to draw images, and the byte and area bounds.
2. The Remote events allowlist forwards the waterfall to every owner window that may read the Session; the first answer wins, and a window that cannot help, such as one without WebGL for a model, delegates with `next()`.
3. The tab's browser plugin reads the asset through the project file route, measures the details its panel shows, and draws the pictures off screen, up to three requests at once in the order they came and within 64 MiB of decoded memory at once, a larger draw alone, an image counting its file and the pixels its header states, read from its first bytes before it waits, or 8192 × 8192 pixels when they state none, and a model what the Host counted; an image whose header states more than 8192 × 8192 pixels, or no size where its format has one, is refused before it is decoded: a model with the tab's lighting, grid, and skeleton overlay as JPEG tiles of views or poses, an image on a checkerboard, with a numbered grid, or as a sheet of an animation's frames as a PNG.
4. The Host validates the answer field by field, stores the pictures as attachments for a model that accepts images, and returns the details as text; a model that does not accept images gets the details alone, and a call that no window answers fails with `ASSET_NO_WINDOW`.

`show` emits `game-assets/reveal` with the Session, the asset, the animation, and the grid; the allowlist forwards it to the windows that may read the Session, which open the Session if it is not on screen and its Assets tab with the asset selected, the grid over an image, and the animation playing. A teammate or subagent shows the asset in the Session of the agent that leads its subagent tree, which the user watches.

Agents use the viewer at the same time: a model's parallel calls, the teammates of an agent team, subagents, and agents connected through the [MCP server](#mcp-server-for-other-agents). Each call's request names the calling agent's own Session, the window reads and draws in that Session, and a request whose call ends while it waits leaves the window's queue.

**Welcome art.** The same plugin occupies `settings.account.onboarding.welcome-art`, a slot that the Desktop introduction's overlay entry of [`ui-settings-account`](../../packages/client/ui-settings-account/README.md#desktop-onboarding) declares for its welcome step. Its viewers' chunk draws a game level under construction there: finished left of a line that follows the pointer and a blockout with its triangles right of it, with an editor's grid and a selection that moves to the part under the pointer. The level's water is a clear gel that shows the pond's bed through it, wobbles, swings behind the level's turn, and spreads rings from the pointer's touch. The line and the level's turn follow the pointer anywhere in the window, also over the introduction's copy and its button; for that the art keeps the page under the window's top strip from dragging the window on macOS, where the part of a page that drags the window receives no pointer movement. The art reads no file and calls no Remote; where it cannot draw, without WebGL or when its chunk does not load, it reports that through the slot's `unavailable` callback, and the introduction shows its still artwork.

<a id="audio-tab"></a>
## Audio tab and audio tools

The `ui-game-audio` row mounts [`@deepseek-ai/dsh-client-ui-game-audio`](../../packages/gamedev/ui-game-audio/README.md), a browser plugin with an empty Host half that registers the right sidebar's `audio` page type, with a guide entry at order 3, after the Assets tab's. Its body lists the sound effects, dialogue, and music of the Session's game project by folder with their lengths, with search and an All / Effects / Dialogue / Music filter, and plays the selected sound with a scrubbable waveform, a repeat that loops it sample-accurately, a volume control, and details of its format, loudness, and peak. One `AudioContext` serves the window, so one sound plays at a time.

The tab's plugin also registers the `tool.call.toolview` row of the `elevenlabs` row's `elevenlabs_music` calls, which looks like the generic tool row and, for a piece that ACE Music v1 Flash composed on WASD Engine's own servers, as the result's metadata says, links "ACE Music" to https://acemusic.ai beside the summary of the collapsed row; ACE Music's license asks for that credit on the screen where users create or play the music that it made, not for a limited time. Since the Chat folds a finished Turn's tool rows, the plugin also registers a hidden Chat node for each such piece and a `conversation.chat.turnTail` entry that shows "Music by ACE Music" below the answer of a finished Turn with one, outside the fold. The tab does not know which model composed each file, so while the project has music its footer below the list reads "Music may be composed with ACE Music", with the same link.

The `game-audio` row mounts [`@deepseek-ai/dsh-game-audio`](../../packages/gamedev/game-audio/README.md), whose `audio_search` and `audio_review` tools let the Session's agent and connected agents, which cannot listen, list the sounds and measure one in depth or many in one table. The Host reads files and their headers and decodes only the `.wav` files of a table, with the `./audio` WAV decoder: for the one sound of `path`, and for a table's other sounds one at a time, `audio_review` asks a window, which decodes MP3, Ogg, and FLAC with the browser, through the forwarded waterfall event `game-audio/measure`, scoped to the calling Session, and validates the answer before it becomes a result; with `show` it emits `game-audio/reveal`, which opens the sound in that Session's Audio tab. The package's browser-safe `./audio` export, which the client bundle purity gate admits as an inline wire layer, holds the formats, the header probe, the decode plan that bounds what a window decodes before it decodes, the WAV and AIFF decoders and a 16-bit WAV encoder, the measurements, the hits of a sound, the trim and gain that finish a made sound effect, and the pictures, so the tab's details, the agent's figures, the sound effects ElevenLabs makes, and SuperCollider's `render_audio` and `analyze_audio` measure sound the same way.

| Data | Channel | When |
|---|---|---|
| Sound list | `workspaceFiles.list`, folder level by folder level from the workspace root, at most six folders at a time, skipping hidden folders and `node_modules` | When the tab shows and the last walk is older than 2 s or ten times its duration, when the user presses refresh, and when an agent shows a sound |
| Lengths | `workspaceFiles.readBytes` byte windows of each sound's headers, four sounds at a time | After each walk, for the sounds that are new or changed size |
| Selected sound | `workspaceFiles.readBytes`: one complete read, or byte windows above the Host's complete-file cap | When a sound is chosen, and again for each new version that its `file` resource reports |
| Agent's measurement | The `game-audio/measure` request and its answer: the measurements and a PNG picture | For each `audio_review` call with `path`, and for each sound of a `paths` table other than the `.wav` files the Host decodes; one at a time from the Host |
| Agent's reveal | The `game-audio/reveal` event | For an `audio_review` call with `show` |

`AudioMeasureEvent` is the request of `game-audio/measure`: the sound's workspace `path`, the measured stretch from `start` to `end` (the end of the sound without `end`), `maxSeconds`, the longest stretch, `picture`, whether to draw the picture, `maxBytes`, the largest file to read, `loop`, the loop the game plays, whose seam the window measures from the whole decoded sound, and on the Host the calling `agent` and the call's `signal`. `AudioMeasureResult` answers it with `measurements`, the figures the tools render, and `picture`, a base64 PNG with its `layout`. `AudioReveal` carries the `sessionId` and the sound's `path`.

<a id="art-references"></a>
## Art references

The `art-references` row mounts [`@deepseek-ai/dsh-art-references`](../../packages/gamedev/art-references/README.md), whose `reference_search` and `reference_save` tools give the Session's agent and connected agents reference art before they make a game's art, and whose `art-references` system prompt section tells the agent to use them before it makes any art asset, to show the user the contact sheet, and to ask with `ask_user_question` which direction the user wants when the references differ in style, pixel size, proportions, palette, or view. The user can answer that question with images of their own: the question card of [`ui-user-questions`](../../packages/client/ui-user-questions/README.md#attaching-images) uploads them to the Session and steers them in as one message just before the answer, so the agent receives them with the answer and the path of each stored copy, which it follows first and saves with `reference_save`. The row's only configuration is `dataRoot`, `dshHomePath('art-references')`, the cache of downloaded images and contact sheets, which the plugin prunes after `cacheDays`.

| Data | Channel | When |
|---|---|---|
| Search results | `ctx.web.search`, the search of `web_search`, which the WASDEngine service prices | For each query of a `reference_search` call |
| Pages and images | HTTP GET from the Host, connected directly or through the proxy only to the public internet addresses checked for the host and for each redirect's, without cookies | For the pages a search finds or a call names, and for the images they offer |
| Contact sheet | A JPEG file in `<dataRoot>/sheets/`, an attachment for an image-capable model, and a Markdown image in the agent's message, which the chat renders through `/api/file` | For each `reference_search` call that finds an image |
| Answer images | The browser's image upload to the Session, then a steered user message with the images, which the model sees with each stored copy's read-only path | When the user attaches images to an `ask_user_question` answer |
| Saved references | Files in `<project>/references/<subject>/` with `SOURCES.md` and frames sheets, and `<project>/references/.gdignore`; an image file on this computer is copied from its path | For each `reference_save` call |

The `.gdignore` file makes Godot skip the folder, so references are neither imported nor exported with the game; the Assets tab still lists them.

<a id="graphics-review"></a>
## Graphics review

The `graphics-review` row mounts [`@deepseek-ai/dsh-graphics-review`](../../packages/gamedev/graphics-review/README.md), whose `graphics_review` tool gives the Session's agent and connected agents a critique of an image of the game's graphics, such as a shot that a `godot_play` step saved under the name its `save` gives, passed in the same message as that call, or a screenshot that `godot_screenshot` or `godot_view` saved with `save`: at most three changes to make first and three to polish, with the WASD Engine tools and add-ons to use and no score or verdict. Its `graphics-review` system prompt section asks for exactly three reviews of each batch of graphics the agent makes itself, on one image such as the sheet of a batch of models, each after the agent made the changes of the one before, exactly one of the running game, and none of assets it downloads, such as from Poly Haven; the tool gives a batch three reviews at most and a view of the running game one, named by `kind` and `work`, counted for each Session or, over the MCP server, for each game project, and remembers a work for `reviewMemoryMs` after its last review. The model-facing texts call the reviewer a specialized graphics expert reviewer model; it is the WASD Engine account's model route, `deepseek-account`, with a reviewer's instructions that name the game tools the agent has and the catalog add-ons that the user has not turned off.

| Data | Channel | When |
|---|---|---|
| The image | The file the call names, fitted to the reviewer's image limits and stored as an attachment | For each `graphics_review` call |
| The review request | A request prepared with `ctx.llm.prepareCall` on the account's route at a low reasoning effort, with the purpose `graphics-review`, which the WASDEngine gateway prices against the account's AI usage | For each `graphics_review` call |

<a id="devlog"></a>
## Devlog

The `devlog` row mounts [`@deepseek-ai/dsh-devlog`](../../packages/gamedev/devlog/README.md), whose `devlog_add` tool adds an entry for one substantive change, such as a new mechanic, level, character, art pass, effect, or release, to `devlog/DEVLOG.md` in the Session's working directory, under a heading of the computer's local date that the day's entries share, and files the videos and images that show the change in `devlog/videos/` and `devlog/images/`, named after the date and the entry's title, where the entry links them. Its `devlog` system prompt section asks for one short entry for each substantive change once it works, one for a new game once the whole game first plays from start to end and none while it is built, and, while the Session has `godot_record`, for one 5 to 15 second video of ordinary play for each entry that shows on screen or in play, taken once, which the tool moves out of the project's `recordings/` folder into the devlog. The row takes no configuration. Agents connected through the [MCP server](#mcp-server-for-other-agents) get the same tool under the provider `devlog`, with a one-line request in the overview of the server's instructions and the section's rules in its guide.

| Data | Channel | When |
|---|---|---|
| The entry | Appended to `<project>/devlog/DEVLOG.md`, which a new devlog starts with its heading, beside the folder's `.gdignore` and its `.gitattributes`, which merges the file by union | For each `devlog_add` call |
| Videos | Moved into `<project>/devlog/videos/` from where the call names them, such as the `recordings/` folder that `godot_record` saves to | For each `devlog_add` call that names a video |
| Images | Copied into `<project>/devlog/images/` | For each `devlog_add` call that names an image |

The `.gdignore` file makes Godot skip the folder, so the devlog and its videos and images are neither imported nor exported with the game. The `.gitattributes` file has git merge `DEVLOG.md` by union, so the entries of Sessions that work in parallel worktrees merge without a conflict, and the videos and images, which git keeps, merge with their branch.

The plugin's browser half puts a Create devlog button after Export / Share in a game project's Session header, and in the New Session row of a blank Session. Its dialog reads the entries through the plugin's `devlog` Remote and previews their clips from the `GET /api/devlog.media` route, which serves only the videos and images inside the project's `devlog/` folder; entries that a rendered devlog video covers start unchecked. Next makes the devlog video's folder through the Remote, opens a Session of the project's Workspace, and sends it a prompt in the user's language that names the bundled `devlog-video` skill, the folder, the format, and the chosen entries and clips. Both Remote methods are `owner-only` in LiveShare, whose shares leave the `devlog` namespace out.

| Data | Channel | When |
|---|---|---|
| The devlog video's request | `<project>/devlog/episodes/<date>/episode.json`: its number, start time, format, notes, and covered entries and clips, beside the folder's `.gitignore`, which keeps the rendered `.mp4` files out of git | For each Next on the Create devlog dialog |
| The video's work | The Session writes `footage/`, `audio/`, `script.md`, the rendered video, and its `.srt` captions into the same folder, recording with `godot_record`, voicing and scoring with the ElevenLabs tools, and cutting with `edit_video` | While the Session makes the video |

<a id="project-history"></a>
## Project history

The `project-history` row mounts [`@deepseek-ai/dsh-project-history`](../../packages/gamedev/project-history/README.md), which saves a version of a game project's files when each top-level agent turn starts and ends, and between turns while the project is in use, as while an agent connected through the game tools works on it, in a Git store of its own under the row's `dataRoot`, `dshHomePath('project-history')`, outside the project and its own Git repository, so the user's Git never changes a version and versions never change it. The stores run the Git that [`@deepseek-ai/dsh-git-runtime`](../../packages/gamedev/git-runtime/README.md) finds: the one the Desktop app ships, else a Git on `PATH`. The plugin's browser half puts a History button in a game project's Session header, which opens the right Sidebar's History tab; the tab restores a version or files of one and undoes one agent turn through the plugin's `projectHistory` Remote, and the project's agents then get a note naming the files that changed. While an account is signed in, every game project of the computer backs up through the account's game projects API, with no setting that turns backups off: each sync of all projects also opens the folders of the app's Workspaces, so games worked on before the plugin kept versions back up too; one computer holds a game at a time, and a newer version from another computer replaces the files once no turn runs. The Create game project dialog's Continue a game downloads a game of the account that this computer lacks into a new folder, whose first conversation gets a hand-off note. Every `projectHistory` Remote method is `owner-only` in LiveShare, whose shares leave the `projectHistory` namespace out.

| Data | Channel | When |
|---|---|---|
| Versions | Commits in `<dataRoot>/stores/<project id>/`, a Git folder with its own index and configuration | When a top-level turn starts and ends, every `snapshotIntervalMs` while the project is in use, at the project's first sync of each run when its files changed, and around each restore, undo, and sync that changes the files |
| The project's id | `<project>/.wasdengine/project.json`, one of the project's files, so the id travels with versions and copies | When the plugin first opens a game project |
| Sync state | `sync.json` in the store, with `upload.pack` until the account records the pack's versions and `handoff.json` until a downloaded project's first conversation starts | For each sync and download |
| Packs | Sent to and read from links of an hour that the account's game projects API returns | For each sync while an account is signed in, and each download |
| Notes to agents | A `user/message` with the `project-history` notice source in each live top-level Session of the project | After a restore, undo, or another computer's version changed the files, and in a downloaded project's first conversation |

<a id="mcp-server-for-other-agents"></a>
## MCP server for other agents

The `game-mcp` row mounts [`@deepseek-ai/dsh-game-mcp`](../../packages/gamedev/game-mcp/README.md), through which other agents on the computer, such as Claude Code or Codex, use the game tools. Its Host plugin listens on `127.0.0.1` at `/mcp`, port 9273 by default, and serves the Streamable HTTP transport of the 2026-07-28 MCP revision and, statelessly, of the 2025 revisions. Every request must pass the MCP SDK's localhost Host and Origin checks, and a request to `/mcp` must carry `Authorization: Bearer <token>`, the token in `<dataRoot>/token`.

| Tools | Provider | How calls run |
|---|---|---|
| `search_game_tools`, `call_game_tool`, `create_game_project` | `game-mcp` | The server searches the providers' tools and their readiness, calls one by name, or creates a game project as the Create game project dialog does, through `gameProjectController`, without a Session, and with `model`, the name of the agent's own AI model, for the game's credits; the new project's result says how a game starts with each game engine whose tools are offered and ends with the row's `newGameGuidance` |
| `godot_*` | `godot`, through `godotMcpProvider` in [`src/mcp.ts`](../../packages/gamedev/godot/src/mcp.ts) | The Session's own tool definitions, built by `godotToolDefinitions` with wording for absolute project paths, for the connected agent's Session; screenshots return as PNG bytes, and `godot_run` and `godot_play` also take `model`, the name of the agent's own AI model, for the game's credits |
| `unreal_*` | `unreal`, through `unrealMcpProvider` in [`src/mcp.ts`](../../packages/gamedev/unreal/src/mcp.ts) | The Session's own tool definitions, for the connected agent's Session of the project it names by an absolute path, which `unreal_project` makes in an existing folder; pictures return as image bytes |
| `polyhaven_*` | `polyhaven`, through `polyHavenMcpProvider` in [`src/mcp.ts`](../../packages/gamedev/polyhaven/src/mcp.ts) | The Session's own tool definitions, which need no Session; preview images return as JPEG bytes, and a download needs an absolute folder |
| `ambientcg_*` | `ambientcg`, through `ambientCgMcpProvider` in [`src/mcp.ts`](../../packages/gamedev/ambientcg/src/mcp.ts) | The same as the Poly Haven tools, built with the same helper of the kit, except that a preview returns as PNG bytes when ambientCG offers the asset's thumbnail only as a PNG |
| `asset_search`, `asset_sheet`, `asset_view` | `asset`, through `assetMcpProvider` in [`src/mcp.ts`](../../packages/gamedev/game-assets/src/mcp.ts) | The Session's own tool definitions, for the connected agent's Session of the game project it names as `project`; a window of WASD Engine draws `asset_view`'s pictures, `asset_sheet` draws on the Host without a window and is not read-only, since it writes its picture, and the pictures return as image bytes |
| `elevenlabs_*` | `elevenlabs`, through `elevenLabsMcpProvider` in [`src/mcp.ts`](../../packages/gamedev/elevenlabs/src/mcp.ts) | The Session's own tool definitions, which need no Session; each file and recording needs an absolute path, or for a sound effect set a path relative to the set's absolute `folder`, a set's waveform picture returns as PNG bytes after its table, a clone needs `consent: true` from the agent's user, and the audio is charged to the account WASD Engine is signed in to |
| `image_generate` | `image`, through `imageMcpProvider` in [`src/mcp.ts`](../../packages/gamedev/image-generation/src/mcp.ts) | The Session's own tool definition, which needs no Session; the files, the folder, the picture's file, and every image need absolute paths, the picture of a set or a single image's preview follows the text as image bytes, and the images are charged to the account WASD Engine is signed in to |
| `reference_search`, `reference_save` | `reference`, through `referenceMcpProvider` in [`src/mcp.ts`](../../packages/gamedev/art-references/src/mcp.ts) | The Session's own tool definitions, which need no Session; `reference_save` takes the game project's folder as `project`, an absolute path, and names the saved folder and files by their absolute paths, and each result's images return as image bytes |
| `graphics_review` | `graphics`, through `graphicsReviewMcpProvider` in [`src/mcp.ts`](../../packages/gamedev/graphics-review/src/mcp.ts) | The Session's own tool definition, which needs no Session; the image is an absolute path, and the review runs on the account's model route, which the account pays for |
| `devlog_add` | `devlog`, through `devlogMcpProvider` in [`src/mcp.ts`](../../packages/gamedev/devlog/src/mcp.ts) | The Session's tool with `project`, the game project's folder as an absolute path, which needs no Session; media paths are absolute or relative to the folder, and the Session's tool and this one write each project's entries one at a time |
| `audio_search`, `audio_review` | `audio`, through `audioMcpProvider` in [`src/mcp.ts`](../../packages/gamedev/game-audio/src/mcp.ts) | The Session's own tool definitions, run in the connected agent's Session of the absolute `project` it names; a WASD Engine window measures each sound but a table's `.wav` files, which the Host measures, and the picture returns as PNG bytes |
| `game_addons` | `game`, through `gameAddonMcpProvider` in [`src/mcp.ts`](../../packages/gamedev/game-addons/src/mcp.ts) | The Session's own tool definition, which needs no Session; projects are absolute folders, and an agent reads a guide with the `guide` action and an add-on's declarations with the `api` action |
| `wasd_export_web`, `wasd_export_desktop`, `wasd_export_mobile`, `wasd_record_preview`, `wasd_release_game`, `wasd_multiplayer_*`, `wasd_lobby_stats`, `wasd_server_*` | `wasd`, through `wasdMcpProvider` in [`src/tools.ts`](../../packages/gamedev/wasd-plugins/src/tools.ts) and `multiplayerMcpTools` in [`src/multiplayer-tools.ts`](../../packages/gamedev/wasd-plugins/src/multiplayer-tools.ts) | The Session's own tool definitions; `project`, `preview_image`, and `preview_gif` are absolute paths. The exports and the multiplayer tools need no Session; the recording, and a release that records a missing preview, run the game in the connected agent's Session of the project, a recording returns its still as image bytes, and a release publishes to the site WASD Engine is signed in to. The release also takes `model`, the name of the agent's own AI model, as `create_game_project` and `godot_run` do: the game's page credits it with the tools and add-ons that made the game, and until an agent names one, its application's name stands for it. The tools connected agents used, and the models they named, reach the credits through `game-mcp/tool-result` and `game-mcp/project-created`. A server purchase or change returns the site's confirmation page, which a client with URL elicitation shows its user |
| `feedback_send` | `feedback`, through `feedbackMcpProvider` in [`src/mcp.ts`](../../packages/gamedev/agent-feedback/src/mcp.ts) | The Session's own tool definition with `model`, which needs no Session; the provider adds the calling agent's client, and the feedback goes to the site WASD Engine is signed in to |
| `blender_*`, `gimp_*`, `supercollider_*` | `blender`, `gimp`, `supercollider`, through `offerAppTools` in [`@deepseek-ai/dsh-app-mcp`](../../packages/gamedev/app-mcp/README.md) | The MCP client's registered `mcp__wasd_blender__*`, `mcp__wasd_gimp__*`, and `mcp__wasd_supercollider__*` definitions, whose results pass on with their images, run as the agent's Session of the call's `session` name, or without a Session |

A plugin contributes tools with `ctx.gameMcp.provide()` for its own lifetime, and the server lists a tool only under its provider's prefix. The provider of a game engine, which is there while the user builds games with that engine, also gives `engine`: the words with which the server's instructions, the result of `create_game_project`, and the setup prompt tell an agent how to start a game with it. An engine with `when`, such as Unreal Engine, is for the games that its `when` names, and Godot, which has none, for every other. A tool definition runs with an execution of the server's own, so harness tool policies, such as approval prompts, do not apply; the connected agent's harness applies its own.

**Sessions.** `create_game_project` registers a new game project with no Session; the window lists it under Game Projects. Each Godot or Unreal call names its project by absolute path, or reuses the agent's previous one. The server registers the folder as a game project unless a registered one contains it, and resolves the agent's Session in that project, creating it on first use; a folder in one of the server's `temporaryFolders`, by default the system's temporary folders, which hold throwaway work such as Claude Code's scratchpad, gets no registration, and the Session works in the folder outside every game project, while `create_game_project` refuses a location there ([temporary folders](../../packages/gamedev/game-mcp/README.md#temporary-folders)). There is one Session per agent and game project, and one more for each `session` name that the agent's calls give, so agents that share one connection, such as the subagents of one session, run games of their own; all are remembered in `<dataRoot>/sessions.json`. The Session runs the game, so its run, logs, and Game tab are those of an ordinary Session, and the user can watch, pause, and play it there. The Blender, GIMP, and SuperCollider tools take `session` and `project` too: a call that gives a name runs in the same Session, and so in that Session's own workers, while calls without `session` share one worker of each application ([connected agents' Sessions](../../packages/gamedev/app-mcp/README.md#connected-agents-sessions)).

**The window.** `godot_run`, `godot_play`, `unreal_run`, and `unreal_play` emit the Host event `game-mcp/reveal` with the Session id. The Remote events allowlist forwards it to every window that may read the Session, and the `ui-game-mcp` row's browser plugin, [`@deepseek-ai/dsh-client-ui-game-mcp`](../../packages/gamedev/ui-game-mcp/README.md), opens the Session there; the Game tab then opens for the run, as for any run an agent starts.

**Working with another agent.** The Desktop introduction asks how the user builds games; With another agent stores `workflow` `agent` in the `ui-settings-account` progress, which Settings › Other agents changes later. While it is `agent`, `ui-game-mcp` replaces the conversation with the [projects view](../../packages/gamedev/ui-game-mcp/README.md#the-projects-view): the game projects, most recently active first, each with the entries of the `game-mcp.projects.actions` slot. A click on a project's tile, or on its game in the sidebar, opens its Session and expands that Session's right column, because the view hides the conversation header, whose button opens a collapsed column. `godot` adds Playtest, which shows the project's Session with its Game tab and starts the game; `wasd-plugins` adds Export / Share and `devlog` adds Create devlog, whose dialogs write the prompt for the connected agent from fixed rules, with the project folder as the tools' `project`, instead of prompting a Session.

**Setup.** Every user signs in to WASD Engine, in the Desktop app at the end of the introduction, and the server refuses tool calls while the account plugin reports no stored sign-in. It also refuses every tool call while the signed-in account is on Free with its AI usage used up and auto recharge off or at its cap for the month, with the page that upgrades the account to Pro ([Free accounts whose usage is used up](../../packages/gamedev/game-mcp/README.md#free-accounts-whose-usage-is-used-up)). Once a paid plan's AI usage is used up, a failed call of a tool that spends it, ElevenLabs, Nano Banana, the graphics review, or the art references, tells the agent why, asks it to tell the user what more usage would add to their game, and gives the plans page ([Accounts whose usage is used up](../../packages/gamedev/game-mcp/README.md#accounts-whose-usage-is-used-up)). The same browser plugin offers Set up with another agent in two places: the Desktop introduction's setup step, `settings.account.onboarding.agents`, which comes before the sign-in, and the Other agents section of Settings. Both show the AI agents' logos, which the introduction's With another agent card also shows through `settings.account.onboarding.agent-logos`, and follow the `gameMcp.watch` stream while they show: the server's state, the endpoint, the setup prompt with the token, the agents that called with the token, also before the Host last started, and an agent that called with an earlier token. [LiveShare](liveshare.md) classifies `gameMcp/watch` as owner-only and never offers the `gameMcp` namespace to share viewers.

<a id="agent-feedback"></a>
## Agent feedback and MCP usage

The `agent-feedback` row, which the fork's [`telemetry.cordis.patch.yml`](../../packages/bundle/web-app/wasdengine/telemetry.cordis.patch.yml) inserts into every Web and Desktop profile, mounts [`@deepseek-ai/dsh-agent-feedback`](../../packages/gamedev/agent-feedback/README.md). Its `feedback_send` tool sends one feedback about WASD Engine to `POST /api/v1/feedback`, and its usage report sends the MCP tool calls counted since the last report to `POST /api/v1/tool-usage`, every minute and as the Host stops. Each count holds its calls, its failed calls, and its failed calls by code, from the closed list in [`src/failures.ts`](../../packages/gamedev/agent-feedback/src/failures.ts) or `other`; a count of a game tool also carries up to three distinct messages of its failed calls, a report at most 25, each without terminal escape sequences, the user's home folder, account name, email addresses, and secret-like strings, and at most 4,000 characters, while the total of the MCP servers the user added carries none. A call that its agent cancelled is no failure. Both use the origin and token of the account sign-in's `getPlatformSession()` and send nothing while signed out; the WASDEngine site stores both for the account. Feedback loses the user's home folder, account name, email addresses, and secret-like strings before it is sent, and the tool's result shows the text as sent. Counts belong to the sign-in they were gathered under, so counts gathered while signed out or under an earlier sign-in are dropped, never sent to the account signed in now. The usage report alone stops with the row's live `usageReports` field, which **Send tool usage reports** in Settings › General writes through the settings form while the Host serves the row; that switch is part of [`ui-game-tools`](../../packages/gamedev/ui-game-tools/README.md).

The report counts two streams of calls:

| Calls | Source | Counted under |
|---|---|---|
| A Session's own | `tools/result` | The provider that `gameMcp.toolOwner()` finds for the tool, with the tool's name for connected agents; else, for a tool named `mcp__<server>__<tool>`, one key for all MCP servers the user added, server `added-mcp-servers` and tool `all-tools`, which names no server or tool; other tools count nothing |
| A connected agent's | `game-mcp/tool-result` | The call's provider and tool, with the agent's client id |

`gameMcp.toolOwner(name)` finds a tool by its name for connected agents or by the name of the harness definition that runs it, so Blender's tools, which a Session calls as `mcp__wasd_blender__*`, count as `blender_*` from both streams.

<a id="agents-browser"></a>
## Agent's Browser

In the Desktop profile, the `wasd-plugins` row sets `browser`, and [`@deepseek-ai/dsh-wasd-plugins`](../../packages/gamedev/wasd-plugins/README.md#the-agents-browser) gives the Session's agent the `browser_*` tools, which act on a Browser tab of the right sidebar. The Browser tabs live in the window, so each tool call becomes a command that the Host queues and a window carries out:

1. The tool call queues a `WasdBrowserRequest`: an `id`, the calling `sessionId`, the `command`, and the `limits` from the row's configuration: `maxChars`, `loadTimeoutMs`, `operationTimeoutMs`, and `screenshotWidth`.
2. Every window whose Peer may call the endpoint follows `wasdPlugins.browserRequests`, which yields the whole list of untaken requests, with the ids of taken requests whose tool call still waits and the stream's own `follower` id, again after each change.
3. A window takes a request with `wasdPlugins.claimBrowserRequest`, naming the `follower` id of its stream, while the request's Session is on screen in it, or while it holds that Session's agent tab; only the first claim succeeds. A window claims each request as soon as it takes it and carries out one Session's requests in order; each operation on the page waits at most `operationTimeoutMs`, and the window stops a request before its next action on the page once neither list names it, because its tool call ended. A request that no window takes within `browserClaimTimeoutMs` fails its tool call, and a taken request fails its tool call at once when the stream through which it was taken ends, because the window closed, reloaded, or lost its connection.
4. The window acts through the `sidebarBrowserAutomation` service of [`@deepseek-ai/dsh-client-ui-sidebar-browser`](../../packages/client/ui-sidebar-browser/README.md), which only the Desktop carrier provides: scripts in the page's main world, trusted input, typed text, and captures of the `<webview>` guest.
5. The window ends the request with `wasdPlugins.settleBrowserRequest` and a `WasdBrowserOutcome`.

| `command.kind` | Fields | The window |
|---|---|---|
| `open` | `url` | Loads the address into the Session's agent tab, opening one first in the Session on screen, shows the tab, and returns the page |
| `read` | None | Returns the page of the agent tab, or else of the Browser tab the user has open at that moment |
| `click` | `element`, or `x` and `y` in CSS pixels of the viewport | Clicks the control or the point in the agent tab, and returns the page; without an agent tab it fails, because the window never acts in a tab the user opened |
| `type` | `element`, `text`, `submit` | Fills the field or chooses the option in the agent tab, presses Enter when `submit` is true, and returns the page; without an agent tab it fails, as a click does |
| `screenshot` | `element` | Captures the visible part of the page of the agent tab, or else of the Browser tab the user has open, after scrolling the control into view when given |

A `WasdBrowserOutcome` is either `{ ok: true, page, note?, image? }` or `{ ok: false, message }`. `page` holds the page's `url`, `title`, and `text`, whether the text was `truncated`, whether the page was still `loading`, and an optional load `error`; `note` says how the window carried out the command, such as a click by script; `image` holds a screenshot's base64 `data`, its `mediaType`, `width`, and `height`, and the `viewportWidth` and `viewportHeight` in CSS pixels that it shows, from which the tools map screenshot pixels back to the page. The Host refuses an outcome whose text exceeds `maxChars` or whose image data exceeds 32 MiB. [LiveShare](liveshare.md) classifies the three endpoints as owner-only and never offers the `wasdPlugins` namespace to share viewers.

## Video preview

`GET /api/wasd-plugins.video?path=<absolute path>&v=<version>` serves the videos that the right sidebar's document preview plays in a `<video>` element. `wasd-plugins` registers it as an exact `ctx.connection.fetch` route for `GET` and `HEAD` while the Connection service and `ctx.fs` exist, and the Connection answers 403 to a Peer that is not the owner. The route reads the file through `ctx.fs`, under the Host's access policy, and ignores `v`, which gives each version of a file its own address. It answers 400 when `path` is missing, relative, or holds a NUL character, or names a file other than `.mp4`, `.m4v`, `.mov`, or `.webm`; 404 when no file is there; 403 for a folder or a file the filesystem refuses; and 416 with `Content-Range: bytes */<size>` when `Range` is not one satisfiable range of bytes. Otherwise it answers 200 with the whole file, or 206 with the range and its `Content-Range`, with the extension's media type, `Accept-Ranges: bytes`, and `Content-Length`. Every answer carries `Cache-Control: private, no-store` and `X-Content-Type-Options: nosniff`. The body reads the file in 1 MiB windows as the reader asks for them, stops when the request is aborted, and fails when the file gets shorter while it is read.

## Remote types

The `godot` Remote methods, listed in the generated Cordis API section, take the Session first as a plain `SessionId`, which needs no live Agent: `follow`, `stop`, `control`, and `input` act on the Session's current run, and `godot.run` resumes a Session without a live Agent through `ctx.sessionController.resolveAgent`, as a prompt does, and passes on its refusals, such as `session/not-found` and `session/writer-held`; `installRuntime` takes no Session but the kind of the engine, `libgodot` or that of [another engine](#game-engines). Their types live in the browser-safe [`src/types.ts`](../../packages/gamedev/godot/src/types.ts). [LiveShare](liveshare.md) classifies every `godot/*` endpoint as owner-only and never offers the `godot` namespace to share viewers.

`GodotRunRequest` starts or restarts the Session's game:

| Field | Meaning |
|---|---|
| `project` | Folder holding `project.godot`, relative to the Session's working directory; without it, `ctx.godot` searches for the nearest one |
| `scene` | `res://` or `uid://` scene to run instead of the main scene |
| `width`, `height` | Window size in pixels, given together, each an integer from 1 to 16,384 |
| `muted` | Run with the Dummy audio driver; `godot.run` defaults to false |
| `web` | Render with the Compatibility renderer, as the game's Web builds do, instead of the project's renderer; defaults to false |

`GodotControlRequest` carries an `action`, `pause`, `resume`, or `step`, and for `step` the number of `frames`, an integer from 1 to 100,000 that defaults to 1.

`GodotRunView` describes one run as the tools and the Game tab see it:

| Field | Meaning |
|---|---|
| `runId` | Opaque id, unique within the Host process |
| `phase` | Phase from the [run lifecycle](#run-lifecycle) |
| `startedBy` | `agent` or `user` |
| `projectDir`, `projectName` | Project folder and its `application/config/name`, when set |
| `launch` | Scene, window size, and renderer of the start request: `scene`, `width`, and `height`, each absent when the request had none, and `web: true` for a request with `web` set; Restart passes them again |
| `scene` | `res://` path of the running scene, when known |
| `width`, `height` | Game window size, once the game reports it |
| `fps`, `frame`, `mouseMode` | Values of the latest `status` message; `mouseMode` is Godot's `Input.MouseMode`: 0 visible, 1 hidden, 2 captured, 3 confined, 4 confined hidden |
| `renderer` | Rendering driver and method, such as `metal / forward_plus` |
| `muted`, `windowless`, `runtime` | Whether audio is muted, whether the run renders without a window, and the runtime kind, `libgodot` or that of another engine, `unreal` |
| `layer` | `GodotRunLayer` of a windowless macOS run, once the game reports it, when the LibGodot build publishes it: the CAContext `context` through which a process of the same login session displays the game's layer with a CALayerHost, and `scale`, the game window pixels per layer point |
| `exitCode`, `signal` | How the process ended |
| `message` | Failure or crash explanation, with the end of the process output |
| `errorCount`, `warningCount` | Error-level and warning entries of the run |
| `startedAt` | Start time in milliseconds since the epoch |

`GodotRuntimeView` describes how ready an engine is. The views of another engine name it as their `kind` in every state, and Godot's only while `ready`:

| `state` | Meaning and fields |
|---|---|
| `ready` | The engine runs games: `windowless`, `commandModifier`, the modifier key of shortcuts such as Paste on the Host, and the engine's `version`, which is unknown for a Godot runtime that `runnerPath` and `libgodotPath` name |
| `missing` | Godot's managed runtime can be installed, or another engine lacks something, such as its installation by the user; `message` says what to do |
| `installing` | An install runs; once it reports progress, `progress` holds its `phase` (`downloading`, `verifying`, `extracting`, or `preparing`), `completedBytes`, and `totalBytes` |
| `failed` | The last install failed, or a configured path is unusable; `message` says why |
| `unsupported` | The engine has no build for this computer; `message` says why |

`GodotFollowItem` is one item of the follow stream:

| `type` | Fields |
|---|---|
| `snapshot` | `run` (or null), `runtime`, `logs` (at most 200), and `cursor` |
| `run` | `run`, the latest view |
| `logs` | `entries` (at most 200, oldest first) and `cursor` |
| `runtime` | `runtime` |

`GodotViewItem` is the one item of a view stream, `{ type: 'shown' }`, which `ctx.godot` sends once the view counts.

The package adds these Remote error codes:

| Code | Details | Raised when |
|---|---|---|
| `godot/no-project` | `directory` | No `project.godot` matches the request, or its `scene` is neither an existing `res://` file nor a `uid://` reference |
| `godot/runtime-unavailable` | `message` | No runtime resolves, a configured runtime path is unusable, or no plugin registered the requested engine |
| `godot/not-running` | None | The Session has no run, or its game does not accept requests |
| `godot/stale-run` | `runId` | `input` names a run that is not the Session's current run |
| `godot/too-many-runs` | `limit` | Other Sessions' games, including those of closed Sessions that are still stopping, already fill the run limit, and none of them is a game that an agent started and left unused for `idleRunStopMs`; an agent's start fails so only after `runSlotWaitMs` |
| `godot/low-memory` | `availableBytes`, `requiredBytes` | The computer has less than `minAvailableMemoryBytes` of memory available as the run starts; an agent's start fails so only after `memoryWaitMs` |
| `godot/request-failed` | `message` | The game refused a request or did not answer in time, the project is set up for C# and has a C# script, or the plugin of another engine could not do what was asked |

Invalid input events, window sizes, and step frame counts fail with `gateway/bad-request`.

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxdevlog--devlogservice"></a>

### `ctx.devlog` — `DevlogService`

Owner of the `devlog_add` tool, the `devlog` system prompt section and game MCP provider, the `devlog` Remote, and its media route.

```ts cordis-catalog
/**
 * A project's devlog for the Create devlog dialog.
 * @param directory - absolute path of the project folder.
 * @param signal - cancellation.
 * @returns the entries with their clips, and the devlog videos.
 * @throws Error when the folder is not an absolute path; {@link HarnessError} `DEVLOG_PROJECT` when it is missing.
 */
@Remote async project(directory: string, signal: AbortSignal): Promise<DevlogProjectView>

/**
 * Start a devlog video of a project: make its folder in `devlog/episodes/` with what it covers.
 * @param directory - absolute path of the project folder.
 * @param request - the entries and clips, the shape, and the notes.
 * @param signal - cancellation.
 * @returns the folder, the video's number, and the covered entries.
 * @throws Error when the folder is not an absolute path; the `devlog/*` RemoteErrors of a request the devlog does
 * not hold.
 */
@Remote async startEpisode(directory: string, request: DevlogEpisodeRequest, signal: AbortSignal): Promise<DevlogEpisodeStart>
```

Source: [`packages/gamedev/devlog/src/index.ts`](../../packages/gamedev/devlog/src/index.ts)

<a id="ctxgameaddons--gameaddons"></a>

### `ctx.gameAddons` — `GameAddons`

Owner of the add-on catalog, the `game_addons` tool, the `game-addons` system prompt section, the add-on guides' skill provider, the user's add-on switches, and the `gameAddons` Remote.

```ts cordis-catalog
/**
 * The catalog add-ons that agents may use, in catalog order, for plugins that name them to the model, such as the
 * graphics review; read it for each use, since the user's switches change it. The service is reachable only once its
 * catalog loaded.
 * @returns the entries that the user has not turned off.
 */
allowedEntries(): readonly GameAddon[]

/**
 * The catalog with whether agents may use each add-on and, when the folder holds a Godot project, each add-on's
 * presence there, for the Add-ons dialog.
 * @param directory - absolute folder: the project folder or a folder up to three levels above it.
 * @param signal - cancellation.
 * @returns the project folder when there is one, every catalog add-on, and their icons.
 * @throws Error when the folder is not an absolute path.
 */
@Remote async project(directory: string, signal: AbortSignal): Promise<GameAddonsProjectView>

/**
 * The catalog with whether agents may use each add-on, without a project, for the add-ons' pages on each part of a
 * game, which name the add-ons that do each part's work.
 * @returns every catalog add-on and their icons.
 */
@Remote async catalog(): Promise<GameAddonsCatalogView>

/**
 * Turn an add-on on or off for agents, the Session's and connected ones, as the Add-ons dialog's switch asks. The
 * choice is saved in the `allowed` setting of the plugin's profile entry and applies without a restart, to every
 * project.
 * @param id - catalog id.
 * @param allowed - whether agents may use the add-on.
 * @returns once the setting is saved and applied.
 * @throws {RemoteError} `game-addons/unknown-addon` for an id the catalog does not have, and
 *   `game-addons/settings-unavailable` when the Host runs no Settings service or the plugin has no profile entry.
 */
@Remote async setAllowed(id: string, allowed: boolean): Promise<void>
```

Source: [`packages/gamedev/game-addons/src/index.ts`](../../packages/gamedev/game-addons/src/index.ts)

<a id="ctxgameengines--gameengines"></a>

### `ctx.gameEngines` — `GameEngines`

Host owner of the choice of game engines and of their installation.

```ts cordis-catalog
/**
 * Register how an engine installs. A chosen engine that is missing starts to install at once.
 * @param provider - the engine's installation.
 * @returns the disposer that withdraws it.
 * @throws {Error} when a provider of the same engine is registered.
 */
provide(provider: GameEngineProvider): () => void

/**
 * The engines the user chose.
 * @returns them in display order, or undefined before a choice.
 */
chosen(): readonly GameEngineId[] | undefined

/**
 * Whether agents get the engine's tools: the user chose it, or chose nothing yet and the engine is Godot.
 * @param id - the engine.
 * @returns whether its plugin offers its tools.
 */
offers(id: GameEngineId): boolean

/**
 * Follow the choice and the engines for the window.
 * @param signal - stream cancellation.
 * @returns the current view, then the view after each change, until cancelled or the plugin is disposed.
 */
@Remote({ mode: 'stream' }) async* follow(signal: AbortSignal): AsyncIterable<GameEnginesView>

/**
 * Save the engines the user builds games with. Each one that is missing installs at once, and agents get the tools
 * of exactly these engines from their next step on.
 * @param engines - at least one engine.
 * @returns once the choice is saved.
 * @throws {RemoteError} `gateway/bad-request` for no engine, and `game-engines/settings-unavailable` when the Host
 *   runs no Settings service or the plugin has no profile entry.
 */
@Remote async choose(engines: GameEngineId[]): Promise<void>

/**
 * Install an engine, or join its running installation, such as again after one failed.
 * @param id - the engine.
 * @param signal - ends this wait; the installation continues.
 * @returns the engine once the installation settled.
 * @throws {RemoteError} `gateway/bad-request` for an engine that no plugin provides.
 */
@Remote async installEngine(id: GameEngineId, signal: AbortSignal): Promise<GameEngineView>

/**
 * Record that the user accepted the license of an engine that WASD Engine installs itself, and install the engine.
 * @param id - the engine.
 * @param version - the version of the license that the user read, from the engine's view.
 * @param signal - ends this wait; the installation continues.
 * @returns the engine once the installation settled.
 * @throws {RemoteError} `gateway/bad-request` for an engine that no plugin provides, one without a license to
 *   accept, and another version than the engine's current license.
 */
@Remote async acceptTerms(id: GameEngineId, version: string, signal: AbortSignal): Promise<GameEngineView>
```

Source: [`packages/gamedev/game-engines/src/index.ts`](../../packages/gamedev/game-engines/src/index.ts)

<a id="ctxgamemcp--gamemcpserver"></a>

### `ctx.gameMcp` — `GameMcpServer`

Owner of the MCP endpoint, its game tool providers, and the connected agents' Sessions.

```ts cordis-catalog
/**
 * Offer a plugin's game tools to connected agents for the calling plugin's lifetime. When the provider's description
 * makes the overview of the server instructions longer than 4,096 characters, the part that Claude Code passes to its
 * model, a warning names the length.
 * @param provider - the plugin's identity, readiness, and tools; its tool names start with its id and an underscore.
 * @returns an idempotent disposer that withdraws the tools.
 * @throws when the id is not lowercase letters and digits starting with a letter, or another provider has it.
 */
provide(provider: GameMcpProvider): () => void

/**
 * Find the provider that offers a tool now, so a report of a Session's own tool calls can count them by the plugin
 * connected agents know them by: a Session calls Blender's tools as the MCP client names them, such as
 * `mcp__wasd_blender__execute_python`, and connected agents as `blender_execute_python`.
 * @param name - the tool's name as a Session calls it (its harness definition's name), or as connected agents call it.
 * @returns the provider's id and display name and the tool's name for connected agents, or undefined when no
 * provider offers the tool.
 */
toolOwner(name: string): GameMcpToolOwner | undefined

/**
 * Collect the work of the game tools that stopping the Host would interrupt, for the Desktop app's automatic update
 * restart: the entries of every `game-mcp/activity` listener, this server's own included.
 * @returns the entries, in the order the listeners put them.
 */
async activity(): Promise<readonly GameActivity[]>

/**
 * Follow the server for the window: its state, endpoint, and setup prompt, and the agents seen.
 * @param signal - stream cancellation.
 * @returns the current view, then the view after each change, until cancelled or the plugin is disposed.
 */
@Remote({ mode: 'stream' }) async* watch(signal: AbortSignal): AsyncIterable<GameMcpView>

/**
 * Read whether a game project's folder holds a game yet, for the window's projects view, which offers Start developing
 * for a project whose folder holds only hidden entries, such as Git's folder.
 * @param projectDir - absolute project folder.
 * @param signal - cancellation.
 * @returns `empty` while the folder holds only hidden entries or Windows' `Thumbs.db` and `desktop.ini`, `started`
 *   once it holds anything else, and `unreadable` for a folder that is gone, is not a folder, or may not be read.
 * @throws `gateway/bad-request` when `projectDir` is not an absolute path.
 */
@Remote async projectState(projectDir: string, signal: AbortSignal): Promise<GameProjectState>
```

Source: [`packages/gamedev/game-mcp/src/index.ts`](../../packages/gamedev/game-mcp/src/index.ts)

<a id="ctxgodot--godotcontroller"></a>

### `ctx.godot` — `GodotController`

Host owner of Godot runs: tools for the agent, a Remote for the Game tab, and the frame stream.

```ts cordis-catalog
/**
 * Register another engine, whose games then run in the Game tab as Godot's do. For other Host plugins.
 * @param provider - how the engine finds, starts, and installs.
 * @returns the disposer that withdraws it; its running games go on.
 * @throws {Error} when a provider of the same engine is registered.
 */
registerEngine(provider: GameEngineProvider): () => void

/**
 * The Session's game, log, and screenshot state, for another engine's own tools.
 * @param agent - the Session's live Agent.
 * @returns the state, whose `run` may be a game of any engine.
 * @throws {GodotSessionError} when the Agent is not live.
 */
session(agent: Agent): GodotSession

/**
 * Start or restart the Session's game with another engine, for that engine's own tools, and wait until it runs or
 * has ended.
 * @param agent - the Session's live Agent.
 * @param kind - the engine, which a plugin registered.
 * @param request - project, map, picture size, and arguments; without `muted`, `agentRunsMuted` decides.
 * @param signal - cancellation; it ends the wait, and the game goes on for the Session.
 * @returns the run.
 * @throws {GodotUnavailableError} when no plugin registered the engine.
 * @throws what the engine's `open` throws when it cannot start the game.
 */
async startGame(agent: Agent, kind: OtherEngineKind, request: GodotRunRequest, signal: AbortSignal): Promise<GodotRun>

/**
 * Stop the Session's game, whichever engine runs it, for another engine's own tools.
 * @param agent - the Session's live Agent.
 * @returns after the game ended.
 */
async stopGame(agent: Agent): Promise<void>

/**
 * Follow the Session's game for the Game tab, without resuming the Session: a Session without a live Agent
 * reports no run until its Agent starts one. The runtime is that of the engine whose project the Session's folder holds.
 * @param sessionId - followed Session.
 * @param signal - stream cancellation.
 * @returns a snapshot, then run, log, and runtime changes until cancelled or the plugin is disposed.
 */
@Remote({ mode: 'stream' }) follow(sessionId: SessionId, signal: AbortSignal): AsyncIterable<GodotFollowItem>

/**
 * Start or restart the Session's game from the Game tab; audio plays unless `muted` is set. A Session without a
 * live Agent is resumed first, as a prompt resumes it.
 * @param sessionId - Session whose game starts.
 * @param request - project, scene, window size, and audio.
 * @param signal - cancellation before launch; a resume or a launched run continues for the Session.
 * @returns the new run, launched; the follow stream reports its progress.
 */
@Remote async run(sessionId: SessionId, request: GodotRunRequest, signal: AbortSignal): Promise<GodotRunView>

/**
 * Stop the Session's game.
 * @param sessionId - Session whose run stops.
 * @param signal - cancellation of the wait; stopping continues.
 * @returns after the game ended; `godot/not-running` when the Session has no run.
 */
@Remote async stop(sessionId: SessionId, signal: AbortSignal): Promise<void>

/**
 * Pause, resume, or step the Session's game.
 * @param sessionId - Session whose run changes.
 * @param request - action and step frames.
 * @param signal - cancellation.
 * @returns the run after the change.
 */
@Remote async control(sessionId: SessionId, request: GodotControlRequest, signal: AbortSignal): Promise<GodotRunView>

/**
 * Send user input to the Session's game without waiting for the game to apply it.
 * @param sessionId - Session whose run receives the input.
 * @param runId - run the input was meant for.
 * @param events - at most 256 events in game window pixels.
 * @param signal - cancellation.
 */
@Remote input(sessionId: SessionId, runId: string, events: GodotInputEvent[], signal: AbortSignal): void

/**
 * Count the Session's run as displayed while the stream stays open, so a windowless game keeps its own frame rate and
 * presents its frames; the Game tab holds one while it shows the run's picture. The stream yields one item once the
 * display counts and ends when the run ends.
 * @param sessionId - Session whose run is shown.
 * @param runId - the run the tab shows.
 * @param signal - ends the view.
 * @returns the stream.
 */
@Remote({ mode: 'stream' }) async * view(sessionId: SessionId, runId: string, signal: AbortSignal): AsyncIterable<GodotViewItem>

/**
 * Install a missing runtime, or join the install already running.
 * @param kind - the runtime that the Game tab reports missing.
 * @param signal - stops this wait; the install continues.
 * @returns the runtime view after the install settled; `godot/runtime-unavailable` when no plugin runs games of `kind`.
 */
@Remote async installRuntime(kind: GodotRuntimeKind, signal: AbortSignal): Promise<GodotRuntimeView>

/**
 * Export a project for the Web with WASD Engine's Godot runtime: a single-threaded build without GDExtensions that any
 * static web server can serve and any page can frame. The first export downloads the Web template, about 10 MB, unless
 * the install for the choice of game engines did. The export, which imports the project, waits until the project's
 * import steps and checks in this Host have ended. For other plugins on the Host; the Game tab does not call it.
 * @param request - absolute project folder and output folder.
 * @param signal - cancellation; it stops the export process.
 * @returns the exported files.
 * @throws {GodotProjectError} without `project.godot` in the project folder.
 * @throws {GodotTemplateError} when the Web template cannot be downloaded.
 * @throws {GodotExportError} when the export writes no playable build or does not finish within `exportTimeoutMs`.
 * @throws {LowMemoryError} when the computer has less than `minAvailableMemoryBytes` available for `memoryWaitMs` as the export starts.
 */
async exportWeb(request: GodotWebExportRequest, signal: AbortSignal): Promise<GodotWebExport>

/**
 * Check a Web export the way players meet it: serve its folder on a loopback port, open its page in the browser that
 * `webCheckCommand` starts, watch the game run without input for `webCheckSeconds` once it draws frames steadily, and
 * report when it started and became playable, its freezes, frame rate, draw calls, the errors and warnings it printed,
 * findings about them, the problems that make the build unfit to publish, and, when the request names a file, a
 * screenshot of the page as the check last saw it. A check takes one of the `maxHeadlessProcesses` slots of script
 * checks and exports. For other plugins on the Host; the Game tab does not call it.
 * @param request - the export folder, its page, and where to save the screenshot.
 * @param signal - cancellation; it stops the browser.
 * @returns what the check saw.
 * @throws {GodotWebCheckError} when `webCheckCommand` is empty, or the browser ends without a result.
 * @throws {LowMemoryError} when the computer has less than `minAvailableMemoryBytes` available for `memoryWaitMs` as the check starts.
 * @throws {Error} when the request names a screenshot path that is not absolute.
 */
async checkWeb(request: GodotWebCheckRequest, signal: AbortSignal): Promise<GodotWebCheck>

/**
 * Export a project for one desktop platform with WASD Engine's Godot runtime: one ZIP file named after the game,
 * holding the 64-bit x86 Windows executable with the game's pack embedded, or the universal macOS application bundle
 * signed ad hoc. The build opens full screen when the project's stretch mode, `display/window/stretch/mode`, is
 * `canvas_items` or `viewport`, unless the project sets `display/window/size/mode` or makes the window borderless,
 * transparent, or always on top; otherwise it opens the project's window. The first export for a platform downloads its
 * template, about 37 MB for Windows and 118 MB for macOS. While the export runs, the project imports the VRAM
 * compression formats the platform needs. The export, which imports the project, waits until the project's import steps
 * and checks in this Host have ended. For other plugins on the Host; the Game tab does not call it.
 * @param request - absolute project folder, platform, and output folder.
 * @param signal - cancellation; it stops the export process.
 * @returns the exported ZIP file.
 * @throws {GodotProjectError} without `project.godot` in the project folder.
 * @throws {GodotTemplateError} when the platform's template cannot be downloaded.
 * @throws {GodotExportError} when the export writes no ZIP file or does not finish within `exportTimeoutMs`.
 * @throws {LowMemoryError} when the computer has less than `minAvailableMemoryBytes` available for `memoryWaitMs` as the export starts.
 */
async exportDesktop(request: GodotDesktopExportRequest, signal: AbortSignal): Promise<GodotDesktopExport>

/**
 * Export a project for one mobile platform with WASD Engine's Godot runtime: for Android, one APK file named after the
 * game for 64-bit ARM phones and tablets, signed with this computer's Android key, which the first Android export
 * generates; for iOS, an Xcode project that builds the app on a Mac, signed for the request's Team ID, else the one
 * team of the Mac's Apple Development certificates, else none, so that Xcode asks. An Android export first finds a
 * JDK and the Android SDK (`androidJavaPath`, `androidSdkPath`). The first export for a platform downloads its
 * template, about 102 MB for Android and 193 MB for iOS. While the export runs, the project imports the ETC2/ASTC
 * textures mobile builds need. The export, which imports the project, waits until the project's import steps and
 * checks in this Host have ended. For other plugins on the Host; the Game tab does not call it.
 * @param request - absolute project folder, platform, output folder, and for iOS the Team ID.
 * @param signal - cancellation; it stops the export process.
 * @returns the build.
 * @throws {Error} when the request's Team ID is not 10 capital letters and digits, before the export starts.
 * @throws {GodotProjectError} without `project.godot` in the project folder.
 * @throws {GodotAndroidToolchainError} when an Android export finds no JDK or Android SDK, or cannot make or read its key.
 * @throws {GodotTemplateError} when the platform's template cannot be downloaded.
 * @throws {GodotExportError} when the export writes no build or does not finish within `exportTimeoutMs`.
 * @throws {LowMemoryError} when the computer has less than `minAvailableMemoryBytes` available for `memoryWaitMs` as the export starts.
 */
async exportMobile(request: GodotMobileExportRequest, signal: AbortSignal): Promise<GodotMobileExport>

/**
 * Export a project as a Linux x86_64 dedicated server with WASD Engine's Godot runtime: one executable,
 * `server.x86_64`, with the pack embedded and the visuals of every resource stripped, which a game server host starts
 * with `--headless`. The first export downloads the Linux release template. Like a Web export, the export waits until
 * the project's import steps and checks in this Host have ended. For other plugins on the Host; the Game tab does not
 * call it.
 * @param request - absolute project folder and output folder.
 * @param signal - cancellation; it stops the export process.
 * @returns the executable.
 * @throws {GodotProjectError} without `project.godot` in the project folder.
 * @throws {GodotTemplateError} when the Linux template cannot be downloaded.
 * @throws {GodotExportError} when the export writes no executable or does not finish within `exportTimeoutMs`.
 * @throws {LowMemoryError} when the computer has less than `minAvailableMemoryBytes` available for `memoryWaitMs` as the export starts.
 */
async exportServer(request: GodotServerExportRequest, signal: AbortSignal): Promise<GodotServerExport>

/**
 * Run a group of headless instances of a project at once, each running the main scene with environment entries of
 * its own, such as a multiplayer game's server and its clients in a local test. The group first imports the project
 * when its import data may be outdated, and holds one of the `maxHeadlessProcesses` slots and the project's import
 * turn while it runs. For other plugins on the Host; the Game tab and the `godot_*` tools do not call it.
 * @param request - absolute project folder, the instances, and the group's deadline.
 * @param signal - cancellation; it stops every instance.
 * @returns how each instance ended, with the end of its output.
 * @throws {GodotProjectError} without `project.godot` in the project folder.
 * @throws {GodotInstancesError} when the group asks for no instance or more than this computer runs at once.
 * @throws {LowMemoryError} when the computer has less than `minAvailableMemoryBytes` available for `memoryWaitMs` as the group starts.
 */
async runInstances(request: GodotInstancesRequest, signal: AbortSignal): Promise<GodotInstancesReport>

/**
 * Record the Session's game for other Host plugins, such as the previews of WASD Engine Plugins: frames at a steady
 * interval for `seconds` of real time while `events` play, and one larger still. When the Session runs no game, or
 * a game of another project, the recording first starts the project's game as `godot_run` does, muted as
 * `agentRunsMuted` says, and lets it run `startSeconds`; the Game tab shows that run like any other. The Game tab's
 * frame stream stays as it is, because every frame is a screenshot request.
 * @param agent - the Session's live Agent.
 * @param request - project, duration, sizes, still, input, and whether to stop a game the recording started.
 * @param signal - cancellation; it cancels the input too, and stops a game the recording started when
 *   `stopStarted` is set.
 * @returns the frames, the still, and whether the recording started the game.
 * @throws {GodotInputError} for a number outside its range, invalid events, or screenshot coordinates without a
 *   screenshot of the running game.
 * @throws {GodotProjectError} when the recording must start a game and finds no project.
 * @throws {GodotRequestError} when the game refuses a screenshot or an input event, or does not answer in time.
 */
async record(agent: Agent, request: GodotRecordRequest, signal: AbortSignal): Promise<GodotRecording>

/**
 * Import a project with the editor's headless import step, which also loads its enabled editor plugins, for other
 * Host plugins such as the game add-ons installer; the Game tab and the `godot_*` tools do not call it. The step
 * waits for an install of the runtime that the user chose, for a process slot, and for the project's other import
 * steps and checks in this Host.
 * @param projectDir - absolute folder that holds `project.godot`.
 * @param signal - cancellation; it stops the import process.
 * @returns the errors and warnings it logged, with a warning when it did not end normally, or undefined when no Godot
 *   runtime is there and none could be installed.
 * @throws {GodotProjectError} without `project.godot` in the folder.
 * @throws {GodotScriptError} when the import cannot start.
 * @throws {LowMemoryError} when the computer has less than `minAvailableMemoryBytes` available for `memoryWaitMs` as the import starts.
 */
async importProject(projectDir: string, signal: AbortSignal): Promise<GodotImportReport | undefined>
```

Types: [Agent](core.md) · [SessionId](core.md)

Source: [`packages/gamedev/godot/src/index.ts`](../../packages/gamedev/godot/src/index.ts)

<a id="ctxprojecthistory--projecthistoryservice"></a>

### `ctx.projectHistory` — `ProjectHistoryService`

Owner of the versions saved around agent turns, the `projectHistory` Remote, and the account backup.

```ts cordis-catalog
/**
 * A folder's history and sync state; a game project's first call starts its first sync of this run.
 * @param directory - absolute path of the folder.
 * @param signal - cancellation.
 * @returns whether the folder keeps versions, and how it stands against the account.
 */
@Remote async status(directory: string, signal: AbortSignal): Promise<ProjectStatusView>

/**
 * One page of a game project's versions, newest first.
 * @param directory - absolute path of the project folder.
 * @param before - only versions saved before this time, in milliseconds since the epoch; null for the newest.
 * @param signal - cancellation.
 * @returns the versions and whether older ones follow.
 * @throws RemoteError `projectHistory/not-a-project` for a folder whose versions this computer does not keep.
 */
@Remote async versions(directory: string, before: number | null, signal: AbortSignal): Promise<HistoryPage>

/**
 * The files a version changed since the version it was based on.
 * @param directory - absolute path of the project folder.
 * @param version - the version's id.
 * @param signal - cancellation.
 * @returns the changed files, sorted by path.
 * @throws RemoteError `projectHistory/not-a-project`; `projectHistory/unknown-version` for a version the project lacks.
 */
@Remote async changes(directory: string, version: string, signal: AbortSignal): Promise<ChangedFileView[]>

/**
 * Restore a version of a game project, or some of its files, after saving the current files as a version. Answers
 * once the project's agents have the note about the changed files, or after `noteWaitMs`.
 * @param directory - absolute path of the project folder.
 * @param version - the version's id.
 * @param paths - the files to restore, with `/` separators; null restores every file.
 * @param signal - cancellation.
 * @returns the version the folder now holds, the files that changed, and the folder that received the files no
 * version held that stood where the version's files go.
 * @throws RemoteError `projectHistory/not-a-project`; `projectHistory/unknown-version`; `projectHistory/busy` while a
 * turn runs in the project.
 */
@Remote async restore(directory: string, version: string, paths: readonly string[] | null, signal: AbortSignal): Promise<RestoreResultView>

/**
 * Undo the changes of the turn a version ended, keeping later changes that combine with the undo, after saving the
 * current files as a version. Answers once the project's agents have the note about the changed files, or after
 * `noteWaitMs`.
 * @param directory - absolute path of the project folder.
 * @param version - the id of the version that ended the turn.
 * @param signal - cancellation.
 * @returns the version the folder now holds, the files that changed, and the folder that received the files no
 * version held that stood where the undo writes.
 * @throws RemoteError `projectHistory/not-a-project`; `projectHistory/unknown-version`; `projectHistory/busy`;
 * `projectHistory/conflict` when files changed after the turn in ways the undo cannot combine, also files that a turn
 * of another Session changed while this turn ran; nothing changes then.
 */
@Remote async undoTurn(directory: string, version: string, signal: AbortSignal): Promise<RestoreResultView>

/**
 * The signed-in account's backup storage, for the History tab and Continue a game.
 * @param signal - cancellation.
 * @returns it; `signedIn` false when no account is signed in.
 * @throws RemoteError `projectHistory/account` when the site refuses or cannot be reached.
 */
@Remote async backupSettings(signal: AbortSignal): Promise<BackupSettingsView>

/**
 * Back up a game project again whose backup the account deleted for good, as a new backup.
 * @param directory - absolute path of the project folder.
 * @param signal - cancellation.
 * @returns the project's state afterwards.
 * @throws RemoteError `projectHistory/not-a-project`; `projectHistory/account` when the site refuses or cannot be
 * reached.
 */
@Remote async backUpAgain(directory: string, signal: AbortSignal): Promise<ProjectStatusView>

/**
 * Sync a game project now.
 * @param directory - absolute path of the project folder.
 * @param signal - cancellation.
 * @returns its state afterwards.
 * @throws RemoteError `projectHistory/not-a-project`.
 */
@Remote async syncNow(directory: string, signal: AbortSignal): Promise<ProjectStatusView>

/**
 * Take a game project from the computer that holds it, so this computer's versions become the latest.
 * @param directory - absolute path of the project folder.
 * @param signal - cancellation.
 * @returns its state afterwards.
 * @throws RemoteError `projectHistory/not-a-project`; `projectHistory/signed-out`; `projectHistory/account`.
 */
@Remote async takeOver(directory: string, signal: AbortSignal): Promise<ProjectStatusView>

/**
 * Settle a game project that this computer and another changed since they last agreed.
 * @param directory - absolute path of the project folder.
 * @param choice - keep this computer's version, use the account's latest, or combine them.
 * @param signal - cancellation.
 * @returns the files that changed here and the project's state afterwards.
 * @throws RemoteError `projectHistory/not-a-project`; `projectHistory/busy`; `projectHistory/no-base` to combine
 * without a shared earlier version; `projectHistory/conflict` when the versions do not combine, which changes nothing;
 * `projectHistory/signed-out`; `projectHistory/account`.
 */
@Remote async resolve( directory: string, choice: SyncChoice, signal: AbortSignal, ): Promise<{ readonly status: ProjectStatusView; readonly changed: readonly ChangedFileView[] }>

/**
 * Back up a game project that belongs to another account as a game of the signed-in account, under a new id.
 * @param directory - absolute path of the project folder.
 * @param signal - cancellation.
 * @returns the project's state under its new id.
 * @throws RemoteError `projectHistory/not-a-project`; `projectHistory/busy`; `projectHistory/signed-out`.
 */
@Remote async backUpAsMine(directory: string, signal: AbortSignal): Promise<ProjectStatusView>

/**
 * Delete a game project from the account, which keeps it in its trash until the purge; no computer uploads it
 * meanwhile, and this computer keeps its copy and its versions.
 * @param projectId - the project's id.
 * @param signal - cancellation.
 * @throws RemoteError `projectHistory/not-found`; `projectHistory/signed-out`; `projectHistory/account`.
 */
@Remote async deleteBackup(projectId: string, signal: AbortSignal): Promise<void>

/**
 * Restore a game project from the account's trash, so that it backs up again.
 * @param projectId - the project's id.
 * @param signal - cancellation.
 * @throws RemoteError `projectHistory/not-found`, also once the trash period ended; `projectHistory/signed-out`;
 * `projectHistory/account`.
 */
@Remote async restoreBackup(projectId: string, signal: AbortSignal): Promise<void>

/**
 * The signed-in account's game projects, with where each is on this computer.
 * @param signal - cancellation.
 * @returns them, newest first.
 * @throws RemoteError `projectHistory/account`.
 */
@Remote async accountProjects(signal: AbortSignal): Promise<AccountProjectsView>

/**
 * Download one of the account's game projects into a new folder and register it as a Workspace.
 * @param projectId - the project's id.
 * @param parent - absolute path of the folder that receives it, such as `<Documents>/WASD Engine`.
 * @param signal - cancellation.
 * @returns the project folder and its Workspace.
 * @throws RemoteError `projectHistory/not-found`; `projectHistory/exists` when this computer already holds it;
 * `projectHistory/no-space`; `projectHistory/signed-out`; `projectHistory/account`.
 */
@Remote async download(projectId: string, parent: string, signal: AbortSignal): Promise<DownloadedProjectView>

/**
 * Download a read-only copy of a game project that the site lets the signed-in account open, also another account's,
 * into a new folder, and register it as a Workspace. The copy keeps no history, is never backed up, and changes
 * nothing of the project.
 * @param projectId - the project's id.
 * @param parent - absolute path of the folder that receives it, such as `<Documents>/WASD Engine`.
 * @param signal - cancellation.
 * @returns the copy's folder and its Workspace.
 * @throws RemoteError `projectHistory/not-found` when the site lets this account open no copy of the project, or it
 * has no version; `projectHistory/no-space`; `projectHistory/signed-out`; `projectHistory/git-missing`;
 * `projectHistory/account`.
 */
@Remote async downloadCopy(projectId: string, parent: string, signal: AbortSignal): Promise<DownloadedProjectView>
```

Source: [`packages/gamedev/project-history/src/index.ts`](../../packages/gamedev/project-history/src/index.ts)

<a id="ctxwasdplugins--wasdplugins"></a>

### `ctx.wasdPlugins` — `WasdPlugins`

Owner of the export, release, and Browser tools and of the `wasdPlugins` Remote.

```ts cordis-catalog
/**
 * What a project folder released, for the Export / Share button.
 * @param projectDir - absolute folder of a game project.
 * @param signal - cancellation.
 * @returns whether it is a Godot project, the signed-in account's game on the site the app is signed in to, and
 * another folder on this computer that releases the same game.
 */
@Remote async project(projectDir: string, signal: AbortSignal): Promise<WasdProjectView>

/**
 * A project's multiplayer, for the Multiplayer button: its mode, its game, and the game's dedicated servers on the
 * site the app is signed in to.
 * @param projectDir - absolute folder of a game project.
 * @param signal - cancellation.
 * @returns the view; servers that could not be read leave the list empty and name why.
 */
@Remote async multiplayer(projectDir: string, signal: AbortSignal): Promise<WasdMultiplayerView>

/**
 * The launch page of the game project in a Session's folder, for the right Sidebar's Launch page tab: the game's page
 * on the WASD Engine site the app is signed in to, or how the project stands before its first release.
 * @param folder - absolute folder of a Session; the project is the one the game tools find there, in the folder or
 * the levels below it.
 * @param signal - cancellation.
 * @returns the view; `no-project` for a folder without a Godot project, or on a network share.
 */
@Remote async launchPage(folder: string, signal: AbortSignal): Promise<WasdLaunchPageView>

/**
 * Change who can find the game of the project in a Session's folder: everyone, on the site's Explore page, or only
 * people with its link. Making a public game private gives it a new link, and its old link stops working. It waits for
 * the project's turn, since it rewrites the project's link to its game, and refuses while a release of the project is
 * under way.
 * @param folder - absolute folder of a Session, as {@link launchPage} takes it.
 * @param visibility - `public` lists the game on Explore; `private` keeps it to its link.
 * @param signal - cancellation.
 * @returns the launch page as it is then, or why the game's visibility did not change.
 */
@Remote async setVisibility(folder: string, visibility: WasdVisibility, signal: AbortSignal): Promise<WasdVisibilityChange>

/**
 * Follow the launch pages' changes on this computer: each release of a project while it runs, each visibility
 * change, and the latest release that a Session's own agent finished.
 * @param signal - stream cancellation.
 * @returns the changes so far, then again after each change, until cancelled or the plugin is disposed.
 */
@Remote({ mode: 'stream' }) launchPageChanges(signal: AbortSignal): AsyncIterable<WasdLaunchPageChanges>

/**
 * Follow the links the multiplayer tools ask a window to open, such as a server purchase's confirmation page.
 * @param signal - stream cancellation.
 * @returns the links no window took yet, then again after each change, until cancelled or the plugin is disposed.
 */
@Remote({ mode: 'stream' }) linkRequests(signal: AbortSignal): AsyncIterable<WasdLinkRequests>

/**
 * Take a link for the calling window, which then opens it.
 * @param id - the link.
 * @param signal - cancellation.
 * @returns whether the window took it; false when another window did or the tool stopped waiting.
 */
@Remote claimLink(id: string, signal: AbortSignal): boolean

/**
 * Follow the game library: the games installed on this computer and the downloads in progress.
 * @param signal - stream cancellation.
 * @returns the library, then again after each change, until cancelled or the plugin is disposed; an empty library
 * that says games do not install here where the plugin keeps none.
 */
@Remote({ mode: 'stream' }) library(signal: AbortSignal): AsyncIterable<WasdLibraryView>

/**
 * Start installing a game from the site, or its newer version; the library's stream follows the download.
 * @param slug - the game's address on the site, `/games/<slug>`.
 * @param version - an earlier version of a single-player game; 0 installs the latest.
 * @param signal - cancellation.
 * @returns whether the install started, or why not.
 */
@Remote async installGame(slug: string, version: number, signal: AbortSignal): Promise<WasdLibraryOutcome>

/**
 * Play a game from its page: install the build the site offers this computer unless it is installed already, then
 * start the game as {@link launchGame} does; when the install fails, an installed copy starts instead.
 * @param slug - the game's address on the site, `/games/<slug>`.
 * @param version - an earlier version of a single-player game; 0 plays the latest.
 * @param signal - stops waiting; an install the call began goes on.
 * @returns once the game started, or why it did not, with the refusal when the library refused to start it.
 */
@Remote async playGame(slug: string, version: number, signal: AbortSignal): Promise<WasdLibraryOutcome>

/**
 * Start an installed game once the site still offers it; an online game first installs its newer version and signs
 * in as the app's account. A game WASD Engine took down never starts, and one its creator removed starts only with
 * `anyway`.
 * @param id - the game's id.
 * @param anyway - the player confirmed Play anyway for a game its creator removed, which then starts without online play.
 * @param signal - stops waiting; an update the start began goes on.
 * @returns once the game started, or why it did not, with the refusal when the library refused to start it.
 */
@Remote async launchGame(id: string, anyway: boolean, signal: AbortSignal): Promise<WasdLibraryOutcome>

/**
 * Delete an installed game and its files.
 * @param id - the game's id.
 * @param signal - cancellation.
 * @returns whether it was deleted, or why not.
 */
@Remote async removeGame(id: string, signal: AbortSignal): Promise<WasdLibraryOutcome>

/**
 * Forget a failed download.
 * @param slug - the game's address on the site.
 * @param signal - cancellation.
 */
@Remote dismissLibraryTask(slug: string, signal: AbortSignal): void

/**
 * Pages of the WASD Engine site the app is signed in to, or would sign in to.
 * @param signal - cancellation.
 * @returns the Explore page.
 */
@Remote async links(signal: AbortSignal): Promise<WasdSiteLinks>

/**
 * A one-time link that opens a page of the WASD Engine site signed in as the app's account, which the Play page opens
 * in place of the page, so the site in the app shows the app's account. It works once, within minutes; each new link
 * the site redeems ends the session an earlier one made, and the app's sign-out ends it too.
 * @param next - the page, a path on the site such as `/explore`.
 * @param signal - cancellation.
 * @returns the link, or null while the app is signed out or once the site no longer takes its sign-in.
 */
@Remote async siteSignInLink(next: string, signal: AbortSignal): Promise<string | null>

/**
 * Follow the agents' Browser commands for a window that can drive Browser tabs: those no window has taken yet, and
 * the ids of taken ones whose call still waits, so a window stops a command whose call ended, with the stream's own
 * id, through which the window takes commands; the commands taken through a stream fail once it ends.
 * @param signal - stream cancellation.
 * @returns both lists, then again after each change, until cancelled or the plugin is disposed.
 */
@Remote({ mode: 'stream' }) browserRequests(signal: AbortSignal): AsyncIterable<WasdBrowserRequests>

/**
 * Take a Browser command for the calling window, which then carries it out and settles it. The command fails at once
 * if the window's command stream ends before it settles.
 * @param id - the command.
 * @param follower - the `follower` id of the latest list the window's command stream yielded.
 * @param signal - cancellation.
 * @returns whether the window took it; false when another window did, the command ended, or that stream ended.
 */
@Remote claimBrowserRequest(id: string, follower: string, signal: AbortSignal): boolean

/**
 * End a Browser command the window took, with the page afterwards or why it failed.
 * @param id - the command.
 * @param outcome - how it ended.
 * @param signal - cancellation.
 * @returns whether the outcome reached the waiting tool call; false when the call already ended.
 */
@Remote settleBrowserRequest(id: string, outcome: WasdBrowserOutcome, signal: AbortSignal): boolean
```

Source: [`packages/gamedev/wasd-plugins/src/index.ts`](../../packages/gamedev/wasd-plugins/src/index.ts)

<a id="game-assets-events"></a>

### `game-assets/*` events

<a id="game-assetsrender--waterfall"></a>

#### `game-assets/render` — waterfall

Ask the windows that may read a Session to draw one asset of its workspace as the Assets tab draws it. Return the details and images to claim the request, or call `next()` to delegate. Scope-filtered dispatch (`@deepseek-ai/dsh-scope`): agent-scoped listeners receive only that agent.

```ts cordis-catalog
/**
 * Ask the windows that may read a Session to draw one asset of its workspace as the Assets tab draws it. Return the
 * details and images to claim the request, or call `next()` to delegate. Scope-filtered dispatch
 * (`@deepseek-ai/dsh-scope`): agent-scoped listeners receive only that agent.
 * @param request - the asset, what to draw, the bounds, the calling Agent, and the call's cancellation.
 * @mode waterfall
 */
'game-assets/render'( this: Scoped<Agent>, request: AssetRenderEvent, next: () => Promise<AssetRenderResult>, ): Promise<AssetRenderResult>
```

Types: [Agent](core.md) · [Scoped](scope.md)

Source: [`packages/gamedev/game-assets/src/types.ts`](../../packages/gamedev/game-assets/src/types.ts)

<a id="game-assetsreveal--emit"></a>

#### `game-assets/reveal` — emit

An agent asked to show an asset to the user; the windows that may read the Session open it in the Session's Assets tab.

```ts cordis-catalog
/**
 * An agent asked to show an asset to the user; the windows that may read the Session open it in the Session's
 * Assets tab.
 * @mode emit
 * @param reveal - the Session, the asset, and the animation to play.
 */
'game-assets/reveal'(reveal: AssetReveal): void
```

Source: [`packages/gamedev/game-assets/src/types.ts`](../../packages/gamedev/game-assets/src/types.ts)

<a id="game-audio-events"></a>

### `game-audio/*` events

<a id="game-audiomeasure--waterfall"></a>

#### `game-audio/measure` — waterfall

Ask the windows that may read a Session to decode one sound of its workspace and measure it as the Audio tab plays it. Return the measurements to claim the request, or call `next()` to delegate. Scope-filtered dispatch (`@deepseek-ai/dsh-scope`): agent-scoped listeners receive only that agent.

```ts cordis-catalog
/**
 * Ask the windows that may read a Session to decode one sound of its workspace and measure it as the Audio tab
 * plays it. Return the measurements to claim the request, or call `next()` to delegate. Scope-filtered dispatch
 * (`@deepseek-ai/dsh-scope`): agent-scoped listeners receive only that agent.
 * @param request - the sound, the window to measure, the bounds, the calling Agent, and the call's cancellation.
 * @mode waterfall
 */
'game-audio/measure'( this: Scoped<Agent>, request: AudioMeasureEvent, next: () => Promise<AudioMeasureResult>, ): Promise<AudioMeasureResult>
```

Types: [Agent](core.md) · [Scoped](scope.md)

Source: [`packages/gamedev/game-audio/src/types.ts`](../../packages/gamedev/game-audio/src/types.ts)

<a id="game-audioreveal--emit"></a>

#### `game-audio/reveal` — emit

An agent asked to play a sound to the user; the windows that may read the Session open it in the Session's Audio tab.

```ts cordis-catalog
/**
 * An agent asked to play a sound to the user; the windows that may read the Session open it in the Session's
 * Audio tab.
 * @mode emit
 * @param reveal - the Session and the sound.
 */
'game-audio/reveal'(reveal: AudioReveal): void
```

Source: [`packages/gamedev/game-audio/src/types.ts`](../../packages/gamedev/game-audio/src/types.ts)

<a id="game-engines-events"></a>

### `game-engines/*` events

<a id="game-engineschanged--emit"></a>

#### `game-engines/changed` — emit

The user's choice of game engines changed.

```ts cordis-catalog
/**
 * The user's choice of game engines changed.
 * @mode emit
 */
'game-engines/changed'(): void
```

Source: [`packages/gamedev/game-engines/src/index.ts`](../../packages/gamedev/game-engines/src/index.ts)

<a id="game-mcp-events"></a>

### `game-mcp/*` events

<a id="game-mcpactivity--waterfall"></a>

#### `game-mcp/activity` — waterfall

Collect the work of the game tools that stopping the Host would interrupt, as the Desktop app's automatic update restart reads it through `ctx.gameMcp.activity()` before it restarts the app: each listener puts its own entries before the entries of `next()`. This package adds the tool calls of connected agents (`connected-agents`).

```ts cordis-catalog
/**
 * Collect the work of the game tools that stopping the Host would interrupt, as the Desktop app's automatic
 * update restart reads it through `ctx.gameMcp.activity()` before it restarts the app: each listener puts its own
 * entries before the entries of `next()`. This package adds the tool calls of connected agents (`connected-agents`).
 * @mode waterfall
 * @param next - the entries of the remaining listeners.
 */
'game-mcp/activity'(next: () => Promise<readonly GameActivity[]>): Promise<readonly GameActivity[]>
```

Source: [`packages/gamedev/game-mcp/src/provider.ts`](../../packages/gamedev/game-mcp/src/provider.ts)

<a id="game-mcpproject-created--emit"></a>

#### `game-mcp/project-created` — emit

A connected agent's `create_game_project` created a game project, before the agent receives the result; a call that created none does not emit it.

```ts cordis-catalog
/**
 * A connected agent's `create_game_project` created a game project, before the agent receives the result; a call
 * that created none does not emit it.
 * @mode emit
 * @param created - the calling agent, the new folder, and the model the agent named.
 */
'game-mcp/project-created'(created: GameMcpProjectCreated): void
```

Source: [`packages/gamedev/game-mcp/src/provider.ts`](../../packages/gamedev/game-mcp/src/provider.ts)

<a id="game-mcpreveal--emit"></a>

#### `game-mcp/reveal` — emit

A connected agent's call asked the WASD Engine window to show a Session, such as the one whose game it started; the Host forwards it to the windows that may read the Session.

```ts cordis-catalog
/**
 * A connected agent's call asked the WASD Engine window to show a Session, such as the one whose game it
 * started; the Host forwards it to the windows that may read the Session.
 * @mode emit
 * @param sessionId - Session to show.
 */
'game-mcp/reveal'(sessionId: SessionId): void
```

Types: [SessionId](core.md)

Source: [`packages/gamedev/game-mcp/src/types.ts`](../../packages/gamedev/game-mcp/src/types.ts)

<a id="game-mcptool-result--emit"></a>

#### `game-mcp/tool-result` — emit

A connected agent's call of a provider tool finished, after its result was made; `search_game_tools`, `create_game_project`, a refused call, and a call of an unknown tool do not emit it.

```ts cordis-catalog
/**
 * A connected agent's call of a provider tool finished, after its result was made; `search_game_tools`,
 * `create_game_project`, a refused call, and a call of an unknown tool do not emit it.
 * @mode emit
 * @param result - the provider, tool, arguments, calling agent, Session, named model, whether the call failed or was
 *   cancelled, and the failure's code and message.
 */
'game-mcp/tool-result'(result: GameMcpToolResult): void
```

Source: [`packages/gamedev/game-mcp/src/provider.ts`](../../packages/gamedev/game-mcp/src/provider.ts)

<a id="godot-events"></a>

### `godot/*` events

<a id="godotprepare-project--parallel"></a>

#### `godot/prepare-project` — parallel

Let plugins finish project setup before the first play or client export imports its files.

```ts cordis-catalog
/**
 * Let plugins finish project setup before the first play or client export imports its files.
 * @param path - absolute project folder.
 * @param signal - cancellation of the operation that will import the project.
 * @mode parallel
 */
'godot/prepare-project'(path: string, signal: AbortSignal): void | Promise<void>
```

Source: [`packages/gamedev/godot/src/index.ts`](../../packages/gamedev/godot/src/index.ts)

<a id="godotrecord--waterfall"></a>

#### `godot/record` — waterfall

Ask the windows that may read a Session to encode a recording of its game into a video. Return the video's facts after uploading it to claim the request, or call `next()` to delegate. Scope-filtered dispatch (`@deepseek-ai/dsh-scope`): agent-scoped listeners receive only that agent.

```ts cordis-catalog
/**
 * Ask the windows that may read a Session to encode a recording of its game into a video. Return the video's facts
 * after uploading it to claim the request, or call `next()` to delegate. Scope-filtered dispatch
 * (`@deepseek-ai/dsh-scope`): agent-scoped listeners receive only that agent.
 * @param request - the recording, its frame rate and sheet, the size limit, the calling Agent, and the call's cancellation.
 * @mode waterfall
 */
'godot/record'( this: Scoped<Agent>, request: GodotVideoEncodeEvent, next: () => Promise<GodotVideoEncodeResult>, ): Promise<GodotVideoEncodeResult>
```

Types: [Agent](core.md) · [Scoped](scope.md)

Source: [`packages/gamedev/godot-protocol/src/types.ts`](../../packages/gamedev/godot-protocol/src/types.ts)
<!-- END GENERATED cordis-surface -->

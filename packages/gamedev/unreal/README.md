---
description: "Unreal Engine for the agent, for deployments and maintainers configuring how the unreal_project, unreal_run, unreal_play, unreal_logs, unreal_stop, unreal_tools, unreal_edit, unreal_python, and unreal_package tools find the user's own Unreal Engine 5.9 or install WASD Engine's own build of it, compile WASD Engine's plugin for the user's engine, start games and windowless editors on a Mac or a Windows PC, and package a game, or changing that plugin or that build."
kind: "package-reference"
---

# @deepseek-ai/dsh-unreal

English | [中文](README.zh.md)

## Summary

The Unreal plugin lets the agent make, edit, run, test, and package Unreal Engine 5.9 games while the user's [choice of engines](../game-engines/README.md) includes Unreal. It runs Unreal Engine without a window: the user's own installation, or on a Mac without one WASD Engine's own build, a fork of Unreal Engine maintained independently of Epic Games, downloaded once the user accepted Epic's license. The game plays in the Game tab, and a windowless editor changes levels, Blueprints, and assets. The Desktop app ships no part of Unreal Engine. Agents connected through WASD Engine's MCP server get the same tools.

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

The fork patch file [`game-tools.cordis.patch.yml`](../../bundle/web-app/wasdengine/game-tools.cordis.patch.yml) inserts this row into every Web and Desktop profile:

```yaml
- id: unreal
  name: '@deepseek-ai/dsh-unreal'
  config:
    dataRoot: !!js dshHomePath('unreal')
```

The plugin needs the `godot` row, whose service runs its games and shows them in the Game tab, and the `game-engines` row, which holds the user's choice. Without the `gameMcp` service, connected agents get no tools; without an `attachments` service, or with a model that takes no images, results have no pictures.

| Option | Default | Meaning |
|---|---|---|
| `dataRoot` | required | Absolute folder for WASD Engine's compiled plugin, its downloaded build of Unreal Engine, and the user's acceptance of Epic's license |
| `engineVersion` | `5.9` | The Unreal Engine release to use, `major.minor` |
| `engineRoot` | empty | Absolute folder that holds `Engine`, which also turns WASD Engine's own build off; empty looks where the Epic Games Launcher says it installed the engine, then in the launcher's usual folder, `/Users/Shared/Epic Games/UE_<version>` on a Mac and `C:\Program Files\Epic Games\UE_<version>` on Windows |
| `ownBuildVersion` | `5.9.0-wasd.1` | The version of [WASD Engine's own build](#own-build) |
| `ownBuildManifestUrl` | empty | URL of the build's manifest, which [`BUILD.md`](../../../wasdengine/unreal/BUILD.md#manifest-and-archives) describes; empty offers no build |
| `ownBuildManifestSha256` | empty | SHA-256 of that manifest, in lowercase hexadecimal; empty takes the manifest unchecked |
| `engineArgs` | `[]` | More command-line options for every game and editor that starts |
| `width`, `height` | `1280`, `720` | Size of the game's picture in pixels when a start names none |
| `maxFps` | `60` | Most frames per second of a game; a project's own lower limit stays |
| `streamFps` | `60` | Frames per second, 1 to 60, that a window gets which cannot show [the game's own picture](#the-game), as every window on Windows |
| `streamMaxWidth` | `1920` | Largest width of those frames in pixels, 64 to 4096 |
| `startTimeoutMs` | `1200000` | Deadline of a game's or an editor's start, 20 minutes, since the first start of a project compiles its shaders |
| `stopGraceMs` | `15000` | Grace between asking a process to end and ending it |
| `callTimeoutMs` | `600000` | Deadline of one call of the editor's tools; the editor ends when it passes |
| `editorIdleMs` | `600000` | How long an unused windowless editor stays |
| `maxEditors` | `2` | Most windowless editors at once; each takes several GB of memory |
| `buildTimeoutMs` | `3600000` | Deadline of compiling WASD Engine's plugin or a project's C++ code, and of unpacking one archive of WASD Engine's build |
| `packageTimeoutMs` | `7200000` | Deadline of packaging a game |
| `checkIntervalMs` | `5000` | Time between two looks for an Unreal Engine, an Xcode, or a Visual Studio that the user installs |
| `outputBytes` | `8388608` | Bytes of output kept per stream of a process |

The limits of game runs, such as how many run at once and the memory that a start needs, are those of the [`godot` row](../godot/README.md#use-this-package).

<a id="what-the-user-installs"></a>
### Which Unreal Engine runs

Unreal runs on Macs with Apple silicon and on Windows PCs with an Intel or AMD processor. Where the user installed two things, the engine and the compilers of their system, the plugin uses those:

- **Unreal Engine 5.9** with the [Epic Games Launcher](https://www.unrealengine.com/download), under Epic Games' license. The installation's option "Templates and Feature Packs" holds the templates that new projects start from.
- **Xcode** on a Mac, from the App Store, opened once so that its license is accepted. Unreal compiles code and shaders with it; Apple's command line tools alone are not enough. Unreal Engine 5.9 accepts Xcode 15.2 to 27.9.
- **[Visual Studio](https://visualstudio.microsoft.com/downloads/) 2026, or 2022 from version 17.14**, on Windows, with the workloads "Desktop development with C++", "Game development with C++", and ".NET desktop development". Visual Studio 2026 also needs "MSVC Build Tools v14.50 for x64/x86" from its individual components: its workloads bring along the newest compiler, while Unreal Engine 5.9 is made for 14.50 and refuses 14.51. The free Community edition is enough. The plugin looks for a Visual Studio with a C++ compiler; a build that misses another part fails and says what to add.

Once the user chooses Unreal, the plugin looks for both every `checkIntervalMs` and then compiles its own plugin for the engine's build into `<dataRoot>/plugin/<build>-<hash>/`, about 20 seconds on an Apple M5 Max, after downloading Apple's Metal compiler when Xcode lacks it. An update of Unreal Engine or of WASD Engine's plugin compiles it again and deletes the old folder. Nothing changes in the engine's folder besides the files that Unreal's own tools write there, and nothing in a project refers to WASD Engine.

<a id="own-build"></a>

On a Mac that lacks either, the plugin installs WASD Engine's own build of Unreal Engine 5.9.0 instead, which [`wasdengine/unreal/BUILD.md`](../../../wasdengine/unreal/BUILD.md) describes. It needs neither Epic's launcher nor Xcode, and holds no compiler, so its games are made with Blueprints alone. The engine's card in the introduction and in Settings › General first links Epic's license and asks the user to accept it; the plugin records that in `<dataRoot>/agreement.json`, and a new version of the license, or a record that cannot be read, asks again. Then it downloads 1.48 GB from the manifest at `ownBuildManifestUrl` into `<dataRoot>/engine/`, with WASD Engine's plugin already compiled, which takes about 9 GB free while it installs and 5.4 GB afterwards; an update of WASD Engine whose plugin changed downloads only the plugin, and a build that another Host installed meanwhile stays, with this plugin added. A source checkout uses a build in the package's `runtime/darwin-arm64/` before it downloads one. Once the user installs both Unreal Engine and Xcode, those win. Windows PCs get no such build.

| State | Meaning | [The card of the engine](../game-engines/README.md#what-a-state-shows) |
|---|---|---|
| `unsupported` | Neither a Mac with Apple silicon nor a Windows PC with an Intel or AMD processor | `unsupported` |
| `missing`, needs `engine`, `xcode`, or `visualStudio` | The user has yet to install it | `missing` with what it needs |
| `installing`, phase `external` | The Epic Games Launcher is installing the engine | `installing` |
| `uncompiled` | Both are there; the plugin is not compiled for this build yet | `missing` |
| `installing`, phase `preparing` | The plugin compiles | `installing` |
| `missing`, needs `agreement` | WASD Engine's own build waits for the user to accept Epic's license, with the download's size once the manifest is read | `missing` with the license's link and **Accept and install** |
| `downloadable` | The user accepted the license; the build is about to download | `missing` |
| `installing`, phase `downloading` or `extracting` | The build downloads, with the bytes received, or unpacks | `installing` with its progress |
| `ready` | Games and the editor can start | `ready` with the engine's version, and with WASD Engine's own build the license's link and the words that it is a fork |
| `failed` | Compiling failed, and the message quotes the compiler's errors, WASD Engine's build did not download or unpack, or something kept the plugin from looking, such as a full disk | `failed` with **Try again** |

A tool call that finds the plugin uncompiled compiles it first; with a missing engine or missing compilers it fails and says what the user must install. Before the user accepted Epic's license it fails and says that only the user can accept it, in Settings › General, and while the build downloads it says to try again in a few minutes.

### The tools

| Tool | What it does |
|---|---|
| `unreal_project` | Creates a project from one of Epic's templates, `first_person`, `third_person`, `top_down`, `vehicle`, or `blank`, with one of the template's variants, such as `Combat`, or in C++ with the user's own engine, as the editor's project browser does. The game opens the variant's map. It refuses a folder that holds a project |
| `unreal_run` | Starts or restarts the game in the Game tab, after compiling the project's C++ code, optionally with another map, size, sound, or command-line options, and returns a picture on request |
| `unreal_play` | Tests the game in one call: starts it, or restarts it when project files changed, then runs up to 32 steps of input events, Python, or a console command, each with a wait and a shot, and returns the steps' values, the new errors and warnings, and one picture with every shot as a numbered tile |
| `unreal_logs` | Reads what Blueprints and the project's own C++ code printed, errors, and warnings |
| `unreal_stop` | Stops the game, and on request the project's windowless editor |
| `unreal_tools` | Lists, searches, and describes the editor's own tools, 2,354 in 119 groups in Unreal Engine 5.9.0 |
| `unreal_edit` | Runs up to 40 calls of those tools in order, stops at the first that fails, and saves what changed |
| `unreal_python` | Runs Python with the `unreal` module in the editor, saving what changed, or in the running game |
| `unreal_package` | Packages the game as an app on a Mac or as a folder with an `.exe` on Windows, for players or with the console and the log |

A call names its project by the folder of the `.uproject` file, or of one above it, relative to the Session's working directory; without `project` the nearest one counts, up to three folders down.

WASD Engine's own build compiles nothing. Before Unreal starts, the plugin refuses a project with C++ code, or one that turns on a plugin that the build lacks, and says what to change; `unreal_package` also refuses a plugin whose code the build's game program lacks.

<a id="the-game"></a>
### The game

A game is a run of the [Godot plugin](../godot/README.md#other-engines), one per Session, so the Game tab shows, plays, pauses, steps, and stops it, and **Play** there starts the project that the Session's folder holds. It is the project's game in the uncooked engine, `UnrealEditor-Cmd -game`, with the editor-only Python module. A game that an agent starts is muted unless the call passes `muted: false`; one that the user starts has sound.

The Mac's Desktop app shows the game's own picture, without copying it. On Windows, and in a browser on any system, the Game tab draws the frames that the game sends instead, `streamFps` a second and at most `streamMaxWidth` wide, lossless while that keeps up, as the [`streamLossless`](../godot/README.md#use-this-package) of the `godot` row decides. A game of 1280x720 on an Apple M5 Max sent about 40 a second.

The first start of a project compiles every shader it draws with, while the game stands still: 3 minutes 36 seconds for the First Person template on an Apple M5 Max with an empty shader cache, and 9 seconds for the next start. The game counts as running once 20 frames in a row lacked nothing, or after 60 frames.

<a id="the-editor"></a>
### The windowless editor

`unreal_tools`, `unreal_edit`, and `unreal_python` use one windowless editor per project, which starts in 13 to 20 seconds and stays for the next call. Calls for the same project wait for each other. The editor ends after `editorIdleMs` without a call, with `unreal_stop`, and when another project needs one while `maxEditors` run; a call fails when all of those are at work. When the project file, a file under `Config/` or `Source/`, or such a file of the project's plugins changed since the last call, the next call starts it again, after compiling C++ code. Each call saves every changed asset and level unless it passes `save: false`, and names what it saved and what is not on disk.

Windows locks the libraries of a running program, so a build of the project's C++ code or of a packaged game first ends a windowless editor whose project changed since its last call.

The user can have the project open in Unreal Editor at the same time; that editor does not notice changes of levels it has open, and both write the same files. On Windows, the C++ code of such a project does not compile until the user closes it there, as the failed build says.

### Packaging

`unreal_package` builds, cooks, and stages the project with Unreal's own tool and leaves the game in a folder named `<project folder> builds` beside the project's, or in the folder that the call names. On a Mac it is the app `<Project>.app`. On Windows it is the folder `<Project>`, which players need as a whole: the `.exe` that starts the game, the game's files, and Microsoft's installer of the libraries that it needs, which the game starts where they are missing. A failed build leaves an earlier game as it was, and so does a packaged game that still runs on Windows, which the call says. The packaged game holds nothing of WASD Engine.

With WASD Engine's own build, packaging cooks and stages the game with the build's game program instead of compiling one, and the plugin puts the app together as Xcode would: `Info.plist` with the game's name and the identifier that `BundleIdentifier` under `[/Script/MacTargetPlatform.XcodeProjectSettings]` of the project's `Config/DefaultEngine.ini` names, the program as `Contents/MacOS/<Project>`, the staged files under `Contents/UE`, and a signature without an identity, with Epic's sandbox entitlements. Such a game needs a Mac with an M2 or later and macOS 15, because Epic's templates target shader model 6.

The game carries no developer's signature. macOS refuses it on Macs that download it until the user signs it with an Apple developer account and has Apple notarize it, and Windows warns players who download it of an unknown publisher. The game holds Unreal Engine, so Epic Games' license decides what the user owes for a game they sell.

### Connected agents

The provider `unreal` offers the nine tools through [WASD Engine's MCP server](../game-mcp/README.md). Each takes `project`, an absolute path that later calls default to, and `session`, a name that gives agents sharing a connection games of their own. The provider reports `ready` also while the plugin is uncompiled or compiles, because a call waits for that. While the Epic Games Launcher installs the engine, or WASD Engine downloads its build, it is `starting`, and with a missing engine or missing compilers, or before the user accepted Epic's license, `unavailable`, with what the user must do.

### Failure codes

Expected failures are `UnrealError`s, whose message says what to do:

| Code | When |
|---|---|
| `UNREAL_ARGUMENT` | An argument cannot be used, such as C++ with WASD Engine's own build, or another version of Epic's license than the current one |
| `UNREAL_UNAVAILABLE` | Unreal Engine, Xcode, or Visual Studio is missing, the user has not accepted Epic's license for WASD Engine's own build, the engine is installing, downloading, or incomplete, WASD Engine's plugin did not compile, or the computer cannot run Unreal |
| `UNREAL_PROJECT` | No project in the folder, a folder that cannot take a new one, or a project that WASD Engine's own build cannot run or package |
| `UNREAL_BUILD` | The project's C++ code did not compile, with the compiler's errors, the game was not packaged, or its app was not signed |
| `UNREAL_EDITOR` | The windowless editor did not start, ended, or refused a request |
| `UNREAL_NOT_RUNNING` | The Session runs no Unreal game, or the game ended while it started, with the end of its log |

### What a process may reach

Every game and editor connects to the plugin over a loopback port with a random token of its own, and ends when that connection ends. The editor's own MCP server, which would answer any program on the computer without a password, stays off, and so do the usage statistics that the editor sends Epic Games and its search for other Unreal programs on the network. The build tools compile on this computer alone, without asking others to help. When Unreal crashes, it sends Epic Games a report unless the user turned that off in Unreal Editor, in the preferences under **Privacy > Bug Reports**: a process that decides otherwise for itself would restart the cache server that it shares with the user's editor. Unreal's output and its tools' results go to the model that the Session uses; see [Epic Games' license](#epics-license) about that.

<a id="epics-license"></a>
### Epic Games' license

The user accepts Epic Games' license when they install Unreal Engine, and it applies to what they do with it through WASD Engine. WASD Engine's own build asks the user to accept it before the download, on the engine's card, which links the agreement of December 10, 2026; only the user can, and its section 2 counts downloading or using the engine through an AI agent as agreement. The build calls itself a fork of Unreal Engine maintained independently of Epic Games on that card and in `unreal_run`'s result, as section 7 asks, and carries the agreement and a notice. Publishing it has conditions that [`BUILD.md`](../../../wasdengine/unreal/BUILD.md#release) lists, and nothing publishes it yet. At each start, the engine's tools for agents print that what they send to a language model is Epic's "Licensed Technology", and that the user must ensure that the model's provider does not train on it. They cite section 6(e) of the Unreal Engine End User License Agreement, which the agreement of December 10, 2026 does not have. The Desktop app adds no part of the engine to its own distribution: only `plugin/`, the source code of this package's own plugin.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The package has two halves. The TypeScript half finds the engine, compiles, starts processes, and defines the tools. The C++ half, in `plugin/`, is an Unreal plugin that every game and editor loads with `-PLUGIN=`, so no project lists it. It connects to the port that its command line names and speaks the harness protocol of the [Godot runner](../godot/README.md#understand-the-implementation), version 3: frames of one JSON message each, after a hello with the token.

In a game the plugin answers `input`, `wait`, `step`, `pause`, `resume`, `screenshot`, `stream`, `pace`, `cancel`, `eval`, and `quit`. On a Mac it draws the game into surfaces that the Desktop app's window shows without copying them, through the same macOS layer as Godot games; on Windows it draws into textures of its own. To every window that shows no layer it sends encoded frames, which it reads back from the graphics card. It presses keys and moves a pointer of the game's own through Slate, Unreal's UI framework, so it never reads or moves the computer's pointer. On Windows it asks the system for full speed and exact timers, which Windows promises only to programs that the user sees or hears. `eval` runs a console command or Python. In an editor it answers `tools`, `tool`, `eval`, and `quit`: the first two go to Unreal's toolset registry, the list of tools that Epic's own agent support uses.

With WASD Engine's own build, every process gets `DEVELOPER_DIR` pointing at one of the build's stand-ins for Xcode, as [`BUILD.md`](../../../wasdengine/unreal/BUILD.md#the-build) describes. Every process starts with `-AgentMode`, which keeps Unreal from opening a window, a dialog, a splash screen, a Dock icon, or a taskbar entry, and with its log on stdout, from which the plugin takes errors that the C++ half could not send, such as a crash with its call stack. The log that the tools and the Game tab show holds Blueprint and Python output, the categories that the project's own C++ code declares, and the engine's errors and warnings, without those about the editor's own features, how long loading took, or the sample rate of the sound device, which every start on a Mac reports as unreadable while the sound plays.

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Configuration, the engine's registrations with the Game tab and the choice of engines, and the tools while the user chose Unreal |
| [`src/platform.ts`](src/platform.ts), [`src/developer-tools.ts`](src/developer-tools.ts) | Everything in which Unreal differs between a Mac and a Windows PC, and finding Xcode or Visual Studio |
| [`src/installation.ts`](src/installation.ts) | How far Unreal is usable, the watch for an engine and the compilers, the compiled plugin, and the acceptance of Epic's license |
| [`src/own-build.ts`](src/own-build.ts), [`src/own-project.ts`](src/own-project.ts) | Finding, downloading, and installing WASD Engine's own build, and the projects that it runs and packages |
| [`src/views.ts`](src/views.ts) | The installation as the engine's card and the Game tab show it |
| [`src/engine.ts`](src/engine.ts) | Finding the installed engine in the Epic Games Launcher's records |
| [`src/launch.ts`](src/launch.ts) | The command lines of games and editors |
| [`src/project.ts`](src/project.ts), [`src/templates.ts`](src/templates.ts) | Finding and reading projects, changed files, and new projects from templates |
| [`src/build.ts`](src/build.ts), [`src/build-tools.ts`](src/build-tools.ts), [`src/command.ts`](src/command.ts) | Compiling a project's C++ code, packaging, and running Unreal's build tools |
| [`src/editor.ts`](src/editor.ts), [`src/connection.ts`](src/connection.ts), [`src/toolsets.ts`](src/toolsets.ts) | The windowless editors, their loopback connection, and the search of the editor's tools |
| [`src/game-tools.ts`](src/game-tools.ts), [`src/play.ts`](src/play.ts), [`src/input.ts`](src/input.ts), [`src/game.ts`](src/game.ts) | The tools that make, run, and test a game |
| [`src/editor-tools.ts`](src/editor-tools.ts) | The tools that use the editor, and `unreal_package` |
| [`src/report.ts`](src/report.ts), [`src/log.ts`](src/log.ts), [`src/pictures.ts`](src/pictures.ts) | Errors and warnings in results, errors in Unreal's printed log, and images |
| [`src/mcp.ts`](src/mcp.ts), [`src/prompt.ts`](src/prompt.ts) | The provider for connected agents, and the guide of both kinds of agents |
| [`plugin/Source/WasdEngine/Private/`](plugin/Source/WasdEngine/Private) | The C++ half: the connection, the game's and the editor's requests, picture, input, log, and Python |
| [`wasdengine/unreal/`](../../../wasdengine/unreal) | How WASD Engine's own build is made, packed, and published |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

These pages cover the services that the plugin builds on.

- [game-engines](../game-engines/README.md) — the choice of engines, its step in the Desktop introduction, and its row in Settings.
- [godot](../godot/README.md#other-engines) — the runs, the Game tab, and the harness protocol that Unreal games share with Godot games.
- [game-mcp](../game-mcp/README.md) — the MCP server for connected agents.
- [Game tools subsystem page](../../../docs/subsystems/gamedev.md) — how the game tools fit together.
- [`tests/unreal-engine.e2e.ts`](tests/unreal-engine.e2e.ts) — the tools on a real Unreal Engine.
- [`wasdengine/unreal/BUILD.md`](../../../wasdengine/unreal/BUILD.md) and [`tests/own-build.e2e.ts`](tests/own-build.e2e.ts) — WASD Engine's own build, and the tools on it.

-----

<a id="model-experience"></a>
## Model Experience

### System prompt

#### What the model sees

While the user's choice of engines includes Unreal, the `unreal` section, under `# Unreal Engine`, says what the tools are for, the order of the work, how to bring in assets, that binary assets are never written by hand, Unreal's units, how long a first start takes, and what Unreal games cannot do in WASD Engine yet.

##### The `unreal` section

```markdown
# Unreal Engine
The unreal_* tools make, edit, run, and test Unreal Engine 5.9 games: a folder with a .uproject file. Everything runs on the user's computer without a window, and the game plays in the Game tab, where the user watches and plays it.
1. Start a new game with unreal_project: pick the template closest to it. Its level, character, camera, and input work at once, so change them instead of making your own.
2. Change levels, actors, Blueprints, materials, and UI with the editor: unreal_edit runs its own tools, which unreal_tools finds, and unreal_python runs Python with the unreal module, for loops and for what the tools lack. Both save what they changed. Never write .uasset or .umap files yourself: they are binary. Edit Config/*.ini and C++ files as text; the editor starts again with them by itself.
3. Bring in models, textures, and sounds you made or downloaded as .glb, .png, and .wav files, with unreal_python:
task = unreal.AssetImportTask(); task.filename = '/absolute/model.glb'; task.destination_path = '/Game/Models'; task.automated = True; task.save = True
unreal.AssetToolsHelpers.get_asset_tools().import_asset_tasks([task]); list(task.imported_object_paths)
4. Write the game's logic in Blueprints through unreal_edit. C++ needs an Unreal Engine that the user installed from Epic Games, with Xcode or Visual Studio, and unreal_project refuses cpp true without one: in a project made with cpp true, put classes under Source, and the next run or edit compiles them and reports the compiler's errors.
5. Test with unreal_play: it restarts the game when files changed, then plays your steps with keys, mouse, and code, and shows the shots. Test a whole feature per call and fix every error it reports. Its python sets properties by assignment, such as pc.show_mouse_cursor = True: set_editor_property counts as an edit in the editor and resets parts of a running object. unreal_run only starts the game.
Unreal measures in centimeters, with Z up and X forward; rotations are roll, pitch, yaw in degrees. The first start of a project takes minutes while shaders compile; later ones take seconds.
Unreal games cannot yet be shared or released on WASD Engine, use its add-ons or multiplayer servers, or be recorded: unreal_package makes an app on a Mac and a folder with an .exe on Windows.
```

#### Token effect

The section comes to about 2,300 characters.

#### KV Cache effect

The section is static, so it stays in the cached system prompt; a change of the user's choice of engines adds or removes it, and the next request then starts a new prefix.

### Tool declarations

#### What the model sees

The nine `unreal_*` tools above, each with the optional `project`. `unreal_play` describes the events of a step, which press keys by their Unreal names, move the mouse, use a gamepad's sticks, or type text, and its Python and console steps. A connected agent sees the same tools with `project` as an absolute path, required for `unreal_project`, and `session`.

#### Token effect

The declarations come to about 10,800 characters of JSON, and 13,600 for connected agents; the provider's line and the mention of `unreal_project` in the first step add about 100 characters to the MCP server's instructions, and its guide, about 2,700, comes in the result of `search_game_tools` with `plugin` `unreal`.

#### KV Cache effect

The declarations are static, so they stay in the cached tool prefix until the user's choice of engines adds or removes them.

### Tool results

#### What the model sees

A result says in one line what happened, such as `HillRun runs in Unreal Engine 5.9.0, map /Game/ThirdPerson/Lvl_ThirdPerson, at 1280x720, muted.`, followed by the new errors and warnings of the game or the editor, at most 12 different ones with how often each was logged. `unreal_play` lists its steps with their values and printed lines, `unreal_edit` its calls with their results, and both how many did not run after a failure. Results that changed the project name the saved assets and those that are not on disk. Pictures of the game come as one JPEG of at most 1,568 pixels a side, several shots as numbered tiles of it, and images that the editor's tools return as PNG files. A failed compilation quotes the compiler's errors, and a game or an editor that ended quotes the end of its log.

#### Token effect

A step's value is at most 1,500 characters, the result of an editor tool or of a script 4,000, a listed error 600, and a log read at most 500 entries of 1,000 characters each, 50 unless the call asks for more. `unreal_tools` lists at most 60 tools, 12 unless the call asks for more.

#### KV Cache effect

Append-only in the conversation.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits define what Unreal games can do in WASD Engine; they are current package constraints.

- **Windows is untested on a real PC** — the specs play both systems with a stand-in engine, and the e2e test ran on a Mac, where it covers the build tools' start and the streamed picture that Windows uses. The C++ half has not been compiled for Windows.
- **Two kinds of computers** — on Linux, on Intel Macs, and on Windows PCs with an ARM processor the engine is `unsupported`.
- **WASD Engine's own build is unpublished, for Macs alone, and for Blueprints alone** — `ownBuildManifestUrl` stays empty until a release, which needs Epic's Release Form and answers that [`BUILD.md`](../../../wasdengine/unreal/BUILD.md#release) lists. Windows PCs need Unreal Engine and Visual Studio, and C++ code and plugins that the build lacks need the user's own engine.
- **The build is untested on an M1 and on macOS 14** — such a Mac runs games with shader model 5 and Metal source code, which the tests played only on an Apple M5 Max with macOS 27; its packaged games need an M2 and macOS 15.
- **The acceptance of Epic's license stays on the computer** — WASD Engine keeps no record of it elsewhere.
- **The Windows firewall can ask about Unreal once** — Unreal starts `zenserver`, the cache that all its programs on the computer share, and Windows may ask the user whether others on the network may reach it. Games and editors work with either answer, because they reach it on the same computer.
- **One release** — the plugin uses Unreal Engine 5.9. Another release needs `engineVersion` and a C++ half that compiles with it; the toolset registry and `-AgentMode` are new in 5.9.
- **No way onto WASD Engine's services** — Unreal games cannot be released or shared on Explore, exported for Web or phones, use WASD Engine's add-ons or multiplayer servers, or be recorded for a devlog or a preview.
- **No performance or sound measurements** — `unreal_play` runs `stat` console commands, but nothing profiles a game or captures its sound as `godot_performance` and `godot_audio` do.
- **Packaged games run on the system that made them, and are unsigned** — a Mac makes apps for Macs and a Windows PC games for Windows; signing with a developer's certificate, and on a Mac notarization, are left to the user.
- **The first start of a project takes minutes** — the Game tab says that the game is starting and why that can take minutes, but shows no progress, and nothing compiles shaders ahead.
- **Very large worlds open slowly in the editor** — the windowless editor loads every object of a World Partition level, because objects that it has not loaded are missing from what the tools and scripts see. A world too large for that needs `engineArgs` with `-ini:EditorSettings:[/Script/WorldPartitionEditor.WorldPartitionEditorSettings]:bEnableLoadingInEditor=True`, and then the agent loads regions itself.
- **History and backups only in a game project's folder** — WASD Engine keeps both for an Unreal project that begins in the folder of one of its game projects, not for one opened from elsewhere.
- **Two editors can overwrite each other** — nothing stops the user's own Unreal Editor and the windowless one from saving the same asset.
- **No check of free space or memory for the editor** — a windowless editor starts whatever memory is free, and the engine's and a project's caches grow in Unreal's own folders.
- **Python files in the engine's folder** — Unreal's own build tools write logs and compiled Python files there, as they do when the user runs them.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

No runner of CI has Unreal Engine, so the specs use a program that plays its part, `tests/fixtures/fake-unreal.mjs`, and neither CI nor the packaging of the Desktop app compiles the C++ half. After changing `plugin/`, run the tools on a real engine; the second folder keeps the compiled plugin and the shaders for the next run, and the user's own shader cache stays as it is:

```bash
WASD_UNREAL_DIR='/Users/Shared/Epic Games/UE_5.9' WASD_UNREAL_CACHE_DIR="$HOME/Library/Caches/wasd-unreal-e2e" pnpm exec vitest run --config vitest.e2e.config.ts packages/gamedev/unreal/tests
```

On Windows, in PowerShell:

```powershell
$env:WASD_UNREAL_DIR = 'C:\Program Files\Epic Games\UE_5.9'; $env:WASD_UNREAL_CACHE_DIR = "$env:LOCALAPPDATA\wasd-unreal-e2e"
pnpm exec vitest run --config vitest.e2e.config.ts packages/gamedev/unreal/tests
```

WASD Engine's own build has a suite of its own, which installs it through a loopback server from the folder in which `wasdengine/unreal/build.sh` made it. Move a build out of `runtime/` first, and on a Mac with Xcode run it in a `sandbox-exec` profile that denies `/Applications/Xcode.app`, `/Library/Developer`, and `/Users/Shared/Epic Games`, so that the plugin sees what other Macs see:

```bash
WASD_UNREAL_RELEASE_DIR="$HOME/unreal-build/release" pnpm exec vitest run --config vitest.e2e.config.ts packages/gamedev/unreal/tests/own-build.e2e.ts
```

The pictures of the tools and of the Web client come from copied frames, so a layer in the wrong place or of the wrong size shows only in the Desktop app: after changing `WasdGameViewMac.cpp`, look at the Game tab there. A game that starts with the argument `-WasdNoLayer` uses no layer on a Mac either, so its Game tab shows the frames that a Windows PC gets.

These points cost time to find:

- The plugin starts AutomationTool and UnrealBuildTool with the engine's own .NET. Epic's scripts `RunUAT` and `Build` only set the environment that `build-tools.ts` sets, and Windows runs scripts through `cmd.exe`, which changes arguments that hold a `%`, `^`, or `&`.
- On Windows, Unreal refuses a parameter or local variable that hides a member of its class, which Apple's compiler accepts. `#pragma clang diagnostic warning "-Wshadow-all"` after a file's includes shows them on a Mac.
- UnrealBuildTool refuses to compile while Live Coding is on in an editor that the user has open, unless it gets `-NoHotReloadFromIDE`.
- AutomationTool's `BuildCookRun -archive` finds no app of a project without C++ code and still exits with code 0, so `build.ts` takes the app from the staging folder.
- A window that never comes to the front makes Unreal mute the game and lower its frame rate; the C++ half reports the focus itself.
- Unreal ends a game whose main thread stands still for five minutes, which a first start exceeds; `-HangTimeout` raises that to `startTimeoutMs`.
- The editor answers `tools` with about 4 MB, which is why the connection takes frames of up to 64 MiB after the hello.
- Unreal adds up the values that it gets for one gamepad axis within a frame, so the C++ half sends each axis once a frame, after the frame's events.
- Unreal waits forever at its start for a plugin that a project turns on and the engine lacks, so the plugin reads a project's plugin list before it starts WASD Engine's own build.
- AutomationTool counts a project whose file names `"Modules"`, even an empty list, as one with C++ code, and then stops at staging with exit code 103 without a compiler; new projects get no empty list.
- An installed engine packages a Blueprint project that turns on plugins of its own through a temporary C++ target, which needs a compiler, except below a folder named `Templates`: `build.ts` packages the own build's games through a link `<work>/Templates/<Project>`.
- `FAssetCompilingManager` learns frame by frame which shaders, textures, and meshes a game needs, so the C++ half waits for frames that lacked nothing rather than for an empty queue. The temporal upscaler keeps stray bright pixels of the very first frame for about 20 frames.

</details>

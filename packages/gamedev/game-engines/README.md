---
description: "The game engines that users of WASD Engine build games with, for maintainers changing how Godot, Unreal Engine, or both are chosen in the Desktop introduction and in Settings › General, when a chosen engine installs, which engine's tools agents get, or how an engine's plugin registers its installation."
kind: "package-reference"
---

# @deepseek-ai/dsh-game-engines

English | [中文](README.zh.md)

## Summary

WASD Engine ships without a game engine. The user picks Godot, Unreal Engine, or both in the Desktop introduction, and can change the choice in Settings › General. This plugin saves the choice, has each chosen engine installed, and shows how the installation goes and what only the user can do, such as installing Unreal Engine from Epic Games or accepting Epic's license for WASD Engine's own build of it. The plugin of each engine registers how its engine installs, and gives agents its tools only while the user builds games with it.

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
- id: game-engines
  name: '@deepseek-ai/dsh-game-engines'
```

The window reads the settings of the entry `game-engines`, so the row keeps this id. The Host half needs `typert`, and the Settings service to save a choice.

| Option | Default | Meaning |
|---|---|---|
| `engines` | absent | The engines the user builds games with: `godot`, `unreal`, or `both`; absent or `null` before the user chose. The plugin writes the user's choice into the profile patch, and a running Host applies a change of it. |

Only the Desktop app shows the introduction. With another Host the user chooses in Settings › General; `engines: godot` in the profile patch installs Godot without that, when the Host starts.

### What a choice does

| Choice | Engines that install | Engines whose tools agents get |
|---|---|---|
| None yet | None by itself | Godot |
| `godot` | Godot | Godot |
| `unreal` | Unreal Engine | Unreal Engine |
| `both` | Both | Both |

A chosen engine that is missing, or whose last installation failed, installs when its plugin registers it, which happens at each start of the Host, and whenever the choice changes. The user goes on meanwhile. Turning an engine off withdraws its tools; it neither stops a running installation nor removes the engine's files, so turning the engine on again needs no second download.

What an installation does belongs to the engine's plugin: [`godot`](../godot/README.md) downloads the Godot runtime, and [`unreal`](../unreal/README.md) looks for the Unreal Engine and for the Xcode or Visual Studio that the user installed, and compiles WASD Engine's plugin for that engine, or on a Mac without them downloads WASD Engine's own build of Unreal Engine once the user accepted Epic's license.

<a id="the-introductions-step"></a>
### The introduction's step

The package fills the slot `settings.account.onboarding.engines`, which the [Desktop introduction](../../client/ui-settings-account/README.md#desktop-onboarding) shows as its `engines` step. The page has a card for each engine, Godot first, with what the engine is good for, its state, and a checkbox. Picking an engine saves the choice and starts the installation at once; picking it again takes it out of the choice. Continue shows once an engine is picked and does not wait for an installation. While no engine is picked, the Host keeps the last saved choice.

The Unreal Engine card shows Epic's Unreal Engine icon in black, the file of Epic's [Brand Hub](https://brand.epicgames.com) only scaled down, on the light tile of the Godot logo. Epic licenses its logo to licensees who enter its Unreal Engine Trademark License Agreement and allows it only with its trademark notice, word for word, so while that card shows, the page prints the notice under the row of Back and Continue, in Epic's English in every language.

An engine that cannot run on this computer has no checkbox and says so. On a computer that can run none of the engines, Continue shows without a pick. So it does while the window cannot read the engines from the Host; the page then says so, and shows them once it can.

### The row in Settings

Settings › General shows **Game engines** with the state of each engine and a switch. The last engine that is on stays on: its switch is disabled and says why as hover text. An engine that cannot run on this computer can be turned off but not on. Only the owner sees the row, so a LiveShare viewer does not, and it shows nothing while no plugin provides an engine.

<a id="what-a-state-shows"></a>
### What a state shows

| State | The card and the row say | The user can |
|---|---|---|
| `missing` | That the engine installs once it is picked | — |
| `missing`, needs `engine` | Which version of Unreal Engine to install | Open Epic Games' [download page](https://www.unrealengine.com/download) |
| `missing`, needs `xcode` | To install Xcode and open it once | Open Xcode's page in the App Store |
| `missing`, needs `visualStudio` | To install or update Visual Studio, and with which of its parts | Open Visual Studio's [download page](https://visualstudio.microsoft.com/downloads/) |
| `missing`, needs `agreement` | That WASD Engine installs its own build of the engine, a fork maintained independently of Epic Games, how much it downloads once known, and that the license applies to the user's games too | Read the license that `terms` links, and **Accept and install**, which calls `gameEngines/acceptTerms` with the license's version |
| `installing` | What the installation is doing, with a percentage and a bar while a download of known size runs | — |
| `ready` | The installed version, and for an engine with `terms` that it is WASD Engine's own build, a fork maintained independently of Epic Games | Read the license |
| `failed` | Why the installation stopped | Try again |
| `unsupported` | That the engine is not available on this computer yet | — |

The links and the buttons show only for a chosen engine, except the license's link.

### An introduction that never asked

An installation has no choice when its introduction ended before the introduction had this step, or never showed because the user had configured an API key. Its games are Godot games, so the window saves Godot as its choice once it has read the settings of both entries, and Godot installs without a question. A pick that the user makes at the same moment stays: the window's write names the revision of the settings it read, and the Host refuses it once the pick is saved.

### Register an engine

The plugin of an engine calls `ctx.gameEngines.provide()` with these members and disposes the registration through the returned function; a second provider of the same engine throws.

| Member | Meaning |
|---|---|
| `id` | `godot` or `unreal` |
| `view(signal)` | How far the engine is usable now, as a `GameEngineView`; a rejection shows the engine as `failed` with the error's message |
| `install(signal)` | Installs what WASD Engine can install by itself, or joins the running installation, and resolves with the view once that settled; a failure is a `failed` view, not a rejection, and `signal` ends the wait, not the installation |
| `accept(version, signal)` | Optional: records that the user accepted the license whose version the view's `terms` named, installs like `install`, and rejects another version |
| `watch(listener)` | Calls `listener` after each change of the view until the returned function is called |

The plugin asks `ctx.gameEngines.offers(id)` whether agents get the engine's tools, when it starts and on each `game-engines/changed` event. `ctx.gameEngines.chosen()` returns the engines the user chose, or `undefined` before a choice.

### Remotes

| Remote | Behavior |
|---|---|
| `gameEngines/follow` | Streams the choice and the view of each engine, now and after each change |
| `gameEngines/choose` | Saves one or both engines as the choice. It refuses an empty choice with `gateway/bad-request`, and fails with `game-engines/settings-unavailable` when the Host runs no Settings service or the plugin has no profile entry |
| `gameEngines/installEngine` | Installs an engine, or joins its running installation, and returns its view once that settled. It refuses an engine that no plugin provides with `gateway/bad-request` |
| `gameEngines/acceptTerms` | Records the user's acceptance of the license of an engine that WASD Engine installs itself, then installs it like `installEngine`. It refuses an engine without a license to accept, and another version than the current one, with `gateway/bad-request`; LiveShare viewers cannot call it |

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The choice lives in `engines`, a volatile field of the row's configuration. `choose` writes it through the Settings service, and the Loader then updates it in the running plugin, which tells its followers, emits `game-engines/changed`, and installs the chosen engines that are missing. A change made by hand in the profile patch takes the same path. When the plugin stops, its follow streams and its waits for installations end; an installation itself belongs to the engine's plugin.

The browser half mounts the `gameEngines` Remote and registers the step and the row for as long as the Peer may call `gameEngines/follow`. Both read one model, which follows the Host only while one of them shows. A pick shows at once, and picks are saved in their order; the model shows the pick until the Host's view has it, and goes back to the Host's choice with a message when the Host refused it.

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | The choice, the registered engines, the installation of chosen ones, and the Remotes |
| [`src/types.ts`](src/types.ts) | Wire types of the choice, an engine's state, its progress, and its license |
| [`src/client/mount.ts`](src/client/mount.ts) | The Remote's mount, the step's and the row's registrations, and Godot for an introduction that never asked |
| [`src/client/model.ts`](src/client/model.ts) | The follow stream, the user's picks, and their saves |
| [`src/client/EnginesStep.tsx`](src/client/EnginesStep.tsx) | The introduction's page |
| [`src/client/EnginesRow.tsx`](src/client/EnginesRow.tsx) | The row in Settings › General |
| [`src/client/EngineStatus.tsx`](src/client/EngineStatus.tsx) | An engine's state, its links, its retry, and the acceptance of its license |
| [`src/client/locales.ts`](src/client/locales.ts) | `gameEngines` dictionaries in eight languages |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

These pages cover the introduction around the step and what each engine installs and offers.

- [ui-settings-account](../../client/ui-settings-account/README.md#desktop-onboarding) — the Desktop introduction, its other steps, and its slots.
- [godot](../godot/README.md) — the Godot runtime, its download, and the Godot tools.
- [unreal](../unreal/README.md) — the Unreal Engine installation and the Unreal tools.
- [Game tools subsystem page](../../../docs/subsystems/gamedev.md) — how the game tools fit together.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through the plugins of the engines, [`godot`](../godot/README.md#model-experience) and [`unreal`](../unreal/README.md#model-experience), which give agents their tools and system prompt sections only while the user builds games with their engine.

#### KV Cache effect

A changed choice adds or removes the tool declarations and system prompt sections of an engine, so a running conversation loses its cached prefix at its next step; saving the same choice again and the progress of an installation change nothing in a request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits define which engines the user can choose and what the choice leaves to the user; they are current package constraints.

- **Two engines** — the package knows Godot and Unreal Engine; another engine needs its id in `GameEngineId`, its place in the order of `src/index.ts` and `src/client/model.ts`, an icon in `EnginesStep.tsx`, and its copy in every dictionary.
- **Unreal Engine needs the `godot` row** — its plugin runs its games through the service of that row, so a profile that disables the row has neither engine.
- **No check of free space before a pick** — the card names the space that Unreal Engine needs, and WASD Engine's own build compares it with the disk only when it installs.
- **Files stay** — turning an engine off removes none of its files: the Godot runtime stays in WASD Engine's data folder, and so does WASD Engine's own build of Unreal Engine, while the user removes their own Unreal Engine as they installed it, with Epic Games' launcher.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The window gives each Remote namespace a service object with members of its own, `install` among them, and refuses to mount a method of the same name, which stops the whole plugin in the window. The method is therefore `installEngine`.

</details>

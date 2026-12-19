---
description: "Find a Git program that runs without opening an installer: the Git runtime that the WASD Engine Desktop app ships for macOS and Windows, or a Git on PATH, as project history uses it."
kind: "package-reference"
---

# @deepseek-ai/dsh-git-runtime

English | [中文](README.zh.md)

## Summary

Find a Git that runs on the user's computer without installing anything. `resolveGit(['shipped', 'system'])` returns the Git runtime that the Desktop app ships in this package, else the first Git on `PATH` that runs; on macOS, `/usr/bin/git` counts only while developer tools are installed, because otherwise it opens Apple's installer. Project history runs its version stores with the Git it returns. The package starts no Git itself and changes no configuration.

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

This package is a dependency of the packages that run Git: it has no plugin entry and no `cordis.yml` row. [Project history](../project-history/README.md) is its consumer.

### Find a Git

```ts
import { resolveGit } from '@deepseek-ai/dsh-git-runtime'

const git = await resolveGit(['shipped', 'system'])
// { path: '/Applications/WASD Engine.app/.../runtime/darwin-arm64/bin/git', source: 'shipped', version: '2.56.1' }
```

`resolveGit(order, options)` tries the sources in the order given and returns the first `GitExecutable` found, or `undefined` when no source has one:

| Field | Meaning |
|---|---|
| `path` | Absolute path of the program to start |
| `source` | `shipped` for the Desktop app's runtime, `system` for a Git on `PATH` |
| `version` | Git's release, such as `2.56.1`, for a shipped runtime; a system Git is not asked |

A caller that needs a minimum release checks a system Git itself; project history requires Git 2.26.

### The shipped runtime

`findShippedGit(options)` reads `runtime/<platform>-<arch>/runtime.json` in this package, which the Desktop app's packaging stages and keeps outside `app.asar`. `shippedGitRuntimeRoot()` names that `runtime` folder and reads it from `app.asar.unpacked` when the package sits inside an Electron archive. A missing runtime returns `undefined`; a runtime whose `runtime.json` is unreadable, describes another platform or architecture, or names a program the runtime lacks throws an error, because a damaged runtime of the app must not pass silently to another Git. The runtime's `executable` is `bin/git` on macOS and `cmd/git.exe` on Windows, Git for Windows' program for other programs to start.

A source checkout installs a runtime there with `wasdengine/git/build.sh --install "$PWD/packages/gamedev/git-runtime/runtime"`; the folder is ignored by Git. [The Git runtime's build guide](../../../wasdengine/git/BUILD.md) describes the runtimes, their release, and how Desktop packaging ships them.

### A Git on the computer

`findSystemGit(options)` searches each absolute `PATH` entry, in order, for `git` (`git.exe` on Windows) that is a regular file this process may run. It skips entries inside the shipped runtime folder, which `findShippedGit` reports. On macOS, `/usr/bin/git` counts only while `xcode-select -p` exits with 0, which it does once developer tools are installed; the probe runs at most 5 seconds and ends early on `options.signal`. Without developer tools, `/usr/bin/git` opens Apple's dialog to install them, so the search goes on along `PATH`, where a Git from Homebrew or another installer may follow.

`GitLookupOptions` replaces this process's facts for tests and for callers that look up another platform's runtime: `runtimeRoot`, `platform`, `arch`, `env`, and `signal`.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

| Source | Role |
|---|---|
| [src/index.ts](src/index.ts) | The three lookups, `shippedGitRuntimeRoot`, and the `runtime.json` check |
| [tests/git-runtime.spec.ts](tests/git-runtime.spec.ts) | Lookups against runtime folders and `PATH` entries in a temporary folder |

The `runtime.json` check accepts `format` 1, a non-empty `version` and `git`, the asked `platform` and `arch`, and an `executable` that is a relative path with `/` separators and no empty, `.`, or `..` part. Desktop packaging checks every file of the runtime against the digests that `runtime.json` lists before it ships the runtime; the lookup does not read them again.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Project history](../project-history/README.md) runs its version stores with the Git that `resolveGit` finds.
- [The Git runtime's build guide](../../../wasdengine/git/BUILD.md) describes how the runtimes are built, tested, released, and staged.

-----

<a id="model-experience"></a>
## Model Experience

None, as this package only finds a Git program for other packages and registers nothing that reaches a model request.

#### KV Cache effect

Finding a program adds no model input, so provider cache reuse is unaffected.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **No runtime ships yet** — Desktop packaging stages the runtime only once its first release is published and pinned (`wasdengine/git/BUILD.md`, Release); until then, project history uses a Git on `PATH`, and a Mac without developer tools or another Git keeps no versions.
- **No Linux runtime** — on Linux the lookup finds only a Git on `PATH`, which Linux distributions ship.
- **A system Git's release is not checked here** — `findSystemGit` reports the first Git on `PATH` that runs, whatever its release; callers that need a minimum release, such as project history, ask it themselves.
- **MinGit's own configuration** — the Windows runtime is MinGit unchanged: its system configuration includes that of a Git installed under `C:\Program Files`, and it holds Git Credential Manager, which can open a sign-in window. A caller that must not read the computer's Git configuration or prompt sets `GIT_CONFIG_NOSYSTEM`, `GIT_CONFIG_GLOBAL`, and `GIT_TERMINAL_PROMPT=0`, as project history does; agent shells do not get the shipped Git on their `PATH`.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>

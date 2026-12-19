# LibGodot runtime

The Godot plugin (`@deepseek-ai/dsh-godot`) runs and tests games through LibGodot: Godot Engine 4.8 built as a shared library and hosted by `godot_runner`, a small C program. A runtime is one runner, one library, and a `runtime.json` that names and hashes both. The plugin loads it from `<dataRoot>/runtime/<version>/`, where it installs the release that it pins; the Desktop app ships no runtime. This directory holds the runner, the Godot patches, and the scripts that build, package, install, and publish runtimes.

| Path | Role |
|---|---|
| [godot_runner.c](godot_runner.c) | Source of the runner. |
| [patches/](patches) | Changes to Godot's source, applied in file-name order. |
| [build.sh](build.sh) | Builds, packages, and optionally installs the runtime of the current platform. |
| [runtime.py](runtime.py) | Packages, installs, merges, and verifies runtime archives for `build.sh` and the release workflow. |
| [test_runtime.py](test_runtime.py) | Tests of `runtime.py`. |
| [test_runner.py](test_runner.py) | Tests of the runner, which run it with [stub_libgodot.c](stub_libgodot.c), a stand-in for LibGodot. |
| [test_patches.py](test_patches.py) | Tests of the patch series: its order, each hunk's line counts, what patch 0004 guarantees the harness, and the XML escaping of patches 0005 and 0006. |
| [wasd-libgodot.yml](../../.github/workflows/wasd-libgodot.yml) | Builds every platform and publishes the release. |

## The runner

`godot_runner --libgodot <library> [--parent-pid <pid>] -- <Godot arguments>` loads the library and creates the one Godot instance that a process can hold from the arguments after `--`. It then calls `GodotInstance.iteration()` until the game quits, the runner receives SIGINT or SIGTERM (a console control event on Windows), or the process that `--parent-pid` names exits. Godot's output goes to the runner's stdout and stderr. Godot reads its arguments as UTF-8, so on Windows, where the C runtime passes programs their arguments in the ANSI code page, the runner converts its UTF-16 command line to UTF-8 and loads the library by its UTF-16 path.

On Windows, the runner first turns off the dialogs of a crash for its process: `SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX)`, and `WerSetFlags(WER_FAULT_REPORTING_NO_UI)` where Windows Error Reporting is present. A crashed game then ends at once instead of staying open and silent behind an error or "stopped working" window until someone closes it.

On macOS and Linux, `--parent-pid` must name the runner's parent process; on Windows it can name any process, because the Host's subprocess service can start the runner through a helper process there. A thread of the runner watches that process. When the process exits, the thread stops the game as SIGTERM does, and terminates the runner when the engine has not shut down 3 seconds later, for example because a script never returns.

The runner exits with 0 after the game quits or a stop request ends it, 2 on a usage error, including a `--parent-pid` that names a running process other than the parent on macOS and Linux, 3 when the library cannot be loaded or is not a LibGodot build, 4 when Godot cannot create an instance from the arguments, 5 when the instance does not start, and 6 when the `--parent-pid` process is not running or cannot be watched, or the engine does not shut down within 3 seconds after it exits. LibGodot does not report the game's own exit code. The header comment of `godot_runner.c` describes the runner in full.

## The patches

Upstream LibGodot on macOS always creates `OS_MacOS_NSApp`, the windowed OS layer: a game opens a window and a Dock icon even with `--headless`, and `--embedded` has no effect. [0001-libgodot-macos-embedded-and-headless.patch](patches/0001-libgodot-macos-embedded-and-headless.patch) makes `libgodot_create_godot_instance` choose `OS_MacOS_Embedded` when the arguments contain `--embedded`, and `OS_MacOS_Headless` for `--headless` or `--display-driver headless`.

The embedded display server draws into a Core Animation layer that it shares through a CAContext for the Godot editor to display, so a game runs without any window. Godot refuses `--embedded` without the editor's `--remote-debug`, `--wid`, and `--editor-pid` arguments, and stops when it cannot connect to the editor's debugger; the patch drops both checks from LibGodot builds, lets the display server run without the editor's debugger connection, and makes it report the mouse position and buttons of injected input events, because no OS cursor is over the game. On OpenGL, the driver of the Compatibility renderer, the window's framebuffers come from the size that the editor sends through the debugger; without the editor, the patch creates them at the window's starting size in the first event pass, after OpenGL's functions load, so the game draws at its window size and VSync paces it. It also publishes the layer's CAContext id as the display server's `wasd_layer_context_id` metadata, which the harness script reports, so that the macOS Desktop app can show the layer in the Game tab, and without the editor it scales the layer with linear filtering, because the Desktop app fits the layer into the tab. Screenshots, and the Game tab outside the macOS Desktop app, read frames through the harness script. Apart from those checks in `main/main.cpp`, the patch changes only macOS files.

[0002-wasd-runtime-script-profiling.patch](patches/0002-wasd-runtime-script-profiling.patch) gives the harness script the script profiles that upstream Godot takes only for a debugger. Runtimes from `4.7.2-wasd.3` to `4.7.2-wasd.6` also took GPU timestamps on Metal, which Godot's Metal driver stubbed out; Godot 4.8 takes them itself, so `RenderingServer.viewport_get_measured_render_time_gpu` reports GPU time on macOS without a patch.

- **Script profiles without a debugger.** GDScript names its functions for the profiler only while a debugger is attached; the patch names them in every build with `DEBUG_ENABLED`, as WASD Engine's editor builds are. Its accumulated profile kept only the current frame's engine method calls, because every frame moves them into the per-frame profile, and joined calls of one method from different functions under the first function; the patch keeps each function's calls since profiling started, and bounds the engine method entries by the caller's array, which upstream overruns.
- **The `WASDEngineRuntime` singleton.** A module, `modules/wasd_runtime`, registers this engine singleton, which starts and stops the profiler of every script language and returns the profile as `[signature, calls, total microseconds, self microseconds]` entries, with each engine method's entry after the entry of the function that called it. The harness finds it with `Engine.has_singleton`, so it runs unchanged on runtimes without it.

[0003-exit-crash-fixes.patch](patches/0003-exit-crash-fixes.patch) fixes three crashes of upstream Godot at exit, which Godot 4.8 still has:

- **Download callbacks after the script languages.** The RenderingDevice calls and releases the callbacks of `buffer_get_data_async` and `texture_get_data_async` when their frames finish, and upstream finishes the frames in flight only when the display server closes, after the script languages have finished. Releasing a GDScript lambda then frees the objects it captured without their language, and the process crashes. The harness reads streamed frames with such a lambda, so a game that quit while a frame was being read crashed. The patch finishes the frames in flight before the script languages finish.
- **The OpenGL swap semaphore.** The embedded display server's OpenGL swaps wait on a semaphore that starts at one count per buffer and that the display link signals at each refresh. When the display link stops first, as it does when VSync turns off, the semaphore stays below its starting value, and libdispatch aborts when it frees such a semaphore, so Compatibility games crashed at exit. The patch creates the semaphore at 0 and signals it once per buffer.
- **Documentation work after the editor quits.** The headless editor of `--import` and the exports loads its documentation on a thread, which defers its next steps to the main thread. When the editor quit first, those steps ran after it and started a thread that read the editor's freed file system, so an import sometimes crashed at exit. The patch makes them do nothing once the editor has cleaned up its documentation.

[0004-gdscript-native-call-profiling-on-main-thread.patch](patches/0004-gdscript-native-call-profiling-on-main-thread.patch) makes GDScript's profiler time native calls, the engine methods that script functions call, on the main thread alone. Each function keeps its native calls in a map without a lock, which the main thread copies and clears every frame while profiling runs; a function running on another thread, such as a `WorkerThreadPool` task, wrote its calls into that map at the same time, so a game that ran scripts on other threads could crash while `godot_performance` timed engine methods. A function on another thread is now timed as when native calls are not profiled. A call that began before profiling started, which only a function on another thread can make, no longer adds the time since the engine started to its function. The patch is part of runtime `4.7.2-wasd.4` and later; the `WASDEngineRuntime` singleton reports the change through `is_native_call_profiling_thread_safe`, and the harness times engine methods only on runtimes that have that method.

[0005-macos-export-escape-executable-name.patch](patches/0005-macos-export-escape-executable-name.patch) escapes the executable's name for XML where the macOS export writes it into `Info.plist` as `CFBundleExecutable`, as upstream already escapes the game's name in `CFBundleName` and `CFBundleDisplayName`. The executable is named after the game, with only the characters that file names cannot hold replaced, so upstream gave a game named with an `&`, such as `Salt & Pepper`, an `Info.plist` that does not parse: the build's code signature then fails to verify, and macOS asks the player about the microphone again after they allowed it. Godot 4.8 still writes the name unescaped. The patch is part of runtime `4.7.2-wasd.5` and later.

[0006-plist-escape-xml-keys-and-strings.patch](patches/0006-plist-escape-xml-keys-and-strings.patch) makes Godot's `PList` class escape the keys and strings that it writes as XML and unescape the ones that it reads, where upstream copies their text as it is. Godot's code signer reads `CFBundleExecutable` through that class, so with patch 0005 alone it looked for an executable named `Salt &amp; Pepper`, did not find it, and left the macOS build unsigned, also for a name with an apostrophe, which patch 0005 writes as `&apos;`. The signer also writes the resource list of the signature, `_CodeSignature/CodeResources`, with that class, and upstream wrote its file names as they are, so a build whose `.pck`, named after the game, has an `&` in its name got a resource list that does not parse. The patch is part of runtime `4.7.2-wasd.6` and later; runtime `4.7.2-wasd.5` has patch 0005 without it, and WASD Engine never pinned it.

The patches apply to Godot 4.8-stable; another Godot version needs rebased patches and a new runtime version.

## Build locally

Prerequisites on every platform: Git, Python 3.8 or newer, and [uv](https://docs.astral.sh/uv/), whose `uvx` runs SCons 4.11.1 with zstandard 0.26.0 under Python 3.10 or newer, which it downloads when the computer has none. Without uv, `build.sh` runs the SCons module of `python3`, which must be Python 3.10 or newer with SCons 4.4 or newer and, before Python 3.14, the zstandard package, with which Godot's build compresses the data that it embeds.

- macOS: Xcode or the Xcode Command Line Tools.
- Linux: GCC, `pkg-config`, and `wayland-scanner` (the `libwayland-bin` package on Debian and Ubuntu).
- Windows: Git Bash, and Visual Studio 2022 with the Desktop development with C++ workload. Without Visual Studio, SCons and the runner use MinGW-w64 gcc.

```sh
# Clone Godot 4.8-stable into /tmp/libgodot/godot-4.8-stable, patch it, build it, and package it.
wasdengine/libgodot/build.sh --out /tmp/libgodot

# Build an existing Godot checkout and install the result where the Desktop app's Godot plugin finds it.
wasdengine/libgodot/build.sh --source ~/src/godot --out /tmp/libgodot --install ~/.wasdengine/godot
```

`build.sh --help` lists every option. With `--source`, the script builds the checkout as it is: it applies the patches that the checkout lacks, skips those already applied, and never re-clones or resets it. Without `--source`, it clones the `--godot-ref` tag or branch into `<out>/godot-<ref>` once and reuses that clone; a clone of the default tag, `4.8-stable`, new or reused, must check out the commit that `build.sh` pins, so a moved tag stops the build, and a reused clone at another commit asks to be deleted and cloned again. SCons rebuilds only what changed, and `--scons-cache <dir>` keeps compiled objects across clones. A first build takes several minutes on a recent Mac and can take over an hour on a four-core CI runner.

The Desktop app's Godot plugin keeps its data in `~/.wasdengine/godot`, or in `$DSH_HOME/godot` when `DSH_HOME` is set. `--install` with that directory puts the runtime where the plugin installs the one it downloads, so the plugin uses the local build instead. The development app that `pnpm run dev:desktop` and `start:desktop` launch sets `DSH_HOME` to `apps/desktop/.desktop-build/development/home` in its checkout unless `DSH_HOME` is already set, so install a local build for it into `apps/desktop/.desktop-build/development/home/godot`.

## Output

`build.sh` writes `<out>/libgodot-<version>-<platform>-<arch>.tar.gz`. Platform and architecture use Node.js names: `darwin`, `linux`, or `win32`, and `arm64` or `x64`. The archive holds three files at its root:

| File | Contents |
|---|---|
| `godot_runner`, or `godot_runner.exe` on Windows | The runner. |
| `libgodot.<Godot platform>.editor.<Godot arch>.<dylib, so, or dll>` | The library, for example `libgodot.macos.editor.arm64.dylib`. SCons names the Windows library `godot.windows.editor.x86_64.dll`, and `build.sh` renames it. |
| `runtime.json` | The runtime description. |

On macOS, `build.sh` signs both binaries ad hoc (`codesign --sign -`); they are not notarized. The runner targets macOS 11.0 on arm64 and macOS 10.13 on x86_64, the deployment targets of Godot's own macOS builds.

```json
{
  "format": 1,
  "version": "4.8-wasd.2",
  "godot": "4.8-stable",
  "platform": "darwin",
  "arch": "arm64",
  "runner": "godot_runner",
  "library": "libgodot.macos.editor.arm64.dylib",
  "sha256": {
    "godot_runner": "<SHA-256 digest of godot_runner>",
    "libgodot.macos.editor.arm64.dylib": "<SHA-256 digest of the library>"
  }
}
```

In `runtime.json`, `format` is the file format the Godot plugin reads (1), `version` is the runtime version, `godot` is the Godot version from the source's `version.py`, and `platform` and `arch` match the archive name. `runner` and `library` name files in the same directory, and `sha256` maps each of the two names to its digest as 64 lowercase hexadecimal digits.

`--install <dataRoot>` unpacks the archive into a temporary directory in `<dataRoot>/runtime/`, checks both binaries against `runtime.json`, and renames the directory to `<dataRoot>/runtime/<version>/`, which replaces an earlier install of the same version.

`<out>/manifest.json` lists the archives of one runtime version by `<platform>-<arch>`:

```json
{
  "format": 1,
  "version": "4.8-wasd.2",
  "godot": "4.8-stable",
  "artifacts": {
    "darwin-arm64": {
      "url": "https://github.com/WASDEngine/WASD-Engine/releases/download/libgodot-4.8-wasd.2/libgodot-4.8-wasd.2-darwin-arm64.tar.gz",
      "bytes": 60567955,
      "sha256": "<SHA-256 digest of the archive>",
      "runner": "godot_runner",
      "library": "libgodot.macos.editor.arm64.dylib"
    }
  }
}
```

`url` is the archive's download URL in the GitHub release `libgodot-<version>` of the repository that `--repository` names (default `WASDEngine/WASD-Engine`), `bytes` is the archive size, `sha256` is the archive's digest, and `runner` and `library` name the two binaries at the archive's root. Building another platform into the same output directory adds its entry. `build.sh` stops when the existing manifest lists another runtime or Godot version.

## Test

```sh
python3 -B -m unittest discover --start-directory wasdengine/libgodot --pattern 'test_*.py'
```

`test_runner.py` compiles the runner and `stub_libgodot.c` with `cc`, so its tests run on macOS and Linux and are skipped on Windows. `test_patches.py` reads the patches without a Godot source tree; `build.sh` applies them, and fails on one that does not apply.

To try an installed runtime on macOS, import a Godot 4.8 project once, then run it without a window; stop it with Ctrl+C:

```sh
runtime=~/.wasdengine/godot/runtime/4.8-wasd.2
"$runtime/godot_runner" --libgodot "$runtime/libgodot.macos.editor.arm64.dylib" -- --headless --path ~/games/my-game --import
"$runtime/godot_runner" --libgodot "$runtime/libgodot.macos.editor.arm64.dylib" -- --path ~/games/my-game --embedded --resolution 640x360
```

## Release

The LibGodot runtime workflow, [wasd-libgodot.yml](../../.github/workflows/wasd-libgodot.yml), runs only when dispatched, from the Actions tab or with `gh workflow run wasd-libgodot.yml -f version=4.8-wasd.2 -f godot_ref=4.8-stable`. Its `check` job runs `bash -n` and ShellCheck on `build.sh` and the tests in this directory.

Three `build` jobs run `build.sh` on macOS 26 (arm64), Ubuntu 24.04 (x64), and Windows Server 2022 (x64). Each restores and saves an SCons cache keyed by platform and Godot ref, installs the runtime into a directory whose name holds characters outside the Windows runner's ANSI code page, runs a headless SceneTree script from there through it as a smoke test, and uploads the archive with its one-entry `manifest.json` as a workflow artifact that is kept for seven days.

When the workflow runs on the default branch, the `release` job merges the manifests and checks every archive against the merged manifest: URL, size, digest, and the files and platform inside. It then creates the release `libgodot-<version>` as a draft at the run's commit, or moves a draft that an earlier failed run left to that commit, attaches the archives and then `manifest.json`, and publishes the release as a pre-release, so that it never becomes the repository's latest release, which the Desktop update feed and the front page's Download link reach through `releases/latest`; GitHub makes a full release the latest one while no other full release exists, even one published with `--latest=false`. The job fails when the release is already published. A run on another branch stops after the builds.

After the user picks Godot, the plugin downloads `manifest.json` from the release of its configured runtime version, refuses one whose SHA-256 is not the `runtimeManifestSha256` it pins, and installs the archive that the manifest lists for the computer ([LibGodot in the Desktop app](../FORK.md#libgodot-in-the-desktop-app)). Every user runs the binaries of that archive as they are: on macOS they keep the ad hoc signatures of `build.sh` instead of WASD Engine's Developer ID.

A published runtime version never changes, so publish a new one, such as `4.8-wasd.3`, whenever the patches, the runner, or the build options change. Then pin it in two places, which `apps/desktop/tests/wasdengine-libgodot.spec.ts` compares:

1. The plugin's `runtimeVersion`, `runtimeManifestUrl`, and `runtimeManifestSha256` defaults in `packages/gamedev/godot/src/index.ts`, which decide what users download, and its `runtimePlatforms`, the platforms that the manifest lists: on any other computer Godot shows as not available.
2. The `version` and `manifestSha256` of `LIBGODOT_RUNTIME` in `apps/desktop/scripts/wasdengine-libgodot.ts`, which decide what the end-to-end suites run on and what [wasd-desktop-windows.yml](../../.github/workflows/wasd-desktop-windows.yml) checks before it packages a Desktop release: it stops at a tag whose pinned runtime does not download and unpack for macOS arm64 and Windows x64.

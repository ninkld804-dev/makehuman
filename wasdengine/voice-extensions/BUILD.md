# Native game extensions

WASD Multiplayer is GDScript, so Web builds keep working, but two of its features need native code in a desktop build: voice chat needs Opus and echo cancellation, which [TwoVoip](https://github.com/goatchurchprime/two-voip-godot-4) provides with WebRTC's audio processing, and player-hosted lobbies need WebRTC, which Godot's desktop builds get only from [webrtc-native](https://github.com/godotengine/webrtc-native). This directory builds both GDExtensions from pinned sources for macOS (universal) and Windows (x86_64) and packages them as one archive, `wasd-native-<version>.zip`, whose `addons/wasd_native/` WASD Engine's multiplayer setup copies into player-hosted games and games with voice chat, and that a desktop export or a release adds to such a game that lacks it. Web, server, and mobile exports leave that folder out.

## Build

```sh
wasdengine/voice-extensions/build.sh --platform macos --out /tmp/native-out
python3 -B wasdengine/voice-extensions/package.py /tmp/native-out --out /tmp/native-dist --version 1.0.0
```

`build.sh` clones TwoVoip at `TWOVOIP_COMMIT` and webrtc-native at `WEBRTC_COMMIT` (1.2.2-stable), with their submodules, into `--work` (default `<out>/work`), which later runs reuse, and builds the `template_debug` and `template_release` libraries of each: TwoVoip with SCons after its own `apply_patches`, `build_rnnoise`, `build_opus`, and `build_webrtc_apm` steps, and webrtc-native with SCons, with MinGW-w64 under `--mingw`, as its releases build Windows. It needs git, Python with SCons 4.11.1, Meson 1.12.1, and Ninja 1.13.2, CMake, and Xcode on macOS or Visual Studio on Windows; `--only twovoip` or `--only webrtc` builds one component. Each component lands in `<out>/<platform>/<component>/`: `lib/` with the libraries, `licenses/` with the license file of every project it carries, and `commit.txt`.

`package.py` merges such folders, also ones from different machines, and refuses builds of different commits, a missing license, and, with `--require macos,windows`, a missing platform. It writes into `--out`:

| File | Contents |
|---|---|
| `addons/wasd_native/twovoip.gdextension`, `webrtc.gdextension` | Load each component's libraries: `macos.debug` and `macos.release` frameworks, `windows.debug.x86_64` and `windows.release.x86_64` DLLs, whichever the builds hold. |
| `addons/wasd_native/<component>/lib/` | The libraries. |
| `addons/wasd_native/LICENSE.md` | The license of every bundled project, once each: TwoVoip, godot-cpp, Opus, RNNoise, SpeexDSP, WebRTC Audio Processing, and Abseil; webrtc-native, libdatachannel and libjuice (MPL-2.0), usrsctp, libsrtp, plog, and Mbed TLS. Exports ship it, as they ship every `addons/*/LICENSE*`. |
| `addons/wasd_native/README.md` | What the folder is, the commits it was built from, and where each project's source is. |
| `wasd-native-<version>.zip` | That folder, entries in name order with fixed times and modes, so its bytes depend only on its files. |
| `manifest.json` | The version, each component's commit and libraries, and the archive's name, size, SHA-256, and, with `--url-base`, its download address. |

## Test

```sh
python3 -B -m unittest discover --start-directory wasdengine/voice-extensions --pattern 'test_*.py'
```

## Release

The [Native game extensions workflow](../../.github/workflows/wasd-native-extensions.yml) runs only when dispatched, from the Actions tab or with `gh workflow run wasd-native-extensions.yml -f version=1.0.0`. Its `check` job runs `bash -n` and ShellCheck on `build.sh` and the tests in this directory. Its `build` jobs build macOS on macOS 26, TwoVoip for Windows with Visual Studio on Windows Server 2025, and webrtc-native for Windows with MinGW-w64 on Ubuntu, and its `package` job runs `package.py --require macos,windows` over their artifacts, writes the archive's digest to the job summary, and uploads the archive and `manifest.json` as an artifact kept for seven days. On the default branch, the `release` job publishes them as the pre-release `wasd-native-<version>`, which it never changes once published. The WASD plugins then pin it: `voiceExtensionsArchiveUrl` and `voiceExtensionsSha256` in `packages/gamedev/wasd-plugins/src/index.ts` take the `url` and `sha256` that the release's `manifest.json` names, and the setup refuses an archive with another digest.

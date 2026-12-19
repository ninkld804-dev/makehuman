# Git runtime

Project history (`@deepseek-ai/dsh-project-history`) keeps the versions of a game in a Git repository of its own and runs Git through `@deepseek-ai/dsh-git-runtime`, which looks for the Git runtime in its package's `runtime/<platform>-<arch>/` folder before a Git on `PATH`. The Desktop apps for macOS and Windows x64 are to ship that runtime, so their users install nothing: on macOS, Git built from its release source with macOS's own libraries; on Windows x64, MinGit, the Git that Git for Windows publishes for other programs to ship. Until a release is pinned (see [Release](#release)), the Desktop app ships none, and project history uses a Git on `PATH`, which on macOS counts only while developer tools are installed.

| Path | Role |
|---|---|
| [build.sh](build.sh) | Builds, smoke-tests, packages, and optionally installs the runtime of the current Mac or Windows x64 computer. |
| [runtime.py](runtime.py) | Turns Git's `make install` tree or MinGit into the runtime layout, checks the libraries of the macOS programs and the paths of MinGit, and packages, installs, merges, and verifies runtime archives for `build.sh` and the release workflow. |
| [smoke.py](smoke.py) | Runs a runtime's Git as project history does and checks its release, its programs, and names outside ASCII. |
| [test_runtime.py](test_runtime.py) | Tests of `runtime.py`. |
| [test_smoke.py](test_smoke.py) | Tests of `smoke.py`, with a whole run against the computer's own Git. |
| [wasd-git.yml](../../.github/workflows/wasd-git.yml) | Builds the runtime and publishes the release. |

## The build

`build.sh` downloads Git 2.56.1's release source from `kernel.org`, checks it against the SHA-256 that the script pins from `sha256sums.asc`, and builds it with the Xcode Command Line Tools for macOS 11 and later: with `RUNTIME_PREFIX`, so Git finds its programs and templates from the folder it runs in, wherever the app installs it; without gettext, Perl, Python, Tcl/Tk, and expat, which leaves out the translations, the Perl and Python commands, the graphical tools, and the WebDAV push helper; and with `SKIP_DASHED_BUILT_INS`, so `libexec/git-core` holds only the programs that are not part of `git` itself. It links curl, zlib, and libiconv from macOS, whose `curl-config` it names, and strips the programs.

`runtime.py prepare` then removes what MinGit also leaves out: the server programs `git-daemon`, `git-http-backend`, `git-shell`, and the CVS server, the FTP transports, `git-imap-send`, and the stand-in of `git-p4`. The runtime holds no symbolic links, because the Desktop runtime tree accepts none: `make install` links `git-receive-pack`, `git-upload-archive`, and `git-upload-pack`, which Git's transports start by name, to `git`, and the HTTPS transport to the HTTP one, so `prepare` replaces each link with a copy of its file and fails on a link that leads outside the tree or to a folder. It also fails when the tree lacks `git`, those three programs, the HTTPS transport, or the templates.

`build.sh` signs every Mach-O file ad hoc (`codesign --sign -`), as macOS requires of arm64 code, because stripping removed the linker's signatures, and `runtime.py check-links` requires every program to load only libraries of macOS, under `/usr/lib/` or `/System/Library/`. A signed Desktop build signs every Mach-O file again with its identity and hardened runtime in the `sign:dsh-native` step; Git needs no entitlement. `COPYING` holds Git's license, the GNU General Public License, version 2, and `SOURCE.txt` names the source release.

<a id="windows"></a>
## Windows

Git for Windows publishes MinGit as a zip for each release; `build.sh` downloads `MinGit-2.56.1-64-bit.zip` of Git for Windows 2.56.1 and checks it against the SHA-256 that the release notes list and the script pins. `runtime.py unpack-mingit` unpacks it into a new folder and refuses links and entries whose names leave the folder, start with a dot, or repeat, and `runtime.py check-windows` requires `cmd/git.exe`, `mingw64/bin/git.exe`, and `LICENSE.txt` and refuses any path longer than 80 characters. The runtime is MinGit unchanged, plus `SOURCE.txt`; MinGit already leaves out what the macOS build leaves out, and its `LICENSE.txt` holds the licenses of Git for Windows and its components.

`runtime.json` names `cmd/git.exe`, the program that Git for Windows makes for other programs to start: it starts `mingw64/bin/git.exe` with MinGit's shell on `PATH`, which Git's local transports run. Below the Desktop app's install folder, `C:\Users\<name>\AppData\Local\Programs\WASD Engine\resources\app.asar.unpacked\dsh\node_modules\@deepseek-ai\dsh-git-runtime\runtime\win32-x64\`, which takes 137 characters before the user name, 80 more characters stay within the 259 that Windows allows a path for user names of up to 42 characters, so the Windows app ships the runtime's files, without the archive and first-use unpacking that GIMP and Blender need.

MinGit holds Git Credential Manager, which can open a sign-in window, and its system configuration, `etc/gitconfig`, includes the system configuration of a Git installed under `C:\Program Files`. Project history reads no system or global configuration (`GIT_CONFIG_NOSYSTEM`, `GIT_CONFIG_GLOBAL`) and uses no remote, so neither applies to it.

## Build locally

Prerequisites: on macOS, the Xcode Command Line Tools (for `make`, `cc`, `codesign`, and `otool`); on Windows x64, Git Bash; on both, curl and Python 3.8 or newer.

```sh
# Download and check Git 2.56.1's source, build, prepare, and smoke-test the runtime, and package it.
wasdengine/git/build.sh --out /tmp/git

# Also install it where project history in a source checkout finds it, as the Desktop app ships it.
wasdengine/git/build.sh --out /tmp/git --install "$PWD/packages/gamedev/git-runtime/runtime"
```

On Windows, the same commands in Git Bash build `win32-x64`, and `--mingit <file>` names a MinGit zip that was already downloaded instead of `--source`.

`build.sh --help` lists every option. The script reuses a source tarball or MinGit zip of an earlier run in the same `--out` folder when its SHA-256 matches, and keeps the output of `make` in `<out>/.make-<platform>-<arch>.log`.

The package's `runtime/` folder is ignored by Git. With a runtime installed there, a source checkout and `dsh web` use it the way the Desktop app uses the one it ships.

## Output

`build.sh` writes `<out>/git-<version>-<platform>-<arch>.tar.gz`, where `<platform>` is `darwin` or `win32` and `<arch>` is `arm64` or `x64`. The archive holds only plain files at relative paths, which unpack into this layout on macOS:

| Path | Contents |
|---|---|
| `bin/` | `git`, and copies of it named `git-receive-pack`, `git-upload-archive`, and `git-upload-pack`. |
| `libexec/git-core/` | The programs that are not part of `git` itself, such as the HTTP and HTTPS transports, and Git's shell scripts. |
| `share/git-core/templates/` | The templates of new repositories. |
| `COPYING`, `SOURCE.txt` | Git's license and the corresponding source. |
| `runtime.json` | The runtime description. |

On Windows, the runtime's root holds MinGit's `cmd/`, `mingw64/`, `usr/`, `etc/`, and `LICENSE.txt`, `SOURCE.txt`, and `runtime.json`, whose `executable` is `cmd/git.exe`.

```json
{
  "format": 1,
  "version": "2.56.1-wasd.1",
  "git": "2.56.1",
  "platform": "darwin",
  "arch": "arm64",
  "executable": "bin/git",
  "sha256": {
    "COPYING": "<SHA-256 digest of COPYING>",
    "bin/git": "<SHA-256 digest of git>"
  }
}
```

In `runtime.json`, `format` is the file format that `@deepseek-ai/dsh-git-runtime` and Desktop packaging read (1), `version` is the runtime version, `git` is the Git release that both platforms' runtimes come from, and `platform` and `arch` match the archive name. `executable` names the program to start, and `sha256` maps every file except `runtime.json` to its digest. File names use letters, digits, spaces, and `_ . + @ = , ~ ( ) -`, and none starts with a dot.

`--install <root>` unpacks the archive into a temporary directory in `<root>`, checks every file against `runtime.json`, and renames the directory to `<root>/<platform>-<arch>/`, which replaces an earlier install.

`<out>/manifest.json` lists the archives of one runtime version by `<platform>-<arch>`:

```json
{
  "format": 1,
  "version": "2.56.1-wasd.1",
  "git": "2.56.1",
  "artifacts": {
    "darwin-arm64": {
      "url": "https://github.com/WASDEngine/WASD-Engine/releases/download/git-2.56.1-wasd.1/git-2.56.1-wasd.1-darwin-arm64.tar.gz",
      "bytes": 12345678,
      "sha256": "<SHA-256 digest of the archive>"
    }
  }
}
```

`url` is the archive's download URL in the GitHub release `git-<version>` of the repository that `--repository` names (default `WASDEngine/WASD-Engine`), `bytes` is the archive size, and `sha256` is the archive's digest. Building another platform into the same output directory adds its entry. `build.sh` stops when the existing manifest lists another runtime or Git version.

## Test

```sh
python3 -B -m unittest discover --start-directory wasdengine/git --pattern 'test_*.py'
```

`build.sh` runs `smoke.py` on the staged runtime before it packs it. `smoke.py` runs the runtime's Git with no system or global configuration, no prompt, and a `PATH` of the system's own folders, as on a computer without developer tools. It checks that `git --version` names the runtime's Git release, which Git for Windows prints as `2.56.1.windows.1`, and that `git --exec-path` lies inside the runtime; makes a repository and a commit in a folder whose name holds characters outside ASCII, with a file and a message outside ASCII, and checks both; clones the repository with `--no-local`, which runs `git-upload-pack`, and checks the clone with `git fsck --strict`; and starts the HTTPS transport. To smoke-test an installed runtime:

```sh
python3 -I wasdengine/git/smoke.py --runtime packages/gamedev/git-runtime/runtime/darwin-arm64 --work /tmp/git-smoke
```

<a id="release"></a>
## Release

The Git runtime workflow, [wasd-git.yml](../../.github/workflows/wasd-git.yml), runs only when dispatched, from the Actions tab or with `gh workflow run wasd-git.yml -f version=2.56.1-wasd.1`. Its `check` job runs `bash -n` and ShellCheck on `build.sh` and the tests in this directory. The `build` job runs `build.sh` on macOS 26 (arm64), and the `build-windows` job, whose steps run in PowerShell, runs it in Git Bash on Windows Server 2025 (x64); each installs its runtime into a directory whose name holds characters outside ASCII, smoke-tests the installed runtime, and uploads the archive with its one-entry `manifest.json` as a workflow artifact that is kept for seven days. When the workflow runs on the default branch and both runtimes pass, the `release` job merges the manifests, checks every archive against the merged manifest, and publishes the release `git-<version>` as a pre-release, as the other runtimes' workflows do; a published release is never changed.

Desktop packaging ships the runtime once it is pinned: after the first release, `GIT_RUNTIME.manifestSha256` in `apps/desktop/scripts/wasdengine-git.ts` takes the SHA-256 of the release's `manifest.json`, `apps/desktop/scripts/prepare-dsh.ts` runs `stageGitRuntime` as the `runtime:git` step after the Blender step, `WASDENGINE_PINNED_RUNTIMES` in `wasdengine-runtime-signing.ts` lists `GIT_RUNTIME`, so a signed build stops without it, and `.github/workflows/wasd-desktop-windows.yml` requires the release's `win32-x64` build as it does the other runtimes', accepts `git=<run id>` in `runtime_runs`, and checks that the installer holds `runtime/win32-x64/runtime.json` of `@deepseek-ai/dsh-git-runtime`. To package an unsigned build with a local build instead, set `WASD_GIT_DIR` to its `--out` folder; `WASD_GIT_BUNDLE=0` packages without Git. A published runtime version never changes, so publish a new one, such as `2.56.1-wasd.2`, whenever `prepare` or the build flags change, and update the `version` default of `build.sh` and `GIT_RUNTIME` to match. To move to a new Git release, update `git_version`, the source URL and digest from `sha256sums.asc`, and the Git for Windows tag and MinGit digest from its release notes in `build.sh`.

No Linux runtime is built: Linux distributions ship Git, and WASD Engine publishes no Linux Desktop app. The workflow builds no macOS x64 runtime either, although `build.sh` supports one.

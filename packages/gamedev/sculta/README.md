---
description: "Sculta for the agent: the sculta_eval, sculta_render, sculta_export, sculta_inspect, and sculta_spec tools model, preview, measure, and export 3D meshes with a small pure-Rust headless modeling engine that downloads on first use, so Blender is needed only for Cycles, FBX, .blend, and video."
kind: "package-reference"
---

# @deepseek-ai/dsh-sculta

English | [中文](README.zh.md)

## Summary

The Sculta plugin lets the agent model 3D meshes with [Sculta](https://github.com/wrong-nebula/sculta), a headless polyhedral modeling engine in Rust. The agent writes a short script; Sculta evaluates it in milliseconds, checks that each part is a watertight solid, renders a preview the agent sees, and exports `.glb`, `.obj`, `.stl`, `.3mf`, `.step`, `.usdz`, and more. The executable is about 5 MB and uses about 13 MB of memory, so the agent models with Sculta and uses Blender only for Cycles, FBX, `.blend`, and video. The first call downloads the pinned, SHA-256-checked build.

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

The WASDEngine overlay [`game-tools.cordis.patch.yml`](../../bundle/web-app/wasdengine/game-tools.cordis.patch.yml) inserts the row `sculta` into every Web and Desktop profile:

```yaml
- id: sculta
  name: '@deepseek-ai/dsh-sculta'
  config:
    dataRoot: !!js dshHomePath('sculta')
```

The Plugins page's Game tools tab lists the row, and its switch turns it off with `- id: sculta` and `disabled: true` in the profile patch. Activation downloads and starts nothing. The plugin needs the `tools` and `workingDirectory` services.

| Field | Default | Meaning |
|---|---|---|
| `dataRoot` | none, required | Absolute folder for the downloaded runtime and for scratch previews |
| `binaryPath` | `''` | Absolute Sculta executable that replaces the download; for a developer's own build |
| `runtimeVersion` | `0.4.8-dev-wasd.1` | The runtime version the manifest must describe |
| `manifestUrl` | the `sculta-<version>` release's `manifest.json` of this repository | Where the manifest comes from |
| `manifestSha256` | `''` | SHA-256 the manifest's bytes must have; empty accepts any manifest, whose executables are still checked |
| `commandTimeoutMs` | `60000` | Time limit of one Sculta process |
| `downloadTimeoutMs` | `300000` | Time added to the first call's limit for the download |
| `maxOutputBytes` | `4194304` | Most text one process may print before it is ended |

### The tools

| Tool | Does |
|---|---|
| `sculta_eval` | Evaluates a Sculta-Pipe script, checks the parts, and writes the files named in `outputs` in the same call; a `.png` output is shown as an image |
| `sculta_render` | Renders a studio preview of a script in `quad`, `front`, `back`, `right`, `left`, `top`, or `iso` view and shows it |
| `sculta_export` | Writes mesh files from a script, or converts an existing file (`input`) with units and axes converted; `.svg` and `.dxf` can be cross-sections, `.vox` voxelized |
| `sculta_inspect` | Measures a file, or lints a script with the contact graph of its parts |
| `sculta_spec` | Prints the language reference, about 500 tokens, or a deeper topic |

Relative paths resolve against the Session's working directory. Scripts may read files only below the working directory (`--fs-root`). Sculta rejects results that are not watertight (strict mode, exit code 3) and writes nothing; `strict: false` shows them anyway.

### The runtime download

The first tool call reads `manifest.json` of the release `sculta-<version>`, which [`wasd-sculta-runtime.yml`](../../../.github/workflows/wasd-sculta-runtime.yml) publishes. The manifest names the upstream commit, which must equal `SCULTA_UPSTREAM_COMMIT` in [`src/pin.ts`](src/pin.ts), and, for `<platform>-<arch>` such as `linux-x64`, the executable's URL, size, and SHA-256. The plugin streams the file while it checks both, makes it executable, and moves it to `<dataRoot>/runtime/<version>/<platform>-<arch>/`. A mismatch fails the call with `SCULTA_INTEGRITY` and installs nothing. Each process compares the installed file's SHA-256 with its record once before it runs it. Sculta is licensed under GPL-3.0-or-later; the release links the corresponding source and the executable runs as a separate process.

### Why one process per call

Sculta also ships `sculta-mcp`, a server that keeps a scene between calls. The plugin runs the command line instead, for four reasons: a process starts in about 15 ms, so persistence saves nothing; no worker pool, supervisor, or idle shutdown exists to leak memory or hang; every call is a complete script, which the model can read back, rerun, and keep next to the game as `models/crate.sculta`; and concurrent Sessions cannot share or corrupt a scene. What the command line lacks is incremental editing, `tx` checkpoints, and delta observations; a script that is rewritten whole costs more tokens than an edit, which `def` macros, loops, and lists keep small.

### Plugin icon

The Plugins page's Game tools tab shows [`icon.svg`](icon.svg), a faceted solid drawn for this package; it is not Sculta's logo. It needs designer review under the `dsh-official-plugin-artwork` skill before release.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

`apply` validates the paths, builds one `ScultaRuntime`, and registers the five tool definitions. A tool resolves its paths, builds an argument list, runs one process through `runProcess`, reads the exit code, and returns Sculta's own report. Exit code 1 is `SCULTA_SCRIPT_FAILED`, 2 is `SCULTA_USAGE`, and 3 is `SCULTA_STRICT_FAILED`; each carries Sculta's text, which names the script line. Exports that `sculta eval --out` writes directly (including analytic B-Rep `.step`) come from the script; files that need another file as input go through `sculta convert`. A PNG output is read back and stored as the Session's attachment when its model accepts images.

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Config and tool registration |
| [`src/pin.ts`](src/pin.ts) | The pinned upstream commit, runtime version, and manifest URL |
| [`src/runtime.ts`](src/runtime.ts) | Finding, downloading, checking, and installing the executable |
| [`src/cli.ts`](src/cli.ts) | Output planning, argument lists, the process runner, and exit codes |
| [`src/tools.ts`](src/tools.ts) | The tool definitions and their result text |
| [`src/errors.ts`](src/errors.ts) | `ScultaError` and its codes |

Tests: `cli.spec.ts` and `runtime.spec.ts` run without Sculta (the download uses a mocked HTTP client); `tools.spec.ts` runs the tools against a shell-script stand-in; `real-binary.spec.ts` runs them against a real executable when `SCULTA_BIN` names one.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [blender](../blender/README.md) — headless Blender, for Cycles renders and baking, FBX and `.blend` files, rigging, animation, and video.
- [polyhaven](../polyhaven/README.md) — CC0 models, textures, and skies to download before modeling.
- [Sculta](https://github.com/wrong-nebula/sculta) — the engine, its language reference, and its MCP server.
- [Game tools subsystem page](../../../docs/subsystems/gamedev.md) — the game tools and their rows.

-----

<a id="model-experience"></a>
## Model Experience

### Tool declarations

#### What the model sees

Five tools: `sculta_eval` (`script`, optional `outputs`, `unit`, `scene`, `strict`, `critique`, `pivot`, `smooth`, `view`, `size`), `sculta_render`, `sculta_export`, `sculta_inspect`, and `sculta_spec`. `sculta_eval` says to prefer it for 3D modeling and to use Blender only for Cycles rendering or baking, FBX or `.blend` files, rigging and animation, or video; the gamedev persona says the same.

#### Token effect

The declarations come to about 9,800 characters of JSON.

#### KV Cache effect

The declarations are static, so they stay in the cached tool prefix.

### Tool results

#### What the model sees

Sculta's own compact report: one line per part with vertices, faces, watertightness, volume, and size, and the diff against the empty scene; then the written files with their sizes; and the preview image when requested.

#### Token effect

A report is about 60 characters per part; a preview is one image of at most 512 pixels by default.

#### KV Cache effect

Append-only in the conversation.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits define what the tools offer; they are current package constraints.

- **No FBX, `.blend`, Cycles, rigging, animation, or video** — use the Blender tools; Sculta has none of these. Its `.fbx` and `.blend` support needs a local Blender and is switched off here.
- **No persistent scene** — each call evaluates a whole script; `tx` checkpoints and incremental edits of `sculta-mcp` are not used.
- **Not for organic sculpting** — Sculta is polyhedral CSG, bevel, shell, loft, and subdivision; characters, creatures, and painted textures need Blender or generated art.
- **Preview is a studio shading** — a zero-GPU rasterizer with ambient occlusion, not a physically based render; it does not show textures.
- **Not offered to connected agents** — the tools register for Sessions only, not on WASD Engine's MCP server.
- **Pinned to a development commit** — the build has `sculta convert` and its 20 formats, which the latest tag v0.4.7 lacks; the pin moves to a tag once one has them.
- **Executable size** — the pinned commit builds to about 5 MB, not the 1.7 MB that upstream states for its tag.
- **Unsigned download** — the executable is checked against the manifest's SHA-256; on macOS the first run may need the quarantine attribute removed if the download path adds it.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

To pin a new build: dispatch `wasd-sculta-runtime.yml` with a new `version` and an upstream `commit`, then set `SCULTA_UPSTREAM_COMMIT`, `SCULTA_UPSTREAM_VERSION`, and `SCULTA_RUNTIME_VERSION` in `src/pin.ts`, and optionally `manifestSha256` in the overlay to the digest of the published `manifest.json`. Releases are never changed after publication. `inspect` takes no `--`; `convert` does. `eval --out` takes `.svg` only through `--draw`.

</details>

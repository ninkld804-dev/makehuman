---
kind: upgrade-guide
description: "The Windows x64 Desktop installer no longer bundles the Blender bpy runtime; the Blender plugin downloads it on first use."
---

# Windows Desktop downloads the Blender runtime on first use

English | [中文](guide.zh.md)

## Change

The Windows x64 installer used to carry the 377 MB Blender runtime archive in `dsh-blender/runtime/win32-x64/`. It now carries none. The first Blender tool call downloads the archive from the release that `runtimeManifestUrl` names, checks the manifest against `runtimeManifestSha256` and the archive against the manifest's size and SHA-256, and unpacks it into `runtime/<version>/` under the plugin's `dataRoot`. macOS is unchanged.

Windows users need internet access once; without it the tool call falls back to uv or an installed Blender, or fails with `BLENDER_DOWNLOAD_FAILED`. The Blender plugin gains the `runtimeDownload`, `runtimeVersion`, `runtimeManifestUrl`, and `runtimeManifestSha256` settings.

## Migration

1. Nothing to do for installed apps: an earlier shipped archive is still unpacked first.
2. For offline machines, set `runtimeDownload: false` and install uv or Blender, or run one tool call once while online.
3. To use a mirror, set `runtimeManifestUrl` (https) and the matching `runtimeManifestSha256`.
4. Confirm by calling any Blender tool: the result begins with `Downloaded the bpy runtime`.

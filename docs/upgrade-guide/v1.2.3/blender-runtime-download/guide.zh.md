---
kind: upgrade-guide
description: "Windows x64 Desktop 安装程序不再捆绑 Blender bpy 运行时；Blender 插件在首次使用时下载它。"
---

# Windows 版 Desktop 在首次使用时下载 Blender 运行时

[English](guide.md) | 中文

## 变更

Windows x64 安装程序过去在 `dsh-blender/runtime/win32-x64/` 中携带 377 MB 的 Blender 运行时归档，现在不再携带。第一次 Blender 工具调用会从 `runtimeManifestUrl` 指向的发布下载归档，用 `runtimeManifestSha256` 校验清单，再用清单中的大小和 SHA-256 校验归档，并解包到插件 `dataRoot` 下的 `runtime/<version>/`。macOS 不变。

Windows 用户需要联网一次；离线时工具调用会退而使用 uv 或已安装的 Blender，或以 `BLENDER_DOWNLOAD_FAILED` 失败。Blender 插件新增 `runtimeDownload`、`runtimeVersion`、`runtimeManifestUrl` 和 `runtimeManifestSha256` 设置。

## 迁移

1. 已安装的应用无需操作：早期随附的归档仍会先被解包。
2. 离线机器请设置 `runtimeDownload: false` 并安装 uv 或 Blender，或联网时先运行一次工具调用。
3. 使用镜像时，设置 `runtimeManifestUrl`（https）及对应的 `runtimeManifestSha256`。
4. 调用任一 Blender 工具确认：结果以 `Downloaded the bpy runtime` 开头。

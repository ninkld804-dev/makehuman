---
description: "找到一个运行时不会打开安装程序的 Git：WASD Engine 桌面应用为 macOS 与 Windows 随附的 Git 运行时，或 PATH 上的 Git，供项目历史使用。"
kind: "package-reference"
---

# @deepseek-ai/dsh-git-runtime

[English](README.md) | 中文

## 概述

在用户的电脑上找到一个无需安装任何东西即可运行的 Git。`resolveGit(['shipped', 'system'])` 返回桌面应用随本包附带的 Git 运行时，否则返回 `PATH` 上第一个能运行的 Git；在 macOS 上，`/usr/bin/git` 只在已安装开发者工具时才算数，因为否则它会打开 Apple 的安装程序。项目历史用它返回的 Git 运行其版本库。本包自身不启动 Git，也不更改任何配置。

## 目录

- [使用此包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用此包

本包是运行 Git 的包的依赖：它没有插件入口，也没有 `cordis.yml` 行。[项目历史](../project-history/README.zh.md) 是它的使用方。

### 找到一个 Git

```ts
import { resolveGit } from '@deepseek-ai/dsh-git-runtime'

const git = await resolveGit(['shipped', 'system'])
// { path: '/Applications/WASD Engine.app/.../runtime/darwin-arm64/bin/git', source: 'shipped', version: '2.56.1' }
```

`resolveGit(order, options)` 按给定顺序尝试各来源，返回找到的第一个 `GitExecutable`；没有任何来源提供 Git 时返回 `undefined`：

| 字段 | 含义 |
|---|---|
| `path` | 要启动的程序的绝对路径 |
| `source` | 桌面应用的运行时为 `shipped`，`PATH` 上的 Git 为 `system` |
| `version` | 随附运行时的 Git 版本，例如 `2.56.1`；不会询问系统 Git 的版本 |

需要最低版本的调用方自行检查系统 Git；项目历史要求 Git 2.26。

### 随附的运行时

`findShippedGit(options)` 读取本包中的 `runtime/<platform>-<arch>/runtime.json`，该目录由桌面应用打包时放入，并保留在 `app.asar` 之外。`shippedGitRuntimeRoot()` 给出这个 `runtime` 目录；当本包位于 Electron 归档内时，从 `app.asar.unpacked` 读取。运行时不存在时返回 `undefined`；运行时的 `runtime.json` 无法读取、描述的是其他平台或架构，或指向运行时中没有的程序时抛出错误，因为应用自带的运行时损坏时不能悄悄换用另一个 Git。运行时的 `executable` 在 macOS 上是 `bin/git`，在 Windows 上是 `cmd/git.exe`，即 Git for Windows 供其他程序启动的程序。

源码检出用 `wasdengine/git/build.sh --install "$PWD/packages/gamedev/git-runtime/runtime"` 在那里安装运行时；Git 会忽略该目录。[Git 运行时构建指南](../../../wasdengine/git/BUILD.md) 介绍这些运行时、它们的发布，以及桌面打包如何随附它们。

### 电脑上的 Git

`findSystemGit(options)` 按顺序在每个绝对 `PATH` 条目中查找 `git`（Windows 上为 `git.exe`），它必须是本进程可以运行的普通文件。位于随附运行时目录内的条目会被跳过，它们由 `findShippedGit` 报告。在 macOS 上，`/usr/bin/git` 只在 `xcode-select -p` 以 0 退出时才算数，安装开发者工具后即如此；该探测最多运行 5 秒，并会因 `options.signal` 提前结束。没有开发者工具时，`/usr/bin/git` 会打开 Apple 安装开发者工具的对话框，因此查找会沿 `PATH` 继续，后面可能还有 Homebrew 或其他安装程序提供的 Git。

`GitLookupOptions` 为测试以及查找其他平台运行时的调用方替换本进程的信息：`runtimeRoot`、`platform`、`arch`、`env` 和 `signal`。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

| 源码 | 作用 |
|---|---|
| [src/index.ts](src/index.ts) | 三种查找、`shippedGitRuntimeRoot` 以及 `runtime.json` 检查 |
| [tests/git-runtime.spec.ts](tests/git-runtime.spec.ts) | 针对临时目录中的运行时目录与 `PATH` 条目的查找测试 |

`runtime.json` 检查接受 `format` 为 1、非空的 `version` 与 `git`、所查询的 `platform` 与 `arch`，以及一个 `executable`：它是使用 `/` 分隔、不含空段、`.` 或 `..` 的相对路径。桌面打包在随附运行时之前，会按 `runtime.json` 列出的摘要检查运行时的每个文件；查找时不会再次读取这些摘要。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [项目历史](../project-history/README.zh.md) 用 `resolveGit` 找到的 Git 运行其版本库。
- [Git 运行时构建指南](../../../wasdengine/git/BUILD.md) 介绍这些运行时的构建、测试、发布与放入方式。

-----

<a id="model-experience"></a>
## 模型体验

无，因为本包只为其他包查找 Git 程序，不注册任何会进入模型请求的内容。

#### KV Cache 影响

查找程序不会增加模型输入，因此不影响提供方的缓存复用。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- **尚未随附运行时** — 桌面打包只在运行时的首个版本发布并固定后才放入运行时（`wasdengine/git/BUILD.md` 的“Release”一节）；在此之前，项目历史使用 `PATH` 上的 Git，没有开发者工具或其他 Git 的 Mac 不会保存版本。
- **没有 Linux 运行时** — 在 Linux 上，查找只会找到 `PATH` 上的 Git，Linux 发行版自带 Git。
- **此处不检查系统 Git 的版本** — `findSystemGit` 报告 `PATH` 上第一个能运行的 Git，不论其版本；需要最低版本的调用方（例如项目历史）自行询问。
- **MinGit 自身的配置** — Windows 运行时是未经修改的 MinGit：它的系统配置会包含安装在 `C:\Program Files` 下的 Git 的配置，并且它带有 Git Credential Manager，后者可能打开登录窗口。不得读取电脑上 Git 配置或弹出提示的调用方需设置 `GIT_CONFIG_NOSYSTEM`、`GIT_CONFIG_GLOBAL` 和 `GIT_TERMINAL_PROMPT=0`，项目历史就是这样做的；智能体的 Shell 不会在其 `PATH` 上获得随附的 Git。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>

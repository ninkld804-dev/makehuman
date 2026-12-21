---
description: "面向 agent（智能体）的 Sculta：sculta_eval、sculta_render、sculta_export、sculta_inspect 和 sculta_spec 工具用一个首次使用时下载的小型纯 Rust 无头建模引擎建模、预览、测量并导出 3D 网格，因此只有 Cycles、FBX、.blend 和视频才需要 Blender。"
kind: "package-reference"
---

# @deepseek-ai/dsh-sculta

[English](README.md) | 中文

## 概述

Sculta 插件让 agent（智能体）用 [Sculta](https://github.com/wrong-nebula/sculta) 为 3D 网格建模，Sculta 是一个用 Rust 编写的无头多面体建模引擎。agent 写一段简短脚本；Sculta 在几毫秒内求值，检查每个部件都是水密实体，渲染 agent 能看到的预览，并导出 `.glb`、`.obj`、`.stl`、`.3mf`、`.step`、`.usdz` 等格式。可执行文件约 5 MB，内存约 13 MB，所以 agent 用 Sculta 建模，只在 Cycles、FBX、`.blend` 和视频时才用 Blender。首次调用下载固定版本并校验 SHA-256 的构建。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

### 默认组合

WASDEngine 覆盖配置 [`game-tools.cordis.patch.yml`](../../bundle/web-app/wasdengine/game-tools.cordis.patch.yml) 向每个 Web 和 Desktop 配置档插入行 `sculta`：

```yaml
- id: sculta
  name: '@deepseek-ai/dsh-sculta'
  config:
    dataRoot: !!js dshHomePath('sculta')
```

插件页的“游戏工具”标签页列出该行，其开关通过在配置档补丁中写 `- id: sculta` 和 `disabled: true` 来关闭。激活时不下载也不启动任何东西。插件需要 `tools` 和 `workingDirectory` 服务。

| 字段 | 默认值 | 含义 |
|---|---|---|
| `dataRoot` | 无，必填 | 存放已下载运行时和临时预览的绝对文件夹 |
| `binaryPath` | `''` | 替代下载的 Sculta 可执行文件的绝对路径，供开发者自己的构建使用 |
| `runtimeVersion` | `0.4.8-dev-wasd.1` | 清单必须描述的运行时版本 |
| `manifestUrl` | 本仓库 `sculta-<version>` 发布的 `manifest.json` | 清单的来源：https，或本机上的 http |
| `commandTimeoutMs` | `60000` | 一个 Sculta 进程的时限 |
| `downloadTimeoutMs` | `300000` | 安装的时限，首次调用等待它，之后的调用者共享它 |
| `maxOutputBytes` | `4194304` | 一个进程结束前最多可输出的文本字节数 |

### 工具

| 工具 | 作用 |
|---|---|
| `sculta_eval` | 对 Sculta-Pipe 脚本求值、检查部件，并在同一次调用中写出 `outputs` 指定的文件；`.png` 输出会作为图像显示 |
| `sculta_render` | 以 `quad`、`front`、`back`、`right`、`left`、`top` 或 `iso` 视图渲染脚本的工作室预览并显示 |
| `sculta_export` | 由脚本写出网格文件，或转换已有文件（`input`），并转换单位和坐标轴；`.svg` 和 `.dxf` 可为截面，`.vox` 为体素化 |
| `sculta_inspect` | 测量文件，或对脚本做 lint 并给出各部件的接触图 |
| `sculta_spec` | 输出语言参考（约 500 个 token）或更深的专题 |

所有路径（输入或输出）都必须在会话的工作目录内：`../x` 和其他位置的绝对路径在 Sculta 启动前就被拒绝。脚本只能读取工作目录以下的文件（`--fs-root`）；工作目录内指向外部的符号链接不会被追溯。Sculta 拒绝不水密的结果（严格模式，退出码 3）且不写任何文件；`strict: false` 可强制查看。

### 运行时下载

信任锚点是每个平台可执行文件的 SHA-256，固定在 [`src/pin.ts`](src/pin.ts) 的 `SCULTA_BINARY_SHA256` 中，而不是发布服务器或清单。首次工具调用读取发布 `sculta-<version>` 的 `manifest.json`，由 [`wasd-sculta-runtime.yml`](../../../.github/workflows/wasd-sculta-runtime.yml) 发布。清单只提供 `<platform>-<arch>`（如 `linux-x64`）的 URL 和大小；其提交必须等于 `SCULTA_UPSTREAM_COMMIT`，其对该平台的 SHA-256 必须等于固定值，否则安装以 `SCULTA_RUNTIME_MANIFEST` 失败。插件边流式接收边把数据写入暂存文件并校验大小和固定摘要，设为可执行，再重命名为 `<dataRoot>/runtime/<version>/<platform>-<arch>/sculta`；不匹配时以 `SCULTA_INTEGRITY` 失败且不安装任何东西。固定值为 `null` 的平台尚无发布的构建，以 `SCULTA_PLATFORM_UNAVAILABLE` 失败；除 `binaryPath` 指定的可执行文件（开发者自己的，不做校验）外，任何未固定的文件都不会运行。每次运行前都会把已安装文件按固定值做哈希，文件被改动则以 `SCULTA_INTEGRITY` 失败；同一用户的进程若在哈希与启动之间替换文件则无法发现。同时安装的进程使用锁文件（`runtime/.install.lock`，超过时限加一分钟后视为过期）；安装有自己的时限，所以一个调用者的取消不会为其他调用者中止它。Sculta 以 GPL-3.0-or-later 授权；发布链接对应源码，可执行文件作为独立进程运行。

### 为什么每次调用一个进程

Sculta 还提供 `sculta-mcp`，一个在调用之间保留场景的服务器。插件改用命令行，原因有四：进程约 15 毫秒启动，持久化省不下什么；没有会泄漏内存或卡住的工作进程池、监督器或空闲关闭；每次调用都是完整脚本，模型可以回读、重跑，并把它作为 `models/crate.sculta` 放在游戏旁边；并发会话不会共享或破坏场景。命令行缺少的是增量编辑、`tx` 检查点和增量观察；整段重写脚本比编辑更费 token，可用 `def` 宏、循环和列表来压缩。

### 插件图标

插件页“游戏工具”标签页显示 [`icon.svg`](icon.svg)，这是为本包绘制的多面体图标，不是 Sculta 的标志。发布前需按 `dsh-official-plugin-artwork` 技能经设计师审核。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 — 点击展开</summary>

`apply` 校验路径，构建一个 `ScultaRuntime`，并注册五个工具定义。工具解析路径、构建参数列表、通过 `runProcess` 运行一个进程、读取退出码，并返回 Sculta 自己的报告。退出码 1 是 `SCULTA_SCRIPT_FAILED`，2 是 `SCULTA_USAGE`，3 是 `SCULTA_STRICT_FAILED`；每个都带有 Sculta 的文本，其中写明脚本行号。`sculta eval --out` 直接写出的导出（包括解析式 B-Rep `.step`）来自脚本；需要另一个文件作输入的走 `sculta convert`。当会话的模型接受图像时，PNG 输出被读回并存为会话附件。

| 文件 | 作用 |
|---|---|
| [`src/index.ts`](src/index.ts) | 配置和工具注册 |
| [`src/pin.ts`](src/pin.ts) | 固定的上游提交、运行时版本、清单 URL 和各平台 SHA-256 |
| [`src/runtime.ts`](src/runtime.ts) | 查找、下载、校验并安装可执行文件 |
| [`src/cli.ts`](src/cli.ts) | 输出规划、参数列表、进程运行器和退出码 |
| [`src/tools.ts`](src/tools.ts) | 工具定义及其结果文本 |
| [`src/errors.ts`](src/errors.ts) | `ScultaError` 及其错误码 |

测试：`cli.spec.ts` 和 `runtime.spec.ts` 无需 Sculta 即可运行（下载使用模拟的 HTTP 客户端）；`tools.spec.ts` 用 shell 脚本替身运行工具；`real-binary.spec.ts` 在 `SCULTA_BIN` 指向真实可执行文件时用它运行。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [blender](../blender/README.zh.md) — 无头 Blender，用于 Cycles 渲染与烘焙、FBX 和 `.blend` 文件、绑定、动画和视频。
- [polyhaven](../polyhaven/README.zh.md) — 建模前可先下载的 CC0 模型、纹理和天空。
- [Sculta](https://github.com/wrong-nebula/sculta) — 引擎、语言参考及其 MCP 服务器。
- [游戏工具子系统页](../../../docs/subsystems/gamedev.zh.md) — 游戏工具及其行。

-----

<a id="model-experience"></a>
## 模型体验

### 工具声明

#### 模型看到什么

五个工具：`sculta_eval`（`script`，可选 `outputs`、`unit`、`scene`、`strict`、`critique`、`pivot`、`smooth`、`view`、`size`）、`sculta_render`、`sculta_export`、`sculta_inspect` 和 `sculta_spec`。`sculta_eval` 说明 3D 建模优先用它，只有 Cycles 渲染或烘焙、FBX 或 `.blend` 文件、绑定与动画、视频才用 Blender；gamedev 人设也这样说。

#### Token 影响

这些声明合计约 9,800 个 JSON 字符。

#### KV Cache 影响

声明是静态的，因此留在被缓存的工具前缀中。

### 工具结果

#### 模型看到什么

Sculta 自己的紧凑报告：每个部件一行，含顶点数、面数、水密性、体积和尺寸，以及相对空场景的差异；然后是写出的文件及其大小；请求时还有预览图像。

#### Token 影响

报告每个部件约 60 个字符；预览默认是一张最长 512 像素的图像。

#### KV Cache 影响

在对话中只追加。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

这些限制决定了工具提供什么；它们是当前的包约束。

- **没有 FBX、`.blend`、Cycles、绑定、动画或视频** — 请用 Blender 工具；Sculta 没有这些。它的 `.fbx` 和 `.blend` 支持需要本地 Blender，这里已关闭。
- **没有持久场景** — 每次调用对整段脚本求值；不使用 `sculta-mcp` 的 `tx` 检查点和增量编辑。
- **不适合有机雕刻** — Sculta 是多面体 CSG、倒角、抽壳、放样和细分；角色、生物和手绘纹理需要 Blender 或生成的美术。
- **预览是工作室着色** — 零 GPU 光栅器加环境光遮蔽，不是基于物理的渲染；不显示纹理。
- **不提供给已连接的 agent** — 工具只注册给会话，不在 WASD Engine 的 MCP 服务器上提供。
- **固定在开发提交上** — 该构建有 `sculta convert` 及其 20 种格式，而最新标签 v0.4.7 没有；待有标签包含它们时再把固定点移到标签。
- **可执行文件大小** — 固定的提交构建后约 5 MB，而不是上游对其标签所称的 1.7 MB。
- **两个平台的摘要待定，linux-x64 是本地构建** — 工作流运行前，`pin.ts` 中的 `darwin-arm64` 和 `win32-x64` 为 `null`，而 `linux-x64` 的摘要来自本地 glibc 构建，需由工作流的静态 musl 构建取代；在此之前，受管安装只在构建一致的电脑上可用，其余情况用 `binaryPath`。
- **下载未签名** — 可执行文件按固定的 SHA-256 校验；在 macOS 上，如果下载路径添加了隔离属性，首次运行可能需要将其移除。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作背景 — 点击展开</summary>

固定新构建：先在 `src/pin.ts` 中设置 `SCULTA_UPSTREAM_COMMIT`、`SCULTA_UPSTREAM_VERSION` 和 `SCULTA_RUNTIME_VERSION`，因为工作流的检查作业会把输入与它们比对，再用该 `version` 和 `commit` 触发 `wasd-sculta-runtime.yml`；然后把运行摘要中各平台的 SHA-256 复制到 `SCULTA_BINARY_SHA256`。工作流要求该提交可从上游默认分支到达。发布后绝不修改。`inspect` 不接受 `--`；`convert` 接受。`eval --out` 只通过 `--draw` 接受 `.svg`。

</details>

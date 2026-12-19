---
description: "供 agent 使用的 Unreal Engine：供部署者与维护者配置 unreal_project、unreal_run、unreal_play、unreal_logs、unreal_stop、unreal_tools、unreal_edit、unreal_python 与 unreal_package 工具如何找到用户自己的 Unreal Engine 5.9 或安装 WASD Engine 自己的构建版本、为用户的引擎编译 WASD Engine 的插件、在 Mac 或 Windows 电脑上启动游戏与无窗口编辑器并打包游戏，或修改该插件或该构建版本。"
kind: "package-reference"
---

# @deepseek-ai/dsh-unreal

[English](README.md) | 中文

## 概述

Unreal 插件让 agent（智能体）制作、编辑、运行、测试和打包 Unreal Engine 5.9 游戏，前提是用户的[引擎选择](../game-engines/README.zh.md)包含 Unreal。它在没有窗口的情况下运行 Unreal Engine：用户自己安装的版本；或者在没有安装的 Mac 上，运行 WASD Engine 自己的构建版本，这是独立于 Epic Games 维护的 Unreal Engine 分支，在用户接受 Epic 的许可条款后下载。游戏在“游戏”标签页中运行，无窗口编辑器修改关卡、蓝图和资产。桌面应用不附带 Unreal Engine 的任何部分。通过 WASD Engine 的 MCP 服务器连接的 agent 获得相同的工具。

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

fork 的 patch 文件 [`game-tools.cordis.patch.yml`](../../bundle/web-app/wasdengine/game-tools.cordis.patch.yml) 把这一行插入每个 Web 与 Desktop profile：

```yaml
- id: unreal
  name: '@deepseek-ai/dsh-unreal'
  config:
    dataRoot: !!js dshHomePath('unreal')
```

本插件需要 `godot` 行，该行的服务运行它的游戏并在“游戏”标签页中显示；还需要 `game-engines` 行，该行保存用户的选择。没有 `gameMcp` 服务时，连接的 agent 没有这些工具；没有 `attachments` 服务，或模型不接受图片时，结果中没有图片。

| 选项 | 默认值 | 含义 |
|---|---|---|
| `dataRoot` | 必填 | 存放 WASD Engine 已编译的插件、它下载的 Unreal Engine 构建版本，以及用户对 Epic 许可条款的接受记录的绝对文件夹 |
| `engineVersion` | `5.9` | 使用的 Unreal Engine 版本，形如 `主版本.次版本` |
| `engineRoot` | 空 | 包含 `Engine` 的绝对文件夹，设置后也会关闭 WASD Engine 自己的构建版本；为空时先查找 Epic Games Launcher 记录的安装位置，再查找该 launcher 的默认文件夹：在 Mac 上是 `/Users/Shared/Epic Games/UE_<version>`，在 Windows 上是 `C:\Program Files\Epic Games\UE_<version>` |
| `ownBuildVersion` | `5.9.0-wasd.1` | [WASD Engine 自己的构建版本](#own-build)的版本 |
| `ownBuildManifestUrl` | 空 | 该构建版本清单的 URL，[`BUILD.md`](../../../wasdengine/unreal/BUILD.md#manifest-and-archives) 介绍了它；为空时不提供构建版本 |
| `ownBuildManifestSha256` | 空 | 该清单的 SHA-256，小写十六进制；为空时不检查清单 |
| `engineArgs` | `[]` | 每个启动的游戏和编辑器附加的命令行选项 |
| `width`、`height` | `1280`、`720` | 启动时没有指定大小时，游戏画面的像素大小 |
| `maxFps` | `60` | 游戏每秒的最高帧数；项目自己更低的限制保持不变 |
| `streamFps` | `60` | 不能显示[游戏自己的画面](#the-game)的窗口每秒收到的帧数，1 到 60；Windows 上的每个窗口都属于这种情况 |
| `streamMaxWidth` | `1920` | 这些帧的最大宽度，以像素为单位，64 到 4096 |
| `startTimeoutMs` | `1200000` | 游戏或编辑器启动的期限，20 分钟，因为项目第一次启动时要编译着色器 |
| `stopGraceMs` | `15000` | 从请求进程结束到强制结束之间的宽限时间 |
| `callTimeoutMs` | `600000` | 编辑器工具单次调用的期限；超过后编辑器会被结束 |
| `editorIdleMs` | `600000` | 没有使用的无窗口编辑器保留多久 |
| `maxEditors` | `2` | 同时运行的无窗口编辑器的最大数量；每个占用数 GB 内存 |
| `buildTimeoutMs` | `3600000` | 编译 WASD Engine 的插件或项目 C++ 代码的期限，以及解压 WASD Engine 构建版本的一个归档的期限 |
| `packageTimeoutMs` | `7200000` | 打包游戏的期限 |
| `checkIntervalMs` | `5000` | 两次查找用户安装的 Unreal Engine、Xcode 或 Visual Studio 之间的时间 |
| `outputBytes` | `8388608` | 进程的每个输出流保留的字节数 |

游戏运行的限制，例如同时运行多少个以及启动所需的内存，由 [`godot` 行](../godot/README.zh.md#use-this-package)决定。

<a id="what-the-user-installs"></a>
### 运行哪个 Unreal Engine

Unreal 在搭载 Apple 芯片的 Mac 和采用 Intel 或 AMD 处理器的 Windows 电脑上运行。如果用户安装了两样东西，即引擎和自己系统的编译器，插件就使用它们：

- **Unreal Engine 5.9**：按 Epic Games 的许可条款，用 [Epic Games Launcher](https://www.unrealengine.com/download) 安装。安装选项“Templates and Feature Packs”包含新项目所用的模板。
- **Xcode**：在 Mac 上从 App Store 安装，并打开一次以接受它的许可条款。Unreal 用它编译代码和着色器；只有 Apple 的命令行工具是不够的。Unreal Engine 5.9 接受 Xcode 15.2 至 27.9。
- **[Visual Studio](https://visualstudio.microsoft.com/downloads/) 2026，或 17.14 及更高版本的 2022**：在 Windows 上安装，并带有工作负载“Desktop development with C++”“Game development with C++”和“.NET desktop development”。Visual Studio 2026 还需要单个组件“MSVC Build Tools v14.50 for x64/x86”：它的工作负载附带的是最新的编译器，而 Unreal Engine 5.9 面向 14.50，并拒绝 14.51。免费的 Community 版就够用。插件查找带有 C++ 编译器的 Visual Studio；缺少其他部分的构建会失败，并写明需要添加什么。

用户选择 Unreal 后，插件每隔 `checkIntervalMs` 查找这两样东西，随后为该引擎的构建把自己的插件编译到 `<dataRoot>/plugin/<build>-<hash>/`，在 Apple M5 Max 上约 20 秒；如果 Xcode 缺少 Apple 的 Metal 编译器，会先下载它。Unreal Engine 或 WASD Engine 的插件更新后会重新编译，并删除旧的文件夹。除了 Unreal 自己的工具写入的文件之外，引擎的文件夹没有任何改变，项目中也没有任何内容引用 WASD Engine。

<a id="own-build"></a>

在缺少其中任何一样的 Mac 上，插件改为安装 WASD Engine 自己的 Unreal Engine 5.9.0 构建版本，[`wasdengine/unreal/BUILD.md`](../../../wasdengine/unreal/BUILD.md) 介绍了它。它既不需要 Epic 的 launcher，也不需要 Xcode，而且不含编译器，因此它的游戏只用蓝图制作。引导和“设置 › 通用”中的引擎卡片会先链接 Epic 的许可条款，并请用户接受；插件把这一点记录在 `<dataRoot>/agreement.json` 中，许可条款有新版本或该记录无法读取时会再次询问。随后它从 `ownBuildManifestUrl` 处的清单把 1.48 GB 下载到 `<dataRoot>/engine/`，其中 WASD Engine 的插件已经编译好；安装期间约需 9 GB 可用空间，安装后占用 5.4 GB。插件有改动的 WASD Engine 更新只下载插件；另一个 Host 在此期间安装的构建版本会保留，并加入本插件。源代码 checkout 会先使用包中 `runtime/darwin-arm64/` 里的构建版本，再考虑下载。用户装好 Unreal Engine 和 Xcode 后，以它们为准。Windows 电脑没有这样的构建版本。

| 状态 | 含义 | [引擎的卡片](../game-engines/README.zh.md#what-a-state-shows) |
|---|---|---|
| `unsupported` | 既不是搭载 Apple 芯片的 Mac，也不是采用 Intel 或 AMD 处理器的 Windows 电脑 | `unsupported` |
| `missing`，需要 `engine`、`xcode` 或 `visualStudio` | 用户还没有安装它 | `missing`，并写明需要什么 |
| `installing`，阶段 `external` | Epic Games Launcher 正在安装引擎 | `installing` |
| `uncompiled` | 两者都已就绪，但插件还没有为这个构建编译 | `missing` |
| `installing`，阶段 `preparing` | 正在编译插件 | `installing` |
| `missing`，需要 `agreement` | WASD Engine 自己的构建版本等待用户接受 Epic 的许可条款；读到清单后带有下载的大小 | `missing`，并带有许可条款的链接和**接受并安装** |
| `downloadable` | 用户已接受许可条款，构建版本即将下载 | `missing` |
| `installing`，阶段 `downloading` 或 `extracting` | 正在下载构建版本（带有已收到的字节数）或解压它 | `installing`，并带有进度 |
| `ready` | 游戏和编辑器可以启动 | `ready`，并带有引擎的版本；使用 WASD Engine 自己的构建版本时，还带有许可条款的链接和它是一个分支的说明 |
| `failed` | 编译失败，消息引用编译器的错误；WASD Engine 的构建版本没有下载或解压成功；或者有什么使插件无法查找，例如磁盘已满 | `failed`，并带有**重试** |

工具调用发现插件还没有编译时会先编译它；缺少引擎或编译器时调用失败，并说明用户必须安装什么。用户接受 Epic 的许可条款之前，调用失败，并说明只有用户能在“设置 › 通用”中接受它；构建版本下载期间，调用说明几分钟后再试。

### 工具

| 工具 | 作用 |
|---|---|
| `unreal_project` | 像编辑器的项目浏览器那样，用 Epic 的模板 `first_person`、`third_person`、`top_down`、`vehicle` 或 `blank` 创建项目，可带模板的一个变体（例如 `Combat`），或在用户自己的引擎上使用 C++。游戏打开变体的地图。它拒绝已经包含项目的文件夹 |
| `unreal_run` | 编译项目的 C++ 代码后，在“游戏”标签页中启动或重新启动游戏；可以指定其他地图、大小、声音或命令行选项，并按要求返回一张图片 |
| `unreal_play` | 在一次调用中测试游戏：启动游戏，项目文件改变时重新启动，然后运行最多 32 个步骤，每步是输入事件、Python 或一条控制台命令，并可带等待和截图；返回各步骤的值、新的错误与警告，以及一张把每次截图排成编号图块的图片 |
| `unreal_logs` | 读取蓝图和项目自己的 C++ 代码输出的内容、错误和警告 |
| `unreal_stop` | 停止游戏，并按要求停止项目的无窗口编辑器 |
| `unreal_tools` | 列出、搜索和描述编辑器自己的工具；Unreal Engine 5.9.0 有 119 组共 2,354 个 |
| `unreal_edit` | 按顺序运行最多 40 次这些工具的调用，在第一次失败时停止，并保存改变的内容 |
| `unreal_python` | 在编辑器中用 `unreal` 模块运行 Python 并保存改变的内容，或在正在运行的游戏中运行 |
| `unreal_package` | 打包游戏，在 Mac 上成为一个应用，在 Windows 上成为一个带有 `.exe` 的文件夹，供玩家使用，或带有控制台和日志 |

调用用 `.uproject` 文件所在的文件夹或其上级文件夹指定项目，路径相对于 Session 的工作目录；不带 `project` 时使用最近的一个，最多向下查找三层文件夹。

WASD Engine 自己的构建版本不编译任何东西。在 Unreal 启动之前，插件会拒绝带有 C++ 代码的项目，或开启了该构建版本所没有的插件的项目，并说明要改什么；`unreal_package` 还会拒绝构建版本的游戏程序所不含代码的插件。

<a id="the-game"></a>
### 游戏

游戏是 [Godot 插件](../godot/README.zh.md#other-engines)的一次运行，每个 Session 一个，因此“游戏”标签页可以显示、游玩、暂停、单步执行和停止它，那里的**运行**会启动 Session 文件夹中的项目。它是项目在未烘焙引擎中的游戏，即 `UnrealEditor-Cmd -game`，带有只在编辑器中提供的 Python 模块。agent 启动的游戏静音，除非调用传入 `muted: false`；用户启动的游戏有声音。

Mac 的桌面应用直接显示游戏自己的画面，无需复制。在 Windows 上，以及在任何系统的浏览器中，“游戏”标签页改为绘制游戏发送的帧：每秒 `streamFps` 帧，最宽 `streamMaxWidth`；在速度跟得上时为无损，由 `godot` 行的 [`streamLossless`](../godot/README.zh.md#use-this-package) 决定。在 Apple M5 Max 上，一个 1280x720 的游戏每秒发送约 40 帧。

项目第一次启动时会编译它绘制所用的每个着色器，期间游戏静止不动：在 Apple M5 Max 上，着色器缓存为空时，第一人称模板用了 3 分 36 秒，下一次启动用了 9 秒。连续 20 帧不缺任何内容后，或总共 60 帧后，游戏才算开始运行。

<a id="the-editor"></a>
### 无窗口编辑器

`unreal_tools`、`unreal_edit` 和 `unreal_python` 为每个项目使用一个无窗口编辑器，它在 13 到 20 秒内启动，并为下一次调用保留。同一项目的调用依次等待。编辑器在 `editorIdleMs` 内没有调用时结束，也会由 `unreal_stop` 结束；已有 `maxEditors` 个编辑器运行而另一个项目需要编辑器时，最久未用的一个会结束；如果它们都在工作，则调用失败。自上次调用以来，如果项目文件、`Config/` 或 `Source/` 下的文件，或项目插件中的此类文件发生改变，下一次调用会在编译 C++ 代码后重新启动编辑器。每次调用都会保存所有改变的资产和关卡，除非传入 `save: false`；结果写明保存了什么，以及什么不在磁盘上。

Windows 会锁定正在运行的程序的库，因此构建项目的 C++ 代码或打包的游戏之前，如果项目自无窗口编辑器的上一次调用以来发生了改变，会先结束该编辑器。

用户可以同时在 Unreal Editor 中打开该项目；那个编辑器不会注意到它已打开的关卡发生的改变，并且两者写入相同的文件。在 Windows 上，这样的项目的 C++ 代码在用户于那里关闭项目之前无法编译，失败的构建会说明这一点。

### 打包

`unreal_package` 用 Unreal 自己的工具构建、烘焙和暂存项目，并把游戏放在项目文件夹旁边名为 `<project folder> builds` 的文件夹中，或调用指定的文件夹中。在 Mac 上，它是应用 `<Project>.app`。在 Windows 上，它是文件夹 `<Project>`，玩家需要整个文件夹：启动游戏的 `.exe`、游戏的文件，以及 Microsoft 为游戏所需的库提供的安装程序，缺少这些库时游戏会启动它。构建失败时，之前的游戏保持不变；在 Windows 上，之前打包的游戏仍在运行时也是如此，调用会说明这一点。打包的游戏不含 WASD Engine 的任何内容。

使用 WASD Engine 自己的构建版本时，打包用构建版本的游戏程序烘焙和暂存游戏，而不编译游戏程序，再由插件像 Xcode 那样组装应用：`Info.plist` 带有游戏的名称，以及项目的 `Config/DefaultEngine.ini` 中 `[/Script/MacTargetPlatform.XcodeProjectSettings]` 下的 `BundleIdentifier` 指定的标识符；程序是 `Contents/MacOS/<Project>`，暂存的文件位于 `Contents/UE` 下；应用带有不含身份的签名和 Epic 的沙盒授权。这样的游戏需要搭载 M2 或更新芯片、运行 macOS 15 的 Mac，因为 Epic 的模板面向着色器模型 6。

游戏没有开发者签名。下载它的 Mac 会拒绝运行它，直到用户用 Apple 开发者账户签名并由 Apple 公证；Windows 会向下载它的玩家警告发布者未知。游戏包含 Unreal Engine，因此用户出售游戏时需要向 Epic Games 支付什么，由 Epic Games 的许可条款决定。

### 连接的 agent

provider `unreal` 通过 [WASD Engine 的 MCP 服务器](../game-mcp/README.zh.md)提供这九个工具。每个工具都接受 `project`，即一个绝对路径，后续调用默认使用它；以及 `session`，一个名称，让共用同一连接的 agent 各有自己的游戏。插件尚未编译或正在编译时，provider 也报告 `ready`，因为调用会等待它完成。Epic Games Launcher 安装引擎或 WASD Engine 下载它的构建版本期间，它是 `starting`；缺少引擎或编译器时，或用户接受 Epic 的许可条款之前，它是 `unavailable`，并写明用户必须做什么。

### 失败代码

预期的失败是 `UnrealError`，其消息说明该做什么：

| 代码 | 何时出现 |
|---|---|
| `UNREAL_ARGUMENT` | 参数无法使用，例如在 WASD Engine 自己的构建版本上使用 C++，或 Epic 许可条款的版本不是当前版本 |
| `UNREAL_UNAVAILABLE` | 缺少 Unreal Engine、Xcode 或 Visual Studio、用户没有为 WASD Engine 自己的构建版本接受 Epic 的许可条款、引擎正在安装、下载或不完整、WASD Engine 的插件没有编译成功，或这台电脑不能运行 Unreal |
| `UNREAL_PROJECT` | 文件夹中没有项目、该文件夹不能放入新项目，或 WASD Engine 自己的构建版本不能运行或打包该项目 |
| `UNREAL_BUILD` | 项目的 C++ 代码没有编译成功（附带编译器的错误）、游戏没有打包成功，或它的应用没有签名成功 |
| `UNREAL_EDITOR` | 无窗口编辑器没有启动、已经结束或拒绝了请求 |
| `UNREAL_NOT_RUNNING` | Session 没有正在运行的 Unreal 游戏，或游戏在启动时结束（附带其日志的末尾） |

### 进程可以访问的内容

每个游戏和编辑器都通过回环端口，用各自的随机 token 连接到本插件，并在该连接结束时退出。编辑器自己的 MCP 服务器会不经密码回应电脑上的任何程序，因此保持关闭；编辑器发送给 Epic Games 的使用统计，以及它在网络上对其他 Unreal 程序的查找，也保持关闭。构建工具只在这台电脑上编译，不请求其他电脑帮忙。Unreal 崩溃时会向 Epic Games 发送报告，除非用户已在 Unreal Editor 的偏好设置 **Privacy > Bug Reports** 中关闭它：如果某个进程只为自己改变这一选择，它会重新启动与用户的编辑器共用的缓存服务器。Unreal 的输出及其工具的结果会发送给 Session 使用的模型；这方面参见 [Epic Games 的许可条款](#epics-license)。

<a id="epics-license"></a>
### Epic Games 的许可条款

用户安装 Unreal Engine 时接受 Epic Games 的许可条款，这些条款也适用于用户通过 WASD Engine 对它的使用。WASD Engine 自己的构建版本在下载之前，在引擎卡片上请用户接受它，卡片链接 2026 年 12 月 10 日版的协议；只有用户能接受，协议第 2 条把通过 AI agent 下载或使用引擎也算作同意。构建版本在该卡片上和 `unreal_run` 的结果中自称是独立于 Epic Games 维护的 Unreal Engine 分支，正如第 7 条的要求，并附带协议和一份声明。发布它有 [`BUILD.md`](../../../wasdengine/unreal/BUILD.md#release) 列出的条件，目前还没有任何流程发布它。每次启动时，引擎供 agent 使用的工具都会输出：它们发送给语言模型的内容是 Epic 的“Licensed Technology”，用户必须确保模型的提供方不用它训练。它们援引《Unreal Engine 最终用户许可协议》第 6(e) 条，而 2026 年 12 月 10 日版的协议没有这一条。桌面应用的分发内容不含引擎的任何部分，只含 `plugin/`，即本包自己的插件的源代码。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

本包有两个部分。TypeScript 部分查找引擎、编译、启动进程并定义工具。C++ 部分位于 `plugin/`，是每个游戏和编辑器用 `-PLUGIN=` 加载的 Unreal 插件，因此没有项目列出它。它连接到命令行指定的端口，并使用 [Godot runner](../godot/README.zh.md#understand-the-implementation) 的 harness 协议第 3 版：先发送带 token 的 hello，之后每帧一条 JSON 消息。

在游戏中，C++ 部分回应 `input`、`wait`、`step`、`pause`、`resume`、`screenshot`、`stream`、`pace`、`cancel`、`eval` 和 `quit`。在 Mac 上，它把游戏绘制到桌面应用的窗口无需复制即可显示的 surface 中，所用的 macOS layer 与 Godot 游戏相同；在 Windows 上，它绘制到自己的纹理中。对不显示 layer 的每个窗口，它发送从显卡读回并编码的帧。它通过 Unreal 的界面框架 Slate 按键并移动游戏自己的指针，因此从不读取或移动电脑的指针。在 Windows 上，它向系统请求全速运行和精确的计时器，因为 Windows 只向用户看得见或听得到的程序保证这些。`eval` 运行控制台命令或 Python。在编辑器中，它回应 `tools`、`tool`、`eval` 和 `quit`：前两个转到 Unreal 的 toolset registry，即 Epic 自己的 agent 支持所用的工具列表。

使用 WASD Engine 自己的构建版本时，每个进程的 `DEVELOPER_DIR` 都指向构建版本中替代 Xcode 的程序之一，见 [`BUILD.md`](../../../wasdengine/unreal/BUILD.md#the-build)。每个进程都以 `-AgentMode` 启动，它使 Unreal 不打开窗口、对话框、启动画面、Dock 图标或任务栏条目；日志输出到 stdout，插件从中读取 C++ 部分无法发送的错误，例如带有调用栈的崩溃。工具和“游戏”标签页显示的日志包含蓝图与 Python 的输出、项目自己的 C++ 代码声明的类别，以及引擎的错误和警告，但不含关于编辑器自身功能、加载耗时的警告，也不含关于声音设备采样率的警告：在 Mac 上每次启动都会报告无法读取它，而声音正常播放。

| 文件 | 作用 |
|---|---|
| [`src/index.ts`](src/index.ts) | 配置、引擎在“游戏”标签页与引擎选择中的注册，以及用户选择 Unreal 期间的工具 |
| [`src/platform.ts`](src/platform.ts)、[`src/developer-tools.ts`](src/developer-tools.ts) | Unreal 在 Mac 与 Windows 电脑之间的所有差别，以及查找 Xcode 或 Visual Studio |
| [`src/installation.ts`](src/installation.ts) | Unreal 的可用程度、对引擎与编译器的等待、编译好的插件，以及对 Epic 许可条款的接受 |
| [`src/own-build.ts`](src/own-build.ts)、[`src/own-project.ts`](src/own-project.ts) | 查找、下载和安装 WASD Engine 自己的构建版本，以及它能运行和打包的项目 |
| [`src/views.ts`](src/views.ts) | 引擎卡片和“游戏”标签页所显示的安装状态 |
| [`src/engine.ts`](src/engine.ts) | 在 Epic Games Launcher 的记录中查找已安装的引擎 |
| [`src/launch.ts`](src/launch.ts) | 游戏与编辑器的命令行 |
| [`src/project.ts`](src/project.ts)、[`src/templates.ts`](src/templates.ts) | 查找与读取项目、改变的文件，以及用模板创建新项目 |
| [`src/build.ts`](src/build.ts)、[`src/build-tools.ts`](src/build-tools.ts)、[`src/command.ts`](src/command.ts) | 编译项目的 C++ 代码、打包，以及运行 Unreal 的构建工具 |
| [`src/editor.ts`](src/editor.ts)、[`src/connection.ts`](src/connection.ts)、[`src/toolsets.ts`](src/toolsets.ts) | 无窗口编辑器、它们的回环连接，以及对编辑器工具的搜索 |
| [`src/game-tools.ts`](src/game-tools.ts)、[`src/play.ts`](src/play.ts)、[`src/input.ts`](src/input.ts)、[`src/game.ts`](src/game.ts) | 创建、运行和测试游戏的工具 |
| [`src/editor-tools.ts`](src/editor-tools.ts) | 使用编辑器的工具，以及 `unreal_package` |
| [`src/report.ts`](src/report.ts)、[`src/log.ts`](src/log.ts)、[`src/pictures.ts`](src/pictures.ts) | 结果中的错误与警告、Unreal 所输出日志中的错误，以及图片 |
| [`src/mcp.ts`](src/mcp.ts)、[`src/prompt.ts`](src/prompt.ts) | 面向连接的 agent 的 provider，以及两类 agent 的指南 |
| [`plugin/Source/WasdEngine/Private/`](plugin/Source/WasdEngine/Private) | C++ 部分：连接、游戏与编辑器的请求、画面、输入、日志和 Python |
| [`wasdengine/unreal/`](../../../wasdengine/unreal) | WASD Engine 自己的构建版本如何制作、打包和发布 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

以下页面介绍本插件所依赖的服务。

- [game-engines](../game-engines/README.zh.md)——引擎选择、它在桌面引导中的步骤，以及它在设置中的行。
- [godot](../godot/README.zh.md#other-engines)——Unreal 游戏与 Godot 游戏共用的运行、“游戏”标签页和 harness 协议。
- [game-mcp](../game-mcp/README.zh.md)——面向连接的 agent 的 MCP 服务器。
- [游戏工具子系统页面](../../../docs/subsystems/gamedev.zh.md)——各游戏工具如何配合。
- [`tests/unreal-engine.e2e.ts`](tests/unreal-engine.e2e.ts)——在真实的 Unreal Engine 上运行这些工具。
- [`wasdengine/unreal/BUILD.md`](../../../wasdengine/unreal/BUILD.md) 和 [`tests/own-build.e2e.ts`](tests/own-build.e2e.ts)——WASD Engine 自己的构建版本，以及在它上面运行这些工具。

-----

<a id="model-experience"></a>
## 模型体验

### 系统提示词

#### 模型可见内容

当用户的引擎选择包含 Unreal 时，`unreal` 段落（标题为 `# Unreal Engine`）说明工具的用途、工作的顺序、如何导入资产、绝不手写二进制资产、Unreal 的单位、第一次启动需要多久，以及 Unreal 游戏在 WASD Engine 中还不能做什么。

##### `unreal` 段落

```markdown
# Unreal Engine
The unreal_* tools make, edit, run, and test Unreal Engine 5.9 games: a folder with a .uproject file. Everything runs on the user's computer without a window, and the game plays in the Game tab, where the user watches and plays it.
1. Start a new game with unreal_project: pick the template closest to it. Its level, character, camera, and input work at once, so change them instead of making your own.
2. Change levels, actors, Blueprints, materials, and UI with the editor: unreal_edit runs its own tools, which unreal_tools finds, and unreal_python runs Python with the unreal module, for loops and for what the tools lack. Both save what they changed. Never write .uasset or .umap files yourself: they are binary. Edit Config/*.ini and C++ files as text; the editor starts again with them by itself.
3. Bring in models, textures, and sounds you made or downloaded as .glb, .png, and .wav files, with unreal_python:
task = unreal.AssetImportTask(); task.filename = '/absolute/model.glb'; task.destination_path = '/Game/Models'; task.automated = True; task.save = True
unreal.AssetToolsHelpers.get_asset_tools().import_asset_tasks([task]); list(task.imported_object_paths)
4. Write the game's logic in Blueprints through unreal_edit. C++ needs an Unreal Engine that the user installed from Epic Games, with Xcode or Visual Studio, and unreal_project refuses cpp true without one: in a project made with cpp true, put classes under Source, and the next run or edit compiles them and reports the compiler's errors.
5. Test with unreal_play: it restarts the game when files changed, then plays your steps with keys, mouse, and code, and shows the shots. Test a whole feature per call and fix every error it reports. Its python sets properties by assignment, such as pc.show_mouse_cursor = True: set_editor_property counts as an edit in the editor and resets parts of a running object. unreal_run only starts the game.
Unreal measures in centimeters, with Z up and X forward; rotations are roll, pitch, yaw in degrees. The first start of a project takes minutes while shaders compile; later ones take seconds.
Unreal games cannot yet be shared or released on WASD Engine, use its add-ons or multiplayer servers, or be recorded: unreal_package makes an app on a Mac and a folder with an .exe on Windows.
```

#### Token 影响

该段落约 2,300 个字符。

#### KV Cache 影响

该段落是静态的，因此会留在缓存的系统提示词中；用户更改引擎选择时会增加或移除它，下一次请求随之开始新的前缀。

### 工具声明

#### 模型可见内容

上面的九个 `unreal_*` 工具，每个都带有可选的 `project`。`unreal_play` 描述步骤中的事件（用 Unreal 的名称按键、移动鼠标、使用手柄摇杆或输入文字）以及 Python 和控制台步骤。连接的 agent 看到相同的工具，其中 `project` 是绝对路径，对 `unreal_project` 为必填，并多出 `session`。

#### Token 影响

这些声明约 10,800 个字符的 JSON，面向连接的 agent 时约 13,600 个；provider 的那一行和第一步中提到 `unreal_project` 的部分为 MCP 服务器的指令增加约 100 个字符，它的指南约 2,700 个字符，出现在 `plugin` 为 `unreal` 的 `search_game_tools` 结果中。

#### KV Cache 影响

这些声明是静态的，因此会留在缓存的工具前缀中，直到用户更改引擎选择而增加或移除它们。

### 工具结果

#### 模型可见内容

结果用一行说明发生了什么，例如 `HillRun runs in Unreal Engine 5.9.0, map /Game/ThirdPerson/Lvl_ThirdPerson, at 1280x720, muted.`，随后是游戏或编辑器新的错误与警告，最多 12 条不同的，并写明每条记录了多少次。`unreal_play` 列出各步骤及其值和输出的行，`unreal_edit` 列出各次调用及其结果，两者都写明失败后有多少没有运行。改变项目的结果写明保存的资产和不在磁盘上的资产。游戏的图片是一张 JPEG，每边最多 1,568 像素，多次截图是其中的编号图块；编辑器工具返回的图片是 PNG 文件。编译失败时引用编译器的错误，游戏或编辑器结束时引用其日志的末尾。

#### Token 影响

步骤的值最多 1,500 个字符，编辑器工具或脚本的结果最多 4,000 个，列出的每条错误最多 600 个；一次日志读取最多 500 条，每条 1,000 个字符，调用没有要求更多时为 50 条。`unreal_tools` 最多列出 60 个工具，调用没有要求更多时为 12 个。

#### KV Cache 影响

在对话中只追加。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

这些限制说明 Unreal 游戏在 WASD Engine 中能做什么；它们是当前包约束。

- **Windows 尚未在真实的电脑上测试**：spec 用一个替代的引擎模拟两种系统；e2e 测试在 Mac 上运行，在那里覆盖了 Windows 所用的构建工具启动方式和流式传输的画面。C++ 部分还没有为 Windows 编译过。
- **两种电脑**：在 Linux、Intel Mac 和采用 ARM 处理器的 Windows 电脑上，引擎为 `unsupported`。
- **WASD Engine 自己的构建版本尚未发布，只面向 Mac，只支持蓝图**：在发布之前 `ownBuildManifestUrl` 保持为空，而发布需要 Epic 的 Release Form，以及 [`BUILD.md`](../../../wasdengine/unreal/BUILD.md#release) 列出的问题的答案。Windows 电脑需要 Unreal Engine 和 Visual Studio；C++ 代码和该构建版本所没有的插件需要用户自己的引擎。
- **构建版本未在 M1 和 macOS 14 上测试**：这样的 Mac 用着色器模型 5 和 Metal 源代码运行游戏，而测试只在运行 macOS 27 的 Apple M5 Max 上玩过游戏；它打包的游戏需要 M2 和 macOS 15。
- **对 Epic 许可条款的接受只保存在这台电脑上**：WASD Engine 不在其他地方保留它的记录。
- **Windows 防火墙可能就 Unreal 询问一次**：Unreal 会启动 `zenserver`，即电脑上所有 Unreal 程序共用的缓存，Windows 可能会询问用户是否允许网络上的其他电脑访问它。无论如何回答，游戏和编辑器都能工作，因为它们在同一台电脑上访问它。
- **一个版本**：本插件使用 Unreal Engine 5.9。其他版本需要 `engineVersion` 和能与之编译的 C++ 部分；toolset registry 和 `-AgentMode` 是 5.9 新增的。
- **不能使用 WASD Engine 的服务**：Unreal 游戏不能发布到探索页或分享，不能导出为 Web 或手机版本，不能使用 WASD Engine 的附加组件或多人游戏服务器，也不能为开发日志或预览录制。
- **不能测量性能或声音**：`unreal_play` 可以运行 `stat` 控制台命令，但没有工具像 `godot_performance` 和 `godot_audio` 那样分析游戏或捕获它的声音。
- **打包的游戏只在制作它的系统上运行，且没有签名**：Mac 制作面向 Mac 的应用，Windows 电脑制作面向 Windows 的游戏；用开发者证书签名，以及在 Mac 上公证，由用户完成。
- **项目第一次启动需要数分钟**：“游戏”标签页说明游戏正在启动以及为什么可能需要数分钟，但不显示进度，也没有任何内容提前编译着色器。
- **编辑器打开非常大的世界很慢**：无窗口编辑器会加载 World Partition 关卡的所有对象，因为工具和脚本看不到它没有加载的对象。对于大到无法这样加载的世界，请在 `engineArgs` 中加入 `-ini:EditorSettings:[/Script/WorldPartitionEditor.WorldPartitionEditorSettings]:bEnableLoadingInEditor=True`，之后由 agent 自己加载各个区域。
- **只有游戏项目文件夹中的项目有历史记录和备份**：WASD Engine 只为在它的某个游戏项目的文件夹中创建的 Unreal 项目保留这两者，不为从其他位置打开的项目保留。
- **两个编辑器可能互相覆盖**：没有任何机制阻止用户自己的 Unreal Editor 与无窗口编辑器保存同一个资产。
- **不检查编辑器所需的可用空间或内存**：无论有多少可用内存，无窗口编辑器都会启动；引擎和项目的缓存会在 Unreal 自己的文件夹中增长。
- **引擎文件夹中的 Python 文件**：Unreal 自己的构建工具会在那里写入日志和编译后的 Python 文件，与用户自己运行它们时一样。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>面向维护者的工作背景——点击展开</summary>

CI 的任何 runner 都没有 Unreal Engine，因此 spec 使用一个扮演它的程序 `tests/fixtures/fake-unreal.mjs`，CI 和桌面应用的打包都不编译 C++ 部分。修改 `plugin/` 后，请在真实的引擎上运行这些工具；第二个文件夹为下一次运行保留编译好的插件和着色器，用户自己的着色器缓存保持不变：

```bash
WASD_UNREAL_DIR='/Users/Shared/Epic Games/UE_5.9' WASD_UNREAL_CACHE_DIR="$HOME/Library/Caches/wasd-unreal-e2e" pnpm exec vitest run --config vitest.e2e.config.ts packages/gamedev/unreal/tests
```

在 Windows 的 PowerShell 中：

```powershell
$env:WASD_UNREAL_DIR = 'C:\Program Files\Epic Games\UE_5.9'; $env:WASD_UNREAL_CACHE_DIR = "$env:LOCALAPPDATA\wasd-unreal-e2e"
pnpm exec vitest run --config vitest.e2e.config.ts packages/gamedev/unreal/tests
```

WASD Engine 自己的构建版本有一套自己的测试，它通过回环服务器，从 `wasdengine/unreal/build.sh` 制作构建版本的文件夹中安装它。请先把构建版本移出 `runtime/`；在装有 Xcode 的 Mac 上，请在拒绝访问 `/Applications/Xcode.app`、`/Library/Developer` 和 `/Users/Shared/Epic Games` 的 `sandbox-exec` 配置中运行它，让插件看到其他 Mac 看到的情况：

```bash
WASD_UNREAL_RELEASE_DIR="$HOME/unreal-build/release" pnpm exec vitest run --config vitest.e2e.config.ts packages/gamedev/unreal/tests/own-build.e2e.ts
```

工具和 Web 客户端的图片来自复制的帧，因此位置或大小错误的 layer 只会在桌面应用中显现：修改 `WasdGameViewMac.cpp` 后，请在那里查看“游戏”标签页。以参数 `-WasdNoLayer` 启动的游戏在 Mac 上也不使用 layer，因此它的“游戏”标签页显示 Windows 电脑得到的帧。

以下几点花了时间才弄清：

- 插件用引擎自带的 .NET 启动 AutomationTool 和 UnrealBuildTool。Epic 的脚本 `RunUAT` 和 `Build` 只设置 `build-tools.ts` 设置的环境，而 Windows 通过 `cmd.exe` 运行脚本，它会改变含有 `%`、`^` 或 `&` 的参数。
- 在 Windows 上，Unreal 会拒绝隐藏所属类成员的参数或局部变量，而 Apple 的编译器会接受。在文件的 include 之后加上 `#pragma clang diagnostic warning "-Wshadow-all"`，即可在 Mac 上找出它们。
- 用户打开的编辑器启用 Live Coding 时，UnrealBuildTool 会拒绝编译，除非传入 `-NoHotReloadFromIDE`。
- AutomationTool 的 `BuildCookRun -archive` 找不到没有 C++ 代码的项目的应用，却仍以代码 0 退出，因此 `build.ts` 从暂存文件夹中取应用。
- 从不到前台的窗口会使 Unreal 把游戏静音并降低帧率；C++ 部分自己报告焦点。
- 主线程静止五分钟的游戏会被 Unreal 结束，而第一次启动会超过这个时间；`-HangTimeout` 把它提高到 `startTimeoutMs`。
- 编辑器对 `tools` 的回应约 4 MB，因此连接在 hello 之后接受最大 64 MiB 的帧。
- Unreal 会把同一帧内收到的同一手柄轴的值相加，因此 C++ 部分在处理完该帧的事件后，每帧只发送每个轴一次。
- 项目开启了引擎所没有的插件时，Unreal 在启动时会一直等待，因此插件在启动 WASD Engine 自己的构建版本之前读取项目的插件列表。
- AutomationTool 把文件中写有 `"Modules"` 的项目（即使列表为空）当作带有 C++ 代码的项目，没有编译器时会在暂存阶段以退出代码 103 停止；新项目不带空列表。
- 已安装的引擎打包开启了自己的插件的蓝图项目时，会经过一个临时的 C++ target，这需要编译器，但位于名为 `Templates` 的文件夹下的项目除外：`build.ts` 通过链接 `<work>/Templates/<Project>` 打包自己的构建版本的游戏。
- `FAssetCompilingManager` 逐帧得知游戏需要哪些着色器、纹理和网格，因此 C++ 部分等待不缺任何内容的帧，而不是等待空的队列。时间性上采样器会把第一帧的零散亮点保留约 20 帧。

</details>

---
description: "面向部署方与维护者的 LibGodot Godot 游戏运行：配置运行时及其下载、帧推流与超时，在“游戏”标签页中显示其他引擎的游戏，或排查 godot_* 工具、“游戏”标签页、godot Remote 和 /api/godot.frames 路由。"
kind: "package-reference"
---

# @deepseek-ai/dsh-godot

[English](README.md) | 中文

## 概述

让 agent（智能体）运行 Session 的 Godot 游戏、通过截图以及从任意相机查看它、游玩它、在其中运行 GDScript、录制视频、读取日志，并在不运行游戏的情况下检查 GDScript。你可以在“游戏”标签页中观看并游玩同一个游戏。在你选择用 Godot 制作游戏后，WASD Engine 会下载 Godot：一个 LibGodot 运行时，不需要编辑器，在 macOS 上也不打开窗口。每个 Session 同时只运行一个游戏；音频在宿主上播放。其他引擎（例如 Unreal Engine）的插件在同一个标签页中显示自己的游戏。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延后工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

在运行游戏或导出桌面版、移动版或网页版之前，宿主发出 `godot/prepare-project` 事件，传入解析后的项目文件夹和取消信号并等待处理完成。[游戏扩展插件](../game-addons/README.zh.md) 据此在新项目中安装一次 WASD Look。渲染指南建议新 3D 游戏使用桌面 Forward+，保留已有项目的渲染器。

当 agent 需要通过运行和游玩来测试 Godot 游戏，或用户需要在对话旁观看或游玩该游戏时，选用本插件。插件为 Session 的项目启动自己的 Godot 进程，从不连接用户已打开的 Godot 编辑器。加载插件会注册其 Remote 和帧路由，并[在用户用 Godot 制作游戏时](#choice-of-engines)注册其工具和提示词部分。在游戏或脚本检查开始之前，不会启动任何 Godot 进程；只有在用户选择了 Godot 或从“游戏”标签页安装它之后，才会下载 Godot。

### 默认组合

fork 的 patch 文件 [`game-tools.cordis.patch.yml`](../../bundle/web-app/wasdengine/game-tools.cordis.patch.yml) 把 `godot` 行插入每个 Web 与 Desktop profile，并把它的数据目录放在 harness 主目录下：`~/.wasdengine/godot`；设置了 `DSH_HOME` 时为 `$DSH_HOME/godot`。

```yaml
- id: godot
  name: '@deepseek-ai/dsh-godot'
  config:
    dataRoot: !!js dshHomePath('godot')
```

宿主插件需要 `tools`、`systemPrompt`、`workingDirectory`、`subprocess`、`agents` 和 `typert` 服务。它只在存在 `connection` 服务时注册帧路由，截图还需要 `attachments` 与 `llm` 服务，“游戏”标签页中的 **运行** 还需要 `sessionController` 服务，由它恢复没有活动 Agent 的 Session。存在 `gameEngines` 服务时，插件从中得知[用户选择了哪些引擎](#choice-of-engines)；存在 `sessionQuery` 服务时，插件从中得知没有活动 Agent 的 Session 在哪个文件夹中工作，该文件夹中的项目决定[“游戏”标签页显示哪个引擎](#other-engines)。该行还带有本包的浏览器半侧，即“游戏”标签页和 Godot 工具卡片，它们需要 Web 与 Desktop 的右侧栏。

<a id="choice-of-engines"></a>
### 用户选择的引擎

[`game-engines`](../game-engines/README.zh.md) 插件保存用户用哪些引擎制作游戏，用户在桌面引导或「设置 › 通用」中做出选择。本插件遵循这一选择：

- **工具** — 在选择中包含 Godot 时、用户做出选择之前，以及没有该插件的宿主中，`godot_*` 工具、系统提示词的 `godot` 部分和 WASD Engine 的 MCP 服务器的 Godot 工具都存在。选择改变时，它们随即加入或撤下，无需重启；正在运行的游戏继续运行。
- **安装** — 本插件向该插件注册 Godot 如何安装。用户选择 Godot 时，该插件开始[安装](#managed-runtime)；Godot 缺失或其安装失败时，在宿主启动或选择下一次改变时再次安装。运行时就位后，[Web 导出模板](#web-export)在后台下载；下载失败时，宿主记录一条警告，由第一次 Web 导出下载它。
- **等待** — 游戏启动、检查、脚本、导出或[供其他插件使用的导入](#import-for-other-plugins)找不到运行时时，如果用户选择了 Godot 或安装正在进行，就等待安装；安装失败时，它们也失败，并说明原因。

### 关闭插件或修改设置

profile patch 按 id 覆盖该行。把下面的条目加入 `$DSH_HOME/profiles/<name>/cordis.patch.yml`；未设置 `DSH_HOME` 时 `$DSH_HOME` 为 `~/.wasdengine`，标准 profile 名为 `web` 与 `desktop`。编辑 patch 后重启 Web 或 Desktop。用户在「设置 › 通用」中关闭 Godot（[用户选择的引擎](#choice-of-engines)），而不是用该行的开关，因为[其他引擎](#other-engines)的游戏也需要该行。只有当该行处于关闭状态时（旧版本可能留下这种状态），「插件」页面的「游戏工具」标签页才会列出它，并提供重新开启它的开关。

```yaml
- id: godot
  disabled: true
```

禁用该行会撤下工具、提示词部分、Remote、帧路由和“游戏”标签页，并停止所有正在运行的游戏，包括[其他引擎](#other-engines)的游戏。设置 `config` 的 patch 会替换该行的整个配置，因此请在要修改的字段旁重新写出 `dataRoot`：

```yaml
- id: godot
  config:
    dataRoot: !!js dshHomePath('godot')
    streamFps: 15
    agentRunsMuted: false
```

### 配置

[`src/index.ts`](src/index.ts) 声明并校验以下字段。`dataRoot`、`libgodotPath`、`runnerPath`、`androidJavaPath`、`androidSdkPath` 或某个 `*TemplatePath` 字段为相对路径，`libgodotPath` 与 `runnerPath` 只设置了其中一个，或 `runtimeManifestUrl` 或某个 `*TemplateArchiveUrl` 字段既不是 https URL，也不是指向本机（`127.0.0.1`、`localhost` 或 `[::1]`）的 http URL 时，加载失败。

| 字段 | 默认值 | 含义 |
|---|---|---|
| `dataRoot` | 必填 | 存放托管运行时和 harness 脚本副本的绝对目录 |
| `runtimeVersion` | `4.8-wasd.2` | 托管运行时的版本：即它在 `runtime/` 下的文件夹名，也是其 manifest（元数据清单）必须描述的版本；系统提示词会写明它开头的 Godot 版本，例如 `4.8` |
| `runtimeManifestUrl` | `https://github.com/WASDEngine/WASD-Engine/releases/download/libgodot-4.8-wasd.2/manifest.json` | 安装时下载的发布 manifest |
| `runtimeManifestSha256` | `d4517493703db6a7a36382a384118ab8ee5a140bb057982f2bb09b63c86f00d8` | 发布 manifest 必须具有的 SHA-256，它锁定了 manifest 列出的每个归档；为空时接受任何 manifest，供未锁定的 manifest 使用 |
| `runtimePlatforms` | `['darwin-arm64', 'linux-x64', 'win32-x64']` | 该发布版本有对应构建的电脑的 `<platform>-<arch>` 名称；在其他电脑上不会下载任何内容，Godot 不可用。请与 manifest 一起更改 |
| `libgodotPath` | `''` | LibGodot 库的绝对路径；须与 `runnerPath` 一起设置 |
| `runnerPath` | `''` | `godot_runner` 可执行文件的绝对路径；须与 `libgodotPath` 一起设置 |
| `streamFps` | `30` | 向“游戏”标签页推流的每秒帧数，1 到 60 |
| `streamQuality` | `0.9` | 推流的 JPEG 帧的 JPEG 质量，0.1 到 1 |
| `streamLossless` | `true` | 准备 PNG 帧跟得上 `streamFps` 时推流无损 PNG 帧，否则推流 JPEG 帧；`false` 只推流 JPEG 帧 |
| `streamMaxWidth` | `1280` | 推流帧的最大宽度（像素），64 到 4096 |
| `importBeforeRun` | `true` | 每次运行前导入项目资源 |
| `importTimeoutMs` | `180000` | 单个导入步骤（在运行或检查之前）以及单次 `godot_check` 脚本加载的时限 |
| `startTimeoutMs` | `60000` | 从启动到游戏连接的时限 |
| `requestTimeoutMs` | `15000` | 截图、求值、场景树、暂停或继续请求的时限，有请求等待时游戏可保持沉默的最长时间，以及等待、单步或 agent 的输入序列在其按每秒 10 帧所需时间之外最多可用的实际时间；长帧的时间不计入（见[游戏运行](#game-runs)） |
| `busyTimeoutMs` | `120000` | 游戏主循环在一帧中（例如编译着色器的第一帧）最多可停留的时间，超过后等待游戏的请求失败 |
| `stopGraceMs` | `3000` | 被停止的游戏在被终止前用于退出的时间，也是每个 Godot 进程的终止宽限时间 |
| `processOutputBytes` | `1048576` | 每个 Godot 进程的每个输出流保留的控制台输出字节数，至少 1024 |
| `maxLogEntries` | `5000` | 每次运行保留的日志条目数 |
| `maxRuns` | `4` | 在任何电脑上所有 Session 合计可同时运行的游戏数上限，每个游戏在其进程结束前一直计入；电脑的[运行上限](#game-runs)可能更低 |
| `runMemoryBytes` | `8589934592`（8 GiB） | 每个游戏所需的电脑物理内存：运行上限至多为电脑内存除以此值并四舍五入到整数；`0` 表示不考虑内存 |
| `runCores` | `4` | 每个游戏所需的逻辑处理器数：运行上限至多为电脑的逻辑处理器数除以此值并向下取整；`0` 表示不考虑处理器 |
| `idleRunStopMs` | `60000` | agent 启动的游戏须闲置（没有“游戏”标签页显示、也没有请求在用）多久，遇到已达[运行上限](#game-runs)的启动才会停止它；`0` 让这样的启动等待或直接失败 |
| `runSlotWaitMs` | `120000` | 其他 Session 的游戏占满所有运行位置时，agent 的游戏启动等待空位的时长，超时后失败；从“游戏”标签页发起的启动从不等待；`0` 让 agent 的启动也立即失败 |
| `maxHeadlessProcesses` | `2` | 同时运行的 `godot_check` 进程、供其他插件使用的导入与 `godot_script` 运行前的导入、导出以及实例组数上限；之后的按顺序等待，直到有一个结束 |
| `maxScripts` | `4` | 在任何电脑上所有 Session 合计可同时运行的 `godot_script` 运行数上限；之后的按顺序等待，直到有一个结束。电脑的上限可能更低 |
| `scriptMemoryBytes` | `2147483648`（2 GiB） | 每个 `godot_script` 运行所需的电脑物理内存：同时运行的数量至多为电脑内存除以此值并四舍五入到整数；`0` 表示不考虑内存 |
| `scriptCores` | `2` | 每个 `godot_script` 运行所需的逻辑处理器数：同时运行的数量至多为电脑的逻辑处理器数除以此值并向下取整；`0` 表示不考虑处理器 |
| `keptScriptResults` | `20` | 每个项目在其数据文件夹的 `wasd-script-runs` 中保留的 `godot_script` 调用文件夹数；新的调用会删除超出此数的最旧文件夹，但仍在运行的调用的文件夹除外 |
| `minAvailableMemoryBytes` | `1073741824`（1 GiB） | 启动游戏、`godot_check` 进程、`godot_script` 运行、导出或实例组时电脑必须有的可用内存；`0` 关闭此检查 |
| `memoryWaitMs` | `60000` | agent 的游戏启动、`godot_check` 进程、`godot_script` 运行、导入、导出或实例组等待 `minAvailableMemoryBytes` 可用内存的时长，超时后失败；从“游戏”标签页发起的启动从不等待；`0` 让其他启动也立即失败 |
| `memoryRecheckMs` | `1000` | 启动等待内存期间，两次检查可用内存之间的间隔 |
| `hiddenFps` | `10` | [无人显示或使用的无窗口游戏](#game-runs)的每秒帧数，取值 0 到 60；`0` 让所有游戏保持自身帧率 |
| `hiddenDelayMs` | `30000` | 游戏连接后、最后一个“游戏”标签页不再显示它后，或其最后一个请求结束后，经过多长时间开始应用 `hiddenFps` |
| `agentRunsMuted` | `true` | agent 启动的运行是否默认无音频，除非 `godot_run` 另行指定 |
| `minWindowHeight` | `720` | 未指定窗口大小的运行，在项目的拉伸模式会缩放其内容时（见[游戏运行](#game-runs)），把高度较小的项目窗口按整数倍放大，使高度接近此像素值；`0` 保留每个项目的窗口大小 |
| `recordQuality` | `0.92` | [`godot_record`](#views-and-recordings) 捕获的帧的 JPEG 质量，0.1 到 1 |
| `recordBufferBytes` | `1073741824`（1 GiB） | 窗口编码录制慢于游戏捕获帧时，宿主为其保留的已捕获帧的字节数；保留的帧达到 32 MiB（或此值的一半，取较小者）时，宿主停止读取游戏；需要超过此值时，录制停止并失败 |
| `maxVideoBytes` | `4294967296`（4 GiB） | `godot_record` 保存的视频的最大大小 |
| `webTemplateArchiveUrl` | `https://github.com/WASDEngine/WASD-Engine/releases/download/web-template-4.8-wasd.1/web-template-4.8-wasd.1.tpz` | 包含运行时 Godot 版本 Web 模板的导出模板归档；[Web 导出](#web-export)只从中下载该模板；须为 http 或 https URL。默认值是 WASD Engine 构建的模板 |
| `webTemplateEntry` | `templates/web_nothreads_release.zip` | 单线程 Web 发布模板在该归档中的路径 |
| `webTemplateSha256` | `c8a41563…aa4e25` | 下载的模板必须具有的小写十六进制 SHA-256；与归档一起修改 |
| `webTemplatePath` | `''` | 用来代替下载的绝对路径 Web 发布模板 ZIP |
| `windowsTemplateArchiveUrl` | `https://github.com/godotengine/godot/releases/download/4.8-stable/Godot_v4.8-stable_export_templates.tpz` | 运行时 Godot 版本的 Godot 导出模板归档；Windows 的[桌面版导出](#desktop-export)只从中下载其模板；须为 http 或 https URL |
| `windowsTemplateEntry` | `templates/windows_release_x86_64.exe` | 64 位 x86 Windows 发布模板在该归档中的路径 |
| `windowsTemplateSha256` | `582330ed…11f9eb` | 下载的模板必须具有的小写十六进制 SHA-256；与归档一起修改 |
| `windowsTemplatePath` | `''` | 用来代替下载的绝对路径 Windows 发布模板 `.exe` |
| `macosTemplateArchiveUrl` | `https://github.com/godotengine/godot/releases/download/4.8-stable/Godot_v4.8-stable_export_templates.tpz` | 运行时 Godot 版本的 Godot 导出模板归档；macOS 的[桌面版导出](#desktop-export)只从中下载其模板；须为 http 或 https URL |
| `macosTemplateEntry` | `templates/macos.zip` | macOS 模板 ZIP 在该归档中的路径 |
| `macosTemplateSha256` | `f96640cb…946197` | 下载的模板必须具有的小写十六进制 SHA-256；与归档一起修改 |
| `macosTemplatePath` | `''` | 用来代替下载的绝对路径 macOS 模板 ZIP |
| `serverTemplateArchiveUrl` | `https://github.com/godotengine/godot/releases/download/4.8-stable/Godot_v4.8-stable_export_templates.tpz` | 运行时 Godot 版本的 Godot 导出模板归档；[专用服务器导出](#server-export)只从中下载其模板；须为 http 或 https URL |
| `serverTemplateEntry` | `templates/linux_release.x86_64` | Linux x86_64 发布模板在该归档中的路径 |
| `serverTemplateSha256` | `b82e14a8…00a535` | 下载的模板必须具有的小写十六进制 SHA-256；与归档一起修改 |
| `serverTemplatePath` | `''` | 用来代替下载的绝对路径 Linux x86_64 发布模板 |
| `androidTemplateArchiveUrl` | `https://github.com/godotengine/godot/releases/download/4.8-stable/Godot_v4.8-stable_export_templates.tpz` | 运行时 Godot 版本的 Godot 导出模板归档；Android 的[移动端导出](#mobile-export)只从中下载其模板；须为 http 或 https URL |
| `androidTemplateEntry` | `templates/android_release.apk` | Android 发布模板 APK 在该归档中的路径 |
| `androidTemplateSha256` | `6318a9e7…e34e48` | 下载的模板必须具有的小写十六进制 SHA-256；与归档一起修改 |
| `androidTemplatePath` | `''` | 用来代替下载的绝对路径 Android 发布模板 APK |
| `iosTemplateArchiveUrl` | `https://github.com/godotengine/godot/releases/download/4.8-stable/Godot_v4.8-stable_export_templates.tpz` | 运行时 Godot 版本的 Godot 导出模板归档；iOS 的[移动端导出](#mobile-export)只从中下载其模板；须为 http 或 https URL |
| `iosTemplateEntry` | `templates/ios.zip` | iOS 模板 ZIP 在该归档中的路径 |
| `iosTemplateSha256` | `03c70ecf…174d1e` | 下载的模板必须具有的小写十六进制 SHA-256；与归档一起修改 |
| `iosTemplatePath` | `''` | 用来代替下载的绝对路径 iOS 模板 ZIP |
| `androidJavaPath` | `''` | Android 导出用来运行 Godot 签名的 JDK 绝对路径文件夹，其中有 `bin/java` 与 `bin/keytool`；为空时按[移动端导出](#mobile-export)所述自动查找 |
| `androidSdkPath` | `''` | Android 导出使用的 Android SDK 绝对路径文件夹，其中有 `platform-tools/adb` 与 `build-tools/<版本>/apksigner`；为空时自动查找 |
| `exportTimeoutMs` | `600000` | 一次导出（包括它启动的资源导入）的截止时间 |
| `maxInstances` | `4` | 在任何电脑上，一个[实例组](#instance-groups)同时启动的无窗口实例数上限；电脑自身的上限可能更低 |
| `instanceMemoryBytes` | `2147483648`（2 GiB） | 为实例组中每个实例预留的电脑物理内存：一个实例组最多包含电脑内存除以该值后四舍五入的实例数；`0` 表示不考虑内存 |
| `instanceCores` | `1` | 为实例组中每个实例预留的逻辑处理器数：一个实例组最多包含电脑逻辑处理器数除以该值后向下取整的实例数；`0` 表示不考虑处理器 |
| `webCheckCommand` | `[]` | 启动 [Web 检查](#web-check) 所用浏览器的命令行（不含其参数）：桌面应用的可执行文件，以及 Electron 默认应用运行它时的应用文件夹。游戏工具覆盖层从 `WASD_WEB_CHECK_COMMAND` 读取它，桌面应用为其 Host 设置该变量；为空时关闭 Web 检查 |
| `webCheckSeconds` | `20` | 游戏开始稳定绘制帧后 Web 检查观察它的秒数，取值 1 到 600 |
| `webCheckStartTimeoutMs` | `180000` | 从打开页面起，Web 检查等待游戏启动并稳定绘制帧的毫秒数 |
| `webCheckTimeoutMs` | `300000` | 一次 Web 检查的截止时间，包括其浏览器的启动和游戏的加载 |

<a id="runtime"></a>
### Godot 运行时

每次运行和每次 `godot_check` 都会重新解析运行时，并采用第一个匹配项：

1. `runnerPath` 与 `libgodotPath`：你自行构建或安装的 LibGodot runner 与库。
2. 本包 `libgodot/<platform>-<arch>/` 文件夹中的运行时；Git 忽略该文件夹，源码检出可以在其中保留一个运行时，例如供端到端测试使用；仅当其 `runtime.json` 写明当前版本、平台和架构，且 runner 与库都存在时使用。Desktop 应用和 npm 包中都没有。
3. `<dataRoot>/runtime/<runtimeVersion>/` 中由[安装](#managed-runtime)下载的托管运行时，条件相同。

配置的路径不是可用文件时，调用会失败，消息中写明该字段，搜索不再继续。插件从不启动 Godot 编辑器，无论它位于 `PATH`、`/Applications` 还是其他位置，因为编辑器会在窗口中运行游戏。没有任何运行时可用，也没有安装可以[等待](#choice-of-engines)时，`godot_run` 与 `godot_check` 会失败，并要求从“游戏”标签页安装运行时或在配置中设置。

在 macOS 上，每次运行都会传入 `--embedded`，[打过补丁的 LibGodot](../../../wasdengine/libgodot/BUILD.md#the-patches) 用 Metal 把游戏渲染到一个不显示在任何窗口中的图层：不会打开游戏窗口，“游戏”标签页和截图是查看游戏的唯一途径。在补丁未覆盖的 Linux 与 Windows 上，运行会在宿主的桌面上打开普通的游戏窗口，“游戏”标签页同样会为其推流。

<a id="managed-runtime"></a>
### 安装托管运行时

托管运行时是以 LibGodot 形式构建、带有 WASD Engine 补丁的 Godot 4.8；[LibGodot 构建指南](../../../wasdengine/libgodot/BUILD.md)说明了 runner、归档、`runtime.json` 和 manifest。WASD Engine 的任何部分都不附带它：它在用户[选择 Godot](#choice-of-engines) 时下载，或通过“游戏”标签页中的 **安装 Godot** 下载，该按钮在运行时缺失或其安装失败时显示，并调用 `installRuntime` Remote 方法。macOS 的归档约 60 MB，Linux 与 Windows 的约 90 MB。一次安装会：

1. 下载 `runtimeManifestUrl`，要求其字节的 SHA-256 等于 `runtimeManifestSha256`（为空时不检查），并要求其 `version` 等于 `runtimeVersion`；
2. 为宿主的 `<platform>-<arch>` 键（例如 `darwin-arm64`）选择产物；
3. 从产物的 `url`（相对于 manifest URL 解析，必须是 https URL 或指向本机的 http URL）下载归档，并在接收过程中校验其大小和 SHA-256；
4. 用 `tar` 把归档解压到暂存文件夹：`tar` 在该文件夹中运行，唯一的路径参数是 `../<归档名>`，因为 Windows 的 `tar.exe` 以 ANSI 代码页读取参数，而 ANSI 代码页无法容纳用户配置文件夹路径中的所有字符；确认 runner 与库都在其中；并写入 `runtime.json`，其中还写明归档的 URL；
5. 在文件锁保护下把暂存文件夹重命名为 `<dataRoot>/runtime/<runtimeVersion>/`，Windows 因其他程序（例如杀毒软件）正在读取新文件而拒绝时，会在约 10 秒内反复尝试；如果另一个宿主进程在此期间已安装该运行时，则保留那一份；
6. 删除之前的安装所下载的旧版本运行时，以及中断的安装留下的超过一天的文件。更新的版本会保留，以其他方式得到的运行时（例如本地构建）也会保留，在 Windows 上仍有游戏使用的运行时同样保留。

无法访问服务器、连接中断、两分钟内没有收到任何内容，或服务器以 HTTP 408、429、500 及以上的状态应答时，下载会在一秒后再进行一次。在 `runtimePlatforms` 未列出的电脑上（例如 Intel Mac），安装不会下载任何内容，“游戏”标签页会说明 Godot 不支持这台电脑。

安装期间，每个“游戏”标签页都会显示带百分比的“正在下载 Godot”，随后显示“正在校验 Godot”和“正在解压 Godot”。第二个请求会加入正在进行的安装；关闭标签页只会停止它的等待，卸载插件则会取消安装。无论成功还是失败，下载文件和暂存文件都会被删除；失败时会显示原因：manifest 无法访问或其 HTTP 状态、manifest 的 SHA-256 与锁定值不符、manifest 无效或属于其他版本、没有对应平台的构建、下载出错、大小或 SHA-256 不匹配，或归档中缺少运行时文件。`wasdengine/libgodot/build.sh --install <dataRoot>` 会把本地构建安装到同一位置。

<a id="game-runs"></a>
### 游戏运行

一个 Session 最多运行一个游戏。`godot_run`、重启游戏的 `godot_play` 和“游戏”标签页中的 **运行** 会先停止 Session 当前的游戏，再启动下一个；宿主在所有 Session（包括已连接 agent 的 Session）中最多同时运行运行上限个游戏；游戏在其进程结束前一直计入，包括其 Session 关闭后仍在停止的游戏。运行上限是 [`@deepseek-ai/dsh-app-mcp`](../app-mcp/README.zh.md#build-the-tools) 的 `processLimit` 按 `maxRuns`、`runMemoryBytes` 与 `runCores` 算出的值：按默认设置，8 GiB 内存的电脑运行一个游戏，16 GiB 内存、8 个逻辑处理器的电脑运行两个，32 GiB 内存、16 个逻辑处理器的电脑运行四个。在 Apple M3 Pro 上，一个 Defenders of the Wall 游戏的内存峰值为 0.9 GiB。启动时若所有位置都已占用，会先停止由 agent 启动、没有“游戏”标签页显示、也没有请求在用、且闲置最久的游戏，前提是它已闲置 `idleRunStopMs`；该游戏的视图随后说明 WASD Engine 为启动另一个 Session 的游戏而停止了它，agent 的下一次调用也会得到再次调用 `godot_run` 的提示。有视图显示、正在处理请求、闲置时间较短，或由用户用 **运行** 启动的游戏不会这样被停止。agent 的启动找不到可停止的游戏时，最多等待 `runSlotWaitMs`，每当有游戏结束、或有游戏可能已闲置 `idleRunStopMs` 时再次检查；其间其他启动可以占用空出的位置。等待不会占住它的 Session：该 Session 之后的启动或停止（例如“游戏”标签页的 **运行** 或 **停止**）会立即结束等待中的启动，使其以 `GODOT_GAME_ENDED` 失败，并说明游戏被再次启动或被停止；Session 关闭则让它以 Session 已关闭的消息结束。从“游戏”标签页发起的启动，以及等待超时的 agent 启动，以 `godot/too-many-runs` 失败；给 agent 的消息会说明它等了多久，并提示稍后再次调用 `godot_run`，或请用户停止一个游戏。各 Session 的启动逐个获准，因此两个启动不会占用同一个空出的位置。启动还要求电脑有 `minAvailableMemoryBytes` 的可用内存（以操作系统报告的数值为准，因此其他程序以及 Blender、GIMP、SuperCollider 的工作进程都计入其中）；agent 的启动最多等待 `memoryWaitMs`，每隔 `memoryRecheckMs` 检查一次，其 Session 之后的启动、停止或关闭会像结束对空位的等待那样结束这一等待，仍然不足的启动以 `godot/low-memory` 失败，不启动任何进程。Session 的 Agent 结束时（例如 Session 关闭），其游戏会停止；卸载插件会停止所有游戏。

无人显示或使用的无窗口游戏以 `hiddenFps` 的帧率运行：游戏连接后、最后一个[“游戏”标签页](#game-tab)或帧流不再显示它后，或其最后一个请求结束后，经过 `hiddenDelayMs`，宿主就通过 harness 为 `Engine.max_fps` 设置上限；游戏自身的上限更低时保留后者。Godot 不为使用 `--fixed-fps` 的游戏限制帧率，因此 harness 为这样的游戏设置上限时，会在每帧开始时等待，直到这一帧在上限中所占的时间过去，就像 Godot 的帧率限制器在帧结束时所做的那样；每一帧仍让游戏时间前进固定的步长，因此这时游戏时间比实际时间过得慢。显示该游戏的“游戏”标签页，以及工具或标签页的每个请求，都会立即解除上限，且在请求到达游戏之前解除，因此 `godot_wait`、`godot_input`、`godot_performance` 及其他工具看到的都是游戏自身的帧率。受限期间，只要项目的物理节拍能放进受限后的帧（默认每帧最多 8 个物理步，即每秒 10 帧时每秒 80 个节拍），游戏时间就保持原有速度；每帧按固定量移动、不考虑帧间隔的逻辑会变慢。Linux 与 Windows 上有窗口的游戏保持自身帧率，因为用户能看到窗口。在 Apple M3 Pro 上，一个无人显示的 Defenders of the Wall 游戏以自身帧率运行时占用 0.33 个核心，限制为每秒 10 帧后占用 0.04 个核心。

无窗口游戏只在有显示器显示它时才呈现（present）其帧：显示该游戏的“游戏”标签页持有一个 `godot.view` 流，它计为一个显示。没有显示时，harness 把根视口从屏幕上分离，但仍让它把每一帧绘制到其纹理中，截图、录制和帧流读取的正是该纹理，帧率最多为屏幕的刷新率，与呈现时的节奏相同，使用 `--fixed-fps` 的游戏也是如此。一帧呈现时要等窗口服务器（window server）收回上一帧，而其他进程大量呈现帧时，它会迟迟才收回：在 Apple M3 Pro 上，一个游戏旁边另有一个呈现帧的游戏时，它每秒多次卡顿 100 到 600 毫秒；第二个游戏停止呈现后，尽管它仍绘制每一帧，第一个游戏便稳定地以每秒 120 帧运行。只渲染而不呈现的帧不会拖累第一个游戏，只占用处理器的繁忙游戏也不会。

运行使用 `project` 参数指定的文件夹（相对于工作目录），否则使用最近的 `project.godot`：插件按名称顺序广度优先搜索工作目录及其下三层文件夹，并跳过 `.git`、`node_modules`、`.godot`、`.agents` 和 `.wasdengine`（WASD Engine 在其中保存项目状态，例如已移除扩展的备份和 `save` 保存的图像）；`godot_check` 检查整个项目时也跳过这些文件夹。`scene` 必须是现有文件的 `res://` 路径或 `uid://` 引用；不指定时，游戏打开项目的主场景。`width` 与 `height` 一起设置窗口大小，取值为 1 到 16384 像素。不指定时，窗口采用项目的大小：`window/size/window_width_override` 与 `window_height_override` 为正时取它们，否则取 `viewport_width` 与 `viewport_height`；当该大小低于 `minWindowHeight` 且 `window/stretch/mode` 为 `canvas_items` 或 `viewport` 时，运行按使高度最接近 `minWindowHeight` 的整数倍放大窗口，因此 640x360 的像素画游戏以 1280x720 运行，像素保持方正，`godot_run` 的结果会写明放大倍数。拉伸模式为 `disabled` 的项目保持原大小，因为更大的窗口会显示更多的世界。

`args` 在 `--` 之后、harness 自己的参数之前传给游戏，游戏用 `OS.get_cmdline_user_args()` 读取它们，因此游戏自带的捕获或测试模式无需等待请求的代码即可启动：最多 64 个参数，每个最多 4,096 个字符，且都不以 `--wasd-` 开头。`engine_args` 从固定列表中传递 Godot 命令行选项，并检查每个值：`--fixed-fps`、`--max-fps`、`--time-scale`、`--disable-vsync`、`--frame-delay`、`--delta-smoothing`、`--debug-collisions`、`--debug-paths`、`--debug-navigation`、`--debug-avoidance`、`--print-fps`、`--verbose` 和 `--language`；其他选项，例如 `--script`、`--path` 或 `--write-movie`，会被拒绝。使用 `--fixed-fps` 时，无论绘制一帧需要多久，每一帧都让游戏时间前进相同的步长，因此游戏以绘制速度而不是实际时间运行，`--max-fps` 也不会让它变慢；运行还会以 `--wasd-fixed-fps` 把该帧率传给 harness（因为 Godot 不把该选项交给脚本），harness 则让这样的游戏遵守上文的上限。运行的 `launch` 带有这两个列表，因此“游戏”标签页的 **Restart** 会再次传入它们。

运行依次经过以下阶段：

1. `preparing`：从运行创建起，到其导入步骤或启动开始为止，后者紧接着发生。插件先解析项目、场景和运行时，再停止 Session 之前的游戏并创建运行，因此其中任何一项有问题时，调用失败，之前的游戏继续运行；运行上限或内存的拒绝发生在之前的游戏停止之后。C# 项目也在这里失败：其 `project.godot` 在 `application/config/features` 中列出 `C#` 或含有 `[dotnet]` 段，且游戏使用了 C# 脚本，即 `project.godot`（例如自动加载）或 Godot 文件扫描在 `addons/` 之外遇到的文本场景或资源（`.tscn`、`.tres`）指向了某个 `.cs` 文件，经由它们指向的插件场景和资源指向的也算。没有任何文件指向的 `.cs` 文件（例如插件为自己的示例附带的脚本）不会导致拒绝，二进制场景和资源（`.scn`、`.res`）不会被读取。消息会写明该 C# 脚本和使用它的文件，并提示用 GDScript 重写 C# 脚本、移除 C# 设置，因为运行时不运行 C#（见[已知限制](#known-limitations-and-deferred-work)）。
2. `importing`：设置了 `importBeforeRun` 时，Godot 的无界面 `--import` 更新项目的导入数据；该步骤先等待宿主对该项目的其他导入步骤、检查、Web 导出和 `godot_script` 运行结束。其错误和警告进入运行的日志；导入异常退出时会添加一条警告，运行继续，超过 `importTimeoutMs` 则运行失败，并给出 Godot 的最后一行进度和 Godot 已有多久没有输出任何内容，与 [Web 导出](#web-export)的报告相同。
3. `starting`：从启动到游戏连接宿主。插件在 `127.0.0.1` 的随机回环端口上监听，向游戏传入随机令牌；在 `startTimeoutMs` 内没有游戏出示该令牌时，运行失败。
4. `running` 或 `paused`：游戏保持连接期间。
5. `exited`、`crashed` 或 `failed`：运行结束后。以退出码 0 自行退出的游戏，或被用户或 agent 停止的游戏，结束于 `exited`。游戏自行退出时，harness 会说明是关闭窗口还是游戏自己的代码让它退出的，运行的消息也会这样说明：`The game's window was closed, which quit the game.`，或游戏自行退出（就像其代码调用 `get_tree().quit()` 时那样）。关闭窗口的请求只有在游戏最迟于其后一帧退出时才算数，因此询问是否退出并继续运行的游戏之后退出时，算作自行退出。宿主会在运行结束前读取游戏进程退出前发出的内容，即其最后的日志和退出原因，录制暂停读取时也是如此，并最多等待 `stopGraceMs` 让连接关闭；等待中的请求以这条消息失败，agent 的下一次调用会先提示调用 `godot_run` 重新启动游戏，再引用它。从进程退出的那一刻起，游戏不再接受新的请求；宿主仍在读取时开始的停止操作不会改变运行的结束状态。其他任何退出都结束于 `crashed`，关闭连接后仍持续运行 `stopGraceMs` 的游戏、以及停止响应的游戏（见下文）也是如此。在游戏连接之前失败的运行结束于 `failed`。崩溃与失败消息会引用进程输出的最后 20 行。

停止操作会要求游戏退出，超过 `stopGraceMs` 仍在运行时终止进程；从停止开始的那一刻起，游戏不再接受新的请求，发给它的“游戏”标签页输入会被丢弃。报告主循环正忙于某一帧（见下文）的游戏要到这一帧结束才会看到该要求，因此在 Windows 以外的系统上会立即向它发送终止信号：这一帧结束后，runner 收到该信号同样会让游戏退出；`stopGraceMs` 之后进程仍在运行时则强制结束它。因此，陷入无限循环的游戏会在 `stopGraceMs` 内停止，而不是两倍的时间。有请求在等待时，若游戏在 `requestTimeoutMs` 内没有发送任何内容，就是停止了响应：运行中的游戏的主循环至少每秒报告一次状态，而下文的忙碌报告来自 harness 的一个从不等待主循环的线程，因此游戏的整个进程已停止（例如操作系统在写崩溃报告时挂住了崩溃的游戏，或安全软件挂起了它），或其连接已停滞。宿主随即让等待中的请求以 `The game stopped responding` 失败（消息提示 agent 调用 `godot_run` 重新启动游戏），不要求游戏退出就终止它，并以游戏的最后输出把运行结束于 `crashed`。宿主只在读完已到达的内容之后才判断沉默，并在有请求等待时至少每秒检查一次；若检查因宿主自身没有运行（例如电脑睡眠）而迟到一秒（或 `requestTimeoutMs` 的一半，取较小者），游戏的沉默从那时起算，时限迟到同样久的请求以 `GODOT_REQUEST_TIMEOUT` 失败，游戏继续运行。一帧可能让主循环停留得久得多，例如编译着色器的第一帧，或构建大型场景的脚本。这样的一帧进行到一秒后，harness 的一个线程每秒报告一次主循环忙碌：此时游戏不算沉默，即时请求会等待这一帧结束，而不是在时限到达时失败，之后还有 `requestTimeoutMs` 的时间等待回答；这一帧第一秒之后的时间也不计入等待、单步、输入序列、`godot_eval` 代码、`godot_performance` 采样或 `godot_audio` 采集的实际时间。一帧让主循环忙碌达到 `busyTimeoutMs` 时，等待中的请求会失败，消息会指明是哪一帧，说明游戏仍在运行，并提示修复不 await 就循环的脚本、再调用 `godot_run` 重启游戏，这一帧持续期间发出的请求会立即失败。持续 `requestTimeoutMs` 或更久的一帧会记录一条警告，`godot_run` 会把它列入启动时的问题。录制让宿主停止读取游戏的连接时（见[视图、代码与录制](#views-and-recordings)），宿主无从判断，因此这期间游戏的沉默不会让任何请求失败。宿主放弃一个等待、单步或输入序列时（因为调用方取消了它，或游戏停止了响应或一直忙碌），会要求游戏丢弃该请求，被丢弃的输入序列会释放它仍按住的键、按钮和动作。宿主进程退出时 LibGodot runner 随之退出，harness 在与宿主的连接关闭时让游戏退出。

agent 启动的运行使用 Godot 的 `Dummy` 音频驱动，除非 `godot_run` 传入 `muted: false` 或 `agentRunsMuted` 为 `false`。从“游戏”标签页启动的运行会播放音频。

`godot_run` 以 `web: true` 启动的运行会传入 `--rendering-method gl_compatibility`，因此无论项目的 `rendering/renderer/rendering_method` 如何设置，游戏都使用其 [Web 构建](#web-export)的兼容性渲染器渲染，显示已发布游戏的玩家看到的着色、阴影和缺失的效果。其 `launch` 带有 `web: true`，因此“游戏”标签页的 **运行** 会以同样方式重启它，其渲染器显示为 `opengl3 / gl_compatibility`。这种运行使用桌面 OpenGL 驱动而非浏览器，因此只有浏览器才有的限制和卡顿由 [Web 检查](#web-check)报告。

<a id="harness"></a>
### harness

harness 不会被复制到项目中：每次运行都通过 Godot 的 `--script` 选项，传入本包 `runtime/wasd_harness.gd` 在 `<dataRoot>/payload/` 中的副本，`project.godot` 以及项目的场景和脚本保持不变。导入步骤写入的导入数据与 Godot 编辑器相同。harness 是游戏的主循环：它连同项目的自动加载打开主场景或请求的场景，在游戏暂停时继续为宿主服务，通过 Godot `Logger` 记录打印的行以及带脚本回溯的错误，并通过回环连接响应宿主的截图、帧流、帧率、呈现、输入、等待、单步、暂停、继续、取消、求值、场景树、控件查找、视图、录制、性能、音频和退出请求，每个应答都在此前记录的日志条目之后发送，因此结果包含其请求打印的内容。游戏退出时，它会告诉宿主是关闭窗口、游戏自己的代码，还是宿主的退出请求让游戏退出的。连接上的消息都不超过 64 MiB（超过时宿主会关闭连接，游戏随之退出）：本会更大的应答变成说明这一点的错误应答，截图、视图和音频捕获也是如此；流式帧被丢弃，录制的帧计为跳过。`godot_eval` 返回的值中，每个数组或字典（包括 packed 数组）最多保留 200 项，每个字符串最多 16,384 个字符，最多 8 层，总共约一百万个字符，其余部分由 `… (83886080 items in all)` 这样的标记代替；日志条目最多保留其消息的 4,000 个字符（附注明长度的标记）和回溯的 32 帧。在 WASD Engine 自己的 LibGodot 构建（从 `4.7.2-wasd.3` 起）上，它通过运行时的 `WASDEngineRuntime` 单例剖析脚本；在其他运行时上，`godot_performance` 会说明无法剖析。

<a id="tools"></a>
### 工具

每个工具都作用于调用方 Session 的游戏；在 Session 之外调用会失败。

| 工具 | 参数 | 结果 |
|---|---|---|
| `godot_run` | `project`、`scene`、`width`、`height`、`muted`、`web`、`args`、`engine_args`、`wait`、`screenshot` | 启动或重启游戏（`web: true` 时使用其 Web 构建的兼容性渲染器，并使用给出的[启动选项](#game-runs)）并等待其运行，然后报告阶段、项目、场景、窗口大小及其放大倍数、渲染器、Godot 版本、无窗口、静音与 Web 标志、启动选项，以及从导入到调用返回期间记录的最多 20 条错误和警告；游戏启动失败，或开始运行后一秒内结束，则调用失败。`wait` 随后像 `godot_wait` 那样让这么多秒未暂停的游戏时间过去，游戏已暂停时则说明这一点；`screenshot: true` 另附一张截图，因此一次调用就能启动并查看游戏；无法接收图像的调用方会在游戏启动前被拒绝 |
| `godot_stop` | 无 | 游戏结束后返回 `Stopped the game.`，或返回 `No game was running.` |
| `godot_play` | `project`、`steps`（1 到 32 步）、`restart`、`timeout_seconds`（默认 120，5 到 600） | 在一次调用中测试游戏：启动游戏，或在 Godot 导入所读取的文件自游戏启动以来有改动时重启它，然后按顺序运行各步骤，每一步执行 `code`、`events` 或 `click` 之一，接着 `wait`，再拍下 `shot`（`region` 限定其范围，`save` 另行保存）；返回每一步的值和打印的行、标出记录它们的步骤的新错误和警告，以及一张包含所有截图的图像；见[游戏测试](#play-tests) |
| `godot_screenshot` | `max_width`（默认 1280，64 到 4096）、`region`、`coordinate_space`、`path`、`replace`、`save` | 一张游戏窗口的 PNG 图像，缩小到 `max_width` 像素宽，或其中 `region` 矩形按窗口自身像素的图像，并附上图像大小、窗口大小、区域、帧号以及游戏是否暂停；给出 `path`（`.png` 文件）或 `save`（项目 `.wasdengine/screenshots` 文件夹中的新文件）时，还会把图像保存到那里，供接受图像文件的工具使用，例如 `graphics_review`；见[视图、代码与录制](#views-and-recordings) |
| `godot_input` | `events`（最多 256 个）、`screenshot`、`coordinate_space` | 依次执行事件，其中的等待和按住按实际时间计算，然后报告事件数、帧数、秒数和当前帧；`screenshot: true` 会附加一张截图。序列在其等待时间、按每秒 10 帧计的每个等待一帧与开始的一帧，再加上 `requestTimeoutMs` 的实际时间过去后提前结束，并报告已执行的事件 |
| `godot_wait` | `seconds` 或 `frames`、`screenshot` | 让游戏经过这么多未暂停的游戏时间或这么多帧（1 到 100000）；游戏暂停时拒绝 `seconds`；等待在其秒数（或按每秒 10 帧计的帧数）加上 `requestTimeoutMs` 的实际时间过去后提前结束，并报告已经过的游戏时间和帧数，例如游戏自行暂停时 |
| `godot_view` | `node` 或 `asset`、`bone`、`yaw`、`pitch`、`distance`、`radius`，或 `camera`；`fov`、`isolate`、`lighting`、`animation`、`time`、`width`、`height`（默认 1280x720，最大 4096）、`path`、`replace`、`save` | 一张在游戏内部用独立相机、按独立尺寸绘制的游戏 3D 世界的 PNG 图像，不改变窗口或游戏相机，并附上相机的位置、方向和视野，以及取景的中心和半径；给出 `path` 或 `save` 时，像截图一样还会保存下来；见[视图、代码与录制](#views-and-recordings) |
| `godot_record` | `seconds`（0.5 到 120）、`fps`、`max_width`、`path`、`replace`、`events`、`code`、`coordinate_space`、`sheet_frames`（默认 12，最多 24） | 在事件播放、`code` 运行期间把游戏录制为 MP4 文件，返回文件路径、大小、编解码器、帧数、跳过的帧数、时长、帧率和帧尺寸，代码如何结束以及游戏在此期间打印的最多 10 行，模型能看图像时并附上一张取自整段录制的帧的 JPEG 拼图 |
| `godot_control` | `action`（`pause`、`resume` 或 `step`）、`frames` | 暂停或继续游戏，或运行 `frames` 帧（默认 1，最多 100000）后再次暂停；单步期间游戏被暂停、继续或再次单步时（例如在“游戏”标签页中），以及按每秒 10 帧计的帧数加上 `requestTimeoutMs` 的实际时间过去后，单步提前结束，结果会写明原因；报告暂停状态和帧号 |
| `godot_eval` | `expression` 或 `code`、`node`、`timeout_seconds`（code，默认 10，1 到 300）、`screenshot` | 在运行中的游戏里对 Godot `Expression` 求值，其中定义了 `scene`、`root`、`tree`、引擎单例和自动加载，以 `node` 处的节点或当前场景为基对象；或把 GDScript `code` 作为函数体运行；返回 JSON 形式的值及其 Godot 类型，以及游戏在此期间打印的最多 20 行、1,500 个字符（失败消息也会引用它们），`screenshot: true` 时另附求值之后的截图 |
| `godot_scene_tree` | `node`、`depth`（默认 6，最多 64）、`max_nodes`（默认 400，最多 5000） | 缩进的大纲，列出节点名称、类、脚本、位置、大小、隐藏节点、Label 与 Button 文本，以及被禁用的处理 |
| `godot_performance` | `seconds`（默认 2，0.25 到 20）、`scripts`（默认 true）、`engine_calls`（默认 false） | 在这段真实时间内采样游戏，报告帧率、帧时间百分位数与尖峰、每帧各阶段的平均与最大毫秒数、渲染器测得的 GPU 与渲染 CPU 时间、绘制的对象、图元与绘制调用数、内存与显存、对象数及其变化、物理物体、管线编译、导航、音频延迟、场景树普查、自定义 `Performance` 监视器，以及帧率限制；随后，除非 `scripts` 为 false，再以同样的秒数剖析脚本，报告每个脚本及其最耗时的函数每帧的毫秒数，指定 `engine_calls` 时还报告它们调用的引擎方法 |
| `godot_audio` | `seconds`（默认 3，0.25 到 30）、`events`（最多 256 个）、`coordinate_space`、`path`、`replace`、`picture` | 在这些事件从开始处播放的同时，采集这么长的游戏混音，报告电平、响度、削波、静音、频谱、含有声音的片段、播放过的音频播放器以及总线，`picture` 为 true 且模型能看图像时附上波形与声谱图；`path` 把采集保存为 16 位 `.wav` 文件，除非 `replace` 为 true，否则不覆盖已有文件 |
| `godot_logs` | `since`、`levels`、`limit`（默认 200，最多 1000） | 游标 `since` 之后、或本 Session 上次读取之后的日志条目，以及下一个游标 |
| `godot_check` | `paths`、`project` | 项目自上次导入以来有改动时先导入项目，然后在无界面 Godot 中加载 GDScript 文件而不运行游戏，每个问题只列一次并附上它所指的脚本行，之后列出仅因加载了无法编译的脚本而失败的脚本 |
| `godot_script` | `script`、`args`、`runs`、`fixed_fps`、`exclusive`、`timeout_seconds`、`project` | 项目自上次导入以来有改动时先导入项目，然后在无界面 Godot 中针对项目运行继承 `SceneTree` 或 `MainLoop` 的 GDScript 而不运行游戏：运行一次，或按 `runs` 的每个条目同时各运行一次，需要时以固定帧率运行；并报告其输出的结尾、引擎错误，以及每次运行写入其文件夹的文件 |

`godot_screenshot`、`godot_input`、`godot_wait`、`godot_view`、`godot_record`、`godot_control`、`godot_eval`、`godot_scene_tree`、`godot_performance` 和 `godot_audio` 需要已连接的游戏。在 Session 第一次运行之前，它们以 `No game is running in this Session; call godot_run first.` 失败；游戏启动或停止期间，以 `The game is starting or stopping; call godot_run to wait for it.` 失败；游戏结束后，它们写明游戏的阶段并引用崩溃或失败消息。

失败的调用带有一个供用量报告统计的代码。被拒绝的参数为 `GODOT_ARGUMENT`，在没有游戏运行时调用需要游戏的工具为 `GODOT_NOT_RUNNING`，游戏在 `godot_run` 或 `godot_play` 启动期间结束为 `GODOT_GAME_ENDED`。游戏拒绝的请求为 `GODOT_REQUEST_REFUSED`，游戏未在 `requestTimeoutMs` 内回答的请求，或超过其 `timeout_seconds` 的 `godot_eval` 代码，为 `GODOT_REQUEST_TIMEOUT`；游戏在 `requestTimeoutMs` 内什么也没发送时，正在等待的请求为 `GODOT_NOT_RESPONDING`，其主循环在一帧中花费了 `busyTimeoutMs` 时为 `GODOT_BUSY_FRAME`；`godot_eval` 的代码在错误处停止时为 `SCRIPT_ERROR`。超出同时运行游戏数的启动为 `GODOT_TOO_MANY_RUNS`，在内存不足的电脑上启动为 `LOW_MEMORY`，没有可用 `project.godot` 的文件夹或 C# 项目为 `GODOT_PROJECT`，没有 Godot 运行时的电脑（包括安装失败时）为 `GODOT_UNAVAILABLE`，配置的运行时路径不是可用文件时为 `RUNTIME_CONFIG`。无法运行的 `godot_script` 请求为 `GODOT_SCRIPT_NOT_RUN`，失败的检查为 `GODOT_CHECK_FAILED`，失败的录制为 `GODOT_RECORDING_FAILED`；其他插件运行的导出以 `GODOT_EXPORT_FAILED`、`GODOT_EXPORT_TEMPLATE` 或 `GODOT_ANDROID_TOOLCHAIN` 失败，Web 检查以 `GODOT_WEB_CHECK_FAILED` 失败。失败的消息附上代码打印的行或新错误和警告的报告时，失败保留其代码。

使用 `screenshot: true` 时，`godot_input` 和 `godot_wait` 会在向游戏发送任何内容之前检查模型路由能否查看图像，不能时直接失败，不对游戏执行任何操作。事件或等待之后的截图失败不会让调用失败，因为游戏已经执行了操作：结果文本写明 `The screenshot after the events failed: <reason>` 或 `The screenshot after the wait failed: <reason>`。

`godot_input` 接受以下事件：`key`，带 `W`、`Space`、`Left`、`Enter` 或 `Escape` 等 Godot 键名（不区分大小写，也可带 Godot 常量的 `KEY_` 前缀，例如 `KEY_PAGEUP`，单词之间可用空格、下划线或连字符分隔，也可不分隔，例如 `Page_Up`），或其他系统对按键的叫法，例如 `ArrowLeft`、`Esc`、`Return`、`Control`、`Cmd` 或 `Option`，或带 `keycode`；`text`，逐字符输入；`mouse_button`，在 `x` 与 `y` 处使用 `left`、`right`、`middle` 或滚轮按钮；`mouse_motion`；`action`，用于 `ui_accept` 等输入映射动作，可带 `strength`；`joy_button` 与 `joy_axis`，用于某个手柄 `device`；以及 `{ "wait": seconds }`，它让序列暂停这么多实际时间。按下的键或按钮会保持按下，直到对应的释放事件，或直到其 `hold` 时间（同样按实际时间计算）结束。未知的键会让序列失败并给出键名示例，未知的动作会让序列失败并列出项目自己的最多 40 个输入动作以及内置的 `ui_` 动作。游戏按到达顺序一次执行一个输入序列，包括“游戏”标签页的输入。agent 序列的时限从游戏收到它时开始计算，因此排在其他输入之后的序列可能在执行第一个事件之前就结束；“游戏”标签页的输入没有时限，因此排在 agent 序列之后的一批输入仍会送达其中的按键和按钮释放。不带 `x` 和 `y`、带 `dx` 或 `dy` 的 `mouse_motion`，即捕获鼠标的游戏读取的相对移动，发生在窗口中心。鼠标坐标是 Session 最新截图的像素，插件会把它换算为窗口像素，保持窗口尺寸的重启之后也是如此；以其他窗口尺寸重启之后，带位置的事件会失败，直到下一张截图，其消息写明两个窗口尺寸；只带 `dx` 和 `dy` 的 `mouse_motion` 则按窗口像素移动，Session 还没有任何截图时所有坐标也都是窗口像素；`coordinate_space: "window"` 则直接接受窗口像素。

每个结果末尾都附有该运行自本 Session 上一次 Godot 工具调用以来记录的警告、错误、脚本错误和着色器错误。如果在此期间有一次启动（由工具或从“游戏”标签页发起）替换了本 Session 的游戏，报告会先在单独的标题下列出被替换的游戏记录、且尚无结果列出的这些条目，不含停止后引擎在退出过程中打印的内容。相同的条目（级别、文件、行和消息都相同，无论由导入步骤还是由游戏记录）只计一次并附上次数，显示游戏记录的那一条，只有全部由导入步骤记录时才带导入步骤的标记；两份列表合计最多 10 组，当前游戏的优先，其余给出数量。如果某次运行的日志已满，在有结果列出之前丢弃了错误或警告，报告会分别给出丢弃的数量，并对当前游戏说明 `godot_logs` 可显示日志中仍保留的条目。位于 `addons/` 之外的项目脚本中的条目会引用它所指的那一行，除非该文件在条目记录之后有改动，或者对于游戏记录的条目，在游戏启动之后有改动，因为游戏运行的是它启动时的脚本；位于引擎或扩展代码中的条目会写明其回溯中的第一个项目脚本，即调用它的位置。游戏运行期间，没有新条目且没有丢弃条目的结果以 `No new errors or warnings.` 结尾，但 `godot_run`、`godot_stop`、`godot_logs`、`godot_check` 和 `godot_script` 的结果，以及启动时遇到无法加载的脚本的 `godot_play` 的结果除外。失败消息列有条目时也附带同样的报告。`godot_run` 和 `godot_play` 自行报告导入和启动期间的问题，同样分组，日志丢弃的那些由结尾的报告计数，此时 `godot_run` 不会说没有记录任何错误或警告；`godot_eval`、`godot_record` 或 `godot_play` 的步骤运行的代码因错误而停止时，它停在的那些错误不列入报告，因为失败消息已列出它们，而以其他方式失败（例如达到时限）的代码的错误，以及仍在游戏中运行的其他代码的错误，仍列入报告；`godot_stop` 不列入游戏关闭连接后引擎在退出过程中打印的内容，例如退出时仍未释放的对象，这些内容仍可通过 `godot_logs` 读取；`godot_logs` 会把截至其下一个游标的所有条目标记为已报告，包括被其 `levels` 过滤掉的条目，但不包括它读取之前日志已丢弃的错误和警告，这些由它结尾的报告计数。

一次运行保留其最新的 `maxLogEntries` 条日志。每个条目带有在宿主所有运行中递增的序号、来源（`game` 表示 harness 日志记录器，`process` 表示 Godot 进程的控制台输出，`import` 表示导入步骤）、级别（`stdout`、`stderr`、`warning`、`error`、`script_error` 或 `shader_error`）、消息（插件在 4,000 个字符处截断），以及 Godot 报告时提供的文件、行号、函数和脚本回溯。游戏进程的控制台输出在游戏关闭连接后进入日志；游戏启动失败时，全部输出都会进入日志。游标之后的条目已被丢弃时，`godot_logs` 会报告这一情况。日志会统计它收到的错误和警告，包括已丢弃的，以便报告给出丢弃的数量。

`godot_check` 按游戏加载脚本的方式加载脚本。Godot 通过项目的导入数据查找脚本用 `class_name` 声明的类、`uid://` 路径指向的文件，以及纹理等已导入的资源，而这些数据由导入写入；因此，当这些数据可能比项目文件旧时，检查会先运行运行前导入步骤所用的无界面 `--import`：插件加载以来该项目还没有开始过以退出码 0 结束的导入、项目数据文件夹中缺少类缓存 `global_script_class_cache.cfg`，或者在最近一次这样的导入开始之后，导入读取的某个文件发生了变化。文件的修改时间或状态变更时间较晚即视为发生变化，因此移入项目的文件也算在内。查找变化的文件时，跳过导入所跳过的内容：隐藏的文件和文件夹、数据文件夹（`.godot`；`application/config/use_hidden_project_data_directory` 为 `false` 时为 `godot`）、包含 `.gdignore` 文件或另一个项目的 `project.godot` 的文件夹，以及导入在其导入的文件旁边写入的 `.import` 与 `.uid` 文件。与运行前的导入一样，这次导入向项目写入 Godot 编辑器会写入的内容，执行导入的编辑器也会运行项目已启用的编辑器插件和 `@tool` 脚本。导入异常退出或超过 `importTimeoutMs` 时，检查不会失败：结果以一条警告开头，说明有关 `class_name` 类或已导入资源的错误可能是误报，下一次检查会再次导入。宿主对同一项目的导入步骤、检查和 Web 导出逐个执行，并且在该项目有 `godot_script` 运行时一个也不执行，因此同时开始的检查和运行导入步骤不会同时导入该项目。最多同时运行 `maxHeadlessProcesses` 个检查与 Web 导出，每个检查连同其前的导入；之后的检查等待空位，得到空位后，若电脑的可用内存少于 `minAvailableMemoryBytes`，则不启动 Godot 并失败。

随后，检查启动一个无界面 Godot，通过 `runtime/wasd_check.gd` 加载每个脚本，绕过资源缓存。在加载某个扩展文件夹的第一个脚本之前，它先加载该文件夹 `plugin.cfg` 指定的脚本，就像编辑器先加载编辑器插件、再加载其扩展的其余部分一样。扩展文件夹是脚本路径上 `res://addons/` 之下第一个含有 `plugin.cfg` 的文件夹，因此嵌套在供应商文件夹中的扩展会像编辑器的插件搜索那样被找到。这次加载的每个错误都归入其所在文件对应的受检脚本，否则归入插件脚本；请求未包含该插件脚本时，报告会把它列在受检脚本之后。受检脚本自身加载时再次遇到的插件错误同样归入插件，因此每个错误只出现一次，干净的脚本保持干净。Dialogue Manager 等扩展依赖这一顺序：视图脚本使用其插件的类，而插件预加载视图的场景；若先加载视图脚本，就会在它仍在加载时经由该场景再次遇到它，Godot 会把它报告为不存在的资源。它不创建自动加载，也不打开场景，因此它运行的项目代码只有加载本身运行的代码：被加载脚本的静态初始化代码，以及项目声明为全局类的自定义资源加载器和保存器。它检查 `paths` 指定的文件和文件夹（`res://` 路径或相对于工作目录的路径），或检查项目的每个 `.gd` 文件，最多 400 个。不指定 `project` 时，它使用本 Session 当前或上一次运行的项目，否则使用最近的项目。它列出脚本加载期间 Godot 在 `res://` 文件中记录的错误和警告，因此预加载脚本中的错误会写明那个脚本；没有此类条目的脚本会得到第一个引擎错误（如果有）。这个 Godot 在报告完每个脚本之前结束或超过 `importTimeoutMs` 时，检查失败。引用单例自动加载的脚本与在游戏中一样进行检查，只是场景自动加载的类型为 `Node`，因此检查不会报告使用场景自动加载成员时的类型错误。项目的 `debug/gdscript/warnings` 设置视为错误的警告会让脚本加载失败，检查把它报告为脚本错误，其消息以 `(Warning treated as error.)` 结尾；其他警告 Godot 只记录给调试器，因此检查不会报告。检查脚本与 harness 在自己的文件中关闭 Godot 4.8 的全部 GDScript 警告，因此在把警告视为错误的项目中也能编译，而项目自身的脚本仍遵循项目的设置。

`godot_performance` 向游戏发送一个 `performance` 请求，并在 Host 上汇总其回答。harness 以一次主循环迭代开始到下一次开始的时间作为一帧，并用引擎信号为各阶段计时：物理从本次迭代的第一个 `physics_frame` 到 harness 的 `_process`，harness 自身的工作从那里到 `process_frame`，脚本与节点从 `process_frame` 到 `RenderingServer.frame_pre_draw`，绘制从那里到 `frame_post_draw`；其他是帧的其余部分，例如等待帧率上限。GPU 与渲染 CPU 时间来自根视口的渲染时间测量，采样期间开启，之后关闭；渲染器不报告 GPU 时间时，结果会说明。在 macOS 上，Godot 的 Metal 驱动从 Godot 4.8 起采集 GPU 时间戳，WASD Engine 的 LibGodot 构建则从 `4.7.2-wasd.3` 起就已采集；但驱动以资源冒险跟踪（hazard tracking）代替屏障时不采集，设置 `GODOT_MTL_SYNC_MODE=none` 时以及在处理器名称含 `Virtual` 的虚拟机上就是如此。每个内置 `Performance` 监视器在开始和结束时各读取一次，因此对象数显示其变化，管线编译计入采样期间发生的次数。普查从根节点遍历场景树，不含内部子节点，最多 200,000 个节点；节点可以处理且其处理已开启时计为处理中。一次采样最多记录 20,000 帧，之后的帧只计数。测量期间游戏照常运行：结果计入暂停的帧，harness 时间包含从 GPU 取得 Game 标签页流式传输的帧（随后由工作线程编码），Metal 上的无窗口运行最多以显示器的刷新率显示帧，关闭 VSync 时也是如此。百分位数采用最近秩法，尖峰指长于中位数两倍的帧。游戏在采样的秒数加上 `requestTimeoutMs` 的真实时间后提前结束采样，调用被取消时也会结束采样。

除非 `scripts` 为 false，采样随后再以同样的秒数，用 WASD Engine 的 LibGodot 构建中的脚本剖析器继续进行，它们为每个 GDScript 函数计时。剖析器会拖慢脚本，因此它们只在测完帧之后运行，帧时间不受其影响。结果为每个脚本给出其每帧的自身时间：在其函数的代码以及这些函数在有类型的值上调用的引擎方法中所花的时间，不含它们调用的脚本函数（后者计入各自的脚本），也不含在无类型的值上调用的引擎方法（剖析器不计入它们）。指定 `engine_calls` 时，剖析器还为函数在游戏主线程上调用的每个引擎方法计时，在函数下列出最耗时的那些，并把它们全部计入函数的自身时间，因此各脚本的时间之和就是该线程上全部 GDScript 的时间；为引擎方法计时会在剖析脚本期间拖慢每次引擎方法调用。harness 只在运行时的剖析器仅在主线程上记录引擎方法时才请求为它们计时，运行时通过其 `WASDEngineRuntime` 单例的 `is_native_call_profiling_thread_safe` 报告这一点，WASD Engine 从 `4.7.2-wasd.4` 起的构建都会报告；更早的运行时在每个线程上不加锁地记录，可能让在其他线程上运行脚本的游戏崩溃，因此在这些运行时上，结果会说明它略去了引擎方法。它列出最耗时的八个脚本，每个脚本中最耗时的三个函数及其每帧调用次数、自身与总时间以及函数体开始的行号，以及每个函数中最耗时的两个引擎方法。harness 自身的函数不计入。没有剖析器时（例如上游的 LibGodot 构建），结果会说明。

`godot_audio` 向游戏发送一个 `audio` 请求。harness 在 Master 总线效果链的末尾加入一个 `AudioEffectCapture`，因此采集的是完整的混音，之后再把它移除；Master 总线在效果之后才应用其音量，因此宿主按 harness 报告的音量与静音（开始时以及每次变化）缩放采样。静音运行的 `Dummy` 音频驱动不向任何设备播放，但照常混音，因此它的音频也能采集。harness 每帧从 4 秒的缓冲区取出采集到的音频；游戏两帧之间卡顿更久时会丢失音频，结果会说明丢了多少。采集期间，harness 跟踪每个 `AudioStreamPlayer`、`AudioStreamPlayer2D` 和 `AudioStreamPlayer3D`（最多 500 个，包括进入场景树的），并报告开始播放的那些及其流、总线、音量、开始次数和时间，以及每条总线的音量、静音、独奏、旁路、发送目标、效果和最大峰值。JSON 无法表示无穷大或 NaN，因此 harness 报告的音量与峰值都在 ±200 dB 以内：`linear_to_db(0.0)` 与为 0 的 `volume_linear` 得到的 -inf dB，以及总线的 NaN 音量，报告为 Godot 最低的总线峰值 -200 dB，inf 报告为 200 dB。结果把 -200 dB 的音量写作 `-inf dB`，并把总线峰值取整到 0.1 dB，因此浮点峰值为 -199.99998 dB 的静音总线显示为 `silent`。宿主用 [`@deepseek-ai/dsh-game-audio`](../game-audio/README.zh.md) 的测量和图像测量这些采样，与“音频”标签页测量声音文件的方式相同，并找出高于 -50 dBFS 的片段，短于 150 毫秒的间隔会并入。事件像 `godot_input` 那样从采集开始处播放，采集结束时仍在运行的事件会被取消。采集在其秒数加上 `requestTimeoutMs` 的真实时间后提前结束。`ctx.godot` 和其他插件可以通过 `GodotRun.audio` 采集，其可选的停止信号会提前结束采集，并保留截至当时的音频。

结果文本不超过 6,000 个字符（`godot_play` 为 8,000 个），被截断时以 `… (output shortened)` 结尾；引用的日志消息不超过 500 个字符。`godot_logs` 在达到文本上限之前结束本页，其下一个游标紧跟在最后一个列出的条目之后。

`godot_script` 在设置了 `importBeforeRun` 且项目自上次导入以来有改动时，先像 `godot_check` 那样导入项目，使此后新增的类名和资源可用；这次导入会等待 `maxHeadlessProcesses` 中的一个空位，并等待该项目的其他导入步骤、检查和导出结束。随后它用解析出的运行时执行 `--headless --path <project> [--fixed-fps <fixed_fps>] --script <res path> -- <args>`，用于 GUT 的 `res://addons/gut/gut_cmdln.gd` 等测试扩展的命令行运行器、构建或生成脚本，以及测量。`script` 是 `res://` 路径或相对于工作目录的路径，必须是项目内的 `.gd` 文件。`args` 放在 `--` 之后传给脚本，脚本用 `OS.get_cmdline_user_args()` 读取。`fixed_fps`（1 到 1,000）让每一帧不论实际耗时多久，都使游戏时间前进 `1/fixed_fps` 秒，因此 `_process` 与物理在每次运行中得到相同的 delta，无界面脚本以电脑允许的最快速度运行。脚本退出或达到 `timeout_seconds`（默认 120，最多 900）时运行结束。LibGodot 不暴露引擎的退出码，因此脚本退出后运行器总是以 0 退出，无论它向 `quit()` 传了什么；结果会说明这一点，测试运行器的通过与失败要从其打印的汇总或写入的文件中判断。其他退出码表示运行器本身失败。未给出 `project` 时，它使用 Session 当前或上一次运行的项目，否则使用最近的项目。与游戏一样，脚本以 Host 用户的全部权限运行。

每次调用在项目的数据文件夹中得到一个文件夹 `<data folder>/wasd-script-runs/<UTC time>-<random>/`，每次运行在其中得到一个以运行编号（或编号加名称）命名的文件夹，保存该运行的 `stdout.log` 与 `stderr.log`（各流的结尾，至多 `processOutputBytes`）以及 `files/`；运行从环境变量 `WASD_OUTPUT_DIR` 中得到 `files/` 的绝对路径。脚本把结果（例如 JSON）写到那里，结果最多列出其中 50 个文件。项目保留最新 `keptScriptResults` 次调用的文件夹，新的调用会删除更早的，但仍在运行的调用的文件夹除外：这些文件夹在调用结束前含有一个 `.running` 文件，记录运行该调用的宿主的进程 id，因此本宿主或其他宿主的调用都会保留它们。Godot 的导入会跳过数据文件夹，版本控制通常也排除它，新建 Godot 项目的 `.gitignore` 就是如此。

不带 `runs` 时，一次调用使用项目自身的 `user://` 文件夹运行脚本一次，结果写明该运行的文件夹和文件，保留标准输出和标准错误的最后 6,000 个字符以及此前省略的行数，以便保留运行器的汇总，并列出最多 20 个引擎错误，导入的错误在前。带 `runs`（1 到 64 个条目）时，一次调用按每个条目各运行脚本一次，先传 `args` 再传该条目自己的 `args`，条目的 `name` 出现在其文件夹名称和报告中：同时运行的数量至多为电脑的脚本上限，即 `maxScripts`，在较小的电脑上会按 `scriptMemoryBytes` 和 `scriptCores` 降低；每次运行在其文件夹的 `home/` 中拥有自己的 `user://` 文件夹，插件把 `HOME`、`XDG_DATA_HOME` 和 `APPDATA` 指向那里；所有运行须在 60 分钟内完成，到时尚未开始的运行报告未能开始，仍在运行的则会停止。调用把 `summary.json` 写入其文件夹，结果在导入的错误之后给出每次运行的状态（完成、超时、失败或未能开始及其原因）、耗时、文件、第一个引擎错误和最后打印的一行。可用内存少于 `minAvailableMemoryBytes` 时，该次运行不会开始，调用继续进行其他运行；不带 `runs` 的调用则会失败。

所有调用和 Session 的运行共用 `maxScripts` 个位置，同一项目的运行在项目中并排运行，因此运行时间重叠的脚本应只写入 `WASD_OUTPUT_DIR`。项目的导入步骤、检查或导出进行期间，运行不会进行：它等待更早开始的这些操作，之后开始的这些操作则等待它。`exclusive: true` 让一次调用的运行逐个进行，每次运行期间宿主没有其他 `godot_script` 运行、检查、导出、供其他插件使用的导入或实例组在运行，用于计时测量；游戏照常运行。

<a id="play-tests"></a>
### 游戏测试

`godot_play` 从游戏开始。Session 没有运行游戏或调用指定了另一个项目时，它按 `agentRunsMuted` 的静音设置启动项目的主场景。游戏没有运行或仍卡在之前某次调用的时限到达时所处的那一帧中（见下文）、`restart` 为 true，或者（除非 `restart` 为 false）Godot 导入所读取的某个文件在游戏进程启动之后有改动时，它以上一次运行的场景、窗口尺寸、`web`、`args`、`engine_args` 和声音设置重启游戏；改动的文件由查找自上次导入以来改动的文件的同一项目遍历找出，Markdown 文件不计在内，结果的第一行最多写出其中五个。正在启动的游戏会被等待。启动或重启之后，调用像 `godot_run` 一样等待启动日志，游戏已结束时失败，并列出启动期间的错误和警告（包括导入步骤的）；游戏自身记录了某个脚本的解析或编译错误时，不运行任何步骤，而只由导入步骤记录的此类错误（例如游戏不会加载的编辑器插件脚本的错误）不会阻止步骤运行。

每一步最多执行三种动作之一，然后等待，再拍下它的截图：

- `code` 像 `godot_eval` 运行 `code` 一样运行，以各步骤剩余的时间为时限，其值即该步骤的值。如果代码在等待（await）时时限已到或调用被取消，游戏会让代码就停在那里，使它不会继续运行到之后的调用中；它建立的信号连接和它调用的游戏函数会继续运行，与代码返回之后一样。从不 await 的代码会让游戏停在一帧中直到它返回，因此游戏无法让它停止。
- `events` 像 `godot_input` 一样播放，鼠标坐标为窗口像素。
- `click` 在游戏窗口中（根视口中，或 Godot 嵌入其中的对话框或弹出窗口中）按文本查找可见的 Control（先精确匹配，再不区分大小写；按钮优先于其他控件，同等条件下取树顺序中的最后一个），或按以 `/` 开头的节点路径查找，并在其中心发送一次鼠标移动、一次左键按下和一次释放。目标没有指向绘制在游戏窗口本身中的可见 Control 时，该步骤失败，其结果行随后引用最多 20 个可见按钮的文本；禁用的按钮同样使该步骤失败。

动作之后（如果有动作），步骤先让一帧过去，使游戏处理收到的输入，然后等待 `wait` 秒的游戏时间，游戏暂停时则等待实际时间，因为暂停时游戏时间不会流逝；没有等待时，在截图之前再让一帧过去。只拍一张截图的调用，其截图像 `godot_screenshot` 那样拍摄，此后 `godot_input` 的鼠标坐标以它为准。拍多张截图的调用，其截图合成一张 JPEG 拼图，由按步骤顺序排列、没有间隙的编号图块组成，质量为 90，列数取能让图块最大、同时使拼图每边不超过 1,568 像素、总计不超过 1,150,000 像素且图块不大于窗口的值；只在拼图中显示的截图，最多按这些限制下单张截图的宽度拍摄。`region` 把截图限定为窗口中的一个矩形，单位为窗口像素。`save` 指定项目 `.wasdengine/screenshots` 文件夹中的文件 `<save>.png`，调用会先删除它，使在截图之前就停止的调用不会在该名称下留下旧文件；之后该文件保存按窗口自身像素拍摄的截图：模型收到的图像较小时会重新拍摄，宽度小于 768 像素的区域会像 `godot_screenshot` 那样按整数倍放大。同一调用中各次 `save` 的名称不能只有大小写不同，因为该文件夹所在的文件系统可能不区分大小写。

在动作、等待或截图时失败的步骤会停止调用，游戏在此期间结束时，结果会写明这一点以及游戏的阶段和消息。各步骤共享 `timeout_seconds` 的实际时间：时间用尽时正在运行的步骤失败，之后不再开始任何步骤。时限到达时游戏若正卡在某一帧中（例如被从不 await 的代码占住），该步骤的结果行会写出这一帧（游戏在其中不回应任何请求），而下一次 `godot_play` 在游戏仍卡在这一帧时会重启游戏，无论 `restart` 如何设置。游戏在一帧持续一秒后才报告卡住，因此若时限在此之前、在游戏尚未回应某步骤的代码时到达，下一次 `godot_play` 会在游戏届时卡在时限到达前开始的帧中时重启游戏。结果为每个运行过的步骤给出一行，附上游戏在该步骤中打印的最多 10 行（整个调用最多 30 行），并以新的错误和警告结尾，每条都标出记录它的步骤。收不到图像的调用方会得到文本，此时调用只拍摄 `save` 要保存的截图。

<a id="views-and-recordings"></a>
### 视图、代码与录制

带 `region` 的 `godot_screenshot` 按窗口自身的像素捕获窗口中的这个矩形，单位是最新截图的像素，`coordinate_space` 为 `window` 时是窗口像素，因此人脸或文字等细小细节保留游戏绘制的每个像素。宽度小于 768 像素（或小于 `max_width`，取较小者）的区域，会按不超过该宽度的最大整数倍放大，最多 8 倍，每个窗口像素都是一个方块。之后，`godot_input` 以截图像素给出的鼠标坐标映射到该区域内。

`godot_view` 在游戏内部的一个 SubViewport 中绘制，它采用根视口的抗锯齿、缩放、细节层次和阴影设置（游戏可能在运行时修改它们），因此视图以任意尺寸（最大 4096 像素，与窗口大小无关）显示游戏自己的着色器、材质、灯光、环境，以及模型此刻由动画、AnimationTree 或代码给出的姿势。视图的相机采用游戏相机的投影、裁剪平面、层、环境、相机属性和合成器，然后：

- 指定 `node` 时，取景该 3D 节点下可见的几何体（不含粒子），从其朝向周围 `yaw` 度（0 表示看向其 +Z 一侧）、上方 `pitch` 度处观看，距离为恰好容纳它的距离乘以 `distance`；`bone` 取景该节点下 Skeleton3D 中这根骨骼周围 `radius` 米（默认 0.25）的范围，例如头部；`isolate` 在捕获之前给该节点的几何体和所有灯光加上渲染层 20，从而只绘制该节点，并由游戏的灯光照亮；
- 指定 `camera` 时，站在 `position` 并看向 `target`，均为世界坐标；
- 两者都不指定时，站在游戏相机所在的位置；
- 指定 `asset`（项目导入的 `res://` 场景、模型或网格）时，在一个独立的世界中单独实例化它，其中场景的脚本像在游戏中一样运行，并像在游戏中一样设置材质；把它的 AnimationPlayer 定格在 `animation` 的第 `time` 秒，并像节点一样通过 35 度镜头取景；默认的 `lighting: "studio"` 用中性的天空以及随相机移动的主光、补光和轮廓光照明，`"game"` 则使用游戏相机或世界的环境以及场景中定向光的副本。

视图在捕获之前绘制 8 帧，让时间性抗锯齿等时间性效果稳定下来，之后释放其 SubViewport；它只绘制 3D，因此 2D 游戏改用截图区域。

调用要求时，`godot_screenshot` 和 `godot_view` 还会把图像保存为 PNG 文件，供接受图像文件的工具使用，例如 `graphics_review`。使用 `save: true` 时，文件是 `.wasdengine`（项目中存放 WASD Engine 自身文件的文件夹）里 `screenshots` 文件夹中的新文件，像录制一样以项目名称（截取前 80 个字符）和时间命名，同一秒内之后的图像在时间后加上 `_2`、`_3` 等。调用在这两个文件夹缺失时创建它们，不写入其他任何文件夹：Godot 跳过隐藏文件夹，截图文件夹还会得到一个 `.gdignore` 文件，使 Godot 既不导入这些图像，也不把它们放进游戏的导出，以及一个 `.gitignore` 文件，使这些图像和未完成的写入不进入 git（文件夹中已有这些文件时则保留原样）；`.wasdengine` 或 `.wasdengine/screenshots` 不是文件夹（例如是文件或链接）时，调用以 `<path> is not a folder, so save cannot keep the image in <folder>; move <path> away, or pass path instead.` 失败。使用 `path` 时，文件恰好保存在那里；文件已存在时，除非 `replace` 为 true，否则拒绝；同时给出两者的调用以 `Give path or save, not both.` 失败。`godot_screenshot`、`godot_view`、`godot_audio` 或 `godot_record` 的 `path` 以 `res://` 开头时，指的是正在运行的游戏项目中的文件；离开项目的这类路径会失败。

保存到不可替换路径的调用会在捕获之前占住该路径：只在没有文件占用该路径时创建一个空文件，捕获随后替换它；因此两个调用同时保存到同一路径时（例如 MCP 服务器同时运行的已连接 agent 的调用），第二个以 `<path> already exists; pass replace: true to overwrite it, or choose another path.` 失败，而不会替换第一个调用的文件。捕获失败时会删除这个空文件（除非期间有其他程序写入了它），以及调用为它创建的文件夹；即使无法删除它们，也报告捕获自身的失败。在模型不接受图像或没有附件存储的 Session 中，保存图像的调用仍会捕获并保存图像；结果省略图像，并[说明这一点](#model-experience)。

带 `code` 的 `godot_eval` 把代码编译为一个继承 `Node` 的独立脚本中某个函数的函数体，该脚本的成员 `tree`、`root`、`scene` 和 `node` 分别保存场景树、根窗口、当前场景以及 `node` 处的对象，因此代码可以声明同名的自有变量：先作为返回其值的单个表达式，再作为语句。代码可以声明变量、循环、调用 lambda、按名称使用引擎单例（例如 `Input`、`OS`、`ResourceLoader` 和 `RenderingServer`）与自动加载，并 `await` 信号，例如 `get_tree().process_frame`，因此设置捕获或测试无需修改游戏代码；代码运行期间，脚本的节点是根节点的内部子节点。编译错误和脚本错误会带着它们在代码中的行号返回。作为单个表达式编译、以调用一个没有返回值且 GDScript 只在代码运行时才解析的原生方法结束的代码，例如 `scene.get_node("Start").hide()`，与语句一样什么也不返回：GDScript 在调用完成之后才检查缺少的返回值，插件丢弃这个错误。结果最多等待 `timeout_seconds` 让 await 中的代码完成，超时后调用失败，提示传入更大的 `timeout_seconds`（已是 300 时，则提示 await 一个更早到来的信号，或把工作拆开），代码在游戏中继续运行。`expression` 也可以按名称使用引擎单例和自动加载。

`godot_record` 通过转发的 `godot/record` 请求，请一个可以读取该 Session 的 WASD Engine 窗口编码录制，没有窗口连接时立即失败。游戏录制期间，窗口从 `GET /api/godot.recording?session=<SessionId>&run=<runId>&recording=<id>` 读取帧：harness 像帧流那样不等待地从 GPU 复制每一帧，工作线程把它缩放到最多 `max_width` 像素（默认 1920）并以 `recordQuality` 编码为 JPEG，按实际时间每秒 `fps` 次（默认 30）。窗口解码这些帧，用 WebCodecs 编码为 H.264（浏览器没有 H.264 编码器时为 VP9），码率约为每像素 0.15 位，每 2 秒一个关键帧，写出采样时间等于各帧捕获时间的 MP4 文件（文件由编码后的帧本身组成，不复制它们），并在应答之前用 `POST /api/godot.video` 及同样的参数上传，应答附有一张拼图，含从第一帧到最后一帧均匀分布的 `sheet_frames` 帧，每帧标注其时间。宿主把上传的文件移到 `path`（工作目录或项目文件夹内的 `.mp4` 文件；除非设置了 `replace`，宿主拒绝覆盖那里的已有文件），或者移到项目 `recordings` 文件夹中以项目名称和时间命名的新文件（已有录制使用该名称时，像 `save` 命名的截图一样加上编号）；宿主会在该文件夹中写入 `.gdignore` 文件，使 Godot 不导入这些视频，并写入 `.gitignore` 文件，使这些视频和未完成的上传不进入 git（文件夹中已有这些文件时则保留原样）。录制从开始时就像截图一样占住其文件，因此第二个录制到同一 `path` 的录制会在录制之前失败。保存在其他任何文件夹（包括其他名为 `recordings` 的文件夹）中的视频不会标记文件夹。`events` 从录制开始时按 `godot_input` 的方式播放；录制结束时仍在播放的事件被取消，游戏会松开它们按住的键和按钮。

使用 `--fixed-fps` 的运行改为按游戏帧录制：每 `round(固定帧率 / fps)` 帧捕获一帧，不跳过任何一帧，每帧在视频中占同样多的游戏帧；`seconds` 计的是视频的秒数，录制会等待游戏绘制完这些帧，因此无论游戏绘制得快慢，影片都保持节奏，就像 Godot 的 Movie Maker 模式那样；`events` 仍按实际时间播放。实时录制在有六帧正在复制或编码，或有 48 MiB 消息等待连接时跳过一帧，结果会统计跳过的帧数；按游戏帧的录制则改为等待。录制算作对该运行的一次显示，因此无窗口游戏保持自身帧率。窗口必须在 `requestTimeoutMs` 内开始读取。宿主保留的尚未被窗口读取的帧达到 32 MiB（或 `recordBufferBytes` 的一半，取较小者）时，宿主停止读取游戏的连接，直到窗口把它们读到只剩一半或游戏进程退出，因此游戏的消息在连接中等待：按游戏帧的录制会等待，实时录制会跳过帧，宿主不必保存每一帧；窗口最多同时编码六帧。宿主停止读取期间，窗口在 `requestTimeoutMs` 内没有读取任何帧时，或宿主保留的帧超过 `recordBufferBytes` 时，录制失败。录制停止捕获 10 s 后仍未从 GPU 复制完成的帧计为跳过，因此即使 GPU 不再交付复制，录制也会结束，下一次录制可以开始。录制不含音频。

<a id="connected-agents"></a>
### 供已连接 agent 使用的工具

通过 WASD Engine 的 MCP 服务器 [`@deepseek-ai/dsh-game-mcp`](../game-mcp/README.zh.md) 连接的本机 agent 从插件位于 [`src/mcp.ts`](src/mcp.ts) 的 provider 获得同样的十六个工具，它们由同一个 `godotToolDefinitions` 构建，区别有四点：

- 每个工具都接受 `project`：包含 `project.godot` 的文件夹、其上方至多三层的文件夹，或 `project.godot` 文件本身的绝对路径，且须在本机上（网络路径会以 `<path> is a network path; pass a folder on this computer.` 失败）；省略时，调用沿用该 agent 上一次的项目，而在 agent 第一次调用之前会以 `Pass project: the absolute path of the folder that holds project.godot.` 失败。调用为该 agent 在这个游戏项目中自己的 Session 执行，MCP 服务器在首次使用时创建该 Session，因此运行、其日志与“游戏”标签页都属于这个 Session。
- 每个工具都接受 `session`：一个为该 agent 在这个项目中选择另一个 Session 的名称，这样通过同一连接同时工作的 agent（例如同一会话的多个子 agent）就能各自运行自己的游戏；[MCP 服务器](../game-mcp/README.zh.md#games-in-the-wasd-engine-window)为每个名称创建一个 Session 并为其加上标题。省略 `project` 时，带名称的调用使用该 agent 上一次使用这个名称的调用所用的项目，否则使用它上一次调用的项目。指令会告诉同时工作的 agent 各自使用自己的名称。
- `godot_run` 的描述说明游戏在 WASD Engine 窗口中播放；Session 自身的 `godot_check` 接受相对于工作目录的路径，这里改为接受绝对路径；`godot_logs` 读取 agent 上次读取之后的条目。
- 截图、视图和录制拼图以 PNG 或 JPEG 字节形式直接放在结果中返回，而不是为模型路由保存附件，也不检查模型；截图或截图区域请求的宽度，以及视图请求的尺寸，使图像最长边至多 1,568 像素、面积至多 1,150,000 像素，即 agent 无需缩放即可接收的尺寸。

`godot_run` 和 `godot_play` 还会请 WASD Engine 窗口显示该 Session，随后其“游戏”标签页会为这次运行打开；它们还接受 `model`，即 agent 自身 AI 模型的完整名称，例如 Claude Opus 5.5，而不是它所在的应用，这个参数不会传给运行本身：MCP 服务器随调用报告它，[WASD Engine 插件](../wasd-plugins/README.zh.md)据此把该模型记入游戏的制作信息；指南请 agent 把它传给 `godot_run`。MCP 服务器的指令会列出该 provider 的描述：在指令给出 Godot 版本时，描述也给出该版本；它说明 agent 在 WASD Engine 的窗口中运行、查看、游玩并测量游戏，用户也在那里游玩。它的 `engine` 是 MCP 服务器告诉制作新游戏的 agent 的内容：服务器的指令请 agent 先写好 `project.godot`，再安装合适的扩展；`create_game_project` 的结果还给出这个 `project.godot` 起始的设置，即写明该版本的 `config/features`、Forward+ 渲染器（Web 优先的游戏则用兼容性渲染器）、其 Web 构建所需的 128 个灯光上限、Jolt Physics、画面随窗口缩放的 1280×720 像素窗口，以及 agent 的计划中的输入动作，并请没有给出 AI 模型的 agent 把 `model` 传给 `godot_run` 或 `godot_play`；设置提示词则写明 Godot 与这两个工具。provider 向 `search_game_tools` 报告运行时的就绪状态：`ready`；托管运行时安装期间为 `starting`；否则为带有运行时消息的 `unavailable`。其指南的编号列表请 agent 少发消息、每条消息写多个文件，用 `godot_play` 测试、每次调用测试一整个功能，在客户端按书写顺序运行一条消息中的调用时，把修改和测试它们的 `godot_play` 放在同一条消息中发送，在再次测试之前修复结果显示的所有问题，并把结尾的 `No new errors or warnings.` 视为日志干净；其关于同时工作的 agent 的段落请负责部分代码的 agent 在自己的场景中、以自己的会话名称测试它。其指南的最后一段也包含在[系统提示词](#model-experience)的 `godot` 部分中，它请 agent 用桌面 Forward+ 开始新的 3D 游戏，并保留现有项目的渲染器；在每个新的 3D 游戏中设置 `limits/opengl/max_renderable_lights=128`，使灯光不超过 128 个的画面在其 Web 构建中不会变黑；选择新项目首次运行时自动提供的光照的风格，或将其关闭；先测试桌面玩家的相机，只有在用户要求 Web 目标时，才用 `godot_run` 的 `web: true` 检查兼容性渲染器并验证 Web 导出；发布、导出或分享游戏时不改动游戏，并告诉用户检查发现了什么。它的指令以 `The godot_* tools run Godot 4.8: write code for it, and in a new project.godot, start config/features with "4.8" and set 3d/physics_engine="Jolt Physics" under [physics].` 结尾，写明与系统提示词部分相同的 Godot 版本；该部分不写明版本时，指令省略这句话。provider 为 `godot_logs`、`godot_scene_tree` 与 `godot_performance` 加上 MCP 的只读提示（客户端可以不经询问就运行带有该提示的工具），不为 `godot_screenshot` 或 `godot_view` 加，因为它们会用 `path` 和 `save` 创建并替换图像文件，不为 `godot_check` 加，因为它的导入会写入项目，也不为 `godot_record` 加，因为它会保存视频。

<a id="game-tab"></a>
### “游戏”标签页

浏览器半侧在右侧栏中添加“游戏”标签页。从侧栏[引导页](../../client/ui-sidebar-right/README.zh.md#the-guide)的第一张卡片“游戏”打开它；本插件在引导页的 `sidebar.right.tab.guide.entry` 位置绘制这张卡片：与标准卡片相同，外加一圈环绕流动的紫色边框，系统要求减少动态效果时边框静止。屏幕上的 Session 中有 agent 启动的运行正在进行时，只要页面未重新加载，标签页会自动打开，每次运行一次；用户之后切换到该 Session 时也会打开。屏幕上的 Session 中每次运行进入运行阶段时，无论由谁启动，都会通过 `account-ui/game-running` 事件报告一次，账号设置插件据此在免费账号第一次运行游戏时提供 Pro 优惠。关闭标签页会像 **停止** 一样停止 Session 的游戏，无论游戏由谁启动；折叠侧栏或切换到其他 Session 时，游戏继续运行。标签页跟随 Session 的游戏，无论由谁启动；没有活动 Agent 的 Session（例如宿主重启后）也是如此，在运行开始前它显示没有运行。

- **运行** 运行 Session 上一次运行所用项目的主场景，Session 还没有运行时则运行最近项目的主场景；Session 没有活动 Agent 时，它会像发送消息那样先恢复该 Session。有运行正在进行时，它显示为 **重新运行**，并以该运行启动时的场景和窗口大小再次运行项目。在有可用运行时之前，它处于禁用状态。有可用运行时且没有游戏正在启动或运行时，游戏画面中央还会以胶囊按钮显示 **运行**，位于画面的消息之上；请求进行期间，该按钮的图标转动。
- **停止** 停止正在进行的运行。
- **暂停** 与 **继续** 暂停和继续运行中的游戏，**前进一帧** 让暂停的游戏前进一帧。
- **安装 Godot** 在运行时缺失或其安装失败时出现。在运行时没有对应构建的电脑上，游戏画面会改为说明这一点。

状态区显示安装进度、运行的阶段、帧率、场景文件（悬停提示显示其 `res://` 路径）以及渲染器。宿主拒绝的操作会显示一条可关闭的消息，每个控件在其自身的请求进行期间保持禁用。另一个正在运行的 Web 或桌面端应用写入该 Session 时，**运行** 显示“此会话已在另一个正在运行的 Web 或桌面端应用中打开，请退出该应用后重试”。

游戏画面按比例适配标签页并在两侧留出边条，只在跟随流正在送达、标签页可见且游戏处于运行或暂停状态时显示游戏；此期间标签页持有该运行的 `view` 流，使无窗口游戏保持自身帧率并呈现其帧（[游戏运行](#game-runs)）。在 macOS 桌面应用中，画面显示游戏自身的画面：应用把无窗口游戏的图层放在页面之后，页面让游戏所在的矩形保持透明，因此游戏以完整分辨率和显示器的刷新率显示，不捕获、编码或解码任何帧。在 Web 应用、Windows 与 Linux 桌面应用中，以及桌面应用不显示其图层的运行，画面改为绘制最新推流的帧。点击游戏即可让画面获得焦点，这次点击也会送达游戏。获得焦点时，画面把已映射的按键发送给游戏，并阻止页面接收这些按键；未映射的按键、输入法组字，以及按住 Meta 键（Command 或 Windows 键）时的按键仍由页面和应用处理。用 AltGr 输入的字符（Windows 将其报告为 Ctrl+Alt）会带着其文本送达游戏；其他 Ctrl 组合键不带文本。在 Windows Desktop 上，画面获得焦点时 Ctrl+W 等应用快捷键不会执行，因此游戏会收到这些按键；在 macOS Desktop 上，带 Command 的组合键仍由应用处理。Esc 会送达游戏，因此游戏自己的暂停或设置菜单会像在游戏窗口中一样随 Esc 打开。Shift+Esc 从不送达游戏：它把键盘和鼠标交还给页面，画面获得焦点后的几秒内会显示“按 Shift+Esc 释放鼠标和键盘”。画面获得焦点时，图像上的鼠标按键、移动和滚轮步进以游戏窗口像素送达游戏，从图像上开始的拖动在移出图像后继续有效；没有焦点时，指针经过游戏不会让游戏移动。游戏捕获鼠标时，在图像上的下一次按下会把指针锁定在画面上；画面和窗口都有焦点时，捕获本身也会锁定指针，前提是浏览器此时允许锁定：刚点击过或按过 Esc 以外的按键之后，或者上一次锁定由页面结束之后。锁定后的移动以相对位移送达游戏；指针锁定之前，它经过游戏不会让游戏移动。游戏释放鼠标、画面或窗口失去焦点时，锁定结束。指针锁定期间，浏览器自己保留 Esc（无论带哪些修饰键），改为结束锁定；画面随后在 100 毫秒后把 Esc 发送给游戏并保持焦点，除非窗口在此期间失去焦点；按住 Shift 时，它会像按下 Shift+Esc 一样释放自己。失去焦点时，会释放画面按住的所有按键和按钮并结束锁定。画面获得焦点时，页面的复制、剪切和粘贴命令（例如 macOS 桌面应用“编辑”菜单中由 Command+C、Command+X 和 Command+V 执行的命令）会以 C、X 或 V 送达游戏，游戏运行在 Mac 上时带 Command，否则带 Ctrl，与显示画面的是哪台电脑无关，因此游戏中获得焦点的文本框通过运行游戏的电脑的剪贴板复制、剪切或粘贴；在 Ctrl+C、Ctrl+X 和 Ctrl+V 作为按键送达游戏的地方，随后的命令不再发送任何内容。

输入按批发送，每批最多 256 个事件，每次重绘一批，连续的鼠标移动会合并；下一批要等宿主接受上一批后才发送。宿主每次向游戏转发一批，排队超过 256 个时丢弃最早的事件。发给已结束运行的输入会被丢弃。一批输入因其他原因失败时，标签页记录一次失败，直到某一批再次成功，并在下一批中、或在画面失去焦点时，再次发送失败那一批中的按键和鼠标按钮释放，使游戏不会一直按住某个键或按钮。

画面下方的 **日志** 抽屉显示运行的错误数和警告数；展开后，最新的条目排在最前，并附有其 `res://` 文件和行号。标签页保留当前运行最新的 500 条，跟随流两次更新之间到达超过 200 条时，只会收到最新的 200 条。运行结束时，画面显示游戏是已退出、已崩溃还是无法启动，并附上退出码或信号以及引用的输出。跟随流在送达快照后结束时，标签页立即重新跟随该 Session，并保留最后的状态。跟随流在送达快照前停止时，标签页在 1 s 后重新跟随，延迟逐次加倍，最长 30 s，用户按 **重试** 时则立即重新跟随；在此期间，它在最后的状态上方显示“与游戏的连接已断开”和 **重试**，游戏画面既不推流也不接收输入。

在对话中，`godot_screenshot`、`godot_play`、`godot_input` 和 `godot_wait` 的调用显示为“游戏截图”“游戏测试”“游戏输入”和“等待游戏”行。行的摘要显示结果图像（截图或 `godot_play` 的截图拼图）的尺寸、结果的第一行、“失败”或“已停止”；展开后显示图像（点击可打开大图预览）和结果文本。其他 Godot 工具使用标准工具行。

用户搭配其他智能体制作游戏时，代替对话的[项目视图](../ui-game-mcp/README.zh.md#the-projects-view)在每个项目方块的中央以带播放图标和文字的白色 **开始游戏** 胶囊按钮显示 **试玩**。“试玩”打开在该项目中新建对话时会使用的 Session（项目的空白 Session 或新建的 Session），显示其“游戏”标签页，并在游戏状态到达后像 **运行** 一样在那里启动项目的主场景，与 agent 自己的运行分开。如果该 Session 中已有游戏在运行或正在启动，项目的引擎尚未就绪（例如 Godot 仍在安装），或者用户在此期间切换到了另一个 Session，“试玩”会把游戏交给标签页；5 秒内标签页或状态仍未出现时，它停止等待。“试玩”进行期间按钮的图标转动，并在其下方显示游戏未能启动的原因，直到下一次试玩。

<a id="remote-and-frames"></a>
### Remote 方法与帧路由

“游戏”标签页通过 `godot` Remote 命名空间调用宿主。除 `installRuntime` 外，每个方法的第一个参数都是 Session id，且都不需要活动 Agent：`follow`、`stop`、`control` 和 `input` 作用于该 Session 的运行，`run` 则会像提示词那样，先通过 `sessionController` 服务恢复没有活动 Agent 的 Session。

| 方法 | 返回 | 用途 |
|---|---|---|
| `follow(session)` | `GodotFollowItem` 流 | 先是一个 `snapshot`，包含运行、运行时状态、最新 200 条日志和日志游标，随后是 `run`、`logs` 和 `runtime` 项；读取方落后时各项会合并。没有活动 Agent 的 Session 没有运行（`null`），其 Agent 结束后也是如此，之后的 Agent 启动的运行会出现在同一个流中；流在调用被取消或插件卸载时结束 |
| `run(session, request)` | `GodotRunView` | 先恢复没有活动 Agent 的 Session，再用 `project`、`scene`、`width`、`height`、`muted`（默认 `false`）、`web`、`args` 和 `engineArgs` 启动或重启游戏；游戏启动后即返回，进度由跟随流报告；取消调用只会停止对已开始的恢复的等待 |
| `stop(session)` | 无 | 游戏结束后返回，Session 没有运行时以 `godot/not-running` 拒绝；取消调用只会停止等待 |
| `control(session, request)` | `GodotRunView` | `pause`、`resume`，或带 1 到 100000 个 `frames` 的 `step` |
| `input(session, runId, events)` | 无 | 为指定运行排队最多 256 个事件，不等待游戏处理 |
| `view(session, runId)` | `GodotViewItem` 流 | 流保持打开期间把指定运行计为一个显示，使无窗口游戏保持自身帧率并呈现其帧；显示计入后产出 `{ type: 'shown' }`，运行结束时结束，并以 `godot/not-running` 或 `godot/stale-run` 拒绝 |
| `installRuntime(kind)` | `GodotRuntimeView` | 类型为 `libgodot` 时安装托管运行时，为其他类型时安装[该引擎](#other-engines)缺少的内容，或加入正在进行的安装，并在其结束后返回 |

拒绝时使用以下代码：`godot/no-project`（附搜索的 `directory`）、`godot/runtime-unavailable`（也用于没有插件注册的引擎）、`godot/not-running`、`godot/stale-run`（输入或视图所针对的运行已不是当前运行）、`godot/too-many-runs`（附 `limit`）、`godot/low-memory`（附可用内存不足的启动的 `availableBytes` 与 `requiredBytes`）、`godot/request-failed`（游戏拒绝了请求或没有应答，或者另一个引擎的插件无法完成请求，此时附其消息），以及用于无效事件、大小或帧数的 `gateway/bad-request`。恢复失败的 `run` 带有 Session 控制器的代码，例如 `session/not-found`，或另一个宿主进程写入该 Session 时的 `session/writer-held`。LiveShare 把每个方法归为仅所有者可用，并把该命名空间排除在共享之外。

游戏画面读取 `GET /api/godot.frames?session=<SessionId>&run=<runId>`，这是一个只有所有者 Peer 能访问的 Connection 精确路由；插件在存在 `connection` 服务时注册它。缺少参数时路由返回 400，Session 中没有该 id 的活动运行时返回 404。否则它以 `application/octet-stream` 和 `Cache-Control: no-store, no-transform` 推流，直到运行结束或请求被中止。响应体是一系列记录：

| 偏移 | 字节数 | 字段 |
|---|---|---|
| 0 | 4 | 图像长度 `N`，无符号小端序 |
| 4 | 2 | 帧宽度（像素），无符号小端序 |
| 6 | 2 | 帧高度（像素），无符号小端序 |
| 8 | 4 | 运行内的帧序号，无符号小端序 |
| 12 | `N` | PNG 或 JPEG 文件的字节 |

`GET /api/godot.recording?session=<SessionId>&run=<runId>&recording=<id>` 与带同样参数的 `POST /api/godot.video` 以同样的条件为编码 [`godot_record` 录制](#views-and-recordings)的窗口服务。`GET` 按顺序流式发送录制的每一帧，不会相互替换，每条记录依次为 4 字节图像长度、4 字节帧序号、4 字节的该帧在视频中的毫秒数、2 字节宽度和 2 字节高度（均为无符号小端序），然后是 JPEG 文件；录制停止且读取方取走每一帧后结束；第二个读取方得到 409。`POST` 是单独的路由，请求体以流的形式到达；它接收视频，最大 `maxVideoBytes`，否则为 413，成功时应答 204；视频无法写入其路径所在的文件夹（例如只读文件夹或磁盘已满）或上传中断时，应答 500，录制随之以该错误失败。缺少这三个参数时两者都应答 400，录制不在进行中时应答 404。

harness 只在至少有一个帧响应打开时推流，帧率为 `streamFps`，宽度最多缩小到 `streamMaxWidth` 像素，推流的一帧只占用游戏主线程不到一毫秒。有 RenderingDevice 时（Forward+ 与 Mobile 渲染器都有），harness 请 GPU 复制一帧但不等待，复制结果在几帧后送达；兼容性渲染器，以及 8 位 RGBA 以外格式的帧（例如以高动态范围渲染的帧），改为同步读取。工作线程负责转换、缩放、加边条并编码各帧，下一帧的复制与上一帧的编码同时进行。发往 Host 的消息按顺序排队，并以连接能接收的速度发出，因此读取缓慢的一方不会拖住游戏；仍有较早的消息排队时，harness 不捕获新帧。帧是质量为 `streamQuality` 的 JPEG 文件。开启 `streamLossless` 时，只要准备一帧最多用一个帧间隔（1/`streamFps` 秒），帧就是无损 PNG 文件：每次推流先发送 JPEG 帧，对一帧的 PNG 测试跟得上后切换为 PNG，简单的 2D 场景和像素画通常如此；某个 PNG 帧用时更长时回到 JPEG 帧，大多数 3D 场景如此。试编码或 PNG 帧较慢后，下一次试编码在 1 s 后进行，延迟逐次加倍，最长 8 s。Godot 的 JPEG 编码器在任何质量下都以一半分辨率存储颜色，因此 PNG 帧保留文字和像素画清晰的彩色边缘，而 JPEG 帧会把它们模糊。读取方尚未取走上一条记录时到达的帧会相互替换，因此读取较慢的一方总能收到最新的帧。帧响应失败或结束时，“游戏”标签页在 250 ms 后重新打开它；在尝试未送达任何帧期间，延迟逐次加倍，最长 4 s。

<a id="web-export"></a>
### Web 导出

`ctx.godot.exportWeb({ projectDir, outputDir }, signal)` 为其他 Host 插件把项目导出为网页版，例如 [WASD Engine 插件](../wasd-plugins/README.zh.md)，其 `wasd_export_web` 与 `wasd_release_game` 工具会调用它；“游戏”标签页和 `godot_*` 工具不会调用。解析出的运行时启动一个无窗口的 Godot 进程，以预设 `WASD Engine Web` 运行 `--export-release`：使用不支持 GDExtension 的单线程 Web 发布模板，因此构建不需要跨源隔离，可以在任何嵌入它的页面中运行。Godot 只从项目的 `export_presets.cfg` 读取预设，所以导出会把该预设加到项目自身预设之后（项目预设保持原有顺序），并在之后恢复该文件的原始字节；若项目原本没有该文件，则删除它。在修改该文件之前，导出会在 `dataRoot` 的 `export-restore` 中写入一条恢复记录，恢复文件后删除它；如果应用在导出期间退出，插件下次启动时，或该项目的下一次导出在修改任何内容之前，会恢复该文件：文件仍是导出写入的内容时恢复其原有字节，否则只去掉导出的预设，保留此后所做的修改。导出会先清空 `outputDir`，导出到同一文件夹的两次导出依次进行。导出占用与 `godot_check` 共享的 `maxHeadlessProcesses` 个位置之一；电脑的可用内存少于 `minAvailableMemoryBytes` 时，导出不启动 Godot 并失败。结果列出各文件（`index.html`、`index.js`、`index.wasm`、`index.pck`、音频 worklet、启动图片 `index.png` 与图标）及其大小，给出桌面版与 Android 构建文件名所用的游戏名（`fileName`），供以网页版构建命名的文件使用，并附最多十条说明：桌面渲染器不是兼容性渲染器的项目（`rendering/renderer/rendering_method` 未设置时为 Forward+）在网页上使用兼容性渲染器，那里的着色器以 sRGB 值读取 `source_color` 纹理、场景深度的范围不同，SSR、SSIL、SDFGI、体积雾、景深、Decal 节点、TAA 和 FSR 等效果缺失，SSAO 只绘制细窄的接触阴影；项目中哪些脚本、着色器、场景和资源用到了 Web 构建缺少的功能（每条说明最多列出五个，其余只计数）：RenderingDevice（计算着色器、RenderingDevice 纹理和合成器效果都经由它运行）；FogVolume 着色器、FogVolume 节点或体积雾；屏幕空间反射、SSIL、SDFGI、景深、次表面散射或法线粗糙度纹理；Decal 节点或灯光投影纹理；以及粒子拖尾或子发射器，每条说明都给出在那里的替代做法；数据包超过 100 MiB 时玩家要等待其完整下载；以及 Godot 的导出警告，说明多到会占满列表时，它们保留十个位置中的五个。查找这些功能时，最多读取 5,000 个 `.gd`、`.cs`、`.gdshader`、`.gdshaderinc`、`.glsl`、`.tscn` 和 `.tres` 文件，每个最大 2 MiB，并跳过名称以点开头的文件夹（如 `.godot`）和 `node_modules`。没有写出页面、引擎或数据包的导出会失败，并附上 Godot 的错误行。输出以 Godot 的 `Project export for preset "WASD Engine Web" failed.` 结尾的导出，即使已写出这些文件也会失败（运行器无论成败都以 0 退出），并附上 Godot 的错误与警告，`outputDir` 被清空。超过 `exportTimeoutMs` 的导出会被停止并失败，即使 Godot 已写出所有文件也是如此，因为文件可能不完整；其失败信息还会指出这项设置，并给出 Godot 的最后一行进度，即编辑器所处的步骤，例如首次扫描项目文件时的 `first_scan_filesystem | Scanning file structure...`，以及 Godot 在截止前多久最后一次输出内容（精确到秒）；没有输出任何进度行的 Godot 尚未开始扫描项目文件。

Godot 的网页运行时不绘制启动画面；只有页面的加载界面会在项目的 `application/boot_splash/bg_color` 背景上、进度条上方显示启动图片 `index.png`，除非项目的 `application/boot_splash/image` 指定了图片，否则 Godot 在那里写入自己的标志。对于没有自己图片的项目，导出会把 Godot 的标志换成 WASD Engine 的标志：一张 1600 x 1200 的图片，标志居中于透明画布上，页面像缩放 Godot 的图片一样缩放它；启动画面颜色的相对亮度低于 0.189 时（例如 Godot 默认的深灰色）使用浅色文字标，更亮的颜色使用深色文字标。有自己图片、或关闭了 `application/boot_splash/show_image` 的项目保留 Godot 的图片。`apps/desktop/scripts/wasdengine-render-icons.ts` 从 WASD Engine 标志把这两张图片渲染到 `runtime/` 中。

Web 模板是 WASD Engine 构建的 Godot 单线程 Web 发布模板，修复了 Forward+ 游戏在 Web 上遇到的 Compatibility 渲染器限制：未过滤的 `SOFT_VERY_LOW` 阴影、`emit_particle()`，以及主线程等待着色器编译和帧缓冲检查（[构建说明](../../../wasdengine/web-template/BUILD.md)）。它的导出模板归档只包含该模板。为[选择了 Godot](#choice-of-engines) 的用户安装好 Godot 后，该模板在后台下载；其他情况下，第一次导出会下载它。下载用 HTTP 范围请求读取归档的 ZIP 目录，只取 `webTemplateEntry`（约 10 MB），检查其大小、CRC-32 和 `webTemplateSha256`，并以 `templates/<sha256>.zip` 发布（约 32 MB，因为模板以不压缩方式存储，其摘要只取决于其中的文件）；同时进行的导出共享同一次下载，该下载在与[运行时下载](#managed-runtime)相同的条件下再进行一次。不响应范围请求的服务器会使导出失败，并提示设置 `webTemplatePath`。

导出页面的 head 会运行 [`src/web-clipboard.ts`](src/web-clipboard.ts) 中的剪贴板脚本，因为 Godot 4.8 的网页运行时会取消它收到的每次按键的默认操作，浏览器的粘贴也随之取消。游戏的画布或文本输入元素获得焦点时，脚本不让 Godot 收到 Ctrl+V、Shift+Insert 以及 Apple 设备上的 Command+V，使浏览器执行粘贴，并在 Godot 自己的 `paste` 监听器取得剪贴板中的文本后把该组合键交给 Godot，使获得焦点的文本框粘贴这段文本；从浏览器菜单执行的粘贴也以同样方式送达游戏。在页面失去焦点之前，Clipboard API 的 `readText` 以页面最近一次粘贴或写入的文本作答，因此浏览器不会询问玩家；浏览器拒绝的 `writeText`（例如在页面不允许 `clipboard-write` 的框架中）改用复制命令复制。Windows 与 macOS 构建自行读写系统剪贴板。

<a id="web-check"></a>
### Web 检查

`ctx.godot.checkWeb({ outputDir, entry, screenshot }, signal)` 以玩家遇到它的方式检查一个 Web 导出，供其他 Host 插件使用，例如 [WASD Engine 插件](../wasd-plugins/README.zh.md)，其 `wasd_export_web` 与 `wasd_release_game` 会报告检查结果。插件在 `127.0.0.1` 的随机端口上通过 HTTP 提供 `outputDir`，只响应对其中文件的 GET 和 HEAD 请求，并以 `--wasd-web-check=` 加一个 JSON 请求启动 `webCheckCommand` 指定的浏览器：请求包含 `entry`（默认 `index.html`）的 URL、1280x720 的页面、`webCheckSeconds`、`webCheckStartTimeoutMs`，以及浏览器自己的截止时间：它从浏览器启动时算起，比 `webCheckTimeoutMs` 早 10 s 结束，较短的 `webCheckTimeoutMs` 则取其一半；请求指定 `screenshot` 时，还包含一个 JPEG 文件的绝对路径，插件会先删除该文件，以免先前检查的图像比不保存截图的检查留存得更久。在桌面应用中，这个浏览器就是处于 Web 检查模式的应用本身（`apps/desktop/src/wasdengine-web-check.ts`）：它不申请单实例锁，不显示窗口、Dock 图标或菜单栏，把浏览器配置保存在一个用后删除的临时文件夹中，并在一个拥有独立 GPU 进程的离屏窗口中打开页面，因此耗尽 GPU 或内存的游戏不会影响应用。页面的任何操作都到不了屏幕上，也离不开它的构建：该模式与页面交互时不带用户手势，不给页面对话框、弹出窗口、全屏、打印、下载和任何权限，也不让它导航到其他源。在页面自身的脚本运行之前，它记录页面 50 ms 及以上的主线程任务；游戏启动后（Godot 的页面移除其 `#status` 加载遮罩时），它还记录每个动画帧的间隔和 WebGL 绘制调用，并保留页面的控制台输出。Godot 在游戏自身的加载之前就会移除遮罩，而游戏的加载可能让页面长时间卡住，因此检查在游戏绘制了 60 帧之后才开始观察：它丢弃此前的帧，在没有输入的情况下观察游戏运行 `webCheckSeconds`；从打开页面起，它最多等待 `webCheckStartTimeoutMs` 让游戏启动并绘制这些帧。除非页面进程已经结束，它随后把页面最后绘制的样子（观察中的游戏，或始终没有稳定绘制的页面）保存为 `screenshot` 指定的质量为 80 的 JPEG 文件，最多等待 5 s 取得图像。随后它在 stdout 打印一行测量结果（保存了截图时附上截图尺寸）并退出，最晚在其截止时间退出；启动它的进程结束时，它立即退出。插件保留浏览器输出的结尾，无论 `processOutputBytes` 为何值都至少 1 MiB，请求中的 `resultBytes` 从中为该行之后的输出留出 64 KiB，因此这一行总能容纳：每条不同的控制台消息在该行中只出现一次并附其次数；放不下全部消息时，先保留错误和警告，再保留其他消息，各按首次出现的顺序；该模式对每类消息最多保留 2,000 条不同的消息，因此大量打印其他内容的页面仍会报告其错误。浏览器报告无响应的页面，或在等待时间内没有回应检查最后一次请求的页面，会被报告为无响应；到结束时仍未再回应的页面不附带帧，因为它冻结前绘制的帧已不能说明它的状况。插件校验这一行，并报告 Godot 何时启动游戏、游戏何时开始稳定绘制帧；页面最长的主线程任务以及持续一秒及以上的任务数；帧率（观察到的帧数除以其所用时间）和最慢的一帧；每帧绘制调用的中位数和最大值；页面链接的 WebGL 程序数；构建打印的不同错误和警告中的最多 12 条（Godot 的 `ERROR:` 和 `WARNING:` 消息不含其位置行，以及页面自身的错误），各附次数；以及用平实语言写成的发现：打开页面超过 20 s 后才稳定绘制帧，或在 `webCheckStartTimeoutMs` 内始终没有稳定绘制、单次卡顿 2 s 及以上或多次一秒的卡顿、每帧绘制调用中位数超过 1,500、帧率低于 30、页面进程结束、页面不再响应，以及表示 Web 构建缺少项目所用功能的 Godot 消息：`emit_particle()`、FogVolume 着色器、RenderingDevice、TAA 和 FSR。报告还会逐条列出使构建不适合发布的问题：游戏没有启动或始终没有稳定绘制帧、页面进程结束、页面不再响应且没有再回应，以及构建打印了错误（按不同消息计数）；卡顿、低帧率和警告只算发现。浏览器保存了截图时，报告给出其路径和尺寸。一次检查占用导出所用的 `maxHeadlessProcesses` 个位置之一并经过同样的内存检查；`webCheckCommand` 为空，或浏览器没有输出结果行就结束时，检查以 `GodotWebCheckError` 失败。WASD Engine 插件把报告转换成其工具结果中的文本。

<a id="desktop-export"></a>
### 桌面版导出

`ctx.godot.exportDesktop({ projectDir, platform, outputDir }, signal)` 为其他 Host 插件把项目导出为 `windows` 或 `macos` 版本，例如 WASD Engine 插件，其 `wasd_export_desktop` 与 `wasd_release_game` 工具会调用它。一个无窗口的 Godot 进程以预设 `WASD Engine Windows` 或 `WASD Engine macOS` 运行 `--export-release`，并在 `outputDir` 中写入一个 ZIP 文件，以去掉文件系统不接受字符的 `application/config/name` 命名，否则为 `Game.zip`：Windows 版是一个嵌入了游戏数据包并带有项目图标的 64 位 x86 `.exe`；macOS 版是游戏的通用应用包，适用于 Intel 与 Apple 芯片，经过临时签名、未经公证，其 bundle identifier 为项目为 macOS 保留的标识符（见下文的应用标识符）。打开了麦克风输入（`audio/driver/enable_input`）的项目（有语音聊天的游戏都会如此），其应用包还会带上麦克风用途说明（`MICROPHONE_USAGE`，macOS 询问玩家时会显示它）和音频输入授权。只有桌面导出会保留 `addons/wasd_native/`，即 WASD Engine 的多人游戏设置放入玩家主持的游戏和有语音聊天的游戏中的原生扩展，其库只适用于 macOS 和 Windows：Web、服务器和移动端预设都会排除它（`DESKTOP_ONLY_FILTER`）。预设文件、输出文件夹、`maxHeadlessProcesses` 位置、内存检查、错误行、Godot 报告的失败，以及超过 `exportTimeoutMs` 的导出的失败信息，都与 Web 导出相同。临时签名失败的 macOS 构建（Godot 以 `Built-in CodeSign failed with error` 报告，随后仍称导出完成）同样失败，因为 Apple 芯片的 Mac 不运行未签名的代码，`outputDir` 被清空。

桌面版构建只打包项目已导入的 VRAM 压缩纹理格式，而编辑器在 macOS 和 x86 主机上只导入 S3TC/BPTC，除非 `project.godot` 要求更多格式；Windows 构建需要 S3TC/BPTC，通用 Mac 构建同时需要 S3TC/BPTC 与 ETC2/ASTC。因此导出在运行期间把 `project.godot` 中的 `rendering/textures/vram_compression/import_s3tc_bptc`（macOS 还有 `import_etc2_astc`）设为 `true`，让其导入步骤补上缺少的格式，之后恢复这些设置；即使 `project.godot` 在导出期间被修改，也只把这些设置恢复为原来的值。其恢复记录也包含这些设置，因此应用在桌面版导出期间退出时，下次启动或导出会恢复它们；文件仍是导出写入的内容时，恢复整个文件。补上的格式的导入文件留在项目的 `.godot` 文件夹中，可以省去下一次导出的工作。

桌面版构建在启动时根据 `application/boot_splash/image` 指定的图片绘制启动画面，项目未指定时显示 Godot 的标志。因此，对于没有自己图片且开启了 `application/boot_splash/show_image` 的项目，导出会把 WASD Engine 的标志（即 Web 导出会为该启动画面颜色选择的图片）复制到 `res://.godot/wasd_engine_splash.png`，即 Godot 自己的文件夹中，编辑器既不导入也不列出其中的文件；并在运行期间于 `project.godot` 中、项目已有的任何图片行之后写入该路径，使 Godot 最后读取它并打包这张图片。之后导出会删除这张图片和这一行；即使 `project.godot` 在导出期间被修改，也只删除它们。如果应用在桌面版导出期间退出，下次启动或导出会按路径找到这一行并删除它们。

项目的拉伸模式 `display/window/stretch/mode` 让游戏随窗口缩放时（`canvas_items` 和 `viewport` 都是如此），桌面版构建以全屏打开，除非项目自己描述了主窗口：设置了窗口的模式 `display/window/size/mode`，或像桌面宠物和悬浮层那样把 `display/window/size/borderless`、`transparent` 或 `always_on_top` 设为 `true`，让窗口无边框、透明或置顶，每项也可以是特性标签覆盖，例如 `display/window/size/mode.windows`；应在窗口中打开的游戏在 `[display]` 下设置 `window/size/mode=0`。拉伸模式为 `disabled`（Godot 的默认值）的项目保持它所描述的窗口，因为全屏会让游戏的 2D 内容以原尺寸显示在屏幕左上角；应铺满屏幕的游戏在 `[display]` 下设置 `window/stretch/mode="canvas_items"`。对于构建以全屏打开的项目，导出会在运行期间于 `project.godot` 的 `[display]` 末尾加入 `window/size/mode.template=3`：这是 Godot 的全屏模式，即覆盖整个屏幕、不改变显示器分辨率的无边框窗口，并写成 `template` 特性标签的覆盖。只有导出模板带有该特性标签，游戏在 WASD Engine 中运行时使用的编辑器运行时没有，因此这些运行即使在导出期间也保持窗口。之后导出会删除这一行；即使 `project.godot` 在导出期间被修改，也只删除这一行。恢复记录会写明导出是否加入了这一行，因此应用在桌面版导出期间退出时，下次启动或导出会删除它，而项目自己写的同样内容的一行会保留。

每个平台的第一次导出会像 Web 导出下载自己的模板一样下载其模板：`windowsTemplateEntry` 约 37 MB，以 `templates/<sha256>.exe` 发布；`macosTemplateEntry` 约 118 MB，以 `templates/<sha256>.zip` 发布。

<a id="mobile-export"></a>
### 移动端导出

`ctx.godot.exportMobile({ projectDir, platform, outputDir, appleTeamId }, signal)` 为其他 Host 插件把项目导出为 `android` 或 `ios` 版本，例如 WASD Engine 插件，它的 `wasd_export_mobile` 工具会调用它。一个无窗口 Godot 进程以预设 `WASD Engine Android` 或 `WASD Engine iOS` 运行 `--export-release`；预设文件、输出文件夹、`maxHeadlessProcesses` 空位、内存检查、启动画面和恢复记录与桌面版导出相同。导出在运行期间开启 `import_etc2_astc`，因为没有 ETC2/ASTC 纹理时 Godot 不会导出这两个平台。结果给出构建、它的大小、应用的标识符以及最多十条说明。Godot 没有写出构建时，错误会列出 Godot 的错误行及其后续行，例如 `due to configuration errors:` 之后列出的原因。Godot 报告失败的构建（与 Web 导出相同），或因 Android SDK 中没有能运行的 `apksigner` 而未签名、由 Godot 以 `The resulting APK is unsigned.` 报告的 APK，都会失败，并附上 Godot 的错误与警告（例如 `apksigner` 的输出），`outputDir` 被清空。

Android 导出写出一个以游戏命名的 APK 文件，命名方式与桌面版导出的 ZIP 文件相同。Godot 不经 Gradle 构建，直接用发布模板 APK 打包：只包含 64 位 ARM（`arm64-v8a`），带有网络权限，包名为项目为 Android 保留的包名（见下文的应用标识符），版本号为自 1970 年起的分钟数，因此每次构建都能覆盖安装之前的版本。Godot 用 Android SDK build-tools 中的 `apksigner` 为 APK 签名，它运行在 Java 上；在编辑器设置给出 JDK 和带有 `platform-tools/adb` 的 SDK 之前，Godot 拒绝导出。插件使用 `androidJavaPath` 与 `androidSdkPath`，否则依次采用 `JAVA_HOME`、Android Studio 自带的 JDK，以及系统安装程序、Homebrew、Eclipse Adoptium、Microsoft 和 `/usr/lib/jvm` 中第一个可用的 JDK，并依次采用 `ANDROID_HOME`、`ANDROID_SDK_ROOT` 和 Android Studio 安装 SDK 的文件夹中第一个可用的 SDK；两者缺一时，导出在下载模板之前就失败，错误会说明缺少什么，并指出 Android Studio 能同时安装两者。Godot 以导出自己的临时主文件夹运行，在其中根据 `JAVA_HOME` 与 `ANDROID_HOME` 创建编辑器设置，因此用户自己的 Godot 编辑器设置既不生效也不会被修改；导出结束后删除该文件夹。

这台电脑上所有游戏的 Android 构建都用同一个密钥签名，因为已安装的应用只能更新为用同一密钥签名的构建。第一次 Android 导出用 JDK 的 `keytool` 在 `dataRoot` 下生成 `android/release.keystore`，这是一个 PKCS #12 密钥库，含一个有效期 10,000 天的 2048 位 RSA 密钥；它的别名和随机密码写入旁边的 `android/release-key.json`。密码通过环境变量交给 `keytool`，两个文件都只有用户本人可读。同时开始的多次导出只生成一个密钥；密钥库缺少可读的密码文件时，导出会失败，而不是替换密钥。当 Host 的环境同时设置了 Godot 自己的三个发布密钥变量 `GODOT_ANDROID_KEYSTORE_RELEASE_PATH`、`GODOT_ANDROID_KEYSTORE_RELEASE_USER` 和 `GODOT_ANDROID_KEYSTORE_RELEASE_PASSWORD` 时，改用它们指定的密钥。密钥只通过这些变量交给 Godot，从不写入 `export_presets.cfg`。

iOS 导出写出一个以游戏名中的 ASCII 字母和数字命名的 Xcode 项目（`<名称>.xcodeproj`），旁边是它构建所需的文件：数据包、适用于 iPhone 和 iOS 模拟器的 Godot 库，以及应用的资源；Mac 上的 Xcode 由它构建应用。项目的 bundle identifier 为 Godot 项目为 iOS 保留的标识符（见下文的应用标识符），目标设备为 iPhone 和 iPad。Godot 需要 Team ID 才能写出项目的签名设置，因此导出采用 `appleTeamId`（10 位大写字母和数字），请求中的 Team ID 不是这种形式时，无论哪个平台，导出都会在开始前失败；没有给出时，在 `security find-certificate` 只列出一个团队时采用这台 Mac 上有效的 Apple Development 证书的 Team ID，否则不设团队：此时先以占位值 `WASDNOTEAM` 导出，再把它从 `project.pbxproj` 和 `export_options.plist` 中删除，让 Xcode 询问团队。

应用标识符，即 macOS 与 iOS 的 bundle identifier 和 Android 包名，是 Godot 项目在其 `project.godot` 中保留的标识符：`[wasd_engine]` 部分的 `export/macos_bundle_identifier`、`export/ios_bundle_identifier` 和 `export/android_package_name`，因此游戏的每次构建都能更新已安装的应用，由另一台电脑导出时也是如此。某个平台的首次导出会选定其标识符并写入该文件，导出恢复项目文件时它会保留下来：先是 `com.wasdengine.game.`，然后是游戏名中的小写 ASCII 字母和数字，词与词之间 Apple 用连字符、Android 用下划线连接，以数字开头时前面加上 `game`，名称含有没有 ASCII 形式的字母（例如中文或西里尔字母）时后面加上名称 SHA-256 的前 8 位十六进制数字，最后是一个点和六个随机小写字母，使名称相近的游戏在同一台设备上互不干扰。输出文件夹中存有之前导出的构建时（早期版本的 WASD Engine 仅按游戏名称为其应用命名），首次导出会选用由该名称得出、不带随机字母的标识符，使已安装的应用能够继续更新。创作者在那里设置的值优先；平台不接受的值会使导出在 Godot 运行之前失败。

每个平台的第一次导出会像 Web 导出下载自己的模板一样下载其模板：`androidTemplateEntry` 压缩后约 102 MB，以 `templates/<sha256>.apk` 发布；`iosTemplateEntry` 压缩后约 193 MB，以 `templates/<sha256>.zip` 发布。

<a id="server-export"></a>
### 专用服务器导出

`ctx.godot.exportServer({ projectDir, outputDir }, signal)` 为其他 Host 插件把项目导出为 Linux x86_64 专用服务器，例如 WASD Engine 插件，它的发布会存储多人联机游戏的服务器构建。它以预设 `WASD Engine Server` 运行 `--export-release`，该预设的添加与移除方式与 Web 预设相同：这是一次专用服务器导出，会去掉每个资源的视觉部分、内嵌数据包，并写出一个可执行文件 `server.x86_64`，游戏服务器主机以 `--headless` 启动它。Linux x86_64 的 GDExtension 库会写在它旁边。导出会把该可执行文件设为可运行，与其他导出共享空位、内存检查和项目导入步骤的顺序，并返回可执行文件的大小、写出的每个文件以及最多十条说明。每个导出预设都包含 `res://wasd_multiplayer.cfg`，即 WASD Multiplayer 插件的配置；它不是资源，否则 Godot 会把它排除在外。

第一次专用服务器导出会像 Web 导出下载自己的模板一样下载其模板：`serverTemplateEntry` 压缩后约 30 MB，以 `templates/<sha256>.x86_64` 发布。

<a id="instance-groups"></a>
### 实例组

`ctx.godot.runInstances({ projectDir, instances, timeoutMs }, signal)` 为其他 Host 插件同时运行项目主场景的多个无窗口实例，例如 WASD Engine 插件的多人联机测试，它会运行游戏的服务器及其客户端。每个实例以 `--headless --path <project>` 运行，在 Host 的环境之上带有自己的环境变量，在各自的 `delayMs` 之后启动，并在实例组的截止时间停止；报告给出每个实例的退出码、是否超时，以及每个输出流的最后 20,000 个字符。当项目的导入数据可能过期时，实例组会先导入项目；它占用 `maxHeadlessProcesses` 中的一个空位以及该项目在导入顺序中的轮次；当它不请求任何实例，或请求的实例数超过电脑的上限（`maxInstances`，在较小的电脑上会按 `instanceMemoryBytes` 和 `instanceCores` 降低）时，它在启动任何实例之前就被拒绝。

### 供其他插件使用的录制

`ctx.godot.record(agent, request, signal)` 为其他 Host 插件录制某个 Agent 所在会话的游戏，例如 [WASD Engine 插件](../wasd-plugins/README.zh.md)的预览；“游戏”标签页和 `godot_*` 工具不会调用它。它在 `seconds` 秒的真实时间内（最多 30 秒）每隔 `frameMs` 毫秒截取一次窗口，每张宽度最多 `maxWidth`；请求给出 `frameQuality` 时为该质量的 JPEG（宽度较大时游戏编码 JPEG 比 PNG 快），否则为 PNG；同时从录制开始播放 `events`，并像 `godot_input` 一样校验这些事件；录制结束时仍在播放的事件会被取消，游戏会松开它们按住的输入。如果一次截取在下一个间隔开始之后才结束，紧接着就截取最新间隔的画面，因此各帧保持真实时间，并带有各自的截取时间。另一张宽度最多 `stillWidth` 的 PNG 截图会作为 `stillAt` 秒处的静态图，除非某一帧已经足够宽。录制会计为该运行的一次查看，因此无窗口的游戏保持自身的帧率，“游戏”标签页的帧流保持不变。当会话没有运行游戏，或运行的是 `project` 之外另一个项目的游戏时，录制会像 `godot_run` 一样先启动该项目的游戏（按 `agentRunsMuted` 决定是否静音），并让它运行 `startSeconds` 秒；设置 `stopStarted` 时，录制结束后会停止该游戏。结果包含各帧和静态图（各自标明图片类型）、窗口尺寸、录制是否启动了游戏，以及游戏是否在每一帧中都处于暂停状态。除非 `coordinateSpace` 为 `window`，指针坐标都是会话对运行中游戏的最近一张截图中的像素，因此需要启动游戏的录制会在启动之前拒绝这类坐标。

<a id="import-for-other-plugins"></a>
### 供其他插件使用的导入

`ctx.godot.importProject(projectDir, signal)` 为其他 Host 插件执行一次导入步骤，例如在安装扩展后导入项目的[游戏扩展](../game-addons/README.zh.md)：在 `maxHeadlessProcesses` 中的一个空位可用、且该项目的其他导入步骤、检查和导出结束之后，在 `importTimeoutMs` 内用解析出的运行时执行一次无界面的 `--import`，这也会加载项目已启用的编辑器插件。可用内存少于 `minAvailableMemoryBytes` 时它拒绝开始。它返回最多 20 个错误和警告，导入步骤未正常结束时附加一条警告；在它所[等待](#choice-of-engines)的安装（如果有）结束后仍没有运行时，则返回 undefined。“游戏”标签页和 `godot_*` 工具不会调用它。

<a id="other-engines"></a>
### 其他引擎的游戏

其他引擎的插件（例如 [Unreal Engine 的插件](../unreal/README.zh.md)）在“游戏”标签页中与 Godot 的游戏一起显示自己的游戏。它调用 `ctx.godot.registerEngine(provider)`，返回的函数撤回该引擎，但不影响其正在运行的游戏；为同一类型注册第二个提供方会抛出错误。它的游戏是本插件的运行：经历[相同的阶段](#game-runs)，计入运行上限并需要 `minAvailableMemoryBytes`，保留日志，由“游戏”标签页显示、游玩、暂停、单步前进和停止；除 `open` 给出的时限和帧流设置外，都按本插件的配置进行。Unreal 游戏启动期间，标签页还会说明第一次启动可能需要几分钟，因为 Unreal Engine 要编译着色器。提供方有以下成员：

| 成员 | 含义 |
|---|---|
| `kind` | 引擎，即 `libgodot` 以外的某个 `GodotRuntimeKind`，例如 `unreal`；提供方的每个视图都以它作为 `kind` |
| `offered()` | 用户是否用该引擎制作游戏；如果是，没有项目的文件夹也算作它的文件夹 |
| `holdsProject(directory, signal)` | 某个文件夹中是否有该引擎的项目 |
| `open(agent, request, signal)` | 解析请求要启动的游戏：其项目、地图与画面大小、启动与停止的时限、它的 `launch`，以及可选的 `stream`，即代替 `streamFps` 与 `streamMaxWidth` 的帧流每秒帧数与最大宽度 |
| `view(signal)`、`latest()`、`watch(listener)` | 引擎的就绪程度，类型为 `GodotRuntimeView`：现在查询、最近一次已知的视图，以及每次改变后的通知 |
| `install(signal)` | 安装缺少的内容，或加入正在进行的安装，并在其结束后返回视图 |

游戏的 `launch` 告诉运行如何启动它：

| 成员 | 含义 |
|---|---|
| `kind`、`title`、`runTool`、`quitCall` | 引擎、它的名称、启动其游戏的工具，以及游戏代码用来退出的调用，供运行的消息使用 |
| `prepare(signal)` | 在运行处于 `importing` 时让游戏做好准备（例如构建其代码），并返回要写入日志的消息 |
| `argv(port, token)`、`env` | 游戏的命令行，以及在宿主的环境变量之上设置的环境变量 |
| `parseOutput(text, stream)` | 把 harness 没有发送的进程输出转换为日志条目 |
| `failureOutput(text, lines)` | 引用进程输出中说明启动为何失败或游戏为何崩溃的行 |

游戏连接到 `127.0.0.1` 的 `port`，出示 `token`，并使用 [harness 协议](../../../docs/subsystems/gamedev.zh.md#harness-protocol)。`open` 以 `HarnessError` 失败，`prepare` 以任意错误失败，其消息说明原因；`install` 则返回带 `message` 的 `failed` 视图；“游戏”标签页会显示这些消息。

该引擎自己的工具用 `ctx.godot.startGame(agent, kind, request, signal)` 启动游戏：它重启 Session 的游戏，并在其运行或结束后返回这次运行；用 `ctx.godot.stopGame(agent)` 停止游戏；并从 `ctx.godot.session(agent)` 读取这次运行、其日志，以及尚未有结果报告过的错误。对 `godot_*` 工具来说，其他引擎的游戏不算游戏，它们也不报告其错误。

Session 的文件夹决定 **运行** 启动哪个引擎，以及“游戏”标签页显示哪个引擎的就绪程度：文件夹中有 Godot 项目时为 Godot，否则为其中项目所属的引擎。文件夹中没有项目时，标签页显示用户选择的某个引擎；Session 运行过游戏之后，标签页显示其最近一个游戏的引擎。其他引擎缺少内容时，标签页写明该引擎，并请用户查看「设置 › 通用」；安装失败后，**重试** 会调用该引擎的 `install`。

### 项目中的 Blender 文件

Godot 的 Blender 场景导入器通过运行编辑器设置所指定的 Blender 可执行文件来转换 `.blend` 文件。在没有该可执行文件的无界面编辑器中，它的导入支持查询会失败，编辑器随即跳过项目中所有待处理的导入，而不只是 `.blend` 文件的导入。因此，在每个导入步骤（运行、检查、`godot_script` 与 `ctx.godot.importProject` 的导入步骤）之前，以及 Web 导出之前，只要编辑器的文件扫描会遇到 `.blend` 文件（即不在隐藏文件夹或含有 `.gdignore` 文件的文件夹中），插件就会在 `project.godot` 中关闭该导入器（`filesystem/import/blender/enabled=false`）。桌面编辑器在找不到 Blender 时也会提供同样的开关。这一更改会附带一条给智能体的说明：运行日志中来自导入步骤的一条警告、检查的导入警告、导入报告的第一条警告，以及 Web 导出的第一条警告。Godot 从不运行 Blender；模型以 [Blender 工具](../blender/README.zh.md)导出的 `.glb` 文件进入项目。

<a id="data-directory"></a>
### 数据目录中的文件

| 路径 | 内容 | 生命周期 |
|---|---|---|
| `payload/<hash>/wasd_harness.gd`、`payload/<hash>/wasd_check.gd` | harness 与检查脚本在 Desktop 应用归档之外的副本；`<hash>` 是脚本 SHA-256 的前 16 位十六进制数字 | 脚本不变时复用；旧版本保留 |
| `runtime/<runtimeVersion>/` | 托管运行时：runner、LibGodot 库和 `runtime.json` | 保留；新的 `runtimeVersion` 会安装在它旁边，随后删除由安装下载的旧版本 |
| `runtime/.download-<id>.tar.gz`、`runtime/.staging-<id>/`、`runtime/.older-<id>/`、`runtime/<runtimeVersion>.lock` | 进行中安装的归档、解压出的文件、正在删除的旧版本和写入锁 | 安装结束时删除；中断的安装留下的内容由至少一天后结束的安装删除 |
| `templates/<sha256>.zip`、`templates/<sha256>.exe`、`templates/<sha256>.x86_64`、`templates/<sha256>.apk` | 下载的 Web、macOS、iOS、Windows、Linux 服务器和 Android 导出模板，各自以其固定的 SHA-256 命名 | 保留；新的 SHA-256 会在旁边另行下载 |
| `android/release.keystore`、`android/release-key.json` | 为每个 Android 构建签名的密钥及其别名和密码，只有用户本人可读 | 保留：删除后下一次 Android 导出会生成新密钥，已安装的应用将无法更新为它的构建 |
| `android/release.keystore.lock` | Android 导出生成密钥期间的写入锁 | 密钥生成后删除 |
| `templates/.download-<id>.<ext>`、`templates/<sha256>.<ext>.lock` | 进行中的模板下载及其写入锁 | 下载结束时删除 |
| `export-restore/<digest>.json` | 进行中导出的恢复记录：项目的 `export_presets.cfg`（以及桌面版或移动端导出的 `project.godot` 设置）原来的内容，以及导出写入的内容；`<digest>` 对应项目文件夹 | 导出恢复文件后删除；中断的导出留下的记录在插件下次启动或该项目下次导出时重放并删除 |

插件不会在 `dataRoot` 下写入其他内容；截图进入附件存储，导出写入调用方指定的文件夹，Android 导出的临时主文件夹位于系统临时文件夹中。

<a id="plugin-icon"></a>
### 插件图标

`package.json` 以 `icon` 字段指向本包的 [`icon.svg`](icon.svg)，Host 随包元信息一起发送它，仓库首页也显示该文件。该文件把 Godot Engine 标志（版权所有 © 2017 Andrea Calabró）原样嵌入 36 × 36 画布，只添加了 `viewBox` 以便缩放：源文件是 [Godot 仓库](https://github.com/godotengine/godot)中 Godot 4.7.2 的 `misc/logo/icon.svg`，也见于 [Godot 媒体资料包](https://godotengine.org/press/)。该标志以[知识共享署名 4.0 国际许可协议（CC BY 4.0）](https://creativecommons.org/licenses/by/4.0/)授权，不受本仓库的许可证覆盖。Godot 与 Godot 标志是 Godot Foundation 的商标，此处依其[商标政策](https://godot.foundation/policies-and-procedures/trademark-policy)用于标识 Godot 集成。WASD Engine 与 Godot Foundation 没有关联，也未获其认可。“游戏”标签页、它的引导条目与 Godot 工具卡片仍使用本包自己的游戏手柄图形。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 — 点击展开</summary>

本包有宿主侧与 Client 侧两部分。宿主侧是 `godot` 服务，一个 Typert Remote 服务：其构造函数校验配置，在用户选择的引擎需要时注册工具和提示词部分，并在存在 `connection` 服务时注册帧路由。它拥有一个运行时管理器，负责解析和安装运行时，并把运行时视图发布给每个跟随流；还拥有一个以活动 Agent 为键的每 Session 状态注册表，其中包括当前运行、日志与新错误游标，以及最新截图的帧；该注册表还保存每个 Session id 的跟随流，它们比 Agent 存在得更久。同一个 Session 的启动与停止依次进行，但 agent 的启动等待运行位置或内存时除外：该 Session 之后的启动、停止或其关闭会结束这一等待。它还拥有项目导入记录：同一项目的导入步骤、检查和 Web 导出由它逐个执行，它还记住每个项目最近一次以退出码 0 结束的导入的开始时间。[其他引擎](#other-engines)保存在单独的注册表中，该注册表为每个跟随流找出 Session 的文件夹中是哪个引擎的项目，并在引擎加入或撤回、或所选引擎改变时重新查找。

一次运行拥有它的导入进程、回环监听器、游戏进程和计时器，并在结束时全部释放。[harness 协议](../../../docs/subsystems/gamedev.zh.md#harness-protocol)定义了运行与 harness 交换的消息：令牌握手、请求及其应答、状态、日志、帧和截图图像。

Client 侧先挂载生成的 `godot` Remote，再挂载 UI；撤下时先撤 UI，再撤 Remote。每个 Session 有一个跟随源，在有读取方期间把跟随流折叠为标签页的状态。游戏画面用 `fetch` 读取帧路由，用 `createImageBitmap` 解码最新的记录：图像以 PNG 文件签名开头时按 PNG 解码，否则按 JPEG 解码，并在下一次重绘时绘制它。

在 macOS 桌面应用中，页面具有 `dshDesktop.gameLayer`；harness 通过 LibGodot 的 macOS 嵌入式显示服务器启动的运行会报告其绘制所用的图层，即 `GodotRunView` 的 `layer`：一个 CAContext id，以及每个图层点对应的游戏窗口像素数。此类运行处于活动状态且标签页可见时，游戏画面不打开帧响应，而是请桌面应用显示该图层，适配到画面中且边缘对齐设备像素；应用显示图层后，画面用遮罩从应用根元素 `#root` 中挖去同一矩形，使页面在那里透明；与裁剪路径不同，遮罩不影响命中测试，因此挖空区域下的画面仍能接收指针。在根元素旁边 portal 到 `document.body` 的浮层，例如菜单、提示、通知和对话框，绘制在游戏之上；画面的焦点环和提示也由 portal 到那里的一个框绘制在画面上方。画面会跟踪自己的边框：画面或窗口尺寸改变、或页面任意位置发生指针拖动时，画面在每次重绘时放置图层与挖空区域，直到边框连续 10 次重绘保持不变；每 500 ms 一次的检查会发现其他移动。桌面应用回复无法显示图层时，画面改为推流该运行的帧。[桌面应用中的游戏图层](../../../wasdengine/FORK.md#game-layer-in-the-desktop-app)介绍桌面侧的实现。

| 文件 | 作用 |
|---|---|
| [`src/index.ts`](src/index.ts) | 宿主插件：配置、提示词部分、Remote 方法和帧路由 |
| [`src/controller-parts.ts`](src/controller-parts.ts) | 插件根据配置构建的内容：运行时版本、提示词指南、路径检查与导出模板；以及其 Remote 失败 |
| [`src/runtime.ts`](src/runtime.ts) | 运行时解析、托管安装和运行时视图 |
| [`src/download.ts`](src/download.ts) | 运行时与导出模板下载的第二次尝试和停滞时限，以及其他程序占用的文件的重命名与删除 |
| [`src/engines.ts`](src/engines.ts) | 其他引擎的插件提供的成员，以及 Session 的文件夹与游戏属于哪个引擎 |
| [`src/runs.ts`](src/runs.ts) | 每 Session 状态、运行替换、运行数上限和每次启动的准入 |
| [`src/slots.ts`](src/slots.ts) | 同时运行的脚本检查与 Web 导出的位置 |
| [`src/run.ts`](src/run.ts) | 单次运行：导入步骤、启动、握手、请求、日志、帧、音频采集、无人显示的游戏的帧率与呈现，以及关闭 |
| [`src/protocol.ts`](src/protocol.ts) | harness 连接上的消息分帧与校验 |
| [`src/tools.ts`](src/tools.ts) | 工具宿主、调用面与措辞、注册，以及各工具组的目录 |
| [`src/run-tools.ts`](src/run-tools.ts)、[`src/playtest-tools.ts`](src/playtest-tools.ts)、[`src/play-tools.ts`](src/play-tools.ts)、[`src/inspect-tools.ts`](src/inspect-tools.ts)、[`src/script-tools.ts`](src/script-tools.ts) | 工具声明：启动与停止、游戏测试、查看与操作、检查运行中的游戏，以及项目检查与脚本 |
| [`src/tool-parts.ts`](src/tool-parts.ts) | 各工具组共用的 schema、参数限制与调用步骤，以及结尾的新错误和警告报告 |
| [`src/errors.ts`](src/errors.ts) | 失败代码、没有专属类的失败，以及保留代码的加长失败消息 |
| [`src/log-report.ts`](src/log-report.ts) | 结果报告的错误和警告（分组，附源代码行和调用位置），以及游戏打印的行 |
| [`src/play-sheet.ts`](src/play-sheet.ts) | 在 agent 图像限制之内的游戏测试截图拼图 |
| [`src/tool-text.ts`](src/tool-text.ts)、[`src/run-text.ts`](src/run-text.ts) | 结果文本：日志条目、结果与图片块；脚本运行与场景树 |
| [`src/screenshot-capture.ts`](src/screenshot-capture.ts) | 各调用面的截图与画面，以及把它们保存为项目文件 |
| [`src/performance.ts`](src/performance.ts) | 性能采样的回答、带脚本剖析的汇总及其文本 |
| [`src/audio.ts`](src/audio.ts) | 音频采集的回答、Master 音量、含有声音的片段、汇总及其文本，以及 WAV 文件 |
| [`src/check.ts`](src/check.ts) | 静态脚本检查及其之前的导入 |
| [`src/imports.ts`](src/imports.ts) | 运行、检查、脚本与其他插件的导入步骤，同一项目的导入步骤、检查与 Web 导出的执行顺序，以及项目自上次导入以来是否有改动 |
| [`src/command.ts`](src/command.ts) | 运行到结束并收集输出的 Godot 命令：导入步骤、检查、导出以及实例组中的每个实例 |
| [`src/export.ts`](src/export.ts) | Web、桌面版、移动端与专用服务器的导出预设和导出 |
| [`src/web-clipboard.ts`](src/web-clipboard.ts) | Web 导出放入页面 head 的剪贴板脚本 |
| [`src/android.ts`](src/android.ts) | Android 导出使用的 JDK 与 Android SDK、为其构建签名的密钥，以及其 Godot 进程的环境 |
| [`src/ios.ts`](src/ios.ts) | iOS 导出的 Apple 开发者团队：这台 Mac 证书的 Team ID，以及占位值的删除 |
| [`src/identifiers.ts`](src/identifiers.ts) | 游戏的应用标识符：项目为每个平台保留的标识符，以及由游戏名称和六个随机字母组成的新标识符 |
| [`src/export-template.ts`](src/export-template.ts) | 从导出模板归档中下载单个模板项，用于 Web、Windows、macOS、Android、iOS 与 Linux 服务器模板 |
| [`src/instances.ts`](src/instances.ts) | 带有各自环境的无窗口实例组 |
| [`src/script.ts`](src/script.ts) | `godot_script` 运行与供其他插件使用的导入报告 |
| [`src/record.ts`](src/record.ts) | 供其他插件使用的录制：请求、其取值范围与截取时钟 |
| [`src/project.ts`](src/project.ts) | 项目搜索、`project.godot` 设置和 `res://` 路径 |
| [`src/captures.ts`](src/captures.ts) | 捕获所保存的文件：文件名、截图文件夹及其标记文件，以及让两次保存不落到同一路径的占位 |
| [`src/blender-import.ts`](src/blender-import.ts) | 在含有 `.blend` 文件的项目中关闭 Blender 导入器 |
| [`src/input.ts`](src/input.ts)、[`src/logs.ts`](src/logs.ts) | 输入校验与截图坐标；日志环形缓冲区及其游标 |
| [`src/follow.ts`](src/follow.ts)、[`src/frames.ts`](src/frames.ts) | 跟随流和帧路由 |
| [`src/client/index.ts`](src/client/index.ts) | 浏览器入口：Remote、“游戏”标签页、工具卡片和自动打开 |
| [`src/client/GameTab.tsx`](src/client/GameTab.tsx) | “游戏”标签页正文：工具栏、游戏画面和日志抽屉 |
| [`src/client/GameGuideCard.tsx`](src/client/GameGuideCard.tsx) | 右侧栏引导页的“游戏”卡片 |
| [`src/client/PlaytestAction.tsx`](src/client/PlaytestAction.tsx)、[`src/client/playtest.ts`](src/client/playtest.ts) | 项目视图中的“试玩”：按钮，以及显示 Session 的“游戏”标签页并启动游戏的步骤 |
| [`src/client/input.ts`](src/client/input.ts)、[`src/client/frames.ts`](src/client/frames.ts) | 键盘与鼠标捕获；帧的读取与绘制 |
| [`src/client/layer.ts`](src/client/layer.ts) | macOS 桌面应用显示的图层：其适配矩形、应用根元素的挖空区域，以及对画面边框的跟踪 |
| [`runtime/wasd_harness.gd`](runtime/wasd_harness.gd) | 游戏内 harness |
| [`runtime/wasd_check.gd`](runtime/wasd_check.gd) | `godot_check` 的脚本加载器 |

### 用真实运行时验证

在仓库根目录运行端到端测试套件，并把 `WASD_LIBGODOT_DIR` 设为包含 `godot_runner` 与 LibGodot 库的文件夹，库使用 `wasdengine/libgodot/build.sh` 安装时的文件名 `libgodot.<macos|linuxbsd|windows>.editor.<arm64|x86_64>.<dylib|so|dll>`，例如已安装的 macOS 或 Linux 运行时。它检查一个从未导入过、脚本相互使用对方 `class_name` 类的项目，导入一个测试项目并运行（在 macOS 上无窗口运行），调用截图、输入、等待、日志、求值、场景树、性能、控制、检查和停止工具，检查超出单条消息大小的 `godot_eval` 值与打印行会被截短返回、游戏继续运行，在“游戏”标签页的视图打开与关闭时跟踪游戏的呈现，检查以 `--fixed-fps` 启动、无人显示的游戏保持隐藏时的帧率，读取帧路由，运行第二个项目（其拉伸模式会给游戏加上黑边），剖析一个脚本在工作线程上调用引擎方法的游戏，并用 `godot_audio` 采集第三个项目的音调，旁边另有一个音量为 -inf dB 的播放器与总线；在 WASD Engine 自己的运行时上，还会检查 GPU 时间与脚本剖析。未设置该变量时，测试套件会被跳过。

```sh
WASD_LIBGODOT_DIR="$HOME/.wasdengine/godot/runtime/4.8-wasd.2" \
pnpm run test:e2e packages/gamedev/godot/tests/godot-runner.e2e.ts
```

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [游戏开发工具](../README.zh.md) — 本包组及其他游戏应用。
- [游戏工具子系统](../../../docs/subsystems/gamedev.zh.md) — 运行生命周期、harness 协议、输入事件和“游戏”标签页的通道。
- [LibGodot 运行时](../../../wasdengine/libgodot/BUILD.md) — runner、macOS 补丁，以及运行时的构建、安装与发布方式。
- [右侧栏](../../client/ui-sidebar-right/README.zh.md) — 容纳“游戏”标签页的停靠区。
- [Connection](../../client/connection/README.zh.md) — 精确路由与所有者 Peer。
- [LiveShare](../../experimental/liveshare/README.zh.md) — 共享查看者可以调用哪些方法。
- [Godot 命令行](https://docs.godotengine.org/en/stable/tutorials/editor/command_line_tutorial.html) — `--script`、`--import` 和 `--headless` 等上游选项。

-----

<a id="model-experience"></a>
## 模型体验

### Godot 工具声明

#### 模型可见内容

在用户用 Godot 制作游戏时，插件在全局工具层注册 16 个工具，因此无论是否存在 Godot 运行时或项目，只要 Agent 的工具集没有排除它们，Agent 就能看到：`godot_run`、`godot_stop`、`godot_play`、`godot_screenshot`、`godot_input`、`godot_wait`、`godot_view`、`godot_record`、`godot_control`、`godot_eval`、`godot_scene_tree`、`godot_performance`、`godot_audio`、`godot_logs`、`godot_check` 和 `godot_script`，其名称、描述和参数 schema 由 [`src/tools.ts`](src/tools.ts) 声明。唯一随配置变化的文本是 `godot_run` 中 `muted` 的描述 `Run without audio. Default: <agentRunsMuted>.`

#### Token 影响

默认配置下，16 个声明合计约 26,500 个字符的 JSON（含名称），进入每个提供这些工具的请求；其中 `godot_play` 最大，约 4,600 个字符，因为它的步骤接受 `godot_input` 的输入事件，`godot_audio` 与 `godot_view` 其次，分别约 3,100 与 3,000 个字符。

#### KV Cache 影响

同一配置总是生成相同的声明，并在第一个请求之前注册，因此工具定义前缀保持稳定。修改 `agentRunsMuted` 会改变 `godot_run` 的声明；禁用该行或选择不含 Godot 的引擎会移除全部 16 个声明，之后选择包含 Godot 时会重新加入；每一种变化都可能从第一个变化的定义开始使缓存复用失效。

### 系统提示词中的 Godot 部分

#### 模型可见内容

插件在提供其工具期间，在 `TOOL_COMPUTER_USE` 位置对应的顺序上注册一个名为 `godot` 的全局系统提示词部分，文本如下；该部分是静态的，因此即使 Agent 的工具集排除了 Godot 工具，它也仍在该 Agent 的提示词中。第一段写明 `runtimeVersion` 开头的 Godot 版本（默认为 `4.8`），插件下载的运行时必须与之一致。设置了 `libgodotPath` 与 `runnerPath`，或 `runtimeVersion` 不以 `major.minor` 版本开头时，该段不写明版本，改为 `Godot is built in: the godot_* tools run it, so making, checking, and running a game need no Godot editor or godot command. Do not look for one or download one. For a new game, first write project.godot, whose [physics] section sets 3d/physics_engine="Jolt Physics", a main scene, and its scripts.`。两种形式都让新游戏的 `project.godot` 在 `[physics]` 下设置 `3d/physics_engine="Jolt Physics"`：Godot 4.6 及更高版本默认使用 Jolt，只是因为编辑器的项目管理器会把该键写入它创建的项目；没有该键时 Godot 运行 GodotPhysics3D，在它之下 SoftBody3D 会穿过静态碰撞体。该部分的最后一段还让每个新的 3D 游戏在 `[rendering]` 下设置 `limits/opengl/max_renderable_lights=128`，在桌面上使用 Forward+ 的游戏也不例外，因为两者的 Web 构建都用兼容性渲染器绘制：该渲染器默认每帧最多绘制 32 个点光源和 32 个聚光灯，超过后可能把整个画面画成黑色且不发出警告；一个有 77 个灯光的测试地牢在 Web 构建中，沿途 20% 到 26% 的位置就是如此。设为 128 后，该地牢的每个画面都正常绘制；在 Apple M3 Pro 上的 Chromium 中，2048×1536 的画布每帧用时约 5 毫秒，远在 120 Hz 显示器的 8.3 毫秒之内；在 3D 缩放为 2 的 3840×2160 画布上，每秒帧数比每个房间只有一盏灯的同一地牢少约 7%。任一种灯光超过 128 个的画面同样可能变黑。128 让渲染器的灯光缓冲区保持在 WebGL 2 保证的 16 KB uniform 块之内，高得多的上限则未必如此。

##### Godot 部分文本

```markdown
# Godot games

Godot 4.8 is built in: the godot_* tools run it, so making, checking, and running a game need no Godot editor or godot command. Do not look for one or download one. Write code for Godot 4.8. For a new game, first write project.godot, whose config/features starts with "4.8" and whose [physics] section sets 3d/physics_engine="Jolt Physics", a main scene, and its scripts.

Test a Godot project with the godot_* tools:
1. Each message you send re-reads your whole context, so send few. Write several files per message. Read a file you wrote again only once your context was summarized: whole, with the others you need, in one message.
2. godot_run starts the game and reports import and startup errors. Later restarts keep its launch options (scene, args, engine_args, web).
3. godot_play tests in one call: it restarts the game when a project file changed, runs your steps in order (code, events, click, wait, shot), and returns their values and printed lines, the new errors and warnings, and one image of all shots. Test a whole feature per call: enter the game, set up a state with code, act, wait, take a shot, then the next state.
4. Send a step's edits and the godot_play that tests them in one message: your calls run in the order you wrote them. For the game's graphics review, save a shot with save and pass that file to graphics_review in the same message.
5. Fix everything a result shows before you test again. "No new errors or warnings." at its end means the log is clean: do not call godot_logs to check.
6. godot_eval, godot_input, godot_wait, and godot_screenshot do one action each. godot_view draws any camera or a model alone, godot_record saves a video while its code plays the game, and godot_check checks scripts the game has not loaded.
The user can watch and play the running game in the Game panel.

Default new 3D games to desktop Forward+ with renderer/rendering_method="forward_plus" under [rendering] and "Forward Plus" in config/features. Whichever renderer a new 3D game uses, also set limits/opengl/max_renderable_lights=128 under [rendering]: Web builds draw with the Compatibility renderer, whose default limit of 32 lights can turn whole views black. Preserve existing renderers. In a new WASD project with wasd-look allowed, the first run supplies lighting for an unlit 3D world. Set visuals/style="natural" or "cinematic" under [wasd], or visuals/enabled=false for custom lighting or 2D. Test the desktop player camera first. Only for a requested Web target, check Compatibility with godot_run web: true and verify the Web export. When the user asks to release, export, or share the game, do only that, without changing the game, and tell them what the check found.
```

#### Token 影响

插件加载期间，该部分为每个系统提示词增加 2718 个字符；不写明 Godot 版本时为 2644 个字符。

#### KV Cache 影响

文本固定不变，并从第一个请求起就存在，因此系统提示词保持稳定；启用或禁用该行，以及所选引擎加入或去掉 Godot，会增加或移除该部分，可复用的前缀有多长由[系统提示词的缓存规则](../../core/system-prompt/README.zh.md#model-experience)决定。

### 工具结果、图像与新的错误和警告

#### 模型可见内容

每个结果包含一个最多 6,000 个字符（`godot_play` 为 8,000 个）的文本块；`godot_screenshot`，以及带 `screenshot: true` 的 `godot_input` 或 `godot_wait`，另附一个 PNG 图像块，以附件 `godot-frame-<frame>.png` 保存；`godot_view` 附一张 PNG 图像 `godot-view-<frame>.png`，`godot_record` 附一张 JPEG 拼图 `godot-recording-sheet.jpg`（`sheet_frames` 为 0 时不附；Session 收不到图像时也不附，并写明 `You receive no images in this Session, so this result leaves the sheet of frames out; the saved video holds them.`），文本写明模型收到的图像尺寸，`godot_input` 的鼠标坐标以它为准；事件或等待之后的截图失败时，文本改为给出原因。把图像保存到文件的 `godot_screenshot` 或 `godot_view` 写明 `Saved the image to <path>.`；在模型不接受图像或没有附件存储的 Session 中，它不附图像块，尺寸取保存的图像的尺寸，并写明 `You receive no images in this Session, so this result leaves the image out; the saved file holds it.`。`godot_play` 像 `godot_screenshot` 一样附上其唯一一张截图，或附上一张截图的 JPEG 拼图 `godot-play-<frame>.jpg`，文本写明哪些图块是哪些截图；Session 收不到图像时则写明 `You receive no images in this Session, so this result leaves the shots out; a shot with save is in its file.`。它的文本先说明调用如何开始，例如 `The game kept running: no project file changed since it started.` 或 `Restarted the game: player.gd changed since it started. <project>, scene <scene>, window <width>x<height>.`，然后为每个运行过的步骤给出一行，例如 `2. events: sent 2 events. Waited 0.50 s. Shot 1 "title".`，其下是 `   Printed: <line>` 行，并说明步骤为何停止，例如 `The steps stopped at step 3; steps 4 to 6 did not run.`。每个结果，以及每条有条目可报告的失败消息，末尾都附有本 Session 上一次 Godot 调用以来记录的警告和错误：`New errors and warnings since your last Godot call:`，最多 10 条 `[<level>, <source>, <n> times] <file>:<line> (<function>): <message>` 形式的条目（省略缺失的部分、`game` 来源和只有一次的次数），在 `godot_play` 的结果中每条前面加上 `step <n> ` 或 `steps <n> to <m> `，适用时其后跟着 `    <line>: <source line>` 和 `    called from <file>:<line> (<function>)` 行，还有更多条目时附上 `… and <n> more; read them with godot_logs.`。游戏运行期间，作用于游戏的工具在没有新记录时，其结果以 `No new errors or warnings.` 结尾；`godot_stop` 的结果不列入引擎在退出过程中打印的内容。失败以 `Error: <message>` 的形式送达模型，说明接下来应调用什么，并在崩溃或启动失败后引用进程输出的最后 20 行；没有运行时时，`godot_run` 与 `godot_check` 以下面的某条消息失败。在一帧让游戏主循环停留达到 `busyTimeoutMs` 时仍在等待的调用会以 `The game has spent <seconds> in its first frame without finishing it, so it answers nothing until it does. It still runs: a frame takes this long while the game compiles shaders or builds much at once, and never ends while a script loops forever.` 失败（之后的帧写作 `frame <n>`）；持续 `requestTimeoutMs` 或更久的一帧会记录警告 `The game's first frame took <seconds>, so the game showed nothing and took no input until then; a frame takes this long while the game compiles shaders or builds much at once.`，之后的帧则以 `Frame <n> of the game took <seconds>, so the game showed no new picture and took no input meanwhile;` 开头。导入未正常结束的 `godot_check` 的结果以 `The Godot import step before the check ended abnormally (<exit>), so errors about class_name classes or imported assets may be false.` 开头，或者其中的 `ended abnormally (<exit>)` 换成 `did not finish within <seconds>`。

##### 缺少运行时的消息

```markdown
No Godot runtime is installed. Install the WASD Engine Godot runtime from the Game panel, or set libgodotPath and runnerPath in the Godot plugin configuration.
```

##### 安装失败后的消息

```markdown
Godot could not be installed: <cause>
```

##### 没有对应构建的电脑上的消息

```markdown
The Godot runtime <version> has no build for this computer (<platform>-<arch>), only for <list>. To use a LibGodot build of your own, set libgodotPath and runnerPath in the Godot plugin configuration.
```

#### Token 影响

参数、结果文本和图像在对话中保留，直到压缩（compaction）。插件限制每个结果的文本为 6,000 个字符（`godot_play` 为 8,000 个）、每条引用的日志消息为 500 个字符、结尾的新错误和警告报告为 10 组相同条目、打印的行为每次 `godot_eval` 20 行和每个 `godot_play` 步骤 10 行、`godot_logs` 每次调用最多 1,000 条（默认 200 条）、`godot_scene_tree` 最多 5,000 个节点（默认 400 个）；每张截图增加一张图像，宽度最多为 `max_width` 像素（默认 1280），并按模型路由的图像请求目标进一步调整尺寸；每个视图增加一张 `width` 与 `height` 大小的图像（默认 1280x720），每次录制增加一张最宽 1,536 像素的拼图，每次 `godot_play` 增加一张图像：其唯一一张截图，或一张每边不超过 1,568 像素、总计不超过 1,150,000 像素的截图拼图，无论截图有多少张。

#### KV Cache 影响

仅追加：调用及其结果接在现有请求前缀之后，不会使其失效。

## 已知限制与延后工作

<a id="known-limitations-and-deferred-work"></a>

以下限制描述 Godot 运行、“游戏”标签页和运行时当前的不足。

- **游戏以宿主用户的全部权限运行** — 游戏、导入步骤和 `godot_check` 作为宿主的普通子进程运行。Session 权限模式（例如 `read-only` 或 `workspace-write`）的[沙箱](../../sandbox/sandbox-policy/README.zh.md)不约束它们，它们也从不像 `bash` 命令那样请求[批准](../../interaction/user-approval/README.zh.md)。`godot_run` 启动的游戏代码、`godot_check` 加载的脚本，以及 `godot_eval` 运行的表达式和代码（它们可以运行包括 `OS.execute` 在内的任意 GDScript），都能读写宿主用户可访问的所有文件并启动其他程序。`project` 接受绝对路径或工作目录之外的路径，因此 `godot_run` 和 `godot_check` 会运行宿主用户可读取的任何项目。
- **托管运行时需要已发布的版本和网络** — WASD Engine 的任何部分都不附带 Godot，因此第一个游戏要等待从 `runtimeManifestUrl` 指定的 GitHub 发布版本下载 manifest 和归档，默认是 `WASDEngine/WASD-Engine` 的 `libgodot-4.8-wasd.2`。[LibGodot 运行时工作流](../../../wasdengine/libgodot/BUILD.md#release)必须先发布该版本；在此之前，安装会以 manifest 的 HTTP 状态失败，无法访问 GitHub 的宿主需要设置 `runnerPath` 与 `libgodotPath`。
- **只有三个平台** — 发布工作流构建 macOS arm64、Linux x64 和 Windows x64。在其他平台上（例如 Intel Mac），不会安装任何内容，“游戏”标签页说明 Godot 不支持这台电脑，游戏只能通过 `runnerPath` 与 `libgodotPath` 指定的本地 LibGodot 构建运行。
- **macOS 以外会打开窗口** — LibGodot 补丁只在 macOS 上实现无窗口渲染。在 Linux 与 Windows 上，每次运行（包括每次 agent 运行）都会在宿主的桌面上打开游戏窗口；关闭窗口会结束游戏，agent 的下一次调用会报告这一点。在 Windows 上，runner 会关闭崩溃时的错误对话框，否则这些对话框会让崩溃的游戏一直开着，直到有人关闭它们。
- **“游戏”标签页不支持手柄** — 标签页只转发键盘和鼠标输入，因此连接在浏览器所在计算机上的手柄无法控制游戏；agent 可以用 `godot_input` 发送手柄按钮和摇杆事件。
- **JPEG 帧会模糊彩色边缘** — 当准备一个 PNG 帧用时超过 1/`streamFps` 秒，或 `streamLossless` 关闭时，场景推流 JPEG 帧，“游戏”标签页中彩色文字等细小的饱和色细节会比游戏中更柔和：Godot 的 JPEG 编码器在任何质量下都以一半分辨率存储颜色。
- **帧为游戏窗口的像素尺寸** — “游戏”标签页把窗口的像素（宽度最多 `streamMaxWidth`）适配到标签页中。在高密度显示器上，标签页覆盖的屏幕像素多于窗口的像素时，帧会被放大，看起来比按显示器密度渲染的游戏窗口更柔和。macOS 桌面应用显示的图层同样具有窗口的像素，应用以相同方式缩放它。
- **应用根元素内的页面内容会透出游戏** — 在 macOS 桌面应用中，根元素让游戏所在的矩形保持透明，因此应用在 `#root` 内绘制在游戏画面上方的内容，例如右侧栏的浮动窗格，或拖动标签页时的放置提示，在覆盖该矩形的部分会透出游戏。portal 到 `document.body` 的浮层绘制在游戏之上。
- **图层可能比布局变化晚一次重绘** — 画面通过桌面应用的主进程放置图层，而页面自行移动挖空区域，因此在侧栏或窗口改变尺寸时，游戏可能比页面边缘晚一次重绘，图层后的黑色会在其边缘露出。
- **音频只在宿主上播放** — “游戏”标签页不带声音。游戏音频通过宿主机器的音频输出播放，因此另一台计算机上的浏览器听不到声音，agent 的运行默认静音。
- **LiveShare 查看者看不到游戏** — LiveShare 把每个 `godot` 方法归为仅所有者可用，并把该命名空间排除在共享之外，帧路由对非所有者 Peer 返回 403，因此查看者既不能观看也不能游玩。
- **每个 Session 一个游戏** — “游戏”标签页中的 **运行** 和 `godot_run` 会相互替换对方的运行，宿主在所有 Session 中最多同时运行运行上限个游戏。同时工作的 agent 需要各自的 Session：应用内的子 agent 本来就有，已连接的 agent 则给出 `session` 名称。
- **隐藏的游戏继续运行** — 没有“游戏”标签页显示的游戏会一直运行到停止：最后一次被显示或使用后的 `hiddenDelayMs` 内以自身帧率（最高为屏幕刷新率）运行，之后以 `hiddenFps` 运行，因此仍会占用一些处理器与图形处理时间；运行上限限制了这样的游戏数，而且遇到已达上限的启动时，由 agent 启动且已闲置 `idleRunStopMs` 的游戏会被停止，agent 的启动最多为此等待 `runSlotWaitMs`。Linux 与 Windows 上有窗口的游戏从不受限，并且总是呈现其帧。内存检查只针对启动：游戏启动后若继续增长，不会被停止。
- **“游戏”标签页显示的游戏仍共享 GPU 与窗口服务器** — 没有显示的游戏会停止呈现，但两个“游戏”标签页同时显示的两个游戏都会呈现，繁忙的游戏仍会让另一个卡顿。只渲染不呈现的游戏仍占用 GPU 时间，因此另一个游戏的帧可能变慢，但不会卡顿。
- **脚本剖析需要 WASD Engine 的运行时** — 除 WASD Engine 从 `4.7.2-wasd.3` 起的构建之外的 LibGodot 构建（例如 `runnerPath` 与 `libgodotPath` 指定的构建）没有不依赖调试器的脚本剖析器；在 macOS 上，GPU 时间戳需要 Godot 4.8 或 WASD Engine 的运行时，而 Godot 的 Metal 驱动在进行资源冒险跟踪时（例如在虚拟机上）不采集时间戳。这时 `godot_performance` 只报告帧时间，并说明原因。剖析器只为 GDScript 计时，其自身开销会拉长它报告的时间，因此这些时间用于在脚本之间比较，而不是与帧时间比较。`engine_calls` 只在剖析器仅在主线程上记录引擎方法的运行时（例如 WASD Engine 从 `4.7.2-wasd.4` 起的构建）上列出引擎方法，且只列出该线程上的调用，因此在工作线程上运行的函数不列出任何引擎方法。
- **音频采集取 Master 总线的立体声混音** — 采集位于 Master 总线效果链的末尾，因此 Master 总线旁路其效果时得到的是静音，采集期间替换总线布局的游戏会在那里中断采集的音频；结果会说明这两种情况。在环绕声扬声器模式下，Master 总线的每个声道对都会写入采集，采集会把它们交错在一起，因此其音频不是立体声混音。
- **Web 运行不是浏览器** — `web: true` 的 `godot_run` 使用桌面 OpenGL 驱动渲染，其限制大于浏览器中的 WebGL，例如 uniform 缓冲区为 64 KB，而 Apple GPU 上的 Chrome 只允许 16 KB；它还以原生代码在多个线程上运行，因此不会显示浏览器单线程造成的卡顿；这些卡顿由 [Web 检查](#web-check)报告。
- **Web 检查需要桌面应用，且只看到启动阶段** — 只有桌面应用提供检查所用的浏览器，因此在其他环境中 `wasd_export_web` 和 `wasd_release_game` 会报告检查无法运行。检查在没有输入的情况下只观察游戏开头的 `webCheckSeconds`，因此会漏掉只有在玩家操作之后或后续关卡中才出现的问题；其离屏页面还要把每一帧从 GPU 复制回来，这会多花几毫秒，而浏览器标签页没有这部分开销。
- **导入只在同一宿主内相互等待** — 宿主逐个执行同一项目的导入步骤、检查和 Web 导出，并且在该项目的 `godot_script` 运行期间一个也不执行，但另一个宿主或 Godot 编辑器在此期间导入同一项目时，会同时写入其导入数据。
- **脚本运行共用其项目** — `godot_script` 的运行直接读取项目，因此写入项目或共用同一个 `user://` 文件夹（不带 `runs` 的调用和其他调用即如此）的运行可能互相覆盖文件；只有 `WASD_OUTPUT_DIR`，以及带 `runs` 时该运行自己的 `user://` 文件夹，专属于一次运行。
- **删除文件不会触发检查前的导入** — 检查在项目文件发生变化或新增后才导入，因此在下一次导入之前，预加载已删除资源（其导入副本仍在）的脚本会通过检查，而使用已删除脚本的 `class_name` 类的脚本虽然检查失败，但错误消息与游戏显示的不同。
- **游戏脚本逐个加载** — 在 `res://addons/` 之外，检查会先于游戏本会先加载的其他内容加载每个脚本，因此若某个脚本经由其使用的类遇到一个预加载的、带有该脚本本身的场景，它会被报告为不存在的资源，即使游戏先加载那个类、从不会遇到这个错误。
- **“游戏”标签页的输入排在 agent 的输入之后** — 游戏一次只执行一个输入序列，因此 agent 的序列（例如 `{ "wait": 30 }`）执行期间，来自“游戏”标签页的按键和点击要等该序列结束才送达游戏，最迟在其实际时间时限结束时。
- **在 Windows Desktop 上，游戏画面中的应用快捷键暂停** — 画面获得焦点期间，任何应用快捷键或菜单加速键都不会执行，直到按 Shift+Esc 或点击其他位置释放焦点。
- **“游戏”标签页从运行游戏的电脑粘贴** — 画面向游戏发送粘贴组合键，游戏读取运行它的电脑的剪贴板，因此在另一台电脑上使用的 Web 应用粘贴的是宿主的剪贴板，而不是自己的。
- **Web 构建中的粘贴按钮读到的是较早的文本** — 在 Web 构建中，`DisplayServer.clipboard_get()` 返回页面最近一次粘贴或写入的文本，或浏览器最近一次给出的文本，并向浏览器的 Clipboard API 请求更新的文本；更新的文本只会在之后的调用中送达游戏，此前浏览器会询问玩家或拒绝请求，在框架中即是如此。Ctrl+V 和浏览器的粘贴命令会直接送达文本框，没有这一延迟。
- **剪贴板脚本依循 Godot 4.8 的网页运行时** — 它依赖模板在画布和文本输入元素上的按键监听器以及窗口上的 `paste` 监听器；其他 Godot 版本的模板，或改动这些监听器的模板补丁，都需要重新检查该脚本。
- **按住 Shift 时按 Esc 会释放游戏画面** — 画面把按住 Shift 时按下的 Esc 视为 Shift+Esc，因此用 Shift 奔跑的游戏在玩家奔跑时收不到 Esc；指针锁定期间，Esc 在按键 100 毫秒后才送达游戏。
- **不支持 C# 脚本** — WASD Engine 的 LibGodot 构建时不含 .NET，因此 C# 脚本无法加载；运行会拒绝设置为 C# 且游戏使用了 C# 脚本的项目，插件也从不改用 .NET 版 Godot 编辑器。含有 C# 脚本但没有 C# 设置的项目仍会启动，其场景缺少无法加载的脚本；只从二进制场景或资源（`.scn`、`.res`）或 GDScript 代码（例如 `load("res://Player.cs")`）使用 C# 脚本的项目也是如此，因为拒绝检查不读取它们。
- **仅支持 Web、Windows、macOS、Android、iOS 与 Linux 服务器导出** — [`exportWeb`](#web-export)、[`exportDesktop`](#desktop-export)、[`exportMobile`](#mobile-export) 与 [`exportServer`](#server-export) 通过 WASD Engine 插件的工具导出网页版、64 位 x86 Windows 版、Mac 版、64 位 ARM Android 设备版、iPhone 与 iPad 版和 Linux x86_64 专用服务器；`godot_*` 工具不导出任何内容，Linux 桌面版与 ARM 版 Windows 导出需要同一版本的 Godot 编辑器及其导出模板，由 Agent 在 shell 中运行，桌面版构建也没有发布者签名。
- **Android 构建是 APK 文件** — 导出不经 Gradle 构建直接打包模板，因此不会生成 Google Play 对新应用要求的 Android App Bundle，也不包含 32 位或 x86 代码；它需要电脑上有 JDK 与 Android SDK，插件会查找它们，但从不安装。
- **iOS 构建是 Xcode 项目** — 导出可在任何电脑上写出项目，但应用只能在 Mac 上的 Xcode 中构建；Godot 4.8 的 iOS 模拟器库只适用于 Intel Mac，因此 Apple 芯片 Mac 只能在 iPhone 或 iPad 上运行应用，不能在模拟器中运行。
- **实例组共享 Host 的上限** — 一个实例组算作一个无窗口进程，其中的实例不是游戏运行，因此“游戏”标签页从不显示它们，运行上限也不计入它们；实例组改由 `maxInstances` 以及电脑的内存和处理器限制。
- **不检查配置的运行时的版本** — harness 与检查脚本继承 Godot 的 `Logger` 类、读取 `ScriptBacktrace` 帧，并按名称关闭 Godot 4.8 的 GDScript 警告；`runnerPath` 与 `libgodotPath` 指定的 LibGodot 构建若缺少这些类或其中某个警告名称，则无法启动运行或检查。
- **harness 会替换自定义主循环** — 运行通过 `--script` 传入 harness，因此 `application/run/main_loop_type` 指定了自有 `SceneTree` 或 `MainLoop` 类的项目会改由 harness 运行。
- **每个引擎用的都是带 Godot 的名称** — `ctx.godot`、`godot` Remote 及其错误代码、帧路由，以及 `GodotRun` 等运行类型，也用于[其他引擎](#other-engines)的游戏。
- **“游戏”标签页可能显示过时的运行时状态** — 标签页在开始跟随某个 Session 时以及安装之后解析运行时，因此标签页打开期间手动添加或删除的运行时目录，要等标签页再次跟随某个 Session 后才会反映出来，例如刷新页面后。
- **录制需要带 WebCodecs 的 WASD Engine 窗口** — `godot_record` 在已连接的 Desktop 或 Web 窗口中编码，因此没有窗口连接时，或在没有 WebCodecs `VideoEncoder` 的浏览器中，它会失败。录制不含音频；游戏慢于其 `fps` 时，实时录制会跳过帧，`--fixed-fps` 可保留每一帧。
- **视图只在运行中的游戏内绘制 3D** — `godot_view` 需要运行中的游戏和 3D 世界；绘制 `asset` 时使用项目对它的导入，因此文件改动后尚未重新导入的项目会绘制旧的导入结果；它还会运行资源场景的脚本，这些脚本可能依赖游戏的其余部分。`isolate` 在视图的若干帧期间给节点的几何体和所有灯光加上渲染层 20，因此使用第 20 层或在此期间读取层的游戏会看到这一变化。
- **游戏运行期间窗口无法变大** — macOS 嵌入式显示服务器拒绝游戏发起的窗口缩放，因此更大的窗口需要用 `godot_run` 并指定 `width` 和 `height`；`godot_view` 无需更大的窗口即可以任意尺寸绘制。
- **点击只查找游戏窗口中的 Control** — `godot_play` 的 `click` 查找根视口中以及 Godot 嵌入游戏窗口的对话框和弹出窗口中带文本的可见 Control，因此自行绘制按钮或在 SubViewport 中显示界面的游戏需要使用带窗口坐标的 `events`，而 Godot 未嵌入的对话框会打开自己的窗口，工具发送的事件到达不了那里，需要使用 `code`；文本相同的控件中，它点击树顺序中的最后一个，结果会写明它点击的节点。
- **没有返回值的原生调用会结束表达式** — 作为单个表达式编译的 `godot_eval` 代码在第一次调用 GDScript 于运行时才解析、没有返回值的原生方法时停止（该调用本身仍会执行），并回答它什么也没有返回；在更大的表达式中，例如由这类调用组成的数组，其余部分不会运行。写成语句、每行一个调用时，每个调用都会运行。
- **重启依据文件时间** — `godot_play` 在 Godot 导入所读取的文件于游戏进程启动之后有改动时重启游戏，因此保留文件时间的改动，或游戏在运行时读取的隐藏文件夹中的改动，不会使它重启，Markdown 文件也从不会；`restart: true` 则总会重启。
- **截图需要支持图像的路由** — 在不支持图像输入或没有附件存储的模型路由上，不带 `path` 或 `save` 的 `godot_screenshot` 和 `godot_view` 以及 `screenshot` 选项会失败，agent 在那里无法看到游戏；`godot_input` 和 `godot_wait` 会在执行操作之前失败。带 `path` 或 `save` 时，这两个工具保存图像并在结果中省略它，因此 agent 无需看到图像，也能把文件交给接受图像文件的工具；`godot_record` 在这种路由上保存视频，但不附帧拼图；`godot_play` 返回不含截图的文本，只拍摄 `save` 要保存的截图。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>

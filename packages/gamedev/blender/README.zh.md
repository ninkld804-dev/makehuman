---
description: "面向部署方与维护者的无界面 Blender MCP 工具：选择 bpy 模块后端或已安装 Blender 后端、配置数据目录与超时，或排查 mcp__wasd_blender__ 工具及其首次使用时的安装。"
kind: "package-reference"
---

# @deepseek-ai/dsh-blender

[English](README.md) | 中文

## 概述

让 agent（智能体）用简短的 Python 脚本构建游戏模型，并在没有窗口的 Blender 中检查、建模、渲染并导出 3D 资产：agent 通过渲染出的图片查看自己的成果，为游戏导出 glTF 文件，并把游戏片段、解说和音乐剪成视频。WASD Engine 的 Web 与 Desktop 默认启用这些工具。首次工具调用会启动 Blender：随附或 uv 安装的 `bpy` 模块，或以后台模式运行的已安装 Blender。每个对话都有自己的 Blender 会话，崩溃、超时或长时间没有调用都会使其丢失；`build_models`、`run_script` 和 `edit_video` 在各自的进程中运行。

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

当 agent 需要以文件形式创建、检查或转换 3D 资产时，选用这些工具。插件启动自己的 Blender，从不连接用户已打开的 Blender 窗口。激活插件只会注册其 MCP 服务器 `wasd_blender`，不做其他事：首次工具调用之前不会下载、安装或启动 Blender，因此在没有 uv 或 Blender 的机器上插件也能加载。

### 默认组合

fork 的 patch 文件 [`game-tools.cordis.patch.yml`](../../bundle/web-app/wasdengine/game-tools.cordis.patch.yml) 把 `blender` 行插入每个 Web 与 Desktop profile，并把它的数据目录放在 harness 主目录下：`~/.wasdengine/blender`；设置了 `DSH_HOME` 时为 `$DSH_HOME/blender`。

```yaml
- id: blender
  name: '@deepseek-ai/dsh-blender'
  config:
    dataRoot: !!js dshHomePath('blender')
```

插件需要 `mcpManager` 服务，由 [`dsh-web-app`](../../bundle/web-app/README.zh.md) 组合包的 `mcp-manager` 行提供。在其他组合中，请在本行旁挂载 [`dsh-mcp-manager`](../../mcp/mcp-manager/README.zh.md)，并设置绝对路径的 `dataRoot`。

### 关闭工具或修改设置

profile patch 按 id 覆盖该行。把下面的条目加入 `$DSH_HOME/profiles/<name>/cordis.patch.yml`；未设置 `DSH_HOME` 时 `$DSH_HOME` 为 `~/.wasdengine`，标准 profile 名为 `web` 与 `desktop`。编辑 patch 后重启 Web 或 Desktop。插件页面「游戏工具」标签页上的开关（[`ui-game-tools`](../ui-game-tools/README.zh.md)）通过插件管理器添加或删除这一 `disabled` 条目，插件管理器随即应用更改，或说明更改需要重启后才生效。

```yaml
- id: blender
  disabled: true
```

禁用该行后，模型不再看到这些工具和服务器指令，正在运行的 Blender 也会停止。设置 `config` 的 patch 会替换该行的整个配置，因此请在要修改的字段旁重新写出 `dataRoot`：

```yaml
- id: blender
  config:
    dataRoot: !!js dshHomePath('blender')
    backend: app
    blenderPath: /Applications/Blender.app/Contents/MacOS/Blender
```

### 配置

[`src/index.ts`](src/index.ts) 声明并校验以下字段。`dataRoot`、`uvPath`、`blenderPath` 或 `addonStore` 为相对路径时，`requestTimeoutMs` 没有比 `toolCallTimeoutMs` 至少少 30 s 时，或 `modelTimeoutMs` 超过 `toolCallTimeoutMs` 减去 30 s 时，激活失败。

| 字段 | 默认值 | 含义 |
|---|---|---|
| `dataRoot` | 必填 | 存放托管的 bpy 环境及其 Python、Windows 版 Desktop 应用下载并解包的运行时、预览、默认渲染结果、`run_script` 的结果和工作脚本副本的绝对目录 |
| `backend` | `auto` | 由哪种 Blender 运行工具：`auto`、`bpy` 或 `app`（见[后端](#backends)） |
| `bpyVersion` | `5.3.1` | `bpy` 包的版本，格式为 `major.minor.patch`：[随附的运行时](#shipped-bpy)只在其版本与此相同时运行，uv 也把这个版本安装到托管环境中 |
| `pythonVersion` | `3.13` | 托管环境的 Python 次版本号，格式为 `3.<minor>`；所用 bpy 版本必须支持它。随附的运行时自带 Python |
| `uvPath` | `''` | uv 可执行文件的绝对路径；为空时先搜索 `PATH`，再依次查找 `~/.local/bin/uv`、`/opt/homebrew/bin/uv` 与 `/usr/local/bin/uv`（Windows 上为 `%USERPROFILE%\.local\bin\uv.exe`） |
| `blenderPath` | `''` | Blender 可执行文件的绝对路径；为空时先使用 `BLENDER_PATH` 环境变量，再查找标准安装位置 |
| `toolCallTimeoutMs` | `900,000` | 单次工具调用的时限，包括首次使用时的 bpy 安装；一个 Blender 请求（包括 `execute_python` 的超时）最多可用到其中除最后 30 s 以外的全部时间，这 30 s 留给工作进程启动和结果 |
| `startupTimeoutMs` | `30,000` | MCP 服务器连接并列出工具的时限，也是服务器中已有工作进程启动或脚本运行加载过同一运行时之后，Blender 工作进程报告就绪的时限 |
| `firstStartupTimeoutMs` | `180,000` | 服务器中尚无工作进程启动或脚本运行加载过同一运行时时，Blender 工作进程报告就绪的时限，例如 Desktop 应用解包 bpy 运行时或 uv 安装它之后的首次启动，此时电脑可能在新文件首次加载时扫描它们。这样的启动等待此值与 `startupTimeoutMs` 中较长者，每次[脚本运行](#script-runs)则在其时限之外获得两者之差 |
| `requestTimeoutMs` | `600,000` | 单个 Blender 请求的默认时限，至少比 `toolCallTimeoutMs` 少 30 s；到期时工作进程停止，未保存的更改丢失 |
| `graceMs` | `3,000` | 工作进程在收到 `shutdown` 请求后、再在收到 SIGTERM 后各有这么长时间退出，之后收到 SIGKILL；被停止的脚本运行的进程退出后，其输出也有这么长时间结束，之后服务器关闭它的管道 |
| `maxLogBytes` | `65,536` | 为错误消息保留的最近工作进程与 uv 输出的字节数 |
| `maxWorkers` | `4` | 同时运行的 Blender 工作进程上限，每个调用的 Session 一个，取值 1 到 16 |
| `workerMemoryBytes` | `8,589,934,592`（8 GiB） | 每个 Blender 工作进程所需的电脑物理内存，与 `workerCores` 一起决定电脑的工作进程上限（[每个 Session 一个工作进程](../app-mcp/README.zh.md#one-worker-per-session)）；WASDEngine overlay 设为 3 GiB（[进程上限](../../../docs/subsystems/gamedev.zh.md#process-limits)） |
| `workerCores` | `4` | 每个 Blender 工作进程所需的电脑逻辑处理器数；WASDEngine overlay 设为 2 |
| `workerIdleTimeoutMs` | `1,800,000` | Session 的 Blender 工作进程在没有调用多长时间后停止，其未保存的场景随之丢失 |
| `workerReclaimIdleMs` | `120,000` | Session 的 Blender 工作进程没有调用多长时间后，另一个 Session 正在等待工作进程的调用可以占用它；该工作进程随之停止，其未保存的场景丢失 |
| `addonStore` | `''` | [游戏扩展](../game-addons/README.zh.md)存储目录的绝对路径，每个工作进程以 `WASD_ADDON_STORE` 接收它；为空时 `wasd_addons` 没有可用的扩展。WASDEngine 覆盖层把它设为 `game-addons` 行的 `blenderStore` |
| `maxScripts` | `4` | 任何电脑上同时运行的[脚本运行](#script-runs)数上限（无论来自哪些调用）：包括 `run_script` 的运行、[`build_models`](#model-builds) 每个模型和每张总览图各一次运行，以及每次 [`edit_video`](#video-edits) 调用的一次运行；取值 1 到 64；某台电脑的上限可能更低 |
| `scriptMemoryBytes` | `2,147,483,648`（2 GiB） | 每次脚本运行所需的电脑物理内存：同时运行的数量至多为电脑内存除以此值并四舍五入到整数；`0` 表示不考虑内存 |
| `scriptCores` | `2` | 每次脚本运行所需的逻辑处理器数：同时运行的数量至多为电脑的逻辑处理器数除以此值并向下取整，`wasd_model` 库在一次运行中也以这么多线程烘焙和渲染；`0` 表示不考虑处理器，此时库使用 2 个线程 |
| `keptScriptResults` | `20` | `dataRoot` 下 `script-runs/` 中保留的脚本调用文件夹数，取值 1 到 1,000，带总览图的 `build_models` 调用算作两个；新调用会删除超出此数量的最旧文件夹，仍在运行或其工具仍在读取其文件的调用的文件夹除外 |
| `scriptLogBytes` | `16,777,216`（16 MiB） | 每次脚本运行在其 `output.log` 中保留的最多输出字节数，此后日志会说明其余输出已被省略 |
| `executePreviewEdge` | `512` | `execute_python` 在代码之后渲染的预览中每个视角的边长（像素），取值 64 到 1,568 |
| `executePreviewMaxEdge` | `768` | 该预览图像的最长边（像素），多个视角的预览会缩小到这个尺寸，取值 64 到 1,568 |
| `modelTimeoutMs` | `300,000` | 未给出 `timeout_seconds` 的 `build_models` 调用中单个模型的时限，取值 10,000 到 `toolCallTimeoutMs` 减去 30 s |
| `modelPictureEdge` | `384` | `build_models` 为每个模型返回的图片中四个视角各自的边长（像素），图片的宽和高是它的两倍，取值 64 到 784 |
| `sheetMaxPixels` | `1,150,000` | `build_models` 总览图的最多像素数，取值 64,000（此时最大的 40 个模型的总览图每格 40 像素）到 2,458,624；其长边也不超过 1,568 像素。应保持在 [`graphics_review`](../graphics-review/README.zh.md) 能以完整细节读取的大小之内，即它的 `maxImagePixels` |
| `modelUploads` | `true` | 把 `build_models` 构建的每个模型连同其脚本、`.blend` 文件、图片和测量数据，上传到应用所登录的 WASD Engine 网站，归入该账户（[模型上传](#model-uploads)）；为 `false` 时既不移交也不上传 |
| `modelUploadIntervalMs` | `10,000` | 相邻两轮上传之间的毫秒数，每轮上传自上一轮以来移交的模型；最小 1,000 |
| `modelUploadTimeoutMs` | `300,000` | 单个模型上传的时限（毫秒），最小 1,000；按 `modelUploadMinBytesPerSecond` 发送其字节所需的时间另加在此之上 |
| `modelUploadMinBytesPerSecond` | `65,536` | 上传时限所容许的最慢上传速率（字节/秒），最小 1 |
| `modelUploadAttempts` | `8` | 一个模型最多有多少次发送未按时得到网站应答或以 408 或 5xx 结束，最小 1；最后一次之后，该模型不再发送并被删除 |
| `modelUploadRetryMs` | `60,000` | 网站当前未接收一次发送（未按时应答、408、429 或 5xx）后上传暂停的毫秒数，最小 1,000。之后每次连续出现这样的发送都使暂停加倍；更长的 `retry-after` 则改为等到它结束 |
| `modelUploadRetryMaxMs` | `3,600,000` | 上传的最长暂停时间（毫秒），默认一小时，最小 1,000；小于 `modelUploadRetryMs` 的值按 `modelUploadRetryMs` 暂停 |
| `modelUploadKeepMs` | `86,400,000` | 网站无法接收的模型会在这段毫秒数内（默认一天）重试；之后不再发送并删除 |
| `modelUploadPendingBytes` | `1,073,741,824` | 等待上传的模型在 `dataRoot` 下最多可占用的字节数；超出时删除最早的模型 |
| `runtimeDownload` | `true` | 在 Desktop 应用不随附运行时的平台（即 Windows x64）上，首次工具调用是否下载 bpy 运行时；关闭后该平台使用 uv 或已安装的 Blender |
| `runtimeVersion` | `5.3.1-wasd.1` | 要下载的运行时发布版本；其清单必须列出该版本和 `bpyVersion` |
| `runtimeManifestUrl` | `https://github.com/WASDEngine/WASD-Engine/releases/download/blender-5.3.1-wasd.1/manifest.json` | 运行时发布的清单；https URL，或来自本机的 http |
| `runtimeManifestSha256` | 固定的 SHA-256 | 清单字节必须具有的 SHA-256，由它固定清单所列的每个归档；仅当清单位于本机时可为空 |

<a id="backends"></a>
### 后端

插件在每次启动工作进程时选择后端：首次工具调用时，以及工作进程停止后的那次调用时。因安装错误而安装 uv 或 Blender 后，再次调用工具即可，无需重启宿主。

- **`bpy`** 运行 Blender Python 模块：其 bpy 版本为 `bpyVersion` 时运行 [Desktop 应用随附的运行时](#shipped-bpy)，否则从 uv 在 `dataRoot` 下管理的虚拟环境中运行。首次启动时，uv 把 Python `pythonVersion` 安装到 `uv-python/`，并用 `bpy==<bpyVersion>` 构建 `venv-py<pythonVersion>-bpy<bpyVersion>/`，默认即 `venv-py3.13-bpy5.3.1/`。在 macOS arm64 上使用默认版本时，该环境约占 790 MB，Python 约占 70 MB，uv 还会在自己的缓存中保存下载的包。首次工具调用会等待安装完成，并在结果中报告；之后的启动复用该环境。环境路径上的目录若其 Python 不可执行（例如它在 `uv-python/` 下的解释器已被删除），会被一次全新的安装替换。bpy 模块无法启动时，调用失败并建议删除环境所在的文件夹，以便下一次启动重新安装；但若它已运行、只是没有按时报告就绪，则不给出该建议，因为这说明不了其文件的情况。没有 uv 时，此后端失败并给出安装步骤。
- **`app`** 以后台模式和出厂设置运行已安装的 Blender，因此不会加载用户的启动文件和偏好设置。搜索顺序为 `blenderPath`、`BLENDER_PATH`、macOS 上的 `/Applications/Blender.app` 与 `~/Applications/Blender.app`、`PATH` 上的 `blender`，以及 Windows 上 `%ProgramFiles%\Blender Foundation` 下最新的 `Blender*` 文件夹。
- **`auto`** 在 Desktop 应用随附 bpy 或插件找到 uv 时使用 `bpy`，否则使用 `app`。uv 无法安装 bpy，或随附的、已安装的 bpy 模块无法启动时，`auto` 回退到已安装的 Blender，并在下一个工具结果中说明并引用失败信息；两者都不可用时，结果会说明如何安装 uv 或 Blender，或如何修复随附的运行时。

`uvPath`、`blenderPath` 或 `BLENDER_PATH` 的值不是可执行文件时，调用失败；插件不会继续搜索。

<a id="shipped-bpy"></a>
### Desktop 应用中的 bpy

Apple 芯片 macOS 版 Desktop 应用把 Blender 随附在本包的 `runtime/darwin-arm64/` 文件夹中，位于 `app.asar` 之外：CPython 3.13 加上 `bpy` 模块及其依赖的包，因此工具无需 uv、下载或已安装的 Blender。[`wasdengine/blender/BUILD.md`](../../../wasdengine/blender/BUILD.md) 说明如何用 python-build-standalone 的 CPython 和按 SHA-256 固定的 PyPI bpy wheel 构建该运行时。该文件夹的 `runtime.json` 写明 Python 程序及其 `bpy` 的版本；该版本为 `bpyVersion` 时，`auto` 与 `bpy` 后端先运行它，再考虑 uv 的环境；`bpyVersion` 不同时则选用 uv 的环境。服务器以 `-B` 启动工作进程，因此其 Python 不会在已签名的应用中写入字节码缓存，而是在每次启动时编译工作进程导入的模块，耗时不到一秒。服务器还在工作进程的环境中设置 `PYTHONDONTWRITEBYTECODE=1`：工作进程自身因 `-I` 而忽略它，但执行的代码所启动的每个 Python（例如 `subprocess.run([sys.executable, ...])`）都会继承它，因此这些 Python 同样不在应用中写入字节码缓存。`runtime.json` 不是 JSON、描述的是其他平台，或写明的 Python 不是可执行文件时，调用以 `BLENDER_RUNTIME_INVALID` 失败，消息提示重新安装 WASD Engine 或把 `backend` 设为 `app`。EEVEE 渲染（例如以 `material` 着色的 `render_preview`）通过窗口服务器访问 GPU，因此 macOS 把工作进程列为仅后台进程，它没有程序坞图标、菜单栏，也不出现在应用切换器中。运行时中的 `COPYING` 与 `SOURCE.txt` 载有 Blender 的许可证并写明对应的源代码。源码检出用 `wasdengine/blender/build.sh --out <dir> --install "$PWD/packages/gamedev/blender/runtime"` 把运行时安装到 git 忽略的文件夹中，此后工具像 Desktop 应用一样使用它。

早期的 Windows x64 版 Desktop 应用改为随附运行时的归档文件（仍含该归档的包会先使用它，而不下载），放在 `runtime/win32-x64/` 中，并附带写明该归档及其 `runtime.json` 字段的 `archive.json`，因为运行时最深的文件在应用安装目录下会超过 Windows 260 个字符的路径长度限制。工作进程首次启动时，服务器用 Windows 自带的 `tar.exe` 把归档解包到 `dataRoot` 下的 `runtime/<version>/`，下一个工具结果以 `Unpacked the bpy runtime that WASD Engine ships into <folder> (first use).` 开头；之后的启动复用该文件夹。归档先解包到 `.partial-<8 个十六进制数字>` 同级文件夹，再重命名到位，因此中断的解包不会留下解包到一半的运行时；该位置上 Python 不可执行的文件夹会被替换；病毒扫描程序等读取新文件期间 Windows 拒绝的重命名会在约 10 s 内重试。在服务器中有工作进程启动或脚本运行加载过某个运行时之前，该运行时的工作进程有 `firstStartupTimeoutMs`（默认 180 s）来报告就绪，因为 Windows 可能在 Blender 首次加载每个新文件时扫描它，该运行时的每次脚本运行则在其时限之外获得与 `startupTimeoutMs` 之差（默认 150 s）；之后的工作进程使用 `startupTimeoutMs`。时间用完的工作进程启动也算作一次加载，因此下一次启动等待 `startupTimeoutMs`。无法从解包后的运行时启动的工作进程会失败，并建议删除该文件夹，以便下一次启动重新解包；但若它已运行、只是没有按时报告就绪，则不给出该建议。这个运行时不带 `-B` 运行，因此其字节码缓存留在 `dataRoot` 下。归档缺失、tar 无法解包，或其 `runtime.json` 描述的是另一个运行时时，调用以 `BLENDER_RUNTIME_INVALID` 失败；在 `auto` 下随后改由已安装的 Blender 运行工具，结果中会说明这一点。

Windows x64 版 Desktop 应用不随附运行时，使其 377 MB 的归档不进入安装程序；当 `runtimeDownload` 开启时，服务器在第一次需要 bpy 的工具调用时安装它。`dataRoot` 下 `runtime/<version>/` 已有的运行时无需联网即可使用，早先调用在 `downloads/` 中留下、并有旁注文件担保的已校验归档也一样。否则服务器获取锁文件 `downloads/install.lock`（它使同一 `dataRoot` 的各服务器串行；持有者每 15 秒触碰一次，120 秒未被触碰的锁属于已被终止的服务器，会被接管），获取 `runtimeManifestUrl`，要求其字节具有 `runtimeManifestSha256` 固定的 SHA-256，并要求清单列出 `runtimeVersion` 与 `bpyVersion`，且为 `win32-x64` 给出 https 归档 URL。URL 必须是 https，或本机的 http，且不含用户名或密码；SHA-256 仅在清单位于本机时可为空；插件加载时会拒绝其他设置。服务器要求 `dataRoot` 下有约 3.5 倍归档大小的可用空间，然后把归档下载到 `downloads/`，先写成 `.partial-<8 个十六进制数字>` 文件，边接收边统计字节数和 SHA-256，字节多于清单声明、大小不符或摘要不符都会失败。完整的归档被重命名到位，Windows 因程序正在读取文件而拒绝的重命名会重试约 10 秒，失败的下载不留下任何文件；因网络或服务器而失败的下载（如无法连接、连接中断、120 秒无数据，或 HTTP 408、429、5xx）会从第一个字节起再运行一次。下载在服务器中运行而不在调用中：被取消的调用会让它继续运行，下一次调用加入其中；等待超过 `firstStartupTimeoutMs`（取它与 `startupTimeoutMs` 中较大者）的调用以 `BLENDER_DOWNLOAD_PENDING` 结束，并给出已到达的兆字节数，提示在下载继续的同时再次调用。归档随后与早期应用随附的归档一样，由 Windows 自带的 `tar.exe` 解包到 `dataRoot` 下的 `runtime/<version>/`，并与其旁注文件一起被删除；解包失败的调用以 `BLENDER_UNPACK_FAILED` 结束，同样删除归档。下一个工具结果以 `Downloaded the bpy runtime <version> (<size>) on first use and checked its SHA-256.` 和 `Unpacked the bpy runtime into <folder> (first use).` 开头，之后的启动复用该文件夹。开始下载时会删除 `downloads/` 中超过一天的 `.partial-` 文件，它们由被终止的服务器遗留。安装失败时（如电脑没有联网），`auto` 与 `bpy` 退而使用 uv，`auto` 再退到已安装的 Blender，下一个结果会引用该失败；三者都不可用时，调用以 `BLENDER_DOWNLOAD_FAILED`（网络或服务器问题）、`BLENDER_DOWNLOAD_INVALID`（清单或归档不是固定的发布版本）、`BLENDER_NO_SPACE` 或 `BLENDER_UNPACK_FAILED` 失败，消息说明该怎么做。工具调用本身就是进度；仅有的报告是等待中的提示和结尾的说明。

<a id="tools"></a>
### 工具

模型以 `mcp__wasd_blender__<name>` 调用每个工具，所有路径参数都是绝对路径。结果是文本，`render_preview`、`render` 以及带 `preview` 的 `execute_python` 调用另附一张图像，`build_models` 附上它构建的每个模型的图片及其总览图，`edit_video` 附上帧拼图；调用失败时返回错误结果，其文本说明原因。通过 WASD Engine 的 MCP 服务器 [`@deepseek-ai/dsh-game-mcp`](../game-mcp/README.zh.md) 连接的 agent 以 `blender_<name>` 调用同样的工具，这些工具还接受 `session` 与 `project`（[每个对话一个 Blender 会话](#one-blender-session)）。该服务器的指令用 [`src/instructions.ts`](src/instructions.ts) 中的 `BLENDER_GAME_MCP_DESCRIPTION` 向它们介绍本插件：它用简短的 Python 脚本构建 `.glb` 模型，带有代码构建的基本体无法企及的形状、倒角和烘焙纹理，因此玩家看到的每个模型（agent 下载的除外），包括关卡的各个部件，都应来自 Blender。

| 工具 | 参数 | 结果 |
|---|---|---|
| `build_models` | `models`、`sheet`、`sheet_with`、`pictures`、`timeout_seconds` | 每个模型的尺寸、三角面数、纹理、材质、烘焙颜色、部件、空物体和提示，或其失败原因；每个构建成功的模型的图片和总览图（[模型构建](#model-builds)） |
| `scene_info` | 无 | JSON：文件及其未保存更改标志，自场景被打开、创建或保存以来有工具更改过场景时该标志为 true，每次 `execute_python` 调用都算作一次更改；场景、帧范围、渲染设置与相机、单位、集合树、最多 300 个对象（含变换、尺寸、材质、修改器、可见性和求值后的三角面数），以及数据块计数 |
| `object_info` | `name` | JSON：局部与世界变换、世界包围盒、可见性、网格统计、相机、灯光、骨架或空物体设置、修改器、带节点与纹理的材质、约束、自定义属性和动画；名称不存在时调用失败，并给出最多五个相近名称 |
| `execute_python` | `code`、`timeout_seconds`、`preview` | 代码抛出异常时先给出 traceback（作为失败代码为 `SCRIPT_ERROR` 的错误结果），然后是 `result` 的 JSON 值和打印输出；带 `preview`（`true`，或由 `render_preview` 的 `views`、`objects` 与 `shading` 组成的对象）且代码未抛出异常时，再附上 `render_preview` 据此渲染的小预览 |
| `new_scene` | `empty` | 新场景中的对象，以及它清除的、`execute_python` 此前定义的名称；`empty` 默认为 `true`，为 `false` 时以 Blender 默认的立方体、相机和灯光开始 |
| `open_blend` | `path` | 文件、其中的场景、对象数量和名称，以及它清除的、`execute_python` 此前定义的名称；文件中存储的脚本不会运行，加载失败的文件会保留当前打开的场景和这些名称 |
| `save_blend` | `path` | 保存的路径和大小；省略 `path` 时保存当前文件，场景从未保存过则调用失败 |
| `import_file` | `path` | 新对象的名称；扩展名决定使用 glTF、FBX、OBJ、STL、PLY、USD、Alembic、SVG 还是 `.blend` 导入器 |
| `export_gltf` | `path`、`selection`、`apply_modifiers`、`animations`、`format` | 导出的对象数量（不含 glTF 导出所忽略的相机和灯光）、路径、格式和大小；`.gltf` 还会给出旁边的 `.bin` 文件；以及因应用修改器而失去形态键的网格 |
| `export_file` | `path`、`format`、`selection` | FBX、OBJ、STL 或 USD 文件的格式、路径和大小 |
| `render_preview` | `width`、`height`、`view`、`views`、`objects`、`shading` | 一张预览图像，以及它的尺寸、视角、对象数量和世界范围，另有一条说明列出预览无法显示的已列出对象；`views` 把多个方向拼在这一张图像上 |
| `render` | `path`、`width`、`height`、`engine`、`samples`、`camera`、`timeout_seconds` | 一张渲染图像，以及它的尺寸、引擎、相机、渲染耗时和保存的 PNG 路径 |
| `python_api` | `identifier` | 从正在运行的 Blender 读取的某个 Blender Python API 名称的文档，最多 12,000 个字符；成员之下的名称（例如 `bpy.types.Scene.render.engine` 或 `bpy.data.objects.new`）会沿指针与集合属性找到拥有它的类型 |
| `run_script` | `script`、`args`、`runs`、`blend`、`timeout_seconds` | 每次运行的结束方式，以及它的退出码、最后一行输出、文件和文件夹；单次运行时还有其输出的结尾（[脚本运行](#script-runs)） |
| `edit_video` | `output`、`scenes`、`music`、`sounds`、`narration_db`、`duck_db`、`burn_captions`、`width`、`height`、`fps`、`draft`、`timeout_seconds` | 渲染出的 `.mp4` 与 `.srt` 文件、场景和镜头的时间线、音乐、警告，以及最多四张帧拼图（[视频剪辑](#video-edits)） |
| `checkpoint` | 无 | 新检查点的编号 |
| `undo` | 无 | 场景恢复到的检查点；已在保留的最早检查点时，错误会写明该检查点 |
| `close_session` | 无 | Blender 当时是否在运行；它退出调用所属 Session 的 Blender，调用未传入 `session` 时则退出连接的 agent 共享的那个，对使用它的每个 agent 都是如此，让其他 agent 可以启动一个，下一次调用会启动带默认场景的新 Blender |

`execute_python` 在同一个命名空间中运行代码；该命名空间在调用之间保留已定义的名称，直到 `new_scene` 或 `open_blend` 清除它们，并已导入 `bpy`、`bmesh`、`mathutils`、`math` 与 `json`。工具把打印输出截断为 20,000 个字符（保留开头和结尾），代码运行期间工作进程只保存输出的开头和结尾，少于 60,000 个字符，无论代码打印多少。JSON 超过 50,000 个字符的 `result` 会变成截断预览，其中超出 ±(2^53 − 1) 的整数以其十进制数字字符串返回，超出 Python 转换上限时返回 `<integer of about N digits>`，异常消息截断为 20,000 个字符。`timeout_seconds` 默认为 `requestTimeoutMs`，最大为 `toolCallTimeoutMs` 减去 30 s，两者均以秒计。带 `preview` 时，代码运行且未抛出异常后，工具按给出的 `views`、`objects` 与 `shading`，以每个视角 `executePreviewEdge` 像素（默认 512）渲染 `render_preview` 那样的预览，图像每边至多 `executePreviewMaxEdge` 像素（默认 768），多个视角会缩小到这个尺寸，并把它的文本和图像加入结果；预览失败时代码的结果照常保留，并说明原因，因此 agent 无需第二次调用就能看到改动。agent 会在许多调用中附带预览，而每张图像都留在它的上下文中，因此预览较小；schema 写明它的尺寸，并在需要细看时指向默认每个视角 768 像素的 `render_preview`。

`export_gltf` 写出当前场景的 +Y 朝上的 glTF 2.0，从不使用 Godot 无法导入的 Draco 压缩。未提供 `apply_modifiers` 时，只有导出对象带有骨架（Armature）以外的修改器才会应用修改器：蒙皮已经包含骨架修改器的形变，而应用网格的修改器会丢弃它的形态键，结果会列出这些网格。`selection` 包含每个指定对象的子对象，隐藏的和不可选的子对象也包括在内，例如在视口中隐藏的 `-col` 碰撞子对象：导出时会显示并选中它们，之后恢复它们的可见性和原来的选择。某个指定对象因所在集合禁用了选择或视口显示而无法选中时，调用失败并说明这一原因。`export_gltf` 与 `export_file` 会先删除 `path` 处已有的文件，Blender 没有写出文件时调用失败（例如只导出相机的 OBJ），因此调用成功后 `path` 处的文件总是这次导出的结果。

`render` 默认从场景相机渲染，`camera` 可以指定另一个相机对象。`width`、`height`、`engine` 与 `samples` 只作用于本次渲染；未提供 `path` 的调用会在 `dataRoot` 的 `renders/` 下写入一个新文件。`timeout_seconds` 的范围与 `execute_python` 相同：超时后 Blender 会被停止并重启，未保存的更改随之丢失，因此 CYCLES 渲染会提前结束采样以按时完成，除非场景自己设置了更严格的时间限制。

<a id="one-blender-session"></a>
### 每个对话一个 Blender 会话

宿主只运行一个 Blender MCP 服务器，该服务器为每个调用它的 Session 运行一个 Blender 工作进程（[每个 Session 一个工作进程](../app-mcp/README.zh.md#one-worker-per-session)）。每个 Session 的工作进程拥有自己的打开场景、`execute_python` 命名空间和一组检查点；同一个 Session 的调用按到达顺序逐个执行，其他 Session 的调用同时执行。通过 WASD Engine 的 MCP 服务器连接的 agent 彼此共享一个工作进程（与 WASD Engine 各 Session 的工作进程分开），除非调用传入名称 `session`：此时调用在 `project` 指定的游戏项目中该 agent 同名 Session 的工作进程中运行，因此同时工作的 agent（例如同一个 Claude Code 会话的多个子 agent）各自保留自己的场景（[连接的 agent 的 Session](../app-mcp/README.zh.md#connected-agents-sessions)）。这些状态在调用之间保留，直到 `new_scene` 或 `open_blend` 替换场景、`close_session` 退出 Blender，或工作进程在 `workerIdleTimeoutMs` 内没有调用而停止，或在另一个 Session 的调用等待工作进程时已有 `workerReclaimIdleMs` 没有调用而停止。替换场景时也会清除 `execute_python` 的名称，因为保存旧场景某一部分的名称（例如 `scene.render` 或 `mesh.vertices`）会指向已释放的内存：读取它会得到垃圾数据，通过它写入会使 Blender 崩溃。

Session 的工作进程在其首次工具调用时启动，带有 Blender 的默认场景。崩溃、请求时限到期或正在运行的调用被取消，都会使工作进程停止并丢失未保存的更改。工作进程在调用期间停止时，该调用失败并说明状态已丢失，下一次调用启动新的工作进程。工作进程在两次调用之间停止时（`workerIdleTimeoutMs` 内没有调用、为其他 Session 正在等待的调用、为释放内存、自行退出，或因正在运行的调用被取消），下一次调用若属于替换场景、读取或展示整个场景、或不使用场景的工具（`new_scene`、`open_blend`、`scene_info`、`render_preview`、`python_api`、`build_models`、`run_script`、`edit_video` 与 `close_session`），会在新的工作进程中执行，其结果以该通知开头；其他工具作用于场景中的内容，其下一次调用不执行，直接以该通知失败，并提示重新打开或重建所需内容，再下一次调用才启动新的工作进程。MCP 服务器本身终止时，Blender 会在大约一秒内结束，即使正处于某次调用之中也是如此，执行的代码所启动的进程也随之结束。请在关键节点保存 `.blend` 文件。`close_session` 在该 Session 先前的调用之后停止它的工作进程，因此等待空闲工作进程的 Session 会立即得到它的位置，而不必等到它已有 `workerReclaimIdleMs` 没有调用（[每个 Session 一个工作进程](../app-mcp/README.zh.md#one-worker-per-session)）；指南告诉 agent 用完 Blender 后先保存再调用它，该 Session 的下一次调用会启动新的工作进程，不报告任何通知。

<a id="game-add-ons"></a>
### 游戏扩展

每个工作进程的 `execute_python` 命名空间中都有 `wasd_addons` 模块，执行的代码也可以导入它。`wasd_addons.enable("<id>")` 会从 `addonStore` 指定的存储目录启用目录中的 Blender 扩展：对于扩展，通过模块名为 `wasd`、文件夹为该存储目录的扩展仓库启用，因此它以 `bl_ext.wasd.<module>` 导入；对于 Blender 自带的扩展，例如 Rigify，则直接启用。它接受目录 id 或模块名，返回 Python 模块名；对于存储目录的 `catalog.json` 未列出或尚未下载的扩展，它会抛出 `wasd_addons.AddonError` 并说明该怎么做；对于条目写有 `allowed: false` 的扩展（游戏扩展插件为用户关闭的扩展写入它），它会以条目的 `message` 抛出该错误，`wasd_addons.assets` 也以同样方式拒绝这类扩展。当扩展的索引条目指定了设置脚本时，`enable` 随后会以扩展的模块和其资源包所在的文件夹调用脚本中的 `setup(module, assets)`，该文件夹也可由 `wasd_addons.assets("<id>")` 获得。`wasd_addons.enabled()` 列出它启用过的 id。出厂设置由 `new_scene` 加载，执行的代码也可能通过 `bpy.ops.wm.read_factory_settings` 加载；它会移除该仓库、停用所有扩展并重置扩展偏好设置，因此一个持久的 `load_factory_preferences_post` 处理程序会再次启用工作进程之前启用过的扩展并再次运行它们的设置脚本，此时启用失败的扩展不再保留。在状态丢失后启动的工作进程不启用任何扩展。

<a id="headless-operation"></a>
### 无界面运行

Blender 在没有窗口的情况下运行，因此这些工具不提供视口、界面，也不提供窗口或区域截图，需要窗口的操作符在后台 Blender 中会失败。

服务器指令要求 agent 用 `build_models` 制作每个新模型，其收尾步骤用 CPU 上的 Cycles 把模型的全部材质烘焙成图像纹理，因为 glTF 导出保留图像纹理，却会丢弃程序化着色器节点（[模型构建](#model-builds)）。

agent 用 `render_preview` 查看场景。它从一台临时正交相机渲染，相机对准所有可渲染对象，或对准列出的对象及其子对象并隐藏其他几何体，视角为 `iso`、`front`、`back`、`left`、`right` 或 `top`。取景依据渲染所显示的内容：包括仅在视口中隐藏的对象和集合，不包括从视图层中排除或在渲染中隐藏的集合；对于此类集合中的已列出对象，结果会写明预览无法显示它们。默认的 `solid` 是快速的 Workbench 着色，带轮廓并使用材质基础色；`material` 用 EEVEE 以 16 个采样渲染节点材质和纹理，光照来自场景灯光，场景没有灯光时使用一个临时太阳光。用 `views` 代替 `view` 时，它以 `width` × `height` 渲染每个方向，并按给出的顺序从左到右、从上到下拼在一张图像上：两个视角排成一行，最多四个时排成两列，五个或六个时排成三列，相邻视角之间隔四个深色像素，因此四个 768 像素的视角能完整放进 agent 看到的 1,568 像素图像。图像写好或预览失败后，工作进程删除每个视角的文件。

渲染后，`render_preview` 会恢复场景的相机、世界环境、渲染设置、色彩管理的视图变换与外观（look）以及可见性；无法恢复某个值时，调用失败。`render` 生成最终图像，需要相机。

<a id="checkpoints"></a>
### 检查点

`checkpoint` 记录场景状态，`undo` 把场景恢复到最近的检查点并丢弃之后的更改。紧接着再次调用 `undo` 会再后退一个检查点，最早可回到场景被打开或创建时的状态。`new_scene` 与 `open_blend` 会清除检查点。检查点保存在 Blender 的撤销历史中，因此 `undo_steps` 偏好设置（出厂设置为 32）限制了 `undo` 能回退多远；已在保留的最早检查点时，`undo` 失败并写明该检查点。`undo` 之后，`execute_python` 变量中保存的 Python 引用可能失效，`undo` 的结果会提示 agent 按名称重新查找对象。

<a id="script-runs"></a>
### 脚本运行

`run_script` 在独立的 Blender 进程中运行一个 Python 文件，运行方式与 `blender --background --factory-startup --python <file> -- <args>` 相同：适用于批量工作（例如处理大量模型或动画），以及否则会长时间占用 Session 工作进程的长任务。每次运行从 Blender 的默认场景开始，或从 `blend` 指定的 `.blend` 文件开始（打开该文件时不运行其中存储的脚本），并随脚本结束而结束；它从不读取或更改 Session 的场景。脚本以 `__main__` 身份在自己所在的文件夹中运行，该文件夹也排在 `sys.path` 的最前面，`sys.argv` 被设为 `[<script>, '--', <args>...]`，并且可以像 `execute_python` 的代码一样导入 `wasd_addons` 和 `wasd_model` 库。运行的退出码即脚本的退出码：脚本运行结束时为 0；脚本调用 `sys.exit` 时为传入的值；该值超出 0 到 255 的范围或发生未捕获的异常时为 1，异常的 traceback 从脚本的第一帧开始。

`args` 给出单次运行的参数；`runs` 是由包含 `args` 与 `name` 的 1 到 64 个条目组成的列表，改为按每个条目各运行一次脚本。所有调用的运行共享服务器的运行位置，数量为 `maxScripts`、`scriptMemoryBytes` 与 `scriptCores` 经 `processLimit` 得出的上限，按到达顺序分配：按默认设置，8 GiB 内存、8 个逻辑处理器的电脑同时运行四个，只有 4 个逻辑处理器的电脑运行两个。只有电脑可用内存不少于 `minAvailableMemoryBytes` 时运行才会启动；否则它不启动，其结果说明原因。`timeout_seconds` 限制每次运行，默认为 `requestTimeoutMs`；在服务器中有工作进程启动或脚本运行加载过该运行时之前（例如 Desktop 应用解包运行时或 uv 安装它之后的第一次运行），每次运行在此之外还获得 `firstStartupTimeoutMs` 与 `startupTimeoutMs` 之差（默认 150 s），用于先加载 Blender，`summary.json` 以该运行的 `loadMs` 给出这段额外时间；运行结束即算作已加载该运行时。一次调用的所有运行都在 `toolCallTimeoutMs` 减去 30 s 之内结束：届时尚未开始的运行不再开始（包括仍在等待其他调用的运行所占位置的运行，结果会立即将其报告为 `not-started`），仍在运行的运行被停止。被取消的调用会停止其运行。没有任何运行完成的调用为错误结果：每次运行都以非 0 的退出码结束时（例如脚本抛出未捕获的异常或调用 `sys.exit`，或 Blender 无法打开 `blend` 文件），其失败代码为 `SCRIPT_ERROR`；每次运行都在其时限处被停止时，失败代码为 `WORKER_TIMEOUT`。

每次调用把结果保存在 `dataRoot` 下的 `script-runs/<time>-<6 位十六进制数字>/` 中：`summary.json` 是该调用的报告；每次运行各有一个文件夹 `<n>` 或 `<n>-<name>`，其中 `output.log` 合并保存该运行的标准输出与标准错误（最多 `scriptLogBytes`），`files/` 用于存放运行写出的文件，运行从环境变量 `WASD_OUTPUT_DIR` 得到它的路径。每次运行还有一个 `blender-user` 文件夹作为其 `BLENDER_USER_RESOURCES`，以及一个 `tmp` 文件夹作为其 `TMPDIR`、`TEMP` 与 `TMP`，存放 Blender 和 Python 的 `tempfile` 的临时文件；两者都在运行结束时删除，运行被停止时也是如此，当时无法删除的文件夹随调用的文件夹一并删除。结果说明每次运行的结束方式（`finished`、`failed`、`timed-out` 或 `not-started`），以及它的退出码或信号、最后一行输出和最多 5 个文件；单次运行时列出最多 50 个文件，并引用其输出的最后 6,000 个字符。没有任何运行完成时，结果为错误结果。

<a id="model-builds"></a>
### 模型构建

`build_models` 在独立的 Blender 进程中构建一批游戏模型，每个模型来自一个简短的 Python 脚本：它不需要 Session 的工作进程，也从不读取或更改 Session 的场景。脚本以 `from wasd_model import *` 开头，只用本包的库 [`py/wasd_model/`](py/wasd_model/) 制作模型：`box`、`lathe`、`blob`、`blocks` 和 `planks` 等形状，`bevel`、`cut` 和 `dent` 等编辑，18 种 `material` 预设（它们烘焙程序化图案，或库在 `textures/` 中附带并按所要求颜色着色的 CC0 照片纹理），用于已下载纹理集的 `pbr`，发光材质，带枢轴点的部件，以及空物体。服务器指令列出大部分函数及其主要参数，[`tests/guide-library.spec.ts`](tests/guide-library.spec.ts) 检查这份列表只列出库的 `def` 行中存在的函数和参数。通过 WASD Engine 的 MCP 服务器连接的 agent 还会在服务器指令之后读到 `wasd_model` 参考：每个公开函数及其全部参数、默认值和文档字符串，由库生成到 [`src/model-reference.ts`](src/model-reference.ts)，并由 [`tests/model-reference.spec.ts`](tests/model-reference.spec.ts) 根据库检查；该 spec 还要求每个文档字符串写出参考开头段落未说明的每个参数。`execute_python` 的代码和 `run_script` 的脚本也能导入该库，库中的 `finish(glb, blend)` 可为 Session 中制作的模型收尾；只要 Session 的场景中仍保留着 Blender 原样创建的默认 Cube，它就不会被算进模型。新场景或打开的文件会让库以默认的 `options()` 重新开始，且没有色调，与每次构建一样；撤销则为进行中的模型保留它们。

每个模型是构建驱动脚本 [`py/wasd_build_model.py`](py/wasd_build_model.py) 的一次运行，一次调用的全部模型构成脚本运行的一次调用，因此所有 agent 的调用中的模型按到达顺序共享服务器的运行位置（[脚本运行](#script-runs)）。驱动脚本从空场景开始，以 `__main__` 身份运行脚本，脚本所在的文件夹既是工作目录，也排在 `sys.path` 的最前面，因此同一文件夹中的脚本可以导入共享的 `style.py`；`sys.argv` 被设为脚本、`--` 和该模型的 `args`；然后驱动脚本为模型收尾。`timeout_seconds` 限制每个模型，默认为 `modelTimeoutMs`，即 300 s，首次运行先加载 Blender 的时间另加在此之外（[脚本运行](#script-runs)）；一次调用的模型和总览图都在从调用开始算起的 `toolCallTimeoutMs` 减去 30 s 之内结束：届时仍在运行的模型被停止，尚未开始的模型不再开始，总览图的运行可以使用模型剩下的时间。被取消的调用会停止其运行，并在这些运行结束后返回。

每个模型都由 `wasd_model.finish` 以同样的方式收尾：它为每个部件设置只做平移的枢轴点，移除每个部件中被它自己的面遮住的面，遵守 `options(tris=...)` 设定的三角面预算，把模型所有要烘焙的材质排进一张 256 到 2,048 像素的纹理图集，密度为每米 `options(density=...)` 像素（默认 512），并把颜色、粗糙度与金属度以及法线烘焙进去；发光材质保留自己的一张小纹理及其强度。在叠加色调和缝隙阴影之前，`finish` 把每个 `material` 预设的图案朝其中间色调的亮度提亮（给了 `color2` 时为两个色调在线性空间中的平均值），最多提亮到 2.5 倍，提亮多少按每种图案在一个没有磨损和污垢的平面上测量一次；它从不调暗图案，并在图案最亮的 2% 达到满亮度时停止，因此浅色或高饱和的颜色烘焙出来会更暗。`pbr` 纹理集保留其贴图的颜色。色调随后混合在烘焙出的颜色之上，缝隙阴影再把最深的缝隙和凹处按 `options(ao=...)` 调暗，默认调暗一半；`.glb` 把这层阴影带在颜色里，没有遮蔽纹理。然后 `finish` 导出 `.glb`、保存 `.blend`、按 Godot 的坐标轴测量模型，并渲染模型的图片。`.glb`、`.blend` 和测量数据一起就位：脚本抛出异常或模型无法收尾时，这些路径上的文件都不会改变，调用中的其他模型仍会构建。不是有限数的数字（NaN 或无穷大）会在脚本给出它的地方使模型失败，并抛出指明函数和参数的 `ValueError`，例如 `box: size must be finite numbers`；测量数据并非全是有限数时，`finish` 也会使模型失败，因此测量数据总是严格的 JSON。

`models` 列出 1 到 16 个模型，每个模型有自己的 `script`、`glb` 路径（文件名去掉 `.glb` 即为模型名）、可选的 `blend` 路径（默认为脚本路径改以 `.blend` 结尾）、最多 16 个 `args` 以及 `replace`；测量数据以 `.json` 文件保存在 `.blend` 旁边，并记录这次构建写出的 `.glb` 和 `.blend` 的 SHA-256，因此其他 agent 不必构建模型就能读取它的尺寸、部件和空物体。脚本位于其 `.glb` 所在游戏项目（`.glb` 之上最近的、含 `project.godot` 文件的文件夹）之外的已构建模型，会在该项目的 `assets/blend/<脚本所在文件夹名>/` 中保留一份源文件副本（该文件夹已保存另一个同名文件夹的副本时，改用 `assets/blend/<该名称>-<8 位十六进制数字>/`，数字取自脚本所在文件夹真实路径的 SHA-256 的开头）：脚本、它在行首导入的旁边的 `.py` 文件及这些文件再导入的文件，以及不在项目内的 `.blend` 和 `.json`；缺少时在 `assets/blend/` 中创建的空 `.gdignore` 让 Godot 不导入这些副本。副本只替换先前的副本写在那里且此后未改动的文件（项目的 `.wasdengine/blend-copies.json` 记录每份副本的 SHA-256，以及每个副本文件夹所保存的脚本文件夹真实路径的 SHA-256），或字节完全相同的文件；文件系统不区分字母大小写时（macOS 和 Windows 默认如此），记录中的路径也不区分。只要有其他文件挡在那里，或挡在那里的文件在副本就位之前发生改动，该模型的文件一份都不复制，结果会列出留下的每个文件。所有 Session 和 agent 的调用依次复制副本，每个模型的副本一就位就会记入记录。辅助 agent 把脚本写在可能被清除的临时文件之中，而之后修改模型要从它的脚本开始。在任何运行开始之前，工具会拒绝这些调用：两个模型会写入同一个 `.glb` 或 `.blend` 文件（仅大小写不同也算），脚本或 `sheet_with` 文件不存在，以及给出 `sheet_with` 却没有 `sheet`。

构建只替换由构建写出的文件。在脚本运行之前，以及文件就位之前，构建都会检查：测量数据路径上的 `.json` 含有测量数据以外的内容时（无论 `replace` 为何），或者模型未设置 `replace` 而其路径上的 `.glb` 或 `.blend` 不是那里的测量数据记录了其 SHA-256 的那个文件时（例如在会话中绑定了骨骼的 `.blend` 或从中导出的 `.glb`，或者那里没有测量数据），构建使模型失败，且不写出任何文件。其错误写明它保留的每个文件，并说明应给模型其他路径或设置 `replace`。构建开始记录 SHA-256 之前的测量数据，代表比它们新不超过 2 s 的 `.glb` 或 `.blend`、大小与其所记相同的 `.glb`，以及没有骨架、只含其所列动作的 `.blend`。在会话中调用的 `finish` 会替换 `.glb` 和 `.blend`，除非传入 `replace=False`，但从不替换这样的 `.json`。

给出 `sheet`（一个 `.png` 路径）时，再用一次运行根据导出的 `.glb` 文件渲染一张总览图，包含构建成功的模型和 `sheet_with` 中先前调用的 `.glb` 文件（最多 24 个）：它是至多四列的网格，每个模型在自己的格子中取景，并标有名称、以米为单位的尺寸，以及把其尺寸与一个 1.8 m 人形相比较的标记；整张图长边不超过 1,568 像素，总计不超过 `sheetMaxPixels` 像素（默认 1,150,000），`graphics_review` 能以完整细节读取这一大小。不存在的 `sheet_with` 文件不会出现在总览图上，结果的最后一句会列出它。工具在第一次运行开始之前删除 `sheet` 处已有的文件，因此没有生成总览图的调用不会在该名称下留下旧图。若 `sheet` 位于游戏项目的 `.wasdengine/sheets` 文件夹中（如指南所建议），在总览图的运行之前，工具会创建该文件夹，并用 `@deepseek-ai/dsh-game-mcp/kit` 的 `markSheetsFolder` 写入空的 `.gdignore` 和忽略其中 JPEG 与 PNG 图片的 `.gitignore`（文件夹已有时不写），因此 Godot 不导入任何总览图，git 也不列出它们，被停止的总览图运行留在总览图旁的工作文件也不例外。

结果文本先给出调用耗时和同时运行的模型数，然后给出每个模型的尺寸、三角面数和 `.glb` 大小，带每米像素数的纹理，材质，与脚本所要求颜色并列的烘焙颜色，带枢轴点的部件，空物体、碰撞盒和平铺周期（均以米为单位，采用 Godot 的坐标轴），以及指出看起来有问题之处的提示；失败的模型给出其错误以及脚本的文件名、行号和代码，运行留下工具无法读取的 `report.json` 或 `error.json` 的模型会说明这一点以及其文件是否已写出，超过自身时限（含先加载 Blender 的时间）的模型给出 `TIMED OUT after <limit> s` 和其最后一行输出，因调用的时间用完而被停止的模型给出 `STOPPED after <seconds> s, when the call's <seconds> seconds ran out`，并有一句结尾说明应在模型更少的调用中重新构建被停止的模型。保留了源文件副本的调用会写出这些副本所在的文件夹，无法制作的副本会给出其错误；无论如何，模型都已构建。没有生成的总览图会给出原因和生成方法：用其中一个模型、`sheet` 以及放在 `sheet_with` 中的其他 `.glb` 文件再调用一次。收尾步骤对一个模型的 `.glb`、`.blend`、`.json` 以及该运行的 `report.json` 和图片要么全部写出，要么全不写出，因此只有在每个文件都已就位时模型才算构建成功，只有在没有任何文件改变时才算失败。Blender 自身的输出保留在每次运行的 `output.log` 中，每次运行在 `script-runs/` 下的文件夹保存驱动脚本写出的 `report.json` 或 `error.json` 以及图片。随后是图像：除非 `pictures` 为 `false`，否则按 `models` 的顺序给出每个构建成功的模型的 JPEG 图片，边长为 `modelPictureEdge` 的两倍（默认 768 像素）的正方形，包含从左前上方和右后上方看到的模型、玩家在火把光下以视线高度看到的模型，以及带轮廓的特写；最后是 JPEG 格式的总览图。没有任何模型构建成功时，结果为错误结果；每个模型的脚本都抛出异常时，其失败代码为 `SCRIPT_ERROR`。

<a id="model-uploads"></a>
### 模型上传

启用 `modelUploads`（默认）时，`build_models` 构建的每个模型都会发送到应用所登录的 WASD Engine 网站，归入该账户：以 multipart 表单数据向 `POST /api/v1/resources/models` 发送模型名称、其 Python 脚本、其 `.blend` 文件、其图片，以及其测量数据的摘要（尺寸、三角面数、部件、空物体和纹理的数量、动画、`.glb` 大小、构建耗时、Blender 版本和提示），账户令牌放在 `x-dsh-auth-token` 中，且从不跟随重定向。上传的内容不含这台电脑的任何文件夹路径（其中可能有用户的姓名），除非 agent 的脚本自己写了路径：`finish` 保存的 `.blend` 文件不带这些路径，构建的提示以 `res://` 路径指明文件夹，含有绝对路径的提示不会进入摘要。agent 既不请求上传，也不会得知上传：无论是否上传，工具结果都相同，无法移交或上传的模型也从不会使其调用失败或延迟。MCP 服务器不持有登录信息，因此 `build_models` 把每个构建成功的模型移交到 `dataRoot` 中 `model-uploads/` 下它自己的文件夹：它在运行文件夹仍保留时读取模型的图片，并在调用返回的同时把脚本和 `.blend` 文件复制到名称以 `.` 开头的文件夹、把图片、名称和摘要写入其中，再将其重命名到位，因此宿主插件只会读到完整的模型；被服务器退出打断的移交只会留下那个文件夹，插件下次启动时将其删除。脚本超过 1 MiB、`.blend` 超过 64 MiB 或图片超过 4 MiB（网站的限制）的模型不会被移交；若提示和动画会使摘要的 JSON 超过网站的 16 KiB，摘要会先略去提示，再略去动画。名称即去掉 `.glb` 的 `.glb` 文件名，写成一行可打印的文本：去掉格式字符（例如零宽连接符），把每一串空格以及其他不可打印的字符（例如控制字符、全角空格或不换行空格）合为一个空格，去掉首尾空白，并在字素之间截断到 120 个码位；什么都不剩时为 `model`。网站保存该名称时，会把它自己的 Unicode 版本还不认识的每个字符换成空格。

宿主插件每隔 `modelUploadIntervalMs` 从 `deepseekAccount` 服务读取登录信息，并逐个上传已移交的模型：失败发送较少的在前，其中较旧的在前；每个模型只上传给构建它时的那次登录，即移交前后的两次读取都得到的那次登录。在未登录时移交、在两次得到不同登录的读取之间移交，或其登录此后已结束的模型，不发送而直接删除。登录信息无法读取时（插件报告一次，直到某次读取成功或以另一个错误失败），模型继续等待，也不发送任何模型。一次上传的时限为 `modelUploadTimeoutMs` 加上按 `modelUploadMinBytesPerSecond` 发送其字节所需的时间。网站接收了模型，或按原样拒绝了它（例如 400、403 或 413）之后，插件删除该模型，拒绝时报告状态码和网站消息的开头。401 表示网站不再接受该登录的令牌：插件不发送而删除该登录的模型，以及该登录仍是当前登录期间移交的模型，并报告一次。网站当前未接收的发送（未按时应答、408、429 或 5xx）会结束本轮，并使上传暂停 `modelUploadRetryMs`，之后每次连续出现这样的发送都使暂停加倍，或改为暂停更长的、以整秒计的 `retry-after`，最长 `modelUploadRetryMaxMs`；一个模型在 429 以外的这类发送达到 `modelUploadAttempts` 次之后不再发送并被删除，插件会报告这一点；每个模型在插件首次看到它 `modelUploadKeepMs` 之后也不再发送并被删除。超出 `modelUploadPendingBytes` 时删除最早的模型。插件启动时删除所有已移交的模型，因为它无法判断较早的模型属于哪次登录；关闭 `modelUploads` 时插件不上传任何内容。

<a id="video-edits"></a>
### 视频剪辑

`edit_video` 把视频片段（`.mp4`、`.mov`、`.webm`、`.mkv`、`.m4v` 和动态 `.gif`）、图片（`.png`、`.jpg`、`.jpeg`、`.webp`）和纯色画面剪成一段带标题、字幕、解说、音乐和音效（`.mp3`、`.wav`、`.ogg`、`.flac`、`.m4a`）的视频，用于开发日志、预告片和商店页视频。它通过脚本运行执行 [`py/wasd_edit_video.py`](py/wasd_edit_video.py)，以一次运行处理剪辑，使用 Blender 的视频序列编辑器，不影响 Session 的场景。剪辑由按播放顺序排列的 `scenes` 组成，每个场景按顺序包含若干 `shots`：

- 镜头显示一个 `file` 或一个 `color`（`#rrggbb`）：视频从文件的第 `from` 秒播放到第 `to` 秒，默认整段播放，`speed` 为 0.25 到 4；图片或纯色显示 `seconds` 秒，默认 3 秒。`zoom`（1 到 1.5）是缓慢推近到该缩放比例。`fit` 显示完整画面，画面形状与视频不同时（例如竖屏视频中的横屏片段），背后铺一层模糊变暗、填满画面的副本；`fill` 裁切画面以铺满。帧率与视频不同的片段按其自身速度播放。
- 场景以 `transition` 开始：`dissolve` 在 0.5 秒内从上一个场景交叉淡入，是第一个场景之后的默认值；`fade` 经过黑场；`cut` 直接切换。第一个场景除非直接切入，否则从黑场淡入，视频结尾有 1 秒淡出到黑场。场景内的镜头之间直接切换。
- 场景的 `label` 在左上角显示 3.5 秒，例如功能名称；`title` 和 `subtitle` 在变暗的场景中央显示，例如片头或结尾画面。文字使用 Blender 自带的 Inter 字体，中文、日文和韩文使用 Noto Sans CJK。
- 场景的 `narration` 是一个音频文件，从场景开始后 `narration_delay` 秒处开始（默认 0.3），必须在场景结束前结束；各段解说不能重叠。`caption` 是解说的文字，按句末和逗号拆成每行最多 84 个字符（竖屏视频为 42 个，中日韩字符算两个）的字幕，按长度分配在解说期间显示；没有解说的场景则分配在整个场景中。字幕写入视频旁边的 `.srt` 文件，`burn_captions` 还会把它们画进画面；没有字幕的渲染会删除视频旁边与视频同名的 `.srt` 文件（例如之前的渲染留下的文件，播放器会把它与视频一起显示），并用一条警告指出该文件。
- `music` 音乐从视频的第 `start` 秒播放到第 `end` 秒（默认整段视频），从文件的第 `from` 秒开始；每段音乐 1.5 秒淡入、2.5 秒淡出，解说期间降低 `duck_db`（默认 -12），短于约 2 秒的停顿中保持降低。`sounds` 各自在 `at` 秒处播放一次。
- 音频统一电平：渲染器用每 400 毫秒一块的平均功率测量每个文件的电平，按 ITU-R BS.1770 的门限方式剔除安静块（但不做频率加权），把解说设为 -18、无解说时的音乐设为 -21、音效设为 -20 dB FS，再加上 `narration_db` 或该项的 `volume_db`，且不会把文件的峰值提高到 -1 dB 以上。

视频为 `width` × `height`、`fps` 帧每秒，默认 1920x1080、30 帧，H.264 高画质，配 192 kb/s 的 AAC 声音；先渲染到 `output` 旁边的隐藏文件 `.<name>.<8 位十六进制数字>.rendering.mp4`，再改名到位，因此 `output` 不会是半段视频；其文件夹会被创建，已有文件会被替换。这些数字每次调用随机生成，因此渲染同一个 `output` 的多次调用不会写入或删除彼此的隐藏文件。渲染未完成时（例如在时间限制处被停止、被取消或因服务器关闭而结束），工具会删除其隐藏文件；无法删除的文件（例如 Windows 上被其他程序打开的文件）会留下，调用自身的结果不受影响。`draft` 只排布剪辑并渲染帧拼图，不渲染视频。工具在启动 Blender 之前检查参数、每个文件是否存在，以及 `output` 不是其中任何一个文件，无论其路径如何指称该文件，例如经由 `..` 或链接；渲染器随后测量每个文件，对排不下的剪辑给出说明如何修改的消息并且不渲染：剪辑位置超出文件末尾、解说长于其场景或与下一段重叠、交叉淡入长于它连接的镜头、只有一个镜头的场景短于淡入它和淡出它的两次交叉淡入、音乐短于其区间、音效在视频结束之后，或字幕所在的场景太短。

结果给出输出文件及其时长、大小和渲染耗时、字幕文件、每个场景和镜头的时间（以及每个片段的剪辑区间和速度）、音乐和警告，例如短于一秒的镜头或比解说长出 6 秒以上的场景。帧拼图是边长最多 1,568 像素的 JPEG 图片，拼接长边 480 像素的视频帧，每帧标有场景和镜头、在视频中的时间以及片段自身的时间：每个镜头的中间一帧；使用 `draft` 时每个镜头三帧（开头附近、中间、结尾附近），用来在剪辑之前了解片段的内容。结果显示前四张拼图，并给出其余拼图的路径，总数最多十二张，位于运行的 `files/` 文件夹中。

<a id="data-directory"></a>
### 数据目录中的文件

首次工具调用会创建 `dataRoot`。每个工作进程在服务器进程的文件夹 `workers/<pid>/` 中自己的编号文件夹里运行。

| 路径 | 内容 | 生命周期 |
|---|---|---|
| `payload/<hash>/<script>` | 工作脚本 `wasd_blender_worker.py`、构建驱动脚本 `wasd_build_model.py` 和视频渲染器 `wasd_edit_video.py` 的副本，是 Desktop 应用归档之外的普通文件；`<hash>` 是该脚本 SHA-256 的前 16 位十六进制数字 | 脚本不变时复用；早期版本保留 |
| `payload/<hash>/wasd_model/` | 模型库及其纹理集的副本，`WASD_MODEL_LIBRARY` 把它的父文件夹告知每个工作进程和每次运行；`<hash>` 是对其中文件的路径和字节计算的 SHA-256 的前 16 位十六进制数字 | 库不变时复用；早期版本保留 |
| `runtime/<version>/` | Windows 版 Desktop 应用首次使用时下载（或早期应用以归档随附）并解包的 bpy 运行时；先解包到 `.partial-<8 个十六进制数字>` 同级文件夹，再重命名到位 | 应用随附该版本期间保留；另一个版本就位后，启动时会删除它 |
| `downloads/blender-<version>-win32-x64.tar.gz` | 运行时的归档，下载期间带 `.partial-<8 个十六进制数字>` 后缀，直到解包为止 | 解包后删除；被终止的服务器遗留的部分文件由下一次下载在一天后删除 |
| `uv-python/` | uv 为 `bpy` 后端安装的 Python | 保留 |
| `venv-py<pythonVersion>-bpy<bpyVersion>/` | `bpy` 环境，先在同级的 `.partial-<uuid>` 目录中构建，再重命名到位；该位置上 Python 不可执行的目录会先被移到同级的 `.stale-<uuid>` 目录 | 保留；插件只删除安装失败后留下的同级目录和被移开的目录，Windows 上含有正在使用的文件的则保留 |
| `workers/<pid>/<n>/` | 工作进程的工作目录 | 工作进程停止后删除；服务器启动时删除已退出的服务器进程的文件夹 |
| `previews/` | `render_preview` 图像（包括 `execute_python` 的 `preview`）、拼合预览中每个视角的文件，以及 `render` 图像的缩小副本 | 调用返回时删除 |
| `renders/<time>-<id>.png` | 未提供 `path` 的 `render` 调用的输出 | 保留 |
| `script-runs/<time>-<id>/` | `run_script`、`build_models` 和 `edit_video` 的结果：`summary.json`，以及每次运行一个包含 `output.log` 与 `files/` 的文件夹；`build_models` 的 `files/` 中有 `report.json` 或 `error.json` 以及图片，`edit_video` 的 `files/` 中有 `report.json` 或 `error.json` 以及帧拼图 | 保留最新的 `keptScriptResults` 个调用文件夹；新调用删除更早的文件夹，仍在运行或其工具仍在读取其文件的调用的文件夹除外，当时无法删除的文件夹留待之后的调用删除 |
| `models/<uuid>/` | `build_models` 调用交给其运行的规格文件，每个模型一个，总览图一个 | 调用返回时删除 |
| `model-uploads/<uuid>/` | 为上传而移交的已构建模型：`script.py`、`model.blend`、`picture.jpg`，以及包含其名称和摘要的 `model.json`；先写入同级的 `.<uuid>` 文件夹再重命名到位 | 网站接收或拒绝后、其登录结束后、`modelUploadAttempts` 次发送失败后或超过 `modelUploadKeepMs` 后、超出 `modelUploadPendingBytes` 时、在未登录状态下移交时，以及插件启动时删除 |
| `edits/<uuid>.json` | `edit_video` 调用交给其运行的剪辑，所有默认值都已填入 | 调用返回时删除 |

其他文件写到 agent 给出的绝对路径；`save_blend`、`export_gltf`、`export_file` 与 `render` 会创建缺失的父文件夹。uv 把下载的包保存在它自己的缓存目录中。

<a id="plugin-icon"></a>
### 插件图标

「插件」页面的「游戏工具」标签页（[`ui-game-tools`](../ui-game-tools/README.zh.md)）显示本包的 [`icon.svg`](icon.svg)，`package.json` 以 `icon` 字段指向该文件。该文件把 Blender 标志图形原样嵌入 36 × 36 画布：它是 Blender 的应用图标，即 [Blender 源码仓库](https://projects.blender.org/blender/blender)中的 `release/freedesktop/icons/scalable/apps/blender.svg`，取自文件注释写明的提交。Blender 与 Blender 标志是 Blender Foundation 的商标，标志归该基金会所有；它不受任何开放许可证覆盖，也不受本仓库的许可证覆盖。该图标仅用于标识 Blender 集成，并遵循 Blender 的[标志使用指南](https://www.blender.org/about/logo/)与[商标政策](https://www.blender.org/about/trademark-policy/)。WASD Engine 与 Blender Foundation 没有关联，也未获其赞助或认可。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 — 点击展开</summary>

插件涉及三个进程。宿主插件在自身生命周期内向 MCP 服务器管理器注册一个 stdio MCP 服务器 `wasd_blender`；`wasd_` 前缀使它有别于用户自行配置的 `blender` 服务器。管理器用宿主自身的可执行文件、在 `ELECTRON_RUN_AS_NODE=1` 下运行服务器入口 `lib/worker.js`，因此 Desktop 应用无需另装 Node；harness 的源码启动则通过 tsx 运行 `src/worker.ts`。插件把配置编码为 base64url JSON，通过命令行传给服务器。服务器立即响应 MCP 工具发现，在工具调用到来之前不启动工作进程。

首次调用时，服务器确定后端，按需准备 bpy 环境，把工作脚本复制到包外，并启动一个 Python 工作进程。服务器与工作进程使用共享的 JSON 行协议：请求写入工作进程的标准输入，回复写到文件描述符 3，日志写到标准输出和标准错误。每个工具校验参数，向同名的工作进程方法发送一个请求，校验回复，并把它转换为简洁的文本和图像。监管器逐个执行调用，并在工作进程停止后启动新的工作进程。

同一个工作脚本既在 bpy 模块下运行（应用内的运行时为 `<python> -I -X utf8 -B -u <script>`，Windows 应用解包的运行时与 uv 的环境为 `<python> -I -X utf8 -u <script>`），也在 Blender 内运行（`blender --background --factory-startup -noaudio --python-exit-code 1 --python <script>`）。在 bpy 模块下，工作进程以 UTF-8 模式（`-X utf8`）运行，Blender 也为自己的 Python 设置这一模式；否则 Windows 上的 Python 以 ANSI 代码页写出输出，遇到代码页之外的文本便会失败，例如 Blender 的 glTF 导出器打印的、位于非 ASCII 名称用户配置文件之下的路径。服务器从 uv 和工作进程的环境中移除 `PYTHONPATH`、`PYTHONHOME`、`PYTHONSTARTUP`、`VIRTUAL_ENV` 与 `ELECTRON_RUN_AS_NODE`，使用户的 Python 配置不影响 Blender。它把 `BLENDER_USER_RESOURCES` 设为工作进程自身目录中的 `blender-user` 文件夹，使 Blender 的扩展缓存、已启用扩展的 wheel、扩展的用户数据以及扩展写入 Blender 用户文件夹的文件，与用户自己的 Blender 和其他工作进程分开，并在工作进程停止时一并删除。它把 `TMPDIR`、`TEMP` 与 `TMP` 设为该目录中的 `tmp` 文件夹，使 Blender 和 Python 的 `tempfile` 的临时文件（例如 `wasd_model` 库烘焙时的临时文件）也随该目录删除，工作进程被强制终止时也是如此。工作进程在回复 `shutdown` 后以 `os._exit(0)` 退出，因为某些导出器运行之后，Blender 可能在自己的退出处理程序中崩溃。标准输入在没有 `shutdown` 请求的情况下关闭，或回复管道失去读取方，都表示服务器已不存在。工作进程中的一个线程每秒检查一次回复管道，因此即使在请求期间工作进程也能察觉；随后它终止自己的进程组（服务器在 POSIX 上为它创建了独立的进程组），执行的代码所启动的进程也随之结束。

`run_script` 像启动工作进程一样准备 Blender（准备过程与工作进程启动一起逐个进行），然后为每次运行以脚本模式启动一次工作脚本：服务器把 `WASD_BLENDER_SCRIPT` 设为脚本，把 `WASD_BLENDER_FILE` 设为 `.blend` 文件，在命令行末尾追加 `--` 和该运行的参数，并在该运行的文件描述符 3 上持有一个管道的读取端；运行像工作进程监视回复管道一样监视它，因此服务器不存在后，运行在大约一秒内结束。服务器从 uv 和工作进程的环境中移除这两个变量，因此继承来的值不会把工作进程变成一次运行。在 POSIX 上，每次运行都领导自己的进程组，运行退出、达到时间限制或被取消时，服务器停止该进程组，因此脚本启动的进程随之结束。运行被停止（达到时间限制、被取消或服务器关闭）且其进程已退出后，服务器最多再读取 `graceMs` 的输出，然后关闭它的管道，因为进程组之外的进程（例如有自己会话的进程）可能让管道保持打开；进程自行退出、但输出仍被这样的进程保持打开的运行，保留其退出状态，并在时间限制处结束。进程退出之后，服务器不再向它发送信号，因为那时它的进程 ID 可能已属于另一个进程。

每次启动工作进程和每次脚本运行都会像复制工作脚本一样，把 `wasd_model` 库复制到本包之外（未改变的副本直接复用），并在 `WASD_MODEL_LIBRARY` 中给出副本的父文件夹。以 `-I` 启动的 Python 会忽略 `PYTHONPATH`，因此工作进程（两种模式下都是如此）和构建驱动脚本在代码中把该文件夹加入 `sys.path`。`scriptCores` 大于 0 时，`WASD_BLENDER_THREADS` 让每次脚本运行以这么多线程进行库的烘焙和渲染；`workerCores` 大于 0 时，它让每个 Session 的工作进程使用这么多线程；服务器自身环境中的 `WASD_BLENDER_THREADS` 不会传给两者。`build_models` 和 `edit_video` 运行其驱动脚本在 `payload/` 下的副本，因为打包后的 Desktop 应用把本包的文件保存在 `app.asar` 中；它们把 `dataRoot` 下的一个规格文件或剪辑文件作为参数交给每次运行。`package.json` 的 `files` 发布库的模块和纹理集，Desktop 应用会把它们打包进去。

| 文件 | 职责 |
|---|---|
| [`src/index.ts`](src/index.ts) | 宿主插件：展开了共享字段的配置 schema、服务器注册，以及模型上传的各轮处理 |
| [`src/worker.ts`](src/worker.ts) | MCP 服务器进程入口：以 Blender 的选项、工作进程启动器、工具和指令调用 `runAppMcpServer` |
| [`src/environment.ts`](src/environment.ts) | 随附的运行时、uv 与 Blender 搜索、bpy 环境、后端选择、启动时限与脚本运行先加载 Blender 的时间，以及安装提示 |
| [`src/tools.ts`](src/tools.ts) | 工具声明、工作进程请求、回复校验、结果文本和图像文件 |
| [`src/scripts.ts`](src/scripts.ts) | `run_script` 的运行：共享的运行位置、调用与运行文件夹、进程和报告 |
| [`src/models.ts`](src/models.ts) | `build_models`：参数、它检查的路径、规格文件、模型与总览图的运行，以及结果文本和图片 |
| [`src/model-uploads.ts`](src/model-uploads.ts) | 模型上传：在 `model-uploads/` 下移交已构建的模型（服务器开始移交后不等待其完成）、名称及其测量数据的摘要、登录信息的读取，以及宿主插件带暂停与发送次数上限的上传器 |
| [`src/video.ts`](src/video.ts) | `edit_video`：参数与默认值、剪辑用到的文件、运行，以及结果文本和帧拼图 |
| [`src/instructions.ts`](src/instructions.ts) | 服务器名称和指令，以及通过 WASD Engine 的 MCP 服务器连接的 agent 读到的描述 |
| [`src/model-reference.ts`](src/model-reference.ts) | 连接的 agent 在服务器指令之后读到的 `wasd_model` 参考，由 `tests/model-reference.spec.ts` 根据库生成 |
| [`py/wasd_blender_worker.py`](py/wasd_blender_worker.py) | 工作进程：协议循环、每个工具对应的一个方法，以及 `run_script` 的脚本模式 |
| [`py/wasd_build_model.py`](py/wasd_build_model.py) | `build_models` 的驱动脚本：运行一个模型的脚本并为其收尾，或渲染总览图，以及它在运行的 `files/` 文件夹中留下的文件 |
| [`py/wasd_model/`](py/wasd_model/) | 模型库：形状、编辑、材质、部件、收尾步骤、测量、总览图，以及 `textures/` 中的纹理集 |
| [`py/wasd_edit_video.py`](py/wasd_edit_video.py) | `edit_video` 的渲染器：不依赖 `bpy` 的时间线排布、字幕和音频电平，然后是片段条、渲染和帧拼图 |
| [`tests/library-source.ts`](tests/library-source.ts) | 测试辅助模块：为 `tests/guide-library.spec.ts` 与 `tests/model-reference.spec.ts` 读取库的 `__all__`、`def` 行、文档字符串和种类列表 |

共享的 [`dsh-app-mcp`](../app-mcp/README.zh.md) 包负责共享的 Config 字段与服务器注册、服务器进程、工作进程协议客户端、监管器、结果大小上限、setup host（安装环境宿主）以及包括 `execute_python` 在内的工具辅助函数。

### 用真实 Blender 验证

在仓库根目录运行端到端测试套件。其中 bpy 套件以离线方式运行 uv，因此只有 uv 缓存中已有 bpy 5.3.1 时才会运行；随附套件只有本包的 `runtime/` 文件夹中有本平台的运行时时才会运行，并检查工作进程没有改动运行时的任何文件；app 套件只有找到已安装的 Blender 时才会运行。缺少运行时的套件会被跳过。每个套件还通过 `run_script` 的运行执行脚本，包括在 `.blend` 文件上同时运行四次，在执行的代码和脚本运行中导入模型库，检查带开口的 `blocks()` 墙的灰浆在开口处留在石块后面，用 `build_models` 构建一个模型和一个会失败的脚本及其总览图，并用 `edit_video` 把一个片段、一张图片和一段解说剪成视频。渲染器的排布、字幕和音频电平，以及模型库的排布规则和测量，都不需要 Blender，因此任何 Python 都能运行它们的测试；本包的 `runtime/` 文件夹中有随附的运行时时，同一命令还会用它构建模型，检查 `finish` 把 `material` 预设的图案提亮多少，检查纹理图集边距中的每个纹素取其旁边某一个岛的材质和形状，检查新场景、打开的文件和撤销之后的库，并检查以其他形式给出的种子和 `options` 尺寸，以及给出两次的报告路径：

```sh
pnpm run test:e2e packages/gamedev/blender/tests/blender-worker.e2e.ts
python3 -B -m unittest discover --start-directory packages/gamedev/blender/tests --pattern 'test_*.py'
```

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [游戏开发工具](../README.zh.md) — 本包所在的包组及其他游戏应用程序。
- [App MCP 运行时](../app-mcp/README.zh.md) — 服务器进程、工作进程协议、监管和结果上限。
- [MCP 服务器管理器](../../mcp/mcp-manager/README.zh.md) — 插件注册的服务器、它们的状态和重启。
- [MCP 客户端](../../mcp/mcp-client/README.zh.md) — 工具命名、服务器指令和图像准入。
- [Web 应用组合包](../../bundle/web-app/README.zh.md) — 携带 `blender` 行的 Web 与 Desktop 组合。
- [Blender Python API](https://docs.blender.org/api/current/) — `execute_python` 代码的上游参考。

-----

<a id="model-experience"></a>
## 模型体验

### Blender 工具声明

#### 模型可见内容

模型看到 18 个名为 `mcp__wasd_blender__<name>` 的工具，其描述和输入 schema 由 [`src/tools.ts`](src/tools.ts) 与 [`src/models.ts`](src/models.ts) 声明，并由 [`model-surface.spec.ts.snap`](tests/__snapshots__/model-surface.spec.ts.snap) 固定；生成的工具目录不列出 MCP 服务器工具。在 `execute_python`、`run_script` 与 `edit_video` 中，`timeout_seconds` 的描述写明以秒计的 `requestTimeoutMs` 默认值，其最大值为 `toolCallTimeoutMs` 减去 30 s，以整秒计；`run_script` 还把它写作一次调用的所有运行结束的时限；`build_models` 的该描述写明以秒计的单个模型默认值 `modelTimeoutMs`（默认 300），最大值相同。服务器列出工具时不启动 Blender，因此无论是否安装了 uv 或 Blender，模型都能看到这些工具。

#### Token 影响

18 个声明合计约 22,700 个字符的 JSON（含名称），其中 `edit_video` 约占 5,200 个，`build_models` 约占 2,900 个，在服务器的工具保持注册期间进入每个请求。

#### KV Cache 影响

同一配置总是生成相同的声明，因此重连后工具定义前缀保持稳定。服务器在宿主启动后完成工具发现时注册这些工具；此前组装的请求不含 Blender 工具，注册后的第一个请求可能从第一个变化的定义开始失去缓存复用。修改 `requestTimeoutMs` 会改变 `execute_python`、`run_script` 与 `edit_video` 的声明，修改 `toolCallTimeoutMs` 会改变这些声明以及 `build_models` 的声明，禁用该行会移除全部 18 个声明。

### 系统提示词中的服务器指令

#### 模型可见内容

服务器连接后，MCP 客户端把 [`src/instructions.ts`](src/instructions.ts) 中的指令加入系统提示词，标题为 `### MCP server: wasd_blender`。

##### Blender 服务器指令

```markdown
Blender runs headless: no window, viewport, or screenshot. Paths are absolute. Put .glb files in the game project, under the folder that holds project.godot, and scripts and .blend files in a folder with an empty .gdignore file, such as assets/blend/, so Godot imports only the .glb files.

Make models with build_models:
1. Write one Python script for each model, starting with `from wasd_model import *`. A script makes shapes, gives them materials, sets parts and empties, and ends. It does not unwrap, bake, export, save, or render.
2. Build in rounds: first the model most likely to go wrong, alone, then two or three models per call. Before each call, plan only its models; then write their scripts and call build_models with them and sheet set, such as <game project>/.wasdengine/sheets/props.png.
3. Read the measurements (judge colors by the baked hex, not a picture's light) and the pictures, and use what they show in later scripts. Put fixed scripts in the next call, and earlier .glb files in sheet_with.
4. Review the batch's sheet with graphics_review three times, fixing what each lists first and rebuilding those models.
Give each model the parts, empties, and size its line in the plan names; name a difference in your reply, not in the plan. Do not build a model step by step with execute_python or write your own helper library, bake, or render code.

Script rules: meters; -Y is the front (+Z in Godot), +Z is up, the ground is z=0; colors are linear (r, g, b) from 0 to 1 or '#rrggbb'; at is a shape's center, or the origin of a profile or outline; rot is degrees about X, Y, Z. A where function gets N x 3 arrays of positions in the model and of normals. Join the shapes that move together into one part, name it for the game, and set its pivot with part(): a prop's base, a leg's joint, a lid's hinge. Godot animates a model by rotating its named parts, so build a creature from parts that overlap at the joints, not a skeleton; realistic people come from the mpfb add-on in a session, with clips from universal-animation-library. empty() marks a point the game needs. A name ending in -colonly becomes only a collision shape in Godot; -col adds one. Faces of two shapes in one plane flicker and bake black: sink one into the other. Give name= to each material the game looks up; the others share one, named after the model. The import gives bpy, math, and np too. Scripts can import a shared style.py from their folder; options() changes only what it names.

wasd_model (shapes take mat=material):
- box(name, size, at, rot, bevel=None) cylinder(name, r, h, at, rot, r2=None, sides=16) sphere(name, r or (rx, ry, rz), at, rot, sides=16) rock(name, size, at, rot, seed): a rough stone.
- lathe(name, [(radius, z), ...], at, rot, sides=24, staves=0): spun about Z: up the outside and down the inside is a vessel, back to the start a ring or shell; staves makes boards.
- tube(name, points, radius or radii, sides=8) extrude(name, [(x, z), ...], depth, at, rot): an outline given depth along Y, centered on at.
- blob(name, [ball(at, r or (rx, ry, rz), hole=False), *limb(points, radii)], res=0.02): a smooth body of merging balls.
- blocks(name, (w, d, h), at, rot, rows=4, cols=3, sides=2, tile=False, holes=[(x0, z0, x1, z1)], mortar=None): coursed stones on the -Y and +Y faces (a wall), or with sides=4 on all four (a base, a pillar); holes are openings from the left bottom corner.
- planks(name, size, n=4, at, rot, along='x'): boards running along along; the thinnest other side is their thickness.
- scatter(name, on, piece, count, where=None, lean=0, toward=(0, 0, -1)): copies of piece (built upright anywhere, then used up) stood on the surface by its bottom: rivets, studs, pebbles.
- tufts(name, on, count, length, comb=(0, 1, -0.6), clump=4, where=None): fur, bristles, a mane, lying toward comb; join it to on. Each costs 9 triangles; tufts get at most half of tris.
- bevel(ob, width) smooth(ob, levels) shade(ob, angle) cut(ob, cutter) (uses cutter up) dent(ob, amount, size): bumps size m across, amount m deep. warp(ob, fn): fn maps points to new points.
- join(name, [obs]) copy(ob, name, move, mirror=None): mirror='x' reflects across x=0.
- material(kind, color=None, color2=None, scale=1, wear=0.3, dirt=0.5, rough=None, axis='z', name=None): kind is plain, stone, brick, mortar, wood, bark, iron, steel, brass, gold, leather, cloth, bone, fur, skin, meat, gel, or clay. color is the middle tone, or with color2 the dark and light tones; scale above 1 makes the pattern finer; wear marks edges, dirt creases; axis is the grain.
- pbr(folder, scale=1, tint=None, axis=None, name=None): a Poly Haven or ambientCG texture set.
- glow(kind, color, strength=5, name=None): 'embers' or 'flat', glowing in the game. eye(name, at, r, look, color, strength, mat_name='GlowEyes'): a glowing eyeball.
- flat(color, rough=0.5, metal=0, alpha=1, name='Flat'): its own material, untextured; alpha below 1 for glass and liquids.
- paint(ob, mat, where=None) tint(ob, color, where=None, amount=1): soot, a pale belly, moss; where='occluded' fills hollows. smoothstep(a, b, x) makes soft masks.
- part(ob, pivot, parent=None) empty(name, at, parent=None)
- options(density=512, tris=None, tile=None): pixels per meter; a triangle budget, shared by visible area (about 6,000 for a creature); a kit piece's repeat, 4 along x or (4, 4) on a grid.

The other tools work on a Blender session, for rigs, animation, and changes to a downloaded model or a .blend: new_scene and open_blend replace the scene, import_file adds to it, scene_info and object_info inspect it, execute_python changes it (wasd_model's finish(glb, blend) finishes an unrigged model), render_preview shows it, render uses a scene camera, python_api checks API names, undo returns to a checkpoint, and save_blend, export_gltf, and export_file write files (unsaved work is lost when Blender restarts). run_script runs other batch jobs in new Blender processes; edit_video cuts clips into a video. Sessions are few: when done, save, then call close_session. build_models takes no session or project.
```

#### Token 影响

服务器保持连接期间，该部分为每个请求增加约 6,100 个字符。

#### KV Cache 影响

指令文本固定不变，因此重连后渲染出相同的部分。该部分在服务器首次连接时出现，在该行被禁用或服务器的重连次数耗尽时消失；每次变化都会改变组装后的系统提示词，可复用的前缀有多长由[系统提示词的缓存规则](../../core/system-prompt/README.zh.md#model-experience)决定。

### 连接的 agent 读到的指南

#### 模型可见内容

通过 WASD Engine 的 MCP 服务器连接的 agent 以 `plugin` 为 `blender` 调用 `search_game_tools` 时，会读到 Blender 指南：服务器指令、一个空行、[`src/model-reference.ts`](src/model-reference.ts) 中的 `wasd_model` 参考，然后是 [`dsh-app-mcp`](../app-mcp/README.zh.md) 关于连接的 agent 共享或各自使用的 Blender 会话的说明，顺序由 [`tests/model-surface.spec.ts`](tests/model-surface.spec.ts) 检查。参考以一段说明开头，讲它包含什么、各函数返回什么，以及 `name`、`at`、`rot`、`mat` 和 `seed` 参数的含义，然后把库的每个公开函数写成一行：带有全部参数和默认值的签名，以及它的文档字符串。WASD Engine 自己的 Session 只读到服务器指令。

#### Token 影响

该指南约 26,300 个字符：服务器指令约 6,100 个，参考约 19,700 个，会话说明约 500 个。包含它以及每个 Blender 工具第一句说明的 `search_game_tools` 结果约 30,100 个字符，只有 agent 阅读它时才进入该 agent 的对话。

#### KV Cache 影响

指南固定不变，因此每次读取都得到相同的文本；它作为工具结果接在 agent 现有请求前缀之后，不会使其失效。

### 工具结果与图像

#### 模型可见内容

每个结果包含一个文本块，`render_preview`、`render` 以及带 `preview` 的 `execute_python` 另附一张图像：渲染出的 PNG 最长边不超过 1,568 像素（`execute_python` 的预览为 `executePreviewMaxEdge` 像素）且文件不超过 3 MiB 时直接使用该文件，否则使用缩小到该边长的副本，格式为 PNG，PNG 仍超过 3 MiB 时改为 JPEG；`render` 的文本会写明副本尺寸。每次工作进程启动后，下一个结果以 `Blender <version> started (<runtime>, Python <python>) with its default scene.` 开头，其中 `<runtime>` 为 `the bpy module that WASD Engine ships`、`bpy module` 或 `Blender app`；首次使用时，它前面还有 bpy 安装或解包提示；bpy 模块无法安装、解包或启动而由已安装的 Blender 代替时，前面同样有相应提示。一次丢失该 Session 场景的停止之后，结果以说明此事的通知开头（[工作进程失败结果](../app-mcp/README.zh.md#model-experience)）。`new_scene` 与 `open_blend` 清除了 `execute_python` 的名称时，其文本末尾会列出这些名称。`run_script` 的结果只有文本：先是其准备 Blender 时的提示（例如首次使用时的安装），然后是该调用的各次运行；它既不启动工作进程，也不报告工作进程的启动。`edit_video` 的结果在文本之外最多附上四张 JPEG 帧拼图，排不下的剪辑以渲染器的消息作为错误结果返回。`build_models` 的结果同样先给出其准备 Blender 时的提示，然后是该调用的概要行、每个模型的各行，以及文件位置和图片内容的说明，并附上每个构建成功的模型的 JPEG 图片，最后是总览图；没有构建成任何模型的调用以同样的文本作为错误结果返回。错误结果携带失败信息：安装失败会说明如何安装 uv 或 Blender，或如何修复随附的运行时，工作进程失败会给出错误码，并在有内容时附上 traceback 和最近的工作进程输出。[MCP 客户端](../../mcp/mcp-client/README.zh.md#model-experience)只在声明支持图像输入的模型路由上准入图像，其他路由收到诊断文本。

#### Token 影响

参数、结果文本和已准入的图像在对话中保留，直到压缩（compaction）。工具限制了文本长度：`scene_info` 最多列出 300 个对象，`execute_python` 最多保留 20,000 个字符的打印输出和异常消息，并把 JSON 超过 50,000 个字符的 `result` 替换为截断预览，`python_api` 最多返回 12,000 个字符，`run_script` 最多列出 64 次运行（每次的最后一行输出最多 200 个字符），并最多引用单次运行输出的 6,000 个字符，`edit_video` 最多显示四张边长不超过 1,568 像素的拼图，`build_models` 为至多 16 个模型各给出几行（构建成功的模型约 350 到 1,100 个字符），并最多显示 16 张图片和一张总览图，服务器会截断任何 JSON 超过 1 MiB 的文本块。图像占用最多：按 Claude 计算图像 token 的方式（约每 750 像素一个），默认尺寸的 `execute_python` 预览单个视角约占 350 个 token，多个视角至多约 790 个，默认 `modelPictureEdge` 下 `build_models` 的图片约占 790 个，其总览图至多约 1,530 个，而 `render_preview` 或 `render` 的图像可占约 1,600 个，这是 Claude 从一张图像读取的上限。一次构建八个模型和一个会失败的脚本并生成总览图的 `build_models` 调用，返回了约 6,600 个字符的文本和约 7,800 个 token 的图像；`pictures: false` 只保留总览图。超过 32 MiB 的工作进程回复（例如对一个巨大自定义属性调用 `object_info`）会变成一条说明请求已完成的错误。

#### KV Cache 影响

仅追加：调用及其结果接在现有请求前缀之后，不会使其失效。

## 已知限制与延后工作

<a id="known-limitations-and-deferred-work"></a>

以下限制描述 Blender 工具当前的不足。

- **连接的 agent 除非指明会话，否则共享一个 Blender** — 通过 WASD Engine 的 MCP 服务器连接、调用时未传入 `session` 的 agent 共用一个打开的场景、Python 命名空间和一组检查点，因此其中一个可能修改或替换另一个的场景，或用 `close_session` 退出它，一次耗时的渲染也会推迟其他 agent 的调用。
- **空闲的 Session 会丢失场景** — Session 的工作进程在 `workerIdleTimeoutMs` 内没有调用时停止，在另一个 Session 等待工作进程时已有 `workerReclaimIdleMs` 没有调用而停止，或在另一个 Session 启动时发现电脑内存不足而停止，未保存的场景随之丢失；该 Session 下一次调用作用于场景的工具时不执行而失败，并说明这一点。
- **没有窗口** — 工具不提供视口、界面，也不提供窗口或区域截图，需要窗口的操作符会失败；`render_preview` 是查看场景的唯一方式，`render` 需要相机。
- **脚本运行只持续一次工具调用** — `run_script` 调用会等待其运行结束，所有运行都在 `toolCallTimeoutMs` 减去 30 s（默认 870 s）之内结束；更长的任务需要更大的预算或多次调用。
- **视频剪辑在一次工具调用内完成** — `edit_video` 在其 `timeout_seconds`（默认 `requestTimeoutMs`，最多 `toolCallTimeoutMs` 减去 30 秒）内渲染；很长或很大的视频可能需要缩小尺寸或分段。
- **模型构建在一次工具调用内完成** — 一次 `build_models` 调用最多构建 16 个模型，这些模型和总览图都在 `toolCallTimeoutMs` 减去 30 s（默认 870 s）之内结束，而其他调用的运行可能占着运行位置；更大的一批需要多次调用。
- **模型构建不制作骨骼绑定** — `wasd_model` 库没有骨架和动画，收尾步骤会拒绝已绑定骨骼的模型，因此游戏通过转动部件来让构建出的模型动起来；需要蒙皮的角色要在 Session 中从其 `.blend` 绑定骨骼，再用 `export_gltf` 导出。
- **Session 只读到精简列表** — WASD Engine 自己的 Session 读到的是服务器指令，其中的 `wasd_model` 函数列表省略了 `remesh` 与 `simplify`、大部分默认值和部分参数，也不含连接的 agent 读到的参考，因为参考会给每个 Session 的系统提示词增加约 19,500 个字符。
- **视频剪辑不使用片段自带的声音** — 片段本身的音频会被略去，因为 `godot_record` 不录制声音；游戏音效以 `sounds` 加入。剪辑不支持画中画、分屏或淡入淡出之外的文字动画，字体为 Blender 的 Inter 和 Noto Sans CJK。
- **Windows 上的脚本运行** — Windows 没有进程组，也不能对运行所监视的管道使用 `poll()`，因此脚本留下继续运行的进程会比该运行存活得更久，在它们让运行的输出保持打开期间，调用会一直等到该运行的时间限制；服务器在运行期间终止时，运行也会继续。
- **重启会丢失未保存的工作** — 崩溃、`requestTimeoutMs` 或 `timeout_seconds` 到期，或正在运行的调用被取消，都会使工作进程停止；场景、Python 命名空间和检查点随之丢失，新的工作进程以 Blender 默认场景启动。
- **只为 Apple 芯片 macOS 与 Windows x64 随附** — Desktop 应用为 Apple 芯片 macOS 随附 `bpy`，使安装后的应用增大约 830 MB，下载增大约 280 MB；Windows x64 则在首次使用时下载 377 MB，不进入安装程序；Web 与 Linux 用 uv 安装 `bpy` 或使用已安装的 Blender。
- **Windows 在首次使用时下载并解包** — Windows 上首次启动 Blender 时会下载 377 MB，再把约 780 MB 解包到 `dataRoot`，工具调用会等待完成，且需要联网一次；网速慢时可能超过一次调用，下一次调用会加入同一个下载，但除此之外没有进度报告。下载失败或服务器重启后不能续传，会从第一个字节重新获取。卸载 WASD Engine 后，解包的运行时仍留在原处；换用新的运行时版本后，首次启动会删除旧版本。EEVEE 渲染（例如 `material` 预览）需要支持 OpenGL 的 GPU，Windows 虚拟机和远程会话可能没有。
- **首次使用耗时且占用空间大** — 没有随附的运行时时，`bpy` 后端在首次工具调用期间安装，该调用会等待安装完成；调用超过 `toolCallTimeoutMs` 时，uv 停止，未完成的环境被删除，下一次调用重新开始安装。新的 `bpyVersion` 或 `pythonVersion` 会安装另一个环境，插件不删除任何可用的环境。
- **bpy 只覆盖四个平台** — PyPI 只为 macOS arm64、Linux x86_64 以及 Windows x64 与 arm64 发布 bpy 5.3.1；在其他平台上 `bpy` 后端失败，`auto` 需要已安装的 Blender。
- **不同版本的已安装 Blender 烘焙结果不同** — `app` 后端运行已安装的任意版本 Blender：Blender 5.2 排布模型纹理图集的方式与 `bpy` 后端默认运行的 bpy 5.3.1 不同，还把面只覆盖了一部分的纹素留给每个 UV 岛周围的边距，而 5.3 会烘焙这些纹素，因此同一脚本的纹理图集和烘焙颜色在两者之间略有差异；无论哪个版本，`finish` 都让边距中的每个纹素取其旁边某一个岛的材质和形状。
- **检查点数量有限** — `undo_steps` 偏好设置（出厂设置为 32）限制 `undo` 能回退多远，`new_scene` 与 `open_blend` 会清除检查点。
- **图像需要支持图像的路由** — 在不支持图像输入的模型路由上，模型收到的是诊断文本，而不是预览和渲染图像。
- **耗时的原生调用会推迟服务器检查** — 察觉服务器终止的工作进程线程需要 Python 的锁，因此当代码处于一次持有该锁的耗时原生调用中（例如运行数分钟的单个操作符）时，Blender 会一直运行到该调用返回。
- **Windows 上察觉服务器终止较晚** — 在 Windows 上，工作进程既没有用于回复管道的 `poll()`，也没有进程组，因此它要等读取下一个请求时才结束，执行的代码所启动的进程会继续运行。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>

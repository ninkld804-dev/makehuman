# 游戏工具

[English](gamedev.md) | 中文

fork 自有的 [`packages/gamedev/`](../../packages/gamedev/README.zh.md) 包组让 agent（智能体）用 Blender、GIMP 与 SuperCollider 制作游戏素材，并用[用户选择的游戏引擎](#game-engines)运行、测试和游玩 Session 的游戏：应用下载的 Godot，或 Unreal Engine：用户安装的版本，或者在没有它的 Mac 上，在用户接受 Epic 的许可条款后由应用下载的 WASD Engine 自己的构建版本。Blender、GIMP 与 SuperCollider 在 MCP 服务器之后无窗口运行；每个服务器把自己的工具提供给每个 Session，并为每个调用这些工具的 Session 运行一个长期运行的应用工作进程。Godot 通过 LibGodot（从不通过已安装的 Godot 编辑器）把每个 Session 的游戏作为独立进程运行，为 agent 提供原生 `godot_*` 工具，并把游戏画面推送到右侧 Sidebar 的 Game 标签页，用户在其中观看和游玩；Unreal Engine 的游戏在同一个标签页中运行，并有原生 `unreal_*` 工具；旁边的「素材」标签页显示项目的图片与模型及其动画和详细信息，原生 `asset_*` 工具让 agent 查找这些素材，并看到该标签页为它们绘制的画面；「音频」标签页播放项目的音效、对白和音乐，原生 `audio_*` 工具让 agent 列出并测量这些声音。原生 `polyhaven_*` 工具在 Poly Haven 资源库中查找 CC0 的 HDRI、纹理和 3D 模型，并把它们下载到游戏项目中；原生 `ambientcg_*` 工具对 ambientCG 的 CC0 PBR 材质、贴花、图集和 HDRI 做同样的事。原生 `elevenlabs_*` 工具为角色查找或克隆声音，并把语音、一次调用制作的全部游戏音效和音乐保存到游戏项目中；音频由 WASDEngine API 用 ElevenLabs 制作；10 秒及以上的纯音乐，在 WASD Engine 自己的服务器有空闲时由 [ACE Music](https://acemusic.ai) v1 Flash 作曲；费用计入已登录账号的套餐。原生 `image_generate` 工具用 Google 的 Nano Banana 3 制作游戏美术、界面元素、概念图和贴图，一次调用即可制作一整套，并可按要求使用透明背景、输出精确尺寸，再保存到游戏项目中，并给出一张带编号的整套总览图；图像由 WASDEngine API 制作，费用同样计入该套餐。原生 `reference_*` 工具在网上为 agent 即将制作的美术查找参考图像、动画和视频封面，并把选中的保存到游戏项目中，一个系统提示词段落让 agent 在制作美术之前收集它们。原生 `devlog_add` 工具维护游戏的开发日志：为每项重要改动在项目的 `devlog/DEVLOG.md` 中记一条带日期的条目，并附上画面上可见改动的视频，一个系统提示词段落要求 agent 在每项这样的改动之后添加一条；“制作开发日志”按钮把选中的条目和片段做成开发日志视频，由新会话用 Blender 的 `edit_video` 完成解说、配乐和剪辑。`game_addons` 工具把精选的第三方 Godot 与 Blender 扩展安装到游戏项目中，只有该项目的 Session 才能以技能形式看到它们的使用指南。项目历史在 agent 回合前后保存每个游戏项目的版本，可在「历史」标签页中恢复版本和撤销回合；用户开启备份后，它通过已登录账号同步游戏，使游戏可以在另一台电脑上继续。一个专门的 MCP 服务器把同样的工具提供给这台电脑上的其他 agent（例如 Claude Code 或 Codex），它们的游戏在同一个 Game 标签页中播放。`feedback_send` 工具让 Session 的 agent 和连接的 agent 向 WASD Engine 团队发送关于 WASD Engine 的反馈，用量报告统计 agent 调用每个游戏工具的频率，并把用户添加的 MCP 服务器的工具作为一个总数统计，用户可以在「设置 › 通用」中关闭它；两者都以已登录账号的身份发送到 WASDEngine 网站。本页说明这些包如何相互连接，以及它们的进程之间交换的格式；配置、工具目录、模型可见文本与限制由各包的 README 说明。

## 组成

WASDEngine 的 patch 文件 [`game-tools.cordis.patch.yml`](../../packages/bundle/web-app/wasdengine/game-tools.cordis.patch.yml) 是 `@deepseek-ai/dsh-web-app` 组合包 `dsh.bundle.patch` 列表的最后一项，因此每个 Web 与 Desktop profile 都会插入其中的各行：下表中的十个工具行、挂载[游戏引擎的选择](#game-engines)的 `game-engines`、挂载[「游戏工具」标签页](#game-tools-tabs)且不接受配置的 `ui-game-tools`、挂载[「素材」标签页与素材工具](#assets-tab)的 `ui-game-assets` 与 `game-assets`、挂载[「音频」标签页与音频工具](#audio-tab)的 `ui-game-audio` 与 `game-audio`、挂载[参考工具](#art-references)的 `art-references`、挂载[画面审查](#graphics-review)的 `graphics-review`，挂载[开发日志](#devlog)的 `devlog`、挂载[项目历史](#project-history)的 `project-history`，以及[供其他 agent 使用的 MCP 服务器](#mcp-server-for-other-agents) `game-mcp` 与其浏览器部分 `ui-game-mcp`。每个应用行把 `dataRoot` 设为 `dshHomePath('<row>')`：该行在 harness 主目录下的文件夹，即 `~/.wasdengine/<row>`；设置了 `DSH_HOME` 时为 `$DSH_HOME/<row>`；`ambientcg` 与 `polyhaven` 行不在那里保存文件，也不设置任何配置；`elevenlabs` 行不在那里保存文件，只设置 `apiOrigin`，即账号登录的 `inferenceOrigin` 的表达式；`image-generation` 行设置同一个 `apiOrigin` 和它的 `dataRoot`，并在其中把经它修改的图像的原始生成结果，以及游戏项目之外的整套总览图保存 7 天。`game-addons` 行还会指定其目录，即 `@deepseek-ai/dsh-web-app` 包的 `wasdengine/addons/`，以及其 Blender 扩展存储目录 `dshHomePath('game-addons', 'blender')`，`blender` 行的 `addonStore` 也指向它。profile patch 用 `- id: <row>` 和 `disabled: true` 关闭某一行，「插件」页面「游戏工具」标签页上的开关写入的也是这一条目；没有 `godot` 行时也没有 Unreal 游戏，因为它们通过该行运行。[FORK.md](../../wasdengine/FORK.md#game-tools) 记录这项 fork 改动，以及合并上游后需要检查的内容。

| 行 | 包 | agent 工具 | 应用进程 |
|---|---|---|---|
| `ambientcg` | [`@deepseek-ai/dsh-ambientcg`](../../packages/gamedev/ambientcg/README.zh.md) | 原生 `ambientcg_search`、`ambientcg_asset` 与 `ambientcg_download` | 无：由 Host 请求 ambientCG API，下载素材的压缩包，并写入从中解出的贴图图片 |
| `blender` | [`@deepseek-ai/dsh-blender`](../../packages/gamedev/blender/README.zh.md) | MCP 服务器 `wasd_blender` 提供的 `mcp__wasd_blender__<tool>` | 每个调用的 Session 一个 Python 工作进程：Desktop 应用随附的（Windows 应用在首次使用时解包）或托管虚拟环境中的 `bpy` 模块，或以后台模式运行的已安装 Blender |
| `elevenlabs` | [`@deepseek-ai/dsh-elevenlabs`](../../packages/gamedev/elevenlabs/README.zh.md) | 原生 `elevenlabs_voices`、`elevenlabs_speech`、`elevenlabs_sound_effect`、`elevenlabs_music`、`elevenlabs_clone_voice` 与 `elevenlabs_delete_voice` | 无：由 Host 用账号令牌请求 WASDEngine API，同时最多请求 `maxConcurrent` 个声音，并剪裁、统一响度和写入音频文件 |
| `game-addons` | [`@deepseek-ai/dsh-game-addons`](../../packages/gamedev/game-addons/README.zh.md) | 原生 `game_addons`，以及以技能形式提供的项目扩展使用指南 | 无：由 Host 下载并解压扩展压缩包、编辑 `project.godot`，并通过 `godot` 行导入项目 |
| `gimp` | [`@deepseek-ai/dsh-gimp`](../../packages/gamedev/gimp/README.zh.md) | MCP 服务器 `wasd_gimp` 提供的 `mcp__wasd_gimp__<tool>` | 每个调用的 Session 一个 GIMP 3 `gimp-console` 进程，以 Python 批处理命令运行工作进程：Desktop 应用在 macOS 与 Windows 上自带的运行时，或已安装的 GIMP 3 |
| `godot` | [`@deepseek-ai/dsh-godot`](../../packages/gamedev/godot/README.zh.md) | 原生 `godot_*` 工具与 `godot` 系统提示词分节，在用户[用 Godot 制作游戏](#game-engines)时提供 | 每个 Session 一个游戏进程：承载 LibGodot 的 `godot_runner` |
| `image-generation` | [`@deepseek-ai/dsh-image-generation`](../../packages/gamedev/image-generation/README.zh.md) | 原生 `image_generate` | 无：由 Host 用账号令牌请求 WASDEngine API，同时最多请求 `maxConcurrent` 张图像，并用 sharp 抠图、调整尺寸、转换和写入图像文件，以及绘制整套图像的总览图 |
| `polyhaven` | [`@deepseek-ai/dsh-polyhaven`](../../packages/gamedev/polyhaven/README.zh.md) | 原生 `polyhaven_search`、`polyhaven_asset` 与 `polyhaven_download` | 无：由 Host 请求 Poly Haven API 并写入下载的文件 |
| `supercollider` | [`@deepseek-ai/dsh-supercollider`](../../packages/gamedev/supercollider/README.zh.md) | MCP 服务器 `wasd_supercollider` 提供的 `mcp__wasd_supercollider__<tool>` | 每个调用的 Session 一个带有一个 sclang 的桥接进程，sclang 为每次渲染离线运行 scsynth：Desktop 应用自带的运行时，或 `sclangPath` 指明的无界面 sclang |
| `unreal` | [`@deepseek-ai/dsh-unreal`](../../packages/gamedev/unreal/README.zh.md) | 原生 `unreal_*` 工具与 `unreal` 系统提示词分节，在用户[用 Unreal Engine 制作游戏](#game-engines)时提供 | 每个 Session 一个由 `godot` 行运行的游戏进程，以及 agent 所处理的每个项目一个无窗口编辑器，二者都来自用户安装的 Unreal Engine |

激活时不安装、不下载，也不启动任何应用，缺失的[所选游戏引擎](#game-engines)除外。Blender、GIMP 与 SuperCollider 行只启动各自的 MCP 服务器进程，由它在第一次工具调用时启动应用；Godot 行只在工具或 Game 标签页请求时才启动游戏，ambientCG、Poly Haven、ElevenLabs 与图像生成行在第一次工具调用时才发出第一个请求，游戏扩展行只在安装扩展时才下载；需要缺失应用的调用会失败，并给出安装步骤，未登录时的 ElevenLabs 或图像生成调用会请用户登录。三个 MCP 服务器都构建在库 [`@deepseek-ai/dsh-app-mcp`](../../packages/gamedev/app-mcp/README.zh.md) 之上。它的 `materializePayload` 把包交给应用的每个脚本或文件夹（例如 Blender 的 `wasd_model` 库及其纹理集）复制到 `<dataRoot>/payload/<digest>/<name>`，其中 `<digest>` 是内容 SHA-256 的前 16 位十六进制数字：对文件取其字节，对文件夹取其中每个文件的路径与字节。之所以需要复制，是因为打包后的 Desktop 应用把包文件放在 `app.asar` 内，只有 Electron 的 `fs` 能够读取；Godot 包用该函数复制自己的两个 GDScript 文件。MCP 服务器名称带有 `wasd_` 前缀，以便与用户自行配置的 `blender`、`gimp` 或 `supercollider` 服务器区分。fork 内置的 `godot-web` skill（技能）说明 Godot 游戏在浏览器中（WASD Engine 发布的游戏在那里运行）的显示和运行方式，其 `godot-project` skill 会在 `godot_*`、`mcp__wasd_blender__*`、`mcp__wasd_gimp__*`、`mcp__wasd_supercollider__*`、`polyhaven_*`、`ambientcg_*`、`elevenlabs_*`、`game_addons` 与 `godot_script` 工具存在时引导 agent 使用它们。

| 进程 | 启动方 | 结束时机 | 通信对象 |
|---|---|---|---|
| Blender、GIMP 或 SuperCollider 的 MCP 服务器，即在 Host 可执行文件下运行的包内构建产物 `lib/worker.js`，源码启动时则是通过 tsx 运行的 `src/worker.ts` | MCP 客户端，依据插件注册的服务器条目启动 | MCP 客户端关闭连接时，例如插件被 dispose（资源释放）之后 | 通过 stdio 与 MCP 客户端通信；通过 stdin 与文件描述符 3 与其工作进程通信 |
| Blender、GIMP 或 SuperCollider 工作进程 | MCP 服务器，在 Session 第一次发现该 Session 没有运行中工作进程的工具调用时启动 | 自行退出、服务器关闭，或服务器因超时、协议违规、调用被取消、`workerIdleTimeoutMs` 内没有调用而停止它、在另一个 Session 的调用等待工作进程时因已有 `workerReclaimIdleMs` 没有调用而停止它、为另一个 Session 的工作进程释放内存而停止它，或在其 Session 的某个工具要求时（如 Blender 的 `close_session`）停止它时 | 与其 MCP 服务器通信；SuperCollider 工作进程还与其 sclang 通信 |
| sclang，以及渲染期间的 scsynth | SuperCollider 工作进程在启动时启动 sclang；sclang 为每次渲染通过 shell 运行 scsynth | sclang 在工作进程关闭其输入、代码让它退出，或工作进程的进程组被停止时结束；scsynth 在其渲染结束时结束 | sclang：通过标准输入与输出和工作进程通信；scsynth：无，sclang 读取其输出文件与日志 |
| Godot 游戏 | `ctx.godot` 通过 `ctx.subprocess` 启动，每次运行一个 | 运行被停止或游戏退出时；连接关闭时 harness 脚本也会退出游戏，`godot_runner` 会随 Host 进程一起退出 | 通过一条回环 TCP 连接与 `ctx.godot` 通信 |
| Godot 导入步骤、脚本检查、脚本或 Web 导出 | `ctx.godot`：导入步骤在运行之前、在项目自上次导入以来有改动的 `godot_check` 或 `godot_script` 之前，以及每次 `ctx.godot.importProject` 调用时启动；检查在每次 `godot_check` 调用时启动；脚本在每次 `godot_script` 调用的每次运行时启动；导出在每次 Web 导出时启动；检查、供其他插件使用的导入与脚本之前的导入，以及导出，最多同时运行 `maxHeadlessProcesses` 个，脚本运行最多同时运行脚本上限个，即 `maxScripts`，按 `scriptMemoryBytes` 与 `scriptCores` 降低 | Godot 完成时，或 `importTimeoutMs`（导出为 `exportTimeoutMs`）到期后 | 无；`ctx.godot` 读取其输出 |

## 应用 MCP 服务器

Blender、GIMP 与 SuperCollider 采用相同的进程模型，由 `@deepseek-ai/dsh-app-mcp` 实现：

1. Host 插件调用 `registerAppMcpPlugin`，它检查插件的路径设置，并在插件生命周期内向 `ctx.mcpManager`（[MCP](mcp.zh.md)）注册一个 stdio 服务器条目。该条目用 Host 自身的可执行文件运行包的服务器入口（在 Desktop 应用中，`ELECTRON_RUN_AS_NODE=1` 使该可执行文件以 Node 运行；源码启动注册 TypeScript 入口时则通过 tsx 运行），并把插件配置作为一个 base64url JSON 参数传入。
2. 服务器入口调用 `runAppMcpServer`。服务器进程响应 MCP 工具发现时不会启动应用，因此无论应用是否已安装，工具都会列出。MCP 客户端以 `mcp__<server>__<tool>` 公开这些工具，并把服务器的说明加入系统提示词。
3. 服务器列出一项实验性能力，使 Host 的 MCP 客户端在每次工具调用中注明发起调用的 Session；子 agent 以自己的 Session 发起调用，未注明 Session 的调用（例如通过[供其他 agent 使用的 MCP 服务器](#mcp-server-for-other-agents)连接的 agent 的调用）共用一个工作进程，已连接 agent 给出 `session` 名称的调用则以该 agent 同名的 Session 发起。Session 的第一次工具调用会准备应用、把工作进程脚本复制出包，并在 `<dataRoot>/workers/` 下该工作进程自己的文件夹中为该 Session 启动一个工作进程；Blender 可能先用 uv 安装 `bpy` 模块，并把用户资源放在工作进程的文件夹中，GIMP 使用其所有工作进程共用的 GIMP 配置目录，SuperCollider 则在工作进程的文件夹中使用用户目录与类库配置。`WorkerPool` 为每个 Session 提供一个 `WorkerSupervisor`，它针对该 Session 的工作进程及其应用状态逐个执行该 Session 的调用，不同 Session 的工作进程同时运行。工作进程逐个启动。`workerIdleTimeoutMs` 内没有调用的工作进程会停止。服务器最多运行[进程上限](#process-limits)对本机允许的工作进程数：拥有工作进程的 Session 达到该数时，其他 Session 的调用按到达顺序等待某个工作进程停止或退出，或等到某个工作进程已有 `workerReclaimIdleMs` 没有调用，此时这类工作进程中最久未用的那个停止，由等待的调用占用其位置；正在运行调用、或在这段时间内运行过调用的工作进程不会为此停止；调用的等待至多持续 `toolCallTimeoutMs` 减去 30 s 后其预算剩下的时间，之后以 `WORKER_TIMEOUT` 失败，不会执行；等待过的调用以完整的预算执行。每次启动都先要求电脑有 `minAvailableMemoryBytes` 的可用内存；不足时，它按最久未使用优先停止其他 Session 的空闲工作进程，没有可停止的工作进程时以 `LOW_MEMORY` 失败。被停止工作进程的 Session 会在下一次调用时得知状态已丢失：每个工具都声明其调用是否需要先前调用留下的状态，需要该状态的工具调用不执行而失败，不需要的工具调用（例如 Blender 的 `new_scene` 或 GIMP 的 `open_image`）在新的工作进程中执行，其结果以该通知开头。关于启动的信息（例如应用版本或首次使用时的安装）会出现在该 Session 下一个工具结果的文本之前。
4. 每个工具向同名的工作进程方法发送一个请求，并把回复转换为文本和图像。Blender 的 `run_script` 则在独立的 Blender 进程中运行 Python 文件，可运行一次或在自己的上限内同时运行多次，并把每次调用的输出和文件保存在 `<dataRoot>/script-runs/` 下的一个文件夹中（[脚本运行](../../packages/gamedev/blender/README.zh.md#script-runs)）；`edit_video` 以同样的方式运行包内的视频渲染器，在 Blender 的视频序列编辑器中把片段、解说和音乐剪成 `.mp4` 文件（[视频剪辑](../../packages/gamedev/blender/README.zh.md#video-edits)）；`build_models` 也以同样的方式运行其驱动脚本，每个模型一次，整批的总览图再一次（[模型构建](../../packages/gamedev/blender/README.zh.md#model-builds)）。工作进程报告的异常不会影响工作进程及其状态。调用期间发生超时、协议违规或退出时，工作进程会被停止，该调用失败并说明工作进程的状态已丢失；工作进程在两次调用之间退出，或正在运行的调用被取消时，该 Session 的下一次调用会像第 3 步所述的停止之后一样得知此事。该 Session 之后第一次实际执行的调用会启动新的工作进程。
5. stdin 关闭、MCP 传输因 stdout 写入失败或收到的消息超出读取缓冲区而自行关闭，或者收到 SIGTERM 或 SIGINT 时，服务器停止其所有工作进程并退出；重复的信号不会中断这一关闭过程。

[app-mcp README](../../packages/gamedev/app-mcp/README.zh.md#use-this-package) 负责说明注册字段、结果上限、错误码与重启规则。

### 工作进程协议

服务器与其工作进程使用协议 1：每行一个 UTF-8 JSON 对象，请求写入工作进程的 stdin，回复写入其文件描述符 3。工作进程的 stdout 与 stderr 只承载应用日志，服务器保留其中最新的 `maxLogBytes` 字节，用于失败消息。

```text
stdin  request  {"id": <integer>, "method": "<method>", "params": {<parameters>}}
fd 3   ready    {"ready": true, "protocol": 1, "app": "<blender, gimp, or supercollider>", "version": "<application version>", "python": "<Python version>"}
fd 3   success  {"id": <integer>, "ok": true, "result": <JSON value>}
fd 3   failure  {"id": <integer>, "ok": false, "error": {"type": "<exception class>", "message": "<text>", "traceback": "<text>"}}
```

- 就绪行必须最先出现在 fd 3 上，并在服务器的就绪期限内到达：Blender 为 `startupTimeoutMs`，GIMP 与 SuperCollider 为 `readyTimeoutMs`。`python` 写明 Blender 与 GIMP 工作进程的 Python 版本；SuperCollider 工作进程省略该字段。工作进程若先退出、写出其他内容或保持沉默，服务器会杀死它，调用以 `WORKER_START_FAILED` 失败。
- 服务器一次只写一个请求，从 1 开始编号，并等待携带该 id 的回复；`traceback` 可选。不是有效回复的行、针对其他 id 的回复，或超过 32 MiB 的行，都会使服务器停止工作进程。
- 方法名就是工具名，只是 `analyze_audio` 发送 `decode_audio`。每个工作进程还都响应 `shutdown` 并随后退出，stdin 关闭时也会退出；Blender 工作进程还响应 `ping`。
- 失败回复报告工作进程在处理请求时捕获的异常，工作进程继续运行。`execute_python` 把 agent 代码抛出的异常放在成功回复中报告，再由工具转换为错误结果。
- `execute_python` 运行 agent 的代码时，Blender 与 GIMP 工作进程都会把 `sys.stdin` 替换为空流，使代码无法读走请求，并在回复中返回代码捕获的 Python 输出。
- 在 POSIX 上，工作进程是其进程组的组长。服务器停止工作进程时，先发送 `shutdown` 请求并关闭 stdin，各宽限期过后再依次向进程组发送 SIGTERM 与 SIGKILL；工作进程无论何时退出，服务器都会向该进程组发送 SIGKILL，以结束工作进程遗留的进程。在 Windows 上，服务器用 `taskkill /T /F` 结束工作进程的进程树。

| | Blender 工作进程 | GIMP 工作进程 |
|---|---|---|
| 脚本 | [`wasd_blender_worker.py`](../../packages/gamedev/blender/py/wasd_blender_worker.py) | [`wasd_gimp_worker.py`](../../packages/gamedev/gimp/py/wasd_gimp_worker.py) |
| 命令 | 使用应用内的 `bpy` 模块时为 `<runtime python> -I -X utf8 -B -u <script>`，使用 Windows 应用解包的或托管环境中的 `bpy` 模块时为 `<python> -I -X utf8 -u <script>`，否则为 `<Blender> --background --factory-startup -noaudio --python-exit-code 1 --python <script>` | `<gimp-console> -n -i -s -c --batch-interpreter=python-fu-eval -b 'import runpy; runpy.run_path("<script>", run_name="__main__")' --quit`，并把 `GIMP3_DIRECTORY` 设为 `<dataRoot>/profile` |
| 请求 | 直接从文件描述符 0 读取，因为 Blender 可能替换 `sys.stdin` | 由 GIMP 的 Python 插件进程读取，该进程继承 stdin 与 fd 3 |
| 退出 | 在 `shutdown` 回复之后执行 `os._exit(0)`，因为某些导出器运行之后，Blender 可能在其退出处理程序中崩溃。stdin 在没有 `shutdown` 请求的情况下结束，或 fd 3 不再有读取方（工作进程中的线程每秒检查一次，请求期间也会检查）时，说明服务器已不存在：工作进程若是进程组的组长，就用 SIGKILL 终止整个进程组，否则直接退出 | 脚本返回，GIMP 通过 `--quit` 退出。在 POSIX 上，插件进程未完成就结束时，一个看门狗进程会杀死 GIMP，因为 GIMP 会继续运行并保持 fd 3 打开 |

<a id="supercollider-bridge"></a>
### SuperCollider 桥接进程

sclang 从终端输入读取命令，也无法捕获其代码输出的文本，因此 SuperCollider 工作进程是位于上述协议与一个 sclang 子进程之间的桥接进程。桥接进程就是服务器入口本身，以 `argv[2]` 中的桥接计划（与服务器选项一样是 base64url JSON 对象）和 `argv[3]` 中的 `--sclang-bridge` 运行。sclang 以 IDE 模式运行，按各自以 ESC（0x1b）结尾的块读取标准输入，其 `XDG_CONFIG_HOME` 与 `XDG_DATA_HOME` 位于 `<dataRoot>/home/` 之下，并使用加入工作类 [`WasdWorker.sc`](../../packages/gamedev/supercollider/sc/WasdWorker.sc) 的类库配置。由于 sclang 字符串字面量最多容纳 8,191 字节，参数通过 `<dataRoot>/scratch/` 中的 JSON 文件传递；回复是 sclang 输出中的行，每行另起一行并以 32 位随机十六进制数字组成的 token 开头：

```text
stdin of sclang   WasdWorker.boot("<token>", "<boot parameters file>")<ESC>
stdout of sclang  <token> READY {"version": "<SuperCollider version>", "helpSource": "<folder>"}
stdin of sclang   WasdWorker.dispatch(<id>, "<method>", "<parameters file>")<ESC>
stdout of sclang  <token> END <id> {"ok": true, "result": {<fields>}}
stdout of sclang  <token> END <id> {"ok": false, "error": {"type": "<error class>", "message": "<text>", "traceback": "<text>"}}
```

- 收到 `READY` 之后，桥接进程写出协议的就绪行，其中 `app` 为 `supercollider`，并带上版本。`READY` 之前的输出留在日志中；在此之前出现的 `ERROR: Command line parse failed` 行表示工作类没有加载，桥接进程随即结束。
- 桥接进程一次发送一个请求。方法名含有小写字母、数字与下划线以外的字符，或字符串含有 NUL 字符时，由桥接进程自己以失败回复。工作类读取每个参数文件后将其删除，在 AppClock 上的 Routine 中运行该方法的处理方法，并在一个换行之后输出回复。
- sclang 在两个回复之间输出的文本属于后一个回复：桥接进程把它作为 `output` 加入结果，或加入失败的 `traceback`，最多保留 20,000 个字符（前后各一半），并去掉一个结尾换行以及每个 `<name> : setting clientID to <n>.` 行。
- 回复了未在等待的请求、回复不是上述形式的 JSON，或在另一个请求等待期间发来请求，都会使桥接进程以退出码 1 结束；sclang 退出时，桥接进程以 sclang 的退出码结束。
- 渲染通过 sclang 的 shell 运行 `exec <scsynth> -N <score> _ <float WAV> <sample rate> WAV float <options> > <log> 2>&1`，对 Desktop 应用自带的运行时还会带上 `-U <plugins>`；工作类输出日志中除 scsynth 启动与数据包提示以外的各行。

<a id="game-engines"></a>
## 游戏引擎

应用不附带任何游戏引擎。`ctx.gameEngines` 是 [`@deepseek-ai/dsh-game-engines`](../../packages/gamedev/game-engines/README.zh.md) 默认导出的服务，它保存用户用 Godot、Unreal Engine 还是两者制作游戏，用户在桌面引导或「设置 › 通用」中做出选择。每个引擎的插件通过 `ctx.gameEngines.provide` 注册自己的引擎如何安装；该服务让缺失的所选引擎得到安装，并向用户显示每个引擎的进展。视图中指明了许可条款的引擎（例如 WASD Engine 自己的 Unreal Engine 构建版本），只有在用户通过仅限所有者的 `gameEngines/acceptTerms` Remote 接受它之后才会安装，provider 的 `accept` 记录这次接受。`ctx.gameEngines.offers` 对某个引擎返回 true 时，其插件向 agent 提供它的工具；插件在启动时以及每次 `game-engines/changed` 事件时查询：所选引擎返回 true，Godot 在用户做出选择之前也返回 true。在没有该服务的 Host 中，agent 获得 Godot 工具。

每个引擎的游戏都是 `ctx.godot` 的运行。其他引擎的插件通过 `ctx.godot.registerEngine` 注册，此后[运行生命周期](#run-lifecycle)、[harness 协议](#harness-protocol)、[进程上限](#process-limits)、[帧流](#frame-stream)和 [Game 标签页](#game-tab)都适用于它的游戏。只有启动和帧流的设置不同：插件的 `open` 给出项目、地图与画面大小，并在需要自己的设置时给出帧流的每秒帧数与宽度，其 `prepare` 代替 Godot 的导入步骤让游戏做好准备，其 `argv` 是命令行，把端口与令牌交给游戏中的 harness。[Godot README](../../packages/gamedev/godot/README.zh.md#other-engines) 说明这些成员，以及 Session 的文件夹如何决定其引擎。

## Godot 运行

`ctx.godot` 是 `@deepseek-ai/dsh-godot` 默认导出的 `GodotController` 服务，拥有 Host 的所有游戏运行。它为每个存活的 Agent 保留一个当前运行，因此每个 Session 都有自己的游戏；已有运行上限个运行尚未结束时（已关闭 Session 的运行在其游戏进程结束前一直计入），除非它可以先停止由 agent 启动、且已闲置 `idleRunStopMs`（没有 Game 标签页显示、也没有请求在用）的游戏，或电脑的可用内存少于 `minAvailableMemoryBytes` 时，它会拒绝启动新的运行（[进程上限](#process-limits)）。agent 的启动会先等待某个运行结束或变得可停止，最多 `runSlotWaitMs`，并等待内存，最多 `memoryWaitMs`；从 Game 标签页发起的启动立即失败。设置为 C# 且含有 C# 脚本的项目，其运行在启动之前就会失败，因为运行时不运行 C#。同一 Session 的启动与停止逐个执行，启动会先停止该 Session 的当前运行，再启动下一个。dispose 某个 Agent 会停止其运行，此后该 Session 没有运行，直到之后的 Agent 启动一个；dispose 插件会停止所有运行，结束所有 follow 流，并取消正在进行的运行时安装。`godot_*` 工具与 Game 标签页的 `godot` Remote 作用于同一组运行。

### 运行时解析

运行会启动第一个能够解析的运行时：

1. 已配置的 `runnerPath` 与 `libgodotPath`。
2. 该包 `libgodot/<platform>-<arch>/` 文件夹中的运行时，只有源码检出会在其中保留运行时，前提是其 `runtime.json` 的格式为 1，所写的版本、平台与架构与当前一致，且其中指定的 runner 与库文件都存在。
3. `<dataRoot>/runtime/<runtimeVersion>/` 中的托管运行时，前提相同。

Desktop 应用和 npm 包中都没有运行时。已配置但不是可用文件的路径属于配置错误，绝不会被跳过。插件从不启动 Godot 编辑器，因为编辑器会在窗口中运行游戏。没有任何运行时可以解析时，如果用户选择了 Godot 或安装正在进行，`godot_run` 与 `godot.run` 会等待托管运行时的安装；否则它们会失败，其消息会指出 Game 标签页的安装操作以及上述设置。

每个 Godot 进程都以 `godot_runner --libgodot <library> --parent-pid <Host process id> -- <Godot arguments>` 启动：runner 承载其进程可以持有的唯一一个 Godot 实例，并在 Host 进程退出时退出。在 macOS 上，游戏的参数包含 `--embedded`，使其无窗口渲染；在 Linux 与 Windows 上，游戏会打开窗口。

托管运行时为[选择了 Godot](#game-engines) 的用户安装，或通过类型为 `libgodot` 的 `godot.installRuntime` 安装。安装从 `runtimeManifestUrl` 获取发布 manifest（元数据清单），其 `version` 必须等于 `runtimeVersion`；按 Node 的命名取 `<platform>-<arch>` 对应的产物（例如 `darwin-arm64`），下载时校验其大小与 SHA-256，用 `tar` 解压到暂存文件夹，写入 `runtime.json`，再在文件锁下把该文件夹重命名到位，并删除之前的安装所下载的旧版本。在 `runtimePlatforms` 未列出的电脑上，它不下载任何内容，运行时视图为 `unsupported`。并发调用方会加入同一次安装，运行时视图会报告安装进度。[BUILD.md](../../wasdengine/libgodot/BUILD.md) 说明 runner、LibGodot 补丁，以及运行时如何构建和发布。

<a id="run-lifecycle"></a>
### 运行生命周期

| 阶段 | 含义 |
|---|---|
| `preparing` | 运行已创建，尚未开始导入步骤或启动 |
| `importing` | 导入步骤正在运行，或其他引擎的游戏正在做准备，例如构建其代码 |
| `starting` | 游戏进程正在运行，`ctx.godot` 等待 harness 握手 |
| `running`、`paused` | harness 脚本已连接；由其最新的 `status` 消息，或暂停、恢复、单步请求的回答决定处于哪一种 |
| `exited` | 终态：运行被停止，或游戏以退出码 0 退出 |
| `crashed` | 终态：握手之后进程以其他方式结束，或在关闭连接后仍运行了 `stopGraceMs` |
| `failed` | 终态：启动在握手之前结束 |

通过 `godot_run`、`godot_play` 或 `godot.run` 启动时，依次执行以下步骤；`godot.run` 会先恢复没有存活 Agent 的 Session。握手之前的失败会使运行以 `failed` 结束；其 `message` 说明失败原因，并引用游戏进程输出的最后至多 20 行。

1. 查找项目：`project` 参数，即相对于 Session 工作目录的文件夹或 `project.godot` 路径；未给出时，在工作目录下至多三层文件夹内，按名称顺序广度优先查找最浅的 `project.godot`，并跳过 `.git`、`node_modules`、`.godot` 与 `.agents`。`scene` 必须指向已存在的 `res://` 文件，或是 `uid://` 引用。
2. 解析运行时，把 `wasd_harness.gd` 与 `wasd_check.gd` 复制出包，停止该 Session 的当前运行，并检查运行数量上限。
3. 设置了 `importBeforeRun` 时，等待 Host 对该项目的其他导入步骤、检查和 Web 导出结束，然后在 `importTimeoutMs` 内运行 `--headless --path <project> --import`。其中以 `ERROR:`、`SCRIPT ERROR:`、`SHADER ERROR:` 与 `WARNING:` 开头的行会成为 `import` 日志条目；非零退出会追加一条警告，说明导入的资源可能不完整，启动继续进行。
4. 在 `127.0.0.1` 的临时端口上监听，并生成一个由 32 位十六进制数字组成的令牌。
5. 在项目文件夹中用下方的 Godot 参数启动游戏，不带 `ELECTRON_RUN_AS_NODE`，stdout 与 stderr 各至多收集 `processOutputBytes` 字节。
6. 在 `startTimeoutMs` 内，harness 脚本按 [harness 协议](#harness-protocol)所述连接并完成认证，运行随即变为 `running`。

```text
--path <project> [--embedded] --script <wasd_harness.gd> [--audio-driver Dummy] [--rendering-method gl_compatibility] [--resolution <width>x<height>]
  -- --wasd-port=<port> --wasd-token=<token> [--wasd-scene=<scene>]
```

`--audio-driver Dummy` 使运行静音。agent 启动的运行默认静音，除非调用另行指定，或关闭了 `agentRunsMuted`；Game 标签页启动的运行会播放音频，除非其请求设置了 `muted`。`--rendering-method gl_compatibility` 让设置了 `web` 的请求使用游戏 Web 构建所用的兼容性渲染器渲染，无论项目使用哪种渲染器。

`godot_stop`、`godot.stop`、重启与 dispose 以相同方式停止运行：`ctx.godot` 发送 `quit`，至多等待 `stopGraceMs` 让进程退出，然后中止进程，由子进程服务终止它，并在进程消失后才结束。

<a id="harness-protocol"></a>
### harness 协议

[`runtime/wasd_harness.gd`](../../packages/gamedev/godot/runtime/wasd_harness.gd) 是游戏的主循环，即由 `--script` 加载的 `SceneTree` 脚本。它打开 `--wasd-scene` 或项目的主场景，照常加载 autoload，在游戏暂停时继续处理，通过 `Logger` 捕获每条打印的消息与引擎错误，并为 `ctx.godot` 提供一条回环 TCP 连接。该脚本从其 payload 副本运行，位于项目之外。两个方向的消息都使用以下分帧格式：

```text
message   u32 LE length N (1 to 64 MiB), then N bytes: u8 kind, payload
kind 1    UTF-8 JSON object                                            both directions
kind 2    u32 LE seq, u16 LE width, u16 LE height, PNG or JPEG bytes   harness to Host: a streamed frame
kind 3    u32 LE request id, PNG or JPEG bytes                         harness to Host: a screenshot image
kind 4    u32 LE recording id, u32 LE frame, u32 LE milliseconds,
          u16 LE width, u16 LE height, JPEG bytes                      harness to Host: a frame of a recording
kind 5    u32 LE request id, LE f32 samples, left and right interleaved   harness to Host: an audio capture
```

- harness 连接 `127.0.0.1` 上由 `--wasd-port` 指定的端口，并首先发送 `hello`。在连接出示本次运行的令牌之前，`ctx.godot` 在该连接上只接受至多 64 KiB 的消息；收到 `token` 经恒定时间比较相符的 `hello` 以外的任何内容，都会销毁该连接；它按读取每条消息时生效的上限衡量该消息，因此同一次读取中 `hello` 之后的消息可以使用 64 MiB 的上限。`protocol` 不同的 `hello` 会使启动失败。
- 握手完成后，`ctx.godot` 关闭监听器与其他所有连接。
- 连接关闭或写入失败时，harness 会退出游戏。

| `type` | 字段 | 发送时机 |
|---|---|---|
| `hello` | `protocol`（3）、`token`、`pid`、`godot`（Godot 版本字符串，或其他引擎的名称与版本，例如 `Unreal Engine 5.9.0`）、`project`（`application/config/name`）、`mainScene`、`displayServer`、`renderingDriver`、`renderingMethod`、`width`、`height`；游戏绘制到 macOS 嵌入式显示服务器的图层时，还有 `layer`：其 CAContext `context`，以及每个图层点对应的游戏窗口像素数 `scale`；`wasdRuntime`，即运行时是否带有 WASD Engine 的 LibGodot 构建中的 `WASDEngineRuntime` 单例 | 最先发送，仅一次 |
| `status` | `frame`、`fps`、`paused`、`scene`（当前场景的 `res://` 文件；第一帧中，游戏打开的场景尚未成为当前场景时，为该场景的文件；否则为空）、`mouseMode`、`width`、`height`、`droppedLogs` | 每秒一次，以及当前场景或鼠标模式发生变化的那一帧 |
| `busy` | `frame`，即最近一次开始 `_process` 的帧，以及 `ms`，即此后经过的毫秒数 | 主循环已有一秒没有进入 harness 的 `_process` 时，由 harness 的一个线程每秒发送一次；其余消息都来自主循环 |
| `logs` | `entries`，每项含 `level`、`message`、`time_ms`，以及已知时的 `file`、`line`、`function`、`code`，和由 `function`、`file`、`line` 组成的 `backtrace` 帧 | 每个有新条目的帧；连接建立之前记录的条目在连接打开后发送 |
| `result` | `id`、`ok`、`ok` 为 false 时的 `error`，以及该请求的结果字段 | 回答请求时 |
| `exit` | `cause`，即游戏退出的原因：`window` 为窗口被关闭，`game` 为游戏自己的代码，`host` 为 Host 的 `quit` | 游戏退出时最后发送 |

harness 日志记录器至多保留 4,000 条未发送条目，超出时丢弃最旧的条目，并在 `droppedLogs` 中计数。其级别为：打印的消息使用 `stdout` 与 `stderr`，引擎错误使用 `error`、`warning`、`script_error` 与 `shader_error`。

`ctx.godot` 以 kind 1 对象发送请求，每个请求带有 `type` 与整数 `id`，`id` 在每次运行内从 1 开始编号：

| `type` | 参数 | 结果字段 | `ctx.godot` 中的期限 |
|---|---|---|---|
| `stream` | `fps`（0 表示停止；至多 60）、`quality`（JPEG 质量，0.1 到 1）、`maxWidth`（64 到 4,096）、`lossless`（准备 PNG 帧跟得上 `fps` 时发送 PNG 帧） | `fps`、`quality`、`maxWidth`、`lossless` | `requestTimeoutMs` |
| `pace` | `maxFps`（0 恢复游戏自身的 `Engine.max_fps`；否则为上限，游戏自身的上限更低时取后者）；可选的 `present`，即游戏是否向其窗口呈现帧 | `maxFps`，即生效后的 `Engine.max_fps`；`presenting` | `requestTimeoutMs` |
| `screenshot` | `format`（`png` 或 `jpeg`）、`maxWidth`、`quality` | `format`、`width`、`height`、`windowWidth`、`windowHeight`、`frame`、`paused`，以及一张带请求 id 的 kind 3 图像 | `requestTimeoutMs` |
| `input` | `events`，见[输入事件](#input-events)；可选的 `timeoutMs` | `events`、`frames`、`seconds`（实际时间）、`frame`、`timedOut`、`cancelled` | 无；agent 的序列携带 `timeoutMs`，即其等待时间、按每秒 10 帧计的每个等待一帧与开始的一帧，再加上 `requestTimeoutMs`；Game 标签页的输入不携带 |
| `pause`、`resume` | 无 | `paused`、`frame` | `requestTimeoutMs` |
| `step` | `frames`（1 到 100,000）；可选的 `timeoutMs` | `frames`、`seconds`、`frame`、`paused`、`timedOut`、`cancelled` | 无；它携带 `timeoutMs`，即按每秒 10 帧计的帧数加上 `requestTimeoutMs` |
| `wait` | `frames` 或 `seconds`；可选的 `timeoutMs` | `frames`、`seconds`、`frame`、`paused`、`timedOut`、`cancelled` | 无；它携带 `timeoutMs`，即其秒数（或按每秒 10 帧计的帧数）加上 `requestTimeoutMs` |
| `eval` | `expression`、`node` | `value`、`valueType` | `requestTimeoutMs` |
| `tree` | `node`、`depth`（0 到 64，默认 6）、`maxNodes`（1 到 5,000，默认 400） | `tree`、`truncated` | `requestTimeoutMs` |
| `locate` | `target`：控件的文本，或以 `/` 开头的节点路径 | `found` 及 `path`、`class`、`text`、`x` 与 `y`（控件中心的窗口像素坐标）和 `disabled`；或 `found: false` 及 `reason`（`no_match`、`missing`、`not_control`、`elsewhere`、`hidden`）；两者都带有 `buttons`，即至多 20 个可见按钮的文本 | `requestTimeoutMs` |
| `performance` | 测量帧的 `seconds`（0.1 到 60），其后剖析脚本的 `scriptSeconds`（0 到 60）；可选的 `timeoutMs` | `seconds`、`frames`、`droppedFrames`、`pausedFrames`、`physicsSteps`、`streamedFrames`、逐帧的 `series`、`monitorsStart`、`monitorsEnd`、`custom`、`nodes`、`context`、`scriptProfiler`、`scripts`、`scriptSeconds`、`scriptFrames`、`timedOut`、`cancelled` | 无；它携带两个时间窗的 `timeoutMs` 再加 `requestTimeoutMs` |
| `audio` | 音频的 `seconds`（0.05 到 120）；可选的 `timeoutMs` | `sampleRate`、`channels`（2）、`frames`、`seconds`、`droppedFrames`、`masterVolumes`、`masterBypassed`、`detached`、`driver`、`outputLatencyMs`、`startFrame`、`frame`、`buses`、`players`、`morePlayers`、`timedOut`、`cancelled`，以及带请求 id 的 kind 5 采集 | 无；它携带其秒数的 `timeoutMs` 再加 `requestTimeoutMs` |
| `cancel` | `request`，即待处理的 `wait`、`step`、`input`、`eval`、`performance` 或 `audio` 请求的 id | `cancelled` | 不等待 |
| `quit` | `exitCode` | `quitting` | 不等待 |

- 被拒绝的请求以 `ok: false` 回答，并附带 `error` 文本；未知的 `type` 会被拒绝。
- 没有期限的请求，在 `ctx.godot` 等待期间若 harness 连续 `requestTimeoutMs` 没有发送任何内容，仍会失败；帧、状态、日志与 `busy` 都算作活动。有 `busy` 报告到达时，有期限的请求会等待主循环再次运行，而不是在期限到达时失败；一旦这些报告表明一帧已忙碌 `busyTimeoutMs`，所有等待中的请求都会失败，在另一条消息结束这一帧之前发出的请求也是如此。`ctx.godot` 放弃一个等待、单步或输入请求时（因为其调用方已中止，或 harness 已沉默或一直忙碌），除非运行正在停止，否则会发送带该请求 id 的 `cancel`。
- 截图回答在其 JSON 结果与图像都到达后才算完整，两者顺序不限；音频回答与其采集也是如此。截图与帧以像素尺寸显示游戏窗口：根视口位于项目的拉伸模式与宽高比放置它的位置，窗口显示黑边的地方为黑色，因此在完整尺寸下，图像像素就是同一位置的窗口像素。harness 随后把图像缩小到宽度至多 `maxWidth` 像素，并以每秒实际时间至多 `fps` 帧推流，游戏暂停或 `Engine.time_scale` 为 0 时也是如此。
- `step` 让游戏恢复运行，运行指定的帧数，然后暂停它；`pause`、`resume` 或更新的 `step` 会以 `cancelled: true` 结束正在进行的单步，游戏在 `pause` 之后保持暂停，在其余情况下保持运行。`wait` 计入其到达之后运行的帧，而其 `seconds` 只计入未暂停的游戏时间，该时间受 `Engine.time_scale` 缩放。带 `timeoutMs` 的 `wait`、`step` 或 `input` 请求在其到达后经过这么多毫秒的实际时间时结束（一帧第一秒之后的时间不计入），以 `timedOut: true` 回答已运行的部分；以这种方式结束的单步会暂停游戏。`cancel` 以同样的方式、以 `cancelled: true` 结束 id 为 `request` 的待处理请求，并以 `cancelled` 回答是否有这样的请求在等待。运行到结束的请求把 `timedOut` 与 `cancelled` 都回答为 false。
- `eval` 以输入 `tree`、`root` 与 `scene`（当前场景）解析 Godot `Expression`，并在 `node` 上运行；未给出 `node` 时在当前场景上运行。
- `performance` 先在 `seconds` 内测量帧；`scriptSeconds` 为正且运行时带有 `WASDEngineRuntime` 单例时，再用 `scriptSeconds` 剖析脚本，并以 `[签名, 调用次数, 总微秒数, 自身微秒数]` 条目回答 `scripts`，引擎方法的条目紧跟在调用它的函数之后，不含 harness 自身的函数。`audio` 用 Master 总线效果链末尾的 `AudioEffectCapture` 采集该总线的混音，采集在总线音量之前，`masterVolumes` 以 `[采集的帧, 音量 dB, 是否静音]` 列出开始时以及每次变化后的音量。两者都像 `wait` 一样在其 `timeoutMs` 到达或收到 `cancel` 时提前结束，并以截至当时测得或采集到的内容作答。
- `ctx.godot` 以 `id` 0 发送 `quit`，并且不等待其回答。
- `locate` 最多访问 50,000 个节点（包括内部子节点），范围是根视口以及 Godot 嵌入游戏窗口中的可见窗口（例如对话框和弹出菜单），并跳过其他视口，结果中用 `elsewhere` 指出；文本匹配的优先级依次为：完全匹配的按钮、完全匹配的控件、忽略大小写匹配的按钮、忽略大小写匹配的控件，同等匹配时以树顺序中的最后一个为准。
- harness 在每次应答之前清空其日志缓冲区，因此请求的代码打印的行会先于其应答到达 Host。因错误而停止的 `eval` 代码，其错误应答带有 `script`，即消息中所列条目所属的 `res://wasd_eval_<n>.gd` 路径；工具在结尾报告中恰好略去这些条目。编译为单个表达式、且唯一错误为 `Trying to get a return value of a method that returns "void"` 的 `eval` 代码应答 null，该错误也不会留在日志中。等待中的 `eval` 代码在其 `timeoutMs` 过去或有 `cancel` 指名它时以错误作答，并继续运行，除非其请求带有 `stoppable: true`（`godot_play` 发送步骤的代码时即如此）：此时 harness 释放运行该代码的节点，代码在其等待处结束。
- **无人显示的游戏的帧率。** 无窗口游戏连接后、其最后一个视图结束后，或其最后一个请求结束后经过 `hiddenDelayMs`（默认 30 秒），`ctx.godot` 会向它发送带 `hiddenFps`（默认 10）的 `pace`。视图是指“游戏”标签页显示运行画面期间持有的 `godot.view` 流，或帧流。新视图以及除 `pace` 与 `stream` 之外的任何请求都会先发送 `maxFps` 为 0 的 `pace`，因此请求以游戏自身的帧率运行。有窗口的游戏（Linux 与 Windows 上）从不受此限制。
- **无人显示的游戏的呈现。** 无窗口游戏只在有显示器显示它时呈现其帧：显示器即“游戏”标签页显示运行画面期间持有的 `godot.view` 流。没有显示时，`ctx.godot` 发送带 `present: false` 的 `pace`，harness 把根视口从屏幕上分离，让它每帧更新到其纹理中（截图与帧流读取该纹理），并把 `Engine.max_fps` 限制为屏幕的刷新率，与呈现时的节奏相同。呈现要等待窗口服务器，而另一个进程大量呈现帧时，窗口服务器会迟迟才归还窗口的帧，因此在另一个呈现帧的游戏旁边呈现的游戏会一次卡顿数百毫秒。

<a id="input-events"></a>
### 输入事件

`GodotInputEvent` 是一个以游戏窗口像素为坐标单位的输入事件。`godot_input` 工具、`godot.input` Remote 方法与 harness 共用它。

| 事件 | 字段 | harness 中的效果 |
|---|---|---|
| `key` | `key`，即 Godot 的 `OS.find_keycode_from_string` 接受的名称（例如 `W`、`Space`、`Left` 或 `Enter`），或 `keycode`；`pressed`；可选的 `echo`、`unicode` 与 `hold` | 一个 `InputEventKey`，其 keycode、物理 keycode 与按键标签均为该键 |
| `text` | `text` | 每个字符一次带 `unicode` 的按下与释放 |
| `mouse_button` | `button`（`left`、`right`、`middle`、`wheel_up`、`wheel_down`、`wheel_left` 或 `wheel_right`）、`pressed`、`x`、`y`；可选的 `double`、`factor` 与 `hold` | 该位置上的一个 `InputEventMouseButton`，带更新后的按键掩码 |
| `mouse_motion` | `x`、`y`；可选的 `dx` 与 `dy` | 一个相对运动为 `dx` 与 `dy` 的 `InputEventMouseMotion` |
| `action` | `action`（输入映射中的动作）、`pressed`；可选的 `strength`（0 到 1）与 `hold` | 一个 `InputEventAction` |
| `joy_button` | `button`、`pressed`；可选的 `device` | 一个 `InputEventJoypadButton` |
| `joy_axis` | `axis`、`value`（−1 到 1）；可选的 `device` | 一个 `InputEventJoypadMotion` |
| `focus` | `focused` | 应用获得焦点或失去焦点的通知 |
| `{"wait": <seconds>}` | 无 | 让序列的其余部分等待指定秒数的实际时间 |

键盘与鼠标事件还接受 `shift`、`ctrl`、`alt` 与 `meta`。

- `ctx.godot` 在事件进入的位置校验事件，即 `godot_input`、`godot_play`、`godot_record`、`godot_audio` 与 `godot.input`：一次调用携带 1 到 256 个事件，未知字段会被拒绝，`key` 事件需要 `key` 或 `keycode`，数值必须有限。`godot_input` 的 schema 提供除 `focus` 以外的所有类型。工具的 `mouse_motion` 需要同时给出 `x` 与 `y`，或给出 `dx` 或 `dy`；只给出 `dx` 或 `dy` 的移动发生在窗口中心。
- `godot_input`、`godot_record` 与 `godot_audio` 把指针坐标视为该 Session 最新截图中的像素（该截图可以来自当前运行，也可以来自窗口尺寸相同的较早运行，例如重启之前的运行），并按 `windowWidth / width` 与 `windowHeight / height` 缩放；Session 中没有任何截图时，以及指定 `coordinate_space: "window"` 时，原样传递；最新截图所属窗口的尺寸不同时，带位置的事件会被拒绝并给出两个尺寸，只有 `dx` 与 `dy` 的 `mouse_motion` 则按窗口像素处理。`godot_play` 使用窗口像素。
- harness 按到达顺序一次运行一个序列。它按顺序应用事件，遇到每个 `wait` 时等待，并在最后一个事件应用后回答；无法应用的事件（例如未知的键名或输入动作）会使请求失败，此前的事件已经生效。`hold` 在按下后经过指定秒数的实际时间安排对应的释放，不会阻塞序列。提前结束或失败的序列会释放它按下且尚未释放的键、鼠标按钮、输入动作与手柄按钮，包括 `hold` 本应稍后释放的那些；提前结束时，`events` 回答已运行的事件数。
- Game 标签页的输入通过 `godot.input` 到达运行，该方法不等待游戏即返回。`ctx.godot` 为每个运行同时只保留一个进行中的 `input` 请求，并把之后的事件排在其后：连续的 `mouse_motion` 事件合并为一个，取最新位置并累加位移；排队事件超过 256 个时丢弃最旧的事件。来自 agent 与来自 Game 标签页的序列共用 harness 的顺序。Game 标签页的请求不携带 `timeoutMs`，因此排在 agent 序列之后的一批输入（包括其中的释放）仍会在该序列结束后运行，该序列最迟在其时限到达时结束。

### 日志

每个运行在一个由 `GodotLogEntry` 值组成的环形缓冲区中保留最新的 `maxLogEntries` 条条目。同一个序列为插件所有运行的条目编号，因此游标可以跨运行排列条目。

| 字段 | 含义 |
|---|---|
| `seq` | Host 范围内的序号 |
| `runId` | 记录该条目的运行 |
| `source` | 来自 harness 日志记录器的 `game`、来自游戏进程输出的 `process`，或来自导入步骤的 `import`；该类型还允许 `check`，但 `godot_check` 在其工具结果中报告，不写入任何条目 |
| `level` | `stdout`、`stderr`、`warning`、`error`、`script_error` 或 `shader_error` |
| `message` | 文本；更长的消息保留前 4,000 个字符 |
| `file`、`line`、`function` | 已知时的位置 |
| `backtrace` | 脚本调用帧，最近的调用在前 |
| `time` | Host 接收时间，单位为自 epoch 起的毫秒数 |

启动失败时，以及连接关闭之后，游戏进程的输出会成为 `process` 条目；harness 连接期间，由其日志记录器报告游戏的输出。`error`、`script_error` 与 `shader_error` 条目计入运行的 `errorCount`，`warning` 条目计入其 `warningCount`。每个 Godot 工具结果至多列出自该 Session 上一次 Godot 工具调用以来记录的 10 组相同的错误与警告（无论由导入步骤还是游戏记录），并统计其余条目的数量。它先列出某次运行在被重启替换之前记录、尚无结果给出的错误与警告，并统计运行的日志写满后丢弃、尚无结果给出的错误与警告的数量；只有既无可列也无可计时，游戏运行期间才写明 `No new errors or warnings.`；`godot_stop` 不列出引擎在关闭时打印的内容；工具由[包 README](../../packages/gamedev/godot/README.zh.md) 说明。

### 脚本检查

脚本通过项目的导入数据解析 `class_name` 类、`uid://` 路径和已导入的资源，因此，当这些数据可能比项目文件旧时，`godot_check` 会先运行运行前的导入步骤，即在 `importTimeoutMs` 内运行 `--headless --path <project> --import`：插件加载以来该项目还没有开始过以退出码 0 结束的导入、项目数据文件夹中缺少类缓存 `global_script_class_cache.cfg`，或者导入读取的某个文件的修改时间或状态变更时间晚于最近一次这样的导入的开始时间。对项目的遍历跳过 Godot 导入所跳过的内容，[包 README](../../packages/gamedev/godot/README.zh.md#tools) 列出了这些内容。导入异常退出或超时时，检查不会失败，而是在结果开头加一条警告。`ctx.godot` 逐个执行同一项目的导入步骤、检查和 Web 导出，并在内存中保存这些开始时间。

随后，检查不运行游戏，而是在一个无界面进程中加载脚本：`--headless --path <project> --script <wasd_check.gd> -- <res:// paths>`，至多 400 个脚本，期限为 `importTimeoutMs`。[`wasd_check.gd`](../../packages/gamedev/godot/runtime/wasd_check.gd) 绕过资源缓存加载每个脚本；脚本位于 `res://addons/` 下的某个文件夹中时，先加载 `plugin.cfg` 指定的脚本，就像编辑器先加载扩展的插件一样；并为每个脚本打印一行；`ctx.godot` 读取以该标记开头的行：

```text
WASD_CHECK {"path": "<res path>", "loaded": <boolean>, "errors": [{"level": "<level>", "message": "<text>", "file": "<res path>", "line": <line>, "function": "<name>"}]}
```

某个脚本因进程崩溃或超时而没有对应的行时，检查失败，并附带进程输出的末尾。

检查是一个不创建任何 autoload 的 `SceneTree` 脚本：在 Godot 创建项目的 autoload 之前，它把每个 autoload 条目指向自身，由于它不是 `Node`，Godot 拒绝实例化它，并在第一次加载之前恢复这些条目。单例 autoload 名称保持注册，因此使用它们的脚本可以编译；分析器根据脚本 autoload 的脚本确定其类型，把场景 autoload 视为 `Node`。不会运行任何 autoload 的 `_init`、`_ready` 或 `_process`；加载会运行被加载脚本的静态初始化代码，Godot 会创建项目声明为全局类的自定义资源加载器与保存器。

<a id="process-limits"></a>
## 进程上限

Blender、GIMP 与 SuperCollider 的工作进程以及 Godot 游戏都是完整的应用程序进程。在 Apple M5 Max 上用 Desktop 应用随附的运行时测得：Blender 工作进程构建并预览小场景时占用 0.3 到 0.5 GiB 内存，以 1280×720 进行 Cycles 渲染时为 1.9 GiB，场景有 130 万个面时为 2.9 GiB，预览该场景时为 4.1 GiB；GIMP 工作进程处理 1024 像素的图像时占用 0.6 到 0.9 GiB，处理 4096 像素的图像时最多 3 GiB；SuperCollider 工作进程（sclang 及其桥接进程与 scsynth）约 0.3 GiB。渲染以及对大图像的滤镜会在数秒内使用多个逻辑处理器，其余工作约使用一个。在 Apple M3 Pro 上，一个小型 3D 项目的游戏占用 0.9 GiB。每类进程都按运行 Host 的电脑确定上限。`@deepseek-ai/dsh-app-mcp` 的 `processLimit` 取以下三者中最小的一个：配置的上限（各应用程序的 `maxWorkers`、Godot 的 `maxRuns`）、电脑物理内存除以每个进程所需内存（`workerMemoryBytes`、`runMemoryBytes`）并四舍五入的整数、逻辑处理器数除以每个进程所需处理器数（`workerCores`、`runCores`）并向下取整的整数；上限至少为 1。默认每个进程为 8 GiB 与 4 个逻辑处理器。WASD Engine 的游戏工具在 `packages/bundle/web-app/wasdengine/game-tools.cordis.patch.yml` 中按上述测量设定每个工作进程所得：Blender 工作进程为 3 GiB 与 2 个逻辑处理器，其 `wasd_model` 烘焙因此使用 2 个线程；GIMP 或 SuperCollider 工作进程为 1 GiB 与 1 个逻辑处理器；Godot 游戏保持默认值。`maxWorkers` 与 `maxRuns` 取默认值 4 时：

| 电脑 | Blender 工作进程 | GIMP 或 SuperCollider 工作进程 | 游戏 |
|---|---|---|---|
| 8 GiB 内存，4 个逻辑处理器 | 2 | 4 | 1 |
| 8 GiB，8 个逻辑处理器 | 3 | 4 | 1 |
| 16 GiB，8 个逻辑处理器 | 4 | 4 | 2 |
| 32 GiB，16 个逻辑处理器 | 4 | 4 | 4 |

每次启动工作进程、游戏、脚本检查、脚本、供其他插件使用的导入或 Web 导出之前，启动方都会读取操作系统报告的可用内存 `process.availableMemory()`。它少于 `minAvailableMemoryBytes`（默认 1 GiB）时，应用程序服务器会按最久未使用优先停止本应用程序其他 Session 的空闲工作进程；仍然不足时，启动以 `LOW_MEMORY` 或 `godot/low-memory` 失败。Godot 的 agent 游戏启动、脚本检查、脚本、导入、导出与实例组会先每隔 `memoryRecheckMs` 再检查一次，最多 `memoryWaitMs`（默认 60 秒），内存一直不足时才失败。该数值涵盖整台电脑，因此每个游戏工具的进程与其他程序都计入其中，而上限按应用程序分别计算。Godot 最多同时运行 `maxHeadlessProcesses` 个脚本检查、Web 导出与 Web 检查，之后的按顺序等待其中一个结束。Web 检查以 Web 检查模式运行桌面应用自身的 Electron，Godot 包 README 的 [Web 检查](../../packages/gamedev/godot/README.zh.md#web-check)对此有说明；内存检查像对待导出一样计入它。

所有调用方都受同样的上限约束：Host 的 Session、各自算作独立 Session 的子 agent，以及通过[供其他 agent 使用的 MCP 服务器](#mcp-server-for-other-agents)连接的 agent，它们的调用都到达同样的工作进程池和同一个 `ctx.godot`；该服务器的指令不写明这类上限，否则 agent 会分批轮流启动辅助 agent，因此辅助 agent 的调用可能要等待其他 agent 占用的工作进程（[服务器指令](../../packages/gamedev/game-mcp/README.zh.md#server-instructions)）。字段与拒绝由 [app-mcp README](../../packages/gamedev/app-mcp/README.zh.md#one-worker-per-session) 与 [Godot README](../../packages/gamedev/godot/README.zh.md#game-runs) 负责说明。

<a id="frame-stream"></a>
## 帧流

`GET /api/godot.frames?session=<SessionId>&run=<runId>` 以流的形式发送一次运行的帧。存在 Connection 服务时，`ctx.godot` 把它注册为精确的 `ctx.connection.fetch` 路由，Connection 对非所有者的 Peer 回答 403。缺少 `session` 或 `run`，或其为空时，该路由回答 400；除非该运行是 Session 的当前运行且尚未结束，否则回答 404；其余情况以 `application/octet-stream` 回答 200。每个回答都带有 `Cache-Control: no-store, no-transform` 与 `X-Content-Type-Options: nosniff`。响应体是一串记录：

```text
record    u32 LE image length, u16 LE width, u16 LE height, u32 LE seq, PNG or JPEG bytes
```

记录头把长度放在最前、序号放在最后，与 harness 的 kind 2 载荷不同。

- 至少有一个帧响应处于打开状态时，运行会请求 harness 以 `streamFps`、`streamQuality`、`streamMaxWidth` 与 `streamLossless`，或其他引擎的游戏自己的帧率与宽度，推送帧；最后一个响应关闭时，运行发送 `fps` 为 0 的 `stream`。
- harness 从根视口的纹理取得每一帧。有 RenderingDevice 时，它在渲染线程上调用 `RenderingDevice.texture_get_data_async`，几帧后收到 8 位 RGBA 像素；在兼容性渲染器上，以及纹理为其他格式时，它在主线程上调用 `Texture2D.get_image()`。一个 `WorkerThreadPool` 任务负责转换、缩放该帧并加边条，然后编码：`lossless` 开启且准备一帧 PNG 最多用 1/`fps` 秒时编码为 PNG 文件，否则编码为质量为 `quality` 的 JPEG 文件。同一时间只有一次复制和一次编码，两者相互重叠。[包 README](../../packages/gamedev/godot/README.zh.md#remote-and-frames) 说明推流何时在 PNG 与 JPEG 之间切换。
- 发往 Host 的每条消息都在队列中等待，并在连接能接收时通过 `StreamPeerTCP.put_partial_data` 发出，因此游戏主线程从不等待 Host；队列中仍有字节时 harness 不开始新的一帧，退出时则等待连接，发出剩余的消息。
- 响应体只在读取方请求时才产生记录：读取方取走上一条记录之前到达的帧会替换它，因此读取较慢的一方总能收到最新的帧。
- 运行结束或请求被中止时，响应体结束。

<a id="game-tab"></a>
## Game 标签页

包的 `./client` 导出是一个 Web 平台插件，它先挂载生成的 `godot` Remote，再注册以下内容：

- 右侧 Sidebar 标签页类型 `godot-game`，其 kind 为 `godot`，具有内置优先级，隐藏时保持挂载，并带有一个顺序为 1 的引导条目，即引导页的第一张卡片，由 `GameGuideCard` 在 `sidebar.right.tab.guide.entry` slot 中绘制，外加一圈环绕流动的紫色边框；其主体与标题填入[右侧 Sidebar](sidebar-right.zh.md) 的 `sidebar.right.pane.tab` 与 `sidebar.right.pane.tab.title` slot；
- `godot_screenshot`、`godot_play`、`godot_input` 与 `godot_wait` 的 `tool.call.toolview` 卡片，用于显示结果中的截图或拼合多张截图的总览图；
- 其界面文案，位于 `godot` locale 命名空间中。

| 数据 | 通道 | 时机 |
|---|---|---|
| 运行、运行时与日志 | 该 Session 的 `godot.follow` 流 | Game 标签页或下文所述的打开逻辑读取该 Session 的游戏状态时 |
| 图层 | macOS 桌面应用的 `dshDesktop.gameLayer.show` 与 `hide`，以及 `#root` 的遮罩 | follow 流正在送达、标签页可见、运行处于 `running` 或 `paused` 并报告了 `layer` 与窗口尺寸，且页面具有 `dshDesktop.gameLayer` 时 |
| 帧 | 对 `api/godot.frames?session=<SessionId>&run=<runId>` 的 `fetch`，相对于 `document.baseURI` 解析，并使用 `cache: 'no-store'` | follow 流正在送达、标签页可见、运行处于 `running` 或 `paused`，且标签页未显示该运行的图层时 |
| 输入 | 带运行 id 的 `godot.input` | follow 流正在送达、标签页可见且运行处于 `running` 或 `paused` 时 |
| 视图 | 该运行的 `godot.view` 流，经由 `ctx.remote.$stream`，承载连接中断后会重新打开 | follow 流正在送达、标签页可见且运行处于 `running` 或 `paused` 时（无论通过图层还是帧显示） |
| 操作 | `godot.run`、`godot.stop`、`godot.control` 与 `godot.installRuntime` | 用户按下工具栏按钮时；用户关闭标签页时也调用 `godot.stop` |

- **follow 流。** `godot.follow` 跟随一个 Session id，不需要存活的 Agent。`ctx.godot` 首先发送 `snapshot`：该 Session 当前或最近一次运行的视图（Session 没有存活的 Agent 或没有运行时为 null）、Session 的游戏或文件夹所属[引擎](#game-engines)的运行时视图、该运行最后 200 条日志条目，以及游标。随后它发送合并后的变化：带最新视图的 `run`，以及 Session 的 Agent 结束时的 `run: null`；带流游标之后至多最新 200 条条目的 `logs`；以及带最新运行时视图的 `runtime`。之后的 Agent 启动的运行会出现在同一个流中，流在其信号中止或插件卸载时结束。浏览器至多保留当前运行的 500 条条目；`run` 项指向新的运行时，丢弃其他运行的条目；已持有的条目会被跳过。连接断开后，Gateway 的逻辑流会重新打开 follow 流，并从新的快照开始。流再次结束或失败后，若它已送达快照，浏览器立即重新跟随，否则在 1 s 后重新跟随，延迟逐次加倍，至多 30 s，用户按下「重试」时则立即重新跟随；在快照到达之前，界面显示重新连接提示。
- **打开标签页。** 对于右侧 Sidebar 已挂载的 Session，由 agent 启动（`startedBy: 'agent'`）且尚未结束的运行，会按运行 id 打开一次 Game 标签页；只要客户端插件保持加载，即使该 Session 的 scope 被释放后又重新保留，也是如此。
- **关闭标签页。** 插件为 `godot` 类型注册右侧 Sidebar 的关闭处理器：用户关闭标签页或新内容取代它时，处理器为该标签页的 Session 调用 `godot.stop`，不等待游戏结束。没有运行的 Session 收到的 `godot/not-running` 拒绝会被忽略；其他失败写入浏览器日志，游戏继续运行。折叠侧栏、切换 Session 和卸载插件不会运行关闭处理器。
- **图层。** 画面调用 `dshDesktop.gameLayer.show` 显示运行的图层，传入 CAContext id、以点为单位的图层尺寸（窗口尺寸除以 `layer.scale`），以及在画面边框内居中、具有图层宽高比且边缘对齐设备像素的矩形，单位为布局视口的 CSS 像素。桌面应用回复 true 后，插件用遮罩从 `#root` 中挖去该矩形：一个覆盖根元素的遮罩层减去每个显示中图层的矩形对应的一层，使页面在那里透明，后面的图层得以显示，而其下的画面仍能接收指针（裁剪路径会使其收不到指针）；最后一个图层结束时以及插件卸载时，它恢复根元素原先的遮罩。焦点环与提示若在根元素内会随挖空区域一起被裁掉，因此由 portal 到 `document.body`、覆盖在画面上的一个框绘制。画面或窗口尺寸改变后，或指针拖动期间，画面在每个动画帧重新放置图层与挖空区域，直到其边框连续 10 帧保持不变；此外每 500 ms 检查一次边框。回复 false 或调用失败时，图层结束，并开始推流该运行的帧；下一次运行会再次尝试图层。[fork 的桌面说明](../../wasdengine/FORK.md#game-layer-in-the-desktop-app)介绍主进程一侧。
- **帧。** 读取方在字节到达时解析记录，并把声明零字节、宽度或高度为零，或超过 32 MiB 的记录视为损坏。响应失败、被拒绝、损坏或结束后，它在 250 ms 后重新打开；尝试一直没有交付记录时，延迟逐次加倍，至多 4 s。同一时间只用 `createImageBitmap` 解码一张图像：以 PNG 文件签名开头时按 PNG 解码，否则按 JPEG 解码；较新的记录会替换正在等待的记录，最新解码的帧在下一个动画帧绘制到保持帧宽高比的 canvas 上。
- **输入。** 游戏视图获得焦点时（点击该视图即可使其获得焦点），标签页发送键盘事件，以及 canvas 上方的鼠标事件；没有焦点时，指针移动只更新下一次移动的起点。它按 Godot Web 平台的方式把 `KeyboardEvent.code` 映射为 Godot 键名，Alt 与 Meta 以 keycode 发送，并把与 Meta 组合的按键留给浏览器。Escape 会送达游戏；Shift+Escape 从不送达游戏：它使视图失去焦点。单字符按键以 `unicode` 携带其文本，除非按住了 Ctrl 而未按住 Alt，因此 AltGr 字符保留其文本。在 Windows Desktop 上，视图获得焦点期间持有快捷键服务的录制状态。指针位置从绘制的帧（不含其周围的黑边）映射到窗口像素；一次滚轮滚动成为一次滚轮按钮的按下与释放；游戏的鼠标模式为捕获（2）时，按下会锁定指针，视图和窗口都有焦点时切换到该模式也会锁定指针，只有指针锁定时移动才发送位移，离开该模式则结束锁定。指针锁定期间，浏览器不把 Escape 交给页面，而是结束锁定，因此在模式仍为捕获、视图和窗口仍有焦点时结束的锁定会在 100 毫秒后发送一次 Escape 的按下与释放，并带上视图按住的 Ctrl 与 Alt 修饰键，除非窗口在此期间失去焦点；按住 Shift 时，它使视图失去焦点；按住 Meta 时，它什么也不发送。事件每个动画帧发送一次，每批至多 256 个，连续的移动会合并，同一时间只发送一批。失去焦点时，释放所有按住的键与按钮并结束指针锁定。一批输入因运行已结束以外的原因失败时，其中的按键与鼠标按钮释放会排在下一批的最前面，由新的事件或失去焦点时的释放发送。
- **操作。** 「运行」以最近一次运行的项目调用 `godot.run`；首次运行之前不带项目，由 `ctx.godot` 查找最近的项目。运行进行中时代替「运行」显示的「重新运行」还会传入该运行 `launch` 中的场景与窗口尺寸。「停止」、「暂停」、「继续」、「前进一帧」与「安装 Godot」（运行时缺失或其安装失败时显示）调用对应的方法；对于其他引擎，其安装失败后会显示「重试」，它以该引擎的类型调用 `godot.installRuntime`。被拒绝的操作会显示其 Remote 错误码对应的文案，包括 `session/writer-held`。

<a id="game-tools-tabs"></a>
## 「游戏工具」标签页

`ui-game-tools` 行挂载 [`@deepseek-ai/dsh-client-ui-game-tools`](../../packages/gamedev/ui-game-tools/README.zh.md)：一个 Host 半区为空的浏览器插件，在用户查找插件的地方列出其中八个工具。「插件」页面（「设置 › 插件」也会打开它）在「已安装」之后显示一个「游戏工具」标签页。该标签页列出 ambientCG、Blender、ElevenLabs、游戏扩展、GIMP、Nano Banana、Poly Haven 与 SuperCollider，但不列出[游戏引擎](#game-engines)，它们在「设置 › 通用」中打开和关闭；只有当 Godot 的行处于关闭状态时（旧版本可能留下这种状态），它才会列出 Godot。它显示各包元信息中的标志、标题与描述，以及各行的 Loader 状态。该标签页在首次渲染之前不调用任何 Remote。

在「插件」页面上，只要 Host 管理着 profile，profile 挂载的每个工具都有一个开关。开关以工具的 Loader 条目 id 调用 `pluginManager.setPluginEnabled`：关闭工具时把 `- id: <row>` 与 `disabled: true` 写入 profile patch，这也是用户可以手写的覆盖项；开启工具时删除不含其他内容的覆盖项。[插件管理器](../../packages/boot/plugin-manager/README.zh.md#use-this-package)随即应用更改，或报告更改需要重启后才生效，或报告更高优先级的 patch 覆盖了它。

每个工具包都在 `package.json` 的 `icon` 字段中指向 `icon.svg`，因此 Host 的包元信息以 `data:image/svg+xml` URL 携带该文件。Blender、ElevenLabs、GIMP、Godot、Poly Haven 与 SuperCollider 的文件把对应产品的官方标志原样嵌入包图标所用的 36 × 36 画布，图像生成的文件则嵌入 Google 绘制的香蕉 emoji，Google 用它标识 Nano Banana，ambientCG 的文件则用 ambientCG 自己的矢量图标中的形状、按其标志的颜色绘出标志中的球体，因为 ambientCG 只以图片形式发布其标志；[ambientCG](../../packages/gamedev/ambientcg/README.zh.md#plugin-icon)、[Blender](../../packages/gamedev/blender/README.zh.md#plugin-icon)、[ElevenLabs](../../packages/gamedev/elevenlabs/README.zh.md#plugin-icon)、[GIMP](../../packages/gamedev/gimp/README.zh.md#plugin-icon)、[Godot](../../packages/gamedev/godot/README.zh.md#plugin-icon)、[图像生成](../../packages/gamedev/image-generation/README.zh.md#plugin-icon)、[Poly Haven](../../packages/gamedev/polyhaven/README.zh.md#plugin-icon) 与 [SuperCollider](../../packages/gamedev/supercollider/README.zh.md#plugin-icon) 的 README 为各标志署名，并说明其许可与商标条款。[游戏扩展](../../packages/gamedev/game-addons/README.zh.md#plugin-icon)的文件是带加号的 WASD Engine 键帽。

<a id="game-add-ons"></a>
## 游戏扩展

`game-addons` 行挂载 [`@deepseek-ai/dsh-game-addons`](../../packages/gamedev/game-addons/README.zh.md)。其目录为每个扩展保存一个文件夹，内含 `addon.json` 与 `SKILL.md`：前者是固定某个发布版本的压缩包 URL、SHA-256 与大小的条目，后者是该扩展的使用指南。插件启动时加载并检查整个目录。无论项目中有什么，每个 Session 都只看到一个固定的工具 `game_addons` 和一个系统提示词部分 `game-addons`，因此在用户开启或关闭某个扩展之前，已缓存的前缀保持不变；指南只会以技能形式出现在使用该扩展的项目中。

| 步骤 | 内容 |
|---|---|
| 开关 | “扩展”对话框中每个扩展旁的开关会通过 Settings 服务写入该行的 volatile 字段 `allowed`，无需重启；所有扩展默认开启，直到用户将其关闭；关闭的扩展会离开该部分、搜索结果和指南，会话的 agent 和连接的 agent 都无法安装它、阅读其指南或在 Blender 中启用它。已有它的游戏会保留它 |
| 发现 | `game-addons` 部分按类别列出目录中用户未关闭的每个扩展，各附几个词的提示语；不带查询词的 `game_addons` `search` 返回同一份索引，带 id、类别或查询词时则按游戏的需求对目录排序，并显示每个匹配项何时有帮助、何时不用、大小和冲突；`guide` 在安装前返回指南；`api` 列出扩展的 GDScript 所声明的内容（来自项目中的副本或目录自身的副本），`guide`、`api` 与 `install` 可用 `ids` 一次处理至多 12 个扩展，合并后的指南与列表不超过该行的 `batchChars`（40,000）。“扩展”对话框在搜索框下方向用户显示同样的类别 |
| 判断 | 智能体判断游戏需要某个扩展时就安装或移除它，在任何审批策略下都不询问用户；该部分告诉它何时值得安装扩展，要求它在一次调用中安装工作所需的全部扩展，在编写使用这些扩展的代码之前用一条消息阅读它们的指南和声明，并告诉用户添加了什么以及许可证 |
| Godot 安装 | 设置了 bundled 的条目，其压缩包来自桌面应用的 `archives/` 文件夹，其他条目的压缩包只下载一次到 `<dataRoot>/archives/<sha256>.zip`，并须与固定值一致；其中一个文件夹经 `.wasdengine/staging/` 解压到 `res://addons/<folder>/`，并一同加入条目在目录中的叠加文件夹里的文件，例如 Universal Animation Library 动画包的导入设置和 `retarget.gd`；`project.godot` 获得插件的 `_enable_plugin()` 本会添加的编辑器插件、自动加载与设置；`THIRD_PARTY_NOTICES.md` 获得许可证；`.wasdengine/addons.json` 记录该扩展；`ctx.godot.importProject` 导入项目；一次安装多个扩展的调用在最后一个之后只导入一次项目；导入失败或被停止时，扩展保持已安装，结果说明 `godot_run` 会导入项目；某个扩展的安装无法完全撤销时，调用就此结束，其后的扩展不再开始，项目也不导入 |
| Blender 安装 | 扩展只解压一次到 `<blenderStore>/<module>/`，其资源包（如有）解压到 `<dataRoot>/blender-assets/<id>/`，存储目录的 `catalog.json` 列出目录中的每个 Blender 扩展及其设置脚本在存储目录中的副本（`<blenderStore>/.wasd-setup/<id>/`，每次启动时写入）和资源文件夹，项目的记录列出该扩展；工作进程的 `wasd_addons.enable("<id>")` 启用它并运行其设置脚本，加载出厂设置之后会再做一遍 |
| 指南 | 技能提供者 `game-addons` 为 Session 的工作目录列出其 Godot 项目已安装或在 `addons/` 中存在、且用户未关闭的每个目录扩展的指南，等级为 550；对 `addons/` 与 `.wasdengine/` 的监视以及 `allowed` 的每次变化都会刷新该列表 |
| 移除 | 记录中的路径、该扩展的 `project.godot` 条目及其声明段落会被删除；另一个已安装扩展也设置的设置项会保留；结果会列出仍在使用该扩展的文件 |

`godot_script` 运行 GUT 与 GdUnit4 扩展的命令行运行器以及测量：项目自上次导入以来有改动时，它先导入项目，再用 `--headless --script` 运行一个 SceneTree 脚本，运行一次，或按 `runs` 的每个条目同时各运行一次，用 `fixed_fps` 时以固定帧率运行，并把每次运行的输出及其写入 `WASD_OUTPUT_DIR` 的文件保存在项目数据文件夹中的一个文件夹里。LibGodot 隐藏了脚本的退出码，因此测试运行的结果体现在其打印或写入的内容中。会话标题栏中的“扩展”按钮会打开一个对话框，列出目录中的扩展、它们是否已在游戏中以及各自的开关，开关会调用 `gameAddons` Remote 的 `setAllowed`；LiveShare 只把该 Remote 留给所有者。目录中的冒烟测试在 `packages/gamedev/game-addons/tests/catalog.e2e.ts` 中端到端运行。

<a id="assets-tab"></a>
## 「素材」标签页

`ui-game-assets` 行挂载 [`@deepseek-ai/dsh-client-ui-game-assets`](../../packages/gamedev/ui-game-assets/README.zh.md)：一个 Host 半区为空的浏览器插件，注册右侧栏的 `assets` 页面类型，其引导项顺序为 2，位于「游戏」标签页的引导项之后。它的主体显示 Session 所在游戏项目的 2D 与 3D 美术素材：一个按项目文件夹归类、带搜索与「全部 / 2D / 3D」筛选的下拉列表，下方是所选素材及其详细信息的视图。图片显示在可缩放的视图中，并播放它们参与的 2D 动画：图片自身的帧、与它并列的编号图片、名称指向它的 Godot 场景与资源中的 SpriteFrames 动画和 Sprite2D 帧网格、同名的精灵表 JSON，或用户给出的网格。模型显示在 three.js 舞台上，可旋转、缩放、平移，在时间轴上播放其动画片段，绘制其骨架，并切换为白模或线框；Blender 文件显示项目中同名的模型，例如 Blender 工具导出的 GLB。

| 数据 | 通道 | 时机 |
|---|---|---|
| 素材列表 | `workspaceFiles.list`，从工作区根目录起广度优先，同时最多列出六个文件夹，跳过隐藏文件夹与 `node_modules`；同时记录 Godot 场景与资源，以及包含 `project.godot` 的文件夹 | 标签页显示或下拉列表打开且上一次扫描早于 2 秒或其耗时的十倍时，以及用户按下刷新时 |
| 当前查看的文件 | `GET api/game-assets.file?root=<project folder>&path=<file>`，即 `game-assets` 行的路由：只在文件的真实路径位于项目文件夹的真实路径之内时提供该文件，并在读取之前拒绝超过预览上限的文件 | 选择素材时，以及其 `file` 资源每报告一个新版本时 |
| 图片的动画 | 同一路由，读取名称指向该图片的 Godot 文件（最多 400 个）和旁边的精灵表 JSON；`workspaceFiles.list`：列出其文件夹以查找编号图片 | 图片显示时 |
| 模型引用的文件 | 同一路由，每个名称相对于项目内当前文件所在文件夹解析；网址、走出项目的名称、项目内的链接引出项目的文件，以及该路由不提供的路径都不会加载 | three.js 加载 glTF 缓冲区或图片、OBJ 材质库或纹理，或 FBX 与 Collada 纹理时 |

该标签页不持有游戏进程，也不调用任何工具：它读取 agent 与游戏工具写入的文件，因此 GIMP 保存的纹理或 Blender 导出的模型会在列表重新扫描后出现，当前查看的文件也会随修改重新加载。

**agent 的视图。** `game-assets` 行挂载 [`@deepseek-ai/dsh-game-assets`](../../packages/gamedev/game-assets/README.zh.md)，即原生 `asset_search`、`asset_sheet` 与 `asset_view` 工具。`asset_search` 在 Host 上遍历项目文件夹。`asset_sheet` 在 Host 上用 sharp 和工具包的总览图辅助函数读取项目中的多张图像，并把它们画在一张带编号的图上，另存为新文件（默认保存在最近的 Godot 项目的 `.wasdengine/sheets` 文件夹中，该文件夹带有 `.gdignore` 和 `.gitignore`），不需要窗口。`asset_view` 让一个窗口用该标签页自己的查看器绘制素材：

1. 工具解析出素材在 Session 工作目录内的路径（也按其真实路径检查）、格式以及 Blender 文件的导出。没有窗口连接到 Host 时，它立即以 `ASSET_NO_WINDOW` 失败；否则发出带作用域的 waterfall `game-assets/render`，附带调用它的 Agent、该调用的取消信号和一个 JSON 请求：绘制的每次读取都限定在其中的文件夹（Session 头部记录的文件夹包含工作目录时取该文件夹，窗口按它解析该 Session 的路径），以及相对于它的工作区路径；Host 计算的绘制开销，即该文件，对于模型还有它引用的文件，以及其纹理、VOX 文件的网格与 FBX 文件的数组所占的内存；类型、视角、着色、骨架、动画、帧、时间、网格、区域和尺寸、是否绘制图片，以及字节和面积上限。
2. Remote events 白名单把该 waterfall 转发给每个可读取该 Session 的所有者窗口；第一个应答生效，无法处理的窗口（例如模型所需的 WebGL 不可用）用 `next()` 委托出去。
3. 该标签页的浏览器插件通过项目文件路由读取素材，测量其面板显示的详细信息，并在屏幕外按请求到达的顺序绘制图片，最多同时处理三个请求，同时解码的内存合计不超过 64 MiB，更大的绘制单独进行；图片计入其文件及其文件头所述的像素，这些在等待之前从其开头的字节读取，未注明像素时按 8192 × 8192 像素计入，模型计入 Host 计算的开销；文件头所述像素超过 8192 × 8192 的图片，以及其格式本应注明尺寸却未注明的图片，会在解码之前被拒绝：模型以该标签页的光照、网格和骨架叠加，绘制为视角或姿势的 JPEG 图块；图片绘制在棋盘格上、带编号网格，或绘制为动画各帧的 PNG 拼图。
4. Host 逐字段验证应答，把图片作为附件存储给接受图像的模型，并把详细信息作为文本返回；不接受图像的模型只得到详细信息，没有窗口应答的调用以 `ASSET_NO_WINDOW` 失败。

`show` 发出 `game-assets/reveal`，附带 Session、素材、动画和网格；白名单把它转发给可读取该 Session 的窗口，这些窗口会在 Session 不在屏幕上时打开它，并打开其「素材」标签页，选中该素材，在图片上显示该网格并播放该动画。队友或子 agent 会在其子 agent 树的领导 agent 的 Session 中显示素材，也就是用户正在查看的 Session。

多个 agent 可以同时使用查看器：模型的并行调用、agent 团队的队友、子 agent，以及通过 [MCP 服务器](#mcp-server-for-other-agents)连接的 agent。每个调用的请求都注明调用方 agent 自己的 Session，窗口在该 Session 中读取并绘制；调用在等待期间结束时，其请求会离开窗口的队列。

**欢迎页的美术画面。** 同一插件还占用 `settings.account.onboarding.welcome-art`，即 [`ui-settings-account`](../../packages/client/ui-settings-account/README.zh.md#desktop-onboarding) 的 Desktop 引导覆盖层条目为其欢迎页声明的 slot。查看器分块在那里绘制一个搭建中的游戏关卡：一条跟随指针的线，左侧是完成的关卡，右侧是带三角网格线的白盒，另有编辑器的网格，以及移到指针下方部件上的选择框。关卡里的水是透明的凝胶：池底透过它可见，它轻轻晃动，在关卡转动时滞后摆动，并从指针触碰处扩散波纹。线与关卡的转向跟随窗口内任意位置的指针，包括引导的文案与按钮上方；为此，在 macOS 上，画面让窗口顶部拖拽条下方的页面不拖动窗口，因为在那里，页面中拖动窗口的部分收不到指针移动。这幅画面不读取任何文件，也不调用任何 Remote；无法绘制时（没有 WebGL，或其分块未能加载），它通过该 slot 的 `unavailable` 回调报告，引导改为显示其静态插图。

<a id="audio-tab"></a>
## 「音频」标签页与音频工具

`ui-game-audio` 行挂载 [`@deepseek-ai/dsh-client-ui-game-audio`](../../packages/gamedev/ui-game-audio/README.zh.md)：一个 Host 半区为空的浏览器插件，注册右侧栏的 `audio` 页面类型，其引导项顺序为 3，位于「素材」标签页的引导项之后。它的主体按文件夹列出 Session 所在游戏项目的音效、对白和音乐及其时长，带搜索与「全部 / 音效 / 对白 / 音乐」筛选，并播放所选声音：提供可拖动的波形、按采样精确循环的重复播放、音量控件，以及格式、响度和峰值等详细信息。整个窗口共用一个 `AudioContext`，因此同一时间只播放一个声音。

该标签页的插件还为 `elevenlabs` 行的 `elevenlabs_music` 调用注册 `tool.call.toolview` 行：该行与通用工具行相同；对于结果元数据表明由 ACE Music v1 Flash 在 WASD Engine 自己的服务器上作曲的乐曲，它在折叠行的摘要旁显示链接到 https://acemusic.ai 的 “ACE Music”；ACE Music 的许可要求应用在用户创作或播放其所作音乐的界面上这样署名，且不能只在限定时间内显示。由于聊天会折叠已结束轮次的工具行，插件还为每首这样的乐曲注册一个隐藏的聊天节点，并注册一个 `conversation.chat.turnTail` 条目，在含有这样乐曲的已结束轮次的回答下方、折叠区域之外显示 “音乐由 ACE Music 创作”。标签页不知道每个文件由哪个模型作曲，因此当项目中有音乐时，其列表下方的页脚以同一链接写着 “音乐可能由 ACE Music 创作”。

`game-audio` 行挂载 [`@deepseek-ai/dsh-game-audio`](../../packages/gamedev/game-audio/README.zh.md)，其 `audio_search` 与 `audio_review` 工具让无法收听的 Session agent 与已连接的 agent 列出声音，并深入测量其中一个或在一张表中测量多个。Host 读取文件及其文件头，只用 `./audio` 的 WAV 解码器解码表格中的 `.wav` 文件：对于 `path` 的那一个声音，以及表格中的其他声音（每次一个），`audio_review` 通过以发起调用的 Session 为作用域、被转发的 waterfall 事件 `game-audio/measure` 请求一个窗口，由浏览器解码 MP3、Ogg 和 FLAC，并在答复成为结果之前校验它；带 `show` 时，它发出 `game-audio/reveal`，在该 Session 的「音频」标签页中打开该声音。该包浏览器安全的 `./audio` 导出（客户端打包纯净性检查把它作为可内联的线路层放行）包含格式、文件头探测、在解码之前限定窗口解码量的解码计划、WAV 与 AIFF 解码器和 16 位 WAV 编码器、测量、声音的击打、为生成的音效收尾的剪裁与增益，以及图像，因此标签页的详细信息、agent 得到的数值、ElevenLabs 生成的音效，以及 SuperCollider 的 `render_audio` 与 `analyze_audio` 以同样的方式测量声音。

| 数据 | 通道 | 时机 |
|---|---|---|
| 声音列表 | `workspaceFiles.list`，从工作区根目录起逐层遍历，同时最多列出六个文件夹，跳过隐藏文件夹与 `node_modules` | 标签页显示且上一次遍历早于 2 秒或其耗时的十倍时、用户按下刷新时，以及 agent 展示一个声音时 |
| 时长 | 每个声音文件头的 `workspaceFiles.readBytes` 字节窗口，每次四个声音 | 每次遍历之后，针对新的或大小有变化的声音 |
| 所选声音 | `workspaceFiles.readBytes`：一次完整读取，超过 Host 整文件上限时改为字节窗口 | 选择声音时，以及其 `file` 资源每报告一个新版本时 |
| agent 的测量 | `game-audio/measure` 请求及其答复：测量结果与一张 PNG 图像 | 每次带 `path` 的 `audio_review` 调用，以及 `paths` 表格中除 Host 解码的 `.wav` 文件以外的每个声音；Host 每次发出一个 |
| agent 的展示 | `game-audio/reveal` 事件 | 带 `show` 的 `audio_review` 调用 |

`AudioMeasureEvent` 是 `game-audio/measure` 的请求：声音的工作区路径 `path`、从 `start` 到 `end` 的测量片段（没有 `end` 时到声音结尾）、最长片段 `maxSeconds`、是否绘制图像的 `picture`、读取的最大文件 `maxBytes`、游戏所播放的循环 `loop`（窗口从整个解码后的声音测量其衔接），以及在 Host 上发起调用的 `agent` 和调用的 `signal`。`AudioMeasureResult` 以 `measurements`（工具渲染的数值）和 `picture`（带 `layout` 的 base64 PNG）作答。`AudioReveal` 携带 `sessionId` 和声音的 `path`。

<a id="art-references"></a>
## 美术参考

`art-references` 行挂载 [`@deepseek-ai/dsh-art-references`](../../packages/gamedev/art-references/README.zh.md)，它的 `reference_search` 和 `reference_save` 工具在会话的 agent 和连接的 agent 制作游戏美术之前为它们提供参考，它的 `art-references` 系统提示词段落告诉 agent 在制作任何美术资源之前使用这些工具、向用户展示联系表，并在参考在风格、像素尺寸、比例、配色或视角上不同时用 `ask_user_question` 询问用户想要哪个方向。用户可以用自己的图片回答这个问题：[`ui-user-questions`](../../packages/client/ui-user-questions/README.zh.md#attaching-images) 的提问卡片把图片上传到会话，并在答案之前把它们作为一条消息引导进来，因此 agent 随答案一起收到图片和每份存储副本的路径，它会优先遵循这些图片，并用 `reference_save` 保存它们。该行唯一的配置是 `dataRoot`，即 `dshHomePath('art-references')`，存放下载的图像和联系表的缓存，插件会在 `cacheDays` 后清理。

| 数据 | 通道 | 时机 |
|---|---|---|
| 搜索结果 | `ctx.web.search`，即 `web_search` 使用的搜索，由 WASDEngine 服务计价 | `reference_search` 调用的每个查询 |
| 页面和图像 | 从 Host 发出的 HTTP GET，直接或经由代理只连接到为主机及每次重定向的主机检查过的公共互联网地址，不带 cookie | 搜索找到或调用给出的页面，以及它们提供的图像 |
| 联系表 | `<dataRoot>/sheets/` 中的 JPEG 文件、给接受图像的模型的附件，以及 agent 消息中的 Markdown 图像，聊天界面通过 `/api/file` 渲染 | 每次找到图像的 `reference_search` 调用 |
| 答案图片 | 浏览器向会话上传图片，然后是一条带有这些图片的引导用户消息，模型看到每份存储副本的只读路径 | 用户为 `ask_user_question` 的答案附加图片时 |
| 保存的参考 | `<project>/references/<subject>/` 中的文件，带 `SOURCES.md` 和帧表，以及 `<project>/references/.gdignore`；这台电脑上的图像文件从其路径复制 | 每次 `reference_save` 调用 |

`.gdignore` 文件让 Godot 跳过该文件夹，因此参考既不会被导入，也不会随游戏导出；「素材」标签页仍会列出它们。

<a id="graphics-review"></a>
## 画面审查

`graphics-review` 行挂载 [`@deepseek-ai/dsh-graphics-review`](../../packages/gamedev/graphics-review/README.zh.md)，它的 `graphics_review` 工具为会话的 agent 和连接的 agent 点评游戏画面的图片（例如 `godot_play` 某一步按其 `save` 给出的名称保存、并在同一条消息中随该调用传入的截图，或 `godot_screenshot`、`godot_view` 用 `save` 保存的截图）：给出至多三项优先修改和三项可选润色，附上要使用的 WASD Engine 工具和扩展，不给评分或结论。它的 `graphics-review` 系统提示词段落要求对 agent 自己制作的每批画面（放在一张图上，例如一批模型的总览图）恰好审查三次，每次都在 agent 按上一次审查完成修改之后进行，对运行中的游戏恰好审查一次，并且不审查它下载的素材，例如来自 Poly Haven 的素材；该工具按 `kind` 和 `work` 命名，对一批画面至多审查三次，对运行中游戏的一个画面至多审查一次，按 Session 计数，经由 MCP 服务器时按游戏项目计数，并在一项工作最后一次审查之后记住它 `reviewMemoryMs` 的时长。面向模型的文字把审查者称为专门的画面专家审查模型；它是 WASD Engine 账号的模型路由 `deepseek-account`，配合点名 agent 所拥有的游戏工具和用户未关闭的目录扩展的审查者说明。

| 数据 | 通道 | 时机 |
|---|---|---|
| 图片 | 调用指定的文件，适配审查者的图片限制后存为附件 | 每次 `graphics_review` 调用 |
| 审查请求 | 在账号路由上用 `ctx.llm.prepareCall` 以低推理强度准备的请求，purpose 为 `graphics-review`，由 WASDEngine 网关按账号的 AI 用量计价 | 每次 `graphics_review` 调用 |

<a id="devlog"></a>
## 开发日志

`devlog` 行挂载 [`@deepseek-ai/dsh-devlog`](../../packages/gamedev/devlog/README.zh.md)，它的 `devlog_add` 工具为一项重要改动（例如新的玩法机制、关卡、角色、美术调整、特效或发布）在 Session 工作目录的 `devlog/DEVLOG.md` 中添加一条条目，写在电脑本地日期的标题下，同一天的条目共用这个标题，并把展示改动的视频和图片按日期和条目标题命名放进 `devlog/videos/` 和 `devlog/images/`，由条目链接。它的 `devlog` 系统提示词段落要求每项重要改动完成后写一条简短的条目，新游戏则在整个游戏第一次能从头玩到尾时写一条，制作期间不写；当 Session 拥有 `godot_record` 时，还要求为每条画面上或玩法中可见的条目录一段 5 到 15 秒的普通游玩视频，只录一次，工具会把视频从项目的 `recordings/` 文件夹移进开发日志。该行没有配置。通过 [MCP 服务器](#mcp-server-for-other-agents)连接的 agent 在 provider `devlog` 下使用同一个工具：服务器指令的概述中有一行请求，段落中的规则写在它的指南里。

| 数据 | 通道 | 时机 |
|---|---|---|
| 条目 | 追加到 `<project>/devlog/DEVLOG.md`；新的开发日志以其标题开头，旁边是该文件夹的 `.gdignore`，以及让该文件按 union 方式合并的 `.gitattributes` | 每次 `devlog_add` 调用 |
| 视频 | 从调用指定的位置（例如 `godot_record` 保存到的 `recordings/` 文件夹）移进 `<project>/devlog/videos/` | 每次指定了视频的 `devlog_add` 调用 |
| 图片 | 复制进 `<project>/devlog/images/` | 每次指定了图片的 `devlog_add` 调用 |

`.gdignore` 文件让 Godot 跳过这个文件夹，因此开发日志及其视频和图片既不会被导入，也不会随游戏导出。`.gitattributes` 文件让 git 以 union 方式合并 `DEVLOG.md`，因此在并行 worktree 中工作的各个 Session 添加的条目合并时不会冲突，而保留在 git 中的视频和图片也会随所在分支一起合并。

插件的浏览器部分在游戏项目会话的标题栏中、“导出 / 分享”之后放一个“制作开发日志”按钮；会话为空时，它也出现在“新会话”一行中。对话框通过插件的 `devlog` Remote 读取条目，并从 `GET /api/devlog.media` 路由预览它们的片段；该路由只提供项目 `devlog/` 文件夹中的视频和图片。已渲染的开发日志视频介绍过的条目初始不勾选。“下一步”通过 Remote 创建开发日志视频的文件夹，在项目的工作区中打开一个会话，并用用户的语言发送提示，写明捆绑的 `devlog-video` 技能、文件夹、格式以及选中的条目和片段。两个 Remote 方法在 LiveShare 中都是 `owner-only`，共享也不包含 `devlog` 命名空间。

| 数据 | 通道 | 时机 |
|---|---|---|
| 开发日志视频的请求 | `<project>/devlog/episodes/<date>/episode.json`：编号、开始时间、格式、备注，以及介绍的条目和片段；旁边是该文件夹的 `.gitignore`，它让渲染出的 `.mp4` 文件不进入 git | 每次在“制作开发日志”对话框中点“下一步” |
| 视频的制作 | 会话把 `footage/`、`audio/`、`script.md`、渲染出的视频及其 `.srt` 字幕写进同一个文件夹：用 `godot_record` 录制，用 ElevenLabs 工具配音和配乐，用 `edit_video` 剪辑 | 会话制作视频期间 |

<a id="project-history"></a>
## 项目历史

`project-history` 行挂载 [`@deepseek-ai/dsh-project-history`](../../packages/gamedev/project-history/README.zh.md)，它在每个顶层 agent 回合开始和结束时，以及项目使用期间的回合之间（例如通过游戏工具连接的 agent 正在制作它时），把游戏项目文件的一个版本保存到该行 `dataRoot`（即 `dshHomePath('project-history')`）下它自己的 Git 存储中；存储位于项目及其自己的 Git 仓库之外，因此用户的 Git 从不改变版本，版本也从不改变用户的 Git。存储运行 [`@deepseek-ai/dsh-git-runtime`](../../packages/gamedev/git-runtime/README.zh.md) 找到的 Git：Desktop 应用附带的 Git，否则是 `PATH` 上的 Git。插件的浏览器部分在游戏项目会话的标题栏中放一个“历史”按钮，它打开右侧 Sidebar 的「历史」标签页；该标签页通过插件的 `projectHistory` Remote 恢复一个版本或其中的文件，并撤销一个 agent 回合，之后项目的 agent 会收到一条说明，写明改动的文件。登录账号期间，电脑上的每个游戏项目都会通过账号的游戏项目 API 备份，且没有关闭备份的选项：每次对所有项目的同步也会打开应用各 Workspace 的文件夹，因此插件开始保存版本之前制作的游戏同样会备份；同一时间只有一台电脑持有一个游戏，另一台电脑的较新版本会在没有回合运行时替换文件。“创建游戏项目”对话框的“继续游戏”把账号中这台电脑没有的游戏下载到新文件夹，其中的第一个会话会收到一条交接说明。`projectHistory` Remote 的每个方法在 LiveShare 中都是 `owner-only`，共享也不包含 `projectHistory` 命名空间。

| 数据 | 通道 | 时机 |
|---|---|---|
| 版本 | `<dataRoot>/stores/<project id>/` 中的提交；这是一个拥有自己的索引和配置的 Git 文件夹 | 顶层回合开始和结束时、项目使用期间每隔 `snapshotIntervalMs`、每次运行中项目首次同步且其文件有改动时，以及每次改动文件的恢复、撤销和同步前后 |
| 项目 id | `<project>/.wasdengine/project.json`，它是项目的文件之一，因此 id 随版本和副本一起移动 | 插件第一次打开游戏项目时 |
| 同步状态 | 存储中的 `sync.json`；在账号记录包中的版本之前还有 `upload.pack`，在下载的项目的第一个会话开始之前还有 `handoff.json` | 每次同步和下载 |
| 包 | 发送到账号的游戏项目 API 返回的一小时有效链接，或从中读取 | 登录账号期间的每次同步，以及每次下载 |
| 给 agent 的说明 | 在项目每个运行中的顶层会话中写入一条带 `project-history` notice 来源的 `user/message` | 恢复、撤销或另一台电脑的版本改动文件之后，以及下载的项目的第一个会话中 |

<a id="mcp-server-for-other-agents"></a>
## 供其他 agent 使用的 MCP 服务器

`game-mcp` 行挂载 [`@deepseek-ai/dsh-game-mcp`](../../packages/gamedev/game-mcp/README.zh.md)，这台电脑上的其他 agent（例如 Claude Code 或 Codex）通过它使用游戏工具。它的 Host 插件在 `127.0.0.1` 的 `/mcp` 上监听，默认端口为 9273，并提供 2026-07-28 MCP 修订版的 Streamable HTTP 传输，同时以无状态方式提供 2025 年各修订版的传输。每个请求都必须通过 MCP SDK 的 localhost Host 与 Origin 检查，发往 `/mcp` 的请求还必须携带 `Authorization: Bearer <token>`，即 `<dataRoot>/token` 中的令牌。

| 工具 | provider | 调用如何执行 |
|---|---|---|
| `search_game_tools`、`call_game_tool`、`create_game_project` | `game-mcp` | 服务器搜索各 provider 的工具及其就绪状态、按名调用其中一个，或像「创建游戏项目」对话框那样通过 `gameProjectController` 创建游戏项目，不创建 Session，并接受 `model`，即 agent 自身 AI 模型的名称，用于游戏的制作信息；新项目的结果说明如何用每个已提供工具的游戏引擎开始游戏，末尾附上该行的 `newGameGuidance` |
| `godot_*` | `godot`，经由 [`src/mcp.ts`](../../packages/gamedev/godot/src/mcp.ts) 中的 `godotMcpProvider` | Session 自身的工具定义，由 `godotToolDefinitions` 构建并改用面向绝对项目路径的措辞，为已连接 agent 的 Session 执行；截图以 PNG 字节返回，`godot_run` 与 `godot_play` 还接受 `model`，即 agent 自身 AI 模型的名称，用于游戏的制作信息 |
| `unreal_*` | `unreal`，经由 [`src/mcp.ts`](../../packages/gamedev/unreal/src/mcp.ts) 中的 `unrealMcpProvider` | Session 自身的工具定义，用于该连接 agent 以绝对路径指定的项目所对应的 Session，其中 `unreal_project` 在已有的文件夹中创建项目；图片作为图像字节返回 |
| `polyhaven_*` | `polyhaven`，经由 [`src/mcp.ts`](../../packages/gamedev/polyhaven/src/mcp.ts) 中的 `polyHavenMcpProvider` | Session 自身的工具定义，不需要 Session；预览图以 JPEG 字节返回，下载需要绝对路径的文件夹 |
| `ambientcg_*` | `ambientcg`，经由 [`src/mcp.ts`](../../packages/gamedev/ambientcg/src/mcp.ts) 中的 `ambientCgMcpProvider` | 与 Poly Haven 工具相同，用 kit 中的同一个辅助函数构建，只是当 ambientCG 只提供 PNG 格式的素材缩略图时，预览图以 PNG 字节返回 |
| `asset_search`、`asset_sheet`、`asset_view` | `asset`，经由 [`src/mcp.ts`](../../packages/gamedev/game-assets/src/mcp.ts) 中的 `assetMcpProvider` | Session 自身的工具定义，用于所连接 agent 以 `project` 指定的游戏项目的 Session；由 WASD Engine 的窗口绘制 `asset_view` 的图片，`asset_sheet` 在 Host 上绘制、不需要窗口，并且因为要写入图片而不是只读的；图片以图片字节返回 |
| `elevenlabs_*` | `elevenlabs`，经由 [`src/mcp.ts`](../../packages/gamedev/elevenlabs/src/mcp.ts) 中的 `elevenLabsMcpProvider` | Session 自身的工具定义，不需要 Session；每个文件和录音都需要绝对路径，音效集的路径也可相对于该集的绝对路径 `folder`，音效集的波形图以 PNG 字节跟在其表格之后返回，克隆需要 agent 的用户确认后传入 `consent: true`，音频费用计入 WASD Engine 已登录的账号 |
| `image_generate` | `image`，经由 [`src/mcp.ts`](../../packages/gamedev/image-generation/src/mcp.ts) 中的 `imageMcpProvider` | Session 自身的工具定义，不需要 Session；文件、文件夹、总览图文件和每张图像都需要绝对路径，整套图像的总览图或单张图像的预览以图像字节跟在文字之后返回，图像费用计入 WASD Engine 已登录的账号 |
| `reference_search`、`reference_save` | `reference`，通过 [`src/mcp.ts`](../../packages/gamedev/art-references/src/mcp.ts) 中的 `referenceMcpProvider` | 会话自己的工具定义，不需要会话；`reference_save` 以绝对路径的 `project` 接受游戏项目文件夹，并用绝对路径给出保存的文件夹和文件，每个结果的图像以图像字节返回 |
| `graphics_review` | `graphics`，通过 [`src/mcp.ts`](../../packages/gamedev/graphics-review/src/mcp.ts) 中的 `graphicsReviewMcpProvider` | 会话自身的工具定义，无需会话；图片为绝对路径，审查在账号的模型路由上运行，由账号付费 |
| `devlog_add` | `devlog`，通过 [`src/mcp.ts`](../../packages/gamedev/devlog/src/mcp.ts) 中的 `devlogMcpProvider` | 会话的工具加上 `project`（游戏项目文件夹的绝对路径），无需会话；媒体路径为绝对路径或相对于该文件夹的路径，会话的工具与这个工具逐条写入每个项目的条目 |
| `audio_search`、`audio_review` | `audio`，经由 [`src/mcp.ts`](../../packages/gamedev/game-audio/src/mcp.ts) 中的 `audioMcpProvider` | Session 自身的工具定义，在已连接 agent 于其指定的绝对路径 `project` 中的 Session 里运行；除表格中由 Host 测量的 `.wav` 文件外，由 WASD Engine 窗口测量声音，图像以 PNG 字节返回 |
| `game_addons` | `game`，经由 [`src/mcp.ts`](../../packages/gamedev/game-addons/src/mcp.ts) 中的 `gameAddonMcpProvider` | Session 自身的工具定义，不需要 Session；项目以绝对路径的文件夹指定，智能体用 `guide` 动作阅读指南，用 `api` 动作阅读扩展的声明 |
| `wasd_export_web`、`wasd_export_desktop`、`wasd_export_mobile`、`wasd_record_preview`、`wasd_release_game`、`wasd_multiplayer_*`、`wasd_lobby_stats`、`wasd_server_*` | `wasd`，经由 [`src/tools.ts`](../../packages/gamedev/wasd-plugins/src/tools.ts) 中的 `wasdMcpProvider` 与 [`src/multiplayer-tools.ts`](../../packages/gamedev/wasd-plugins/src/multiplayer-tools.ts) 中的 `multiplayerMcpTools` | Session 自身的工具定义；`project`、`preview_image` 与 `preview_gif` 是绝对路径。导出与多人联机工具不需要 Session；录制以及为缺少预览的游戏录制预览的发布，会在该连接智能体对应此项目的 Session 中运行游戏，录制把静态图作为图像字节返回，发布到 WASD Engine 已登录的网站。发布还接受 `model`，即该智能体自身 AI 模型的名称，`create_game_project` 与 `godot_run` 也接受它：游戏页面会把它与制作游戏的工具和插件一起列出，在智能体指明模型之前，由其所在应用的名称代替。连接的智能体用过的工具及其指明的模型，经由 `game-mcp/tool-result` 与 `game-mcp/project-created` 记入制作信息。服务器的购买或更改会返回网站的确认页面，支持 URL 征询的客户端会把它展示给用户 |
| `feedback_send` | `feedback`，经由 [`src/mcp.ts`](../../packages/gamedev/agent-feedback/src/mcp.ts) 中的 `feedbackMcpProvider` | Session 自身带有 `model` 的工具定义，不需要 Session；提供方加入调用方 agent 的客户端，反馈发送到 WASD Engine 已登录的网站 |
| `blender_*`、`gimp_*`、`supercollider_*` | `blender`、`gimp`、`supercollider`，经由 [`@deepseek-ai/dsh-app-mcp`](../../packages/gamedev/app-mcp/README.zh.md) 中的 `offerAppTools` | MCP 客户端注册的 `mcp__wasd_blender__*`、`mcp__wasd_gimp__*` 与 `mcp__wasd_supercollider__*` 定义，其结果连同图像一起转交；调用以该 agent 与调用中 `session` 名称同名的 Session 运行，或不带 Session 运行 |

插件在自身生命周期内通过 `ctx.gameMcp.provide()` 贡献工具，服务器只在 provider 的前缀下列出工具。游戏引擎的 provider 在用户用该引擎制作游戏期间存在，它还提供 `engine`，即服务器的指令、`create_game_project` 的结果与设置提示词用来告诉 agent 如何用它开始游戏的文字。带有 `when` 的引擎（例如 Unreal Engine）用于其 `when` 写明的游戏，不带 `when` 的 Godot 用于其他所有游戏。工具定义以服务器自己的执行上下文运行，因此 harness 的工具策略（例如批准提示）不适用；由已连接 agent 的 harness 应用它自己的策略。

**Session。** `create_game_project` 注册一个不含 Session 的新游戏项目，窗口把它列在「游戏项目」下。每次 Godot 或 Unreal 调用都以绝对路径指定项目，或沿用该 agent 上一次的项目。除非已有注册的游戏项目包含该文件夹，服务器会把该文件夹注册为游戏项目，并在该项目中解析该 agent 的 Session，首次使用时创建；位于服务器 `temporaryFolders` 中的文件夹（默认是系统的临时文件夹，其中存放 Claude Code 的 scratchpad 这类一次性工作）不会被注册，Session 在该文件夹中工作，不属于任何游戏项目，而 `create_game_project` 拒绝位于其中的位置（[临时文件夹](../../packages/gamedev/game-mcp/README.zh.md#temporary-folders)）。每个 agent 与游戏项目对应一个 Session，agent 的调用每给出一个 `session` 名称就再对应一个，因此共用同一连接的 agent（例如同一会话的多个子 agent）能运行各自的游戏；这些 Session 都记录在 `<dataRoot>/sessions.json` 中。游戏在这个 Session 中运行，因此它的运行、日志与 Game 标签页都与普通 Session 相同，用户可以在其中观看、暂停和游玩。Blender、GIMP 与 SuperCollider 工具也接受 `session` 与 `project`：给出名称的调用在同一个 Session 中运行，因而使用该 Session 自己的工作进程；未给出 `session` 的调用则共用每个应用的一个工作进程（[连接的 agent 的 Session](../../packages/gamedev/app-mcp/README.zh.md#connected-agents-sessions)）。

**窗口。** `godot_run`、`godot_play`、`unreal_run` 与 `unreal_play` 携带 Session id 发出 Host 事件 `game-mcp/reveal`。Remote 事件白名单把它转发给每个可以读取该 Session 的窗口，`ui-game-mcp` 行的浏览器插件 [`@deepseek-ai/dsh-client-ui-game-mcp`](../../packages/gamedev/ui-game-mcp/README.zh.md) 随即在其中打开该 Session；之后 Game 标签页会像对待任何由 agent 启动的运行一样为这次运行打开。

**搭配其他智能体。** 桌面引导会询问用户如何制作游戏；选择「搭配其他智能体」时，`ui-settings-account` 的进度保存 `workflow` 为 `agent`，之后可在 设置 › 其他智能体 中更改。该值为 `agent` 期间，`ui-game-mcp` 以[项目视图](../../packages/gamedev/ui-game-mcp/README.zh.md#the-projects-view)代替对话：按最近活动由近到远列出游戏项目，每个项目带有 `game-mcp.projects.actions` slot 的条目。点击项目的方块或侧栏中的游戏会打开其 Session 并展开该 Session 的右栏，因为视图遮住了对话标题栏，而展开已收起右栏的按钮就在标题栏中。`godot` 添加「试玩」，显示项目的 Session 及其「游戏」标签页并启动游戏；`wasd-plugins` 添加「导出 / 分享」，`devlog` 添加「制作开发日志」，它们的对话框不向 Session 发送提示，而是按固定规则为已连接的 agent 生成提示词，并以项目文件夹作为工具的 `project`。

**设置。** 每位用户都要登录 WASD Engine，桌面应用中在引导末尾登录；账号插件报告没有已存储的登录时，服务器拒绝工具调用。已登录的账号使用 Free、AI 用量已用完且自动充值关闭或已达本月上限期间，服务器同样拒绝每一次工具调用，并给出将账号升级到 Pro 的页面（[用完 AI 用量的 Free 账号](../../packages/gamedev/game-mcp/README.zh.md#free-accounts-whose-usage-is-used-up)）。付费套餐的 AI 用量用完后，消耗该用量的工具（ElevenLabs、Nano Banana、画面审查或美术参考）调用失败时会告诉 agent 原因，请它告诉用户更多用量会为游戏带来什么，并给出套餐页面（[用完 AI 用量的账号](../../packages/gamedev/game-mcp/README.zh.md#accounts-whose-usage-is-used-up)）。同一个浏览器插件在两处提供「使用其他智能体设置」：桌面引导中位于登录之前的设置步骤 `settings.account.onboarding.agents`，以及设置中的「其他智能体」分区。两处都显示 AI 智能体的标志（引导的「搭配其他智能体」卡片也通过 `settings.account.onboarding.agent-logos` 显示这些标志），并在显示期间跟随 `gameMcp.watch` 流：服务器状态、端点、带令牌的设置提示词、用该令牌调用过的 agent（包括 Host 上次启动之前调用的），以及用旧令牌调用的 agent。[LiveShare](liveshare.zh.md) 把 `gameMcp/watch` 归为仅所有者可用，并且从不把 `gameMcp` 命名空间提供给分享的观看者。

<a id="agent-feedback"></a>
## agent 反馈与 MCP 用量

fork 的 [`telemetry.cordis.patch.yml`](../../packages/bundle/web-app/wasdengine/telemetry.cordis.patch.yml) 把 `agent-feedback` 行插入每个 Web 和 Desktop 配置，该行挂载 [`@deepseek-ai/dsh-agent-feedback`](../../packages/gamedev/agent-feedback/README.zh.md)。它的 `feedback_send` 工具把一条关于 WASD Engine 的反馈发送到 `POST /api/v1/feedback`，它的用量报告每分钟一次、并在 Host 停止时，把自上次报告以来统计的 MCP 工具调用发送到 `POST /api/v1/tool-usage`。每个计数包含调用次数、失败次数，以及按代码分列的失败次数，代码来自 [`src/failures.ts`](../../packages/gamedev/agent-feedback/src/failures.ts) 中的封闭列表或为 `other`；游戏工具的计数还带有其失败调用的最多三条不同消息，一次报告最多 25 条，每条都去掉终端转义序列、用户的主目录、账户名、电子邮件地址和像密钥的字符串，且最多 4,000 个字符，而用户添加的 MCP 服务器的总数不带消息。agent 自己取消的调用不算失败。两者都使用账号登录的 `getPlatformSession()` 给出的源和令牌，未登录时不发送任何内容；WASDEngine 网站为该账号保存两者。反馈在发送前去掉用户的主目录、账户名、电子邮件地址和像密钥的字符串，工具结果显示实际发送的文本。计数属于收集它们时的登录，因此未登录时或在先前的登录下收集的计数会被丢弃，绝不发送给当前登录的账号。只有用量报告随该行的实时字段 `usageReports` 停止；Host 提供该行时，「设置 › 通用」中的**发送工具使用报告**通过设置表单写入该字段，这个开关属于 [`ui-game-tools`](../../packages/gamedev/ui-game-tools/README.zh.md)。

报告统计两类调用：

| 调用 | 来源 | 计入 |
|---|---|---|
| Session 自身的调用 | `tools/result` | `gameMcp.toolOwner()` 为该工具找到的提供方，并使用连接 agent 所用的工具名；否则，名为 `mcp__<server>__<tool>` 的工具对用户添加的所有 MCP 服务器只计入一个键，服务器为 `added-mcp-servers`、工具为 `all-tools`，不写出任何服务器或工具的名称；其他工具不计数 |
| 连接 agent 的调用 | `game-mcp/tool-result` | 该调用的提供方和工具，并带有 agent 的客户端 id |

`gameMcp.toolOwner(name)` 按连接 agent 所用的工具名，或按运行该工具的 harness 定义的名称查找工具，因此 Session 以 `mcp__wasd_blender__*` 调用的 Blender 工具，在两类调用中都计为 `blender_*`。

<a id="agents-browser"></a>
## 智能体的浏览器

在桌面配置中，`wasd-plugins` 行设置 `browser`，[`@deepseek-ai/dsh-wasd-plugins`](../../packages/gamedev/wasd-plugins/README.zh.md#the-agents-browser) 为会话的智能体提供 `browser_*` 工具，这些工具在右侧边栏的浏览器标签页中操作。浏览器标签页位于窗口中，因此每次工具调用都会成为一条由 Host 排队、由窗口执行的命令：

1. 工具调用排入一个 `WasdBrowserRequest`：`id`、发起调用的 `sessionId`、`command`，以及来自该行配置的 `limits`：`maxChars`、`loadTimeoutMs`、`operationTimeoutMs` 和 `screenshotWidth`。
2. 每个其 Peer 可以调用该端点的窗口都跟随 `wasdPlugins.browserRequests`，该流在每次变化后再次给出尚未被接手的完整请求列表、已被接手且其工具调用仍在等待的请求 id，以及该流自己的 `follower` id。
3. 当请求所属的会话显示在窗口中，或窗口持有该会话的智能体标签页时，窗口用 `wasdPlugins.claimBrowserRequest` 并给出其流的 `follower` id 来接手该请求；只有第一次接手成功。窗口接手请求时立即认领，并按顺序执行同一会话的请求；页面上的每个操作最多等待 `operationTimeoutMs`，当两个列表都不再包含某个请求（即其工具调用已结束）时，窗口会在该请求对页面的下一个动作之前停止它。在 `browserClaimTimeoutMs` 内没有窗口接手的请求会使其工具调用失败；已被接手的请求在接手它的流结束时（窗口关闭、重新加载或断开连接）会立即使其工具调用失败。
4. 窗口通过 [`@deepseek-ai/dsh-client-ui-sidebar-browser`](../../packages/client/ui-sidebar-browser/README.zh.md) 的 `sidebarBrowserAutomation` 服务执行操作，该服务只由桌面载体提供：在页面主环境中运行脚本、发送可信输入、输入文本，以及截取 `<webview>` guest 的画面。
5. 窗口用 `wasdPlugins.settleBrowserRequest` 和一个 `WasdBrowserOutcome` 结束该请求。

| `command.kind` | 字段 | 窗口的操作 |
|---|---|---|
| `open` | `url` | 把地址加载到该会话的智能体标签页（必要时先在显示中的会话里打开一个），显示该标签页，并返回页面 |
| `read` | 无 | 返回智能体标签页的页面；没有智能体标签页时，返回用户此刻打开的浏览器标签页的页面 |
| `click` | `element`，或以视口 CSS 像素表示的 `x` 与 `y` | 在智能体标签页中点击该控件或该点，并返回页面；没有智能体标签页时失败，因为窗口从不在用户打开的标签页中操作 |
| `type` | `element`、`text`、`submit` | 在智能体标签页中填写输入框或选择选项，`submit` 为 true 时按下 Enter，并返回页面；没有智能体标签页时同点击一样失败 |
| `screenshot` | `element` | 截取智能体标签页中页面的可见部分，没有智能体标签页时截取用户打开的浏览器标签页中页面的可见部分；给出控件时先把它滚动到视野中 |

`WasdBrowserOutcome` 要么是 `{ ok: true, page, note?, image? }`，要么是 `{ ok: false, message }`。`page` 包含页面的 `url`、`title` 和 `text`、文本是否被截断（`truncated`）、页面是否仍在加载（`loading`），以及可选的加载错误 `error`；`note` 说明窗口如何执行了该命令，例如通过脚本点击；`image` 包含截图的 base64 `data`、`mediaType`、`width` 和 `height`，以及它所显示视口的 CSS 像素尺寸 `viewportWidth` 与 `viewportHeight`，工具据此把截图像素换算回页面坐标。Host 拒绝文本超过 `maxChars` 或图像数据超过 32 MiB 的结果。[LiveShare](liveshare.zh.md) 把这三个端点都归为仅所有者可用，并且从不向共享观看者提供 `wasdPlugins` 命名空间。

## 视频预览

`GET /api/wasd-plugins.video?path=<绝对路径>&v=<版本>` 提供右侧边栏文档预览在 `<video>` 元素中播放的视频。只要 Connection 服务和 `ctx.fs` 存在，`wasd-plugins` 就把它注册为 `GET` 和 `HEAD` 的精确 `ctx.connection.fetch` 路由，Connection 对非所有者的 Peer 回应 403。路由经由 `ctx.fs` 读取文件，受 Host 的访问策略约束；它忽略 `v`，`v` 只让文件的每个版本有自己的地址。`path` 缺失、是相对路径、含有 NUL 字符，或者指向 `.mp4`、`.m4v`、`.mov`、`.webm` 以外的文件时，回应 400；该位置没有文件时回应 404；对文件夹或文件系统拒绝读取的文件回应 403；`Range` 不是单个可满足的字节范围时，回应 416 并带 `Content-Range: bytes */<大小>`。否则回应 200 和整个文件，或回应 206、该范围及其 `Content-Range`，并带扩展名对应的媒体类型、`Accept-Ranges: bytes` 和 `Content-Length`。每个回应都带 `Cache-Control: private, no-store` 和 `X-Content-Type-Options: nosniff`。响应体在读取方请求时以 1 MiB 的窗口读取文件，请求中止时停止，文件在读取期间变短时失败。

## Remote 类型

`godot` Remote 方法列在生成的 Cordis API 一节中；它们的第一个参数是普通的 `SessionId`，不需要存活的 Agent：`follow`、`stop`、`control` 与 `input` 作用于该 Session 的当前运行，`godot.run` 则像提示词那样，通过 `ctx.sessionController.resolveAgent` 恢复没有存活 Agent 的 Session，并传递其拒绝，例如 `session/not-found` 与 `session/writer-held`；`installRuntime` 不接受 Session，而是接受引擎的类型：`libgodot` 或[其他引擎](#game-engines)的类型。这些方法的类型位于浏览器安全的 [`src/types.ts`](../../packages/gamedev/godot/src/types.ts)。[LiveShare](liveshare.zh.md) 把每个 `godot/*` 端点归类为仅限所有者（`owner-only`），并且从不向共享查看者提供 `godot` 命名空间。

`GodotRunRequest` 启动或重新启动该 Session 的游戏：

| 字段 | 含义 |
|---|---|
| `project` | 包含 `project.godot` 的文件夹，相对于 Session 的工作目录；未给出时，`ctx.godot` 查找最近的项目 |
| `scene` | 代替主场景运行的 `res://` 或 `uid://` 场景 |
| `width`、`height` | 窗口尺寸（像素），须同时给出，均为 1 到 16,384 的整数 |
| `muted` | 使用 Dummy 音频驱动运行；`godot.run` 默认为 false |
| `web` | 像游戏的 Web 构建一样使用兼容性渲染器渲染，而不是项目的渲染器；默认为 false |

`GodotControlRequest` 携带 `action`（`pause`、`resume` 或 `step`）；对于 `step`，还携带帧数 `frames`，即 1 到 100,000 的整数，默认为 1。

`GodotRunView` 描述工具与 Game 标签页看到的一次运行：

| 字段 | 含义 |
|---|---|
| `runId` | 不透明 id，在 Host 进程内唯一 |
| `phase` | [运行生命周期](#run-lifecycle)中的阶段 |
| `startedBy` | `agent` 或 `user` |
| `projectDir`、`projectName` | 项目文件夹，以及设置时的 `application/config/name` |
| `launch` | 启动请求的场景、窗口尺寸与渲染器：`scene`、`width` 与 `height`，请求未给出时均不存在；设置了 `web` 的请求带有 `web: true`；「重新运行」会再次传入它们 |
| `scene` | 已知时，正在运行的场景的 `res://` 路径 |
| `width`、`height` | 游戏窗口尺寸，在游戏报告后提供 |
| `fps`、`frame`、`mouseMode` | 最新 `status` 消息中的值；`mouseMode` 是 Godot 的 `Input.MouseMode`：0 可见、1 隐藏、2 捕获、3 限制在窗口内、4 限制在窗口内且隐藏 |
| `renderer` | 渲染驱动与渲染方法，例如 `metal / forward_plus` |
| `muted`、`windowless`、`runtime` | 是否静音、是否无窗口渲染，以及运行时类型：`libgodot`，或其他引擎的 `unreal` |
| `layer` | 无窗口 macOS 运行的 `GodotRunLayer`，在游戏报告后、且 LibGodot 构建发布了它时提供：同一登录会话中的进程借以用 CALayerHost 显示游戏图层的 CAContext `context`，以及每个图层点对应的游戏窗口像素数 `scale` |
| `exitCode`、`signal` | 进程如何结束 |
| `message` | 失败或崩溃的说明，附带进程输出的末尾 |
| `errorCount`、`warningCount` | 该运行的错误级条目数与警告条目数 |
| `startedAt` | 启动时间，单位为自 epoch 起的毫秒数 |

`GodotRuntimeView` 描述引擎的就绪程度。其他引擎的视图在每种状态下都以 `kind` 写明该引擎，Godot 的视图只在 `ready` 时写明：

| `state` | 含义与字段 |
|---|---|
| `ready` | 引擎可以运行游戏：`windowless`、`commandModifier`（Host 上「粘贴」等快捷键的修饰键），以及引擎的 `version`；由 `runnerPath` 与 `libgodotPath` 指定的 Godot 运行时没有它 |
| `missing` | 可以安装 Godot 的托管运行时，或其他引擎缺少内容，例如需要用户安装该引擎；`message` 说明应怎么做 |
| `installing` | 安装正在进行；报告进度后，`progress` 含其 `phase`（`downloading`、`verifying`、`extracting` 或 `preparing`）、`completedBytes` 与 `totalBytes` |
| `failed` | 上一次安装失败，或某个已配置的路径不可用；`message` 说明原因 |
| `unsupported` | 引擎没有适用于这台电脑的构建；`message` 说明原因 |

`GodotFollowItem` 是 follow 流中的一项：

| `type` | 字段 |
|---|---|
| `snapshot` | `run`（或 null）、`runtime`、`logs`（至多 200 条）与 `cursor` |
| `run` | `run`，即最新视图 |
| `logs` | `entries`（至多 200 条，最旧的在前）与 `cursor` |
| `runtime` | `runtime` |

`GodotViewItem` 是视图流中唯一的一项 `{ type: 'shown' }`，`ctx.godot` 在视图计入后发送它。

该包新增以下 Remote 错误码：

| 错误码 | 详情 | 触发条件 |
|---|---|---|
| `godot/no-project` | `directory` | 没有与请求匹配的 `project.godot`，或其 `scene` 既不是已存在的 `res://` 文件，也不是 `uid://` 引用 |
| `godot/runtime-unavailable` | `message` | 没有可以解析的运行时、某个已配置的运行时路径不可用，或没有插件注册所请求的引擎 |
| `godot/not-running` | 无 | Session 没有运行，或其游戏不接受请求 |
| `godot/stale-run` | `runId` | `input` 指向的运行不是该 Session 的当前运行 |
| `godot/too-many-runs` | `limit` | 其他 Session 的游戏（包括仍在停止的已关闭 Session 的游戏）已占满运行上限，且其中没有由 agent 启动并已闲置 `idleRunStopMs` 的游戏；agent 的启动要等 `runSlotWaitMs` 之后才这样失败 |
| `godot/low-memory` | `availableBytes`、`requiredBytes` | 运行启动时电脑的可用内存少于 `minAvailableMemoryBytes`；agent 的启动要等 `memoryWaitMs` 之后才这样失败 |
| `godot/request-failed` | `message` | 游戏拒绝了请求，或没有及时回答，或项目设置为 C# 且含有 C# 脚本，或其他引擎的插件无法完成请求 |

无效的输入事件、窗口尺寸与单步帧数会以 `gateway/bad-request` 失败。

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.zh.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxdevlog--devlogservice"></a>

### `ctx.devlog` — `DevlogService`

Owner of the `devlog_add` tool, the `devlog` system prompt section and game MCP provider, the `devlog` Remote, and its media route.

```ts cordis-catalog
/**
 * A project's devlog for the Create devlog dialog.
 * @param directory - absolute path of the project folder.
 * @param signal - cancellation.
 * @returns the entries with their clips, and the devlog videos.
 * @throws Error when the folder is not an absolute path; {@link HarnessError} `DEVLOG_PROJECT` when it is missing.
 */
@Remote async project(directory: string, signal: AbortSignal): Promise<DevlogProjectView>

/**
 * Start a devlog video of a project: make its folder in `devlog/episodes/` with what it covers.
 * @param directory - absolute path of the project folder.
 * @param request - the entries and clips, the shape, and the notes.
 * @param signal - cancellation.
 * @returns the folder, the video's number, and the covered entries.
 * @throws Error when the folder is not an absolute path; the `devlog/*` RemoteErrors of a request the devlog does
 * not hold.
 */
@Remote async startEpisode(directory: string, request: DevlogEpisodeRequest, signal: AbortSignal): Promise<DevlogEpisodeStart>
```

Source: [`packages/gamedev/devlog/src/index.ts`](../../packages/gamedev/devlog/src/index.ts)

<a id="ctxgameaddons--gameaddons"></a>

### `ctx.gameAddons` — `GameAddons`

Owner of the add-on catalog, the `game_addons` tool, the `game-addons` system prompt section, the add-on guides' skill provider, the user's add-on switches, and the `gameAddons` Remote.

```ts cordis-catalog
/**
 * The catalog add-ons that agents may use, in catalog order, for plugins that name them to the model, such as the
 * graphics review; read it for each use, since the user's switches change it. The service is reachable only once its
 * catalog loaded.
 * @returns the entries that the user has not turned off.
 */
allowedEntries(): readonly GameAddon[]

/**
 * The catalog with whether agents may use each add-on and, when the folder holds a Godot project, each add-on's
 * presence there, for the Add-ons dialog.
 * @param directory - absolute folder: the project folder or a folder up to three levels above it.
 * @param signal - cancellation.
 * @returns the project folder when there is one, every catalog add-on, and their icons.
 * @throws Error when the folder is not an absolute path.
 */
@Remote async project(directory: string, signal: AbortSignal): Promise<GameAddonsProjectView>

/**
 * The catalog with whether agents may use each add-on, without a project, for the add-ons' pages on each part of a
 * game, which name the add-ons that do each part's work.
 * @returns every catalog add-on and their icons.
 */
@Remote async catalog(): Promise<GameAddonsCatalogView>

/**
 * Turn an add-on on or off for agents, the Session's and connected ones, as the Add-ons dialog's switch asks. The
 * choice is saved in the `allowed` setting of the plugin's profile entry and applies without a restart, to every
 * project.
 * @param id - catalog id.
 * @param allowed - whether agents may use the add-on.
 * @returns once the setting is saved and applied.
 * @throws {RemoteError} `game-addons/unknown-addon` for an id the catalog does not have, and
 *   `game-addons/settings-unavailable` when the Host runs no Settings service or the plugin has no profile entry.
 */
@Remote async setAllowed(id: string, allowed: boolean): Promise<void>
```

Source: [`packages/gamedev/game-addons/src/index.ts`](../../packages/gamedev/game-addons/src/index.ts)

<a id="ctxgameengines--gameengines"></a>

### `ctx.gameEngines` — `GameEngines`

Host owner of the choice of game engines and of their installation.

```ts cordis-catalog
/**
 * Register how an engine installs. A chosen engine that is missing starts to install at once.
 * @param provider - the engine's installation.
 * @returns the disposer that withdraws it.
 * @throws {Error} when a provider of the same engine is registered.
 */
provide(provider: GameEngineProvider): () => void

/**
 * The engines the user chose.
 * @returns them in display order, or undefined before a choice.
 */
chosen(): readonly GameEngineId[] | undefined

/**
 * Whether agents get the engine's tools: the user chose it, or chose nothing yet and the engine is Godot.
 * @param id - the engine.
 * @returns whether its plugin offers its tools.
 */
offers(id: GameEngineId): boolean

/**
 * Follow the choice and the engines for the window.
 * @param signal - stream cancellation.
 * @returns the current view, then the view after each change, until cancelled or the plugin is disposed.
 */
@Remote({ mode: 'stream' }) async* follow(signal: AbortSignal): AsyncIterable<GameEnginesView>

/**
 * Save the engines the user builds games with. Each one that is missing installs at once, and agents get the tools
 * of exactly these engines from their next step on.
 * @param engines - at least one engine.
 * @returns once the choice is saved.
 * @throws {RemoteError} `gateway/bad-request` for no engine, and `game-engines/settings-unavailable` when the Host
 *   runs no Settings service or the plugin has no profile entry.
 */
@Remote async choose(engines: GameEngineId[]): Promise<void>

/**
 * Install an engine, or join its running installation, such as again after one failed.
 * @param id - the engine.
 * @param signal - ends this wait; the installation continues.
 * @returns the engine once the installation settled.
 * @throws {RemoteError} `gateway/bad-request` for an engine that no plugin provides.
 */
@Remote async installEngine(id: GameEngineId, signal: AbortSignal): Promise<GameEngineView>

/**
 * Record that the user accepted the license of an engine that WASD Engine installs itself, and install the engine.
 * @param id - the engine.
 * @param version - the version of the license that the user read, from the engine's view.
 * @param signal - ends this wait; the installation continues.
 * @returns the engine once the installation settled.
 * @throws {RemoteError} `gateway/bad-request` for an engine that no plugin provides, one without a license to
 *   accept, and another version than the engine's current license.
 */
@Remote async acceptTerms(id: GameEngineId, version: string, signal: AbortSignal): Promise<GameEngineView>
```

Source: [`packages/gamedev/game-engines/src/index.ts`](../../packages/gamedev/game-engines/src/index.ts)

<a id="ctxgamemcp--gamemcpserver"></a>

### `ctx.gameMcp` — `GameMcpServer`

Owner of the MCP endpoint, its game tool providers, and the connected agents' Sessions.

```ts cordis-catalog
/**
 * Offer a plugin's game tools to connected agents for the calling plugin's lifetime. When the provider's description
 * makes the overview of the server instructions longer than 4,096 characters, the part that Claude Code passes to its
 * model, a warning names the length.
 * @param provider - the plugin's identity, readiness, and tools; its tool names start with its id and an underscore.
 * @returns an idempotent disposer that withdraws the tools.
 * @throws when the id is not lowercase letters and digits starting with a letter, or another provider has it.
 */
provide(provider: GameMcpProvider): () => void

/**
 * Find the provider that offers a tool now, so a report of a Session's own tool calls can count them by the plugin
 * connected agents know them by: a Session calls Blender's tools as the MCP client names them, such as
 * `mcp__wasd_blender__execute_python`, and connected agents as `blender_execute_python`.
 * @param name - the tool's name as a Session calls it (its harness definition's name), or as connected agents call it.
 * @returns the provider's id and display name and the tool's name for connected agents, or undefined when no
 * provider offers the tool.
 */
toolOwner(name: string): GameMcpToolOwner | undefined

/**
 * Collect the work of the game tools that stopping the Host would interrupt, for the Desktop app's automatic update
 * restart: the entries of every `game-mcp/activity` listener, this server's own included.
 * @returns the entries, in the order the listeners put them.
 */
async activity(): Promise<readonly GameActivity[]>

/**
 * Follow the server for the window: its state, endpoint, and setup prompt, and the agents seen.
 * @param signal - stream cancellation.
 * @returns the current view, then the view after each change, until cancelled or the plugin is disposed.
 */
@Remote({ mode: 'stream' }) async* watch(signal: AbortSignal): AsyncIterable<GameMcpView>

/**
 * Read whether a game project's folder holds a game yet, for the window's projects view, which offers Start developing
 * for a project whose folder holds only hidden entries, such as Git's folder.
 * @param projectDir - absolute project folder.
 * @param signal - cancellation.
 * @returns `empty` while the folder holds only hidden entries or Windows' `Thumbs.db` and `desktop.ini`, `started`
 *   once it holds anything else, and `unreadable` for a folder that is gone, is not a folder, or may not be read.
 * @throws `gateway/bad-request` when `projectDir` is not an absolute path.
 */
@Remote async projectState(projectDir: string, signal: AbortSignal): Promise<GameProjectState>
```

Source: [`packages/gamedev/game-mcp/src/index.ts`](../../packages/gamedev/game-mcp/src/index.ts)

<a id="ctxgodot--godotcontroller"></a>

### `ctx.godot` — `GodotController`

Host owner of Godot runs: tools for the agent, a Remote for the Game tab, and the frame stream.

```ts cordis-catalog
/**
 * Register another engine, whose games then run in the Game tab as Godot's do. For other Host plugins.
 * @param provider - how the engine finds, starts, and installs.
 * @returns the disposer that withdraws it; its running games go on.
 * @throws {Error} when a provider of the same engine is registered.
 */
registerEngine(provider: GameEngineProvider): () => void

/**
 * The Session's game, log, and screenshot state, for another engine's own tools.
 * @param agent - the Session's live Agent.
 * @returns the state, whose `run` may be a game of any engine.
 * @throws {GodotSessionError} when the Agent is not live.
 */
session(agent: Agent): GodotSession

/**
 * Start or restart the Session's game with another engine, for that engine's own tools, and wait until it runs or
 * has ended.
 * @param agent - the Session's live Agent.
 * @param kind - the engine, which a plugin registered.
 * @param request - project, map, picture size, and arguments; without `muted`, `agentRunsMuted` decides.
 * @param signal - cancellation; it ends the wait, and the game goes on for the Session.
 * @returns the run.
 * @throws {GodotUnavailableError} when no plugin registered the engine.
 * @throws what the engine's `open` throws when it cannot start the game.
 */
async startGame(agent: Agent, kind: OtherEngineKind, request: GodotRunRequest, signal: AbortSignal): Promise<GodotRun>

/**
 * Stop the Session's game, whichever engine runs it, for another engine's own tools.
 * @param agent - the Session's live Agent.
 * @returns after the game ended.
 */
async stopGame(agent: Agent): Promise<void>

/**
 * Follow the Session's game for the Game tab, without resuming the Session: a Session without a live Agent
 * reports no run until its Agent starts one. The runtime is that of the engine whose project the Session's folder holds.
 * @param sessionId - followed Session.
 * @param signal - stream cancellation.
 * @returns a snapshot, then run, log, and runtime changes until cancelled or the plugin is disposed.
 */
@Remote({ mode: 'stream' }) follow(sessionId: SessionId, signal: AbortSignal): AsyncIterable<GodotFollowItem>

/**
 * Start or restart the Session's game from the Game tab; audio plays unless `muted` is set. A Session without a
 * live Agent is resumed first, as a prompt resumes it.
 * @param sessionId - Session whose game starts.
 * @param request - project, scene, window size, and audio.
 * @param signal - cancellation before launch; a resume or a launched run continues for the Session.
 * @returns the new run, launched; the follow stream reports its progress.
 */
@Remote async run(sessionId: SessionId, request: GodotRunRequest, signal: AbortSignal): Promise<GodotRunView>

/**
 * Stop the Session's game.
 * @param sessionId - Session whose run stops.
 * @param signal - cancellation of the wait; stopping continues.
 * @returns after the game ended; `godot/not-running` when the Session has no run.
 */
@Remote async stop(sessionId: SessionId, signal: AbortSignal): Promise<void>

/**
 * Pause, resume, or step the Session's game.
 * @param sessionId - Session whose run changes.
 * @param request - action and step frames.
 * @param signal - cancellation.
 * @returns the run after the change.
 */
@Remote async control(sessionId: SessionId, request: GodotControlRequest, signal: AbortSignal): Promise<GodotRunView>

/**
 * Send user input to the Session's game without waiting for the game to apply it.
 * @param sessionId - Session whose run receives the input.
 * @param runId - run the input was meant for.
 * @param events - at most 256 events in game window pixels.
 * @param signal - cancellation.
 */
@Remote input(sessionId: SessionId, runId: string, events: GodotInputEvent[], signal: AbortSignal): void

/**
 * Count the Session's run as displayed while the stream stays open, so a windowless game keeps its own frame rate and
 * presents its frames; the Game tab holds one while it shows the run's picture. The stream yields one item once the
 * display counts and ends when the run ends.
 * @param sessionId - Session whose run is shown.
 * @param runId - the run the tab shows.
 * @param signal - ends the view.
 * @returns the stream.
 */
@Remote({ mode: 'stream' }) async * view(sessionId: SessionId, runId: string, signal: AbortSignal): AsyncIterable<GodotViewItem>

/**
 * Install a missing runtime, or join the install already running.
 * @param kind - the runtime that the Game tab reports missing.
 * @param signal - stops this wait; the install continues.
 * @returns the runtime view after the install settled; `godot/runtime-unavailable` when no plugin runs games of `kind`.
 */
@Remote async installRuntime(kind: GodotRuntimeKind, signal: AbortSignal): Promise<GodotRuntimeView>

/**
 * Export a project for the Web with WASD Engine's Godot runtime: a single-threaded build without GDExtensions that any
 * static web server can serve and any page can frame. The first export downloads the Web template, about 10 MB, unless
 * the install for the choice of game engines did. The export, which imports the project, waits until the project's
 * import steps and checks in this Host have ended. For other plugins on the Host; the Game tab does not call it.
 * @param request - absolute project folder and output folder.
 * @param signal - cancellation; it stops the export process.
 * @returns the exported files.
 * @throws {GodotProjectError} without `project.godot` in the project folder.
 * @throws {GodotTemplateError} when the Web template cannot be downloaded.
 * @throws {GodotExportError} when the export writes no playable build or does not finish within `exportTimeoutMs`.
 * @throws {LowMemoryError} when the computer has less than `minAvailableMemoryBytes` available for `memoryWaitMs` as the export starts.
 */
async exportWeb(request: GodotWebExportRequest, signal: AbortSignal): Promise<GodotWebExport>

/**
 * Check a Web export the way players meet it: serve its folder on a loopback port, open its page in the browser that
 * `webCheckCommand` starts, watch the game run without input for `webCheckSeconds` once it draws frames steadily, and
 * report when it started and became playable, its freezes, frame rate, draw calls, the errors and warnings it printed,
 * findings about them, the problems that make the build unfit to publish, and, when the request names a file, a
 * screenshot of the page as the check last saw it. A check takes one of the `maxHeadlessProcesses` slots of script
 * checks and exports. For other plugins on the Host; the Game tab does not call it.
 * @param request - the export folder, its page, and where to save the screenshot.
 * @param signal - cancellation; it stops the browser.
 * @returns what the check saw.
 * @throws {GodotWebCheckError} when `webCheckCommand` is empty, or the browser ends without a result.
 * @throws {LowMemoryError} when the computer has less than `minAvailableMemoryBytes` available for `memoryWaitMs` as the check starts.
 * @throws {Error} when the request names a screenshot path that is not absolute.
 */
async checkWeb(request: GodotWebCheckRequest, signal: AbortSignal): Promise<GodotWebCheck>

/**
 * Export a project for one desktop platform with WASD Engine's Godot runtime: one ZIP file named after the game,
 * holding the 64-bit x86 Windows executable with the game's pack embedded, or the universal macOS application bundle
 * signed ad hoc. The build opens full screen when the project's stretch mode, `display/window/stretch/mode`, is
 * `canvas_items` or `viewport`, unless the project sets `display/window/size/mode` or makes the window borderless,
 * transparent, or always on top; otherwise it opens the project's window. The first export for a platform downloads its
 * template, about 37 MB for Windows and 118 MB for macOS. While the export runs, the project imports the VRAM
 * compression formats the platform needs. The export, which imports the project, waits until the project's import steps
 * and checks in this Host have ended. For other plugins on the Host; the Game tab does not call it.
 * @param request - absolute project folder, platform, and output folder.
 * @param signal - cancellation; it stops the export process.
 * @returns the exported ZIP file.
 * @throws {GodotProjectError} without `project.godot` in the project folder.
 * @throws {GodotTemplateError} when the platform's template cannot be downloaded.
 * @throws {GodotExportError} when the export writes no ZIP file or does not finish within `exportTimeoutMs`.
 * @throws {LowMemoryError} when the computer has less than `minAvailableMemoryBytes` available for `memoryWaitMs` as the export starts.
 */
async exportDesktop(request: GodotDesktopExportRequest, signal: AbortSignal): Promise<GodotDesktopExport>

/**
 * Export a project for one mobile platform with WASD Engine's Godot runtime: for Android, one APK file named after the
 * game for 64-bit ARM phones and tablets, signed with this computer's Android key, which the first Android export
 * generates; for iOS, an Xcode project that builds the app on a Mac, signed for the request's Team ID, else the one
 * team of the Mac's Apple Development certificates, else none, so that Xcode asks. An Android export first finds a
 * JDK and the Android SDK (`androidJavaPath`, `androidSdkPath`). The first export for a platform downloads its
 * template, about 102 MB for Android and 193 MB for iOS. While the export runs, the project imports the ETC2/ASTC
 * textures mobile builds need. The export, which imports the project, waits until the project's import steps and
 * checks in this Host have ended. For other plugins on the Host; the Game tab does not call it.
 * @param request - absolute project folder, platform, output folder, and for iOS the Team ID.
 * @param signal - cancellation; it stops the export process.
 * @returns the build.
 * @throws {Error} when the request's Team ID is not 10 capital letters and digits, before the export starts.
 * @throws {GodotProjectError} without `project.godot` in the project folder.
 * @throws {GodotAndroidToolchainError} when an Android export finds no JDK or Android SDK, or cannot make or read its key.
 * @throws {GodotTemplateError} when the platform's template cannot be downloaded.
 * @throws {GodotExportError} when the export writes no build or does not finish within `exportTimeoutMs`.
 * @throws {LowMemoryError} when the computer has less than `minAvailableMemoryBytes` available for `memoryWaitMs` as the export starts.
 */
async exportMobile(request: GodotMobileExportRequest, signal: AbortSignal): Promise<GodotMobileExport>

/**
 * Export a project as a Linux x86_64 dedicated server with WASD Engine's Godot runtime: one executable,
 * `server.x86_64`, with the pack embedded and the visuals of every resource stripped, which a game server host starts
 * with `--headless`. The first export downloads the Linux release template. Like a Web export, the export waits until
 * the project's import steps and checks in this Host have ended. For other plugins on the Host; the Game tab does not
 * call it.
 * @param request - absolute project folder and output folder.
 * @param signal - cancellation; it stops the export process.
 * @returns the executable.
 * @throws {GodotProjectError} without `project.godot` in the project folder.
 * @throws {GodotTemplateError} when the Linux template cannot be downloaded.
 * @throws {GodotExportError} when the export writes no executable or does not finish within `exportTimeoutMs`.
 * @throws {LowMemoryError} when the computer has less than `minAvailableMemoryBytes` available for `memoryWaitMs` as the export starts.
 */
async exportServer(request: GodotServerExportRequest, signal: AbortSignal): Promise<GodotServerExport>

/**
 * Run a group of headless instances of a project at once, each running the main scene with environment entries of
 * its own, such as a multiplayer game's server and its clients in a local test. The group first imports the project
 * when its import data may be outdated, and holds one of the `maxHeadlessProcesses` slots and the project's import
 * turn while it runs. For other plugins on the Host; the Game tab and the `godot_*` tools do not call it.
 * @param request - absolute project folder, the instances, and the group's deadline.
 * @param signal - cancellation; it stops every instance.
 * @returns how each instance ended, with the end of its output.
 * @throws {GodotProjectError} without `project.godot` in the project folder.
 * @throws {GodotInstancesError} when the group asks for no instance or more than this computer runs at once.
 * @throws {LowMemoryError} when the computer has less than `minAvailableMemoryBytes` available for `memoryWaitMs` as the group starts.
 */
async runInstances(request: GodotInstancesRequest, signal: AbortSignal): Promise<GodotInstancesReport>

/**
 * Record the Session's game for other Host plugins, such as the previews of WASD Engine Plugins: frames at a steady
 * interval for `seconds` of real time while `events` play, and one larger still. When the Session runs no game, or
 * a game of another project, the recording first starts the project's game as `godot_run` does, muted as
 * `agentRunsMuted` says, and lets it run `startSeconds`; the Game tab shows that run like any other. The Game tab's
 * frame stream stays as it is, because every frame is a screenshot request.
 * @param agent - the Session's live Agent.
 * @param request - project, duration, sizes, still, input, and whether to stop a game the recording started.
 * @param signal - cancellation; it cancels the input too, and stops a game the recording started when
 *   `stopStarted` is set.
 * @returns the frames, the still, and whether the recording started the game.
 * @throws {GodotInputError} for a number outside its range, invalid events, or screenshot coordinates without a
 *   screenshot of the running game.
 * @throws {GodotProjectError} when the recording must start a game and finds no project.
 * @throws {GodotRequestError} when the game refuses a screenshot or an input event, or does not answer in time.
 */
async record(agent: Agent, request: GodotRecordRequest, signal: AbortSignal): Promise<GodotRecording>

/**
 * Import a project with the editor's headless import step, which also loads its enabled editor plugins, for other
 * Host plugins such as the game add-ons installer; the Game tab and the `godot_*` tools do not call it. The step
 * waits for an install of the runtime that the user chose, for a process slot, and for the project's other import
 * steps and checks in this Host.
 * @param projectDir - absolute folder that holds `project.godot`.
 * @param signal - cancellation; it stops the import process.
 * @returns the errors and warnings it logged, with a warning when it did not end normally, or undefined when no Godot
 *   runtime is there and none could be installed.
 * @throws {GodotProjectError} without `project.godot` in the folder.
 * @throws {GodotScriptError} when the import cannot start.
 * @throws {LowMemoryError} when the computer has less than `minAvailableMemoryBytes` available for `memoryWaitMs` as the import starts.
 */
async importProject(projectDir: string, signal: AbortSignal): Promise<GodotImportReport | undefined>
```

Types: [Agent](core.zh.md) · [SessionId](core.zh.md)

Source: [`packages/gamedev/godot/src/index.ts`](../../packages/gamedev/godot/src/index.ts)

<a id="ctxprojecthistory--projecthistoryservice"></a>

### `ctx.projectHistory` — `ProjectHistoryService`

Owner of the versions saved around agent turns, the `projectHistory` Remote, and the account backup.

```ts cordis-catalog
/**
 * A folder's history and sync state; a game project's first call starts its first sync of this run.
 * @param directory - absolute path of the folder.
 * @param signal - cancellation.
 * @returns whether the folder keeps versions, and how it stands against the account.
 */
@Remote async status(directory: string, signal: AbortSignal): Promise<ProjectStatusView>

/**
 * One page of a game project's versions, newest first.
 * @param directory - absolute path of the project folder.
 * @param before - only versions saved before this time, in milliseconds since the epoch; null for the newest.
 * @param signal - cancellation.
 * @returns the versions and whether older ones follow.
 * @throws RemoteError `projectHistory/not-a-project` for a folder whose versions this computer does not keep.
 */
@Remote async versions(directory: string, before: number | null, signal: AbortSignal): Promise<HistoryPage>

/**
 * The files a version changed since the version it was based on.
 * @param directory - absolute path of the project folder.
 * @param version - the version's id.
 * @param signal - cancellation.
 * @returns the changed files, sorted by path.
 * @throws RemoteError `projectHistory/not-a-project`; `projectHistory/unknown-version` for a version the project lacks.
 */
@Remote async changes(directory: string, version: string, signal: AbortSignal): Promise<ChangedFileView[]>

/**
 * Restore a version of a game project, or some of its files, after saving the current files as a version. Answers
 * once the project's agents have the note about the changed files, or after `noteWaitMs`.
 * @param directory - absolute path of the project folder.
 * @param version - the version's id.
 * @param paths - the files to restore, with `/` separators; null restores every file.
 * @param signal - cancellation.
 * @returns the version the folder now holds, the files that changed, and the folder that received the files no
 * version held that stood where the version's files go.
 * @throws RemoteError `projectHistory/not-a-project`; `projectHistory/unknown-version`; `projectHistory/busy` while a
 * turn runs in the project.
 */
@Remote async restore(directory: string, version: string, paths: readonly string[] | null, signal: AbortSignal): Promise<RestoreResultView>

/**
 * Undo the changes of the turn a version ended, keeping later changes that combine with the undo, after saving the
 * current files as a version. Answers once the project's agents have the note about the changed files, or after
 * `noteWaitMs`.
 * @param directory - absolute path of the project folder.
 * @param version - the id of the version that ended the turn.
 * @param signal - cancellation.
 * @returns the version the folder now holds, the files that changed, and the folder that received the files no
 * version held that stood where the undo writes.
 * @throws RemoteError `projectHistory/not-a-project`; `projectHistory/unknown-version`; `projectHistory/busy`;
 * `projectHistory/conflict` when files changed after the turn in ways the undo cannot combine, also files that a turn
 * of another Session changed while this turn ran; nothing changes then.
 */
@Remote async undoTurn(directory: string, version: string, signal: AbortSignal): Promise<RestoreResultView>

/**
 * The signed-in account's backup storage, for the History tab and Continue a game.
 * @param signal - cancellation.
 * @returns it; `signedIn` false when no account is signed in.
 * @throws RemoteError `projectHistory/account` when the site refuses or cannot be reached.
 */
@Remote async backupSettings(signal: AbortSignal): Promise<BackupSettingsView>

/**
 * Back up a game project again whose backup the account deleted for good, as a new backup.
 * @param directory - absolute path of the project folder.
 * @param signal - cancellation.
 * @returns the project's state afterwards.
 * @throws RemoteError `projectHistory/not-a-project`; `projectHistory/account` when the site refuses or cannot be
 * reached.
 */
@Remote async backUpAgain(directory: string, signal: AbortSignal): Promise<ProjectStatusView>

/**
 * Sync a game project now.
 * @param directory - absolute path of the project folder.
 * @param signal - cancellation.
 * @returns its state afterwards.
 * @throws RemoteError `projectHistory/not-a-project`.
 */
@Remote async syncNow(directory: string, signal: AbortSignal): Promise<ProjectStatusView>

/**
 * Take a game project from the computer that holds it, so this computer's versions become the latest.
 * @param directory - absolute path of the project folder.
 * @param signal - cancellation.
 * @returns its state afterwards.
 * @throws RemoteError `projectHistory/not-a-project`; `projectHistory/signed-out`; `projectHistory/account`.
 */
@Remote async takeOver(directory: string, signal: AbortSignal): Promise<ProjectStatusView>

/**
 * Settle a game project that this computer and another changed since they last agreed.
 * @param directory - absolute path of the project folder.
 * @param choice - keep this computer's version, use the account's latest, or combine them.
 * @param signal - cancellation.
 * @returns the files that changed here and the project's state afterwards.
 * @throws RemoteError `projectHistory/not-a-project`; `projectHistory/busy`; `projectHistory/no-base` to combine
 * without a shared earlier version; `projectHistory/conflict` when the versions do not combine, which changes nothing;
 * `projectHistory/signed-out`; `projectHistory/account`.
 */
@Remote async resolve( directory: string, choice: SyncChoice, signal: AbortSignal, ): Promise<{ readonly status: ProjectStatusView; readonly changed: readonly ChangedFileView[] }>

/**
 * Back up a game project that belongs to another account as a game of the signed-in account, under a new id.
 * @param directory - absolute path of the project folder.
 * @param signal - cancellation.
 * @returns the project's state under its new id.
 * @throws RemoteError `projectHistory/not-a-project`; `projectHistory/busy`; `projectHistory/signed-out`.
 */
@Remote async backUpAsMine(directory: string, signal: AbortSignal): Promise<ProjectStatusView>

/**
 * Delete a game project from the account, which keeps it in its trash until the purge; no computer uploads it
 * meanwhile, and this computer keeps its copy and its versions.
 * @param projectId - the project's id.
 * @param signal - cancellation.
 * @throws RemoteError `projectHistory/not-found`; `projectHistory/signed-out`; `projectHistory/account`.
 */
@Remote async deleteBackup(projectId: string, signal: AbortSignal): Promise<void>

/**
 * Restore a game project from the account's trash, so that it backs up again.
 * @param projectId - the project's id.
 * @param signal - cancellation.
 * @throws RemoteError `projectHistory/not-found`, also once the trash period ended; `projectHistory/signed-out`;
 * `projectHistory/account`.
 */
@Remote async restoreBackup(projectId: string, signal: AbortSignal): Promise<void>

/**
 * The signed-in account's game projects, with where each is on this computer.
 * @param signal - cancellation.
 * @returns them, newest first.
 * @throws RemoteError `projectHistory/account`.
 */
@Remote async accountProjects(signal: AbortSignal): Promise<AccountProjectsView>

/**
 * Download one of the account's game projects into a new folder and register it as a Workspace.
 * @param projectId - the project's id.
 * @param parent - absolute path of the folder that receives it, such as `<Documents>/WASD Engine`.
 * @param signal - cancellation.
 * @returns the project folder and its Workspace.
 * @throws RemoteError `projectHistory/not-found`; `projectHistory/exists` when this computer already holds it;
 * `projectHistory/no-space`; `projectHistory/signed-out`; `projectHistory/account`.
 */
@Remote async download(projectId: string, parent: string, signal: AbortSignal): Promise<DownloadedProjectView>

/**
 * Download a read-only copy of a game project that the site lets the signed-in account open, also another account's,
 * into a new folder, and register it as a Workspace. The copy keeps no history, is never backed up, and changes
 * nothing of the project.
 * @param projectId - the project's id.
 * @param parent - absolute path of the folder that receives it, such as `<Documents>/WASD Engine`.
 * @param signal - cancellation.
 * @returns the copy's folder and its Workspace.
 * @throws RemoteError `projectHistory/not-found` when the site lets this account open no copy of the project, or it
 * has no version; `projectHistory/no-space`; `projectHistory/signed-out`; `projectHistory/git-missing`;
 * `projectHistory/account`.
 */
@Remote async downloadCopy(projectId: string, parent: string, signal: AbortSignal): Promise<DownloadedProjectView>
```

Source: [`packages/gamedev/project-history/src/index.ts`](../../packages/gamedev/project-history/src/index.ts)

<a id="ctxwasdplugins--wasdplugins"></a>

### `ctx.wasdPlugins` — `WasdPlugins`

Owner of the export, release, and Browser tools and of the `wasdPlugins` Remote.

```ts cordis-catalog
/**
 * What a project folder released, for the Export / Share button.
 * @param projectDir - absolute folder of a game project.
 * @param signal - cancellation.
 * @returns whether it is a Godot project, the signed-in account's game on the site the app is signed in to, and
 * another folder on this computer that releases the same game.
 */
@Remote async project(projectDir: string, signal: AbortSignal): Promise<WasdProjectView>

/**
 * A project's multiplayer, for the Multiplayer button: its mode, its game, and the game's dedicated servers on the
 * site the app is signed in to.
 * @param projectDir - absolute folder of a game project.
 * @param signal - cancellation.
 * @returns the view; servers that could not be read leave the list empty and name why.
 */
@Remote async multiplayer(projectDir: string, signal: AbortSignal): Promise<WasdMultiplayerView>

/**
 * The launch page of the game project in a Session's folder, for the right Sidebar's Launch page tab: the game's page
 * on the WASD Engine site the app is signed in to, or how the project stands before its first release.
 * @param folder - absolute folder of a Session; the project is the one the game tools find there, in the folder or
 * the levels below it.
 * @param signal - cancellation.
 * @returns the view; `no-project` for a folder without a Godot project, or on a network share.
 */
@Remote async launchPage(folder: string, signal: AbortSignal): Promise<WasdLaunchPageView>

/**
 * Change who can find the game of the project in a Session's folder: everyone, on the site's Explore page, or only
 * people with its link. Making a public game private gives it a new link, and its old link stops working. It waits for
 * the project's turn, since it rewrites the project's link to its game, and refuses while a release of the project is
 * under way.
 * @param folder - absolute folder of a Session, as {@link launchPage} takes it.
 * @param visibility - `public` lists the game on Explore; `private` keeps it to its link.
 * @param signal - cancellation.
 * @returns the launch page as it is then, or why the game's visibility did not change.
 */
@Remote async setVisibility(folder: string, visibility: WasdVisibility, signal: AbortSignal): Promise<WasdVisibilityChange>

/**
 * Follow the launch pages' changes on this computer: each release of a project while it runs, each visibility
 * change, and the latest release that a Session's own agent finished.
 * @param signal - stream cancellation.
 * @returns the changes so far, then again after each change, until cancelled or the plugin is disposed.
 */
@Remote({ mode: 'stream' }) launchPageChanges(signal: AbortSignal): AsyncIterable<WasdLaunchPageChanges>

/**
 * Follow the links the multiplayer tools ask a window to open, such as a server purchase's confirmation page.
 * @param signal - stream cancellation.
 * @returns the links no window took yet, then again after each change, until cancelled or the plugin is disposed.
 */
@Remote({ mode: 'stream' }) linkRequests(signal: AbortSignal): AsyncIterable<WasdLinkRequests>

/**
 * Take a link for the calling window, which then opens it.
 * @param id - the link.
 * @param signal - cancellation.
 * @returns whether the window took it; false when another window did or the tool stopped waiting.
 */
@Remote claimLink(id: string, signal: AbortSignal): boolean

/**
 * Follow the game library: the games installed on this computer and the downloads in progress.
 * @param signal - stream cancellation.
 * @returns the library, then again after each change, until cancelled or the plugin is disposed; an empty library
 * that says games do not install here where the plugin keeps none.
 */
@Remote({ mode: 'stream' }) library(signal: AbortSignal): AsyncIterable<WasdLibraryView>

/**
 * Start installing a game from the site, or its newer version; the library's stream follows the download.
 * @param slug - the game's address on the site, `/games/<slug>`.
 * @param version - an earlier version of a single-player game; 0 installs the latest.
 * @param signal - cancellation.
 * @returns whether the install started, or why not.
 */
@Remote async installGame(slug: string, version: number, signal: AbortSignal): Promise<WasdLibraryOutcome>

/**
 * Play a game from its page: install the build the site offers this computer unless it is installed already, then
 * start the game as {@link launchGame} does; when the install fails, an installed copy starts instead.
 * @param slug - the game's address on the site, `/games/<slug>`.
 * @param version - an earlier version of a single-player game; 0 plays the latest.
 * @param signal - stops waiting; an install the call began goes on.
 * @returns once the game started, or why it did not, with the refusal when the library refused to start it.
 */
@Remote async playGame(slug: string, version: number, signal: AbortSignal): Promise<WasdLibraryOutcome>

/**
 * Start an installed game once the site still offers it; an online game first installs its newer version and signs
 * in as the app's account. A game WASD Engine took down never starts, and one its creator removed starts only with
 * `anyway`.
 * @param id - the game's id.
 * @param anyway - the player confirmed Play anyway for a game its creator removed, which then starts without online play.
 * @param signal - stops waiting; an update the start began goes on.
 * @returns once the game started, or why it did not, with the refusal when the library refused to start it.
 */
@Remote async launchGame(id: string, anyway: boolean, signal: AbortSignal): Promise<WasdLibraryOutcome>

/**
 * Delete an installed game and its files.
 * @param id - the game's id.
 * @param signal - cancellation.
 * @returns whether it was deleted, or why not.
 */
@Remote async removeGame(id: string, signal: AbortSignal): Promise<WasdLibraryOutcome>

/**
 * Forget a failed download.
 * @param slug - the game's address on the site.
 * @param signal - cancellation.
 */
@Remote dismissLibraryTask(slug: string, signal: AbortSignal): void

/**
 * Pages of the WASD Engine site the app is signed in to, or would sign in to.
 * @param signal - cancellation.
 * @returns the Explore page.
 */
@Remote async links(signal: AbortSignal): Promise<WasdSiteLinks>

/**
 * A one-time link that opens a page of the WASD Engine site signed in as the app's account, which the Play page opens
 * in place of the page, so the site in the app shows the app's account. It works once, within minutes; each new link
 * the site redeems ends the session an earlier one made, and the app's sign-out ends it too.
 * @param next - the page, a path on the site such as `/explore`.
 * @param signal - cancellation.
 * @returns the link, or null while the app is signed out or once the site no longer takes its sign-in.
 */
@Remote async siteSignInLink(next: string, signal: AbortSignal): Promise<string | null>

/**
 * Follow the agents' Browser commands for a window that can drive Browser tabs: those no window has taken yet, and
 * the ids of taken ones whose call still waits, so a window stops a command whose call ended, with the stream's own
 * id, through which the window takes commands; the commands taken through a stream fail once it ends.
 * @param signal - stream cancellation.
 * @returns both lists, then again after each change, until cancelled or the plugin is disposed.
 */
@Remote({ mode: 'stream' }) browserRequests(signal: AbortSignal): AsyncIterable<WasdBrowserRequests>

/**
 * Take a Browser command for the calling window, which then carries it out and settles it. The command fails at once
 * if the window's command stream ends before it settles.
 * @param id - the command.
 * @param follower - the `follower` id of the latest list the window's command stream yielded.
 * @param signal - cancellation.
 * @returns whether the window took it; false when another window did, the command ended, or that stream ended.
 */
@Remote claimBrowserRequest(id: string, follower: string, signal: AbortSignal): boolean

/**
 * End a Browser command the window took, with the page afterwards or why it failed.
 * @param id - the command.
 * @param outcome - how it ended.
 * @param signal - cancellation.
 * @returns whether the outcome reached the waiting tool call; false when the call already ended.
 */
@Remote settleBrowserRequest(id: string, outcome: WasdBrowserOutcome, signal: AbortSignal): boolean
```

Source: [`packages/gamedev/wasd-plugins/src/index.ts`](../../packages/gamedev/wasd-plugins/src/index.ts)

<a id="game-assets-events"></a>

### `game-assets/*` events

<a id="game-assetsrender--waterfall"></a>

#### `game-assets/render` — waterfall

Ask the windows that may read a Session to draw one asset of its workspace as the Assets tab draws it. Return the details and images to claim the request, or call `next()` to delegate. Scope-filtered dispatch (`@deepseek-ai/dsh-scope`): agent-scoped listeners receive only that agent.

```ts cordis-catalog
/**
 * Ask the windows that may read a Session to draw one asset of its workspace as the Assets tab draws it. Return the
 * details and images to claim the request, or call `next()` to delegate. Scope-filtered dispatch
 * (`@deepseek-ai/dsh-scope`): agent-scoped listeners receive only that agent.
 * @param request - the asset, what to draw, the bounds, the calling Agent, and the call's cancellation.
 * @mode waterfall
 */
'game-assets/render'( this: Scoped<Agent>, request: AssetRenderEvent, next: () => Promise<AssetRenderResult>, ): Promise<AssetRenderResult>
```

Types: [Agent](core.zh.md) · [Scoped](scope.zh.md)

Source: [`packages/gamedev/game-assets/src/types.ts`](../../packages/gamedev/game-assets/src/types.ts)

<a id="game-assetsreveal--emit"></a>

#### `game-assets/reveal` — emit

An agent asked to show an asset to the user; the windows that may read the Session open it in the Session's Assets tab.

```ts cordis-catalog
/**
 * An agent asked to show an asset to the user; the windows that may read the Session open it in the Session's
 * Assets tab.
 * @mode emit
 * @param reveal - the Session, the asset, and the animation to play.
 */
'game-assets/reveal'(reveal: AssetReveal): void
```

Source: [`packages/gamedev/game-assets/src/types.ts`](../../packages/gamedev/game-assets/src/types.ts)

<a id="game-audio-events"></a>

### `game-audio/*` events

<a id="game-audiomeasure--waterfall"></a>

#### `game-audio/measure` — waterfall

Ask the windows that may read a Session to decode one sound of its workspace and measure it as the Audio tab plays it. Return the measurements to claim the request, or call `next()` to delegate. Scope-filtered dispatch (`@deepseek-ai/dsh-scope`): agent-scoped listeners receive only that agent.

```ts cordis-catalog
/**
 * Ask the windows that may read a Session to decode one sound of its workspace and measure it as the Audio tab
 * plays it. Return the measurements to claim the request, or call `next()` to delegate. Scope-filtered dispatch
 * (`@deepseek-ai/dsh-scope`): agent-scoped listeners receive only that agent.
 * @param request - the sound, the window to measure, the bounds, the calling Agent, and the call's cancellation.
 * @mode waterfall
 */
'game-audio/measure'( this: Scoped<Agent>, request: AudioMeasureEvent, next: () => Promise<AudioMeasureResult>, ): Promise<AudioMeasureResult>
```

Types: [Agent](core.zh.md) · [Scoped](scope.zh.md)

Source: [`packages/gamedev/game-audio/src/types.ts`](../../packages/gamedev/game-audio/src/types.ts)

<a id="game-audioreveal--emit"></a>

#### `game-audio/reveal` — emit

An agent asked to play a sound to the user; the windows that may read the Session open it in the Session's Audio tab.

```ts cordis-catalog
/**
 * An agent asked to play a sound to the user; the windows that may read the Session open it in the Session's
 * Audio tab.
 * @mode emit
 * @param reveal - the Session and the sound.
 */
'game-audio/reveal'(reveal: AudioReveal): void
```

Source: [`packages/gamedev/game-audio/src/types.ts`](../../packages/gamedev/game-audio/src/types.ts)

<a id="game-engines-events"></a>

### `game-engines/*` events

<a id="game-engineschanged--emit"></a>

#### `game-engines/changed` — emit

The user's choice of game engines changed.

```ts cordis-catalog
/**
 * The user's choice of game engines changed.
 * @mode emit
 */
'game-engines/changed'(): void
```

Source: [`packages/gamedev/game-engines/src/index.ts`](../../packages/gamedev/game-engines/src/index.ts)

<a id="game-mcp-events"></a>

### `game-mcp/*` events

<a id="game-mcpactivity--waterfall"></a>

#### `game-mcp/activity` — waterfall

Collect the work of the game tools that stopping the Host would interrupt, as the Desktop app's automatic update restart reads it through `ctx.gameMcp.activity()` before it restarts the app: each listener puts its own entries before the entries of `next()`. This package adds the tool calls of connected agents (`connected-agents`).

```ts cordis-catalog
/**
 * Collect the work of the game tools that stopping the Host would interrupt, as the Desktop app's automatic
 * update restart reads it through `ctx.gameMcp.activity()` before it restarts the app: each listener puts its own
 * entries before the entries of `next()`. This package adds the tool calls of connected agents (`connected-agents`).
 * @mode waterfall
 * @param next - the entries of the remaining listeners.
 */
'game-mcp/activity'(next: () => Promise<readonly GameActivity[]>): Promise<readonly GameActivity[]>
```

Source: [`packages/gamedev/game-mcp/src/provider.ts`](../../packages/gamedev/game-mcp/src/provider.ts)

<a id="game-mcpproject-created--emit"></a>

#### `game-mcp/project-created` — emit

A connected agent's `create_game_project` created a game project, before the agent receives the result; a call that created none does not emit it.

```ts cordis-catalog
/**
 * A connected agent's `create_game_project` created a game project, before the agent receives the result; a call
 * that created none does not emit it.
 * @mode emit
 * @param created - the calling agent, the new folder, and the model the agent named.
 */
'game-mcp/project-created'(created: GameMcpProjectCreated): void
```

Source: [`packages/gamedev/game-mcp/src/provider.ts`](../../packages/gamedev/game-mcp/src/provider.ts)

<a id="game-mcpreveal--emit"></a>

#### `game-mcp/reveal` — emit

A connected agent's call asked the WASD Engine window to show a Session, such as the one whose game it started; the Host forwards it to the windows that may read the Session.

```ts cordis-catalog
/**
 * A connected agent's call asked the WASD Engine window to show a Session, such as the one whose game it
 * started; the Host forwards it to the windows that may read the Session.
 * @mode emit
 * @param sessionId - Session to show.
 */
'game-mcp/reveal'(sessionId: SessionId): void
```

Types: [SessionId](core.zh.md)

Source: [`packages/gamedev/game-mcp/src/types.ts`](../../packages/gamedev/game-mcp/src/types.ts)

<a id="game-mcptool-result--emit"></a>

#### `game-mcp/tool-result` — emit

A connected agent's call of a provider tool finished, after its result was made; `search_game_tools`, `create_game_project`, a refused call, and a call of an unknown tool do not emit it.

```ts cordis-catalog
/**
 * A connected agent's call of a provider tool finished, after its result was made; `search_game_tools`,
 * `create_game_project`, a refused call, and a call of an unknown tool do not emit it.
 * @mode emit
 * @param result - the provider, tool, arguments, calling agent, Session, named model, whether the call failed or was
 *   cancelled, and the failure's code and message.
 */
'game-mcp/tool-result'(result: GameMcpToolResult): void
```

Source: [`packages/gamedev/game-mcp/src/provider.ts`](../../packages/gamedev/game-mcp/src/provider.ts)

<a id="godot-events"></a>

### `godot/*` events

<a id="godotprepare-project--parallel"></a>

#### `godot/prepare-project` — parallel

Let plugins finish project setup before the first play or client export imports its files.

```ts cordis-catalog
/**
 * Let plugins finish project setup before the first play or client export imports its files.
 * @param path - absolute project folder.
 * @param signal - cancellation of the operation that will import the project.
 * @mode parallel
 */
'godot/prepare-project'(path: string, signal: AbortSignal): void | Promise<void>
```

Source: [`packages/gamedev/godot/src/index.ts`](../../packages/gamedev/godot/src/index.ts)

<a id="godotrecord--waterfall"></a>

#### `godot/record` — waterfall

Ask the windows that may read a Session to encode a recording of its game into a video. Return the video's facts after uploading it to claim the request, or call `next()` to delegate. Scope-filtered dispatch (`@deepseek-ai/dsh-scope`): agent-scoped listeners receive only that agent.

```ts cordis-catalog
/**
 * Ask the windows that may read a Session to encode a recording of its game into a video. Return the video's facts
 * after uploading it to claim the request, or call `next()` to delegate. Scope-filtered dispatch
 * (`@deepseek-ai/dsh-scope`): agent-scoped listeners receive only that agent.
 * @param request - the recording, its frame rate and sheet, the size limit, the calling Agent, and the call's cancellation.
 * @mode waterfall
 */
'godot/record'( this: Scoped<Agent>, request: GodotVideoEncodeEvent, next: () => Promise<GodotVideoEncodeResult>, ): Promise<GodotVideoEncodeResult>
```

Types: [Agent](core.zh.md) · [Scoped](scope.zh.md)

Source: [`packages/gamedev/godot-protocol/src/types.ts`](../../packages/gamedev/godot-protocol/src/types.ts)
<!-- END GENERATED cordis-surface -->

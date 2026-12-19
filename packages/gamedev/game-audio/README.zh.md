---
description: "面向 agent（智能体）的音频：每个会话和 WASD Engine 的 MCP 服务器都提供 audio_search 与 audio_review 工具，用于列出游戏项目的音效、对白和音乐并进行测量：一次在一张表中测量多个声音，或按音频标签页播放的方式深入测量一个声音，可按需附带波形图；另有音频标签页、SuperCollider 工具与 ElevenLabs 音效共用的浏览器安全音频模块。"
kind: "package-reference"
---

# @deepseek-ai/dsh-game-audio

[English](README.md) | 中文

## 概述

音频插件让无法收听的 agent（智能体）也能审阅游戏的音效、对白和音乐。`audio_search` 按类型、格式和时长列出项目中的声音。`audio_review` 在一张表中测量多个声音或文件夹的时长、响度、峰值、静音和击打，或深入测量一个声音的削波、频谱、循环衔接、立体声声道和 Godot 导入设置；两种方式都可按需绘制波形，它还可以在用户的音频标签页中打开声音。通过 WASD Engine 的 MCP 服务器连接的 agent 获得同样的工具。`./audio` 导出包含游戏工具共用的格式、解码器、测量和图像。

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

WASDEngine 覆盖层 [`game-tools.cordis.patch.yml`](../../bundle/web-app/wasdengine/game-tools.cordis.patch.yml) 在每个 Web 和 Desktop 配置文件中、音频标签页的 `ui-game-audio` 行之后插入 `game-audio` 行，不带配置：

```yaml
- id: game-audio
  name: '@deepseek-ai/dsh-game-audio'
```

插件需要 `tools` 和 `workingDirectory` 服务。有 `attachments` 和 `llm` 服务时，它把图像交给模型接受图像的会话；有 [`@deepseek-ai/dsh-game-mcp`](../game-mcp/README.zh.md) 的 `gameMcp` 服务时，它把工具提供给已连接的 agent。游戏工具开关不列出它。

| 字段 | 默认值 | 含义 |
|---|---|---|
| `measureTimeoutMs` | `60000` | 窗口为 `audio_review` 读取、解码并测量一个声音的时限；调用排在其他调用的声音之后等待的时间不计在内 |
| `maxReviewSeconds` | `300` | 一次 `audio_review` 调用对每个声音测量的最长片段，单位为秒 |
| `maxReviewSounds` | `64` | 一次带 `paths` 的 `audio_review` 调用在表中测量的最多声音数 |
| `maxPreviewBytes` | `268435456` | 窗口（或为表中的 `.wav` 文件测量的 Host）为测量而读取的最大文件，也是 Host 对一个文件的采样最多解码的字节数，256 MiB |
| `maxFolders` | `2000` | 一次项目遍历列出的文件夹数，包括项目文件夹本身 |
| `maxSounds` | `5000` | 一次项目遍历收集的声音数 |

### 工具

| 工具 | 作用 |
|---|---|
| `audio_search` | 遍历项目文件夹，查找 WAV、MP3、Ogg Vorbis 与 Opus、FLAC 和 AIFF 文件，跳过隐藏文件夹和 `node_modules`，读取每个文件的文件头，并列出声音及其类型、格式、编码、声道、采样率、时长和大小，以及每个文件夹中各类声音的数量。`query` 先排名称以它开头的声音，再排名称和路径包含它的声音，最后排路径按顺序包含其字母的声音；`kind`（`effect`、`dialogue` 或 `music`）和 `folder` 缩小列表范围；`limit`（1 到 200，默认 50）和 `offset` 用于分页 |
| `audio_review` | 带 `paths` 时，按给出的顺序在一张表中测量最多 `maxReviewSounds` 个声音：给出的文件夹按项目遍历的顺序加入其中及其下层的声音，不含声音的路径保留一行说明原因。每个声音都从开头测量，最多测量 `maxReviewSeconds`，给出类型、时长、响度（短于一个 400 毫秒块的声音按包含它、其后为静音的那个块计算）、峰值、削波采样数、两端的静音，以及对于由 Host 测量的音效，其击打的时间或它是否平稳。Host 自己解码整数 PCM 或浮点采样的 `.wav` 文件，不需要窗口，每个声音解码后的采样最多 `maxPreviewBytes`；其他格式、其他编码的 WAV 文件以及名为 `.wav` 却不是 WAV 文件的文件逐个交给窗口，失败的声音（例如损坏的 `.wav` 文件）保留其行并说明原因。`picture` 附加一张由 Host 测量的声音的波形图，按行号编号。带 `path` 时，请求一个可以读取该会话的 WASD Engine 窗口，以声音自身的采样率解码并测量它：每个声道的峰值和 RMS 电平、按 ITU-R BS.1770 计算的响度、开头和结尾低于 -60 dBFS 的静音、去除直流偏移后的最强频谱成分和频谱质心（只有直流偏移的声音没有这两项）、游戏所播放循环的结尾与其开头的衔接，以及两个声道的相关性与平衡。它从声音旁边的 `.import` 文件读取 Godot 的导入方式；只有 `picture` 为 true 且模型接受图像时才返回波形与频谱图；`show` 会在用户跟随的会话的音频标签页中打开该声音：subagent（子智能体）或队友的声音在其主导者的会话中打开。`start` 和 `end` 用于测量长音轨的一部分，最长为 `maxReviewSeconds`；比音频标签页解码上限（其 `maxDecodedSeconds`，默认 20 分钟）更长的声音，或解码后的采样所占内存超过其 `maxDecodedBytes`（默认 512 MiB）的声音，会在窗口解码之前以 `AUDIO_TOO_LARGE` 失败 |

声音的类型取自其文件名、或从最近的文件夹起其上级文件夹中，第一个表示类型的单词：`sfx`、`fx`、`sound`、`foley`、`ui` 或 `ambience` 表示音效，`voice`、`vo`、`dialogue`、`speech`、`narrator` 或 `bark` 表示对白，`music`、`bgm`、`ost`、`soundtrack`、`song` 或 `jingle` 表示音乐。路径中没有这类单词时，30 秒及以上的声音算作音乐，其余算作音效。

表格下方的检查行指出游戏中播放效果不好的问题：同一类型中响度相差超过 6 dB 的声音、开头晚了 50 毫秒或更多的音效或对白、削波的采样、某一端有 0.25 秒或更长静音的音乐（循环播放时会成为间隙），以及只测量了一部分的声音。随后一行说明表格没有包含的内容：超出上限的声音、遍历时无法读取或无法完整列出的文件夹，以及需要窗口的声音。

单个声音审阅结果的文本会对游戏中播放效果不好的问题给出警告：达到满刻度而削波的采样、为 NaN 或无穷大的采样（各项数值把它们当作静音）、比满刻度高 40 dB 或更多的峰值（不稳定的滤波器会产生这种峰值）、直流偏移、开头有 50 毫秒或更长静音因而播放延迟的音效或对白、在 Godot 循环处会有咔哒声的衔接、相位相反的声道，以及两个声道采样完全相同的立体声文件。

衔接是游戏所播放循环的衔接，从整个解码后声音中循环跳转两侧的采样测量，与所测量的片段位于何处无关：在 Godot 导入设置的循环点之间（WAV 导入以采样帧计，Ogg 或 MP3 导入从其偏移量到声音结尾），或在 WAV 文件采样器块所存储的第一个循环的循环点之间，Godot 默认遵循后者：按循环的类型正向、来回或反向播放，Godot 不播放的类型的循环不算循环；没有任何循环设置的声音整体重复。乒乓循环没有衔接，反向循环的跳转与正向循环连接同样的两帧；当循环位于声音之外或其循环点无法定位时，审查会如实说明，而不是测量另一处衔接。

通过 WASD Engine 的 MCP 服务器连接的 agent 在提供方 `audio` 下使用这些工具，每个工具都必须提供 `project`，即游戏项目文件夹的绝对路径；两个工具都标记为只读，在已连接 agent 于该项目中的会话里运行；即使会话属于登记在其上层的游戏项目，声音路径也从 `project` 文件夹算起；并在结果文本之后以 PNG 字节发送图像。`search_game_tools` 报告该提供方已就绪；没有打开的 WASD Engine 窗口时，还会说明在用户打开窗口之前 `audio_review` 只能带 `paths` 测量 `.wav` 文件。

### 音频模块

`./audio` 导出是浏览器安全的，且没有依赖：客户端打包纯净性检查只把 `@deepseek-ai/dsh-game-audio/audio` 作为可内联的线路层放行，因此音频标签页内联它，而 Host 工具和 SuperCollider 导入它。出于这个原因，它的错误继承 `Error` 而不是 `HarnessError`：`WavDecodeError` 和 `DecodePlanError` 带有文件无法解码的原因，调用本模块的每个工具读取该原因，并用自己的措辞报告失败。

| 导出 | 作用 |
|---|---|
| `audioFormatOf`、`AUDIO_EXTENSIONS` | 按小写扩展名列出的格式，以及媒体类型和该格式是否由浏览器解码 |
| `audioCategoryOf`、`pathWords` | 根据路径和时长判断声音的类型 |
| `probeAudio` | 从几个较小的字节窗口读取文件头信息：WAV 和 AIFF 的块（包括 WAV 采样器块的第一个循环及其类型）、FLAC 的 STREAMINFO、MP3 的 Xing、Info 或 VBRI 帧数减去 LAME 编码器延迟和填充，或按第一帧的比特率估算，以及 Ogg 流最后的 granule 位置；精心构造的文件所述的内容可能少于它实际包含的 |
| `decodePlan`、`DecodePlanError` | 浏览器的解码器能从文件中得到多少音频，在解码之前按解码器读取的方式从文件的全部字节计算：WAV 文件的采样一直到文件末尾，FLAC 中每个 CRC-8 匹配的帧头的采样（无论其 STREAMINFO 怎么写），解码器从第一帧开始跟随的 MP3 帧链，以及第一个音频流中 CRC-32 匹配的 Ogg 页（按每个 Opus 或 Vorbis 数据包最多能得到的长度计算）；计数到给定长度即停止。对于 MP3 与 Ogg，计划只保留它计入的帧和页，窗口只解码这些，因此解码器得到的音频不会超过计划所允许的 |
| `openAiff`、`decodeAiff` | 浏览器不解码的 AIFF 和 AIFC 采样：任一字节序的 8 到 32 位整数 PCM、无符号 8 位，以及 32 位和 64 位浮点；`openAiff` 定位采样并逐个读取而不复制，`decodeAiff` 复制全部采样 |
| `decodeWav`、`decodeWavSteps`、`findWavData`、`encodeWav16`、`WavDecodeError`、`WAV_MAX_CHANNELS`、`WAV_SAMPLE_RATES` | 把 8、16、24、32 位整数 PCM 或 32 位浮点的 WAV 文件（也包括扩展格式；1 到 64 个声道，采样率 1 到 768 kHz）解码为浮点采样，对无法解码的文件给出原因：`findWavData` 根据采样之前的块找到采样，对大文件也可只看其开头的字节，并把声明为 0 字节的数据块（流式写入程序会留下这种块）读到文件末尾，`decodeWav` 解码全部采样或前若干帧，`decodeWavSteps` 则分步完成同样的解码；以及从浮点采样写出 16 位 PCM 的 WAV 文件，需要时附带把整个声音标记为正向循环的 sampler 块 |
| `analyzeAudio`、`integratedLoudness`、`paddedLoudness`、`loopSeam`、`seamFrames`、`stereoImage`、`seamClicks`、`FAR_BEYOND_FULL_SCALE` | 对交错浮点采样的测量；为 NaN 或无穷大的采样会被计数并按静音读取，因此各项数值都保持有限；`paddedLoudness` 把短于一个 400 毫秒块的声音按包含它、其后为静音的那个块计算响度；`loopSeam` 根据 `seamFrames` 给出的循环跳转两侧的帧测量循环衔接；`FAR_BEYOND_FULL_SCALE` 即 +40 dBFS 的峰值，音频工具和 SuperCollider 的分析从这里起警告这是故障而非电平问题 |
| `countHits` | 声音的击打：声道混合信号中每 5 毫秒一个的 10 毫秒窗口，其电平在最响窗口的 20 dB 以内、比之前 40 毫秒中最安静的窗口高出至少 9 dB，并且距上一个这样的窗口至少 80 毫秒；以及声音是否平稳，即各窗口的第 10 与第 90 百分位相差不到 8 dB |
| `trimAndLevel` | 生成的音效如何定稿：除非它循环，否则把静音裁到声音之前 2 毫秒和之后 20 毫秒，并加 2 毫秒淡入和 10 毫秒淡出；然后仅用增益调到某一响度（按表格的方式测量），并限制增益使峰值保持在上限以下 |
| `drawAudioImage`、`describeAudioImage` | 原始 RGB 格式的图像，以及说明其面板和网格的句子 |
| `drawWaveformSheet`、`waveformColumns`、`waveformSheetSize` | 多个声音波形的一张图：每个声音一个编号面板，每行八个，各自按声音本身的时长和满刻度绘制，并在每次击打处画一个刻度；声音测量后即缩减为其面板的像素列，编号由调用方传入的绘制函数绘制 |
| `analyzeAudioSteps`、`stereoImageSteps`、`paddedLoudnessSteps`、`countHitsSteps`、`drawAudioImageSteps`、`waveformColumnsSteps`、`finish` | 以生成器形式给出的相同测量和图像，每处理约 `STEP_FRAMES` 帧或一列图像就暂停一次：`finish` 一次运行到底，音频标签页和 Host 的表格则在各自的其他事件之间每次运行一个分片 |
| `AUDIO_ERROR` | 工具的错误码，窗口无法完成请求时用它作答 |

`./png` 导出 `encodePng` 用 `node:zlib` 把图像的 RGB 像素编码为 PNG 文件，因此只有 Host 代码导入它：SuperCollider 工具和 `godot_audio`。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 —— 点击展开</summary>

`audio_review` 在项目文件夹内解析路径，检查其格式以及文件是否存在，在 Host 上读取文件头和 Godot 导入设置，然后以会话的 Agent 为作用域发出带作用域的 waterfall 事件 `game-audio/measure`，并以秒为单位指明游戏所播放的循环，作为要测量其衔接的循环。请求从会话头部记录的文件夹命名声音，窗口也以该文件夹解析会话的路径，因此工作目录移到项目文件夹之下的 agent（例如执行 `working_directory` 之后，或在子文件夹中启动的 subagent）测量的正是它所指定的文件。远程事件允许列表把请求转发给可以读取该会话的窗口；第一个作答的浏览器插件通过 `workspaceFiles.readBytes` 读取文件、解码、测量所请求的片段并绘制图像；没有窗口作答时，插件的兜底以 `AUDIO_NO_WINDOW` 拒绝。当 Host 可选的 `typertGateway` 报告没有已连接的窗口时，审查会立即以 `AUDIO_NO_WINDOW` 失败，而不发出请求，因为网关会把请求留给之后连接的窗口。每个窗口都会回答它可以回答的每个请求，每次测量一个声音，因此 Host 按调用到达的顺序每次只发出一个请求：调用的时限 `measureTimeoutMs` 从它的请求发出时开始计算，而不是从它排在其他调用之后开始等待时计算；在等待期间结束的调用会离开队列，不发出请求。该工具本身没有时限。答复的每个字段在进入结果之前都会经过带边界的校验：有限数值、最多 64 个声道，以及最大 16 MiB 的 PNG。窗口自身的失败保留其消息和错误码，例如 `AUDIO_UNREADABLE`，并按 agent 指定的方式命名声音。`show` 为调用者 subagent 树的根（通过可选的 `subagents` 服务找到）发出 `game-audio/reveal`，没有存活的根时则为调用者自己的会话发出；音频标签页据此打开该声音。

带 `paths` 的 `audio_review` 先确定各行：每个路径都在项目文件夹内解析，文件夹按 `audio_search` 遍历项目的方式、以同样的上限遍历，每个声音只计一次。Host 读取每个 `.wav` 文件，每次四个，超过 16 MiB 的文件单独处理：先读取采样之前的块，由 `findWavData` 在前 64 KiB 中找到，找不到时在整个文件中找；然后只读取其前 `maxReviewSeconds` 的采样，帧数最多为 `maxPreviewBytes` 按 32 位浮点解码后所能容纳的数量。它用 `decodeWavSteps` 解码这些采样，并用生成器形式的测量（包括击打、波形像素列以及短声音的响度）测量它们，每 10 毫秒让 Host 处理一次其他事件；要绘制的声音只保留其面板的像素列。调用结束后，Host 不再开始新的文件，并在进行中的测量于其下一步停止之后，以调用结束的原因使调用失败。解码器不读取的 WAV 编码（例如 ADPCM、A-law 或 μ-law）、名为 `.wav` 却不是 RIFF WAVE 的文件以及其他所有格式，按行的顺序逐个作为不带图像的单个声音请求交给窗口；一旦某个请求找不到窗口或没有得到答复，就不再请求其余的声音。数据之前没有 1 到 64 个声道、采样率 1 到 768 kHz 的格式块，或没有数据块的 `.wav` 文件在任何地方都无法解码，会立即保留其行并说明原因；无法读取的文件和测量失败的声音也是如此。表格作为调用的值存储，结果文本由它生成。

`audio_search` 在 Host 上遍历文件夹，并以每次八个的方式探测每个列出的声音；只要文件的大小和修改时间不变，插件就保留其探测结果，最多保留 `maxSounds` 个文件。

| 文件 | 作用 |
|---|---|
| [`src/index.ts`](src/index.ts) | 配置、探测缓存、测量请求及其兜底、会话的图像附件、工具注册和游戏 MCP 提供方 |
| [`src/tools.ts`](src/tools.ts) | 工具定义、参数和返回值 |
| [`src/table.ts`](src/table.ts) | 带 `paths` 的 `audio_review`：各行、Host 上的测量、交给窗口的声音，以及图像 |
| [`src/window.ts`](src/window.ts) | 由窗口测量一个声音，路径按窗口读取的方式给出 |
| [`src/describe.ts`](src/describe.ts) | 结果文本 |
| [`src/loop.ts`](src/loop.ts) | 游戏所播放的循环，取自 Godot 导入设置和 WAV 文件的采样器块 |
| [`src/scan.ts`](src/scan.ts) | 项目遍历 |
| [`src/files.ts`](src/files.ts) | 通过文件句柄进行的文件头探测，以及 Godot 导入设置的读取 |
| [`src/result.ts`](src/result.ts) | 对窗口答复和已存储结果字段的校验 |
| [`src/mcp.ts`](src/mcp.ts) | 面向已连接 agent 的工具和提供方说明 |
| [`src/types.ts`](src/types.ts) | 浏览器安全的请求、答复和打开类型，以及两个事件 |
| [`src/png.ts`](src/png.ts) | `./png` 模块：在 Host 上把图像编码为 PNG |
| [`src/audio/`](src/audio/index.ts) | `./audio` 模块 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

这些页面介绍播放声音的标签页，以及把工具提供给其他 agent 的服务器。

- [ui-game-audio](../ui-game-audio/README.zh.md) —— 音频标签页，负责回答测量请求。
- [game-mcp](../game-mcp/README.zh.md) —— 面向本机 agent 的 MCP 服务器。
- [supercollider](../supercollider/README.zh.md) —— 声音设计工具，其渲染使用同样的测量和图像。
- [游戏工具子系统页面](../../../docs/subsystems/gamedev.zh.md) —— 游戏工具、它们的行，以及 MCP 服务器。

-----

<a id="model-experience"></a>
## 模型体验

### 工具声明

#### 模型可见内容

会话的 agent 看到 `audio_search`，带有可选的 `query`、`kind`、`folder`、`limit` 和 `offset`；以及 `audio_review`，带有可选的 `paths`、`path`、`start`、`end`、`picture` 与 `show`，调用时传入 `paths` 或 `path` 之一。描述说明了格式、如何判断声音类型、表格与单个声音的测量内容、哪些格式需要 WASD Engine 窗口，以及 agent 无法收听。已连接的 agent 看到同样的工具，每个工具都必须提供 `project`，还会在服务器指令中看到提供方的那一行，并在搜索该插件时看到它的指南；指南要求它用一次带 `paths` 的 `audio_review` 调用测量多个声音，并且只在某行留有疑问时审阅 `elevenlabs_sound_effect` 已测量过的音效。

#### Token 影响

两个声明合计约 3,300 个字符的 JSON；提供方的一行为 MCP 服务器的说明增加约 75 个字符，它的指南约 920 个字符，出现在 `plugin` 为 `audio` 的 `search_game_tools` 结果中。

#### KV Cache 影响

声明是静态的，因此保留在已缓存的工具前缀中。

### 工具结果

#### 模型可见内容

搜索结果给出声音的数量以及各类型的数量，每个声音占一行，列出类型、格式、编码、声道、采样率、时长和大小，随后是每个文件夹的数量。表格先说明各列，然后每个声音占一个编号行，列出类型、时长、响度、峰值、两端的静音和击打，或者未测量的原因；随后是检查行、表格没有包含的内容，以及 `path` 可深入测量一个声音的提示；模型接受图像时，随后附上波形图附件。单个声音的审阅结果给出声音的类型和格式、Godot 的导入方式、所测量的片段、电平与响度、两端的静音、频谱、循环衔接、立体声声道、对发现的每个问题的警告，以及一句说明图像面板和网格的话；会话的模型接受图像时，随后附上图像附件。失败时说明原因：路径在项目之外、文件不存在、文件不是声音、参数错误、没有打开的窗口、声音比窗口的解码上限更长或解码后更大，或者窗口无法读取、解码或测量该声音。

#### Token 影响

搜索结果每个声音约 120 个字符，默认 50 个，最多 200 个。表格每个声音约 70 个字符，另加约 300 个字符，最多 64 个声音；带 `picture` 时外加一张 192 到 1,480 像素宽、72 到 520 像素高的 PNG 图像。单个声音的审阅结果约 1,000 个字符，带 `picture` 时外加一张 1024 像素宽、418 到 536 像素高的 PNG 图像。

#### KV Cache 影响

在对话中仅追加。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

这些限制界定了工具测量的内容和位置；它们是当前的包约束。

- **大多数格式由窗口解码** —— 没有打开的 WASD Engine 窗口时，带 `path` 的 `audio_review` 以及表格中 `.wav` 以外格式的声音会立即失败，因为 MP3、Ogg 和 FLAC 由浏览器解码；表格中的 `.wav` 文件和 `audio_search` 不需要窗口。
- **时长** —— 窗口要解码整个声音才能测量其中一部分，因此比音频标签页解码上限更长、或解码后占用内存更多的声音无法审阅；Ogg Vorbis 声音按其数据包最多能得到的长度计算，因此接近上限的声音即使实际更短也可能被拒绝。
- **没有文字稿** —— 审阅会测量对白，但不会说明说了什么。
- **固定的类型词** —— 类型取自英文路径单词和时长；文件夹以其他方式命名的项目只能按时长得到音效和音乐。
- **没有响度目标** —— 审阅报告响度和峰值，表格会在同一类型的声音响度相差超过 6 dB 时说明，但没有任何功能把声音与目标电平比较。
- **击打只是经验规则** —— 表格从 Host 测量的音效的电平包络中找出击打，因此柔和的起音，或距第一次击打不到 80 毫秒的第二次击打，不会被计入；波形图会显示波形。
- **格式** —— 不列出 M4A、AAC、WebM 和 tracker 模块；自由格式的 MP3（其帧头不给出大小）以及编码不是 PCM、浮点、A-law、μ-law 或 ADPCM 的 WAV 文件不会解码，因为窗口无法计算它们能得到多少音频；只读取 WAV sampler 块中的第一个循环。
- **通用的对话行** —— Web UI 在通用工具行中显示这些工具调用。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文 —— 点击展开</summary>

测量和图像从 SuperCollider 包移到了这里，SuperCollider 为 `render_audio` 和 `analyze_audio` 导入它们，并用 `decodeWav` 读取其分析文件，因此两个工具以相同方式报告声音。`elevenlabs_sound_effect` 用 `trimAndLevel`、`countHits` 和波形图来定稿并测量它生成的声音，因此它的表格报告的响度，正是这里的表格在保存的文件中测得的响度。Godot 4 导入 WAV、Ogg Vorbis 和 MP3；其 WAV 导入以 `edit/loop_mode` 表示循环模式（0 跟随文件的 sampler 块，1 关闭，2 正向，3 往返，4 反向），并以采样帧为单位给出 `edit/loop_begin` 和 `edit/loop_end`；其 Ogg 和 MP3 导入以秒为单位给出 `loop` 和 `loop_offset`。

</details>

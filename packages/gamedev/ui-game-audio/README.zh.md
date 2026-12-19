---
description: "右侧栏的音频标签页：游戏项目的音效、对白和音乐，可搜索、按类型筛选，并按文件夹分组且显示每个声音的时长；播放时显示波形，可无缝循环播放，并显示格式、响度和峰值等详细信息；它还为 agent（智能体）的 audio_review 解码并测量声音，打开 agent 要展示的声音，显示会话中 ElevenLabs 音乐工具调用的行，并在该行、每个这样的轮次的回答下方以及标签页中为 ACE Music 所作的音乐署名。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-game-audio

[English](README.md) | 中文

## 概述

音频标签页让用户无需离开 WASD Engine 就能试听会话游戏项目中的声音。它按文件夹列出项目的音效、对白和音乐及其时长，提供搜索和类型筛选。点击一个声音即可播放并显示其波形，点击或拖动波形可以跳转；正在播放时，方向键会移到下一个声音。循环控件无间隙地循环声音，详细信息显示格式、时长、响度和峰值，并对问题给出提示。该标签页还为 agent（智能体）的 `audio_review` 解码并测量声音。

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

WASDEngine 覆盖层 [`game-tools.cordis.patch.yml`](../../bundle/web-app/wasdengine/game-tools.cordis.patch.yml) 在每个 Web 和 Desktop 配置文件中、素材标签页的行之后插入 `ui-game-audio` 行，不带配置：

```yaml
- id: ui-game-audio
  name: '@deepseek-ai/dsh-client-ui-game-audio'
```

该行的 Host 部分为空；Loader 行的存在是为了让 Host 提供 `./client` 包。浏览器插件注册右侧栏的 `audio` 页面类型，其引导条目的顺序为 3，位于素材标签页之后。

| 字段 | 默认值 | 含义 |
|---|---|---|
| `maxFolders` | `2000` | 一次遍历列出的文件夹数（包括项目文件夹本身），达到后停止并说明列表不完整 |
| `maxSounds` | `5000` | 一次遍历收集的声音数，达到后停止并说明列表不完整 |
| `maxPreviewBytes` | `268435456` | 标签页读取的最大文件，256 MiB；更大的声音显示提示 |
| `maxDecodedSeconds` | `1200` | 标签页解码的最长声音，20 分钟；更长的声音显示提示 |
| `maxDecodedBytes` | `536870912` | 解码后声音的采样所占的最大内存（每个声道的每个采样四个字节），512 MiB；需要更多内存的声音显示提示 |
| `maxMeasuredSeconds` | `300` | 详细信息从声音开头起测量的最长片段 |

### 标签页列出的内容

标签页遍历会话的工作区，查找 WAV、MP3、Ogg Vorbis 与 Opus、FLAC 和 AIFF 文件，跳过隐藏文件夹和 `node_modules`，并每次读取少量声音的文件头以获得时长。列表把声音归入可以折叠的文件夹标题之下；在搜索框中输入时，声音按名称或路径的匹配程度排序。全部、音效、对白和音乐筛选使用 `@deepseek-ai/dsh-game-audio` 给出的声音类型：路径中的单词，例如 `sfx`、`voice` 或 `music`，否则按时长判断。标签页显示时，如果上次遍历早于 2 秒或其耗时的十倍，就会重新遍历；按下刷新控件时也会重新遍历。

### 试听

点击一个声音会选中、解码并播放它；点击正在播放的声音会暂停它。方向键移动选择，正在播放时会播放下一个声音。播放器显示波形（点击或拖动可移动播放头）、当前位置与时长、播放控件、按采样精确循环声音的循环控件，以及音量。整个窗口共用一个播放器，因此跨会话同一时间只播放一个声音；选择另一个声音、声音的文件发生变化或标签页关闭时，声音会停止。所选声音的文件变化时会重新读取，因此 agent 重新生成的声音会以最新内容播放。

### 详细信息

播放器下方显示声音的类型、格式及其编码、采样率和声道、时长、大小、以 LUFS 表示的响度，以及以 dBFS 表示的峰值；这些数值由 agent 的 `audio_review` 使用的同一组函数测量。提示会指出削波的采样、音效或对白开头 50 毫秒或更长的静音、循环控件开启时声音结尾与开头衔接处的咔哒声（即使该处超出详细信息测量的片段也会在衔接处测量）、两个声道内容相同、直流偏移，以及超过详细信息测量长度的声音。

### 对 agent 的答复

对于窗口可以读取的会话发出的 `game-audio/measure` 请求，插件读取声音，以其自身的采样率解码，测量所请求的片段，并从整个解码后声音中循环跳转两侧的采样测量所请求循环的衔接，在请求需要时在 canvas 上把波形与频谱图绘制为 PNG，每次处理一个请求。测量和绘制以约 10 毫秒的分片运行，分片之间页面可以处理其事件，因此长声音既不会让窗口卡住，在隐藏窗口中也不会等待被节流的计时器。长于 `maxDecodedSeconds`、或解码后的采样会超过 `maxDecodedBytes` 的声音，会在解码之前以 `AUDIO_TOO_LARGE` 失败，与标签页拒绝它的方式一致。在等待期间调用已结束的请求轮到时会被丢弃，正在处理的请求在下一步停止，AIFF 解码在下一个分片停止；浏览器的解码无法中止，会运行到结束。由于 AIFF 文件可能给出带小数的采样率，测量结果以整数赫兹表示采样率。其他作用域的请求交给下一个窗口。对于 `game-audio/reveal`，插件会在该会话的音频标签页中打开声音；如果屏幕上是另一个会话，会先显示该会话；正在等待其会话显示到屏幕上的打开请求，会在另一个打开请求到达时停止。

### 音乐工具的行

插件还在 `tool.call.toolview` 插槽中注册会话里 ElevenLabs 音乐工具调用的行，即 [`@deepseek-ai/dsh-elevenlabs`](../elevenlabs/README.zh.md) 的 `elevenlabs_music`。该行在每种状态下都与通用工具行相同：图标和标题，以工具名和提示词第一行作为摘要，失败时以失败的第一行代替摘要，展开后显示调用的输入和输出。对于 ACE Music 所作的乐曲，该行在折叠行的摘要旁加上 ACE Music 的链接。

### ACE Music 的署名

ACE Music 的许可要求应用在用户创作或播放其所作音乐的界面上写出它的名称并链接到 https://acemusic.ai，且清晰可读，不能只在悬停时、在长页面末尾或在限定时间内显示。插件在三个地方为它署名，每处都以链接颜色显示链接 “ACE Music”；直接点击时，链接在聊天打开链接的地方打开，按住修饰键或用其他按键点击时，由浏览器处理。

- **音乐行** —— 当结果元数据写明 `ace-music-v1-flash`，或结果文本含有 `Credit: ACE Music, https://acemusic.ai` 这一行时（保存乐曲之后才以错误结束的调用，其文本就含有这一行），链接位于折叠行的摘要旁、行的展开开关之外，使用摘要的字号。
- **轮次的署名行** —— 聊天会把已结束轮次的工具行（包括音乐行）折叠到该轮的摘要下，因此插件还为每个成功结果的元数据写明 `ace-music-v1-flash`、或结果文本含有这一署名行的 `elevenlabs_music` 调用（包括 `run_code` 程序对该工具的调用）注册一个隐藏的聊天节点，并注册一个读取某轮这些节点的 `conversation.chat.turnTail` 条目。含有这样乐曲的已结束轮次在其回答下方、折叠区域之外，以聊天的次要文字显示 “音乐由 ACE Music 创作”。二者随会话服务（`uiConversation`）出现和消失；没有会话服务时，标签页和音乐行仍然保留。
- **标签页的页脚** —— 每次遍历之后，标签页在主机的字节窗口内读取遍历列出的每个 Godot 项目（最多 16 个）的音乐记录，即其 `project.godot` 旁的 `.wasdengine/music.json`，ElevenLabs 插件在其中记录它保存的每首乐曲的模型。当标签页列出或选中记录归于 ACE Music 的声音（无论其类型），或任何记录都没有写明的音乐（例如开始记录之前做出的乐曲）时，列表下方的页脚写着 “音乐可能由 ACE Music 创作”；记录写明由其他模型所作的音乐不会带来页脚。路径匹配不区分大小写，任一条目归于 ACE Music 的路径即算作 ACE Music 的乐曲。页脚跟在滚动列表之后，而不是作为列表的结尾，因此无论列表多长，它都留在屏幕上。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 —— 点击展开</summary>

该标签页不添加 Host 服务：它用 `workspaceFiles.list` 列出工作区，用 `workspaceFiles.readBytes` 读取文件头和文件，并用 `file` 资源跟随所选文件；Host 会在主文件夹中读取首段为 `~` 的工作区路径，因此标签页把经过名为 `~` 的文件夹的路径以 `./~/…` 发送。声音解码之前，标签页与 `audio_review` 用 `@deepseek-ai/dsh-game-audio/audio` 的 `decodePlan` 计算浏览器的解码器能从中得到多少音频，依据是文件的全部字节，而不是文件头所述的长度（精心构造的文件可能低报这个长度）：WAV 文件的采样一直到文件末尾，FLAC 中每个 CRC-8 匹配的帧头的采样，解码器所跟随的 MP3 帧链，以及第一个音频流中 CRC-32 匹配的 Ogg 页（按每个数据包最多能得到的长度计算）。超过 `maxDecodedSeconds`、或按文件的采样率与声道数计算采样会超过 `maxDecodedBytes` 的声音会在解码之前被拒绝；对于 MP3 与 Ogg，浏览器只解码计入的帧和页，因此其解码器得到的音频不会超过计数所允许的；解码后的声音会再次按两个上限检查。计数无法读取的文件（例如自由格式的 MP3，或编码不是 PCM、浮点、A-law、μ-law 或 ADPCM 的 WAV）不会解码。浏览器通过以文件头所给采样率创建的 `OfflineAudioContext` 解码 WAV、MP3、Ogg 和 FLAC，因此采样保持文件自身的采样率；AIFF 文件用 `@deepseek-ai/dsh-game-audio/audio` 中的 `openAiff` 解码，客户端包会内联该模块：先确认 AudioBuffer 能容纳文件的声道数和采样率、且声音不超过 `maxDecodedSeconds`，再把采样分片直接写入缓冲区，分片之间页面可以处理其事件；解码通过发给页面自身的消息等待这些事件，Chromium 会在隐藏窗口中节流计时器，但不会节流消息。播放器是整个窗口共用的一个 `AudioContext`，在第一次播放时创建，用一个 gain 节点控制音量，每次开始播放都新建一个 `AudioBufferSourceNode`。

| 文件 | 作用 |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | 配置、每个会话的状态、标签页类型与插槽、播放器、对测量和打开事件的答复、音乐工具的行，以及在有会话服务时乐曲的定义和轮次的署名行 |
| [`src/client/AudioTab.tsx`](src/client/AudioTab.tsx) | 标签页主体：搜索、筛选、播放器、列表、ACE Music 的页脚，以及空状态和失败状态 |
| [`src/client/SoundList.tsx`](src/client/SoundList.tsx) | 带文件夹标题和键盘移动的列表 |
| [`src/client/SoundPlayer.tsx`](src/client/SoundPlayer.tsx) | 读取并解码所选声音、波形、控件和详细信息 |
| [`src/client/source.ts`](src/client/source.ts) | 一个会话的遍历、文件头探测、音乐记录和选择 |
| [`src/client/music-record.ts`](src/client/music-record.ts) | Godot 项目的音乐记录，读作每首乐曲是否由 ACE Music 创作 |
| [`src/client/scan.ts`](src/client/scan.ts) | 基于素材标签页项目遍历（`@deepseek-ai/dsh-client-ui-game-assets/client/project-tab`）的声音遍历；该模块也提供遍历状态、各会话的状态、打开与文件重新读取 |
| [`src/client/rows.ts`](src/client/rows.ts) | 列表行：类型、筛选、搜索、文件夹和方向键移动 |
| [`src/client/read.ts`](src/client/read.ts) | 完整读取和分窗口读取 |
| [`src/client/decode.ts`](src/client/decode.ts) | 解码、测量和图像 |
| [`src/client/agent.ts`](src/client/agent.ts) | 对测量请求的答复 |
| [`src/client/playback.ts`](src/client/playback.ts) | 窗口的播放器 |
| [`src/client/peaks.ts`](src/client/peaks.ts) | 波形的形状 |
| [`src/client/MusicRow.tsx`](src/client/MusicRow.tsx) | `elevenlabs_music` 行：与通用工具行相同的外观，结果元数据写明 `ace-music-v1-flash` 的乐曲还有 ACE Music 的链接 |
| [`src/client/music-tool.ts`](src/client/music-tool.ts) | 音乐工具的名称、ACE Music v1 Flash 在结果元数据中的 ID、结果文本中的署名行，以及 ACE Music 的网址 |
| [`src/client/ace-music-definition.ts`](src/client/ace-music-definition.ts) | ACE Music 所作每首乐曲按其调用建立的隐藏聊天节点，以及轮次署名行的 ID |
| [`src/client/AceMusicCredit.tsx`](src/client/AceMusicCredit.tsx) | ACE Music 的链接、链接周围的文字，以及轮次的署名行 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

这些页面介绍 agent 的音频工具、音乐工具，以及本标签页旁边的标签页。

- [game-audio](../game-audio/README.zh.md) —— agent 的音频工具和共享音频模块。
- [ui-game-assets](../ui-game-assets/README.zh.md) —— 展示项目 2D 和 3D 美术素材的素材标签页。
- [elevenlabs](../elevenlabs/README.zh.md) —— 音乐行所显示调用的音乐工具，以及 WASD Engine 为 ACE Music 署名的地方。
- [游戏工具子系统页面](../../../docs/subsystems/gamedev.zh.md) —— 游戏工具、它们的行，以及 MCP 服务器。

-----

<a id="model-experience"></a>
## 模型体验

通过 `dsh-game-audio` 间接产生影响；其 `audio_review` 把本包产生的测量和图像渲染为有界的工具结果。

#### KV Cache 影响

不会直接使缓存失效；具名消费方负责请求前缀的任何变化。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

这些限制界定了标签页和音乐行播放和显示的内容；它们是当前的包约束。

- **列表不实时更新** —— 列表只在标签页显示或使用刷新控件时跟随项目；所选声音本身会随变化重新加载。
- **整个文件解码** —— 声音在播放前会被完整解码，因此长音乐音轨需要片刻，占用的内存与其时长成正比。
- **浏览器支持的格式** —— 浏览器无法解码的编码的 WAV 文件（例如 ADPCM），或解码计数无法限定其输出的文件（例如自由格式的 MP3），会显示提示而不是播放。
- **固定的跳过规则** —— 遍历总是跳过隐藏文件夹和 `node_modules`；放在隐藏文件夹中的声音不会显示。
- **不保存音量** —— WASD Engine 重新启动后，音量和循环控件会恢复默认。
- **未记录的音乐只有概括的署名** —— 标签页只能从项目的音乐记录得知一首乐曲的模型，因此任何记录都没有写明的音乐（例如开始记录之前做出的乐曲、遍历上限之外的项目中的乐曲，或记录无法读取时）会带来 “音乐可能由 ACE Music 创作” 的署名，即使它由 ElevenLabs 作曲。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文 —— 点击展开</summary>

`decodeAudioData` 会重采样到其上下文的采样率，因此解码用的上下文采用文件头给出的采样率；文件头未给出采样率的文件以 48 kHz 解码。Chromium 在用户操作之前会让 `AudioContext` 处于暂停状态，因此播放器在第一次播放时创建上下文，而第一次播放由点击或按键触发。

</details>

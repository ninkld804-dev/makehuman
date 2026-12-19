---
description: "面向 agent（智能体）的 ElevenLabs：每个会话和 WASD Engine 的 MCP 服务器都提供 elevenlabs_voices、elevenlabs_speech、elevenlabs_sound_effect、elevenlabs_music、elevenlabs_clone_voice 与 elevenlabs_delete_voice 工具，用于为角色查找或克隆声音，并把语音、音效和音乐保存到游戏项目中；音频由 WASD Engine API 制作，费用计入已登录账号的套餐。"
kind: "package-reference"
---

# @deepseek-ai/dsh-elevenlabs

[English](README.md) | 中文

## 概述

ElevenLabs 插件让 agent（智能体）用 [ElevenLabs](https://elevenlabs.io) 为游戏角色配音，并制作游戏的音效和音乐。它在 ElevenLabs 的声音库（Voice Library）中查找声音，或根据用户的录音克隆声音，用 Eleven v4 Turbo 说出台词，用 SFX v3 在一次调用中制作游戏的全部音效，并裁掉静音、调到统一响度，用 Music v2.5 或 [ACE Music](https://acemusic.ai) v1 Flash 作曲，并把每段音频保存到游戏项目中。WASD Engine API 制作音频，并把费用计入已登录账号的套餐。通过 WASD Engine 的 MCP 服务器连接的 agent 获得同样的工具。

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

WASDEngine 覆盖层 [`game-tools.cordis.patch.yml`](../../bundle/web-app/wasdengine/game-tools.cordis.patch.yml) 把 `elevenlabs` 行插入每个 Web 与桌面配置，并设置 WASDEngine API 源，其表达式与 [`gateway.cordis.patch.yml`](../../bundle/base/wasdengine/gateway.cordis.patch.yml) 中账号登录的 `inferenceOrigin` 相同：

```yaml
- id: elevenlabs
  name: '@deepseek-ai/dsh-elevenlabs'
  config:
    apiOrigin: !!js >-
      ctx.get('launchEnvironment')?.getFrom('WASDENGINE_ORIGIN', ['process', 'user-env'])?.value || 'https://api.wasdengine.com'
```

「插件」页面的「游戏工具」标签页列出这一行；其开关会在 profile patch 中写入 `- id: elevenlabs` 与 `disabled: true` 来关闭它。启用时不发出任何请求。插件需要 `tools` 与 `workingDirectory` 服务；每次调用都读取 `deepseekAccount` 服务的账号令牌；有 [`@deepseek-ai/dsh-game-mcp`](../game-mcp/README.zh.md) 的 `gameMcp` 服务时，它把工具提供给连接的 agent。

| 字段 | 默认值 | 含义 |
|---|---|---|
| `apiOrigin` | `https://api.wasdengine.com` | WASD Engine API 的源；账号登录只把令牌交给它的 `inferenceOrigin`，因此两者必须一致 |
| `searchTimeoutMs` | `30000` | 一次 `elevenlabs_voices` 调用的时限 |
| `generationTimeoutMs` | `210000` | 一次 `elevenlabs_speech` 调用中音频的时限（调用另有 30 秒用于保存它）、一次 `elevenlabs_clone_voice` 调用的时限，以及 `elevenlabs_sound_effect` 调用中每个声音的时限 |
| `musicTimeoutMs` | `660000` | 一次 `elevenlabs_music` 调用中音乐的时限，调用另有 30 秒用于保存它 |
| `batchTimeoutMs` | `600000` | 一次 `elevenlabs_sound_effect` 调用的时限；任何声音都不会晚于它减去 `generationTimeoutMs` 和 30 秒之后开始，因此它必须比这两者之和更长 |
| `maxItems` | `64` | 一次 `elevenlabs_sound_effect` 调用最多制作的声音数 |
| `maxConcurrent` | `2` | 同时制作的最多声音数，由插件的所有调用共用 |
| `busyRetries` | `5` | 一个声音在收到繁忙应答后最多重试的次数 |
| `busyWaitMs` | `120000` | 一次 `elevenlabs_sound_effect` 调用等待繁忙应答的最长时间 |
| `defaultLoudness` | `-20` | 调用未指定响度时，每个 `.wav` 音效被调到的响度，单位 LUFS，范围 -40 到 -10 |

### 工具

| 工具 | 作用 |
|---|---|
| `elevenlabs_voices` | 按 `query`（例如 “old British wizard” 这样的描述）在 ElevenLabs 的声音库中列出声音，在 `source` 为 `default` 时列出其默认声音，或在 `source` 为 `mine` 时列出账号克隆的声音，并给出每个声音的 ID、名称、性别、年龄、口音、语言、用途和描述。`gender`、`age`、`accent`、`language` 与 `use_case` 用于筛选；`page` 与 `limit`（1 到 30，默认 10）用于分页。免费 |
| `elevenlabs_speech` | 用 Eleven v4 Turbo 以声音 `voice_id` 说出 `text`（最多 5,000 个字符），并保存到 `path`。方括号中的音频标签（例如 `[whispers]`）指导演绎方式；`language`、`speed`（0.7 到 1.2）、`stability`、`similarity`、`style`（0 到 1）、`seed`、`previous_text` 与 `next_text` 用于调整它 |
| `elevenlabs_sound_effect` | 用 SFX v3 在一次调用中制作一组音效中的每个声音（`items` 的每一项都带有自己的 `path` 和 `prompt`），或根据 `prompt` 和 `path` 制作一个声音；`style` 放在每个提示之前，`duration_seconds`（0.5 到 30）固定时长，`loop` 让声音无缝循环，`prompt_influence`（0 到 1）设置贴合提示的程度。每个 `.wav` 都会被裁剪、调到 `loudness`（-40 到 -10 LUFS）并测量，结果是一张表格和一张波形图 |
| `elevenlabs_music` | 用 ACE Music v1 Flash 或 Music v2.5 根据 `prompt` 作曲，并保存到 `path`；`duration_seconds`（3 到 300）固定其时长，`instrumental` 去掉人声 |
| `elevenlabs_clone_voice` | 在用户确认同意后，用 `samples`（同一说话人的 1 到 5 段 `.wav` 或 `.mp3` 录音）克隆名为 `name` 的声音；`description` 与 `remove_background_noise` 可选。新声音只为该账号说话 |
| `elevenlabs_delete_voice` | 删除账号的克隆声音 `voice_id`，从而腾出名额 |

`path` 相对于会话的工作目录，或为绝对路径；其扩展名决定文件类型：语音和音效为 `.mp3` 或 `.wav`，音乐为 `.mp3`。调用在付费请求之前检查路径和每个参数：路径指向文件夹，或指向已存在的文件而 `replace` 不为 true 时，不产生任何费用。文件先写入旁边的临时文件，因此要么完整出现，要么完全不出现。结果给出文件、大小、音频时长；对循环音效和音乐，还说明 Godot 如何循环它：工具定稿的 `.wav` 循环在 Godot 的默认导入设置下即会重复，其他循环则给出需要设置的导入选项。

### 音乐与 ACE Music 的署名

当 WASD Engine 自己的服务器中有一台空闲时，它用 ACE Music v1 Flash 为 `duration_seconds` 为 10 或以上的纯器乐曲作曲；其余乐曲，以及这些服务器未能按时完成的乐曲，由 ElevenLabs Music v2.5 作曲。结果写明作曲的模型，并把其 ID 作为结果的元数据保存；ACE Music 作的曲还多一行 `Credit: ACE Music, https://acemusic.ai`。保存乐曲之后才以错误结束的调用（例如在保存乐曲时被停止的调用）会在错误之后保留这首乐曲的文本及这一行。保存在 Godot 项目中的每首乐曲都会在调用结束前记入该项目的音乐记录，即乐曲上方最近的 `project.godot` 所在文件夹中的 `.wasdengine/music.json`：这是一个 JSON 对象，其 `format` 为 1，其 `pieces` 按从早到晚的顺序列出每首乐曲在项目中以 `/` 分隔的 `path`，以及作曲的 `model` 的 ID。在同一路径再次保存的乐曲会替换其条目，记录保留最近的 1,000 首乐曲，不在任何 Godot 项目中的乐曲不会被记录，无法读取或写入的记录保持原样，同时插件记录一条警告。对同一记录的修改逐一进行，会话的 agent 与已连接的 agent 都是如此。ACE Music 的许可要求应用在用户创作或播放其所作音乐的地方写出它的名称，并链接到 https://acemusic.ai，因此音频标签页的浏览器插件 [`@deepseek-ai/dsh-client-ui-game-audio`](../ui-game-audio/README.zh.md) 在三个地方显示链接 “ACE Music”：Web 显示这种调用的行（与通用工具行相同）在折叠时的摘要旁；做出这种乐曲的已结束轮次的回答下方，写作 “音乐由 ACE Music 创作”，聊天折叠该轮的工具行时它仍然保留；以及音频标签页列出记录归于 ACE Music 的乐曲，或记录中没有的音乐时，在其列表下方，写作 “音乐可能由 ACE Music 创作”。直接点击时，它在聊天打开链接的地方打开。[`@deepseek-ai/dsh-wasd-plugins`](../wasd-plugins/README.zh.md) 读取这份记录，用于已发布游戏的署名，以及其视频预览中视频下方的署名。ACE Music 的条款禁止未经同意模仿真实歌手或艺术家的声音、姓名或形象，因此工具描述要求 agent 描述声音本身，不写出艺术家或歌曲的名字。

### 成组的音效

`elevenlabs_sound_effect` 在一次调用中制作一组音效中的每个声音。`items` 最多有 `maxItems` 项，每一项给出其 `path`（调用给出 `folder` 时相对于它）和 `prompt`，还可以设置自己的 `duration_seconds`、`loop`、`prompt_influence` 和 `loudness`，以取代调用的设置。在第一个请求之前，调用会检查每一项并占住每个文件，因此错误的路径或参数不产生费用，两个调用也不会写同一个文件；在这里被拒绝的调用以一个 `ToolArgsError`（`INVALID_ARGS`）失败，其中列出发现的每个问题。声音由 [`@deepseek-ai/dsh-game-mcp`](../game-mcp/README.zh.md) 工具包的成组运行器每次制作 `maxConcurrent` 个，这个数量由插件的所有调用共用：繁忙应答会在 `busyWaitMs` 内最多重试 `busyRetries` 次，从未发出的请求（连接被拒绝、主机名无法解析或未能及时连上）会再试一次，可能已到达 API、却没有音频返回的声音则不再重试，因为那可能为它付两次费，用完的套餐会停止这一组并保留已在制作的声音，调用的时限所剩时间不够制作某个声音时，就不再开始它。

每个 `.wav` 声音到达后即定稿：除非它循环或 `trim` 为 false，否则把静音裁到声音之前 2 毫秒和之后 20 毫秒，并加 2 毫秒淡入和 10 毫秒淡出；然后仅用增益把它调到所要求的响度（调用或该项未指定时为 `defaultLoudness`），并限制增益使峰值不超过 -1 dBFS；最后以原声音的采样率和声道数保存为 16 位 PCM；循环声音还带有一个 sampler（`smpl`）块，把整个声音标记为正向循环，Godot 的 WAV 导入在默认的 `edit/loop_mode` 0（Detect From WAV）下会遵循它。响度在定稿后的声音上测量，方式与 `audio_review` 的表格测量文件相同：按 ITU-R BS.1770 计算积分响度，短于 0.4 秒的声音则按包含它的 400 毫秒计算。`.mp3` 声音、静音的声音以及解码器无法读取的 WAV 文件按原样保存。结果是一张表格：每个已保存的声音一行，列出其时长、响度、峰值、击打以及增益和裁剪量（循环声音则说明其衔接是否有咔哒声），然后说明哪些声音已制作但未保存（例如 API 应答后下载中断的声音）、哪些声音没有制作及其原因，可能已收费的声音单独列在一个标题下；模型接受图像时（工具在第一个请求之前确认这一点），随后附上一张按行号编号的波形图，波形图无法绘制或保存时，结果只有表格。根据 `prompt` 和 `path` 制作的单个声音，结果是一句给出同样数值的话。

通过 WASD Engine 的 MCP 服务器连接的 agent 在 provider `elevenlabs` 下使用这些工具，不需要会话：`elevenlabs_voices` 标记为只读，语音和音乐工具以及单个音效要求 `path` 为绝对路径，一组音效要求 `folder` 为绝对路径，没有 `folder` 时要求各项的路径为绝对路径，`elevenlabs_clone_voice` 要求 `samples` 为绝对路径并传入 `consent: true`。它们的音频费用计入 WASD Engine 已登录的账号；未登录时，服务器拒绝每次调用。服务器指令概述中的 provider 描述及其指南要求 agent 制作音效和音乐时优先使用这些工具，而不是 SuperCollider；指南、音乐工具的描述及其结果写出 ACE Music 的署名和地址 https://acemusic.ai。该 provider 会消耗账号的 AI 用量（`spendsUsage`），因此每次调用它之后服务器都会重新读取账号；账号使用 Free 且用量已用完期间，服务器拒绝所有调用（[用完 AI 用量的 Free 账号](../game-mcp/README.zh.md#free-accounts-whose-usage-is-used-up)）。

### 价格与账号

WASD Engine API 按 ElevenLabs 的 API 价格，把每次生成的费用计入账号套餐的 AI 用量：语音按其文本的字符数计费，音效和音乐按返回音频的时长计费，无论哪个模型作曲，音乐的价格都相同。查找声音、被拒绝的生成和从未发出的请求不产生费用；API 应答后下载中断的生成仍会计费，一组音效会把它列为已制作但未保存的声音。连接在请求发出后失败、途中的服务器代替 API 返回了 502 或 504、应答中没有音频，或在时间上限内没有应答的生成可能已经计费。它的错误会这样说明，一组音效中未制作声音的列表也会。请求经由进程的 HTTP 分发器发出，它遵循代理设置；请求等待应答和音频的每一部分，最多为 `searchTimeoutMs`、`generationTimeoutMs` 和 `musicTimeoutMs` 中最长的一个再加 60 秒，因此结束请求的是工具的时间上限，而不是 undici 自身 300 秒的上限。套餐的 AI 用量用完后，调用失败并附上 API 的 “Usage limit reached” 消息，并请 agent 让用户升级套餐或开启自动充值。WASD Engine 未登录时，每次调用都请 agent 让用户登录；API 拒绝的令牌（HTTP 401）会报告给账号服务，若它仍是已保存的令牌，账号服务会退出登录。

### 失败代码

失败的调用带有一个供用量报告统计的代码。在请求之前因参数或路径被拒绝的调用（例如未设 `replace` 时已存在的文件、无法读取的样本，或另一个调用正在制作的文件）以 `ElevenLabsError` 和 `ELEVENLABS_ARGUMENT` 失败；不符合工具 schema 的参数，以及在检查各项时被拒绝的音效组，以 harness 的 `ToolArgsError`（`INVALID_ARGS`）失败。失败的请求以 `AudioRequestError` 失败，其代码取决于 WASD Engine API 的回答：WASD Engine 未登录时以及 HTTP 401 与 403 为 `ELEVENLABS_ACCOUNT`，402 为 `ELEVENLABS_USAGE_LIMIT`，429 为 `ELEVENLABS_BUSY`，422 为 `ELEVENLABS_DECLINED`，服务器错误（5xx，包括途中服务器回答的 502 或 504）为 `ELEVENLABS_UNAVAILABLE`，在生成时限内没有回答为 `ELEVENLABS_GENERATION_TIMEOUT`，其他失败的请求（例如连接失败）为 `ELEVENLABS_REQUEST`。一直繁忙的单个音效以 `ElevenLabsError` 和 `ELEVENLABS_BUSY` 失败；没有保存任何声音的音效组以 `ElevenLabsError` 和其所有声音的失败共有的代码失败，这些代码不同或其中一个没有代码时则不带代码。用户未确认同意的克隆，以及已制作但未保存的单个声音，失败时不带代码。

### 克隆声音

`elevenlabs_clone_voice` 用 ElevenLabs 的即时声音克隆（Instant Voice Cloning）为已登录账号单独克隆声音：WASD Engine API 对其他每个账号都把它当作未知声音拒绝，`elevenlabs_voices` 也只在 `source` 为 `mine` 时列出它。克隆需要 Pro 或 Max 套餐；克隆本身不收费，每个账号最多保留三个克隆声音，`elevenlabs_delete_voice` 可以腾出一个名额。录音必须来自同一说话人，总长 10 秒到 5 分钟，最好是 1 到 2 分钟清晰的语音，每段最多 10 MB；录音发送到 API 并转交 ElevenLabs，插件不保留副本。

ElevenLabs 要求其账号持有者在每次克隆时确认拥有克隆该声音的权利和许可。在发送任何内容之前，用户要确认以下声明，版本 `2026-11-11`（[`src/consent.ts`](src/consent.ts)）：“These recordings are of my own voice, or of a person who gave me express permission to clone their voice for this purpose, and I will not use the cloned voice to impersonate, deceive, or harm anyone.”（这些录音是我自己的声音，或是明确允许我为此克隆其声音的人的声音，并且我不会用克隆的声音冒充、欺骗或伤害任何人。）在会话中，工具通过 WASD Engine 的批准提示（`ctx.approval`）以用户的语言询问，未获批准的克隆不会发送任何内容；会话的审计日志会记录问题和回答。通过 MCP 服务器连接的 agent 必须向其用户展示这段声明并传入 `consent: true`，因为 WASD Engine 的提示无法到达它。API 会随每个克隆记录声明的版本、确认的位置（`app` 或 `mcp`）以及发出请求的令牌。

<a id="plugin-icon"></a>
### 插件图标

「插件」页面的「游戏工具」标签页（[`ui-game-tools`](../ui-game-tools/README.zh.md)）显示本包 `package.json` 的 `icon` 字段所指向的 [`icon.svg`](icon.svg)。该文件把 ElevenLabs 的应用图标原样嵌入 36 × 36 画布：白色圆角方形上的 11 符号，即 `https://elevenlabs.io/icon.svg` 所提供的文件。ElevenLabs 的[品牌页面](https://elevenlabs.io/brand)提供该符号，供应用生态在方形或圆形承载形状中使用，且只有黑白两色。ElevenLabs 与 ElevenLabs 标志是 ElevenLabs 的商标；本仓库的许可证不覆盖该标志，它仅用于标识 ElevenLabs 集成。WASD Engine 与 ElevenLabs 无关联，并非由 ElevenLabs 制作或认可。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

每次调用以及一组音效中的每个声音都向 API 发送一个 JSON 对象：`apiOrigin` 上的 `POST /v1/audio/voices`、`/v1/audio/speech`、`/v1/audio/sound-effects` 或 `/v1/audio/music`；克隆以 multipart 表单数据发送到 `POST /v1/audio/voices/clone`，删除调用 `DELETE /v1/audio/voices/<voice id>`；每个请求都把 `deepseekAccount.resolveRequestCredential` 为该 URL 交出的令牌放在其 `x-dsh-auth-token` 请求头中，从不跟随重定向。生成的应答是音频文件，其时长（毫秒）位于 `x-audio-duration-ms`，制作它的模型的 ID 位于 `x-audio-model`；该响应头缺失或不是模型 ID 时，客户端把它当作该路由的 ElevenLabs 模型（`eleven_v4_turbo`、`eleven_text_to_sound_v3` 或 `music_v2_5`）；客户端最多读取 64 MiB 的音频和 4 MiB 的 JSON。音乐请求还发送 `x-wasd-audio-credits: ace-music`，表示客户端承诺在显示 ACE Music 所作音乐的每个地方为 ACE Music 署名；没有它时，API 的每首乐曲都由 ElevenLabs 作曲。API 自己给出的错误应答是 JSON，`type` 为 `error`，`error` 对象中有 `type` 和 `message`，并带有 `x-request-id` 响应头，客户端按状态码为 agent 组织其消息的措辞；读不出正文的错误应答只按状态码组织措辞。没有这种 JSON 的 502 或 504，或正文中断且没有该响应头的 502 或 504，来自途中的服务器（例如代理），它可能已把请求转给 API：客户端不再重试。

| 文件 | 作用 |
|---|---|
| [`src/index.ts`](src/index.ts) | 配置、账号令牌、所有调用共用的限流器、会话的图像附件、工具注册与游戏 MCP provider |
| [`src/api.ts`](src/api.ts) | API 客户端：查找声音、生成音频与错误措辞 |
| [`src/errors.ts`](src/errors.ts) | 失败代码与 `ElevenLabsError` |
| [`src/tools.ts`](src/tools.ts) | 工具定义、参数检查、文件写入与结果文本 |
| [`src/music-record.ts`](src/music-record.ts) | Godot 项目的音乐记录及其修改的顺序 |
| [`src/sound-effect.ts`](src/sound-effect.ts) | `elevenlabs_sound_effect`：一组声音的运行，以及带波形图的结果 |
| [`src/sound-set.ts`](src/sound-set.ts) | 一组声音及其检查、对其文件的占用、声音的定稿，以及结果的字段 |
| [`src/sound-text.ts`](src/sound-text.ts) | 一组声音的表格文本和单个声音的文本 |
| [`src/consent.ts`](src/consent.ts) | 同意声明、其版本以及八种语言的批准提示 |
| [`src/mcp.ts`](src/mcp.ts) | 面向连接 agent 的工具、它们的 `consent` 参数与 provider 的说明 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

这些页面介绍把工具提供给其他 agent 的 MCP 服务器，以及各游戏工具如何连接。

- [game-mcp](../game-mcp/README.zh.md)——面向这台电脑上 agent 的 MCP 服务器。
- [游戏工具子系统页面](../../../docs/subsystems/gamedev.zh.md)——游戏工具、它们的行与 MCP 服务器。
- [ElevenLabs 模型](https://elevenlabs.io/docs/overview/models)——Eleven v4 Turbo、SFX v3 与 Music v2.5。
- [ACE Music](https://acemusic.ai)——ACE Music v1 Flash，在 WASD Engine 自己的服务器上为纯器乐曲作曲。

-----

<a id="model-experience"></a>
## 模型体验

### 工具声明

#### 模型可见内容

会话的 agent 看到 `elevenlabs_voices`，带可选的 `query`、`source`、`gender`、`age`、`accent`、`language`、`use_case`、`page` 与 `limit`；`elevenlabs_speech`，带 `text`、`voice_id`、`path` 与可选的 `language`、`speed`、`stability`、`similarity`、`style`、`seed`、`previous_text`、`next_text` 和 `replace`；`elevenlabs_sound_effect`，带可选的 `items`、`folder`、`style`、`prompt`、`path`、`duration_seconds`、`loop`、`prompt_influence`、`loudness`、`trim` 和 `replace`，调用时传入 `items`，或传入 `prompt` 和 `path`；`elevenlabs_music`，带 `prompt`、`path` 与可选的 `duration_seconds`、`instrumental` 和 `replace`；`elevenlabs_clone_voice`，带 `name`、`samples` 与可选的 `description` 和 `remove_background_noise`；以及 `elevenlabs_delete_voice`，带 `voice_id`。描述给出模型名称（ACE Music v1 Flash 旁附有 ACE Music 的署名和地址）和描述示例，要求 agent 在音乐中不写出艺术家或歌曲的名字，提到音频标签，要求在一次调用中制作一组音效的全部声音，并说明克隆需要说话人的许可（由用户在 WASD Engine 中确认）以及 Pro 或 Max 套餐。连接的 agent 看到同样的工具，只是 `path`、`folder` 和 `samples` 被描述为绝对路径，各项的 `path` 被描述为相对于 `folder` 的路径或绝对路径，克隆工具多一个必填的 `consent`，还会在服务器指令中看到 provider 的那一行，并在搜索该插件时看到它的指南：指南要求在一次调用中制作游戏的全部音效，并根据其表格和波形图判断它们，而不是对每个文件调用 `audio_review`；只在声音本身不对时重新制作；为每个声音设定它与其他声音相比应有的响度，使游戏代码以满音量播放每个 `.wav`；由另一个 agent 编写代码时，在回复中列出循环播放的文件和每段音乐的响度；并用一次带 `paths` 的 `audio_review` 调用测量音乐；指南还引用了同意声明。模型看到的任何文字都不提每次生成的费用，因此 agent 会制作游戏真正需要的内容；只有在账号的 AI 用量用完、调用失败时，才会请它把升级的事转告用户。

#### Token 影响

六个声明合计约 9,000 个字符的 JSON；provider 的一行为 MCP 服务器的说明增加约 140 个字符，它的指南约 2,400 个字符，出现在 `plugin` 为 `elevenlabs` 的 `search_game_tools` 结果中。

#### KV Cache 影响

这些声明是静态的，因此留在已缓存的工具前缀中。

### 工具结果

#### 模型可见内容

查找声音的结果先给出搜索和筛选条件，然后每个声音一行，列出其 ID、名称、标签以及截断到 160 个字符的描述，再说明是否还有下一页，以及 ID 应传给 `elevenlabs_speech`。生成的结果给出文件、大小、是否替换了已有文件、音频时长、模型，语音还给出声音和字符数，ACE Music v1 Flash 所作的音乐以 `Credit: ACE Music, https://acemusic.ai` 一行结尾，保存乐曲之后才以错误结束的调用也会在错误之后、这首乐曲的文本之后带有这一行；循环音效和音乐还说明 Godot 如何循环它们：定稿的 `.wav` 循环使用默认导入设置即可，其他则附上需要设置的导入选项。一组音效的结果先说明制作了多少个声音以及如何定稿，然后每个已保存的声音一行，列出其时长、响度、峰值、击打以及增益和裁剪量，再说明哪些声音没有制作及其原因；模型接受图像时，随后附上波形图；单个音效的结果是一句给出同样数值的话。失败时说明要改什么：超出范围的参数、已存在的路径、API 拒绝的声音、用完的套餐（WASD Engine API 的消息会给出用户升级或开启自动充值的账号页面，并请 agent 把这条消息转告用户），或未登录的应用。克隆的结果给出声音、其 ID、录音以及账号保留了几个克隆声音；删除的结果给出声音和剩余的克隆声音数。

#### Token 影响

查找声音的结果每个声音约 250 个字符，默认 10 个，最多 30 个。生成的结果为一到两句话。一组音效的结果每个声音约 60 个字符，另加约 300 个字符；模型接受图像时，外加一张 192 到 1,480 像素宽、72 到 520 像素高的 PNG 图像。

#### KV Cache 影响

在对话中只追加。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

这些限制界定了工具提供的能力；它们是本包当前的约束。

- **无法试听**——agent 听不到音频；它根据数值和波形图判断音效，根据时长判断其他音频，由用户试听文件。
- **会话中没有播放器**——Web UI 在通用工具行中显示这些工具调用，`elevenlabs_music` 则显示在与之相同、为 ACE Music 署名的行中，都没有播放器；用户在 [`@deepseek-ai/dsh-client-ui-game-audio`](../ui-game-audio/README.zh.md) 的音频标签页中播放这些文件。
- **不设计声音**——工具使用现有声音和根据录音克隆的声音；它们不根据描述设计声音。
- **每次调用一句台词或一首乐曲**——多个角色的对话需要每句台词调用一次，音乐每次调用一首，没有作曲计划或分段；只有音效可以成组制作。
- **只用增益调整响度**——没有任何压缩或限幅处理音效，因此峰值相对其响度较高的音效会低于目标响度，其行会说明这一点。
- **MP3 音效不定稿**——`.mp3` 音效按原样保存，不裁剪、不调整响度，也不给出数值。
- **音乐只有 MP3**——API 只以 MP3 提供音乐，在 Godot 中循环时会带有 MP3 编码器填充造成的间隙。
- **声音库的声音可能被撤下**——声音的所有者把它从声音库中移除后，它会在所有者设置的通知期（30 天到 2 年）内继续可用，之后停止工作；已经制作的文件仍可播放，新的台词需要换用其他声音。
- **同意以用户的确认为准**——工具无法判断录音是谁的声音；它们记录用户的确认，取得说话人的许可是用户的责任。
- **克隆共用服务的声音名额**——每个克隆声音都会占用服务唯一的 ElevenLabs 工作区中的一个自定义声音名额，因此当服务保留的克隆声音达到上限时，新的克隆会失败，直到删除一些克隆声音。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>面向维护者的工作背景——点击展开</summary>

API 的音频路由固定模型和输出格式，拒绝其所有者设置了自定义价格的声音，并测量所计费的音频。语音和音效以 44.1 kHz 128 kbps 的 MP3 或 48 kHz 16 位的 WAV 返回，音乐以 MP3 返回，ElevenLabs 的音乐为 48 kHz 192 kbps。请求字段就是工具参数（名称相同），另加根据文件扩展名得出的 `format`（`mp3` 或 `wav`）；查找声音时把 `limit` 作为 `page_size` 发送。克隆发送 `name`、`description`、`remove_background_noise`、`consent`（`true`）、`consent_statement`（版本）、`consent_channel`（`app` 或 `mcp`），并把每段录音作为 `files` 发送；API 拒绝它不认识的声明版本。

</details>

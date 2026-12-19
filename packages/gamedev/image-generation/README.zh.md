---
description: "面向 agent（智能体）的图像生成：每个会话和 WASD Engine 的 MCP 服务器都提供 image_generate 工具，用 Google 的 Nano Banana 3 制作游戏美术、界面元素和贴图，一次调用即可制作整组图像，按需使用透明背景并调整为精确尺寸，把文件保存到游戏项目中，并返回整组图像的一张编号总览图；图像由 WASD Engine API 制作，费用计入已登录账号的套餐。"
kind: "package-reference"
---

# @deepseek-ai/dsh-image-generation

[English](README.md) | 中文

## 概述

图像生成插件让 agent（智能体）用 Google 的 Nano Banana 3 制作游戏的 2D 美术、界面元素、概念图和贴图。一次调用即可制作整组图像，例如所有道具图标，并同时制作多张：工具按需让美术使用透明背景并调整为精确的像素尺寸，把每个文件保存到游戏项目中，并返回整组图像的一张编号总览图。WASD Engine API 制作每张图像，并把费用计入已登录账号的套餐。通过 WASD Engine 的 MCP 服务器连接的 agent 获得同样的工具。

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

WASDEngine 覆盖层 [`game-tools.cordis.patch.yml`](../../bundle/web-app/wasdengine/game-tools.cordis.patch.yml) 把 `image-generation` 行插入每个 Web 和 Desktop 配置，并带上 WASDEngine API 源（与 [`gateway.cordis.patch.yml`](../../bundle/base/wasdengine/gateway.cordis.patch.yml) 中账号登录的 `inferenceOrigin` 使用同一个表达式），以及位于 WASD Engine 主目录中的数据文件夹：

```yaml
- id: image-generation
  name: '@deepseek-ai/dsh-image-generation'
  config:
    apiOrigin: !!js >-
      ctx.get('launchEnvironment')?.getFrom('WASDENGINE_ORIGIN', ['process', 'user-env'])?.value || 'https://api.wasdengine.com'
    dataRoot: !!js dshHomePath('image-generation')
```

插件页面的“游戏工具”标签页以 Nano Banana 之名列出这一行，其开关会在配置补丁中写入 `- id: image-generation` 和 `disabled: true` 来关闭它。激活时不发出任何请求；它会删除数据文件夹中保存超过 `keepDays` 的内容。相对路径的 `dataRoot` 会让插件加载失败，`batchTimeoutMs` 不比 `generationTimeoutMs` 多出 30 秒以上时也一样。插件需要 `tools` 和 `workingDirectory` 服务；每次调用读取 `deepseekAccount` 服务的账号令牌，调用方的模型接受图像时，结果中的总览图通过 `attachments` 服务交给模型，并在有 [`@deepseek-ai/dsh-game-mcp`](../game-mcp/README.zh.md) 的 `gameMcp` 服务时，把工具提供给连接的 agent。

| 字段 | 默认值 | 含义 |
|---|---|---|
| `apiOrigin` | `https://api.wasdengine.com` | WASD Engine API 的源；账号登录只把令牌发给它的 `inferenceOrigin`，所以两者必须一致 |
| `dataRoot` | 必填 | 绝对路径的数据文件夹：`raw/<time>/` 中是工具改动过的图像的原始生成结果，以及已制作但无法保存的图像；`sheets/` 中是不在游戏项目里的图像组的总览图 |
| `generationTimeoutMs` | `330000` | 一次生成的时间上限：请求等待 API 应答的时长，不含图像的下载；API 最多等待 Google 300 秒 |
| `batchTimeoutMs` | `900000` | 一次调用的时间上限；调用开始后超过此值减去 `generationTimeoutMs` 和 30 秒的时刻，不再开始任何图像，图像的下载也不会超过此值减去 30 秒的时刻 |
| `maxItems` | `48` | 一组最多的图像数，取值 1 到 64 |
| `maxConcurrent` | `4` | 插件所有调用（会话的和连接 agent 的都算）同时进行的最多生成数 |
| `busyRetries` | `5` | 一张图像在其所在组结束前最多可遇到的繁忙应答（HTTP 429）次数 |
| `busyWaitMs` | `120000` | 一次调用等待繁忙应答的最长时间 |
| `keepDays` | `7` | 数据文件夹保留其内容的天数 |
| `previewEdge` | `1024` | 单张图像结果中预览图的最长边，取值 256 到 1568 |
| `sheetEnlargeEdge` | `256` | 一组图像的总览图把精确尺寸较小的图像按整数倍放大（不做平滑）时所趋近的边长；至少为 1 |

### 工具

`image_generate` 接受 `items`（一组图像），或 `prompt` 和 `path`（单张图像）。路径的扩展名决定文件类型：`.png`、`.jpg` 或 `.jpeg`、`.webp`。调用的设置适用于每张图像，单个条目可以设置自己的 `images`、`aspect_ratio`、`size`、`transparent`、`width`、`height` 和 `margin`。

| 参数 | 含义 |
|---|---|
| `items` | 1 到 `maxItems` 张图像，每张带有 `path` 和 `prompt`（这一张图像画什么） |
| `folder` | 条目路径的起始文件夹；绝对路径的条目路径不受它影响 |
| `style` | 放在每个提示词前面的文字，后面接一个空行和条目的提示词；整个提示词连同工具自己的句子最多 10,000 个字符，按 API 的方式计数，一个 emoji 算一个 |
| `prompt` 和 `path` | 单张图像：要制作或修改什么，以及要写入的文件 |
| `images` | 连同条目自己的图像最多 14 张，用于编辑，或参照某个角色、物体或美术风格；文件夹代表其中按名称排序的 `.png`、`.jpg`、`.jpeg`、`.webp` 和 `.gif` 文件，一张图像中被指定两次的文件只发送一次。Nano Banana 3 能让最多 4 个角色和 10 个物体保持一致 |
| `match_first` | 先单独制作第一个条目，再把它放在最前面随其他每个条目发送，并附上一句话，要求沿用它的美术风格、线条粗细、光照和构图，并画出不同的主体 |
| `aspect_ratio` | `1:1`、`2:3`、`3:2`、`3:4`、`4:3`、`4:5`、`5:4`、`9:16`、`16:9`、`21:9`、`1:4`、`4:1`、`1:8` 或 `8:1`；未指定时取最接近 `width` 和 `height` 的形状，否则在 `match_first` 组中取第一个条目的形状，否则取第一张图像的形状，否则为 `1:1` |
| `size` | `1K`（约 100 万像素，默认）、`2K`（约 400 万像素）或 `4K`（约 1600 万像素） |
| `transparent` | 在透明背景上制作图像，保存为 `.png` 或 `.webp` |
| `width` 和 `height` | 保存文件的精确像素尺寸，各为 16 到 4096；超过该图像 `size` 所能生成的尺寸会在请求前被拒绝 |
| `margin` | 适配后的美术四周留出的透明像素；默认为较短边的 4%（细长或稀疏的美术）到 8%（填满其矩形的美术） |
| `sheet` | 整组图像总览图的新 `.jpg` 文件 |
| `sheet_small` | 在格子下方把每张图像再画进一个这么多像素的正方形中，取值 16 到 128 |
| `sheet_color` | 总览图中图像背后的颜色，格式为 `#rrggbb`；默认为灰色棋盘格 |
| `replace` | 覆盖已存在的文件；未指定时，若一组中有文件已存在，调用会被拒绝并列出这些文件 |

路径可以相对会话的工作目录，也可以是绝对路径；网络路径，例如 `\\host\share\a.png` 或 `//host/share/a.png`，在任何平台上都会被拒绝，因为 Windows 会用用户的凭据连接那台电脑。在第一个付费请求之前，调用会检查所有参数和条目，拒绝两个条目或一个条目与 `sheet` 指定同一文件（路径仅在 `.`、`..` 或重复的分隔符上不同时也算，在 macOS 和 Windows 上还不区分大小写）、未指定 `replace` 时已存在的文件、已存在的 `sheet`，以及缺失或无法读取的图像，并把每张图像读取和调整一次；每条拒绝都以“Nothing was made.”结尾。一张图像的请求中被指定两次的文件，例如同时出现在 `images` 和条目自己的图像中，或既在文件夹中又以自身路径指定，只在首次出现的位置计数和发送一次。随后调用占用它要写入的每个路径，包括总览图的路径：未指定 `replace` 时以新建空文件的方式占用，因此两个同时写入同一路径的调用只有一个会被收费，也都不会覆盖文件。调用最后放弃它没有写入的路径，连同为它创建的文件夹；路径上已有的空文件会被拒绝，因为可能还有另一个调用正在制作它。若图像是方向正确、单帧、最长边不超过 2,048 像素且不超过 7 MB 的 PNG、JPEG 或 WebP 文件，就原样发送；sharp 能读取的其他图像，例如 GIF、TIFF、SVG 或更大的照片，会被转正、缩小，并以 PNG、JPEG 或 WebP 发送。一个请求的图像合计不超过 14 MB。指定 `match_first` 时，第一张图像的最长边不超过 2,048 像素且不超过 2 MB 时，按生成原样随其他条目发送，否则缩小为同时满足这两项的 JPEG 发送，因此其他条目自己的图像合计不超过 12 MB。

调用按条目顺序为每张图像发送一个请求，插件的所有调用合计同时最多 `maxConcurrent` 个，每张图像到达时就通过路径旁边的临时文件保存，因此文件要么完整出现，要么完全不出现；在 Windows 上，因其他程序占用（例如杀毒软件扫描）而被拒绝的重命名会在约 3 秒内重试。仍然无法保存的图像（API 已经收费）在数据文件夹接受时保留在 `dataRoot/raw/<time>/` 中，把它列为已制作但未保存的那一行会给出这个文件。繁忙应答会等待其 `retry-after` 指定的时间（未指定时 2 秒，最多 30 秒），让调用少同时进行一张图像，再重试这张图像；每张图像最多 `busyRetries` 次，每次调用最多等待 `busyWaitMs`，超过任一上限时这一组结束，并列出尚未开始的图像。从未发出请求的连接（被拒绝、主机名无法解析或未能及时连上）、API 自己给出的 502 或 504，以及 API 对没有图像的应答的拒绝（422）会在 2 秒后再试一次，503 在 5 秒后再试一次；第二次 503、被拒绝的登录、应用未登录和用量上限（402）会让这一组停止，正在进行的请求会完成并保留其图像。其他拒绝，例如 Google 安全过滤器的拒绝，只让那一张图像失败。可能已到达 API、却没有图像返回的请求（连接在建立后失败，这台电脑与 API 之间的服务器——例如代理——代替 API 返回了 502 或 504，或应答中没有图像文件）也只让那一张图像失败，因为重试可能为同一张图像付两次费。每个请求等待 API 的应答最多 `generationTimeoutMs`，到时仍无应答的图像单独失败；图像的下载（API 应答时已经收费）可以持续到调用的 `batchTimeoutMs` 只剩 30 秒时，下载中断或在那时被截断的图像算作已制作但未保存；开始太晚、调用来不及保存的图像不会开始。请求经由进程的 HTTP 分发器发出，它遵循代理设置；请求等待应答和图像的每一部分最多 `generationTimeoutMs` 再加 60 秒，因此结束应答等待的是这个时间上限，而不是 undici 自身 300 秒的上限，下载在这么长时间内收不到任何部分时停止。被取消的调用以其取消结束：正在进行的请求停止，已经保存的图像保留，调用占用的其他路径都会放弃。

指定 `transparent` 时，API 会请 Nano Banana 使用透明背景，它会画出柔和的边缘，以及部分透明的玻璃、辉光和烟雾；提示词还会多出一句“The subject touches no edge of the image.”。指定 `width` 和 `height` 时，工具随后把图像裁剪到美术本身，即不透明度超过 3% 的像素，用 Lanczos 把美术缩放到尺寸减去边距的范围内并居中。未指定 `transparent` 时，`width` 和 `height` 会以图像中心为准裁剪成该形状再缩放，例如 2752×1536 变为 2560×1440。工具适配或裁剪过的图像还会把原始生成结果在 `dataRoot/raw/<time>/` 中保留 `keepDays`，以后手工编辑时无需重新生成。透明图像的美术覆盖某条边超过 1% 时会得到一条提示；返回的图像没有任何透明像素或者什么都没有画时，按生成原样保存，并附上一条提示。

一组图像的总览图是一张 JPEG，每边不超过 1568 像素且总共不超过 1,150,000 像素，这是图形评审工具接受的上限，也是 Claude 不经缩放就能读取的上限：按条目顺序每个条目一个格子，每张图像适配到其格子中并在左上角标出编号，没有制作出来的图像是带编号的空格子；指定 `sheet_small` 时，在格子下方把每张图像再画一遍。精确尺寸的较长边不超过 `sheetEnlargeEdge` 一半的图像（例如 32 像素的图标）会按整数倍放大绘制，不做平滑，也不超过该边长，格子大到足以容纳它的编号；小图在能放进其正方形至少两次时同样放大，否则按自身尺寸绘制，此时结果把该尺寸写作“up to”。窄到放不下一张小图的格子会加宽到一张小图的宽度；让格子在总览图上没有空间的 `sheet_small` 会在任何请求之前被拒绝。未指定 `sheet` 时，若这一组的文件夹位于 Godot 项目中，总览图是新文件 `<project>/.wasdengine/sheets/<folder name>-<n>.jpg`，工具在那里写入总览图时，会给这个文件夹补上它缺少的空 `.gdignore`（让 Godot 把它排除在游戏之外）和忽略其中总览图的 `.gitignore`；否则总览图位于 `dataRoot/sheets/` 中。一组的结果是几行文字：制作了什么、用了多长时间、同时制作几张、繁忙等待，以及工具对图像做了什么；按编号列出的每个文件；需要检查的图像及其提示；没有制作出来的图像及其原因、尚未开始的图像，以及制作了但没有保存的图像；以及总览图的路径和尺寸。对接受图像的模型，文字后面附上这张总览图。一张图像都没有制作出来的组会以原因失败。单张图像的结果是一行文字及其提示，后面附上这张图像本身，最长边不超过 `previewEdge` 像素，已保存的文件无法为此解码时则不附任何图像；同一调用方在上一张单张图像之后一分钟内再制作单张图像时，会被告知改为传入一组。Nano Banana 把不透明图像作为 JPEG 文件返回，把透明图像作为带 alpha 通道的 PNG 文件返回；路径与文件类型一致时原样保存，否则先转换。每张图像都带有 Google 不可见的 SynthID 水印。

通过 WASD Engine 的 MCP 服务器连接的 agent 在提供方 `image`（标题为 Nano Banana）下使用该工具，不需要会话：`folder`、`path`、`sheet`、每张图像，以及未指定 `folder` 时的每个条目路径，都必须是绝对路径。结果中的总览图或单张图像的预览图以图像形式跟在文字后面。它们的图像计入 WASD Engine 当前登录的账号，未登录时服务器拒绝所有调用。服务器指令概述中的提供方描述及其指南要求 agent 优先使用它，而不是自己在 GIMP 中或用代码绘制 2D 美术。该提供方会消耗账号的 AI 用量（`spendsUsage`），因此每次调用它之后服务器都会重新读取账号；账号使用 Free 且用量已用完期间，服务器拒绝所有调用（[用完 AI 用量的 Free 账号](../game-mcp/README.zh.md#free-accounts-whose-usage-is-used-up)）。

### 价格与账号

WASD Engine API 按 Google 为 Nano Banana 3 定的 API 价格，根据 Google 报告的 token 数，把每张图像计入账号套餐的 AI 用量：2K 图像比 1K 图像贵一半，4K 图像是 1K 的三倍多，另外提示词、发送的图像和思考也会产生少量费用；透明背景不另外收费。一组的费用就是其中各张图像的费用；一次调用本身不另外收费。API 拒绝的请求（例如被 Google 安全过滤器拦截的请求）和从未发出的请求不产生费用，一组会把这样的图像列为未制作且不收费；可能已到达 API、却没有图像返回的请求（连接失败、途中的服务器代替 API 返回了 502 或 504、应答中没有图像文件，或在 `generationTimeoutMs` 内没有应答），其图像列为未制作且可能已收费，单张图像的这类失败也会这样说明；API 已返回但无法保存或下载中断的图像，会列为已制作但未保存，其中无法保存的图像在数据文件夹中保留 `keepDays`，它那一行会给出这个文件。套餐的 AI 用量用完后，单张图像会以 API 的“Usage limit reached”消息失败，并让 agent 请用户升级套餐或开启自动充值；一组会以同样的消息停止，保留已经制作的图像，并列出之后要制作的其余图像。WASD Engine 未登录时，每次调用都会让 agent 请用户登录；API 拒绝的令牌（HTTP 401）会报告给账号服务，若它仍是已保存的令牌，账号服务会注销账号。

<a id="plugin-icon"></a>
### 插件图标

“游戏工具”标签页（[`ui-game-tools`](../ui-game-tools/README.zh.md)）显示本包的 [`icon.svg`](icon.svg)，由 `package.json` 的 `icon` 字段指定。Google 以香蕉 emoji 标识 Nano Banana，例如 Gemini 应用的“制作图片”按钮，此外没有其他 Nano Banana 标志，因此该文件把 Google 自己绘制的这个 emoji 原样嵌入 36 × 36 画布：[Noto Emoji](https://github.com/googlefonts/noto-emoji) 的 `2D/svg/emoji_u1f34c.svg`，取自文件注释写明的提交，© 2013 Google，采用 [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0)，`icon.svg` 同样适用该许可证。Nano Banana 与 Gemini 是 Google LLC 的商标。WASD Engine 与 Google 没有关联，也不是由 Google 制作或认可的。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

每张图像对应向 `apiOrigin` 上的 `POST /v1/images/generate` 发送的一个 JSON 对象：`prompt`、以 `{ mime_type, data }` 表示且文件为 base64 的 `images`、`aspect_ratio`、`size`，以及透明背景图像的 `transparent: true`（否则省略，这样早于该字段的 API 仍能制作不透明图像）；其 `x-dsh-auth-token` 请求头中带有 `deepseekAccount.resolveRequestCredential` 为该 URL 发放的令牌，且从不跟随重定向。响应是图像文件（`image/png`、`image/jpeg` 或 `image/webp`），像素尺寸在 `x-image-width` 和 `x-image-height` 中；客户端最多读取 64 MiB。API 自己给出的错误响应是 JSON，`type` 为 `error`，`error` 对象中有 `type` 和 `message`，并带有 `x-request-id` 响应头，客户端按状态码为 agent 改写其消息的措辞；没有这种 JSON 的 502 或 504，或响应体中断且没有该响应头的 502 或 504，来自途中的服务器。客户端等待应答到 `generationTimeoutMs` 为止，`src/run.ts` 让每张图像的下载在调用的时间上限前 30 秒结束。失败的调用以一个 `HarnessError` 结束，其代码说明失败的原因：单张图像被 API 拒绝或无法完成时，是 `src/api.ts` 的 `ImageRequestError`，否则是 `src/errors.ts` 的 `ImageGenerationError`，代码为 `IMAGE_REFUSED`（在任何请求之前的拒绝）、`IMAGE_ACCOUNT`、`IMAGE_USAGE_LIMIT`、`IMAGE_BUSY`、`IMAGE_DECLINED`（API 拒绝制作该图像，422）、`IMAGE_UNAVAILABLE`（服务器错误，5xx）、`IMAGE_REQUEST`（其他失败的请求）、`IMAGE_NOT_SAVED`、`IMAGE_NOT_MADE` 或 `IMAGE_DATA_FOLDER`；被取消的调用以其取消结束。组的运行器以及总览图的网格和绘制来自 [`@deepseek-ai/dsh-game-mcp`](../game-mcp/README.zh.md) 的 kit；插件启动时创建的一个限流器同时服务两种调用方。sharp 在第一次需要读取或转换图像的调用时加载。

| 文件 | 作用 |
|---|---|
| [`src/index.ts`](src/index.ts) | 配置、账号令牌、限流器、工具注册、游戏 MCP 提供方，以及数据文件夹的清理 |
| [`src/api.ts`](src/api.ts) | API 客户端、其错误措辞，以及每种失败对组运行器的含义 |
| [`src/errors.ts`](src/errors.ts) | 工具的错误类及其失败代码 |
| [`src/spec.ts`](src/spec.ts) | 参数，以及把调用参数转为条目、或在任何请求之前拒绝调用的步骤 |
| [`src/reserve.ts`](src/reserve.ts) | 在任何请求之前占用每个路径，并放弃没有写入的路径 |
| [`src/run.ts`](src/run.ts) | 运行调用的请求、保存每张图像并构建结果值 |
| [`src/art.ts`](src/art.ts) | 透明背景图像中的美术：其矩形、美术填充其矩形的比例，以及它接触的边 |
| [`src/files.ts`](src/files.ts) | 把每张图像调整为 API 接受的形式，并对返回的图像进行编码、适配和裁剪 |
| [`src/picture.ts`](src/picture.ts) | 一组图像的编号总览图、其网格、游戏项目中总览图文件夹的文件，以及单张图像的预览图 |
| [`src/data.ts`](src/data.ts) | 数据文件夹及其清理 |
| [`src/result.ts`](src/result.ts) | 结果值的 schema 和结果文字 |
| [`src/tools.ts`](src/tools.ts) | 工具定义及其说明 |
| [`src/mcp.ts`](src/mcp.ts) | 面向连接 agent 的工具和提供方指南 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

以下页面介绍把工具提供给其他 agent 的 MCP 服务器，以及各游戏工具如何衔接。

- [game-mcp](../game-mcp/README.zh.md)——面向本机 agent 的 MCP 服务器，以及包含组运行器和总览图辅助函数的 kit。
- [游戏工具子系统页面](../../../docs/subsystems/gamedev.zh.md)——游戏工具、它们的行和 MCP 服务器。
- [Gemini 图像生成](https://ai.google.dev/gemini-api/docs/image-generation)——Nano Banana 的提示词、编辑和参考图像。

-----

<a id="model-experience"></a>
## 模型体验

### 工具声明

#### 模型可见内容

会话的 agent 看到 `image_generate`，参数为 `items`、`folder`、`style`、`prompt`、`path`、`images`、`match_first`、`aspect_ratio`、`size`、`transparent`、`width`、`height`、`margin`、`sheet`、`sheet_small`、`sheet_color` 和 `replace`，都不是必填。说明写明了模型及其能制作的游戏美术、界面美术和贴图，要求把一组的所有图像放在一次调用中，共有的外观放在 `style` 中，参考图放在 `images` 中，说明同时制作几张、返回一张编号总览图、绝不要每张图像调用一次，说明 `transparent`、`width` 和 `height` 让图标、精灵图和界面元素无需 GIMP 处理，如何请求贴图并用 GIMP 处理成无缝，以及根据总览图判断图像、只重新制作不够好的那些。`items` 的说明写明一组最多几张图像，以及每张图像大约需要几秒。连接的 agent 看到同样的工具，其中的文件以绝对路径描述，还会在服务器指令中看到提供方的那一行，并在搜索该插件时看到它的指南：指南重申一组只需一次调用，指出 `reference_save` 填充的文件夹，说明何时使用 `match_first`、`sheet_small` 和 `sheet_color`，要求先查看总览图、只重新制作不够好的图像，再把总览图文件交给 `graphics_review`，并且只把 GIMP 用于工具做不到的编辑。模型看到的任何文字都不提每张图像的费用，因此 agent 会制作游戏真正需要的内容；只有在账号的 AI 用量用完、调用失败时，才会请它把升级的事转告用户。

#### Token 影响

会话的声明约为 5,200 个字符的 JSON：1,035 个字符的说明和约 4,100 个字符的参数。提供方的一行为 MCP 服务器的说明增加约 120 个字符，它的指南约 1,100 个字符，出现在 `plugin` 为 `image` 的 `search_game_tools` 结果中。

#### KV Cache 影响

声明包含 `maxItems` 和 `maxConcurrent`，除此之外是静态的，因此保留在缓存的工具前缀中。

### 工具结果

#### 模型可见内容

一组的结果是几行文字：第一行说明制作了什么、用了多长时间、同时制作几张、繁忙等待，以及工具对每张图像做了什么，例如“Each has a transparent background, with its art fitted to 256×256.”；随后是按编号列出的每个文件（返回时没有透明背景上的美术的图像后面标有“(as generated)”）、需要检查的图像及其提示、没有制作出来的图像及其原因（列在“no charge”或“may have been charged”之下）、尚未开始的图像、已制作但未保存的图像（完整到达的图像附有数据文件夹中副本的路径）、因用量上限而停止的组（附 API 的消息和用户升级后要制作的图像），以及总览图的路径和尺寸。对接受图像的模型，后面附上这张总览图。单张图像的结果是一行文字：文件、像素尺寸和文件大小、是否替换了文件、是否有透明背景、模型、尺寸和形状、工具对图像做了什么、用了几张图像，以及它的提示，后面附上这张图像本身。失败时会说明要修改什么：超出范围的参数、已存在的路径、缺失或不是图像的文件、被 Google 安全过滤器拒绝、套餐用量已用完（WASD Engine API 的消息会给出用户升级或开启自动充值的账号页面，并请 agent 把这条消息转告用户），或应用未登录；在任何请求之前的拒绝以“Nothing was made.”结尾。

#### Token 影响

一组的文字每张图像约 25 个字符，每条提示和每张未制作的图像再各占一行。它的总览图每边不超过 1568 像素且总共不超过 1,150,000 像素，对能读取图像的模型最多约 1,550 个 token：46 个 256 像素的图标加上 `sheet_small` 48 时为 988×1156 像素。默认 `previewEdge` 下，单张图像的预览图对正方形图像约 1,400 个 token，对 16:9 图像约 790 个。

#### KV Cache 影响

在会话中只追加。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

这些限制界定了工具提供的能力，是本包当前的约束。

- **Nano Banana 绘制的 alpha 原样保留**——工具保留得到的 alpha 通道，不做任何清理，因此模型加上的光晕或柔和阴影会保留下来，不透明度超过 3% 的微弱辉光也会扩大用于适配美术的矩形；原始生成结果会留在数据文件夹中供 GIMP 处理。
- **不透明图像的 JPEG 输出**——Gemini API 的 `generateContent` 把不透明图像作为 JPEG 返回且不提供输出类型选项，因此不透明图像的 `.png` 文件会保留 JPEG 压缩痕迹；Gemini 的 Interactions API 可以通过 `response_format` 请求 PNG，从而避免这一点。透明图像以 PNG 返回。
- **没有 8K**——Nano Banana 3 也能制作 8K 图像，但工具和 API 都不提供。
- **不保证可平铺**——贴图要经过 GIMP 处理才无缝；API 没有平铺模式。
- **不是真正的像素画**——像素画风格的结果网格不均匀，颜色也多于调色板；请在 GIMP 中用最近邻采样缩小并减少颜色。
- **每张图像一个请求**——API 每个请求只接受一张图像，因此一组就是同样数量的请求，每个请求单独计价和检查，`maxConcurrent` 必须不超过 API 允许一个账号同时进行的数量。
- **长时间调用**——一组 46 张图像需要三到五分钟；提前停止等待调用的 MCP 客户端要到调用结束时才拿到结果，因此在同一条消息中评审总览图的 agent 会找不到文件。
- **不接受图像输入的模型只得到文字**——这样的模型得到总览图的路径，但看不到总览图。
- **通用会话行**——Web UI 在通用工具行中显示工具调用；总览图随结果一起出现。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>面向维护者的工作背景——点击展开</summary>

API 的图像路由固定使用模型 `gemini-nano-banana-3`、仅图像输出和背景（只有请求要求时才是透明背景），拒绝文件头与类型不符的图像，读取返回图像的尺寸，并按 Google 报告的 token 计费。请求字段就是工具中单张图像的同名参数；`aspect_ratio` 总会发送，因此编辑会保持原图的形状。美术的 alpha 阈值 3% 让 Nano Banana 3 画出的辉光和烟雾的微弱边缘留在适配矩形之内：在它 1024 像素的透明火球和烟雾上，25% 的阈值会把其中多达 42 像素留在矩形之外。

</details>

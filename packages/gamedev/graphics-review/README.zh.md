---
description: "面向 agent 的画面审查：graphics_review 把 agent 截取或制作的游戏画面图片发给审查者，由它像游戏美术总监和技术美术那样点评，指出最先要修改的地方以及要用的 WASD Engine 工具和扩展；审查者是 WASD Engine 账号的模型路由，账号像为任何模型调用付费一样为其付费；agent 对自己制作的每批画面审查三次，每次都按审查修改后再进行下一次，对运行中的游戏审查一次，从不单独审查下载的素材，适用于每个 Session 和连接的 agent。"
kind: "package-reference"
---

# @deepseek-ai/dsh-graphics-review

[English](README.md) | 中文

## 概述

画面审查插件让审查者点评游戏画面。一批画面工作完成后，agent 把它截取到一张图片上，例如用设置了 `save` 的 `godot_play` 步骤，再把图片连同工作名称、图片展示的内容和游戏想要的风格一起传给 `graphics_review`。审查者像游戏美术总监那样给出最多三项最先要做的修改及要用的工具和扩展，另有最多三项可选的改进，从不打分。每一批审查三次，运行中的游戏审查一次，其中包括下载的素材。连接的 agent 也能使用同一个工具。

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

WASDEngine 覆盖层 [`game-tools.cordis.patch.yml`](../../bundle/web-app/wasdengine/game-tools.cordis.patch.yml) 在每个 Web 和 Desktop profile 中插入 `graphics-review` 行，使用其默认配置：

```yaml
- id: graphics-review
  name: '@deepseek-ai/dsh-graphics-review'
```

| 字段 | 默认值 | 含义 |
|---|---|---|
| `provider` | `deepseek-account` | WASD Engine 账号的 provider 路由，由它的模型审查每张图片 |
| `model` | 空 | 该路由的模型；为空时选择列出的第一个接受图片的模型 |
| `maxTokens` | `16384` | 一次审查最多的 token 数，包括推理 |
| `reasoningEffort` | `low` | 模型提供该推理强度时每次审查使用的推理强度；否则使用模型最低的推理强度 |
| `timeoutMs` | `240000` | 一次 `graphics_review` 调用的时限 |
| `reviewMemoryMs` | `21600000` | `graphics_review` 在一项工作最后一次审查之后记住它的时长；此后对这项工作的调用重新算作它的第一次审查 |
| `maxImageBytes` | `52428800` | 读取的最大图片文件 |
| `maxImageEdge` | `1568` | 发送的图片最长边的像素数 |
| `maxImagePixels` | `1150000` | 发送的图片最多的像素数 |
| `minImagePixels` | `295936` | 发送的图片最少的像素数：较小的图片（例如像素画）按整数倍朝这个像素数放大，因为路由会把更小的图片按非整数倍放大；默认值是账号路由的 544×544 |

插件需要 `tools` 和 `workingDirectory` 服务，审查还需要 `llm` 和 `attachments` 服务。有 `systemPrompt` 服务时它添加 `graphics-review` 段落；有 [`@deepseek-ai/dsh-game-addons`](../game-addons/README.zh.md) 的 `gameAddons` 服务时，审查者可以点名目录中会改变游戏外观、且用户没有在「扩展」对话框中关闭的扩展，不包括游戏系统、起始套件和测试框架，前提是调用方 agent 拥有 `game_addons`，Blender 的扩展还要求它拥有 Blender 工具；有 [`@deepseek-ai/dsh-deepseek-account`](../../account/deepseek-account/README.zh.md) 的 `deepseekAccount` 服务时，路由在无人登录时列不出模型，审查会请用户登录；有 [`@deepseek-ai/dsh-game-mcp`](../game-mcp/README.zh.md) 的 `gameMcp` 服务时，它把工具提供给连接的 agent。「插件」页面的开关可以关闭这一行。

### 工具

`graphics_review` 接受 `image`（PNG、JPEG 或 WebP 文件的路径，相对于工作目录或为绝对路径）、`kind`（agent 制作的画面为 `batch`，运行中游戏的一个画面为 `game`）、`work`（被审查工作的简短名称，同一批的每次审查都保持不变）、`subject`（图片展示的内容、其中哪部分接受审查、哪部分只是背景），以及可选的 `goal`（游戏想要的风格）、`focus`（最需要关注的方面）和 `previous`（同一批之后的每次审查：自上一次审查以来改了什么，以及哪些意见没有采纳、为什么）。`image` 的描述以审查者看到图片时的尺寸结尾，该尺寸来自 `maxImageEdge` 和 `maxImagePixels`。[`@deepseek-ai/dsh-godot`](../godot/README.zh.md) 中设置了 `save` 的 `godot_play` 步骤，以及把 `save` 设为 true 的 `godot_screenshot` 和 `godot_view`，会为它保存图片：在项目隐藏的 `.wasdengine/screenshots/` 文件夹中保存一个 PNG，Godot 会跳过这个文件夹，因此任何导出都不会带上它，而保存在项目内某个 `path` 的截图会随每次导出发布；Blender 的 `build_models` 生成的一批模型的总览图、`image_generate` 或 `asset_sheet` 保存的一组图片的编号总览图、渲染图、`image_generate` 生成的图片、贴图或精灵表也都可以。工具在 `maxImageBytes` 之内读取文件，把图片转正，并缩小到 `maxImageEdge` 和 `maxImagePixels` 之内。低于 `minImagePixels` 的图片按能达到该像素数的最小整数倍放大，或按上限允许的最大整数倍放大，这样路由不会再按非整数倍放大它，像素画保持清晰。它把图片保存为附件，并向账号的路由发送一次请求：审查者的说明作为系统提示词，图片和 agent 的描述作为用户消息，推理强度为 `reasoningEffort`，并受 `maxTokens` 限制。回复中推理之后的文本就是审查结果。Windows 网络路径（`\\host\share` 或 `//host/share`）会用用户的凭据连接另一台计算机，因此在两个入口上都会在工具查找该路径之前失败。文件缺失、路径是文件夹、设备或管道、文件或文件夹没有权限、链接形成循环、`subject` 或 `work` 为空，或文件不是 PNG、JPEG、WebP 图片时，调用会在发出任何请求之前失败；调用被取消时会停止读取文件。

一批画面最多审查三次，运行中游戏的一个画面最多审查一次。工具按工作的类型和名称（名称忽略大小写和连续空白）以及调用所属的 Session 计数；没有 Session 的调用则按图片实际所在文件夹的游戏项目计数，无论路径用 `.`、`..`、重复的分隔符还是符号链接来写这个文件夹：该文件夹或其上方最近的一个包含 `project.godot` 的文件夹，没有时就是该文件夹本身。超过次数的调用会在读取图片之前失败，并要求完成上一次审查指出仍有问题的地方，然后继续。每次调用在请求审查之前先占一个名额，因此同时进行的调用不会超过上限；失败、被 agent 取消或超时的调用会归还它的名额。同时对同一项工作发起的调用按占到名额的顺序依次审查：每个调用先读取自己的图片，然后在自身的时限内等待它之前的调用结束。每次审查都告诉审查者这是该工作的第几次审查，之后的审查会把上一次审查的文本连同 agent 说明的改动一起发给审查者。工具在一项工作最后一次审查之后经过 `reviewMemoryMs` 就忘记它，这样之后的请求可以再次审查它，并且最多记住最近的 1,000 项工作。每个结果都以一行结尾，说明这是该工作的第几次审查以及接下来要做什么：在一批的最后一次审查之前，要求一次完成其 Fix first 修改，然后用整批的新图片、同一个 `work` 和 `previous` 再次审查这项工作；审查文本含有 `Nothing to fix first.` 时，先完成其 Could polish 修改，一项也没有时这项工作就完成了；一项工作的最后一次审查之后，要求完成其 Fix first 修改然后继续。

账号像为任何模型调用付费一样为每次审查付费：WASD Engine 网关为这些 token 计价，并计入账号每月的 AI 用量。用量用完后，审查会以网关自己的消息失败，消息中写明用户升级或开启自动充值的账号页面，并请 agent 把它转告用户。其他失败不提及任何模型或 provider，只在再次调用有用时才请 agent 重试。账号对已登录账号的拒绝（例如邮箱地址尚未确认或账号在候补名单中）会转告其原话。登录缺失或被拒，以及路由在无人登录时列不出模型，都会请用户登录。路由列出的模型都不接受图片（例如其模型列表把审查者留给更新版本的 WASD Engine）、配置的 `model` 不接受图片，或路由无法处理该请求时，会说明审查者不可用、更新 WASD Engine 可能使它恢复可用，并请 agent 在没有审查的情况下继续；路由要等 WASD Engine 更新后才提供的已配置 `model` 会请用户更新。每次重试都以同样方式失败的请求（例如无效请求或不支持的内容）会请 agent 换一张图片，或在没有审查的情况下继续。在写出任何文本之前就达到 `maxTokens` 的回复会请 agent 发送更近的视图或更窄的 `focus`，没有文本就结束的回复会请 agent 再调用一次。路由繁忙时请等待几秒，其余失败请一分钟后重试一次。

### 连接的 agent

通过 WASD Engine 的 MCP 服务器连接的 agent 在 provider `graphics`（标题为 Graphics review）下使用该工具，无需 Session：`image` 必须是绝对路径，工具标记为只读。它们的调用按图片所在的游戏项目统计一项工作的审查次数，在同一个游戏上工作的所有连接的 agent 共用这一计数，辅助 agent 也不例外，因此它们看到的 `work` 描述要求每个 agent 给自己的工作起一个独有的名称，例如它那一批的名称。服务器指令中的 provider 描述要求 agent 对自己制作的每批画面审查三次，每次都按审查修改，对运行中的游戏审查一次；它的指南（`plugin` 为 `graphics` 的 `search_game_tools` 会返回该指南）说明了具体做法。该 provider 会消耗账号的 AI 用量（`spendsUsage`），因此每次调用它之后服务器都会重新读取账号；账号使用 Free 且用量已用完期间，服务器拒绝所有调用（[用完 AI 用量的 Free 账号](../game-mcp/README.zh.md#free-accounts-whose-usage-is-used-up)）。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部细节——点击展开</summary>

面向模型的文字把审查者称为专门的画面专家审查模型，从不提及其费用；审查者是账号的模型路由，配合 [`src/prompt.ts`](src/prompt.ts) 中审查者的说明：图片可能展示一件作品，也可能在一张总览图上展示一整批，要从最弱的几件开始评判整批，并点名每条意见针对的作品，而 agent 每次审查都一次完成修改；说明中列出要关注的方面（其中包括图案比前面的角色、物品和模型更细碎、对比更强或起伏更深的墙面和地面，以及界面中同一行或网格里宽度或样式不一的按钮、超出或挤满屏幕或需要滚动的菜单、拥挤的文字、用大号字体显示的长名称，以及打开的菜单旁边的 HUD 部件）、调用方 agent 拥有的 WASD Engine 工具（Session 当前这一步允许的工具；对连接的 agent 而言，则是 WASD Engine 注册的工具，因此从不建议其插件已在「插件」页面关闭的工具），按 agent 的偏好顺序排列（先是符合游戏美术风格的可下载素材，再是生成的 2D 美术，最后才是手绘或用代码绘制的美术），只在 agent 拥有 Blender 的 `build_models` 时才提到它；已发布的游戏在浏览器中运行，因此审查者不建议在那里不起作用的效果；按 id 列出的目录扩展，每个附带几个词的提示；只评判 agent 说明要审查的部分，并按它在游戏镜头中的大小评判，在运行中的游戏的视图里像其他部分一样评判下载的纹理和模型，不对 agent 说明只是背景的部分、图片的排版或它说明已固定的条件提意见；一批画面审查三次，每次都在 agent 按上一次审查修改之后进行，运行中游戏的一个画面审查一次；如何评判之后的审查（其请求带有审查者上一次的意见）：说明每条 Fix first 意见是否已修好以及如何完成，再指出剩下最重要的缺陷，在该工作的最后一次审查中只为修改引入的缺陷或玩家立刻会注意到的缺陷添加新意见，不推翻自己要求的修改，也不重复 agent 说无法处理的意见（例如现成角色的脸）；以及回复的格式（不超过 300 个英文单词）：Fix first 下最多三个玩家几秒内就会注意到的缺陷（其中包括杂乱到与敌人、物品或 UI 争夺注意力的墙面和地面），每个说明作品、要改什么以及要用的工具或扩展，玩家必须看到的东西处在暗处时先照亮那个地方、再改作品，用更大的图案、更浅的起伏和更低的对比让杂乱的墙面或地面安静下来，agent 拥有 Blender 时，在风格化模型旁边也可以改用在 Blender 中以模型的材质制作的墙面和地面，优先修改灯光、设置、材质或脚本而不是重做，或者只写 `Nothing to fix first.`；Could polish 下最多三条单行意见；不含评分或等级。图片旁的文字写明被审查的工作以及这是它的第几次审查，例如 `Review of this work: 2 of 3`，最后一次审查再加上 `, its last`；之后的审查中，它在 `Your notes from the previous review of this work:` 下带有上一次审查的文本，并以 `What the agent says it changed since then:` 带上 agent 的 `previous`，没有时说明 agent 没有说改了什么；带有 `previous` 的第一次审查则以 `What the agent says it changed since an earlier review:` 带上它。请求通过 `ctx.llm.prepareCall` 准备，它绑定模型的推理强度：模型提供 `reasoningEffort` 时使用它，否则使用模型最低的推理强度，因为输出上限把推理也计算在内，而路由默认的推理强度可能把 `maxTokens` 全部用在推理上。请求带有 purpose `graphics-review`、调用有 Session 时的 Session id 和 `maxTokens`，不设 temperature，因为模型推理时账号路由会忽略它。达到 `maxTokens` 的回复保留其文本，并注明审查在此结束。Sharp 在第一次审查时加载。工具预期内的失败都是 `HarnessError`，Session 的工具结果会记录其类名和代码：`subject` 或 `work` 为空、没有 Session 的调用给出相对路径，或给出网络路径时为 `GRAPHICS_REVIEW_ARGUMENT`；超过一项工作的审查次数时为 `GRAPHICS_REVIEW_LIMIT`；工具无法读取的图片为 `GRAPHICS_REVIEW_IMAGE`；路由无法完成的审查为 `GRAPHICS_REVIEW_FAILED`。

| 文件 | 作用 |
|---|---|
| [`src/index.ts`](src/index.ts) | Config、工具注册、系统提示词段落和游戏 MCP provider |
| [`src/tools.ts`](src/tools.ts) | 工具定义、参数、每项工作的审查计数和结果 |
| [`src/works.ts`](src/works.ts) | 工具对每项工作记住的内容：审查次数、上一次审查的文本和时间，以及正在审查它的调用 |
| [`src/errors.ts`](src/errors.ts) | 工具预期内失败的代码 |
| [`src/image.ts`](src/image.ts) | 读取、检查和适配图片 |
| [`src/review.ts`](src/review.ts) | 发往账号路由的请求、回复和失败消息 |
| [`src/prompt.ts`](src/prompt.ts) | 系统提示词段落、MCP provider 的描述和指南，以及审查者的说明 |
| [`src/mcp.ts`](src/mcp.ts) | 面向连接的 agent 的工具 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

这些页面介绍审查所用的截图、它建议的工具，以及把它提供给其他 agent 的 MCP 服务器。

- [godot](../godot/README.zh.md) — `godot_play`、`godot_screenshot` 和 `godot_view`，它们可以用 `save` 为审查保存图片。
- [blender](../blender/README.zh.md) — `build_models`，审查使用它生成的一批模型的总览图。
- [game-addons](../game-addons/README.zh.md) — 审查者点名扩展所依据的目录。
- [art-references](../art-references/README.zh.md) — 在审查所评判的美术之前收集的参考。
- [game-mcp](../game-mcp/README.zh.md) — 面向本机 agent 的 MCP 服务器。
- [游戏工具子系统页面](../../../docs/subsystems/gamedev.zh.md) — 游戏工具、它们的行和 MCP 服务器。

-----

<a id="model-experience"></a>
## 模型体验

### 系统提示词

#### 模型可见内容

当 Session 拥有 `graphics_review` 时，`graphics-review` 段落（标题为 `# Graphics review`）告诉 agent：这个工具把图片发给专门的画面专家审查模型，由它点评并指出最先要修改的地方以及要用的 WASD Engine 工具和扩展；只把它用于 agent 自己制作的画面，例如它构建、绘制或生成的模型、精灵、UI、光照或关卡，从不单独用于从 Poly Haven、ambientCG 或网上下载的素材，也不用于只是把这些素材加入游戏的工作；把相关的工作作为一批放在一张图片上（例如模型、图标或游戏菜单界面的总览图），以 kind batch 恰好审查三次：整批完成后一次，然后在按第一次和第二次审查修改之后各一次，每次都用新图片、同一个 `work` 和 `previous`，每次审查都一次完成 Fix first 下的修改，第三次之后继续下一步；在关卡、角色和光照都就位后，以 kind game 对运行中的游戏恰好审查一次，因为它能展示任何素材总览图都展示不了的东西，例如比前面的角色和物品更杂乱的墙面和地面，用玩家视角下显示 HUD 的一个视图，玩家看到的一切都在审查之列，下载的纹理和模型也不例外，然后完成其 Fix first 修改并继续；另一个 agent 交给它一批素材时，只审查这一批。Session 拥有 Godot 工具时，段落要求在拥有 `godot_play` 时用以 `save` 为截图命名的 `godot_play` 步骤截取图片，并在同一条消息中、在该调用之后传入那个文件；或者用把 `save` 设为 true 的 `godot_screenshot` 或 `godot_view` 截取，它让截图不进入任何导出，并传入其结果给出的文件，只有要保存到别处时才给出它们的 `path`。段落还说明要传入什么、Could polish 下的修改是可选的，以及失败的调用不算一次审查，最后要求绝不对一批审查第四次、对运行中的游戏审查第二次，也绝不单独审查下载的素材。Web 和 Desktop profile 在拥有 Godot 工具时组成的段落如下：

##### `graphics-review` 段落

```markdown
# Graphics review

graphics_review sends an image to a specialized graphics expert reviewer model, which critiques it as a game art director and technical artist would and names what to fix first, with the WASD Engine tools and add-ons to use. Use it only for graphics you make yourself, such as a model, texture, sprite, animation, UI, lighting, effect, or level that you build, draw, or generate, and never for assets you download, such as from Poly Haven, ambientCG, or the web, on their own or for work that only adds them to the game. Review related work together as one batch on one image, such as the sheet of a batch of models, a sheet of icons, or a sheet of the game's menu screens, with kind batch, exactly three times: when the whole batch exists, then after you make the changes of the first and of the second review, each time with a new image of the whole batch, the same work, and previous with what you changed and which notes you left and why. Make each review's Fix first changes in one pass; after the third, the last, move on. When you build the game itself, review the running game exactly once, with kind game, when its level, characters, and lighting are together, since that shows what no sheet of assets can, such as walls and floors busier than the characters and items before them: one view from the player's camera in play, with the HUD showing. All that the player sees there is under review, downloaded textures and models too: make its Fix first changes and move on. When another agent gave you a batch of assets to make, review your batch and leave the game to that agent. Capture a game screenshot with a godot_play step whose save names the shot, when you have it, and pass that file in the same message, after that call; or with godot_screenshot, or a closer look with godot_view, with save set to true, which keeps the capture out of the game and its exports, and pass the file its result names; give path instead only to save the image somewhere else. Or pass a render, an image you generated, a texture, or a sprite sheet. Pass work, a short name for the work under review that stays the same in each review of a batch, such as "dungeon props" or "title screen"; subject, what the image shows, which part of it is under review, and which is only context, such as a backdrop or stand-in lights; and goal, the look the game is going for, such as the user's request or the style of its references. Changes under Could polish are optional: make one only when it takes a few minutes, and name the notes you left in your reply or summary. A call that fails does not count as a review. Never review a batch a fourth time, the running game a second time, or downloaded assets on their own.
```

#### Token 影响

该段落约 2,700 个字符。

#### KV Cache 影响

该段落只在 Godot 工具加入或离开 Session 的工具时变化，因此会留在缓存的系统提示词中。

### 工具声明

#### 模型可见内容

`graphics_review`，带 `image`、`kind`、`work` 和 `subject`，以及可选的 `goal`、`focus` 和 `previous`。描述说明：专门的画面专家审查模型会像游戏美术总监和技术美术那样点评游戏画面的图片，以及它关注的方面；只对 agent 构建、绘制或生成的画面调用它，从不单独对下载的素材调用；每一批相关的工作以 kind batch 恰好调用三次，每次都用一张展示整批的新图片，第一次在整批完成时，之后在按每次审查修改之后，带上同一个 `work` 和 `previous`；运行中的游戏以 kind game 恰好调用一次，用玩家视角的一个视图，这时审查玩家看到的一切，下载的素材也包括在内；并说明审查包含的内容。`kind` 的描述说明一批审查三次，运行中游戏的一个画面审查一次。`image` 的描述以审查者看到图片时的尺寸结尾。连接的 agent 看到同一个工具，其中 `image` 为绝对路径，`work` 的描述还补充说明同一个游戏上的 agent 共用每个名称的审查次数，因此要给自己的工作起一个独有的名称，例如它那一批的名称；它还会在服务器指令中看到 provider 的描述，并在搜索该插件时看到它的指南。

#### Token 影响

该声明约 2,800 个字符的 JSON，面向连接的 agent 时约 2,950 个字符；provider 的一行为 MCP 服务器的指令增加约 115 个字符，它的指南约 2,800 个字符，出现在 `plugin` 为 `graphics` 的 `search_game_tools` 结果中。

#### KV Cache 影响

该声明是静态的，因此会留在缓存的工具前缀中。

### 工具结果

#### 模型可见内容

结果是 `Graphics review of <path>:`、Markdown 格式的审查和结尾的一行。审查在 **Fix first:** 下列出最多三个玩家几秒内就会注意到的缺陷（最重要的在前，每个说明作品或图片中的位置、要改什么、怎么改以及要用的工具或扩展），或者只写 `Nothing to fix first.`；在 **Could polish:** 下列出最多三条单行意见；其中没有评分或等级。结尾的一行说明这是该工作的第几次审查，例如 `Review 1 of 3 of "<work>".` 或 `Review 3 of 3 of "<work>", its last.`，运行中游戏的一个画面为 `Review 1 of 1`，以及接下来要做什么。失败时说明要改什么：网络路径、文件缺失、路径是文件夹、设备或管道、文件或文件夹没有权限、链接形成循环、文件不是 PNG、JPEG 或 WebP 图片，或 `subject` 或 `work` 为空；或者拒绝超过该工作次数的审查，并要求完成上一次审查指出仍有问题的地方；或者转告账号的 AI 用量已用完并给出用户付费的页面，或转告账号自己的拒绝；或者请用户登录、更新 WASD Engine，请 agent 换一张图片、发送更近的视图或更窄的关注点、等待或重试一次，并说明何时应在没有审查的情况下继续。

#### Token 影响

一次审查最多约 300 个英文单词，结尾的一行约 160 个字符。请求本身从不进入对话，它携带审查者的说明（最多约 6,900 个字符，agent 缺少其中提到的某些工具时更少，每个 agent 可用的目录扩展再加约 80 个字符）、图片，以及之后的审查中上一次审查的文本。

#### KV Cache 影响

在对话中只追加。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

这些限制界定了审查能提供什么；它们是本包当前的约束。

- **只看一张静止图片**——一次审查只评判一帧，因此动作、动画节奏和其他角度需要单独的图片，例如 `godot_record` 的帧或 `godot_view` 的视图。
- **按次数限制审查**——Session 的段落、指南和工具描述要求对 agent 制作的每批画面恰好审查三次，每次都在按上一次审查修改之后进行，对运行中的游戏恰好审查一次，MCP 服务器指令中 provider 的那一行也这样要求连接的 agent；它们都不要求单独审查下载的素材，运行中的游戏的审查会把这些素材与其他部分一起评判。工具会在请求审查之前拒绝超过一项工作次数的审查，因此循环审查不会再消耗账号的用量；但它无法让 agent 完成一批的全部三次审查，而且只按 agent 给出的工作类型和名称（忽略大小写和连续空白）区分工作，改了名称的工作，或换了名称的运行中游戏的画面，会被当作新的工作，并按调用所属的 Session 计数，连接的 agent 则按图片所在的游戏项目计数。连接的 agent 的调用没有 Session，而 Claude Code 的辅助 agent 通过同一个连接、以同一个客户端名称访问服务器，因此工具无法区分连接的 agent：两个 agent 在同一个游戏中给同一类型的工作起了相同的名称时，第二个 agent 的第一次审查会被算作这项工作的下一次审查，并把第一个 agent 得到的审查作为之前的意见发给审查者，超过次数的调用会被拒绝。它们看到的 `work` 描述要求每个 agent 起一个独有的名称，例如它那一批的名称；应用内的辅助 agent 在各自的 Session 中运行，计数互不影响。应用内的 agent 和连接的 agent 各自计数，各保留最近 1,000 项工作的计数，每项计数保留 `reviewMemoryMs`（默认六小时），且只在 WASD Engine 运行期间保留。同时对同一项工作发起的调用依次审查，每次都在前一次之后进行；等待的时间计入每个调用的时限，而之后的调用的图片是其 agent 在读到前一次审查之前制作的，仍然带有前一次审查要求修改的地方。它分辨不出图片是下载的素材还是 agent 制作的；之后的审查能看到上一次审查的文本，但看不到它的图片。
- **只用账号的路由**——无论 Session 使用哪个模型，审查都在 WASD Engine 账号的模型路由上运行，WASD Engine 未登录时审查会失败。
- **通用的对话行**——Web UI 用通用的工具行显示这次调用；审查结果就是它的文本。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

审查者的说明用文字称呼 WASD Engine 的工具，而不用工具名，只有 Session 和连接的 agent 共用名称的工具除外，例如 `image_generate` 和 `game_addons`；Blender 的 `build_models` 也是例外，说明像 Blender 自己的指南那样不带前缀地称呼它；这是因为 Session 以 `mcp__wasd_blender__<tool>` 调用 Blender 和 GIMP 工具，而连接的 agent 以 `blender_<tool>` 调用。

本包从 `@deepseek-ai/dsh-llm` 取得 `HarnessError`，它重新导出 `@deepseek-ai/dsh-error` 的这个类，因此本包不需要自己依赖 `@deepseek-ai/dsh-error`。

</details>

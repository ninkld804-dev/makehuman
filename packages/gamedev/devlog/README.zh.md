---
description: "面向 agent 的游戏开发日志：devlog_add 为一项重要改动在游戏项目文件夹的 devlog/DEVLOG.md 中添加一条带日期的条目，并把展示改动的视频和图片按日期命名放入 devlog/videos/ 和 devlog/images/，方便用户以后制作开发日志；一个系统提示词段落要求为每项重要改动写一条简短的条目，新游戏则在第一次能从头玩到尾时写一条，并为每条画面上可见的条目用 godot_record 录制一段正常游玩的视频，适用于每个 Session 和连接的 agent；“制作开发日志”按钮把选中的条目和片段交给新会话做成开发日志视频，在项目视图中则由其他 agent 根据对话框生成的提示词制作。"
kind: "package-reference"
---

# @deepseek-ai/dsh-devlog

[English](README.md) | 中文

## 概述

开发日志插件持续记录游戏的改动，供用户以后制作开发日志（devlog）。每完成一项重要改动，agent 都会调用 `devlog_add`，给出简短的标题和几行细节，条目按当天的日期写进 `devlog/DEVLOG.md`；画面上可见的改动会有一段 `godot_record` 短视频移进 `devlog/videos/`。连接的 agent 也能使用同一个工具。“导出 / 分享”旁的“制作开发日志”按钮把选中的条目和片段做成开发日志视频：由新会话负责解说、配乐和剪辑，或由其他 agent 按对话框生成的提示词完成。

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

WASDEngine 覆盖层 [`game-tools.cordis.patch.yml`](../../bundle/web-app/wasdengine/game-tools.cordis.patch.yml) 在每个 Web 和 Desktop profile 中插入 `devlog` 行，使用其默认配置：

```yaml
- id: devlog
  name: '@deepseek-ai/dsh-devlog'
```

| 字段 | 默认值 | 含义 |
|---|---|---|
| `maxMedia` | `4` | 一条条目最多保留的视频和图片数 |
| `maxDetailsChars` | `2000` | 一条条目细节文字的最大字符数，用来让条目保持简短 |

插件需要 `tools`、`workingDirectory` 和 `typert` 服务；有 `systemPrompt` 服务时，它会添加 `devlog` 段落；有 [`@deepseek-ai/dsh-game-mcp`](../game-mcp/README.zh.md) 的 `gameMcp` 服务时，它把这个工具提供给连接的 agent；有 `connection` 和 `fs` 服务时，它为“制作开发日志”对话框提供片段预览。Plugins 页面上的开关可以关闭这一行；用户或项目的说明（例如项目的 `AGENTS.md`）要求不记开发日志时，agent 也会跳过它。

### 开发日志

游戏的开发日志是 Session 工作目录（即游戏项目文件夹）中的 `devlog/` 文件夹：存放条目的 `DEVLOG.md`、存放条目文件的 `videos/` 和 `images/`，以及这个文件夹自己的 `.gdignore` 和 `.gitattributes`。新建的 `DEVLOG.md` 以 `# Devlog` 标题和一行说明文件内容的文字开头。每条条目写在调用时电脑本地日期的 `## YYYY-MM-DD` 标题下，同一天的条目共用一个标题，按时间先后排列；条目按文件在这个文件夹中的路径链接它们，因此把文件夹复制到任何地方，链接都仍然有效：

```markdown
## 2026-11-30

### Double jump and coyote time

The player can jump again in mid-air, and a jump pressed just after leaving a ledge still counts.
- Second jump: 70% of the first jump's height; coyote time 0.12 s

Video: [videos/2026-11-30-double-jump-and-coyote-time.mp4](videos/2026-11-30-double-jump-and-coyote-time.mp4)
```

添加条目只会在文件末尾追加内容，因此用户可以修改或补充前面的任何内容。围栏代码块按 CommonMark 的规则开始和结束，因此以行内代码开头、其反引号在同一行内闭合的行不会开始代码块。有人在文件末尾留下未闭合的围栏代码块时，条目会先用一行与该代码块开头相同的围栏闭合它，使条目不会被当作代码。除非文件中最后一个位于围栏代码块之外的一级或二级标题就是当天的 `## YYYY-MM-DD` 标题，否则会先追加新的日期标题；用 Windows 换行符写成的文件会保留它的换行符。

条目的文件名由日期和条目标题组成：标题取任意文字的小写字母和数字，用连字符连接；名称已被其他文件占用时依次加上 `-2`、`-3` 等后缀。视频会被移进 `videos/`，因为游戏项目中的视频都是录像，没有游戏文件使用它们；图片则会被复制进 `images/`，因为它可能是游戏自己的素材。已经在对应文件夹中的文件（例如 `godot_record` 用 `path` 直接保存在那里的视频）保持原位。

插件会写入这个文件夹的空 `.gdignore`，让 Godot 既不导入其中的文件，也不把任何一个放进导出；还会写入它的 `.gitattributes`（`DEVLOG.md merge=union`），让两个分支各自添加的条目（例如并行 worktree 中各个 Session 添加的条目）合并时不产生冲突；这两个文件已经存在时保持原样。视频和图片保留在版本控制中，因此也会随所在分支一起合并。

### 工具

`devlog_add` 接受 `title`：用几个词说明改动，单行、最多 100 个字符，开头不带 `#`；`details`：用 Markdown 写明改了什么以及为什么，最多 `maxDetailsChars` 个字符，围栏代码块之外不能有一到三级标题，文字正下方也不能有只含 `=` 或 `-` 的一行（它会把上面的文字变成一级或二级标题），因为两者都会打乱开发日志自己的标题；也不能留下未闭合的围栏代码块，或只有结束标记才能结束的 HTML 块（以 `<!--`、`<?`、`<!` 加字母、`<![CDATA[`、`<pre`、`<script`、`<style` 或 `<textarea` 开头的块），因为它会让后面的条目都被当作代码或 HTML；以及可选的 `media`：最多 `maxMedia` 个位于项目文件夹内的视频（`.mp4`、`.webm`、`.mov`）和图片（`.png`、`.jpg`、`.jpeg`、`.webp`、`.gif`）的路径，相对于项目文件夹或为绝对路径。写入任何内容之前会先检查所有参数：文件缺失、路径是文件夹、格式不对、文件在项目文件夹之外（包括经由符号链接指向外部的情况），以及 Windows 网络路径，都会失败，消息说明应该传入什么。`devlog/` 经由符号链接指向项目文件夹之外，或 `DEVLOG.md` 是文件夹或链接时，在移动任何文件之前就会失败。写入失败的条目会把移走的视频放回原处，并删除复制出来的图片。结果说明条目写到了哪里，以及每个文件从哪里来、到了哪里。

同一个 WASD Engine 进程中的所有 Session 和所有连接的 agent 共用一个写入器，因此同一个项目的条目会按调用顺序逐条写入，并行的调用也能让每条条目保持完整。

### 连接的 agent

通过 WASD Engine 的 MCP 服务器连接的 agent（例如 Claude Code 或 Codex）在 provider `devlog`（标题为 Devlog）下使用这个工具，不需要 Session：`project` 是游戏项目文件夹的绝对路径，`media` 路径为绝对路径或相对于它的路径。provider 在服务器指令中的那一行是 `Log a new game once it plays and each later change, with a short video.`，之所以简短，是因为指令必须容纳在 Claude Code 交给模型的 4,096 个字符之内，它为新游戏只要求一条条目，而不是每个功能一条；其余内容写在它的指南中（`plugin` 为 `devlog` 的 `search_game_tools` 会返回该指南），与 Session 的段落相同，只是视频改用绝对路径。它们的录像与 Session 一样来自 `godot_record`，保存在项目的 `recordings/` 文件夹中，再由工具移进开发日志。这个 provider 不消耗 AI 用量，并且始终就绪。

### 制作开发日志

浏览器部分在游戏项目会话的标题栏中、紧接“导出 / 分享”之后放一个“制作开发日志”按钮；会话为空时，它也出现在“新会话”一行中。只有可以向会话发送提示的 Peer 能看到它。在手机上，标题栏只显示它的图标，名称仍提供给屏幕阅读器，工具提示也保留。对话框按从新到旧列出开发日志的条目，每条显示日期、细节的第一行，以及它链接的每个视频和图片的预览，鼠标停在视频上时会播放；每个条目和它的每个片段都有复选框。已渲染的开发日志视频介绍过的条目会被标出，初始不勾选；其他条目连同片段初始勾选。对话框还可以选择视频格式：横屏（16:9，一到四分钟，适合 YouTube 和 Steam）或竖屏（9:16，一分钟以内，适合 Shorts、抖音和 Reels），并填写可选的备注，例如要讲的内容或配音。开发日志还没有条目时，“下一步”会请求一段介绍游戏现状的视频。

“下一步”在项目的工作区中打开一个会话（导航复用的空会话或新会话），会话打开后再请 `devlog` Remote 开始制作开发日志视频，并用用户的语言向该会话发送[模型体验](#model-experience)中引用的提示；除非备注另有要求，视频解说使用该语言；会话没有打开时不会留下视频文件夹。对话框会说明视频没有开始的原因；导航到另一个会话后对话框已经消失，这时由打开的会话中的“制作开发日志”按钮用 toast 显示一次原因。提示用项目文件夹中的绝对路径写出视频的文件夹、开发日志和片段：项目已有其他会话时，新会话可能在项目的 worktree 中工作，而 worktree 中没有这个新文件夹；绝对路径让视频的文件，包括对话框要找的渲染出的视频，都留在项目文件夹中。对话框会说明配音和音乐计入用户的 AI 用量。

用户搭配其他智能体制作游戏时，“制作开发日志”也位于代替对话的[项目视图](../ui-game-mcp/README.zh.md#the-projects-view)中每个项目的标题下方，排在“导出 / 分享”之后，是以项目标题命名的带文字按钮。其对话框提供相同的选项，没有片段的条目会说明由 agent 补录。最后一个按钮 **生成提示词** 像“下一步”一样通过 `devlog` Remote 开始制作开发日志视频，但不打开会话，而是显示给该 agent 的提示词。固定规则以用户的语言写出提示词：项目文件夹（agent 将其作为 `project` 传给 WASD Engine 的工具）、“下一步”请求的视频、使用 WASD Engine 工具名称的 `devlog-video` 技能步骤（因为该 agent 没有 WASD Engine 的技能），以及优先于这些步骤的备注。**复制提示词** 复制它，窗口拒绝写入剪贴板时则选中它。**返回** 回到选项；选项不变时再次点 **生成提示词** 会显示同一段提示词，选项改变时则开始另一段开发日志视频，使用它自己的文件夹。

在项目视图中，每个项目的方块还显示开发日志的最新片段：取最新的、链接了现存文件的条目中最后一个这样的文件。视频静音循环播放，用户要求减少动态效果时只显示第一帧；图片（例如 GIF）按原样显示。片段加载完成后才显示，因此开发日志没有片段或片段无法加载时，视图的占位图保持显示。方块出现时读取开发日志，之后每当窗口重新获得焦点或变为可见（例如其他 agent 添加了条目之后）都会再次读取。

### 开发日志视频

每段开发日志视频在 `devlog/episodes/` 中有一个以开始当天的本地日期命名的文件夹，同一天的后续视频依次加 `-2`、`-3` 等后缀。其中的 `episode.json` 记录视频的编号（比之前已渲染的开发日志视频多一）、开始时间、格式、备注，以及按开发日志顺序排列的条目和选中的片段；每个条目以日期和标题指明，前面已有同日期同标题的条目时还以它的 `occurrence` 指明。会话遵循 WASDEngine 覆盖层捆绑的 `devlog-video` 技能：阅读条目并查看每个片段；某项改动缺少合适的片段时，用 `godot_record` 把新素材录进文件夹的 `footage/`；把脚本写进 `script.md`；用 ElevenLabs 工具为每个场景配音并生成音乐，放进 `audio/`；最后用 Blender 工具的 [`edit_video`](../blender/README.zh.md) 剪成文件夹中的视频，字幕作为 `.srt` 文件放在旁边；其他 agent 按照提示词中的相同步骤操作。某个开发日志视频的文件夹中出现视频文件后，它介绍的条目就算已介绍。

`devlog/episodes/.gitignore` 让渲染出的视频（各视频文件夹中直接存放的 `.mp4` 文件）不进入 git，因为几分钟的视频可能超出 Git 托管服务对单个文件的限制；用来制作视频的解说、音乐、素材、脚本和 `episode.json` 仍留在 git 中。

### Remote 和媒体路由

`devlog` Remote 有两个方法，在 LiveShare 中都是 `owner-only`，共享也不包含这个命名空间：

| 方法 | 返回 |
|---|---|
| `project(directory)` | 项目文件夹中 `devlog/DEVLOG.md` 的条目，每条带日期、标题、序次（occurrence）、摘要、链接的视频和图片及各文件是否存在，以及介绍过它的最新已渲染开发日志视频的文件夹；还有已开始的开发日志视频及其编号、开始时间和渲染出的视频 |
| `startEpisode(directory, request)` | 对照开发日志检查请求中的条目和片段，然后创建视频文件夹及其 `episode.json`，返回文件夹、编号和介绍的条目；开发日志有条目而请求一个也没选、或备注超过 2,000 个字符时以 `devlog/request` 拒绝，条目不在开发日志中时以 `devlog/unknown-entry` 拒绝，片段不是该条目链接的或已不存在时以 `devlog/unknown-media` 拒绝 |

条目按 `devlog_add` 写入的格式读取，也兼容用户的编辑：条目是围栏代码块之外、位于 `## YYYY-MM-DD` 标题下的 `###` 标题，它的文件是旁边指向 `videos/` 和 `images/` 且不离开该文件夹的链接。同一日期下的条目可以同名，因此每条条目都有 `occurrence`：按文件中的顺序，从 1 开始数具有相同日期和标题的条目；请求以日期、标题和 `occurrence` 指明条目，第一条可以省略 `occurrence`。`GET /api/devlog.media?root=<project>&path=<file>` 按媒体类型提供开发日志中的视频或图片，可以是整个文件，也可以是 `Range` 头请求的字节范围；真实路径离开项目 `devlog/` 文件夹的文件会被拒绝。连接对它做身份验证，只提供给所有者。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

移动视频时，先为新名称创建硬链接（该名称已被其他文件占用时失败），再删除旧名称；在不支持硬链接的文件系统上，则独占地复制文件并删除原文件。旧名称无法删除时（例如另一个程序正打开着该文件），视频保留旧名称（若是硬链接，则两个名称指向同一个文件），并计为复制，因此失败的条目只删除新名称。图片总是独占地复制。写入器在开发日志文件夹及其两个文件缺失时创建它们，为每条条目读取一次 `DEVLOG.md` 以找到最后一天，放好媒体文件后再追加条目；文件不存在时则独占地创建它；只含空白的文件会整体重写。

| 文件 | 作用 |
|---|---|
| [`src/index.ts`](src/index.ts) | 配置、工具注册、系统提示词段落、媒体路由和 `devlog` Remote |
| [`src/devlog.ts`](src/devlog.ts) | 开发日志的文件夹和格式、媒体文件的名称，以及逐条写入每个项目条目的写入器 |
| [`src/tools.ts`](src/tools.ts) | 工具定义、参数和结果 |
| [`src/prompt.ts`](src/prompt.ts) | 系统提示词段落，以及 MCP provider 的描述和指南 |
| [`src/mcp.ts`](src/mcp.ts) | 面向连接的 agent 的工具 |
| [`src/episodes.ts`](src/episodes.ts) | 读取条目及其文件、开发日志视频及其介绍的条目，以及开始制作开发日志视频 |
| [`src/media.ts`](src/media.ts) | 媒体路由 |
| [`src/paths.ts`](src/paths.ts) | 路径检查：网络共享路径，以及路径在文件夹中的位置 |
| [`src/types.ts`](src/types.ts) | Remote 与浏览器部分共享的类型 |
| [`src/client/`](src/client/) | “制作开发日志”按钮和对话框、八种语言的文案、它发送或生成的提示，以及项目视图方块上开发日志的最新片段 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

这些页面介绍条目保存的录像，以及游戏项目中其他文件的去向。

- [godot](../godot/README.zh.md)——用事件或代码玩游戏并录制视频的 `godot_record`，以及录制失败时可以代替视频的、Godot 工具用 `save` 保存的截图。
- [art-references](../art-references/README.zh.md)——参考图片，项目把它们放在 `references/` 中，不进入游戏。
- [game-mcp](../game-mcp/README.zh.md)——面向这台电脑上其他 agent 的 MCP 服务器。
- [blender](../blender/README.zh.md)——`edit_video`，把开发日志视频的片段、解说和音乐剪成视频。
- [elevenlabs](../elevenlabs/README.zh.md)——开发日志视频的配音和音乐。
- [游戏工具子系统页面](../../../docs/subsystems/gamedev.zh.md)——游戏工具及其配置行。

-----

<a id="model-experience"></a>
## 模型体验

### 系统提示词

#### 模型可见内容

当 Session 拥有 `devlog_add` 时，`devlog` 段落（标题为 `# Devlog`）说明开发日志的用途；要求每项重要改动完成后、在结束本轮之前添加一条条目，并把它作为待办列表的最后一项；说明哪些改动算数（新游戏在第一次能从头玩到尾时算一条，开发过程中不写），哪些要省略；要求被派来完成任务的辅助 agent 把开发日志留给派任务的 agent；说明条目要多简短；并在用户或项目说明要求不记开发日志时跳过它。当 Session 同时拥有 `godot_record` 时，段落要求为画面上或玩法中可见的每条条目录一段 5 到 15 秒的正常游玩视频，用事件或代码录一次，不为录制往游戏里添加脚本、场景或作弊，录制失败时改用截图；没有该工具时，则要求在能截取时附上视频或截图。Web 和 Desktop profile 在拥有 Godot 工具时组成的段落如下：

##### `devlog` 段落

```markdown
# Devlog

Keep the game's devlog, from which the user makes devlogs later: devlog/DEVLOG.md in the project folder, where devlog_add puts each entry under the date it was added and files its videos and images beside it.

- After each substantive change to the game, once it works, add an entry with devlog_add: a new or changed mechanic, control, level, character, enemy, item, menu, HUD, art, animation, lighting, effect, sound, or music; a fix that players would notice; a performance gain; or a release. The parts of one feature make one entry, and separate features one entry each. A new game is one change: add one entry for it when the whole game first plays from start to end, and none while you build it. Add it before you end your turn; when you keep a todo list, make the devlog its last item.
- Leave out what a devlog would not tell: small tweaks, refactors, setup, fixes of problems you caused earlier in the same task, and attempts you undid. When another agent gave you your task, leave the devlog to that agent.
- Keep each entry short: a title of a few words that names the change, and two to six lines of details on what changed and why, with the specifics worth telling, such as how it plays, tuning values, the tools and assets used, and the problem it solved.
- Show each change that can be seen on screen or in play: once the game runs it, record 5 to 15 seconds of ordinary play with godot_record at max_width 1280, one recording for each entry, with events or code that show the change in action, such as the new jump or the boss's attack, and pass the video's path in media. Take each recording once, and add no script, scene, or cheat to the game for it: godot_record takes the code that plays the game while it records. When recording fails, pass a screenshot that a Godot tool saved with save instead. Recordings have no sound, so name the sound and music files in details.
- Skip the devlog when the user or the project's instructions say not to keep one.
```

#### Token 影响

该段落约 2,000 个字符；没有 `godot_record` 时约 1,500 个字符。

#### KV Cache 影响

该段落只在 `godot_record` 加入或离开 Session 的工具时变化，因此会留在缓存的系统提示词中。

### 工具声明

#### 模型可见内容

`devlog_add`，带 `title` 和 `details`，以及可选的 `media`。描述说明：改动完成后，工具在项目文件夹的 `devlog/DEVLOG.md` 中按当天日期为这项重要改动添加一条条目，并把展示改动的视频和图片按条目日期放进 `devlog/videos/` 和 `devlog/images/`，由条目链接。参数要求几个词的标题、两到六行不含标题的简短细节，以及位于项目文件夹内、相对于工作目录或为绝对路径的媒体路径，并说明视频会被移动、图片会被复制。连接的 agent 看到同一个工具，但 `project` 排在最前，媒体路径为绝对路径或相对于它的路径；它们还会在服务器指令中看到 provider 的那一行，并在搜索该插件时看到它的指南，即带有项目文件夹和绝对路径的 Session 段落。

#### Token 影响

该声明约 1,250 个字符的 JSON，面向连接的 agent 时约 1,400 个；provider 的那一行为 MCP 服务器的指令增加 82 个字符，它的指南约 1,950 个字符，出现在 `plugin` 为 `devlog` 的 `search_game_tools` 结果中。

#### KV Cache 影响

该声明是静态的，因此会留在缓存的工具前缀中。

### 工具结果

#### 模型可见内容

结果是 `Added "<title>" to devlog/DEVLOG.md in <project folder> under <date>.`，之后每个文件一行：它在项目中的路径；被移动或复制的文件还带有 `moved from` 或 `copied from` 及其原来的路径。失败时说明要改什么：标题或细节为空或过长、细节中有标题、细节留下了未闭合的代码块或 HTML 块、媒体文件过多、媒体文件缺失、在项目文件夹之外、不是文件、既不是视频也不是图片、项目文件夹不存在、开发日志文件夹指向项目之外，或 `DEVLOG.md` 不是文件。

#### Token 影响

结果为一行，每个文件再加一行。

#### KV Cache 影响

在对话中只追加。

### 开发日志视频提示

#### 模型可见内容

在“制作开发日志”对话框中点“下一步”，会用用户的语言向新会话发送一条用户消息。英文版写明视频的编号、格式（`<format>` 处为 `landscape video, 1920x1080, one to four minutes long` 或 `vertical video, 1080x1920, under a minute long`）、文件夹、开发日志、每个介绍的条目一行及其选中的片段或 `no clip; record one`，有备注时在空行之后附上备注；文件夹、开发日志和每个片段都用它在项目文件夹中的绝对路径写出，分隔符与项目文件夹路径中的相同。没有条目时，它请求一段 `<format> about the game as it is now, since its devlog has no entries yet`。WASDEngine 覆盖层捆绑的 `devlog-video` 技能规定了工作顺序：收集素材、脚本的结构和语气、配音和音乐、剪辑，以及要交付的内容。在项目视图中点“生成提示词”会写出另一段提示词，用户把它粘贴到其他 agent 中，WASD Engine 会话的模型都看不到它；其英文版以 `Use WASD Engine's MCP tools on the game project in <project folder>, and pass that folder as project to each tool that takes one. The paths below are inside it.` 开头，请求同样的视频但不提技能名，列出技能的六个步骤及每一步使用的工具：用带 `engine_args` `["--fixed-fps", "30"]` 的 `godot_run`、`godot_input` 和 `godot_record` 录制素材，用 `elevenlabs_voices`、`elevenlabs_speech` 和 `elevenlabs_music` 制作配音和音乐，用 `blender_edit_video` 渲染草稿和成片；有备注时以 `My notes, which win over the steps above: <notes>` 结尾。

##### 提示

```markdown
Make devlog #<number> of this game with the devlog-video skill: a <format>. Keep its files in <project folder>/<folder>, whose episode.json lists what it covers. Cover these changes from <project folder>/devlog/DEVLOG.md:
- <date> · <title> (clips: <project folder>/<path>, <project folder>/<path>)
- <date> · <title> (no clip; record one)

My notes: <notes>
```

#### Token 影响

提示约 300 个字符，每个条目约再加 80 个字符，文件夹、开发日志和每个片段各再加一次项目文件夹路径的长度，外加备注；会话加载技能时再增加约 5,300 个字符。给其他 agent 的提示词约 2,000 个字符，每个条目约再加 80 个字符，外加备注。

#### KV Cache 影响

只追加：它是新会话的第一条消息。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

这些限制界定了开发日志能提供什么；它们是本包当前的约束。

- **给连接的 agent 的只有一行**——MCP 服务器的指令必须容纳在 Claude Code 交给模型的 4,096 个字符之内，其中只有 provider 那一行请求；如何录制、哪些改动要省略，由 agent 在第一次调用之前通过 `search_game_tools` 读取指南得知。
- **按说明添加条目**——段落要求为每项重要改动添加条目，新游戏在第一次能从头玩到尾时添加一条，并为画面上可见的每项改动录制一段视频；插件无法判断改动是否重要、是否录了视频或是否记了日志，也无法判断新游戏是否已经能玩，结束时没有添加条目的一轮就不会留下条目。
- **当天的日期**——条目使用调用当天的日期，因此午夜之后记录的改动会带上第二天的日期；较早的改动要直接编辑 `DEVLOG.md` 补进开发日志。
- **一次一个进程**——写入器只为同一个 WASD Engine 进程中的条目排序；其他程序同时写入 `DEVLOG.md` 时可能与条目交错。
- **媒体文件进入版本控制**——视频和图片保留在项目的 git 仓库中，以便随所在分支一起合并，因此每个视频会让仓库增大几 MB，除非用户忽略 `devlog/videos/` 或用 Git LFS 管理它。
- **无声视频**——`godot_record` 不录制声音，因此关于声音或音乐的条目改为写出相应的文件。
- **通用的对话行**——Web UI 用通用的工具行显示这次调用；条目本身在 `devlog/DEVLOG.md` 中。
- **视频需要 Blender 工具**——开发日志视频由 `edit_video` 剪辑，因此只能在 Blender 工具可用的地方渲染；配音和音乐需要 ElevenLabs 工具和用户的 AI 用量。
- **以渲染出的文件为准**——某个开发日志视频的文件夹中出现任意视频文件后，它介绍的条目就算已介绍，因此用户删掉的视频或会话没做完留下的视频仍然算数，而不通过按钮制作的开发日志视频不会标记任何条目。
- **每段提示词一个文件夹**——项目视图中的“生成提示词”在 agent 看到提示词之前就建好开发日志视频的文件夹和 `episode.json`，因此用户从未粘贴的提示词会留下一个只有 `episode.json` 的文件夹；它不介绍任何条目，也不占用后续视频的编号，直到用户删除它。
- **worktree 中的开发日志视频**——在项目的 worktree 中工作的开发日志视频会话会把视频的文件放在项目文件夹中，也就是它的工作文件夹之外：在把文件写入限制在工作文件夹内的权限模式（例如 Workspace Write）下，它的文件工具要经用户批准才能写到那里；`godot_run` 运行的是 worktree 中的游戏副本，即 worktree 开始时那次提交的版本，`godot_record` 也只会把它的录像保存在 worktree 中，除非会话把项目文件夹作为 `project` 传入。
- **仅限所有者**——按钮、它的 Remote 和媒体路由只为 WASD Engine 窗口的所有者服务；LiveShare 的查看者看不到这个按钮。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>

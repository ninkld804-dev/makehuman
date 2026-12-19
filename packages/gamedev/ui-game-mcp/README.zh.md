---
description: "WASD Engine MCP 服务器的浏览器部分，面向需要修改「使用其他智能体设置」（桌面引导的设置步骤及其「搭配其他智能体」卡片上的标志，以及设置中的「其他智能体」分区）及其智能体标志、设置提示词、连接状态与制作游戏方式的选择（主栏右上角的切换器也能更改这一选择），修改用户搭配其他智能体制作游戏时代替对话的项目视图及填充每个项目方块的 slot，或修改窗口如何打开已连接 agent 启动游戏所在会话的维护者。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-game-mcp

[English](README.md) | 中文

## 概述

让这台电脑上的 Claude Code、Codex 或其他 agent 使用 WASD Engine 的游戏工具。桌面引导会询问用户如何制作游戏；选择「搭配其他智能体」会进入要粘贴到 agent 中的提示词。设置中的「其他智能体」会保留这些设置内容，主栏右上角的切换器也能更改这一选择。做出这一选择后，主栏以游戏项目列表代替对话，并提供「试玩」、「开始开发」和发给 agent 的提示词。已连接的 agent 启动游戏时，窗口会打开它的会话。Host 部分 [`@deepseek-ai/dsh-game-mcp`](../game-mcp/README.zh.md) 提供这些工具并生成提示词。

## 目录

- [使用此包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延后工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用此包

在桌面应用中，引导会询问 **你打算如何制作游戏？**，选择 **搭配其他智能体** 时进入 **使用其他智能体设置**；未登录用户在这之后登录 WASD Engine。之后可以在主栏右上角的 **内置智能体** 与 **你的智能体** 之间切换来更改这一选择，或打开 **设置 → 其他智能体** 更改它或查看设置内容。复制提示词并粘贴到另一个 agent 中，然后按该 agent 的要求操作，例如重启它。

### 默认组合

fork 补丁文件 [`game-tools.cordis.patch.yml`](../../bundle/web-app/wasdengine/game-tools.cordis.patch.yml) 会在每个 Web 与 Desktop profile 的 `game-mcp` 行之后插入这一行：

```yaml
- id: ui-game-mcp
  name: '@deepseek-ai/dsh-client-ui-game-mcp'
```

该行不接受配置，其 Host 部分不做任何事：这一行的存在只是为了让 Host 提供浏览器部分。浏览器部分自行挂载 `@deepseek-ai/dsh-game-mcp` 的 `gameMcp` Remote，填充 [`ui-settings-account`](../../client/ui-settings-account/README.zh.md) 引导的 `settings.account.onboarding.agents` 步骤与 `settings.account.onboarding.agent-logos` 标志行（引导随之询问用户如何制作游戏），在设置中加入 `other-agents` 分区，在 [`ui-conversation`](../../client/ui-conversation/README.zh.md) 根作用域的尾部位置加入切换器（无会话时为 `conversation.header.trailing`，有会话时为 `conversation.session.header.trailing`），在选择「搭配其他智能体」期间于主栏显示项目视图，并通过 `uiWorkspace` 打开会话。profile 补丁中带 `disabled: true` 的 `- id: ui-game-mcp` 条目会移除该步骤、标志、这一选择、该分区、切换器、项目视图以及窗口打开会话的行为，服务器仍继续运行。

### 设置内容

该步骤与该分区显示相同的设置内容：按网站顺序排列在白色方块上的 ChatGPT、Claude、Gemini、Grok、MiniMax、DeepSeek、Kimi 与 GLM 标志，设置提示词，「复制提示词」按钮，以及服务器状态：正在启动、等待 agent、已连接 agent 的名称、曾用旧令牌尝试连接而需要再次粘贴提示词的 agent、在本实例待命期间为 agent 提供服务的另一个 WASD Engine、服务器无法运行的原因，或与 Host 的连接已断开。当宿主拒绝写入剪贴板时（嵌入式浏览器就是如此），按钮会选中提示词，方便用户用键盘复制。该步骤使用引导的标题与样式类。「继续」无论是否已有 agent 连接都会完成引导：WASD Engine 的引导把它显示在页面下方一行的右侧、引导的「上一步」对面，「上一步」返回之前的选择页；只有引导传入 `next` 时，该步骤才显示自己的「继续」。

该分区在设置内容下方以两个选项显示这一选择：单独使用 WASD Engine 与搭配其他智能体。这一选择是 `ui-settings-account` 设置命名空间中引导进度的 `workflow` 字段，因此属于这次安装；保存失败时会提示，并保留已保存的选择。

同一选择也以标为 **你如何制作游戏** 的切换器显示在主栏右上角，包含 **内置智能体** 与 **你的智能体**：用户在 WASD Engine 的会话中制作游戏时，它位于对话标题栏中（无论有没有会话）；用户搭配其他智能体制作游戏时，它位于项目视图的顶部栏中。选择会在保存期间立即显示，主栏随已保存的选择切换；保存被拒绝或失败时，切换器重新显示已保存的选择，并在下方提示 5 秒。选择加载期间或 Host 不接受写入时，切换器显示已保存的选择且不接受更改。所在行宽度不超过 520px 时，或同一行中有游戏项目的按钮且宽度不超过 920px 时，切换器只显示图标，并在工具提示中给出每个选择的名称。方向键可以更改选择；通过键盘做出的选择会把焦点交给替换当前视图的那个视图中的切换器。

只有当 Peer 可以调用 `gameMcp/watch` 时，该步骤与该分区才存在；LiveShare 只把这个调用留给所有者。它们显示期间通过 `gameMcp.watch` 读取服务器视图，流中断后会重新打开：先等待 1 秒，最长等待 30 秒。`src/client/assets/` 中的每个标志文件都注明其商标所有者与来源。

<a id="the-projects-view"></a>
### 项目视图

选择「搭配其他智能体」期间，主栏以 **你的游戏** 代替对话：大标题下方以左对齐网格中的正方形方块列出 WASD Engine 知道的每个游戏项目，方块下方是标题和文件夹，再下方是按钮，按项目或其会话的最近一次更改由近到远排列，并标出窗口正在显示其会话的项目。侧栏在 **Game projects** 下把同样的游戏列为按钮，代替按文件夹展开的会话，并标出当前项目；点击会打开项目的会话，从而标出并滚动到它的方块；在窄栏中每个游戏显示为首字母。点击方块中胶囊按钮以外的位置也会打开项目。从这两处打开项目时，窗口一绘出该项目会话的右栏，右栏就会展开（最多等待 5 秒）：视图遮住了对话标题栏，而展开已收起右栏的按钮就在标题栏中，因此右栏会带着项目的「游戏」标签页和文件预览重新出现。还没有项目时，视图显示一张外观与项目卡片相同的 **新游戏** 卡片，点击后会像首次点击 **创作** 那样，通过 `workspace/game-project-request` 事件打开 [`ui-workspace`](../../client/ui-workspace/README.zh.md) 的“创建游戏项目”对话框；卡片右侧是与卡片方块等高的设置提示词（视图较窄时移到卡片下方），请用户让 agent 制作一个游戏；只要保持这一选择，侧栏底部最上方还会显示 agent 的状态：有 agent 用服务器的当前令牌调用过 WASD Engine 后（包括 Host 上次启动之前的调用），以绿色对勾显示 **已连接到** 该 agent；在此之前显示 **重新连接你的智能体**；agent 用旧令牌调用后，以警告图标显示 **重新设置** 该 agent；服务器启动中或已停止时显示相应状态。服务器不保持连接，因此“已连接”指有过使用当前令牌的调用；“已连接”与“重新连接”的对话框都会说明：在 WASD Engine 关闭时开始的 agent 会话需要新建会话，或在 Claude Code 中通过 `/mcp` 重新连接。点击后在对话框中打开设置提示词；没有 agent 连接时，对话框说明 agent 会在下一个会话中自动重新连接（令牌在重启后保持不变），否则请再次粘贴提示词；对用旧令牌调用的 agent，对话框请用户把提示词再次粘贴给它。对话仍注册在视图之下，选择改回时重新显示；右栏保留其会话，因此试玩中游戏的「游戏」标签页保持打开。

每个项目的方块承载三个 slot，视图只在显示期间于根作用域声明它们，所有者都是 `{ workspaceId, projectDir, title }`：单一 slot `game-mcp.projects.cover` 是填满正方形的画面，位于视图的占位图之上，占位图是一张带标题首字母的深色卡片，画面未覆盖方块时显示；单一 slot `game-mcp.projects.play` 是正方形中央的按钮，项目文件夹里有了游戏或无法读取时，方块才会显示它；列表 slot `game-mcp.projects.actions` 是标题下方的按钮，按 `order` 渲染。在项目下方（没有项目时在 **新游戏** 卡片和设置提示词下方），单一 slot `game-mcp.projects.areas` 承载一个与视图栏同宽的区域，所有者为 `{}`；视图以 CSS 长度 `--dsh-game-projects-inset` 给出栏的左右内边距，区域可以让内容穿过这段内边距，延伸到视图边缘。随产品提供的插件会填充它们：

| Slot | 顺序 | 条目 | 包 | 作用 |
|---|---|---|---|---|
| `game-mcp.projects.cover` | | 开发日志的最新片段 | [devlog](../devlog/README.zh.md) | 静音循环播放项目开发日志中最新的视频，或显示最新的图片（例如 GIF） |
| `game-mcp.projects.play` | | 试玩 | [godot](../godot/README.zh.md) | 显示项目的会话及其「游戏」标签页，并启动游戏 |
| `game-mcp.projects.actions` | 10 | 导出 / 分享 | [wasd-plugins](../wasd-plugins/README.zh.md) | 生成请 agent 发布并分享游戏或导出游戏的提示词 |
| `game-mcp.projects.actions` | 20 | 制作开发日志 | [devlog](../devlog/README.zh.md) | 建好开发日志视频的文件夹，并生成请 agent 制作视频的提示词 |
| `game-mcp.projects.areas` | | 游戏的每个部分都更出色 | [game-addons](../game-addons/README.zh.md#the-pages-on-each-part-of-a-game) | 把合作与多人联机、导出与分享以及游戏的每个部分显示为一行可横向滚动的幻灯片，介绍 WASD Engine 在其中做的事、向 agent 提出这些要求的提示词，以及完成这些工作的扩展、工具或方式 |

“试玩”在那里显示为带播放图标的白色 **开始游戏** 胶囊按钮，“导出 / 分享”和“制作开发日志”显示为带文字的按钮，辅助技术读出的名称都包含项目标题。

项目方块的中央随其文件夹变化。文件夹里还没有游戏、只有隐藏条目（例如新项目自带的 Git 仓库）时，只显示紫色的 **开始开发** 胶囊按钮；有了游戏后，显示 **开始游戏**，旁边是紫色的 **继续开发** 胶囊按钮；文件夹无法读取时，只显示 **开始游戏**。视图在方块显示时、每当窗口重新获得焦点或变为可见时，以及文件夹还没有游戏或无法读取期间、窗口显示时每次读取后 5 秒，通过 `gameMcp.projectState`（[game-mcp](../game-mcp/README.zh.md#create-game-projects)）读取该文件夹，因此 agent 写下游戏的第一批文件后几秒内，**开始开发** 就会换成 **开始游戏** 和 **继续开发**。读取失败时，无论是 Host 出错还是连接出错，都按无法读取的文件夹处理。

**开始开发** 打开一个对话框，为 agent 写出提示词的开头；对话框写出 agent 的名称（例如 Claude Code），不认识时称其为“你的智能体”。**快速开始** 以图片卡片提供游戏的基本设定：先选维度（2D、2.5D 或 3D），再选所选维度适合的镜头和美术风格，因此第一人称和第三人称只在 3D 中出现，等距视角只在 2.5D 中出现；换成另一个维度时，新维度也提供的镜头和风格会保留。**高级** 跳过这些选择。提示词随选择变化显示在下方：先是一行写明项目文件夹，然后是一句例如 `Create my Dungeon Crawler Demo as a 3D first-person game in a low-poly style, where the player` 的句子，在用户接着写的地方停住。文件夹变化时，对话框保持打开。**继续开发** 打开一个对话框，给出接着开发这款游戏的提示词开头：同样的一行，然后是 `Keep developing my Dungeon Crawler Demo. Look at what the game has so far and keep to its style, then`，用户在后面写上游戏接下来需要什么。每个对话框都标出用户接着写的位置，并为步骤编号：复制提示词、粘贴到 agent 中、在那里把句子写完。**复制提示词** 把提示词放到剪贴板，宿主拒绝写入时则选中它，以便用键盘复制。

提示词由固定规则根据项目和对话框中的选择以用户的语言生成，没有模型参与。每段提示词都写明项目文件夹，agent 将其作为 `project` 传给 WASD Engine 的工具。

### 已连接 agent 的游戏

已连接的 agent 启动游戏时，Host 会带着该 agent 的会话发出 `game-mcp/reveal`。每个可以读取该会话的窗口都会打开它，会话的「游戏」标签页也会为这次运行打开，与 agent 启动的任何运行一样。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部细节 — 点击展开</summary>

浏览器插件最先挂载生成的 `gameMcp` Remote 贡献，最后撤下它。在等待 `remote.gameMcp` 的作用域中，它注册自己的词典与 `game-mcp/reveal` 订阅；当 Peer 可以调用 `gameMcp/watch` 时，再通过 `ctx.slots.inject()` 把 `AgentSetupStep` 注册到 `settings.account.onboarding.agents`，把 `AgentLogoRow` 注册到 `settings.account.onboarding.agent-logos`，把 `AgentSetupSection` 注册到 `settings.section`，并以链接图标 `AgentSetupIcon` 作为其导航图标。引导只在桌面应用中声明这些 slot，因此 Web UI 只有该分区。视图流在第一个订阅者出现时打开，在最后一个订阅者离开时关闭，因此两者都未显示时不会发出任何 Remote 调用。

插件通过 `configForms` 从 `ui-settings-account` 条目读取引导进度，该分区也把选择保存到那里。`workflow` 为 `agent` 期间，插件把 `AgentProjects` 以对话的键 `conversation`、优先级 -1 注册到 `main`，排在对话自身的注册之前，并带有子 slot `game-mcp.projects.actions`、`game-mcp.projects.cover`、`game-mcp.projects.play` 与 `game-mcp.projects.areas`；把 `AgentProjectList` 以优先级 -1 注册到单一 slot `sidebar.workspaces`，排在仍保持注册的工作区浏览器之前，并通过 `uiWorkspace.openWorkspace` 打开项目；同时把 `AgentSetupLink` 以 order -10 注册到 `sidebar.footer.action`，排在侧栏底部其他行之前。选择改变时撤下这三项注册，视图的 slot 及其条目随之移除。视图通过标准 slot 属性 `useWorkspaces` 与 `useSessions` 读取工作区与会话列表，并用 `renderSlot` 渲染每个项目的 slot 和项目下方的区域。

| 文件 | 作用 |
|---|---|
| [`src/index.ts`](src/index.ts) | Loader 行的空 Host `apply` |
| [`src/client/index.ts`](src/client/index.ts) | 浏览器入口：先挂载 Remote，再挂载 UI |
| [`src/client/mount.ts`](src/client/mount.ts) | 词典、reveal 订阅与 slot 注册 |
| [`src/client/source.ts`](src/client/source.ts) | 视图流及其重新打开 |
| [`src/client/AgentSetup.tsx`](src/client/AgentSetup.tsx)、[`src/client/AgentSetup.module.css`](src/client/AgentSetup.module.css) | 智能体标志、提示词框、该步骤、这一选择与该分区 |
| [`src/client/AgentProjects.tsx`](src/client/AgentProjects.tsx)、[`src/client/AgentProjects.module.css`](src/client/AgentProjects.module.css) | 项目视图 |
| [`src/client/ProjectButtons.tsx`](src/client/ProjectButtons.tsx)、[`src/client/ProjectButtons.module.css`](src/client/ProjectButtons.module.css) | 项目方块中央的按钮，随其文件夹变化 |
| [`src/client/StartDeveloping.tsx`](src/client/StartDeveloping.tsx)、[`src/client/StartDeveloping.module.css`](src/client/StartDeveloping.module.css) | 「开始开发」的对话框及其选择 |
| [`src/client/KeepDeveloping.tsx`](src/client/KeepDeveloping.tsx)、[`src/client/KeepDeveloping.module.css`](src/client/KeepDeveloping.module.css) | 「继续开发」的对话框 |
| [`src/client/PromptFooter.tsx`](src/client/PromptFooter.tsx)、[`src/client/PromptFooter.module.css`](src/client/PromptFooter.module.css) | 两个对话框下方的提示词、步骤与「复制提示词」 |
| [`src/client/develop-prompt.ts`](src/client/develop-prompt.ts)、[`src/client/start-art.ts`](src/client/start-art.ts) | 「开始开发」的各项选择、两个对话框的提示词，以及这些选择的图片 |
| [`src/client/AgentProjectList.tsx`](src/client/AgentProjectList.tsx)、[`src/client/AgentProjectList.module.css`](src/client/AgentProjectList.module.css) | 侧栏的游戏列表 |
| [`src/client/open-game.ts`](src/client/open-game.ts) | 从方块或游戏列表打开项目，并展开其会话的右栏 |
| [`src/client/AgentSetupLink.tsx`](src/client/AgentSetupLink.tsx)、[`src/client/AgentSetupLink.module.css`](src/client/AgentSetupLink.module.css) | 侧栏底部的 agent 状态一行及其对话框 |
| [`src/client/projects.ts`](src/client/projects.ts) | 视图的 slot、项目 slot 的所有者与项目的排列顺序 |
| [`src/client/assets/`](src/client/assets/) | 智能体标志，以及 `start/` 中「开始开发」各项选择的图片 |
| [`src/client/locales.ts`](src/client/locales.ts) | 八种语言的 `gameMcp` 词典 |

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

这些页面介绍生成设置提示词的服务器、承载该步骤与这一选择的引导，以及填充项目视图的插件。

- [game-mcp](../game-mcp/README.zh.md) — 服务器、其令牌、其工具以及已连接 agent 的会话。
- [ui-settings-account](../../client/ui-settings-account/README.zh.md) — 必需的登录，以及带工作方式页、设置步骤与登录的桌面引导。
- [游戏工具子系统页面](../../../docs/subsystems/gamedev.zh.md#mcp-server-for-other-agents) — 服务器如何连接游戏工具、会话与窗口。
- [Godot 包](../godot/README.zh.md) — 显示已连接 agent 游戏的「游戏」标签页，以及「试玩」。
- [WASD Engine Plugins](../wasd-plugins/README.zh.md) — 「导出 / 分享」及其提示词。
- [Devlog 包](../devlog/README.zh.md) — 「制作开发日志」及其提示词。

-----

<a id="model-experience"></a>
## 模型体验

### 设置内容、项目视图与窗口

#### 模型可见内容

无。设置内容、项目视图与 `game-mcp/reveal` 订阅不会添加任何会话事件、提示词文本或工具；用户把提示词粘贴到另一个 agent 中，由该 agent 的 harness 决定其模型看到什么，详见 [game-mcp](../game-mcp/README.zh.md#model-experience)。

#### Token 影响

不直接产生 token。

#### KV Cache 影响

无；本包既不组装也不发送 provider 请求。

## 已知限制与延后工作

<a id="known-limitations-and-deferred-work"></a>

这些限制决定了设置内容与项目视图显示什么，以及哪些窗口会跟随已连接的 agent；它们是本包当前的约束。

- **每个窗口都会跟随** — 已连接 agent 启动游戏时，每个可以读取其会话的窗口都会打开该会话，包括用户正在另一个会话中工作的窗口。
- **按调用列出 agent** — agent 用当前令牌调用过服务器后（本次运行或更早的运行中），设置内容就会显示其名称，因此用户已从中移除该服务器的 agent 在令牌更换前仍会显示；用旧令牌调用的 agent 只按 Host 启动以来的调用显示。
- **标志不是受支持 agent 的清单** — 这些标志表示其智能体可以通过 MCP 连接的 AI 产品；任何带 MCP 客户端的 agent 都能连接，提示词只给出 Claude Code 与 Codex 的命令。
- **搭配其他智能体期间没有对话** — 选择「搭配其他智能体」期间，这次安装的任何窗口都不显示会话的对话，包括 WASD Engine 自带智能体的会话；在设置中改回选择后会重新显示。
- **列出项目而非 agent** — 项目视图列出 WASD Engine 知道的每个游戏项目，无论由哪个 agent 制作，也不说明每个项目由哪个 agent 负责。
- **方块的按钮跟随读取，而非文件变化** — 视图在项目方块显示时、窗口重新获得焦点或变为可见时，以及文件夹还没有游戏或无法读取期间、窗口显示时每 5 秒读取项目文件夹，并不监视文件夹，因此 agent 写下游戏的第一批文件后，「开始开发」最多还会显示 5 秒；窗口一直保持焦点期间删除的游戏，会一直显示「开始游戏」和「继续开发」，直到窗口重新获得焦点或变为可见。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>

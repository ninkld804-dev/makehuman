---
description: "WASD Engine 用户用来制作游戏的引擎：供维护者修改如何在桌面引导和「设置 › 通用」中选择 Godot、Unreal Engine 或两者、所选引擎何时安装、agent 获得哪个引擎的工具，或引擎的插件如何注册其安装方式。"
kind: "package-reference"
---

# @deepseek-ai/dsh-game-engines

[English](README.md) | 中文

## 概述

WASD Engine 不附带任何游戏引擎。用户在桌面引导中选择 Godot、Unreal Engine 或两者，之后可在「设置 › 通用」中更改。本插件保存这一选择，让每个所选引擎得到安装，并显示安装的进展，以及只有用户才能完成的事，例如从 Epic Games 安装 Unreal Engine，或为 WASD Engine 自己的 Unreal Engine 构建版本接受 Epic 的许可条款。每个引擎的插件注册自己的引擎如何安装，并且只在用户用它的引擎制作游戏时才向 agent（智能体）提供它的工具。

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

fork 的 patch 文件 [`game-tools.cordis.patch.yml`](../../bundle/web-app/wasdengine/game-tools.cordis.patch.yml) 把这一行插入每个 Web 与 Desktop profile：

```yaml
- id: game-engines
  name: '@deepseek-ai/dsh-game-engines'
```

窗口读取条目 `game-engines` 的设置，因此这一行要保留这个 id。Host 部分需要 `typert`，保存选择还需要 Settings 服务。

| 选项 | 默认值 | 含义 |
|---|---|---|
| `engines` | 无 | 用户用来制作游戏的引擎：`godot`、`unreal` 或 `both`；用户做出选择之前没有此项或为 `null`。插件把用户的选择写入 profile patch，正在运行的 Host 会应用对它的更改。 |

只有桌面应用会显示引导。使用其他 Host 时，用户在「设置 › 通用」中选择；在 profile patch 中写入 `engines: godot`，则无需选择，Host 启动时就会安装 Godot。

### 选择的作用

| 选择 | 会安装的引擎 | agent 获得其工具的引擎 |
|---|---|---|
| 尚未选择 | 不会自动安装任何引擎 | Godot |
| `godot` | Godot | Godot |
| `unreal` | Unreal Engine | Unreal Engine |
| `both` | 两者 | 两者 |

所选引擎缺失或上次安装失败时，会在其插件注册它时（即 Host 每次启动时）以及每次选择改变时安装，用户在此期间可以继续操作。关闭某个引擎会撤回它的工具，但既不会停止正在进行的安装，也不会删除引擎的文件，因此再次打开它不需要重新下载。

安装具体做什么由引擎的插件决定：[`godot`](../godot/README.zh.md) 下载 Godot 运行时；[`unreal`](../unreal/README.zh.md) 查找用户安装的 Unreal Engine，以及 Xcode 或 Visual Studio，并为该引擎编译 WASD Engine 的插件；在没有它们的 Mac 上，则在用户接受 Epic 的许可条款后下载 WASD Engine 自己的 Unreal Engine 构建版本。

<a id="the-introductions-step"></a>
### 引导中的一步

本包填充 slot `settings.account.onboarding.engines`，[桌面引导](../../client/ui-settings-account/README.zh.md#desktop-onboarding)把它显示为 `engines` 步骤。页面为每个引擎显示一张卡片，Godot 在前，卡片上有该引擎适合做什么、它的状态和一个复选框。选中一个引擎会立即保存选择并开始安装；再次点击则把它从选择中去掉。选中引擎后出现“继续”，它不等待安装完成。没有选中任何引擎时，Host 保留上次保存的选择。

Unreal Engine 卡片显示 Epic 的黑色 Unreal Engine 图标，即 Epic [Brand Hub](https://brand.epicgames.com) 上的文件，只按比例缩小，放在与 Godot 标志相同的浅色底块上。Epic 把该标志授权给签署其 Unreal Engine 商标许可协议（Trademark License Agreement）的许可方，并且只允许在逐字附上其商标声明时使用，因此只要这张卡片显示，页面就在“返回”和“继续”那一行下方显示该声明，所有语言都保留 Epic 的英文原文。

不能在这台电脑上运行的引擎没有复选框，并会说明这一点。在任何引擎都不能运行的电脑上，不选择也会显示“继续”。窗口无法从 Host 读取引擎时也会显示；页面会说明这一点，并在能够读取后显示引擎。

### 设置中的一行

「设置 › 通用」显示**游戏引擎**，列出每个引擎的状态和一个开关。最后一个打开的引擎保持打开：它的开关被禁用，悬停文字说明原因。不能在这台电脑上运行的引擎可以关闭，但不能打开。只有所有者能看到这一行，因此 LiveShare 查看者看不到；没有插件提供引擎时，这一行不显示任何内容。

<a id="what-a-state-shows"></a>
### 各状态显示的内容

| 状态 | 卡片与设置行显示 | 用户可以 |
|---|---|---|
| `missing` | 选择该引擎后会安装它 | — |
| `missing`，需要 `engine` | 应安装哪个版本的 Unreal Engine | 打开 Epic Games 的[下载页面](https://www.unrealengine.com/download) |
| `missing`，需要 `xcode` | 安装 Xcode 并打开一次 | 打开 App Store 中的 Xcode 页面 |
| `missing`，需要 `visualStudio` | 安装或更新 Visual Studio，以及需要它的哪些部分 | 打开 Visual Studio 的[下载页面](https://visualstudio.microsoft.com/downloads/) |
| `missing`，需要 `agreement` | WASD Engine 会安装它自己的引擎构建版本，这是独立于 Epic Games 维护的分支；已知时写明下载多少；以及许可条款也适用于用户的游戏 | 阅读 `terms` 链接的许可条款，并点击**接受并安装**，它以许可条款的版本调用 `gameEngines/acceptTerms` |
| `installing` | 安装正在做什么；下载大小已知时还有百分比和进度条 | — |
| `ready` | 已安装的版本；对带有 `terms` 的引擎，还写明它是 WASD Engine 自己的构建版本，一个独立于 Epic Games 维护的分支 | 阅读许可条款 |
| `failed` | 安装停止的原因 | 重试 |
| `unsupported` | 该引擎暂不支持这台电脑 | — |

除许可条款的链接外，链接和按钮只对所选引擎显示。

### 从未询问过的引导

如果引导在加入这一步之前就已结束，或因用户已配置 API Key 而从未显示，该安装就没有选择。它的游戏都是 Godot 游戏，因此窗口读到两个条目的设置后会把 Godot 保存为它的选择，Godot 随即安装，不再询问。用户同时做出的选择会保留：窗口的写入带有它所读设置的修订号，用户的选择保存后，Host 会拒绝这次写入。

### 注册引擎

引擎的插件以下列成员调用 `ctx.gameEngines.provide()`，并通过返回的函数撤销注册；为同一引擎注册第二个提供方会抛出错误。

| 成员 | 含义 |
|---|---|
| `id` | `godot` 或 `unreal` |
| `view(signal)` | 该引擎现在的可用程度，类型为 `GameEngineView`；reject 时该引擎显示为 `failed`，并附上错误消息 |
| `install(signal)` | 安装 WASD Engine 自己能安装的内容，或加入正在进行的安装，并在其结束后返回视图；失败时返回 `failed` 视图而不是 reject，`signal` 只结束等待，不结束安装 |
| `accept(version, signal)` | 可选：记录用户接受了视图的 `terms` 所指版本的许可条款，像 `install` 那样安装，其他版本则 reject |
| `watch(listener)` | 视图每次改变后调用 `listener`，直到调用返回的函数 |

插件在启动时以及每次 `game-engines/changed` 事件时，通过 `ctx.gameEngines.offers(id)` 查询 agent 是否获得该引擎的工具。`ctx.gameEngines.chosen()` 返回用户选择的引擎，做出选择之前返回 `undefined`。

### Remote

| Remote | 行为 |
|---|---|
| `gameEngines/follow` | 以流的形式发送选择和每个引擎的视图：先发送当前的，之后每次改变时再发送 |
| `gameEngines/choose` | 把一个或两个引擎保存为选择。空的选择以 `gateway/bad-request` 拒绝；Host 没有 Settings 服务，或插件没有 profile 条目时，以 `game-engines/settings-unavailable` 失败 |
| `gameEngines/installEngine` | 安装一个引擎，或加入它正在进行的安装，并在其结束后返回它的视图。没有插件提供的引擎以 `gateway/bad-request` 拒绝 |
| `gameEngines/acceptTerms` | 记录用户接受了一个由 WASD Engine 自己安装的引擎的许可条款，然后像 `installEngine` 那样安装它。没有许可条款可接受的引擎，以及不是当前版本的许可条款，以 `gateway/bad-request` 拒绝；LiveShare 观看者不能调用它 |

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

选择保存在 `engines` 中，它是该行配置的 volatile 字段。`choose` 通过 Settings 服务写入它，随后 Loader 在正在运行的插件中更新它，插件便通知它的跟随者、发出 `game-engines/changed`，并安装缺失的所选引擎。在 profile patch 中手工更改时过程相同。插件停止时，它的跟随流和它对安装的等待随之结束；安装本身属于引擎的插件。

浏览器部分挂载 `gameEngines` Remote，并在 Peer 可以调用 `gameEngines/follow` 期间注册引导步骤和设置行。两者读取同一个 model，它只在其中之一显示时才跟随 Host。用户的选择立即显示，并按先后顺序保存；在 Host 的视图包含该选择之前，model 一直显示它；Host 拒绝时，model 恢复显示 Host 的选择，并给出一条消息。

| 文件 | 作用 |
|---|---|
| [`src/index.ts`](src/index.ts) | 选择、已注册的引擎、所选引擎的安装，以及各个 Remote |
| [`src/types.ts`](src/types.ts) | 选择、引擎状态、安装进度与许可条款的传输类型 |
| [`src/client/mount.ts`](src/client/mount.ts) | 挂载 Remote、注册引导步骤与设置行，以及为从未询问过的引导选择 Godot |
| [`src/client/model.ts`](src/client/model.ts) | 跟随流、用户的选择及其保存 |
| [`src/client/EnginesStep.tsx`](src/client/EnginesStep.tsx) | 引导中的页面 |
| [`src/client/EnginesRow.tsx`](src/client/EnginesRow.tsx) | 「设置 › 通用」中的行 |
| [`src/client/EngineStatus.tsx`](src/client/EngineStatus.tsx) | 引擎的状态、链接、重试，以及对其许可条款的接受 |
| [`src/client/locales.ts`](src/client/locales.ts) | 八种语言的 `gameEngines` 词典 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

以下页面介绍这一步所在的引导，以及每个引擎安装和提供的内容。

- [ui-settings-account](../../client/ui-settings-account/README.zh.md#desktop-onboarding)——桌面引导、其他步骤及其 slot。
- [godot](../godot/README.zh.md)——Godot 运行时及其下载，以及 Godot 工具。
- [unreal](../unreal/README.zh.md)——Unreal Engine 的安装，以及 Unreal 工具。
- [游戏工具子系统页面](../../../docs/subsystems/gamedev.zh.md)——各游戏工具如何配合。

-----

<a id="model-experience"></a>
## 模型体验

间接影响：引擎的插件 [`godot`](../godot/README.zh.md#model-experience) 与 [`unreal`](../unreal/README.zh.md#model-experience) 只在用户用其引擎制作游戏时，才向 agent 提供它们的工具和系统提示词部分。

#### KV Cache 影响

更改选择会增加或移除某个引擎的工具声明和系统提示词部分，因此正在进行的对话从下一个步骤起失去已缓存的前缀；再次保存同一选择以及安装的进展不会改变请求中的任何内容。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

这些限制说明用户可以选择哪些引擎，以及哪些事仍由用户完成；它们是当前包约束。

- **两个引擎**：本包只认识 Godot 与 Unreal Engine；加入其他引擎时，需要在 `GameEngineId` 中加入它的 id，在 `src/index.ts` 与 `src/client/model.ts` 的顺序中加入它的位置，在 `EnginesStep.tsx` 中加入图标，并在每个词典中加入文案。
- **Unreal Engine 需要 `godot` 行**：它的插件通过该行的服务运行游戏，因此禁用该行的 profile 两个引擎都没有。
- **选择之前不检查可用空间**：卡片写明 Unreal Engine 需要的空间；WASD Engine 自己的构建版本只在安装时才与磁盘的可用空间比较。
- **文件会保留**：关闭引擎不会删除它的任何文件：Godot 运行时留在 WASD Engine 的数据文件夹中；WASD Engine 自己的 Unreal Engine 构建版本也是如此；用户自己的 Unreal Engine 由用户以安装它的方式删除，即使用 Epic Games 的启动器。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

窗口为每个 Remote 命名空间提供一个服务对象，该对象有自己的成员，其中包括 `install`；窗口会拒绝挂载同名的方法，使整个插件在窗口中停止。因此该方法名为 `installEngine`。

</details>

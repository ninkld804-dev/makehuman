---
description: "游戏项目的版本历史与账户备份：在每次智能体回合前后及回合之间保存版本，在“历史”标签页中恢复与撤销，并通过已登录的 WASD Engine 账户备份与同步，使游戏能在另一台电脑上继续。"
kind: "package-reference"
---

# @deepseek-ai/dsh-project-history

[English](README.md) | 中文

## 概述

撤销智能体对游戏所做的改动，并在另一台电脑上继续这款游戏。本插件在每次智能体回合开始和结束时，以及回合之间每隔几分钟，把游戏项目的文件保存为一个版本，存放在项目之外的独立 Git 版本库中。“历史”标签页可恢复某个版本或其中部分文件，也可撤销一个回合。登录账户期间，本机的每个游戏项目都会备份到该账户，另一台电脑保存的较新版本会替换本机的文件。对话只保留在产生它们的电脑上。

## 目录

- [使用此包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用此包

WASD Engine 的游戏工具在桌面应用和 `dsh web` 中挂载本插件；之后，游戏项目会出现“历史”标签页和“历史”按钮。

### 挂载插件

[game-tools.cordis.patch.yml](../../bundle/web-app/wasdengine/game-tools.cordis.patch.yml) 中的这一行把版本库放在 harness 主目录中：

```yaml
- id: project-history
  name: '@deepseek-ai/dsh-project-history'
  config:
    dataRoot: !!js dshHomePath('project-history')
```

该服务需要 `typert`。它在用到时读取可选的 `agents`、`workingDirectory`、`workspaceRegistry` 和 `deepseekAccount` 服务：没有账户服务时，不会备份任何内容；没有 Workspace 注册表时，对所有项目的同步不涵盖任何 Workspace 文件夹，下载的游戏也没有可打开的 Workspace。浏览器一侧 `@deepseek-ai/dsh-project-history/client` 是客户端模块（`dsh.client`），Web 应用会随插件一起加载它。

### 配置插件

| 字段 | 默认值 | 含义 |
|---|---|---|
| `dataRoot` | 必填 | 存放版本库、本机 id、临时 pack 文件以及列出 Workspace 文件夹中文件的临时版本库的绝对目录 |
| `excludes` | Godot 的 `.godot/`、`.import/` 与 `android/`，除 `project.json`、`game.json`、`addons.json`、`addon-settings.json`、`credits.json` 和 `music.json` 以外的 `.wasdengine/`，系统文件，`node_modules/`，Python 缓存，`.venv/`，以及 `*.tmp` | 除项目自身和用户的[忽略规则](#versions)外，不纳入版本的内容的 Git 排除模式 |
| `secretExcludes` | 除 `.env.example` 以外的 `.env` 与 `.env.*`，`*.keystore`、`*.jks`、`*.p12`、`*.pfx`、`*.p8`、`*.pem`、`*.key`、`id_rsa`、`id_ecdsa` 和 `id_ed25519` | 排在 `excludes` 之后的 Git 排除模式，匹配通常存放机密的文件，备份会把这些文件发送到账户；即使较早的版本包含这样的文件，[之后的版本](#versions)也不再包含它 |
| `maxFileBytes` | `104,857,600`（100 MiB） | 尚未进入任何版本的文件可占的字节数；更大的文件在变小之前不纳入版本 |
| `maxProjectFiles` | `50,000` | 保存首个版本时项目可含的文件数；更大的项目不保存版本 |
| `maxProjectBytes` | `21,474,836,480`（20 GiB） | 保存首个版本时项目可占的字节数 |
| `minFreeBytes` | `5,368,709,120`（5 GiB） | 保存项目的首个版本、写入备份的 pack、压缩版本库之后，版本库所在磁盘至少保留的可用空间；在磁盘有足够空间容纳这些写入并额外保留这么多空间之前，它们会等待 |
| `recountMs` | `900,000` | 一次清点发现项目的文件过多或过大、或超出磁盘可用空间之后，到再次清点其文件的时长；每次打开项目时都会读取可用空间 |
| `snapshotIntervalMs` | `300,000` | 保存回合之间改动的版本之间的间隔 |
| `activeMs` | `1,800,000` | 项目最近一次回合、版本、在应用中被查看或连接的智能体调用游戏工具之后，仍算作使用中的时长 |
| `holdMs` | `300,000` | 项目最近一次回合、版本、被查看或连接的智能体调用游戏工具之后，本机继续占用它的时长 |
| `turnSyncWaitMs` | `15,000` | 回合的第一个工具等待另一台电脑的较新版本替换文件的时长 |
| `turnStartWaitMs` | `60,000` | 回合的第一个工具等待开始该回合的版本的时长；超过之后，回合在没有该版本的情况下运行，且无法撤销 |
| `keepAllDays` | `14` | 保留全部版本的天数 |
| `keepHourlyDays` | `60` | 保留每小时最新版本的天数；更早的版本只保留每天最新的一个 |
| `gitPath` | 未设置 | 版本库使用的 Git 的绝对路径，替代随附的 Git 或电脑自身的 Git |
| `gitRetryMs` | `60,000` | 一次未找到 Git 的查找之后到下一次查找的时长，以便找到期间安装的 Git |
| `gitTimeoutMs` | `3,600,000` | 单条 Git 命令可运行的时长 |
| `gitOutputMaxBytes` | `268,435,456`（256 MiB） | 单条 Git 命令可返回的输出字节数 |
| `gitBigFileBytes` | `16,777,216`（16 MiB） | Git 从这个字节数起把文件整体直接写入 pack，从不做增量压缩（`core.bigFileThreshold`），使大型项目的版本和 pack 在几秒而不是几分钟内保存完毕 |
| `syncStartDelayMs` | `10,000` | 插件启动后到首次同步所有项目的时长 |
| `syncIntervalMs` | `120,000` | 两次同步所有项目之间的间隔 |
| `syncAfterTurnMs` | `2,000` | 新版本保存后到其项目同步的时长 |
| `requestTimeoutMs` | `30,000` | 对 WASD Engine 网站的单次请求可用的时长 |
| `closeWaitMs` | `2,000` | 关闭应用时等待已结束回合的版本保存完毕的最长时间；所有插件完成关闭的时间合计在桌面应用中为 9 秒，在其他情况下为 5 秒 |
| `downloadVersions` | `500` | 下载时带入“历史”的账户最新版本的最大数量 |
| `noteMaxFiles` | `30` | 一条给智能体的说明最多列出的文件数；其余只计数 |
| `noteWaitMs` | `5,000` | 改动了文件的恢复、撤销或同步等待项目的智能体收到[说明](#model-experience)的最长时间；目录查找耗时更长的智能体（例如位于没有响应的网络驱动器上）会稍后收到说明 |
| `handoffPrompts` | `10` | 告知下载项目中第一个对话的提示的最大数量 |
| `pageSize` | `50` | “历史”一页最多包含的版本数 |

时间单位为毫秒，所有数值都是整数。`snapshotIntervalMs`、`activeMs`、`holdMs`、`turnStartWaitMs`、`gitRetryMs`、`gitTimeoutMs`、`syncIntervalMs` 和 `requestTimeoutMs` 至少为 `1,000`，`gitOutputMaxBytes` 至少为 1 MiB，其他数量与大小字段至少为 1。

### 哪些目录保存版本

一个目录在以下情况下保存版本：它是 Godot 项目（含 `project.godot`），含有身份文件 `.wasdengine/project.json`，或是“创建游戏项目”对话框刚建好的空项目目录，但游戏的[只读副本](#read-only-copies)除外。主目录、驱动器根目录、主目录下的直接子目录（如“文稿”）以及项目 `.agents/worktrees` 中的目录都不算。只有顶层 Session 保存版本：子智能体在其父级的回合之内工作。Session 的目录是它的工作目录，否则是其 Workspace 的目录。

插件首次打开一个游戏项目时会写入身份文件：项目的 id，以及当时已登录账户的指纹。该文件是项目文件之一，因此 id 会随版本、用户自己的 Git 仓库以及目录副本一起流转。原目录仍在时，它的副本会得到自己的 id，并写入副本的身份文件；在 Git 工作区中（例如用户仓库的第二个克隆或 worktree），身份文件属于该仓库，因此保持不变，由副本的版本库记录它复制的是哪个项目。原目录已不在时，该目录接管原来的版本库；只改了字母大小写的目录同样如此。身份文件已不在的目录（用户自己的 Git 或清理操作可能造成这种情况）只要仍含有上次为它服务的版本库最新版本中抽样文件的至少一半，就沿用该版本库的 id；在已删除游戏的目录中新建的游戏会得到自己的 id。保存首个版本时含有超过 `maxProjectFiles` 个文件或 `maxProjectBytes` 字节的项目不保存版本，“历史”标签页会说明它过大；`recountMs` 之后会再次清点其文件。

<a id="versions"></a>
### 版本

项目的版本库是位于 `<dataRoot>/stores/<project id>/` 的 Git 目录，绝不在项目之内，并有自己的索引和配置，因此用户自己的 Git 仓库、钩子、过滤器、属性和换行设置都不会改变版本中的字节，版本也不会改变用户的仓库。一个版本包含项目的所有文件，被 `excludes`、`secretExcludes`、项目的 `.gitignore` 文件、用户的忽略规则和 `maxFileBytes` 排除的除外。由于备份会把版本发送到账户，`secretExcludes` 不纳入通常存放机密的文件，“历史”标签页会在版本下方说明这一点；项目 `.gitignore` 中的 `!` 模式可以把这样的文件重新纳入，因为项目的模式优先于这两个字段的模式。这些规则和大小限制只排除尚无版本包含的文件；版本已包含的文件会留在之后的版本中，因为 Git 会继续保存它跟踪的文件。只有 `secretExcludes` 排除的文件在某个版本包含它们之后（较早发布的 WASD Engine 会保存它们）也会从后续版本中移除：它们仍留在磁盘上，下一个版本不会把它们列为已删除，也不会仅为移除它们而保存版本。用户的忽略规则是以项目目录为工作区的仓库的 `.git/info/exclude`，以及用户的全局忽略文件：用户全局 Git 配置中的 `core.excludesFile`，未设置时为 `$XDG_CONFIG_HOME/git/ignore` 或 `~/.config/git/ignore`。嵌套的 Git 仓库（例如克隆到项目中的附加组件（add-on））按其文件保存，不含其 `.git` 目录：

| 类型 | 保存时机 |
|---|---|
| `turn-start` | 顶层智能体回合开始时；回合的第一个工具在这个版本保存后运行，或在 `turnStartWaitMs` 之后、没有恢复操作正在写入文件时不等它而运行 |
| `turn` | 回合结束时，以开始该回合的提示的第一行作为标签 |
| `timer` | 项目使用中且没有回合运行时每隔 `snapshotIntervalMs` 保存；每次运行中项目首次同步时，如果文件自最新版本以来有改动也会保存；以及在恢复、撤销或同步改动文件之前保存 |
| `restore`、`undo`、`sync` | 恢复、撤销或另一台电脑的版本改动了文件之后 |

只有文件与最新版本不同时才会保存版本；例外是，回合进行期间如果保存过其他版本（例如另一个 Session 的回合保存的版本），该回合仍会得到自己的 `turn` 版本。每天一次，项目保留最近 `keepAllDays` 天内的全部版本、`keepHourlyDays` 天内每小时最新的版本，以及更早时期每天最新的版本，另外保留与账户同步所需的版本。这一步删除了版本时，Git 会压缩版本库：它先重新写入版本库的文件，再删除旧文件，因此压缩会等到磁盘有足够空间容纳版本库的文件并额外保留 `minFreeBytes` 时才进行，必要时等到应用之后的运行；被关闭应用打断的压缩会在下次运行时重新开始。磁盘没有足够空间容纳项目的首个版本并额外保留 `minFreeBytes` 时，项目在有空间之前不保存版本：其文件夹报告 `no-space`。

### 恢复与撤销

右侧边栏的“历史”标签页按时间从新到旧、按天分组列出 Session 所在项目的版本，并显示每个版本由什么保存、保存时间、保存它的电脑、改动了多少文件，以及账户是否持有它。展开一个版本可列出它改动的文件。“恢复”可还原整个版本或其中某个文件，“撤销回合”可撤回一个智能体回合的改动，同时保留能与之合并的后续改动；两者都会先把当前文件保存为一个版本，并在运行前请用户确认。项目中有回合运行时两者都不会运行（`projectHistory/busy`），与后续改动无法合并的撤销不会做任何改动（`projectHistory/conflict`）。一个回合的版本也包含同时运行的其他 Session 回合的改动，因此撤销该回合时，凡是这类回合改动过、而撤销又要改动的文件，都按冲突处理。文件改动后，项目的智能体会收到一条列出这些文件的说明（见[模型体验](#model-experience)）；恢复和撤销在智能体收到说明后才结束，因此用户的下一条提示会与说明一起到达模型。

恢复、撤销和另一台电脑的版本会覆盖项目的文件，但绝不覆盖任何版本都没有的文件或目录：位于写入位置上的这类文件或目录（例如因大小而未纳入版本的文件）会先移入新目录 `.wasdengine/kept/<time>/`；版本不包含该目录，其 `.gitignore` 也使它不进入用户的仓库；“历史”标签页和给智能体的说明会指出该目录。在文件名不区分字母大小写或 Unicode 形式的文件系统上，只改动文件名中这两者的恢复会让文件以版本中的名称保留。恢复整个版本时，`secretExcludes` 排除的文件保持目录中的现状，版本包含的这类文件只有在目录中缺少时才会写入；单独恢复这样的文件会写入它，撤销则不会改动它。恢复不会改动项目的身份文件，因此以其他身份保存的版本绝不会把那个身份带回来。

### 备份与其他电脑

备份没有设置项：登录账户期间，本机的每个游戏项目都会备份到该账户，既不会先询问用户，也无法为账户或单个游戏关闭备份。每隔 `syncIntervalMs`，对所有项目的同步会涵盖本机保存版本的项目、本次运行中打开过的项目，以及（在已登录账户时）应用各 Workspace 的文件夹，因此尚未保存版本的游戏（例如插件开始保存版本之前最后一次制作的游戏）也会保存第一个版本并完成备份。没有身份文件、也不含任何会保存到版本中的文件的 Workspace 文件夹（例如空文件夹，或只含被 `excludes` 排除的内容的文件夹）不会被写入任何内容：Git 通过临时版本库列出其中的文件，绝不在该文件夹中写入；等它含有这样的文件，或被 Session 或“历史”打开后，才会获得身份文件。每次运行中项目的首次同步还会保存自最新版本以来改动的文件，即应用关闭期间或在其他程序中完成的工作。每次同步会把本机保存而账户缺少的版本作为一个 pack 上传；本机的最新版本如果账户没有，无论由哪台电脑保存，也一并上传；pack 不包含本机已知账户持有的版本中的文件。包含 `secretExcludes` 所排除文件的版本（由较早的发布版本保存）绝不上传，在它之前保存的版本也不上传：游戏的文件会以不含该文件的新版本上传。pack 在上传前写在项目版本库旁边，因此当磁盘没有足够空间容纳 pack 的文件并额外保留 `minFreeBytes` 时，同步以 `no-space` 失败，版本留在本机等待上传。网站因账户存储空间已满或 pack 过大而拒绝的 pack 会被删除，同步报告 `storage-full` 或 `refused`，在账户除其全部 pack（包括尚未完成上传的 pack）之外还有空间容纳该 pack 的字节数、或待上传的文件所占字节数变少之前，不再写入新的 pack。随后每次同步会把本机与账户上次一致的版本与两边各自的最新版本进行比较：

| 情况 | 结果 |
|---|---|
| 只有本机改动 | 在本机占用项目期间，本机的最新版本成为账户的最新版本 |
| 只有账户改动 | 没有回合运行时，先把当前文件保存为一个版本，再用账户的最新版本替换文件 |
| 两边都改动 | 由用户选择：保留本机的版本、使用账户的版本，或在两者有共同的较早版本时合并；有冲突的合并不做任何改动 |

一个项目同一时间只由一台电脑占用，因此两台电脑不会同时产生最新版本。回合、连接的智能体调用游戏工具或在应用中查看会把本机的占用延长 `holdMs`，占用失效几分钟后，账户才允许另一台电脑接手项目。用户自己的提示会从占用项目的电脑接手该项目；其他回合（例如定时回合）照常运行但不接手，它们的版本作为历史上传，不会成为最新版本。“历史”标签页备份卡片中的“在此继续”会明确接手项目；消息框上方的横幅会提示项目正在另一台电脑上打开。回合的第一个工具运行前，插件最多等待 `turnSyncWaitMs`，让账户中的较新版本替换文件，这只在本机没有自己的改动时发生；这次追赶不打包也不上传任何内容，并且一旦项目的 pack 开始写入或发送（这可能耗时很久）就不再等待。

账户备份游戏时，“创建游戏项目”对话框会提供“继续游戏”：它按从新到旧列出账户的游戏，以及每个游戏的最新版本和保存它的电脑。“下载”会把本机没有的游戏放进游戏目录下的新目录并作为 Workspace 打开，其中的第一个对话会收到一条交接说明；“打开”显示本机已有的游戏；“恢复”会把已删除的游戏从账户的回收站中取回。“删除备份”把游戏移入账户的回收站，账户会在回收站保留期结束后将其永久删除，本机保留自己的副本与版本；在用户恢复它，或在账户永久删除后重新备份它之前，该游戏不会上传任何内容。由另一个账户备份的游戏不会进入本账户的备份，直到用户以新 id 把它作为本账户的游戏备份。对话不会同步：每台电脑保留自己的对话。

<a id="read-only-copies"></a>
### 只读副本

在 Desktop 应用中，链接 `wasdengine://playtest/<project id>` 请求打开某个游戏项目的只读副本，也可以是其他账号备份的项目；哪些项目可由某个账号复制由网站决定，其他项目网站一律答复为不存在。应用先弹出对话框询问，随后把项目的当前版本下载到游戏目录下的新目录，并将其作为 Workspace 打开。副本的 `.wasdengine/` 目录只含标记 `copy.json`，取代身份文件和指向已发布游戏的链接，因此副本不保存版本、不属于任何账号、从不备份，也无法替换已发布的游戏；历史标签页会说明这一点。副本的文件均为只读，Godot 的导入设置（`*.import`）以及游戏的 `project.godot` 和 `export_presets.cfg` 除外，Godot 和导出工具会重写这些文件；其目录保持可写，因此 Godot、构建和智能体可以添加文件。用于填充该目录的临时版本库随后会被删除，网站上的项目不会有任何改动。

### `projectHistory` Remote

浏览器一侧通过 `projectHistory` Remote 读取和更改所有内容；它的方法在 LiveShare 中都是 `owner-only`，共享也不包含该命名空间。每个方法都会因其 `AbortSignal` 提前结束；除 `status` 外，所有接受目录的方法在目录不保存版本时以 `not-a-project` 失败，在没有可运行的 Git 时以 `git-missing` 失败：

| 方法 | 返回或执行 | 其他失败代码 |
|---|---|---|
| `status(directory)` | 目录是否保存版本，以及它与账户的状态对比 | — |
| `versions(directory, before)` | `before` 之前保存的一页版本，从新到旧 | — |
| `changes(directory, version)` | 某个版本改动的文件 | `unknown-version` |
| `restore(directory, version, paths)` | 恢复一个版本，或 `paths` 中的文件 | `unknown-version`、`busy` |
| `undoTurn(directory, version)` | 撤销某个 `turn` 版本所结束的回合 | `unknown-version`、`busy`、`conflict` |
| `backupSettings()` | 账户的备份存储空间 | `account` |
| `backUpAgain(directory)` | 把账户已永久删除其备份的游戏重新备份为新的备份 | — |
| `syncNow(directory)` | 立即同步该游戏 | — |
| `takeOver(directory)` | 从占用游戏的电脑接手它，然后同步 | `signed-out`、`account` |
| `resolve(directory, choice)` | 处理在两台电脑上都有改动的游戏 | `busy`、`no-base`、`conflict`、`signed-out`、`account` |
| `backUpAsMine(directory)` | 以新 id 备份另一个账户的游戏 | `busy`、`signed-out` |
| `deleteBackup(projectId)`、`restoreBackup(projectId)` | 把游戏移入账户的回收站或移回 | `not-found`、`signed-out`、`account` |
| `accountProjects()` | 账户的游戏，以及每个游戏在本机上的位置 | `account` |
| `download(projectId, parent)` | 把游戏下载到 `parent` 下的新目录并注册其 Workspace | `not-found`、`exists`、`no-space`、`signed-out`、`account` |
| `downloadCopy(projectId, parent)` | 把游戏的[只读副本](#read-only-copies)下载到 `parent` 下的新目录并注册其 Workspace | `not-found`、`no-space`、`signed-out`、`account` |

每个代码的完整形式为 `projectHistory/<code>`。方法未抛出的同步失败会显示在游戏的状态中；`account` 带有网站的状态码、错误代码及其消息。

### Git

版本库依次使用 `gitPath` 指定的 Git、桌面应用随附的 Git，以及 `PATH` 上 2.26 或更高版本的 Git，由 [`@deepseek-ai/dsh-git-runtime`](../git-runtime/README.zh.md) 查找；电脑上都没有时，目录报告 `git-missing`，不保存版本。每条命令都使用版本库自己的 Git 目录和索引运行，不读取系统或全局配置（`GIT_CONFIG_NOSYSTEM`、`GIT_CONFIG_GLOBAL`），不弹出提示，使用 C 语言环境，最多运行 `gitTimeoutMs`，并像 Git 在 32 位平台上那样把 pack 文件以每次 32 MiB、同时最多 256 MiB 的方式映射到内存，因此打包数 GB 的版本库时 Git 占用的内存也只有这么多；只有查找用户全局忽略文件时才读取用户的配置。未找到 Git 时，插件在 `gitRetryMs` 之后再需要 Git 时会重新查找，因此安装 Git 后“历史”即可开始工作。桌面应用为更新而重启时会等待插件的工作完成：插件在 `game-mcp/activity` 中的条目 `project-history` 在它保存版本、恢复、同步或下载期间为忙碌状态。关闭应用（用户自己为更新而重启时也是如此）则会[结束这些工作](#understand-the-implementation)。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

每个版本都是一个没有父提交、包含整个项目的提交，因此删除一个版本恰好释放其他版本都不包含的文件。`refs/wasd/versions/<id>` 列出各版本，`refs/wasd/latest` 指向最新版本，每个提交的消息以 `WASD-*` trailer 记录其标签和元数据。恢复另一台电脑的版本时会先写入 `applying.json`，记下目标版本和恢复前的最新版本。失败的恢复会放回该最新版本的文件并删除 `applying.json`；被崩溃打断的恢复会在版本库再次打开时完成，除非文件在此期间以其他方式改动过，这些改动由先保存的版本保留。pack 链接的有效期为一小时，因此下载在 45 分钟后会重新请求链接，存储拒绝某个链接时也会重新请求一次；下载会记录读过的每个 pack，因此中断后重试的下载或同步只读取尚未读过的 pack。每个版本库把同步记录保存在 `sync.json` 中。pack 的文件 `upload.pack` 及其在记录中的条目会一直保留，直到账户记下它的各个版本，因此被错误或应用关闭打断的同步会继续使用同一个 pack，只发送账户缺少的部分，大 pack 按分段发送；账户已记录的版本不会再次记录。网站因账户存储空间已满、或在请求上传时因 pack 过大而拒绝的 pack 会失去其文件和记录中的条目，记录改为保存这次拒绝：pack 的字节数，以及（对于过大的情况）其对象压缩前的字节数，下一个 pack 的这一字节数必须低于它。如果 pack 的链接已经发送过其他分段，存储却拒绝某个分段（例如上传时间超过了链接的有效期），同步会向网站索取存储所缺分段的新链接并继续上传；存储拒绝一个分段也没发送过的链接时，同步失败。存储会拒绝带有链接未签名的 `Content-MD5` 或 `x-amz-` 标头的上传，因此请求只带网站为其链接指明的标头；应答中的 ETag 与所发字节的 MD5 不同时，会重新发送该请求，最多两次。存储会对一次发送的 pack 检查 SHA-256，而不会对分段上传的 pack 检查，因此只有在 pack 的文件仍具有该 pack 的 SHA-256 时，分段上传才会完成，否则会重新写入 pack，并丢弃已上传的分段，从头开始上传。网站或存储拒绝同步时，日志会记录其应答：存储的应答包括 HTTP 状态、错误代码和消息，但不包含链接；同步持续以同样方式失败期间只记录一次。下载按每页至多 200 个读取账户的版本，这是账户一次返回的上限。同一版本库上的所有工作，以及同一项目的所有同步工作，都按顺序运行。插件的销毁会结束这些工作和下载，并等到它们都不再运行，因此销毁完成后不会再写入版本库、项目或同步记录；在此期间本要开始的回合、版本和同步不会开始。可能耗时数分钟的备份、下载和压缩会立即结束，下次运行时重新开始或继续；已结束回合的版本有 `closeWaitMs` 的时间保存；正在写入项目文件的恢复、撤销或另一台电脑的版本会先完成；之后仍在保存的版本也会结束。提前结束的 Git 命令（包括达到 `gitTimeoutMs` 的命令）会连同它启动的程序一起结束，否则这些程序会继续运行。

| 源码 | 作用 |
|---|---|
| [src/index.ts](src/index.ts) | 服务：观察回合、计时器、说明，以及 `projectHistory` Remote |
| [src/history.ts](src/history.ts) | 哪些目录是游戏项目、它们的 id 与版本库、回合前后的版本、恢复与撤销 |
| [src/store.ts](src/store.ts) | 单个项目的版本库 |
| [src/git.ts](src/git.ts) | 在固定环境中运行版本库的 Git |
| [src/project-file.ts](src/project-file.ts) | 身份文件与游戏项目判定 |
| [src/sync.ts](src/sync.ts) | 通过账户进行的备份与同步 |
| [src/account-api.ts](src/account-api.ts) | 网站的游戏项目 API，以及通过签名链接进行的 pack 传输 |
| [src/notes.ts](src/notes.ts) | 给智能体的说明 |
| [src/types.ts](src/types.ts) | 与浏览器一侧共享的视图和失败代码 |
| [src/client/](src/client/) | “历史”标签页与按钮、备份横幅，以及“继续游戏” |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [`@deepseek-ai/dsh-git-runtime`](../git-runtime/README.zh.md) 查找版本库运行的 Git。
- [Git 运行时构建指南](../../../wasdengine/git/BUILD.md) 介绍桌面应用随附的 Git。

-----

<a id="model-experience"></a>
## 模型体验

### 文件改动说明

#### 模型看到什么

用户恢复某个版本或其中的文件、撤销一个回合，或另一台电脑的版本替换或合并了文件之后，目录位于该项目中的每个在线顶层智能体都会在有文件改动或被移开时，于下一次请求中收到这条作为 `project-history` 通知的说明，目录查找耗时超过 `noteWaitMs` 时则于之后的请求中收到；在同一次应用运行中稍后恢复的 Session 会收到它错过的说明，每个项目最多保留最新的 20 条。`<opening>` 为 `The user restored this project to the version saved at <time> UTC<label>.`、`The user restored files of this project from the version saved at <time> UTC<label>.`、`The user undid the changes of the turn<label> in this project.` 或 `This project was updated to the newer version that the computer "<computer>" saved at <time> UTC<label>.` 之一，其中 `<time>` 为 `YYYY-MM-DD HH:MM`，`<label>` 为 ` ("<提示的第一行>")`，版本没有标签时为空。每个改动的文件占一行，`<change>` 为 `added`、`changed` 或 `deleted`；超过 `noteMaxFiles` 个文件后，最后一行对其余文件计数。有任何版本都没有的文件被移开时，说明接着写出这些文件移入的目录 `<kept folder>`，并为每个文件写一行；超过 `noteMaxFiles` 个文件后对其余文件计数。

##### 说明

```markdown
<opening> These files changed outside this conversation, so read a file again before you change it:
- <path> (<change>)
- and <count> more files
These files, which the project's history did not keep, were in the way and were moved into <kept folder>:
- <path>
- and <count> more
```

#### Token 影响

文件在对话之外发生改动之前为零 token。每条说明作为历史保留，包含一个开头句、每个列出的文件一行、至多一行计数，以及在有文件被移开时再加一句、每个列出的文件一行和至多一行计数，因此其长度受 `noteMaxFiles` 限制。

#### KV Cache 影响

只追加；说明位于可复用的请求前缀之后，不会使已有的 KV cache 条目失效。

### 交接说明

#### 模型看到什么

在从账户下载的项目中创建的第一个智能体会收到一次这条作为 `project-history` 通知的说明。列表的每一行是最新的 `handoffPrompts` 个带标签回合之一，从新到旧排列，`<time>` 为 `YYYY-MM-DD HH:MM`；没有这样的回合时，说明在第一行后结束。

##### 交接

```markdown
This game project was downloaded to this computer from the user's account. Earlier work on it happened on other computers, in conversations that are not on this computer.
The latest requests that changed it, newest first:
- <time> UTC on "<computer>": <first line of the prompt>
```

#### Token 影响

不是下载得到的项目为零 token。这条说明作为历史保留，包含两行以及至多 `handoffPrompts` 行提示，每行与其提示的第一行一样长。

#### KV Cache 影响

只追加；说明位于可复用的请求前缀之后，不会使已有的 KV cache 条目失效。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- **对话保留在各自的电脑上** — 只同步游戏文件；在另一台电脑上，智能体只能从文件和交接说明中了解先前的工作。
- **回合从不被阻止** — 不是用户自己提示的回合也会在另一台电脑占用的项目中运行，它的版本只作为历史上传；追赶同步超过 `turnSyncWaitMs`、或在项目的 pack 上传期间开始的回合会基于较旧的文件开始，一旦它改动了这些文件，较新的版本会使项目成为两台电脑都有改动的状态，由用户处理；开始版本的保存超过 `turnStartWaitMs`（例如排在压缩之后）的回合在没有该版本的情况下运行，且无法撤销。
- **账户从不压缩 pack** — pack 只排除本机已知账户持有的版本中的文件，因此一台电脑在读取另一台电脑的 pack 之前上传的、该 pack 已包含的文件会再次计入账户的存储空间，账户只会随项目一起删除其 pack；上传占满存储空间的项目报告 `storage-full`，并在账户有空间后再次上传。下载会读取项目的每一个 pack。
- **较早的备份保留其中的机密** — 较早的发布版本会把 `.env` 文件和签名密钥保存到版本中，因此用它们备份过游戏的账户在该游戏的备份被删除之前一直持有这些文件，本机的“历史”在移除那些版本之前也持有它们；在游戏下次改动之前，账户的最新版本仍包含它们。
- **用户的全局忽略文件作用于每个游戏** — 其中匹配游戏文件的模式（例如 `*.png`）会使这些文件不进入版本、备份和其他电脑上的副本。
- **撤销无法拆分同时运行的回合** — 一个回合的版本包含与它重叠的其他 Session 回合的改动，因此撤销其中一个回合时，若要改动另一个回合改动过的文件，撤销不做任何改动，并把该文件报告为冲突。
- **Git 工作区中的副本移动后从头开始** — 身份文件属于用户仓库的副本通过其目录找到自己的版本库，因此副本移到另一个目录后会得到新的 id 和空的“历史”。
- **大文件不纳入版本** — 超过 `maxFileBytes` 的文件在变小之前不在任何版本中，因此恢复或另一台电脑上的副本都没有它。
- **应用之外的改动需要等待** — 没有智能体在 WASD Engine 中制作游戏时，其他程序（例如 Godot 编辑器）对游戏的改动只会在下次运行的首次同步时，或游戏再次处于使用中时，才保存为版本并备份。
- **关闭应用可能使一个回合无法撤销** — 应用开始关闭后，结束回合的版本若耗时超过 `closeWaitMs`（例如有许多新的大文件时）就会丢失；下次运行会把文件保存为一个 `timer` 版本。
- **网站的消息为英文** — `projectHistory/account` 失败带有网站自己的消息，“历史”界面会原样显示，不做翻译。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>

---
description: "游戏开发包组：通过 MCP 为智能体提供无界面的 Blender、GIMP 与 SuperCollider，通过 LibGodot 运行、测试和游玩 Godot 游戏，用用户自己安装的 Unreal Engine 或 WASD Engine 自己的构建版本制作和游玩 Unreal 游戏，由用户在这两个引擎中选择，查找 Poly Haven 与 ambientCG 的 CC0 素材并下载到项目中，用 ElevenLabs 制作角色配音、音效和音乐，用 Google 的 Nano Banana 3 制作游戏美术、界面元素和贴图，在网上为智能体要制作的美术查找参考图像，把精选的 Godot 与 Blender 扩展安装到项目中并提供只有该项目会话可见的使用指南，在「插件」页面的「游戏工具」标签页中列出它们，在「素材」标签页中显示项目的美术素材，通过「音频」标签页和音频工具让用户试听项目的声音、让智能体测量它们，通过 MCP 服务器把它们提供给这台电脑上的其他智能体，通过待办续行让智能体按待办列表把工作做完，通过新游戏指引在用户为新游戏发出的第一条提示之后加入指引，并通过开发日志为游戏的每项重要改动在 devlog/DEVLOG.md 中记一条带日期的条目，画面上可见的改动还附有视频，“制作开发日志”按钮可以把它们做成开发日志视频，并通过项目历史在智能体回合前后保存每个游戏项目的版本，可在「历史」标签页中恢复和撤销，并通过已登录账户备份与同步。"
kind: "package-group"
---

# 游戏开发工具

[English](README.md) | 中文

## 概述

`gamedev/` 组为智能体提供制作游戏所需的应用程序，且无需窗口。Blender、GIMP 与 SuperCollider 在 MCP 服务器之后以无界面方式运行。用户选择 Godot、Unreal Engine 或两者，会话中的游戏在 Game 标签页中运行。Poly Haven 与 ambientCG 提供 CC0 素材，ElevenLabs 制作音频，Nano Banana 制作图像，美术参考为美术提供网上的参考；游戏扩展安装经过测试的 Godot 与 Blender 扩展。「游戏工具」标签页列出这些工具，「素材」与「音频」标签页显示美术素材和声音，一个 MCP 服务器把这些工具提供给其他智能体。[游戏工具子系统页面](../../docs/subsystems/gamedev.zh.md)说明各部分如何连接。

## 目录

- [包](#packages)
- [相关文档](#related-documentation)
- [开发备注](#dev-note)

-----

<a id="packages"></a>
## 包

共享的 MCP 运行时为每个应用程序启动并监管一个无界面工作进程；Blender、GIMP 与 SuperCollider 包在其上构建各自的工具，Godot 包负责游戏运行、相应工具与 Game 标签页。Unreal Engine 包用用户安装的引擎，或在没有它的 Mac 上用 WASD Engine 自己的构建版本（在用户接受 Epic 的许可条款后下载），制作、修改和测试 Unreal 游戏，并在同一个标签页中显示它们；游戏引擎包保存用户对引擎的选择，桌面引导和设置提供这一选择。Poly Haven 包搜索 Poly Haven 资源库并下载其素材，ambientCG 包对 ambientCG 的材质做同样的事，ElevenLabs 包通过 WASD Engine API 制作语音、一次调用中的全部游戏音效和音乐，图像生成包同样通过它用 Nano Banana 制作图像，美术参考包在网上为智能体要制作的美术查找参考图像并把选中的保存到项目中，游戏扩展包把目录中的扩展安装到游戏项目中，把其指南列为这些项目会话的技能，并让用户在其“扩展”对话框中关闭的扩展远离智能体。游戏工具标签页包在「插件」页面中展示其中除引擎以外的所有工具，素材标签页包在 Game 标签页旁显示项目的 2D 与 3D 美术素材，音频标签页包在其旁播放项目的声音，游戏音频包让智能体列出并测量这些声音：表格中的 `.wav` 文件由 Host 测量，其余通过音频标签页的浏览器部分测量，游戏 MCP 包把它们的工具提供给已登录用户的其他智能体，其浏览器部分在桌面引导的最后与设置中提供设置内容。始终开启的 WASD Engine 插件把 Godot 游戏导出为网页版，并带着分享链接发布到 WASD Engine 网站。智能体反馈包让智能体向 WASD Engine 团队发送关于 WASD Engine 的反馈，并报告它们调用每个游戏工具和所添加 MCP 服务器的频率。待办续行包在 `gamedev` 预设的智能体于当前轮次写下的待办列表仍有未完成项时，让它继续工作；新游戏指引包则在用户为新游戏发出的第一条提示之后，把该预设的指引交给这个智能体。开发日志包维护游戏的 `devlog/DEVLOG.md`：每项重要改动一条带日期的条目，画面上可见改动的视频和图片放在它旁边；它的“制作开发日志”按钮把选中的条目和片段做成开发日志视频，由新会话完成解说、配乐和剪辑。项目历史包在每个智能体回合前后，用 Git 运行时包找到的 Git，把每个游戏项目的一个版本保存到它自己的 Git 存储中，在「历史」标签页中恢复版本和撤销回合，并在用户开启备份后通过已登录账户同步游戏，使游戏能在另一台电脑上继续。

| 包 | 提供的能力 |
|---|---|
| [`agent-feedback/`](agent-feedback/README.zh.md) | 智能体反馈：每个会话和 MCP 服务器都提供 `feedback_send` 工具，向 WASD Engine 团队发送关于 WASD Engine 的反馈；用量报告统计智能体调用每个游戏工具和用户添加的每个 MCP 服务器的频率，并按代码统计失败的调用；两者都以已登录账号的身份发送到 WASD Engine 网站 |
| [`app-mcp/`](app-mcp/README.zh.md) | 在 MCP stdio 服务器之后以无界面方式运行应用程序：把工作脚本复制出包外，监管一个 JSON 行协议的工作进程，并向 MCP 管理器注册该服务器；还提供 Blender、GIMP 与 SuperCollider 服务器共用的 Config 字段、应用程序查找与工具辅助函数 |
| [`art-references/`](art-references/README.zh.md) | 面向智能体与已连接智能体的参考工具：`reference_search` 在网上为智能体即将制作的美术查找参考图像、动画和视频封面，并在一张联系表上编号；`reference_save` 把选中的参考连同来源保存到游戏项目的 `references/` 文件夹，Godot 不会把它纳入游戏；一个系统提示词段落让智能体在制作美术前收集参考，并在参考不一致时询问用户想要哪个方向 |
| [`graphics-review/`](graphics-review/README.zh.md) | 面向智能体与已连接智能体的画面审查：`graphics_review` 把游戏画面的图片（例如 `godot_play` 或 `godot_screenshot` 保存的截图）发给审查者，由它像游戏美术总监和技术美术那样点评，给出至多三项优先修改和三项可选润色，以及要使用的 WASD Engine 工具和扩展，从不打分；审查者是 WASD Engine 账号的模型路由，由账号付费；一个系统提示词段落要求对 agent 自己制作的每批画面恰好审查三次，每次都在按上一次审查完成修改之后进行，对运行中的游戏恰好审查一次，不审查下载的素材；该工具对一批画面至多审查三次，对运行中游戏的一个画面至多审查一次 |
| [`devlog/`](devlog/README.zh.md) | 面向智能体的游戏开发日志：`devlog_add` 为一项重要改动在游戏项目文件夹的 `devlog/DEVLOG.md` 中添加一条带日期的条目，并把展示改动的视频和图片按日期命名放入 `devlog/videos/` 和 `devlog/images/`；一个系统提示词段落要求为每项重要改动写一条简短的条目，新游戏则在第一次能从头玩到尾时写一条，并为每条画面上可见的条目用 `godot_record` 录制一段视频，适用于每个 Session 和连接的 agent；“制作开发日志”按钮启动一个会话，用选中的条目和片段制作开发日志视频 |
| [`blender/`](blender/README.zh.md) | 通过 MCP 提供的 Blender 工具，由 `bpy` 模块或以后台模式运行的已安装 Blender 支撑；Desktop 应用为 Apple 芯片 macOS 与 Windows x64 随附 `bpy` |
| [`elevenlabs/`](elevenlabs/README.zh.md) | ElevenLabs 工具：为角色查找声音，或在取得同意后克隆用户自己的声音，并把 Eleven v4 Turbo 制作的语音、SFX v3 在一次调用中制作并剪去首尾静音、统一响度的全部游戏音效，以及 Music v2.5 或 WASD Engine 自己服务器上的 [ACE Music](https://acemusic.ai) v1 Flash 制作的音乐保存到游戏项目中；音频由 WASD Engine API 制作，费用计入已登录账号的套餐 |
| [`game-assets/`](game-assets/README.zh.md) | 面向智能体与已连接智能体的素材工具：`asset_search` 列出游戏项目中的图片与模型，`asset_sheet` 把其中许多张画在一张带编号的图上，`asset_view` 让 WASD Engine 窗口像「素材」标签页那样绘制其中一个（可从任意方向，含骨架、动画片段与 2D 动画），并给出修改它所需的详细信息 |
| [`game-audio/`](game-audio/README.zh.md) | 面向智能体与已连接智能体的音频工具：`audio_search` 列出项目的音效、对白和音乐及其类型、格式和时长，`audio_review` 在一张表中测量多个声音或整个文件夹，给出每个声音的类型、时长、响度、峰值、静音和击打，并可按需给出一张波形图；或按「音频」标签页播放的方式深入测量一个声音，给出响度、峰值、静音、循环衔接、立体声、Godot 导入设置，并可按需给出波形与频谱图；另提供「音频」标签页、SuperCollider 与 ElevenLabs 工具共用的浏览器安全格式、文件头探测、WAV 与 AIFF 解码器、测量、剪裁与增益和图像 |
| [`game-mcp/`](game-mcp/README.zh.md) | 供这台电脑上其他智能体使用的 WASD Engine MCP 服务器：通过带令牌的回环 Streamable HTTP 提供游戏工具及其搜索、已连接智能体的游戏所在的会话，以及设置提示词 |
| [`gimp/`](gimp/README.zh.md) | 通过 MCP 提供的 GIMP 3 工具，由 `gimp-console` 支撑 |
| [`git-runtime/`](git-runtime/README.zh.md) | 找到一个运行时不会打开安装程序的 Git：桌面应用为 macOS 与 Windows 随附的 Git 运行时，或 `PATH` 上的 Git，供项目历史和“创建游戏项目”对话框使用 |
| [`godot/`](godot/README.zh.md) | 通过 LibGodot 运行 Godot 游戏：`godot_*` 工具、`godot` Remote、画面路由与 Game 标签页 |
| [`godot-protocol/`](godot-protocol/README.zh.md) | Godot 插件的 Host 请 WASD Engine 窗口把录制编码为视频的 `godot/record` 请求及窗口的答复，与 Remote 事件列表共用 |
| [`game-addons/`](game-addons/README.zh.md) | 游戏扩展：精选并固定到已测试版本的 Godot 与 Blender 扩展目录、列出该目录的系统提示词部分、搜索目录、列出扩展脚本所声明的内容，并在智能体判断游戏需要时安装扩展（一次调用可安装多个）或移除一个扩展的 `game_addons` 工具、只有该项目的会话能以技能形式看到的使用指南，以及会话标题栏中的“扩展”对话框 |
| [`game-engines/`](game-engines/README.zh.md) | 用户对游戏引擎的选择，即 Godot、Unreal Engine 或两者：桌面引导中提供它们的步骤、「设置 › 通用」中显示各引擎的下载或仍缺少什么的一行，以及各引擎的插件用来提供自身、并只在被选中时提供其工具的服务 |
| [`image-generation/`](image-generation/README.zh.md) | 图像生成工具：用 Google 的 Nano Banana 3 制作游戏美术、界面元素、概念图和贴图，一次调用制作整套图像，可使用最多 14 张用于编辑或参照的图像，按要求使用透明背景并输出精确的像素尺寸，以 PNG、JPEG 或 WebP 保存到游戏项目中，并附一张带编号的整套总览图；图像由 WASD Engine API 制作，费用计入已登录账号的套餐 |
| [`new-game-guidance/`](new-game-guidance/README.zh.md) | 新游戏指引：当顶层 Session 中用户的第一条提示进入一个步骤、而项目文件夹只含隐藏条目和系统文件时，配置的指引会作为一条单独记录的消息紧随其后，WASD Engine 插件的浏览器部分不会在 Chat 中显示它 |
| [`polyhaven/`](polyhaven/README.zh.md) | Poly Haven 工具：搜索 Poly Haven 中 CC0 的 HDRI、纹理和 3D 模型资源库，显示素材的文件与预览图，并把一种格式和分辨率下载到游戏项目中，每个文件的摘要都经过校验 |
| [`sculta/`](sculta/README.zh.md) | Sculta 工具：用首次使用时下载的小型无头建模引擎建模、预览、测量并导出 3D 网格，把 Cycles、FBX 和视频留给 Blender |
| [`project-history/`](project-history/README.zh.md) | 游戏项目的版本历史与账户备份：在项目之外的 Git 存储中于每次智能体回合前后及回合之间保存版本，在“历史”标签页中恢复与撤销，并通过已登录账户备份与同步，使游戏能在另一台电脑上继续 |
| [`ambientcg/`](ambientcg/README.zh.md) | ambientCG 工具：按关键词搜索 ambientCG 中 CC0 的 PBR 材质、贴花、图集和 HDRI 资源库，显示素材的大小与预览图，并把一种分辨率的纹理贴图从校验过的压缩包中解出，下载到游戏项目中 |
| [`supercollider/`](supercollider/README.zh.md) | 通过 MCP 提供的 SuperCollider 工具：用 scsynth 离线渲染由 sclang 代码描述的声音与音乐，并为智能体提供电平、响度，以及按需提供的波形与声谱图图像；Desktop 应用自带不含 GUI 的 SuperCollider |
| [`todo-continuation/`](todo-continuation/README.zh.md) | 待办续行：当模型以一条回复结束轮次，而它在该轮次写下的待办列表仍有待处理或进行中的项时，一条列出这些项的提醒会让轮次继续；每个不同的列表最多提醒一次，每个轮次的提醒数不超过配置的上限 |
| [`ui-game-assets/`](ui-game-assets/README.zh.md) | 右侧栏的「素材」标签页：在按项目文件夹归类、带搜索与「全部 / 2D / 3D」筛选的下拉列表中列出游戏项目的图片与模型，提供可播放 2D 动画的可缩放图片视图、带动画片段时间轴、骨架以及白模和线框显示的 three.js 模型视图、详细信息面板，并通过导出的模型显示 Blender 文件；它也为智能体的素材工具绘制素材 |
| [`ui-game-audio/`](ui-game-audio/README.zh.md) | 右侧栏的「音频」标签页：按文件夹分组并显示时长地列出项目的音效、对白和音乐，带搜索与「全部 / 音效 / 对白 / 音乐」筛选，播放时提供可拖动的波形、无缝循环、音量，以及格式、响度和峰值等详细信息；也负责 `audio_review` 背后的解码与测量 |
| [`ui-game-mcp/`](ui-game-mcp/README.zh.md) | MCP 服务器的浏览器部分：登录后的「使用其他智能体设置」，作为桌面引导的最后一步与设置中的「其他智能体」分区，包含智能体标志、设置提示词与是否已有智能体连接，以及窗口打开已连接智能体启动游戏所在的会话 |
| [`ui-game-tools/`](ui-game-tools/README.zh.md) | 「插件」页面上的「游戏工具」标签页：列出 ambientCG、Blender、ElevenLabs、游戏扩展、GIMP、Nano Banana、Poly Haven 与 SuperCollider 及其标志与 Loader 状态，并为每个工具提供开关，在 profile patch 中关闭或开启其所在行 |
| [`unreal/`](unreal/README.zh.md) | 在搭载 Apple 芯片的 Mac 和采用 Intel 或 AMD 处理器的 Windows 电脑上，用用户安装的 Unreal Engine 5.9，或在 Mac 上用 WASD Engine 自己的构建版本，制作 Unreal 游戏：`unreal_*` 工具从 Epic 的模板创建项目，通过无窗口的编辑器及其自带工具修改项目，像玩家一样测试游戏，并把它打包；游戏在 Game 标签页中运行 |
| [`wasd-plugins/`](wasd-plugins/README.zh.md) | WASD Engine 插件，即 WASD Engine 自带且始终开启的功能：每个会话和 MCP 服务器都提供的 Web、桌面版与移动端导出及发布工具，它们把 Godot 游戏的 Windows 与 macOS 构建（可另附网页版构建）作为带分享链接的编号版本发布到 WASD Engine 网站，可公开在探索页上或设为私密；桌面应用中智能体的 `browser_*` 工具，在右侧边栏的浏览器中搜索和浏览；会话标题栏与新会话页面上的“导出 / 分享”按钮；以及侧边栏中的“探索游戏” |

-----

<a id="related-documentation"></a>
## 相关文档

- [游戏工具子系统参考](../../docs/subsystems/gamedev.zh.md)：进程模型、工作进程协议、SuperCollider 桥接进程、LibGodot 运行时、Game 标签页、「游戏工具」标签页，以及供其他智能体使用的 MCP 服务器。
- [MCP 包组](../mcp/README.zh.md)：运行 Blender 与 GIMP 服务器的管理器。
- [右侧边栏](../client/ui-sidebar-right/README.zh.md)：承载 Game 标签页的停靠界面。
- [「插件」页面](../client/ui-plugin-manager/README.zh.md)：承载「游戏工具」标签页的页面。

<a id="dev-note"></a>
## 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>

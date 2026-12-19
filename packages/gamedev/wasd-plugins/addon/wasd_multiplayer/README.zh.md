# WASD Multiplayer

[English](README.md) | 中文

WASD Multiplayer 是把游戏接入 WASD Engine 联机功能的 Godot 4 插件：为玩家提供 WASD 登录、玩家主机大厅、WASD 专用服务器和语音聊天。WASD Engine 的多人游戏设置会把此文件夹复制到游戏的 `res://addons/wasd_multiplayer/`，注册 `WasdMultiplayer` autoload（自动加载），并写入 `res://wasd_multiplayer.cfg`。WASD Engine 发布游戏时会用自带的插件替换较旧的副本，除非游戏改动过插件的脚本；设置和发布都不会覆盖游戏改动过的示例文件或 Markdown 文件，也不会经由此文件夹中的链接写入，因此可以随意改写 `examples/`，其余文件请保持原样。设置会替换插件自身的文件，无论它们是否被改动过，但会先把游戏改动过的文件保留到 `.wasdengine/backups/wasd_multiplayer/<time>/` 中，移到那里的链接仍指向游戏的文件。当 `addons/` 或此文件夹是指向项目之外的链接（例如指向多个项目共用的副本）时，设置会拒绝执行，发布也会让该副本保持原样。插件只使用 GDScript，因此 Web 版本可以照常运行；其文件采用 CC0-1.0 许可，可以随任何游戏一起分发。

## 模式

- **玩家主机。** 一名玩家的游戏主持大厅，其他玩家通过 WebRTC 连接到它。WASD 负责牵线：大厅代码、公开大厅列表、连接提议的交换，以及为网络无法直连的玩家提供的中继。此模式免费；中继每款游戏每月有一个合理使用额度，超出后该游戏的中继停用到下个月。主机离开时本局结束；在浏览器中当主机的玩家必须让游戏标签页保持打开并位于前台；原生桌面版本需要 webrtc-native 扩展才能使用此模式。服务器版本永远不能主持大厅。
- **专用服务器。** WASD 运行游戏的服务器版本，玩家凭两分钟内有效的加入票据，通过安全 WebSocket 加入。由服务器决定游戏中发生的一切，所有人离开后世界依然保留，游戏所有者按每台服务器每月付费。

两种模式都会设置 `multiplayer.multiplayer_peer`，其余交给 Godot 自己的多人功能：`@rpc`、`MultiplayerSpawner` 和 `MultiplayerSynchronizer`，以 peer 1 为权威端。每名玩家都用 WASD Engine 账号登录。两种模式都可以加上语音聊天。

## 使用

```gdscript
# Menu, player-hosted: call from a button press, because a browser opens the sign-in window only after a click.
var result: Dictionary = await WasdMultiplayer.host_lobby({"public": true, "max_players": 8})
if result.ok:
	show_code(result.code)  # Six characters, such as K7Q2XM.
result = await WasdMultiplayer.join_lobby("K7Q2XM")

# Menu, dedicated: the server build serves; every other build joins.
if WasdMultiplayer.is_server():
	await WasdMultiplayer.serve()
else:
	result = await WasdMultiplayer.join_server()

# World scene: spawn the players already present, then follow joins and leaves.
func _ready() -> void:
	for peer_id in WasdMultiplayer.players():
		spawn(peer_id)
	WasdMultiplayer.player_joined.connect(func(peer_id: int, _player: Dictionary) -> void: spawn(peer_id))
	WasdMultiplayer.player_left.connect(despawn)
```

请响应 `player_joined` 和 `player_left`，而不是 `multiplayer.peer_connected`：它们只报告经 WASD 登录的玩家，并附带每名玩家的 `{"id", "name"}`。在这款游戏中，同一名玩家的 `id` 跨会话、跨设备保持不变，服务器可以用它保存进度。

## API

协程的结果为 `{"ok": true, ...}`，或 `{"ok": false, "error": <code>, "message": <text>}`。失败结果的 `message` 是写给玩家看的，游戏可以原样显示；插件随之记录的警告在有需要时会附上给游戏开发者的建议。

| 成员 | 作用 |
|---|---|
| `sign_in()` | 让玩家登录。在 WASD 游戏页面上（网站任一主机名下）由页面立即应答，游戏在那里从不打开登录窗口；在 WASD 网站的其他地方（例如游戏在该网站上的版本在单独的标签页中运行时）会打开 WASD 登录窗口；由 WASD Engine 启动的桌面版本则用启动时获得的令牌登录。托管在其他任何地方的 Web 版本副本无法让玩家登录，会以 `sign_in_unavailable` 失败。登录随后在游戏运行期间一直有效，最长一周。 |
| `host_lobby(options)` | 主持大厅；`options` 接受 `name`、`public`、`max_players`（2 到 16）和 `data`。结果包含 `lobby` 和 `code`。 |
| `join_lobby(code)` | 按代码加入大厅，连接到主机后返回。 |
| `list_lobbies()` | 以 `lobbies` 列出本版本中仍有空位的公开大厅。 |
| `set_lobby(options)` | 修改所主持大厅的 `name`、`public`、`locked` 或 `data`。 |
| `kick(peer_id)` | 把玩家移出所主持的大厅（其账号此后无法再加入该大厅）或服务器。 |
| `join_server(server_id)` | 加入指定服务器；未指定时加入本版本中玩家最少、正在运行的服务器，没有时加入一台休眠中的服务器，连接会唤醒它：此时触发 `server_waking()`，加入会多花几秒。 |
| `list_servers()` | 以 `servers` 列出这款游戏的专用服务器；处于 `sleeping` 状态的服务器会在玩家加入时唤醒。 |
| `serve()` | 在专用服务器中监听 `WASD_PORT`，只接纳持有有效加入票据的玩家，每张票据只能用一次，同时最多接纳 `max_players` 名玩家；再次连接的玩家会取代其之前的连接。被拒绝的玩家，其加入以 `server_full` 或 `ticket_used` 结束。 |
| `leave()` | 离开大厅或服务器；主机离开时大厅对所有人关闭。尚未完成的 `host_lobby()`、`join_lobby()` 或 `join_server()` 调用以 `cancelled` 结束，不会打开任何连接。 |
| `delay_stop()`, `stop_ready()` | 在专用服务器的 `server_stopping()` 处理函数中，让服务器继续运行，直到需要等待的保存完成，最长 15 秒。 |
| `is_server()`, `is_signed_in()`, `player()`, `role()`, `lobby()`, `players()`, `player_info(peer_id)` | 读取当前状态。 |
| `stats()` | 以字节和包计的流量、已连接的 peer 数，以及每帧耗时。 |
| `enable_voice()` | 立即为这名玩家打开语音聊天，如同语音开关所做；玩家主持或加入时语音也会自行打开（`voice_auto_start`）。结果带有 `talk`：这名玩家只能收听时，它为 false，并附带 `error` 和 `message`。在没有语音聊天的游戏中以 `voice_not_set_up` 失败，在服务器中以 `server_build` 失败，在无法播放语音的版本中以 `voice_unavailable` 或 `unsupported_browser` 失败；若在语音启动前调用了 `disable_voice()`（例如浏览器正在询问麦克风权限时），则以 `cancelled` 失败，语音保持关闭。 |
| `disable_voice()`, `is_voice_enabled()` | 关闭语音聊天（玩家再次主持或加入时也保持关闭，直到调用 `enable_voice()`），以及说明它是否开着。 |
| `set_voice_mode(mode)`, `voice_mode()` | 谁能听到谁：`lobby`、`party` 或 `proximity`。以 peer 1 的模式为准。 |
| `set_voice_party(peer_id, party)`, `voice_party(peer_id)`, `set_voice_party_radio(enabled)` | 语音小队，以及在 proximity 模式下同一小队是否不论距离都能互相听到。 |
| `set_voice_emitter(peer_id, node)`, `set_voice_range(distance)` | proximity 模式下玩家声音来自的 `Node2D` 或 `Node3D`，以及声音能传多远。 |
| `set_voice_push_to_talk(action)`, `set_voice_talking(talking)` | 按住说话的输入动作（例如 `voice_talk`；默认的 `""` 表示开放麦克风），以及通过屏幕按钮说话。 |
| `mute_microphone(muted)`, `is_microphone_muted()` | 将这名玩家自己的麦克风静音（不论按住说话设置如何），同时仍能听到其他玩家。 |
| `mute_player(peer_id, muted)`, `is_player_muted(peer_id)`, `is_talking(peer_id)`, `set_voice_volume(volume)`, `voice_status()` | 静音、谁在说话、语音音量（0 到 2），以及语音聊天的状态。 |

`host_lobby()`、`join_lobby()` 和 `join_server()` 在需要时会先像 `sign_in()` 一样让玩家登录，因此请在按钮按下时调用它们；`list_lobbies()` 和 `list_servers()` 从不打开登录窗口，而是以 `signed_out` 失败；在 `sign_in()` 以 `sign_in_unavailable` 失败的地方，它们也以 `sign_in_unavailable` 失败。

信号：`signed_in(player)`、`sign_in_failed(reason)`、`lobby_joined(lobby)`、`lobby_updated(lobby)`、`lobby_closed(reason)`、`player_joined(peer_id, player)`、`player_left(peer_id)`、`connected()`、`connection_failed(reason)`、`server_warning(seconds, reason, message)`、`server_waking()`、`server_stopping()`、`voice_activity(peer_id, talking)` 和 `voice_unavailable(reason, message)`。专用服务器会在 WASD 停止它之前收到 `server_stopping()`，没有玩家而进入休眠时也会收到；请在该处理函数中保存世界。需要等待的保存（例如在线程中写入的保存）先调用 `delay_stop()`，完成后调用 `stop_ready()`；所有这样的保存都完成后，或 15 秒后，服务器退出。`server_waking()` 告诉正在加入的玩家的游戏服务器正在启动，以便游戏向玩家说明。`lobby_closed` 说明大厅结束的原因：`host_left`、`closed`、`replaced`、`kicked`（主机移出了这名玩家）、`dropped`（主机未能及时连上这名玩家；可以再次加入）、`left` 或 `signal_lost`。

主机在 30 秒内没有连上正在加入的玩家时，会放弃该玩家，该玩家可以再次加入；`kick()` 则让该玩家的账号永久无法加入这个大厅。当玩家的网络无法直连而该游戏的中继已停用时，超时的加入会在 `message` 中说明这一点。连接成功后，玩家与 WASD 大厅服务的连接断开再恢复期间仍留在游戏中：附加组件会自行重连，先在 2 秒后，之后间隔逐渐变长，主机在此期间保留该玩家。主机的连接连续四次重试失败（约 20 秒）时，会以 `signal_lost` 结束大厅，因为主机离开 30 秒后 WASD 会关闭大厅。

## 语音聊天

有语音聊天的游戏在 `res://wasd_multiplayer.cfg` 中以 `voice` 写明其模式（WASD Engine 的多人游戏设置在被要求加入语音聊天时会写入它），或写在项目设置的 `wasd_multiplayer/config/` 下。语音通过游戏自己的连接传输：每名玩家把自己的声音发给 peer 1（大厅主机或专用服务器），由它在不解码的情况下转发给允许听到的玩家。Web 版本在浏览器中采集、编码和播放语音，使用 WebCodecs Opus 和 Web Audio，并请求浏览器对其全部声音做回声消除（`echoCancellation: "all"`）。桌面版本通过 Godot 的音频输入（`audio/driver/enable_input`）读取麦克风，并使用 TwoVoip 扩展：它借助 WebRTC 的音频处理消除游戏自身声音的回声、降低噪声、平衡音量，并编码 Opus；没有该扩展就无法播放语音。

```gdscript
# Voice turns on as the player hosts or joins; say why it can't, as when the browser blocked the microphone.
WasdMultiplayer.voice_unavailable.connect(func(_reason: String, message: String) -> void: show_notice(message))
WasdMultiplayer.voice_activity.connect(show_talking)

# Settings menu: a voice switch, a microphone mute, and push-to-talk on V in place of the open microphone.
WasdMultiplayer.disable_voice()  # await WasdMultiplayer.enable_voice() turns it on again.
WasdMultiplayer.mute_microphone(true)
WasdMultiplayer.set_voice_push_to_talk("voice_talk")

# Proximity mode, on every game: each player's voice comes from their character.
WasdMultiplayer.set_voice_emitter(peer_id, character)
# Party mode, on peer 1: players hear their own party.
WasdMultiplayer.set_voice_party(peer_id, "red")
```

- **模式。** 在 `lobby` 模式下，本局中的每个人都能听到每个人。在 `party` 模式下，玩家听到自己小队的玩家，小队由 peer 1 用 `set_voice_party()` 设置；不属于任何小队的玩家彼此能听到。在 `proximity` 模式下，玩家听到发声点（`set_voice_emitter()`）在 `voice_range` 范围内的玩家，默认在 3D 中为 20 个单位、在 2D 中为 640 像素，距离越远声音越小，也能听出声音来自哪一侧。没有发声点的玩家（例如在大厅界面中）只能听到彼此，且为全音量。发声点已被释放或已离开场景树的玩家（例如角色已死亡）也属于这类玩家；若要让这样的观战者听到其摄像机附近的玩家，请把摄像机设为其发声点。`voice_party_radio` 让同一小队不论距离都能以全音量互相听到。由 peer 1 决定谁能听到谁，玩家的游戏采用它的模式、范围和小队无线电设置。
- **说话。** 玩家主持或加入时语音会自行打开（`voice_auto_start`），浏览器或电脑会在这时询问麦克风权限。语音在各个大厅和服务器之间保持开启，直到调用 `disable_voice()`；此后它保持关闭，直到调用 `enable_voice()`。语音无法启动或玩家只能收听时（例如浏览器阻止了麦克风），`voice_unavailable` 会说明原因。玩家通过开放麦克风说话：麦克风听到说话时就发送，并提前 40 毫秒开始，让词语轻柔的开头也能传出，除非 `mute_microphone()` 将它静音。`voice_push_to_talk` 或 `set_voice_push_to_talk(action)` 让玩家改为按住某个输入动作说话：游戏未映射 `voice_talk` 时插件会把它映射到 V 键，`set_voice_talking(true)` 通过屏幕按钮说话。每名玩家同时最多听到 `voice_max_speakers` 名玩家。
- **静音。** `mute_player(peer_id)` 让 peer 1 不再把该玩家的声音发给这名玩家；在游戏运行期间，即使该玩家重新连接也依然有效。
- **流量。** 语音是约 32 kbit/s、每帧 40 毫秒的全频带 Opus，计入网络开销后每名说话的玩家约 6 KB/s。在玩家主机游戏中它计入中继的合理使用额度，在专用服务器上计入服务器的带宽，有人说话时每玩家小时约 22 MB。玩家的连接上还有数据等待发送时，服务器会跳过发给他的语音；玩家的游戏到服务器的连接上还有数据等待发送时，游戏也会跳过自己的语音，因此语音永远不会排在游戏状态之后。

## 配置

`res://wasd_multiplayer.cfg` 的 `[wasd]` 段会覆盖项目设置中 `wasd_multiplayer/config/` 下的同名键，WASD Engine 也像扩展一样读取两者；它的设置和发布会向该文件写入 `mode`、`max_players`、`api_origin`、`app_origin`、`game_id` 和 `version`，被要求加入语音聊天时设置还会写入 `voice` 和 `voice_party_radio`；在有语音聊天、且两者都未设置的游戏中替换 1.5.0 之前的插件时，两者都会写入 `voice_auto_start=false` 和 `voice_push_to_talk="voice_talk"`，使其语音聊天保持那个插件运行时的样子。它们会保留该文件的其他键、段和注释：

| 键 | 默认值 | 含义 |
|---|---|---|
| `mode` | `"player_hosted"` | `"player_hosted"` 或 `"dedicated"`。 |
| `max_players` | `8` | `host_lobby()` 默认提供的大厅人数，2 到 16；在 `dedicated` 模式下，是服务器同时接纳的玩家数，2 到 500。 |
| `api_origin`, `app_origin` | `"https://app.wasdengine.com"` | WASD 联机 API，以及没有 WASD 游戏页面框住游戏时，游戏打开其登录窗口的网站；Web 版本只接受来自 `app_origin` 的该窗口的登录消息。 |
| `site_origins` | `app_origin` 所在网站的每个主机名 | WASD 网站页面的源，可写成列表，或写成一个以逗号或空格分隔多个源的字符串。由其中某个页面框住的 Web 版本经由该页面登录，之后的每个请求也都发往该页面自己的源；其他源的页面既不能让游戏登录，也不能冒充它的游戏页面。未设置时，若 `app_origin` 是 `https://wasdengine.com`、`https://app.wasdengine.com` 或 `https://api.wasdengine.com` 之一，就取这三者，否则只取 `app_origin`；`app_origin` 总是计入。 |
| `game_id` | `""` | 已发布游戏的 id，由发布流程写入。 |
| `version` | `0` | 发布版本；WASD 上的 Web 版本改从自身地址读取。 |
| `count_traffic` | `true` | 为 `stats()` 统计多人流量。 |
| `server_fps`, `server_idle_fps` | `0`, `10` | 专用服务器在有玩家连接时的帧率（`0` 表示使用物理帧率）和无人连接时的帧率。 |
| `voice` | `""` | 语音聊天：`""` 表示没有，或 `lobby`、`party`、`proximity`。 |
| `voice_range` | `0` | `proximity` 模式下声音能传多远，以世界单位计；`0` 表示 3D 中为 20、2D 中为 640 像素。 |
| `voice_party_radio` | `false` | 在 `proximity` 模式下，同一小队不论距离都能互相听到。 |
| `voice_max_speakers` | `4` | 一名玩家同时能听到的玩家数，1 到 16。 |
| `voice_push_to_talk` | `""` | 按住说话的输入动作，例如 `"voice_talk"`；`""` 表示麦克风听到说话时就发送（开放麦克风）。 |
| `voice_auto_start` | `true` | 玩家主持或加入时语音聊天自行打开；`false` 让它保持关闭，直到调用 `enable_voice()`。 |

WASD 工具和 WASD 服务器会设置环境变量，它们优先于该文件：桌面端为 `WASD_PLAY_TOKEN`（在 macOS 上为 `WASD_PLAY_TOKEN_FILE`，即存放令牌的文件，插件读取后会将其删除）、`WASD_API_ORIGIN`、`WASD_GAME_ID` 和 `WASD_GAME_VERSION`，服务器上为 `WASD_SERVER`、`WASD_SERVER_ID`、`WASD_PORT`、`WASD_TICKET_KEY`、`WASD_STATUS_FILE` 和 `WASD_CONTROL_FILE`。没有 WASD 游戏页面可以询问时，插件会在玩家令牌过期前半小时通过 WASD 联机 API 续期，自首次登录起最长一周。服务器监听所有网络接口，设置了 `WASD_BIND_ADDRESS` 时则只监听该地址；测试运行只监听 `127.0.0.1`。

## 测试运行

当 `WASD_MULTIPLAYER_TEST` 设为 `host`、`client` 或 `server` 时，插件通过 `WASD_TEST_PORT` 上的回环 WebSocket 运行，不使用 WASD 服务，会自行启动，并以 `WASD_TEST_NAME` 作为玩家名。设置了 `WASD_TICKET_KEY` 时，`server` 运行会校验票据；当模式为 `dedicated` 或 `WASD_TEST_TICKET` 含有票据时，`client` 运行会加入服务器（`WASD_TEST_URL` 可覆盖地址）。在有语音聊天的游戏中设置 `WASD_TEST_VOICE=1` 时，玩家的语音聊天会打开（在主持或加入时自行打开，或如同语音开关那样打开，`voice` 事件的 `auto` 会加以区分），并按墙上时钟轮流说话，每人四秒，每 40 毫秒发送一个 120 字节的模拟数据包，`WASD_TEST_STATS` 还会加上 `voice_heard`（每名玩家听到的数据包数）和 `voice_gain`（每个声音播放时的最大音量，从 0 到 1），两者都按说话者名字统计；不设置它时，语音聊天保持关闭。运行期间会输出 `WASD_TEST_EVENT` 行（`ready`、`connected`、`player_joined`、`player_left`、`voice`、`warning`、`rejected`、`stopping`、`failed`），并在 `WASD_TEST_SECONDS`（默认 20）后输出一行 `WASD_TEST_STATS`，然后退出。每行都是前缀加一个 JSON 对象。

## 已知限制

- 联机游玩只能在 WASD Engine 网站和 WASD Engine 的游戏库中进行。托管在其他地方的 Web 版本副本（例如上传到其他游戏网站的 Web 导出 ZIP 文件）无法让玩家登录，因此其登录、大厅和服务器加入都会以 `sign_in_unavailable` 失败，并附带一条引导玩家前往 WASD Engine 网站的消息。
- 原生桌面版本中的玩家主机模式需要 webrtc-native 扩展，其中的语音聊天需要 TwoVoip 扩展；WASD Engine 的多人游戏设置会把这两个扩展作为 `addons/wasd_native/` 放入玩家主持的游戏和有语音聊天的游戏，桌面导出或发布也会为缺少它们的此类游戏补上。桌面测试运行改用回环 WebSocket。
- 浏览器中的语音聊天需要 WebCodecs：收听需要 Opus 解码，说话需要 Opus 编码。没有编码器的浏览器只能收听，`enable_voice()` 会以 `talk_unsupported` 说明。
- 靠近扬声器的开放麦克风可能把游戏的声音和其他玩家的声音传回去。准许 `echoCancellation: "all"` 的浏览器会消除它们，桌面版本也会用 TwoVoip 的回声消除器消除；其他浏览器只能消除一部分，所以在这些浏览器中玩家最好使用耳机或按住说话。
- 在专用服务器上，语音通过 WebSocket 的 TCP 连接传输，丢失的数据包会拖住其后的数据包；浏览器会丢弃落后超过 0.4 秒的语音。
- 流量统计只包含多人数据载荷，不含 WebSocket、TLS、DTLS 或 IP 开销。
- 主机离开时，其大厅无法转交给其他玩家。
- 桌面版本的登录在 WASD Engine 启动游戏一周后、该 WASD Engine 登录结束时，或电脑休眠超过令牌有效期时失效；请从 WASD Engine 重新启动游戏以联机游玩。

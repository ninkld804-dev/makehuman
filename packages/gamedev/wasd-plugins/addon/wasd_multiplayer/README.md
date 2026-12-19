# WASD Multiplayer

English | [中文](README.zh.md)

WASD Multiplayer is the Godot 4 add-on that connects a game to WASD Engine's online play: WASD sign-in for players, player-hosted lobbies, WASD dedicated servers, and voice chat. WASD Engine's multiplayer setup copies this folder into a game as `res://addons/wasd_multiplayer/`, registers the `WasdMultiplayer` autoload, and writes `res://wasd_multiplayer.cfg`. A release from WASD Engine replaces an older copy with its own unless the game changed the add-on's scripts, and neither the setup nor a release overwrites an example or a Markdown file the game changed or writes through a link in this folder, so adapt `examples/` freely and leave the other files as they are. The setup replaces the add-on's own files whatever their changes, after keeping the ones the game changed in `.wasdengine/backups/wasd_multiplayer/<time>/`, where a link it moved there still leads to the game's files. When `addons/` or this folder is a link that leads outside the project, as to a copy that several projects share, the setup refuses and a release leaves the copy as it is. The add-on is GDScript only, so Web builds keep working, and its files carry the CC0-1.0 license so that they can ship inside any game.

## Modes

- **Player-hosted.** One player's game hosts a lobby and the other players connect to it over WebRTC. WASD brokers the connection: lobby codes, a list of public lobbies, the exchange of connection offers, and a relay for players whose networks block a direct connection. It costs nothing; the relay has a monthly fair-use amount per game, past which it is off for that game until the next month. The session ends when the host leaves, a host playing in a browser must keep the game's tab open and in front, and a native desktop build needs the webrtc-native extension for this mode. The server build can never host a lobby.
- **Dedicated server.** WASD runs the game's server build, and players join it over a secure WebSocket with a join ticket that expires after two minutes. The server decides what happens, the world stays when everyone leaves, and the game's owner pays a monthly price per server.

Both modes set `multiplayer.multiplayer_peer` and leave the rest to Godot's own multiplayer: `@rpc`, `MultiplayerSpawner`, and `MultiplayerSynchronizer`, with peer 1 as the authority. Every player signs in with a WASD Engine account. Either mode can add voice chat.

## Use it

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

React to `player_joined` and `player_left` rather than `multiplayer.peer_connected`: they report only players that WASD signed in, with each player's `{"id", "name"}`. The `id` stays the same for a player across sessions and devices in this game, so a server can key saved progress by it.

## API

Coroutines resolve to `{"ok": true, ...}` or to `{"ok": false, "error": <code>, "message": <text>}`. A failure's `message` is written for players, so a game can show it as it is; the warning the add-on logs with it adds advice for the game's developer when there is some.

| Member | What it does |
|---|---|
| `sign_in()` | Signs the player in. On a WASD game page, under any of the site's hostnames, the page answers at once, and the game never opens the sign-in window there; elsewhere on the WASD website, as when the game's build there runs in a tab of its own, a WASD sign-in window opens, and a desktop build that WASD Engine started signs in with the token it got. A copy of the Web build hosted anywhere else can't sign players in and fails with `sign_in_unavailable`. The sign-in then lasts while the game runs, up to a week. |
| `host_lobby(options)` | Hosts a lobby; `options` takes `name`, `public`, `max_players` (2 to 16), and `data`. Resolves with `lobby` and `code`. |
| `join_lobby(code)` | Joins a lobby by its code and resolves once connected to the host. |
| `list_lobbies()` | Lists the public lobbies of this release that have room, as `lobbies`. |
| `set_lobby(options)` | Changes the hosted lobby's `name`, `public`, `locked`, or `data`. |
| `kick(peer_id)` | Removes a player from the hosted lobby, which their account can't join again, or from the server. |
| `join_server(server_id)` | Joins the named server, or this release's running server with the fewest players, or else a sleeping one, which the connection wakes: `server_waking()` fires, and the join takes a few seconds longer. |
| `list_servers()` | Lists this game's dedicated servers, as `servers`; a `sleeping` server wakes when a player joins it. |
| `serve()` | In a dedicated server, listens on `WASD_PORT` and admits only players with a valid join ticket, each ticket once, up to `max_players` at a time; a player who connects again replaces their earlier connection. A refused player's join resolves with `server_full` or `ticket_used`. |
| `leave()` | Leaves the lobby or the server; a host's lobby closes for everyone. A `host_lobby()`, `join_lobby()`, or `join_server()` call that has not resolved yet resolves with `cancelled` and opens nothing. |
| `delay_stop()`, `stop_ready()` | In a dedicated server's `server_stopping()` handler, keep the server running while a save that awaits finishes, for up to 15 seconds. |
| `is_server()`, `is_signed_in()`, `player()`, `role()`, `lobby()`, `players()`, `player_info(peer_id)` | Read the current state. |
| `stats()` | Traffic in bytes and packets, connected peers, and time per frame. |
| `enable_voice()` | Turns voice chat on for this player now, as a voice switch does; it also turns on by itself as the player hosts or joins (`voice_auto_start`). Resolves with `talk`, which is false, with `error` and `message`, when this player can only listen. Fails with `voice_not_set_up` in a game without voice chat, `server_build` in a server, `voice_unavailable` or `unsupported_browser` where the build can't play voice, and `cancelled`, with voice left off, when `disable_voice()` came before voice started, as while a browser asks about the microphone. |
| `disable_voice()`, `is_voice_enabled()` | Turn voice chat off, also as the player hosts or joins again, until `enable_voice()`, and say whether it is on. |
| `set_voice_mode(mode)`, `voice_mode()` | Who hears whom: `lobby`, `party`, or `proximity`. Peer 1's mode counts. |
| `set_voice_party(peer_id, party)`, `voice_party(peer_id)`, `set_voice_party_radio(enabled)` | Voice parties, and in proximity mode whether a party hears itself at any distance. |
| `set_voice_emitter(peer_id, node)`, `set_voice_range(distance)` | The `Node2D` or `Node3D` a player's voice comes from in proximity mode, and how far voices carry. |
| `set_voice_push_to_talk(action)`, `set_voice_talking(talking)` | The input action held to talk, such as `voice_talk`, or `""`, the default, for an open microphone, and talking from an on-screen button. |
| `mute_microphone(muted)`, `is_microphone_muted()` | Mute this player's own microphone, whatever the push-to-talk setting, while they still hear the others. |
| `mute_player(peer_id, muted)`, `is_player_muted(peer_id)`, `is_talking(peer_id)`, `set_voice_volume(volume)`, `voice_status()` | Mutes, who talks, the voices' volume from 0 to 2, and voice chat's state. |

`host_lobby()`, `join_lobby()`, and `join_server()` sign the player in first when needed, as `sign_in()` does, so call them from button presses; `list_lobbies()` and `list_servers()` never open the sign-in window and fail with `signed_out` instead, or with `sign_in_unavailable` where `sign_in()` does.

Signals: `signed_in(player)`, `sign_in_failed(reason)`, `lobby_joined(lobby)`, `lobby_updated(lobby)`, `lobby_closed(reason)`, `player_joined(peer_id, player)`, `player_left(peer_id)`, `connected()`, `connection_failed(reason)`, `server_warning(seconds, reason, message)`, `server_waking()`, `server_stopping()`, `voice_activity(peer_id, talking)`, and `voice_unavailable(reason, message)`. A dedicated server receives `server_stopping()` before WASD stops it, also when it goes to sleep without players; save the world in that handler. A save that awaits, such as one that writes in a thread, calls `delay_stop()` first and `stop_ready()` once it has finished, and the server quits once every such save has, or after 15 seconds. `server_waking()` tells a joining player's game that the server is starting, so it can say so. `lobby_closed` names why the lobby ended: `host_left`, `closed`, `replaced`, `kicked` (the host removed this player), `dropped` (the host could not connect to this player in time; joining again is allowed), `left`, or `signal_lost`.

A host that does not hear from a joining player within 30 seconds drops that player, who may join again; `kick()` instead keeps the player's account out of the lobby for good. When a player's network blocks a direct connection and the relay is off for the game, a join that times out says so in its `message`. Once connected, a player stays in the game while its connection to the WASD lobby service drops and comes back: the add-on reconnects on its own, first after 2 seconds and then less often, and the host keeps the player meanwhile. A host whose connection fails four tries in a row, about 20 seconds, ends the lobby with `signal_lost`, since WASD closes a lobby 30 seconds after its host goes.

## Voice chat

A game with voice chat names its mode as `voice` in `res://wasd_multiplayer.cfg`, which WASD Engine's multiplayer setup writes when asked for voice, or under `wasd_multiplayer/config/` in Project Settings. Voice travels over the game's own connections: each player sends their voice to peer 1, the lobby host or the dedicated server, which forwards it to the players allowed to hear it without decoding it. A Web build captures, encodes, and plays voice in the browser, with WebCodecs Opus and Web Audio, and asks for the browser's echo cancellation of all its sound (`echoCancellation: "all"`). A desktop build reads the microphone through Godot's audio input (`audio/driver/enable_input`) and uses the TwoVoip extension, which cancels the echo of the game's own sound with WebRTC's audio processing, reduces noise, evens out the level, and encodes Opus; without that extension it can't play voice.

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

- **Modes.** In `lobby` mode everyone in the session hears everyone. In `party` mode players hear the players of their own party, which peer 1 sets with `set_voice_party()`; players of no party hear each other. In `proximity` mode players hear the players within `voice_range` of their emitter (`set_voice_emitter()`), 20 units in 3D and 640 pixels in 2D by default, quieter with distance and from the side each voice comes from. Players without an emitter, as in a lobby screen, hear only each other, at full volume. A player whose emitter was freed or left the scene tree, as a character that died, is one of them; to let such a spectator hear the players near their camera, make the camera their emitter. `voice_party_radio` lets a party hear itself at any distance, at full volume. Peer 1 decides who hears whom, and the players' games take its mode, range, and radio.
- **Talking.** Voice turns on by itself as the player hosts or joins (`voice_auto_start`), and the browser, or the computer, asks about the microphone then. It stays on across lobbies and servers until `disable_voice()`, which keeps it off until `enable_voice()`. When voice can't start, or the player can only listen, as when the browser blocked the microphone, `voice_unavailable` says why. Players talk with an open microphone, which sends whenever it hears speech, starting 40 ms early so that the soft start of a word comes through, unless `mute_microphone()` muted it. `voice_push_to_talk`, or `set_voice_push_to_talk(action)`, has them hold an input action instead: the add-on maps `voice_talk` to V when the game maps nothing, and `set_voice_talking(true)` talks from an on-screen button. Each player hears at most `voice_max_speakers` players at once.
- **Mutes.** `mute_player(peer_id)` stops peer 1 sending that player's voice to this player, also after that player reconnects, while the game runs.
- **Traffic.** Voice is full-band Opus at about 32 kbit/s in 40 ms frames, about 6 KB/s for each player who talks, counting network overhead. It counts toward the relay's fair-use amount in player-hosted games and toward a dedicated server's bandwidth, about 22 MB per player-hour while someone talks. A server skips a player's voice while their connection has data waiting, and a player's game skips its own while its connection to the server does, so voice never queues behind game state.

## Configuration

`res://wasd_multiplayer.cfg`, section `[wasd]`, overrides the same keys under `wasd_multiplayer/config/` in Project Settings, and WASD Engine reads both as the add-on does; its setup and releases write `mode`, `max_players`, `api_origin`, `app_origin`, `game_id`, and `version` into the file, the setup also `voice` and `voice_party_radio` when asked for voice chat, and both `voice_auto_start=false` and `voice_push_to_talk="voice_talk"` when they replace an add-on before 1.5.0 in a game with voice chat that sets neither, so that its voice chat stays as that add-on ran it. They keep the file's other keys, sections, and comments:

| Key | Default | Meaning |
|---|---|---|
| `mode` | `"player_hosted"` | `"player_hosted"` or `"dedicated"`. |
| `max_players` | `8` | The lobby size `host_lobby()` offers by default, 2 to 16; in `dedicated` mode, how many players the server admits at once, 2 to 500. |
| `api_origin`, `app_origin` | `"https://app.wasdengine.com"` | The WASD play API, and the website whose sign-in window a game opens where no WASD game page frames it; a Web build takes that window's sign-in messages only from `app_origin`. |
| `site_origins` | Every hostname of the site at `app_origin` | The origins of the WASD website's pages, as a list or as one string of origins that commas or spaces separate. A Web build that one of their pages frames signs in through that page and sends it every later request at that page's own origin; a page of any other origin can neither sign the game in nor pose as its game page. Unset, it is `https://wasdengine.com`, `https://app.wasdengine.com`, and `https://api.wasdengine.com` when `app_origin` is one of them, else `app_origin` alone; `app_origin` always counts. |
| `game_id` | `""` | The released game's id, which Release writes. |
| `version` | `0` | The release; a Web build on WASD reads it from its own address instead. |
| `count_traffic` | `true` | Count multiplayer traffic for `stats()`. |
| `server_fps`, `server_idle_fps` | `0`, `10` | A dedicated server's frame rate while players are connected (`0` uses the physics rate) and while nobody is. |
| `voice` | `""` | Voice chat: `""` for none, or `lobby`, `party`, or `proximity`. |
| `voice_range` | `0` | How far voices carry in `proximity` mode, in world units; `0` is 20 in 3D and 640 pixels in 2D. |
| `voice_party_radio` | `false` | In `proximity` mode, a party also hears itself at any distance. |
| `voice_max_speakers` | `4` | Players one player hears at once, 1 to 16. |
| `voice_push_to_talk` | `""` | The input action held to talk, such as `"voice_talk"`; `""` sends whenever the microphone hears speech (open mic). |
| `voice_auto_start` | `true` | Voice chat turns on by itself as the player hosts or joins; `false` leaves it off until `enable_voice()`. |

WASD tooling and WASD servers set environment variables, which override the file: `WASD_PLAY_TOKEN`, or on macOS `WASD_PLAY_TOKEN_FILE`, a file that holds the token, which the add-on deletes once it read it, `WASD_API_ORIGIN`, `WASD_GAME_ID`, and `WASD_GAME_VERSION` on the desktop, and `WASD_SERVER`, `WASD_SERVER_ID`, `WASD_PORT`, `WASD_TICKET_KEY`, `WASD_STATUS_FILE`, and `WASD_CONTROL_FILE` on a server. Without a WASD game page to ask, the add-on renews its player token through the WASD play API half an hour before it expires, for up to a week after the first sign-in. A server listens on every interface, or on `WASD_BIND_ADDRESS` when set; test runs listen on `127.0.0.1` only.

## Test runs

With `WASD_MULTIPLAYER_TEST` set to `host`, `client`, or `server`, the add-on runs over a loopback WebSocket on `WASD_TEST_PORT` without WASD services, starts on its own, and uses `WASD_TEST_NAME` as the player's name. A `server` run verifies tickets when `WASD_TICKET_KEY` is set, and a `client` run joins the server when the mode is `dedicated` or `WASD_TEST_TICKET` holds a ticket (`WASD_TEST_URL` overrides the address). With `WASD_TEST_VOICE=1` in a game with voice chat, the players' voice chat turns on, by itself as they host or join or as a voice switch would, which the `voice` event's `auto` tells apart, and they talk in turn, four seconds each by the wall clock, with a made-up packet of 120 bytes every 40 ms, and `WASD_TEST_STATS` adds `voice_heard`, the packets each player heard, and `voice_gain`, how loud each voice played at most, from 0 to 1, both by speaker name; without it, voice chat stays off. The run prints `WASD_TEST_EVENT` lines (`ready`, `connected`, `player_joined`, `player_left`, `voice`, `warning`, `rejected`, `stopping`, `failed`) and, after `WASD_TEST_SECONDS` (20 by default), one `WASD_TEST_STATS` line, then quits. Each line is the prefix and a JSON object.

## Known limitations

- Online play works only on the WASD Engine website and in WASD Engine's game library. A copy of the Web build hosted elsewhere, such as the ZIP file of a Web export uploaded to another game site, can't sign players in, so its sign-in, lobbies, and server joins fail with `sign_in_unavailable` and a message that sends players to the WASD Engine website.
- Player-hosted play in a native desktop build needs the webrtc-native extension, and voice chat there the TwoVoip extension; WASD Engine's multiplayer setup puts both into player-hosted games and games with voice chat as `addons/wasd_native/`, and a desktop export or a release adds them to such a game that lacks them. A desktop test run uses the loopback WebSocket instead.
- Voice chat in a browser needs WebCodecs: Opus decoding to listen and Opus encoding to talk. A browser without the encoder can listen only, and `enable_voice()` says so with `talk_unsupported`.
- An open microphone near speakers can send the game's sound and the other players' voices back. A browser that grants `echoCancellation: "all"` cancels them, as desktop builds do with TwoVoip's echo canceller; other browsers cancel only part, so players there do better with headphones or push-to-talk.
- On a dedicated server, voice travels over the WebSocket's TCP connection, where a lost packet holds up the ones behind it; a browser drops voice that falls more than 0.4 seconds behind.
- Traffic counts cover multiplayer payloads only, not WebSocket, TLS, DTLS, or IP overhead.
- A host's lobby cannot move to another player when the host leaves.
- A desktop build's sign-in ends a week after WASD Engine started the game, when that WASD Engine sign-in ends, or when the computer sleeps past the token's expiry; start the game again from WASD Engine to play online.

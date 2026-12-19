/**
 * Voice chat of the WASD Multiplayer add-on in real Godot. In sessions, a lobby host or a dedicated server and two or
 * three players run as LibGodot processes over the add-on's loopback test mode, and with WASD_TEST_VOICE each player's
 * voice chat turns on by itself as it hosts or joins, and each player talks in turn with made-up packets. Peer 1
 * forwards each packet to the players allowed to hear it, so what each player heard, and how loud, shows the voice
 * modes at work: lobby (everyone), party (the same party only), proximity (within range, and players without an emitter
 * only with each other), the party radio of proximity mode with parties that only peer 1 sets, a player's mute, and a
 * dedicated server, which forwards without being a player. Inside one game, stand-ins for the autoload, its connection,
 * the voice backend, and TwoVoip's playback show what a session cannot: voice turned off while it starts, a player
 * still connecting, a muted microphone, the open microphone that listens for speech by default, packets out of order,
 * the party radio's mark on forwarded packets, a new range for voices already playing, peer 1's settings ending with
 * its session, and on desktop a new playback for each talk spurt, a speaker's volume, a failed playback, microphone
 * input that builds up over frames, the game's sound at the microphone's rate, and that sound kept as new as the
 * microphone's input after frames that lose input.
 *
 * Set WASD_LIBGODOT_DIR to a folder holding `godot_runner` and the LibGodot library under the name that
 * `wasdengine/libgodot/build.sh` installs: `libgodot.<macos|linuxbsd|windows>.editor.<arm64|x86_64>.<dylib|so|dll>`.
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const GODOT_PLATFORMS: Partial<Record<NodeJS.Platform, { readonly name: string; readonly suffix: string }>> = {
  darwin: { name: 'macos', suffix: 'dylib' },
  linux: { name: 'linuxbsd', suffix: 'so' },
  win32: { name: 'windows', suffix: 'dll' },
}
const GODOT_ARCHES: Partial<Record<string, string>> = { arm64: 'arm64', x64: 'x86_64' }

const runtimeDir = process.env.WASD_LIBGODOT_DIR
const platform = GODOT_PLATFORMS[process.platform]
const arch = GODOT_ARCHES[process.arch]
const library = runtimeDir === undefined || platform === undefined || arch === undefined
  ? undefined
  : join(runtimeDir, `libgodot.${platform.name}.editor.${arch}.${platform.suffix}`)
const runner = runtimeDir === undefined ? undefined : join(runtimeDir, process.platform === 'win32' ? 'godot_runner.exe' : 'godot_runner')
const godot = runner !== undefined && library !== undefined && existsSync(runner) && existsSync(library) ? { runner, library } : undefined

const ADDON = fileURLToPath(new URL('../addon/wasd_multiplayer', import.meta.url))

// Each instance runs at 30 frames per second, so a scenario's four instances leave a runner's cores to the others.
const PROJECT = 'config_version=5\n\n[application]\n\nconfig/name="VoiceTest"\nrun/main_scene="res://main.tscn"\nrun/max_fps=30\nconfig/features=PackedStringArray("4.8")\n\n[autoload]\n\nWasdMultiplayer="*res://addons/wasd_multiplayer/wasd_multiplayer.gd"\n'
const SCENE = '[gd_scene format=3]\n\n[ext_resource type="Script" path="res://main.gd" id="1"]\n\n[node name="Main" type="Node3D"]\nscript = ExtResource("1")\n'

// The game's side of each scenario (VOICE_SCENARIO): its voice mode and where each player stands, set on every game as
// players join, as a game sets them when it spawns players, and the parties, which only peer 1 sets, since its parties
// decide. In proximity, p3 has no emitter, as a player in a lobby screen.
const MAIN_SCRIPT = [
  'extends Node3D',
  '',
  'const SPOTS := {"host": Vector3(0, 0, 0), "p2": Vector3(5, 0, 0), "p3": Vector3(100, 0, 0)}',
  'const PARTIES := {"party": {"host": "red", "p2": "red", "p3": "blue"}, "radio": {"host": "red", "p3": "red"}}',
  '',
  'var scenario := OS.get_environment("VOICE_SCENARIO")',
  '',
  '',
  'func _ready() -> void:',
  '\tif scenario == "party":',
  '\t\tWasdMultiplayer.set_voice_mode("party")',
  '\telif scenario == "proximity" or scenario == "radio":',
  '\t\tWasdMultiplayer.set_voice_mode("proximity")',
  '\t\tWasdMultiplayer.set_voice_party_radio(scenario == "radio")',
  '\tWasdMultiplayer.player_joined.connect(_on_player_joined)',
  '',
  '',
  'func _on_player_joined(peer_id: int, player: Dictionary) -> void:',
  '\tvar player_name := str(player.get("name", ""))',
  '\tvar parties: Dictionary = PARTIES.get(scenario, {})',
  '\tif parties.has(player_name) and multiplayer.is_server():',
  '\t\tWasdMultiplayer.set_voice_party(peer_id, parties[player_name])',
  '\tif scenario == "radio" or (scenario == "proximity" and player_name != "p3"):',
  '\t\tvar body := Node3D.new()',
  '\t\tadd_child(body)',
  '\t\tbody.position = SPOTS.get(player_name, Vector3.ZERO)',
  '\t\tWasdMultiplayer.set_voice_emitter(peer_id, body)',
  '\tif scenario == "mute" and OS.get_environment("WASD_TEST_NAME") == "p2" and player_name == "host":',
  '\t\tWasdMultiplayer.mute_player(peer_id)',
  '',
].join('\n')

// One game without the autoload, whose script drives voice.gd and voice_native.gd.
const UNIT_PROJECT = 'config_version=5\n\n[application]\n\nconfig/name="VoiceUnit"\nrun/main_scene="res://main.tscn"\nconfig/features=PackedStringArray("4.8")\n'
const UNIT_SCENE = '[gd_scene format=3]\n\n[ext_resource type="Script" path="res://main.gd" id="1"]\n\n[node name="Main" type="Node"]\nscript = ExtResource("1")\n'

// Drives voice.gd and voice_native.gd through stand-ins and prints one VOICE_RESULT line of JSON.
const UNIT_SCRIPT = [
  'extends Node',
  '',
  'const Voice := preload("res://addons/wasd_multiplayer/internal/voice.gd")',
  'const VoiceNative := preload("res://addons/wasd_multiplayer/internal/voice_native.gd")',
  '',
  '',
  '# The autoload\'s side of voice chat: the session, its players, and what voice sends over the network.',
  'class FakeHost extends Node:',
  '\tvar session := "none"',
  '\tvar _players := {}',
  '\tvar sent: Array = []',
  '\tvar settings_sent: Array = []',
  '',
  '\tfunc role() -> String:',
  '\t\treturn session',
  '',
  '\tfunc _voice_send(peer_id: int, data: PackedByteArray) -> void:',
  '\t\tsent.append([peer_id, data[7] if data.size() > 7 else -1])',
  '',
  '\tfunc _voice_send_prefs(_prefs: Dictionary) -> void:',
  '\t\tpass',
  '',
  '\tfunc _voice_send_settings(settings: Dictionary) -> void:',
  '\t\tsettings_sent.append(settings.duplicate())',
  '',
  '',
  '# A multiplayer peer that is this game\'s connection: its peer id and whether it is open yet.',
  'class FakePeer extends MultiplayerPeerExtension:',
  '\tvar id := 3',
  '\tvar status := MultiplayerPeer.CONNECTION_CONNECTED',
  '',
  '\tfunc _get_unique_id() -> int:',
  '\t\treturn id',
  '',
  '\tfunc _get_connection_status() -> MultiplayerPeer.ConnectionStatus:',
  '\t\treturn status',
  '',
  '\tfunc _poll() -> void:',
  '\t\tpass',
  '',
  '\tfunc _get_available_packet_count() -> int:',
  '\t\treturn 0',
  '',
  '\tfunc _get_max_packet_size() -> int:',
  '\t\treturn 65536',
  '',
  '\tfunc _get_packet_script() -> PackedByteArray:',
  '\t\treturn PackedByteArray()',
  '',
  '\tfunc _put_packet_script(_buffer: PackedByteArray) -> Error:',
  '\t\treturn OK',
  '',
  '\tfunc _get_packet_channel() -> int:',
  '\t\treturn 0',
  '',
  '\tfunc _get_packet_mode() -> MultiplayerPeer.TransferMode:',
  '\t\treturn MultiplayerPeer.TRANSFER_MODE_RELIABLE',
  '',
  '\tfunc _get_packet_peer() -> int:',
  '\t\treturn 1',
  '',
  '\tfunc _set_transfer_channel(_channel: int) -> void:',
  '\t\tpass',
  '',
  '\tfunc _get_transfer_channel() -> int:',
  '\t\treturn 0',
  '',
  '\tfunc _set_transfer_mode(_mode: MultiplayerPeer.TransferMode) -> void:',
  '\t\tpass',
  '',
  '\tfunc _get_transfer_mode() -> MultiplayerPeer.TransferMode:',
  '\t\treturn MultiplayerPeer.TRANSFER_MODE_RELIABLE',
  '',
  '\tfunc _set_target_peer(_peer: int) -> void:',
  '\t\tpass',
  '',
  '\tfunc _is_server() -> bool:',
  '\t\treturn id == 1',
  '',
  '\tfunc _close() -> void:',
  '\t\tpass',
  '',
  '\tfunc _disconnect_peer(_peer: int, _force: bool) -> void:',
  '\t\tpass',
  '',
  '\tfunc _set_refuse_new_connections(_enable: bool) -> void:',
  '\t\tpass',
  '',
  '\tfunc _is_refusing_new_connections() -> bool:',
  '\t\treturn false',
  '',
  '\tfunc _is_server_relay_supported() -> bool:',
  '\t\treturn false',
  '',
  '',
  '# A voice backend that records what voice.gd asks of it; its start() takes start_frames frames, as a browser\'s',
  '# microphone prompt does.',
  'class FakeBackend extends RefCounted:',
  '\tvar start_frames := 0',
  '\tvar running := false',
  '\tvar stops := 0',
  '\tvar capture := "off"',
  '\tvar packets: Array[PackedByteArray] = []',
  '\tvar played: Array = []',
  '\tvar placed: Array = []',
  '\tvar mixes := {}',
  '',
  '\tfunc start() -> Dictionary:',
  '\t\tfor _i in start_frames:',
  '\t\t\tawait Engine.get_main_loop().process_frame',
  '\t\trunning = true',
  '\t\treturn {"ok": true, "talk": true}',
  '',
  '\tfunc stop() -> void:',
  '\t\trunning = false',
  '\t\tstops += 1',
  '',
  '\tfunc tick(_now: float) -> void:',
  '\t\tif running and capture == "on":',
  '\t\t\tpackets.append(PackedByteArray([0xF8, 1, 2]))',
  '',
  '\tfunc take_problem() -> Dictionary:',
  '\t\treturn {}',
  '',
  '\tfunc set_capture(mode: String) -> void:',
  '\t\tcapture = mode',
  '',
  '\tfunc take_packets() -> Array[PackedByteArray]:',
  '\t\tvar taken := packets',
  '\t\tpackets = []',
  '\t\treturn taken',
  '',
  '\tfunc sending() -> bool:',
  '\t\treturn running and capture == "on"',
  '',
  '\tfunc frame_flags() -> int:',
  '\t\treturn 1',
  '',
  '\tfunc play(speaker: int, seq: int, _flags: int, _data: PackedByteArray, _offset: int) -> void:',
  '\t\tplayed.append([speaker, seq])',
  '',
  '\tfunc place(speaker: int, target: Node, reach: float) -> void:',
  '\t\tplaced.append([speaker, str(target.name) if target != null else "", reach])',
  '',
  '\tfunc set_mix(speaker: int, gain: float, _pan: float) -> void:',
  '\t\tmixes[speaker] = snappedf(gain, 0.01)',
  '',
  '\tfunc remove(_speaker: int) -> void:',
  '\t\tpass',
  '',
  '\tfunc set_volume(_volume: float) -> void:',
  '\t\tpass',
  '',
  '\tfunc status() -> Dictionary:',
  '\t\treturn {}',
  '',
  '',
  '# TwoVoip\'s AudioStreamPlaybackOpus at the commit WASD Engine builds: it takes packets for one talk spurt, from',
  '# initialize() until it finishes STALE_SECONDS after its last packet, and never again. It counts the frames queued,',
  '# silence and decoded packets of 1920 frames, which nothing plays until a scenario sets queued.',
  'class FakePlayback extends RefCounted:',
  '\tvar receiving := false',
  '\tvar used := false',
  '\tvar pushes: Array = []',
  '\tvar silence: Array = []',
  '\tvar setup: Array = []',
  '\tvar queued := 0',
  '',
  '\tfunc initialize(rate: int, channels: int, frame_size: int, buffer: float, stale: float) -> Error:',
  '\t\tif used:',
  '\t\t\treturn ERR_ALREADY_IN_USE',
  '\t\tused = true',
  '\t\treceiving = true',
  '\t\tsetup = [rate, channels, frame_size, buffer, stale]',
  '\t\treturn OK',
  '',
  '\tfunc configure_playout_recovery(_target: int, _speed: float) -> Error:',
  '\t\treturn OK',
  '',
  '\tfunc push_silence(frames: int) -> int:',
  '\t\tif not receiving or frames < 0:',
  '\t\t\treturn -1',
  '\t\tif frames > 0:',
  '\t\t\tsilence.append(frames)',
  '\t\t\tqueued += frames',
  '\t\treturn frames',
  '',
  '\tfunc push_opus_packet(data: PackedByteArray, begin: int, fec: int) -> int:',
  '\t\tif not receiving:',
  '\t\t\treturn -1',
  '\t\tpushes.append([data[begin + 1], fec])',
  '\t\tqueued += 1920',
  '\t\treturn 1920',
  '',
  '\tfunc queue_length_frames() -> int:',
  '\t\treturn queued',
  '',
  '\tfunc get_playout_recovery_remaining_frames() -> int:',
  '\t\treturn 0',
  '',
  '\tfunc request_playout_recovery(_frames: int) -> int:',
  '\t\treturn 0',
  '',
  '',
  '# An AudioStreamPlayer of AudioStreamOpus: each play() starts a new playback.',
  'class FakePlayer extends Node:',
  '\tvar playbacks: Array = []',
  '',
  '\tfunc play() -> void:',
  '\t\tplaybacks.append(FakePlayback.new())',
  '',
  '\tfunc get_stream_playback() -> Object:',
  '\t\treturn playbacks.back() if not playbacks.is_empty() else null',
  '',
  '',
  '# An AudioStreamPlayer whose stream gives no playback.',
  'class FakeBrokenPlayer extends Node:',
  '\tfunc play() -> void:',
  '\t\tpass',
  '',
  '\tfunc get_stream_playback() -> Object:',
  '\t\treturn null',
  '',
  '',
  '# TwoVoip\'s conditioner, with 40 ms chunks at 48 kHz: it records the first input frame of each chunk it takes.',
  'class FakeConditioner extends RefCounted:',
  '\tvar starts: Array = []',
  '',
  '\tfunc get_input_chunk_size() -> int:',
  '\t\treturn 1920',
  '',
  '\tfunc condition(frames: PackedVector2Array, _played: PackedVector2Array) -> PackedVector2Array:',
  '\t\tstarts.append(int(frames[0].x))',
  '\t\treturn frames',
  '',
  '\tfunc get_rms() -> float:',
  '\t\treturn 0.5',
  '',
  '',
  '# TwoVoip\'s Opus encoder: one packet for each chunk.',
  'class FakeEncoder extends RefCounted:',
  '\tfunc encode_chunk(_frames: PackedVector2Array, _extra: PackedByteArray) -> PackedByteArray:',
  '\t\treturn PackedByteArray([0xF8, 1, 2])',
  '',
  '',
  '# TwoVoip\'s conditioner, with 40 ms chunks at 48 kHz: the level of each chunk is the y of its first frame.',
  'class FakeLevelConditioner extends RefCounted:',
  '\tvar level := 0.0',
  '',
  '\tfunc get_input_chunk_size() -> int:',
  '\t\treturn 1920',
  '',
  '\tfunc condition(frames: PackedVector2Array, _played: PackedVector2Array) -> PackedVector2Array:',
  '\t\tlevel = frames[0].y',
  '\t\treturn frames',
  '',
  '\tfunc get_rms() -> float:',
  '\t\treturn level',
  '',
  '',
  '# TwoVoip\'s Opus encoder: one packet for each chunk, recording the x of each chunk\'s first frame.',
  'class FakeRecordingEncoder extends RefCounted:',
  '\tvar chunks: Array = []',
  '',
  '\tfunc encode_chunk(frames: PackedVector2Array, _extra: PackedByteArray) -> PackedByteArray:',
  '\t\tchunks.append(int(frames[0].x))',
  '\t\treturn PackedByteArray([0xF8, 1, 2])',
  '',
  '',
  '# Godot\'s AudioEffectCapture: it holds up to 32767 frames of what the game played, and discards a step of the mix that',
  '# does not fit.',
  'class FakeCapture extends RefCounted:',
  '\tvar frames := PackedVector2Array()',
  '\tvar discarded := 0',
  '',
  '\tfunc mix(step: PackedVector2Array) -> void:',
  '\t\tif 32767 - frames.size() >= step.size():',
  '\t\t\tframes.append_array(step)',
  '\t\telse:',
  '\t\t\tdiscarded += step.size()',
  '',
  '\tfunc get_frames_available() -> int:',
  '\t\treturn frames.size()',
  '',
  '\tfunc get_discarded_frames() -> int:',
  '\t\treturn discarded',
  '',
  '\tfunc get_buffer(count: int) -> PackedVector2Array:',
  '\t\tif count <= 0 or count > frames.size():',
  '\t\t\treturn PackedVector2Array()',
  '\t\tvar taken := frames.slice(0, count)',
  '\t\tframes = frames.slice(count)',
  '\t\treturn taken',
  '',
  '\tfunc clear_buffer() -> void:',
  '\t\tframes.clear()',
  '',
  '',
  '# TwoVoip\'s WebRTC conditioner, with 40 ms chunks at 48 kHz: it records how far the game\'s sound that comes with each',
  '# chunk runs ahead of the chunk\'s microphone input, by the times their last frames hold, as TwoVoip lines up a short',
  '# piece of the game\'s sound with the chunk\'s end.',
  'class FakeEchoConditioner extends RefCounted:',
  '\tvar leads: Array = []',
  '\tvar chunk := 1920',
  '',
  '\tfunc get_input_chunk_size() -> int:',
  '\t\treturn chunk',
  '',
  '\tfunc condition(frames: PackedVector2Array, played: PackedVector2Array) -> PackedVector2Array:',
  '\t\tif not played.is_empty():',
  '\t\t\tleads.append(played[played.size() - 1].x - frames[frames.size() - 1].x)',
  '\t\treturn frames',
  '',
  '\tfunc get_rms() -> float:',
  '\t\treturn 0.0',
  '',
  '',
  '',
  '# The [wasd] settings that name voice, as config.gd gives them.',
  'class FakeConfig extends RefCounted:',
  '\tvar voice := "party"',
  '\tvar voice_range := 0.0',
  '\tvar voice_party_radio := false',
  '\tvar voice_max_speakers := 4',
  '\tvar voice_push_to_talk := "voice_talk"',
  '',
  '',
  'var host: FakeHost',
  'var peer: FakePeer',
  '',
  '',
  'func _ready() -> void:',
  '\t_run.call_deferred()',
  '',
  '',
  'func frames(count: int) -> void:',
  '\tfor _i in count:',
  '\t\tawait get_tree().process_frame',
  '',
  '',
  '# A packet that peer 1 forwards: from [param speaker], numbered [param seq], with [param flags].',
  'func forwarded(speaker: int, seq: int, flags := 1) -> PackedByteArray:',
  '\tvar data := PackedByteArray()',
  '\tdata.resize(8)',
  '\tdata[0] = 2',
  '\tdata.encode_u32(1, speaker)',
  '\tdata.encode_u16(5, seq)',
  '\tdata[7] = flags',
  '\tdata.append_array(PackedByteArray([0xF8, seq & 0xFF, 2]))',
  '\treturn data',
  '',
  '',
  '# A packet that a speaker sends peer 1.',
  'func spoken(seq: int, flags := 1) -> PackedByteArray:',
  '\tvar data := PackedByteArray()',
  '\tdata.resize(4)',
  '\tdata[0] = 1',
  '\tdata.encode_u16(1, seq)',
  '\tdata[3] = flags',
  '\tdata.append_array(PackedByteArray([0xF8, 1, 2]))',
  '\treturn data',
  '',
  '',
  'func emitter(at: Vector3, label: String) -> Node3D:',
  '\tvar node := Node3D.new()',
  '\tnode.name = label',
  '\tadd_child(node)',
  '\tnode.position = at',
  '\treturn node',
  '',
  '',
  '# A voice of this game in [param session] ("client" a player, "host" peer 1) as peer [param id], with a fake backend.',
  'func voice_as(session: String, id: int, backend: FakeBackend) -> Voice:',
  '\thost.session = session',
  '\thost.sent.clear()',
  '\thost.settings_sent.clear()',
  '\tpeer.id = id',
  '\tpeer.status = MultiplayerPeer.CONNECTION_CONNECTED',
  '\tvar voice := Voice.new(host)',
  '\tvoice._backend = backend',
  '\tvoice._backend_kind = "fake"',
  '\treturn voice',
  '',
  '',
  'func enable_into(voice: Voice, outcome: Dictionary, key: String) -> void:',
  '\toutcome[key] = await voice.enable()',
  '',
  '',
  'func _run() -> void:',
  '\tvar results := {}',
  '\thost = FakeHost.new()',
  '\thost.name = "Host"',
  '\tadd_child(host)',
  '\tvar api := SceneMultiplayer.new()',
  '\tget_tree().set_multiplayer(api, host.get_path())',
  '\tpeer = FakePeer.new()',
  '\tapi.multiplayer_peer = peer',
  '',
  '\t# Turning voice off while the microphone prompt is up cancels the start; off and on again ends on.',
  '\tvar backend := FakeBackend.new()',
  '\tbackend.start_frames = 5',
  '\tvar voice := voice_as("client", 3, backend)',
  '\tvar outcome := {}',
  '\tenable_into(voice, outcome, "first")',
  '\tvoice.disable()',
  '\tvar stopped_at_once := backend.stops',
  '\twhile not outcome.has("first"):',
  '\t\tawait frames(1)',
  '\tresults["off_while_starting"] = {"error": str(outcome["first"].get("error", "")), "enabled": voice.enabled,',
  '\t\t\t"running": backend.running, "stopped_at_once": stopped_at_once}',
  '\toutcome.clear()',
  '\tenable_into(voice, outcome, "again")',
  '\tvoice.disable()',
  '\tenable_into(voice, outcome, "last")',
  '\twhile not (outcome.has("again") and outcome.has("last")):',
  '\t\tawait frames(1)',
  '\tresults["off_and_on_while_starting"] = {"error": str(outcome["again"].get("error", "")),',
  '\t\t\t"last_ok": bool(outcome["last"].get("ok", false)), "enabled": voice.enabled, "running": backend.running}',
  '\tvoice.disable()',
  '',
  '\t# A player still connecting to peer 1 neither talks nor sends; once connected, it does.',
  '\tbackend = FakeBackend.new()',
  '\tvoice = voice_as("joiner", 3, backend)',
  '\tpeer.status = MultiplayerPeer.CONNECTION_CONNECTING',
  '\tvar activity: Array = []',
  '\tvoice.activity.connect(func(id: int, talking: bool) -> void: activity.append([id, talking]))',
  '\tawait voice.enable()',
  '\tvoice.talk_held = true',
  '\tfor _i in 3:',
  '\t\tvoice.tick()',
  '\tresults["connecting"] = {"capture": backend.capture, "sent": host.sent.size(), "activity": activity.duplicate()}',
  '\tpeer.status = MultiplayerPeer.CONNECTION_CONNECTED',
  '\tvoice.tick()',
  '\tvoice.tick()',
  '\tresults["connected"] = {"capture": backend.capture, "sent": host.sent.size(), "activity": activity.duplicate()}',
  '\t# A muted microphone sends nothing, even while the player holds the talk button; unmuted and let go, the open',
  '\t# microphone, the default, listens for speech.',
  '\tvoice.mic_muted = true',
  '\tvoice.tick()',
  '\tvar sent_muted := host.sent.size()',
  '\tfor _i in 3:',
  '\t\tvoice.tick()',
  '\tresults["muted"] = {"capture": backend.capture, "sent": host.sent.size() - sent_muted,',
  '\t\t\t"activity": activity.duplicate(), "status": voice.status().get("muted")}',
  '\tvoice.mic_muted = false',
  '\tvoice.talk_held = false',
  '\tvoice.tick()',
  '\tresults["open_mic"] = {"capture": backend.capture, "push_to_talk": voice.push_to_talk}',
  '\tvoice.disable()',
  '',
  '\t# A packet older than the last one heard from that speaker in the same talk spurt is dropped.',
  '\tbackend = FakeBackend.new()',
  '\tvoice = voice_as("client", 3, backend)',
  '\tawait voice.enable()',
  '\tfor seq in [10, 12, 11, 13, 13]:',
  '\t\tvoice.on_packet(1, forwarded(5, seq))',
  '\tfor seq in [65535, 0, 65534, 1]:',
  '\t\tvoice.on_packet(1, forwarded(6, seq))',
  '\tawait get_tree().create_timer(0.7).timeout',
  '\tvoice.on_packet(1, forwarded(5, 3))',
  '\tresults["played"] = backend.played.duplicate()',
  '\tvoice.disable()',
  '',
  '\t# Peer 1 marks the voices that a listener hears over the party radio, and only those.',
  '\tbackend = FakeBackend.new()',
  '\tvoice = voice_as("host", 1, backend)',
  '\tfor id in [1, 2, 3, 4]:',
  '\t\thost._players[id] = {"id": "player%d" % id, "name": "P%d" % id}',
  '\tvoice.set_mode("proximity")',
  '\tvoice.set_party_radio(true)',
  '\tvoice.set_party(2, "red")',
  '\tvoice.set_party(3, "red")',
  '\tvoice.set_emitter(2, emitter(Vector3(0, 0, 0), "Two"))',
  '\tvoice.set_emitter(3, emitter(Vector3(100, 0, 0), "Three"))',
  '\tvoice.set_emitter(4, emitter(Vector3(5, 0, 0), "Four"))',
  '\tvoice.on_prefs(3, {"listening": true})',
  '\tvoice.on_prefs(4, {"listening": true})',
  '\tvoice.on_packet(2, spoken(7, 1 | 4))',
  '\tresults["forwarded_flags"] = host.sent.duplicate()',
  '',
  '\t# Players without an emitter, as in a lobby screen, hear only each other; a freed emitter counts as none.',
  '\tvoice.set_party_radio(false)',
  '\tvoice.set_emitter(3, emitter(Vector3(5, 0, 0), "ThreeNear"))',
  '\tfor id in [5, 6]:',
  '\t\thost._players[id] = {"id": "player%d" % id, "name": "P%d" % id}',
  '\tfor id in [2, 5, 6]:',
  '\t\tvoice.on_prefs(id, {"listening": true})',
  '\tvar hears := {}',
  '\tfor pair in [[3, 2], [5, 2], [2, 5], [5, 6], [6, 5]]:',
  '\t\thears["%d hears %d" % pair] = voice._hears(pair[0], pair[1])',
  '\tvoice._emitter(4).free()',
  '\tfor pair in [[5, 4], [2, 4]]:',
  '\t\thears["%d hears %d after 4\'s emitter was freed" % pair] = voice._hears(pair[0], pair[1])',
  '\tresults["hears"] = hears',
  '\thost._players.clear()',
  '',
  '\t# A player\'s game plays a voice that peer 1 marked as radio from no place, at full volume, and the others from',
  '\t# their speaker\'s emitter.',
  '\tbackend = FakeBackend.new()',
  '\tvoice = voice_as("client", 3, backend)',
  '\tvoice.on_settings({"mode": "proximity", "range": 0.0, "party_radio": true, "max_speakers": 4})',
  '\tvoice.set_emitter(3, emitter(Vector3(0, 0, 0), "Own"))',
  '\tvoice.set_emitter(5, emitter(Vector3(100, 0, 0), "Five"))',
  '\tvoice.set_emitter(6, emitter(Vector3(100, 0, 0), "Six"))',
  '\tawait voice.enable()',
  '\tvoice.on_packet(1, forwarded(5, 1, 1 | 4))',
  '\tvoice.on_packet(1, forwarded(6, 1, 1))',
  '\tvoice.tick()',
  '\tresults["radio_placed"] = backend.placed.duplicate()',
  '\tresults["radio_mixes"] = [backend.mixes.get(5), backend.mixes.get(6)]',
  '\tvoice.disable()',
  '',
  '\t# A new range reaches the voices a player already hears.',
  '\tbackend = FakeBackend.new()',
  '\tvoice = voice_as("client", 3, backend)',
  '\tvoice.on_settings({"mode": "proximity", "range": 0.0, "party_radio": false, "max_speakers": 4})',
  '\tvoice.set_emitter(3, emitter(Vector3(0, 0, 0), "Me"))',
  '\tvoice.set_emitter(5, emitter(Vector3(10, 0, 0), "Ten"))',
  '\tawait voice.enable()',
  '\tvoice.on_packet(1, forwarded(5, 1))',
  '\tvoice.tick()',
  '\tvoice.on_settings({"mode": "proximity", "range": 30.0, "party_radio": false, "max_speakers": 4})',
  '\tvoice.tick()',
  '\tvoice.tick()',
  '\tresults["range_placed"] = backend.placed.duplicate()',
  '\tvoice.disable()',
  '',
  '\t# Peer 1\'s settings last as long as its session: then this game\'s own come back, which it forwards as peer 1.',
  '\tbackend = FakeBackend.new()',
  '\tvoice = voice_as("client", 3, backend)',
  '\tvoice.configure(FakeConfig.new())',
  '\tvoice.set_range(12.0)',
  '\tvoice.on_settings({"mode": "proximity", "range": 30.0, "party_radio": true, "max_speakers": 2})',
  '\tvar own_settings := {"in_session": [voice.mode, voice.range_override, voice.party_radio, voice.max_speakers]}',
  '\tvoice.session_ended()',
  '\town_settings["after"] = [voice.mode, voice.range_override, voice.party_radio, voice.max_speakers]',
  '\thost.session = "host"',
  '\tvoice.roster_changed()',
  '\town_settings["forwarded"] = host.settings_sent.duplicate()',
  '\tresults["own_settings"] = own_settings',
  '',
  '\t# Desktop playback: each talk spurt plays through a new playback of the speaker\'s player.',
  '\tvar native := VoiceNative.new(host)',
  '\tvar player := FakePlayer.new()',
  '\tadd_child(player)',
  '\tplayer.play()',
  '\tvar first: FakePlayback = player.get_stream_playback()',
  '\tfirst.initialize(48000, 1, 1920, 1.0, 1.0)',
  '\tnative._speakers[5] = {"target": null, "ms": 40, "seq": -1, "player": weakref(player),',
  '\t\t\t"playback": first}',
  '\tnative.play(5, 1, 1, forwarded(5, 1), 8)',
  '\tnative.play(5, 3, 1, forwarded(5, 3), 8)',
  '\tfirst.receiving = false',
  '\tnative.play(5, 4, 1, forwarded(5, 4), 8)',
  '\tnative.play(5, 5, 1, forwarded(5, 5), 8)',
  '\tvar second: FakePlayback = player.get_stream_playback()',
  '\tresults["spurts"] = {"playbacks": player.playbacks.size(), "first": first.pushes,',
  '\t\t\t"second": second.pushes if second != first else [], "setup": second.setup if second != first else [],',
  '\t\t\t"silence": second.silence if second != first else []}',
  '',
  '\t# Desktop playback: a player out of the scene tree, under an emitter that left it, starts no playback and reports',
  '\t# no problem; back in the tree, it plays the next talk spurt.',
  '\tsecond.receiving = false',
  '\tremove_child(player)',
  '\tnative.play(5, 9, 1, forwarded(5, 9), 8)',
  '\tresults["outside_tree"] = {"playbacks": player.playbacks.size(), "problem": native.take_problem()}',
  '\tadd_child(player)',
  '\tnative.play(5, 10, 1, forwarded(5, 10), 8)',
  '\tresults["outside_tree"]["playbacks_back_in_tree"] = player.playbacks.size()',
  '',
  '\t# Desktop playback: up to MAX_CONCEALED packets lost within a talk spurt play as Opus\'s concealment, the last rebuilt',
  '\t# from the next packet\'s copy of it, also across the wrap of sequence numbers; a longer gap plays nothing in its',
  '\t# place. A packet that finds the queue run dry, as after a pause within the spurt, plays after silence.',
  '\tvar concealing := VoiceNative.new(host)',
  '\tvar lossy := FakePlayer.new()',
  '\tadd_child(lossy)',
  '\tlossy.play()',
  '\tvar lossy_playback: FakePlayback = lossy.get_stream_playback()',
  '\tlossy_playback.initialize(48000, 1, 1920, 1.0, 1.0)',
  '\tlossy_playback.push_silence(4800)',
  '\tconcealing._speakers[8] = {"target": null, "ms": 40, "seq": -1, "player": weakref(lossy),',
  '\t\t\t"playback": lossy_playback}',
  '\tfor seq in [65534, 1, 4, 8, 13]:',
  '\t\tconcealing.play(8, seq, 1, forwarded(8, seq), 8)',
  '\tlossy_playback.queued = 0',
  '\tconcealing.play(8, 14, 1, forwarded(8, 14), 8)',
  '\tresults["concealed"] = {"pushes": lossy_playback.pushes, "silence": lossy_playback.silence}',
  '',
  '\t# Desktop playback: a place under the same node keeps the speaker\'s player, which plays as loud as voice.gd\'s mix',
  '\t# and the voice volume say, while Godot\'s 2D and 3D players only pan.',
  '\tvar body := emitter(Vector3(10, 0, 0), "Body")',
  '\tvar mixing := VoiceNative.new(host)',
  '\tvar positional := VoiceNative._new_player(body) as AudioStreamPlayer3D',
  '\tbody.add_child(positional)',
  '\tvar playing := FakePlayback.new()',
  '\tplaying.initialize(48000, 1, 1920, 1.0, 1.0)',
  '\tmixing._speakers[6] = {"target": weakref(body), "ms": 40, "seq": -1, "gain": 1.0, "player": weakref(positional),',
  '\t\t\t"playback": playing}',
  '\tmixing.place(6, body, 30.0)',
  '\tvar kept := is_instance_valid(positional) and not positional.is_queued_for_deletion()',
  '\tvar volumes: Array = []',
  '\tmixing.set_mix(6, 0.25, 0.0)',
  '\tvolumes.append(snappedf(positional.volume_db, 0.01))',
  '\tmixing.set_volume(2.0)',
  '\tvolumes.append(snappedf(positional.volume_db, 0.01))',
  '\tmixing.set_mix(6, 0.0, 0.0)',
  '\tvolumes.append(snappedf(positional.volume_db, 0.01))',
  '\tvar plane := Node2D.new()',
  '\tvar flat := VoiceNative._new_player(plane) as AudioStreamPlayer2D',
  '\tresults["mix"] = {"kept": kept, "volumes": volumes,',
  '\t\t\t"3d": [positional.attenuation_model == AudioStreamPlayer3D.ATTENUATION_DISABLED, positional.max_distance,',
  '\t\t\t\t\tpositional.attenuation_filter_db, positional.max_db],',
  '\t\t\t"2d": [flat.attenuation, is_inf(flat.max_distance)]}',
  '\tflat.free()',
  '\tplane.free()',
  '',
  '\t# Desktop playback that fails tells voice.gd whether the microphone still talks.',
  '\tvar failing := VoiceNative.new(host)',
  '\tvar talks: Array = []',
  '\tfor microphone in [false, true]:',
  '\t\tif microphone:',
  '\t\t\tfailing._conditioner = FakeConditioner.new()',
  '\t\tvar broken := FakeBrokenPlayer.new()',
  '\t\tadd_child(broken)',
  '\t\tfailing._speakers[7] = {"target": null, "ms": 40, "seq": -1, "gain": 1.0, "player": weakref(broken)}',
  '\t\tfailing.play(7, 1, 1, forwarded(7, 1), 8)',
  '\t\ttalks.append(failing.take_problem().get("talk"))',
  '\tfailing._conditioner = null',
  '\tresults["playback_failed_talk"] = talks',
  '',
  '\t# Desktop capture: microphone input builds up over frames into whole chunks, as Godot\'s input buffer holds less',
  '\t# than one; of a backlog, only the newest MAX_CHUNKS chunks are encoded.',
  '\tvar capturing := VoiceNative.new(host)',
  '\tvar conditioner := FakeConditioner.new()',
  '\tcapturing._conditioner = conditioner',
  '\tcapturing._encoder = FakeEncoder.new()',
  '\tcapturing.set_capture("on")',
  '\tvar piece := PackedVector2Array()',
  '\tpiece.resize(512)',
  '\tvar per_frame: Array = []',
  '\tfor _i in 15:',
  '\t\tcapturing._input += piece',
  '\t\tcapturing._encode_input(0.0)',
  '\t\tper_frame.append(capturing.take_packets().size())',
  '\tvar backlog := PackedVector2Array()',
  '\tbacklog.resize(1920 * 10 + 100)',
  '\tfor i in backlog.size():',
  '\t\tbacklog[i] = Vector2(i, 0)',
  '\tconditioner.starts.clear()',
  '\tcapturing._input = backlog',
  '\tcapturing._encode_input(0.0)',
  '\tresults["capture"] = {"per_frame": per_frame, "backlog": conditioner.starts, "left": capturing._input.size(),',
  '\t\t\t"sent": capturing.take_packets().size(), "sending": capturing.sending()}',
  '\tcapturing._conditioner = null',
  '',
  '\t# Desktop open microphone: it sends the chunk it held back before the chunk whose level opened it, and drops the',
  '\t# chunk it held back when the capture mode changes. Chunk k comes at times[k] seconds, at a level of 0.5 if loud,',
  '\t# else 0.005.',
  '\tvar opening := VoiceNative.new(host)',
  '\tvar recording := FakeRecordingEncoder.new()',
  '\topening._conditioner = FakeLevelConditioner.new()',
  '\topening._encoder = recording',
  '\topening.set_capture("vad")',
  '\tvar loud := [3, 7, 9]',
  '\tvar times := [0.0, 0.04, 0.08, 0.12, 0.16, 1.0, 1.04, 1.08, 2.0, 2.04]',
  '\tfor k in times.size():',
  '\t\tif k == 9:',
  '\t\t\topening.set_capture("off")',
  '\t\t\topening.set_capture("vad")',
  '\t\tvar chunk_frames := PackedVector2Array()',
  '\t\tchunk_frames.resize(1920)',
  '\t\tchunk_frames.fill(Vector2(k, 0.5 if k in loud else 0.005))',
  '\t\topening._input = chunk_frames',
  '\t\topening._encode_input(times[k])',
  '\tresults["preroll"] = {"encoded": recording.chunks, "sending": opening.sending()}',
  '\topening._conditioner = null',
  '',
  '\t# Desktop echo cancellation: the game\'s sound comes to the conditioner at the microphone\'s rate.',
  '\tvar ramp := PackedVector2Array()',
  '\tramp.resize(1920)',
  '\tfor i in ramp.size():',
  '\t\tramp[i] = Vector2(i, -i)',
  '\tvar down := VoiceNative._resample(ramp, 48000.0, 16000.0, 640)',
  '\tvar up := VoiceNative._resample(ramp.slice(0, 1764), 44100.0, 48000.0, 1920)',
  '\tvar resampled := {"down": [down.size(), down[1].x, down[639].x, down[639].y],',
  '\t\t\t"up": [up.size(), snappedf(up[1].x, 0.001), up[1919].x],',
  '\t\t\t"limited": VoiceNative._resample(ramp, 48000.0, 48000.0, 1000).size(),',
  '\t\t\t"empty": VoiceNative._resample(PackedVector2Array(), 44100.0, 48000.0, 1920).size()}',
  '\tvar game_sound := AudioEffectCapture.new()',
  '\tgame_sound.buffer_length = 0.5',
  '\tAudioServer.add_bus_effect(0, game_sound)',
  '\tfor _i in 40:',
  '\t\tif game_sound.get_frames_available() >= 4000:',
  '\t\t\tbreak',
  '\t\tawait get_tree().create_timer(0.05).timeout',
  '\tvar echo := VoiceNative.new(host)',
  '\techo._render = game_sound',
  '\techo._input_rate = 16000.0',
  '\tvar at_low_rate := echo._take_played(640).size()',
  '\techo._input_rate = AudioServer.get_mix_rate()',
  '\tresampled["played"] = [at_low_rate, echo._take_played(1000).size()]',
  '\techo._render = null',
  '\tAudioServer.remove_bus_effect(0, AudioServer.get_bus_effect_count(0) - 1)',
  '\tresults["resample"] = resampled',
  '',
  '\t# Desktop echo cancellation: the game\'s sound reaches the echo canceller no later than the microphone input it goes',
  '\t# with, from the microphone\'s first input, 300 ms after the capture started, on, and after frames that stall 50 ms or',
  '\t# 300 ms, which lose input from Godot\'s input buffer of 2048 frames, or 1 second, which also fills the capture. Sound',
  '\t# holds the time it was heard or played, in frames; the audio device takes and gives 512 frames at a time.',
  '\tvar aligning := VoiceNative.new(host)',
  '\tvar leads := FakeEchoConditioner.new()',
  '\tvar game_sound_capture := FakeCapture.new()',
  '\taligning._conditioner = leads',
  '\taligning._encoder = FakeEncoder.new()',
  '\taligning._render = game_sound_capture',
  '\tvar rate := AudioServer.get_mix_rate()',
  '\taligning._input_rate = rate',
  '\taligning._input_ring = 2048',
  '\tvar stalls := {60: 0.05, 120: 0.3, 180: 1.0}',
  '\tvar heard_from := roundi(rate * 0.3)',
  '\tvar clock := 0.0',
  '\tvar mixed := 0',
  '\tvar heard := 0',
  '\tvar phases: Array = [[], [], [], []]',
  '\tfor frame in 240:',
  '\t\tclock += rate / 60.0 + rate * float(stalls.get(frame, 0.0))',
  '\t\twhile mixed <= clock:',
  '\t\t\tvar step := PackedVector2Array()',
  '\t\t\tstep.resize(512)',
  '\t\t\tfor i in 512:',
  '\t\t\t\tstep[i] = Vector2(mixed + i, 0)',
  '\t\t\tgame_sound_capture.mix(step)',
  '\t\t\tmixed += 512',
  '\t\tvar spoken := maxi(floori((clock - heard_from) / 512.0), 0) * 512',
  '\t\tvar waiting := (spoken - heard) % 2048',
  '\t\tvar arrived := PackedVector2Array()',
  '\t\tarrived.resize(waiting)',
  '\t\tfor i in waiting:',
  '\t\t\tarrived[i] = Vector2(heard_from + spoken - waiting + i, 0)',
  '\t\theard = spoken',
  '\t\tvar before := leads.leads.size()',
  '\t\taligning._take_input(arrived, roundi(clock / rate * 1000000.0), clock / rate)',
  '\t\tphases[frame / 60].append_array(leads.leads.slice(before))',
  '\tvar alignment: Array = []',
  '\tfor phase: Array in phases:',
  '\t\tvar least: float = phase.min()',
  '\t\tvar most: float = phase.max()',
  '\t\talignment.append([phase.size(), snappedf(least / rate * 1000.0, 0.1), snappedf(most / rate * 1000.0, 0.1)])',
  '\taligning._render = null',
  '\taligning._conditioner = null',
  '\tresults["alignment"] = alignment',
  '',
  '\t# A microphone of 16 kHz that gives 512 frames every 32 ms, longer than the game\'s frames of 25 ms, into Godot\'s input',
  '\t# buffer of 1024 frames loses no input, so once the first alignment window closed, 1.3 s in, the game\'s sound runs the',
  '\t# same time ahead of each chunk of 640 frames.',
  '\tvar slow := VoiceNative.new(host)',
  '\tvar slow_leads := FakeEchoConditioner.new()',
  '\tslow_leads.chunk = 640',
  '\tvar slow_capture := FakeCapture.new()',
  '\tslow._conditioner = slow_leads',
  '\tslow._encoder = FakeEncoder.new()',
  '\tslow._render = slow_capture',
  '\tslow._input_rate = 16000.0',
  '\tslow._input_ring = 1024',
  '\tvar slow_clock := 0.0',
  '\tvar slow_mixed := 0',
  '\tvar slow_heard := 0',
  '\tvar slow_phases: Array = [[], [], []]',
  '\tfor frame in 120:',
  '\t\tslow_clock += 0.025',
  '\t\twhile slow_mixed <= slow_clock * rate:',
  '\t\t\tvar slow_step := PackedVector2Array()',
  '\t\t\tslow_step.resize(512)',
  '\t\t\tfor i in 512:',
  '\t\t\t\tslow_step[i] = Vector2(slow_mixed + i, 0)',
  '\t\t\tslow_capture.mix(slow_step)',
  '\t\t\tslow_mixed += 512',
  '\t\tvar slow_spoken := maxi(floori((slow_clock - 0.3) * 16000.0 / 512.0), 0) * 512',
  '\t\tvar slow_waiting := (slow_spoken - slow_heard) % 1024',
  '\t\tvar slow_arrived := PackedVector2Array()',
  '\t\tslow_arrived.resize(slow_waiting)',
  '\t\tfor i in slow_waiting:',
  '\t\t\tslow_arrived[i] = Vector2((4800 + slow_spoken - slow_waiting + i) * rate / 16000.0, 0)',
  '\t\tslow_heard = slow_spoken',
  '\t\tvar slow_before := slow_leads.leads.size()',
  '\t\tslow._take_input(slow_arrived, roundi(slow_clock * 1000000.0), slow_clock)',
  '\t\tslow_phases[frame / 40].append_array(slow_leads.leads.slice(slow_before))',
  '\tvar steady: Array = []',
  '\tfor phase: Array in slow_phases:',
  '\t\tvar slow_least: float = phase.min()',
  '\t\tvar slow_most: float = phase.max()',
  '\t\tsteady.append([phase.size(), snappedf(slow_least / rate * 1000.0, 0.1), snappedf(slow_most / rate * 1000.0, 0.1)])',
  '\tslow._render = null',
  '\tslow._conditioner = null',
  '\tresults["slow_alignment"] = steady',
  '',
  '',
  '\tprint("VOICE_RESULT " + JSON.stringify(results))',
  '\tget_tree().quit()',
].join('\n')

interface Instance {
  readonly name: string
  readonly env: Readonly<Record<string, string>>
  readonly delayMs: number
}

interface Heard {
  readonly role: string
  /** Whether the instance's voice chat was on by itself once it hosted or joined, as its `voice` event says. */
  readonly auto?: boolean
  /** Packets heard, by speaker name. */
  readonly heard: Readonly<Record<string, number>>
  /** The loudest each speaker played, from 0 to 1, by speaker name. */
  readonly gain: Readonly<Record<string, number>>
}

/** A free loopback TCP port. */
async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
  if (address === null || typeof address === 'string') throw new Error('no port')
  return address.port
}

/** Run one Godot instance of the project with `env` added; resolves with its output once it quits or is killed. */
function runInstance(
  tools: { readonly runner: string; readonly library: string }, dir: string, instance: Instance, timeoutMs: number,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('WASD_')))
    const start = (): void => {
      const child = spawn(tools.runner, ['--libgodot', tools.library, '--', '--headless', '--path', dir], {
        env: { ...inherited, ...instance.env }, stdio: ['ignore', 'pipe', 'pipe'],
      })
      let output = ''
      child.stdout.on('data', (chunk: Buffer) => { output += chunk.toString() })
      child.stderr.on('data', (chunk: Buffer) => { output += chunk.toString() })
      const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs)
      child.on('error', (error) => {
        clearTimeout(timer)
        reject(error)
      })
      child.on('close', () => {
        clearTimeout(timer)
        resolve(output)
      })
    }
    setTimeout(start, instance.delayMs)
  })
}

/**
 * Run one scenario: a project of the add-on with `cfg`, peer 1 and the players, each talking in turn.
 * @returns what each instance heard, by its name.
 */
async function scenario(
  tools: { readonly runner: string; readonly library: string }, folders: string[], name: string, cfg: string, dedicated: boolean,
): Promise<Record<string, Heard>> {
  const dir = await mkdtemp(join(tmpdir(), `dsh-wasd-voice-${name}-`))
  folders.push(dir)
  await cp(ADDON, join(dir, 'addons', 'wasd_multiplayer'), { recursive: true })
  await writeFile(join(dir, 'project.godot'), PROJECT)
  await writeFile(join(dir, 'main.tscn'), SCENE)
  await writeFile(join(dir, 'main.gd'), MAIN_SCRIPT)
  await writeFile(join(dir, 'wasd_multiplayer.cfg'), cfg)
  const port = String(await freePort())
  const shared = { WASD_TEST_PORT: port, WASD_TEST_VOICE: '1', VOICE_SCENARIO: name }
  // Every player gets at least one four-second turn while all are connected: turns rotate by the wall clock.
  const instances: Instance[] = dedicated
    ? [
      { name: 'server', delayMs: 0, env: { ...shared, WASD_MULTIPLAYER_TEST: 'server', WASD_SERVER: '1', WASD_TEST_NAME: 'server', WASD_TEST_SECONDS: '24' } },
      ...['host', 'p2', 'p3'].map((player, index) => ({
        name: player, delayMs: 4000 + index * 250, env: { ...shared, WASD_MULTIPLAYER_TEST: 'client', WASD_TEST_NAME: player, WASD_TEST_SECONDS: '18' },
      })),
    ]
    : [
      { name: 'host', delayMs: 0, env: { ...shared, WASD_MULTIPLAYER_TEST: 'host', WASD_TEST_NAME: 'host', WASD_TEST_SECONDS: '22' } },
      ...['p2', 'p3'].map((player, index) => ({
        name: player, delayMs: 3000 + index * 250, env: { ...shared, WASD_MULTIPLAYER_TEST: 'client', WASD_TEST_NAME: player, WASD_TEST_SECONDS: '18' },
      })),
    ]
  const outputs = await Promise.all(instances.map(instance => runInstance(tools, dir, instance, 60_000)))
  const result: Record<string, Heard> = {}
  instances.forEach((instance, index) => {
    const output = outputs[index] ?? ''
    const line = output.split('\n').find(entry => entry.startsWith('WASD_TEST_STATS '))
    if (line === undefined) throw new Error(`${name}/${instance.name} printed no stats:\n${output.slice(-2000)}`)
    const stats = JSON.parse(line.slice('WASD_TEST_STATS '.length)) as {
      role: string
      voice_heard?: Record<string, number>
      voice_gain?: Record<string, number>
    }
    const voice = output.split('\n').filter(entry => entry.startsWith('WASD_TEST_EVENT '))
      .map(entry => JSON.parse(entry.slice('WASD_TEST_EVENT '.length)) as { event?: string; auto?: boolean })
      .find(event => event.event === 'voice')
    result[instance.name] = {
      role: stats.role, heard: stats.voice_heard ?? {}, gain: stats.voice_gain ?? {},
      ...voice?.auto === undefined ? {} : { auto: voice.auto },
    }
  })
  return result
}

/** The speakers an instance heard, sorted. */
function speakers(heard: Heard | undefined): string[] {
  return Object.entries(heard?.heard ?? {}).filter(([, packets]) => packets > 0).map(([speaker]) => speaker).sort()
}

describe.skipIf(godot === undefined)('voice chat of the WASD Multiplayer add-on on the real LibGodot runner', () => {
  const folders: string[] = []
  afterAll(async () => { await Promise.all(folders.map(folder => rm(folder, { recursive: true, force: true }))) })

  it('forwards each voice to the players its mode lets hear it, and to nobody who muted the speaker', async () => {
    if (godot === undefined) return
    const hosted = '[wasd]\n\nmode="player_hosted"\nvoice="lobby"\n'
    // Three scenarios at a time; the game's script sets each one's mode.
    const [lobby, party, proximity] = await Promise.all([
      scenario(godot, folders, 'lobby', hosted, false),
      scenario(godot, folders, 'party', hosted, false),
      scenario(godot, folders, 'proximity', hosted, false),
    ])
    const [radio, mute, server] = await Promise.all([
      scenario(godot, folders, 'radio', hosted, false),
      scenario(godot, folders, 'mute', hosted, false),
      scenario(godot, folders, 'server', '[wasd]\n\nmode="dedicated"\nvoice="lobby"\n', true),
    ])
    const heard = (result: Record<string, Heard>): Record<string, string[]> =>
      Object.fromEntries(Object.entries(result).map(([name, entry]) => [name, speakers(entry)]))
    const gains = (result: Record<string, Heard>): Record<string, Readonly<Record<string, number>>> =>
      Object.fromEntries(Object.entries(result).map(([name, entry]) => [name, entry.gain]))
    const autos = (result: Record<string, Heard>): Record<string, boolean | undefined> =>
      Object.fromEntries(Object.entries(result).map(([name, entry]) => [name, entry.auto]))
    // Each player's voice chat was on as soon as it hosted or joined, with no voice switch pressed.
    expect(autos(lobby)).toEqual({ host: true, p2: true, p3: true })
    expect(autos(server)).toEqual({ server: undefined, host: true, p2: true, p3: true })
    // Everyone hears everyone else in a lobby.
    expect(heard(lobby)).toEqual({ host: ['p2', 'p3'], p2: ['host', 'p3'], p3: ['host', 'p2'] })
    // The host and p2 share the red party; p3 is alone in blue.
    expect(heard(party)).toEqual({ host: ['p2'], p2: ['host'], p3: [] })
    // p2 stands 5 units from the host, within the default 20, where a voice plays at 0.4 of full volume; p3 has no
    // emitter, so it hears and is heard only by players without one, and there are none.
    expect(heard(proximity)).toEqual({ host: ['p2'], p2: ['host'], p3: [] })
    expect(gains(proximity)).toEqual({ host: { p2: 0.4 }, p2: { host: 0.4 }, p3: {} })
    // The party radio carries the red party's voices, the host's and p3's, at any distance and at full volume, though
    // only peer 1 knows the parties; p3 stands 100 units away, out of p2's range.
    expect(heard(radio)).toEqual({ host: ['p2', 'p3'], p2: ['host'], p3: ['host'] })
    expect(gains(radio)).toEqual({ host: { p2: 0.4, p3: 1 }, p2: { host: 0.4 }, p3: { host: 1 } })
    // p2 muted the host; the host's voice still reaches p3.
    expect(heard(mute)).toEqual({ host: ['p2', 'p3'], p2: ['p3'], p3: ['host', 'p2'] })
    // A dedicated server forwards between its players and hears nothing itself.
    expect(heard(server)).toEqual({ server: [], host: ['p2', 'p3'], p2: ['host', 'p3'], p3: ['host', 'p2'] })
  }, 180_000)
})

describe.skipIf(godot === undefined)('voice chat of the WASD Multiplayer add-on inside one game on the real LibGodot runner', () => {
  const folders: string[] = []
  let results: Record<string, unknown> = {}
  beforeAll(async () => {
    if (godot === undefined) return
    const dir = await mkdtemp(join(tmpdir(), 'dsh-wasd-voice-unit-'))
    folders.push(dir)
    await cp(ADDON, join(dir, 'addons', 'wasd_multiplayer'), { recursive: true })
    await writeFile(join(dir, 'project.godot'), UNIT_PROJECT)
    await writeFile(join(dir, 'main.tscn'), UNIT_SCENE)
    await writeFile(join(dir, 'main.gd'), UNIT_SCRIPT)
    const output = await runInstance(godot, dir, { name: 'unit', env: {}, delayMs: 0 }, 60_000)
    const line = output.split('\n').find(entry => entry.startsWith('VOICE_RESULT '))
    if (line === undefined) throw new Error(`the game printed no result:\n${output.slice(-2000)}`)
    results = JSON.parse(line.slice('VOICE_RESULT '.length)) as Record<string, unknown>
  }, 90_000)
  afterAll(async () => { await Promise.all(folders.map(folder => rm(folder, { recursive: true, force: true }))) })

  it('stops and cancels a start that voice was turned off during, as while a browser asks about the microphone', () => {
    expect(results['off_while_starting']).toEqual({ error: 'cancelled', enabled: false, running: false, stopped_at_once: 1 })
    // Off and on again while the first start runs: the first resolves as cancelled, the second turns voice on.
    expect(results['off_and_on_while_starting']).toEqual({ error: 'cancelled', last_ok: true, enabled: true, running: true })
  })

  it('neither talks nor sends while the connection to peer 1 is still opening', () => {
    expect(results['connecting']).toEqual({ capture: 'off', sent: 0, activity: [] })
    expect(results['connected']).toEqual({ capture: 'on', sent: 1, activity: [[3, true]] })
  })

  it('sends nothing while the player muted their microphone, and listens for speech with the open microphone by default', () => {
    expect(results['muted']).toEqual({ capture: 'off', sent: 0, activity: [[3, true], [3, false]], status: true })
    expect(results['open_mic']).toEqual({ capture: 'vad', push_to_talk: '' })
  })

  it('drops a packet no newer than the last one heard from its speaker within a talk spurt', () => {
    // [speaker, sequence number] of each packet played. Speaker 5 sent 10, 12, 11, 13, 13; speaker 6 counted through
    // the wrap, 65535, 0, 65534, 1; speaker 5's 3 came 0.7 seconds later, once that speaker counted as silent.
    expect(results['played']).toEqual([[5, 10], [5, 12], [5, 13], [6, 65535], [6, 0], [6, 1], [5, 3]])
  })

  it('marks the voices a listener hears over the party radio, and plays those from no place at full volume', () => {
    // [listener, flags] of each packet peer 1 forwarded from red player 2, whose own packet set the radio flag (4):
    // red player 3, 100 units away, hears it over the radio; player 4, 5 units away and in no party, does not.
    expect(results['forwarded_flags']).toEqual([[3, 5], [4, 1]])
    // On a player's game, speaker 5's packets carry the radio flag and speaker 6's do not; both stand 100 units away.
    expect(results['radio_placed']).toEqual([[6, 'Six', 20]])
    expect(results['radio_mixes']).toEqual([1, 0])
  })

  it('lets players without an emitter, or whose emitter was freed, hear only each other in proximity mode', () => {
    // Players 2 and 3 stand 5 units apart; players 5 and 6 have no emitter; player 4 stood with an emitter until it was
    // freed.
    expect(results['hears']).toEqual({
      '3 hears 2': true,
      '5 hears 2': false,
      '2 hears 5': false,
      '5 hears 6': true,
      '6 hears 5': true,
      "5 hears 4 after 4's emitter was freed": true,
      "2 hears 4 after 4's emitter was freed": false,
    })
  })

  it('gives a new proximity range to the voices a player already hears', () => {
    // [speaker, emitter name, range] of each place the backend heard of.
    expect(results['range_placed']).toEqual([[5, 'Ten', 20], [5, 'Ten', 30]])
  })

  it("takes peer 1's settings for its session only, and forwards with its own when it is peer 1 next", () => {
    // [mode, range, party radio, most speakers]: the game's own are party voice and a range of 12 it set.
    expect(results['own_settings']).toEqual({
      in_session: ['proximity', 30, true, 2],
      after: ['party', 12, false, 4],
      forwarded: [{ mode: 'party', range: 12, party_radio: false, max_speakers: 4 }],
    })
  })

  it("plays a desktop speaker as loud as its mix says, through Godot's players only for the pan", () => {
    // A place under the same node keeps the player. Volumes in dB: a mix of 0.25, then a voice volume of 2, then a
    // mix of 0. The 3D player: [attenuation disabled, max distance, filter dB, max dB]; the 2D player: [attenuation,
    // max distance infinite].
    expect(results['mix']).toEqual({ kept: true, volumes: [-12.04, -6.02, -80], '3d': [true, 0, 0, 6], '2d': [0, true] })
  })

  it('reports whether the microphone still talks when desktop playback fails', () => {
    // Without the microphone, then with it.
    expect(results['playback_failed_talk']).toEqual([false, true])
  })

  it('encodes desktop microphone input that builds up over frames, and only the newest chunks of a backlog', () => {
    // Packets after each frame that brings 512 input frames, one CoreAudio callback's worth, for chunks of 1920.
    // Of 10 chunks and 100 frames, numbered from 0, the first frame of each chunk encoded: the newest 8 chunks.
    expect(results['capture']).toEqual({
      per_frame: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1],
      backlog: [3940, 5860, 7780, 9700, 11620, 13540, 15460, 17380],
      left: 0,
      sent: 8,
      sending: true,
    })
  })

  it("gives the echo canceller the game's sound at the microphone's rate", () => {
    // A ramp of 1920 frames at 48 kHz as 16 kHz: [frames, the second and the last frame]; 1764 frames at 44.1 kHz as
    // 48 kHz; at the same rate, at most the frames asked for. Of Godot's mix: 640 frames for a 16 kHz microphone, and
    // 1000 for one at the mix rate.
    expect(results['resample']).toEqual({
      down: [640, 3, 1917, -1917], up: [1920, 0.919, 1763], limited: 1000, empty: 0, played: [640, 1000],
    })
  })

  it("gives the echo canceller the game's sound no later than the microphone's input, also after frames that lose input", () => {
    // By second of 60 frames: [chunks, the least and the most ms that the game's sound ran ahead of each chunk's input].
    // The microphone starts 300 ms after the capture, and the second, third, and fourth seconds start with frames of
    // 50 ms, 300 ms, and 1 second.
    const alignment = results['alignment'] as [number, number, number][]
    expect(alignment).toHaveLength(4)
    for (const [chunks, least, most] of alignment) {
      expect(chunks).toBeGreaterThan(10)
      expect(least).toBeGreaterThanOrEqual(0)
      expect(most).toBeLessThanOrEqual(25)
    }
  })

  it("keeps the game's sound the same time ahead of a microphone whose audio callbacks last longer than the game's frames", () => {
    // By second of 40 frames, as above: the microphone gives 512 frames at 16 kHz every 32 ms, from 300 ms after the
    // capture started, and the first alignment window closes 1.3 s in; a check of lost input by time alone, without
    // Godot's input buffer, leaves the third second's lead swinging by some 30 ms.
    const alignment = results['slow_alignment'] as [number, number, number][]
    expect(alignment).toHaveLength(3)
    for (const [chunks, least, most] of alignment) {
      expect(chunks).toBeGreaterThan(10)
      expect(least).toBeGreaterThanOrEqual(0)
      expect(most).toBeLessThanOrEqual(45)
    }
    const steady = alignment[2] ?? [0, 0, Number.POSITIVE_INFINITY]
    expect(steady[2] - steady[1]).toBeLessThanOrEqual(0.5)
  })

  it("plays each desktop talk spurt through a new playback of the speaker's player", () => {
    // [sequence byte, FEC] of each push: packet 2 went missing, so packet 3 also rebuilds it; packet 4 came after
    // the first playback ended.
    // The new playback starts with 0.1 seconds of silence queued, so packets that come up to that much late play on.
    expect(results['spurts']).toEqual({
      playbacks: 2, first: [[1, 0], [3, 1], [3, 0]], second: [[4, 0], [5, 0]], setup: [48000, 1, 1920, 1, 1], silence: [4800],
    })
    // Out of the scene tree, as under an emitter that left it, the player starts no playback and reports no problem;
    // back in the tree, it starts the next one.
    expect(results['outside_tree']).toEqual({ playbacks: 2, problem: {}, playbacks_back_in_tree: 3 })
  })

  it('conceals up to three desktop packets lost within a talk spurt, and queues silence again once the queue ran dry', () => {
    // [sequence byte, decoding] of each push: 2 conceals a lost packet, 1 rebuilds it from the next packet's copy, and
    // 0 decodes the packet. Packets 65534, 1, 4, 8, and 13 came, after gaps of two (across the wrap), two, three, and
    // four lost packets; packet 14 came once the queue had run dry, behind its 0.1 seconds of silence.
    expect(results['concealed']).toEqual({
      pushes: [[254, 0], [1, 2], [1, 1], [1, 0], [4, 2], [4, 1], [4, 0], [8, 2], [8, 2], [8, 1], [8, 0], [13, 0], [14, 0]],
      silence: [4800, 4800],
    })
  })

  it('sends the chunk that the desktop open microphone held back before the chunk whose level opened it', () => {
    // The number of each chunk encoded: loud chunks 3 and 7 bring 2 and 6 along, and 4 comes within the
    // hold after 3; the capture mode changed before loud chunk 9, which drops the chunk held back, 8.
    expect(results['preroll']).toEqual({ encoded: [2, 3, 4, 6, 7, 9], sending: true })
  })
})

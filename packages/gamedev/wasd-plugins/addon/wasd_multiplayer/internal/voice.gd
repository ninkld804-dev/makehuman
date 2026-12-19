# SPDX-License-Identifier: CC0-1.0
# Voice chat for WasdMultiplayer: who hears whom (lobby, party, or proximity), forwarding on peer 1, open mic and
# push-to-talk, the player's own microphone mute, mutes of other players, and each speaker's volume and pan. Players
# send their voice only to peer 1, the lobby host or the dedicated server, which forwards each packet to the players
# allowed to hear it and never decodes it. The audio itself runs in a backend: the browser in a Web build
# (voice_web.gd), the TwoVoip extension in a desktop build (voice_native.gd), or made-up packets in a test run
# (voice_test.gd).
extends RefCounted

## A player started or stopped talking; this game's own player included.
signal activity(peer_id: int, talking: bool)
## The microphone or playback stopped working while voice was on. [param reason] is an error code.
signal unavailable(reason: String, message: String)

const VoiceWeb := preload("voice_web.gd")
const VoiceNative := preload("voice_native.gd")
const VoiceTest := preload("voice_test.gd")

const MODES: Array[String] = ["lobby", "party", "proximity"]
## A packet from a speaker to peer 1: kind, sequence number (2 bytes), flags, then Opus.
const FROM_SPEAKER := 1
## A packet from peer 1 to a listener: kind, the speaker's peer id (4 bytes), sequence number (2 bytes), flags, then
## Opus.
const FORWARDED := 2
const IN_HEADER := 4
const OUT_HEADER := 8
## The flags that a speaker sets: how long each Opus frame of the packet lasts (voice_native.gd).
const FRAME_FLAGS := 3
## The flag that peer 1 sets on a forwarded packet: this listener hears the speaker over the party radio.
const FLAG_RADIO := 4
## The largest Opus payload peer 1 forwards: a 60 ms frame at 64 kbit/s with room to spare.
const MAX_PAYLOAD := 600
## A speaker counts as silent this long after their last packet.
const TALK_TIMEOUT := 0.5
## Packets per second one speaker may send; a 20 ms stream sends 50.
const RATE_PER_SECOND := 60.0
const RATE_BURST := 30.0
## A listener's speaker slot frees this long after that speaker's last forwarded packet.
const SLOT_SECONDS := 0.5
## Proximity range when the configuration names none: 20 units in a 3D world, 640 pixels in a 2D one.
const RANGE_3D := 20.0
const RANGE_2D := 640.0
const MAX_MUTED := 64

var _host: Node
var _backend: RefCounted
var _backend_kind := ""
## The player turned voice on: their game plays what it receives and, with a microphone, talks.
var enabled := false
## "lobby", "party", or "proximity". On players' games, peer 1's settings replace these until the session ends.
var mode := "lobby"
var range_override := 0.0
var party_radio := false
var max_speakers := 4
## This game's own settings, from configure() and the setters, which session_ended() brings back: what this game
## forwards with when it is peer 1 next.
var _own := {}
## An input action held to talk, such as "voice_talk"; "" sends whenever the microphone hears speech (open mic).
var push_to_talk := ""
var volume := 1.0
var talk_held := false
## The player muted their own microphone: nothing they say goes out, whatever push_to_talk and talk_held say, and they
## still hear the others.
var mic_muted := false
var _can_talk := false
var _starting := false
## Counts disable() calls, so that an enable() still starting knows that voice was turned off meanwhile.
var _offs := 0
var _seq := 0
var _sending := false
var _parties := {}
var _emitters := {}
## Muted players by their WASD player id, so a mute outlasts a reconnect.
var _muted_ids := {}
## What each listener asked peer 1 for: {peer_id: {"listening": bool, "muted": {peer_id: true}}}.
var _listeners := {}
## The speakers peer 1 forwards to each listener: {listener: {speaker: last forwarded at}}.
var _slots := {}
var _buckets := {}
## Speakers this game hears: {peer_id: {"at": seconds, "seq": the last packet's sequence number, "talking": bool,
## "radio": bool, "target": instance id of the node they play from, or 0, "reach": the range they were placed with}}.
var _speakers := {}
var _test_schedule := false
var _test_heard := {}
var _test_gain := {}


func _init(host: Node) -> void:
	_host = host
	_own = _settings()


## Applies the [wasd] settings that name voice.
func configure(config: RefCounted) -> void:
	mode = str(config.voice) if MODES.has(str(config.voice)) else "lobby"
	range_override = maxf(float(config.voice_range), 0.0)
	party_radio = bool(config.voice_party_radio)
	max_speakers = clampi(int(config.voice_max_speakers), 1, 16)
	push_to_talk = str(config.voice_push_to_talk)
	_own = _settings()


## In a test run that talks (WASD_TEST_VOICE), each player talks in turn with made-up packets.
func use_test_backend() -> void:
	_backend = VoiceTest.new()
	_backend_kind = "test"
	_test_schedule = true


## Turns voice on for this game's player: playback, and the microphone where there is one. Resolves to
## {"ok": true, "talk": bool}, where a false "talk" comes with the "error" and "message" that say why, or to
## {"ok": false, "error", "message", "advice"}; the error is "cancelled", with voice left off, when disable() was
## called before voice started, as while a browser asks about the microphone.
func enable() -> Dictionary:
	var offs := _offs
	while _starting:
		await _host.get_tree().process_frame
	if _offs != offs:
		return _cancelled()
	if enabled:
		return {"ok": true, "talk": _can_talk}
	if _backend == null:
		if VoiceWeb.supported():
			_backend = VoiceWeb.new()
			_backend_kind = "web"
		elif VoiceNative.supported():
			_backend = VoiceNative.new(_host)
			_backend_kind = "native"
		else:
			return {"ok": false, "error": "voice_unavailable",
					"message": "Voice chat isn't available in this version of the game.",
					"advice": "A desktop build needs the TwoVoip extension, which WASD Engine's multiplayer setup " \
							+ "adds to games with voice chat."}
	_starting = true
	var result: Dictionary = await _backend.start()
	_starting = false
	if _offs != offs:
		_backend.stop()
		return _cancelled()
	if not result.get("ok", false):
		_backend.stop()
		return result
	enabled = true
	_can_talk = bool(result.get("talk", false))
	_backend.set_volume(volume)
	send_prefs()
	return result


func _cancelled() -> Dictionary:
	return {"ok": false, "error": "cancelled", "message": "Voice chat was turned off before it started."}


## Turns voice off: closes the microphone and stops playback. An enable() still starting, as while a browser asks about
## the microphone, stops and resolves as cancelled.
func disable() -> void:
	_offs += 1
	if _starting:
		_backend.stop()
	if not enabled:
		return
	enabled = false
	_can_talk = false
	if _backend != null:
		_backend.stop()
	for id in _speakers.keys():
		_drop_speaker(int(id))
	if _sending:
		_sending = false
		activity.emit(_local_id(), false)
	send_prefs()


func status() -> Dictionary:
	var info := {
		"enabled": enabled,
		"talk": _can_talk,
		"talking": _sending,
		"muted": mic_muted,
		"mode": mode,
		"push_to_talk": push_to_talk,
		"backend": _backend_kind,
	}
	if _backend != null:
		info.merge(_backend.status())
	return info


func set_mode(value: String) -> bool:
	if not MODES.has(value):
		return false
	mode = value
	_own["mode"] = value
	_broadcast_settings()
	return true


func set_range(value: float) -> void:
	range_override = maxf(value, 0.0)
	_own["range"] = range_override
	_broadcast_settings()


func set_party_radio(value: bool) -> void:
	party_radio = value
	_own["party_radio"] = value
	_broadcast_settings()


func set_party(peer_id: int, party: String) -> void:
	if party == "":
		_parties.erase(peer_id)
	else:
		_parties[peer_id] = party.left(64)


func party_of(peer_id: int) -> String:
	return str(_parties.get(peer_id, ""))


func set_emitter(peer_id: int, node: Node) -> void:
	if node is Node2D or node is Node3D:
		_emitters[peer_id] = weakref(node)
	else:
		_emitters.erase(peer_id)


func set_volume(value: float) -> void:
	volume = clampf(value, 0.0, 2.0)
	if _backend != null and enabled:
		_backend.set_volume(volume)


func mute(peer_id: int, muted: bool) -> bool:
	var player_id := _player_id(peer_id)
	if player_id == "" or peer_id == _local_id():
		return false
	if muted:
		if _muted_ids.size() >= MAX_MUTED and not _muted_ids.has(player_id):
			return false
		_muted_ids[player_id] = true
		if _speakers.has(peer_id):
			_drop_speaker(peer_id)
	else:
		_muted_ids.erase(player_id)
	send_prefs()
	return true


func is_muted(peer_id: int) -> bool:
	var player_id := _player_id(peer_id)
	return player_id != "" and _muted_ids.has(player_id)


func is_talking(peer_id: int) -> bool:
	if peer_id == _local_id():
		return _sending
	return bool((_speakers.get(peer_id, {}) as Dictionary).get("talking", false))


# Session events from the autoload ------------------------------------------------------------------------------------


## A session started or its players changed: peer 1 tells the players its settings, and each player tells peer 1
## whether they listen and whom they muted.
func roster_changed() -> void:
	if _is_forwarder():
		_broadcast_settings()
	else:
		send_prefs()


func player_left(peer_id: int) -> void:
	_listeners.erase(peer_id)
	_slots.erase(peer_id)
	_buckets.erase(peer_id)
	for slots in _slots.values():
		(slots as Dictionary).erase(peer_id)
	_emitters.erase(peer_id)
	_parties.erase(peer_id)
	if _speakers.has(peer_id):
		_drop_speaker(peer_id)


func session_ended() -> void:
	_listeners.clear()
	_slots.clear()
	_buckets.clear()
	_parties.clear()
	_emitters.clear()
	for id in _speakers.keys():
		_drop_speaker(int(id))
	if _sending:
		_sending = false
		activity.emit(_host.multiplayer.get_unique_id(), false)
	# Peer 1's settings last as long as its session.
	_apply_settings(_own)


## Tells peer 1 whether this player listens and whom they muted.
func send_prefs() -> void:
	if _is_forwarder() or not _in_session():
		return
	var muted: Array[int] = []
	for key in _host._players:
		if is_muted(int(key)):
			muted.append(int(key))
	_host._voice_send_prefs({"listening": enabled, "muted": muted})


## Peer 1 takes a player's prefs.
func on_prefs(sender: int, prefs: Dictionary) -> void:
	if not _is_forwarder():
		return
	var muted := {}
	var given: Variant = prefs.get("muted", [])
	if given is Array:
		for item in (given as Array).slice(0, MAX_MUTED):
			muted[int(item)] = true
	_listeners[sender] = {"listening": bool(prefs.get("listening", false)), "muted": muted}


## A player's game takes peer 1's settings.
func on_settings(settings: Dictionary) -> void:
	if not _is_forwarder():
		_apply_settings(settings)


## Takes the voice settings that [param settings] holds, as _settings() gives them.
func _apply_settings(settings: Dictionary) -> void:
	if MODES.has(str(settings.get("mode", ""))):
		mode = str(settings.get("mode"))
	range_override = maxf(float(settings.get("range", 0.0)), 0.0)
	party_radio = bool(settings.get("party_radio", false))
	max_speakers = clampi(int(settings.get("max_speakers", max_speakers)), 1, 16)


## The settings peer 1 tells its players.
func _settings() -> Dictionary:
	return {"mode": mode, "range": range_override, "party_radio": party_radio, "max_speakers": max_speakers}


func _broadcast_settings() -> void:
	if _is_forwarder() and _in_session():
		_host._voice_send_settings(_settings())


# Packets -------------------------------------------------------------------------------------------------------------


## A packet arrived over the network from [param sender].
func on_packet(sender: int, data: PackedByteArray) -> void:
	if data.size() < IN_HEADER:
		return
	if _is_forwarder():
		if data[0] != FROM_SPEAKER or data.size() > IN_HEADER + MAX_PAYLOAD or not _host._players.has(sender):
			return
		if sender == _local_id() or not _take_token(sender):
			return
		_route(sender, data.decode_u16(1), data[3], data, IN_HEADER)
		return
	if sender != 1 or data[0] != FORWARDED or data.size() <= OUT_HEADER:
		return
	_hear(int(data.decode_u32(1)), data.decode_u16(5), data[7], data, OUT_HEADER)


## Peer 1 forwards one speaker's packet to each player allowed to hear it, its own player included, and marks the
## packets of listeners who hear the speaker over the party radio, since only peer 1 knows the parties.
func _route(speaker: int, seq: int, flags: int, data: PackedByteArray, offset: int) -> void:
	var now := _now()
	var out := PackedByteArray()
	out.resize(OUT_HEADER)
	out[0] = FORWARDED
	out.encode_u32(1, speaker)
	out.encode_u16(5, seq)
	out.append_array(data.slice(offset))
	var local := _local_id()
	for key in _host._players:
		var listener := int(key)
		if listener == speaker or not _hears(listener, speaker) or not _take_slot(listener, speaker, now):
			continue
		var heard_flags := (flags & FRAME_FLAGS) | (FLAG_RADIO if _by_radio(listener, speaker) else 0)
		if listener == local:
			_hear(speaker, seq, heard_flags, data, offset)
		else:
			out[7] = heard_flags
			_host._voice_send(listener, out)


## Whether [param listener] hears [param speaker] now, by the listener's own choices and the mode.
func _hears(listener: int, speaker: int) -> bool:
	if listener == _local_id():
		if not enabled or is_muted(speaker):
			return false
	else:
		var prefs: Dictionary = _listeners.get(listener, {})
		if not bool(prefs.get("listening", false)) or (prefs.get("muted", {}) as Dictionary).has(speaker):
			return false
	match mode:
		"party":
			return party_of(listener) == party_of(speaker)
		"proximity":
			if _by_radio(listener, speaker):
				return true
			# Players without an emitter in the world, as in a lobby screen, hear only each other.
			var placed := int(_emitter(speaker) != null) + int(_emitter(listener) != null)
			if placed < 2:
				return placed == 0
			var distance := _distance(speaker, listener)
			return distance < 0.0 or distance <= _range_for(speaker)
	return true


## Whether [param listener] hears [param speaker] over the party radio of proximity mode, at any distance.
func _by_radio(listener: int, speaker: int) -> bool:
	return mode == "proximity" and party_radio and party_of(speaker) != "" and party_of(speaker) == party_of(listener)


## A listener hears at most max_speakers at once; a speaker keeps their slot while they keep talking.
func _take_slot(listener: int, speaker: int, now: float) -> bool:
	var slots: Dictionary = _slots.get(listener, {})
	for other in slots.keys():
		if now - float(slots[other]) > SLOT_SECONDS:
			slots.erase(other)
	_slots[listener] = slots
	if not slots.has(speaker) and slots.size() >= max_speakers:
		return false
	slots[speaker] = now
	return true


func _take_token(speaker: int) -> bool:
	var now := _now()
	var bucket: Dictionary = _buckets.get(speaker, {"tokens": RATE_BURST, "at": now})
	var tokens := minf(RATE_BURST, float(bucket["tokens"]) + (now - float(bucket["at"])) * RATE_PER_SECOND)
	var allowed := tokens >= 1.0
	_buckets[speaker] = {"tokens": tokens - 1.0 if allowed else tokens, "at": now}
	return allowed


## This game's player hears one packet.
func _hear(speaker: int, seq: int, flags: int, data: PackedByteArray, offset: int) -> void:
	if not enabled or speaker == _local_id() or is_muted(speaker):
		return
	var now := _now()
	var entry: Dictionary = _speakers.get(speaker, {"at": 0.0, "talking": false, "target": 0})
	# Voice travels unordered, so a packet can arrive after a newer one of the same talk spurt; it would play out of
	# place, so a packet no newer than the last one heard within TALK_TIMEOUT is dropped. Numbers wrap at 65536.
	if entry.has("seq") and now - float(entry["at"]) < TALK_TIMEOUT:
		var ahead := (seq - int(entry["seq"])) & 0xFFFF
		if ahead == 0 or ahead >= 0x8000:
			return
	if _test_schedule:
		var heard_name := _test_name(speaker)
		_test_heard[heard_name] = int(_test_heard.get(heard_name, 0)) + 1
	entry["at"] = now
	entry["seq"] = seq
	entry["radio"] = (flags & FLAG_RADIO) != 0
	_speakers[speaker] = entry
	_set_talking(speaker, true)
	_backend.play(speaker, seq, flags & FRAME_FLAGS, data, offset)


# Each frame ----------------------------------------------------------------------------------------------------------


func tick() -> void:
	if not enabled or _backend == null:
		return
	var now := _now()
	_backend.tick(now)
	# The backend's news: the microphone stopped or failed ("talk" false, with "error" and "message"), or a prompt the
	# player answered late let it start ("talk" true).
	var news: Dictionary = _backend.take_problem()
	if not news.is_empty():
		_can_talk = bool(news.get("talk", false))
		if str(news.get("error", "")) != "":
			unavailable.emit(str(news.get("error")), str(news.get("message", "")))
		if not bool(news.get("listen", true)):
			disable()
			return
	_backend.set_capture(_capture_mode(now))
	var packets: Array = _backend.take_packets()
	var sending: bool = _backend.sending()
	if _can_send():
		for packet in packets:
			_send_own(packet as PackedByteArray, int(_backend.frame_flags()))
	else:
		sending = false
	if sending != _sending:
		_sending = sending
		activity.emit(_local_id(), sending)
	for key in _speakers.keys():
		var entry: Dictionary = _speakers[key]
		if bool(entry.get("talking", false)) and now - float(entry.get("at", 0.0)) > TALK_TIMEOUT:
			_set_talking(int(key), false)
		_place(int(key), entry)


func _capture_mode(now: float) -> String:
	if not _can_talk or not _can_send() or mic_muted:
		return "off"
	if _test_schedule:
		# The wall clock, which every instance of a test run shares.
		return "on" if _test_turn(Time.get_unix_time_from_system()) else "off"
	if talk_held:
		return "on"
	if push_to_talk == "":
		return "vad"
	if InputMap.has_action(push_to_talk) and Input.is_action_pressed(push_to_talk):
		return "on"
	return "off"


## Sends this player's own packet: to peer 1, or, on the lobby host, straight to the listeners.
func _send_own(opus: PackedByteArray, flags: int) -> void:
	if opus.is_empty() or opus.size() > MAX_PAYLOAD:
		return
	_seq = (_seq + 1) & 0xFFFF
	var packet := PackedByteArray()
	packet.resize(IN_HEADER)
	packet[0] = FROM_SPEAKER
	packet.encode_u16(1, _seq)
	packet[3] = flags
	packet.append_array(opus)
	if _is_forwarder():
		_route(_local_id(), _seq, flags, packet, IN_HEADER)
	else:
		_host._voice_send(1, packet)


## Where one speaker's voice plays from: their emitter in proximity mode, else no place in the world, as for a voice
## that peer 1 marked as the party radio's. The backend hears of a new place, and of a new range for a voice placed in
## the world.
func _place(speaker: int, entry: Dictionary) -> void:
	var target: Node = null
	var mix := Vector2(1.0, 0.0)
	var reach := _range_for(speaker)
	if mode == "proximity" and not bool(entry.get("radio", false)):
		var source := _emitter(speaker)
		var own := _emitter(_local_id())
		if source != null and own != null:
			target = source
			mix = _mix(source, own, reach)
	var target_id := target.get_instance_id() if target != null else 0
	var placed_reach := reach if target != null else 0.0
	if int(entry.get("target", 0)) != target_id or float(entry.get("reach", 0.0)) != placed_reach:
		entry["target"] = target_id
		entry["reach"] = placed_reach
		_backend.place(speaker, target, reach)
	_backend.set_mix(speaker, mix.x, mix.y)
	if _test_schedule:
		var heard_name := _test_name(speaker)
		_test_gain[heard_name] = maxf(float(_test_gain.get(heard_name, 0.0)), snappedf(mix.x, 0.01))


## Volume (x) and pan (y, -1 left to 1 right) of a speaker at [param source] for a listener at [param own], near what
## Godot's AudioStreamPlayer3D (inverse distance) and AudioStreamPlayer2D do, fading out toward the range.
func _mix(source: Node, own: Node, reach: float) -> Vector2:
	if source is Node3D and own is Node3D:
		var offset: Vector3 = (source as Node3D).global_position - (own as Node3D).global_position
		var distance := offset.length()
		if distance >= reach:
			return Vector2(0.0, 0.0)
		var unit := reach * 0.1
		var gain := clampf(unit / maxf(distance, unit), 0.0, 1.0) * clampf((reach - distance) / (reach * 0.2), 0.0, 1.0)
		var camera := own.get_viewport().get_camera_3d()
		var basis: Basis = camera.global_transform.basis if camera != null else (own as Node3D).global_transform.basis
		var local := basis.inverse() * offset
		return Vector2(gain, clampf(local.x / maxf(local.length(), 0.001), -1.0, 1.0))
	if source is Node2D and own is Node2D:
		var offset_2d: Vector2 = (source as Node2D).global_position - (own as Node2D).global_position
		var distance_2d := offset_2d.length()
		if distance_2d >= reach:
			return Vector2(0.0, 0.0)
		return Vector2(1.0 - distance_2d / reach, clampf(offset_2d.x / (reach * 0.5), -1.0, 1.0))
	return Vector2(1.0, 0.0)


# Helpers -------------------------------------------------------------------------------------------------------------


func _set_talking(peer_id: int, talking: bool) -> void:
	var entry: Dictionary = _speakers.get(peer_id, {})
	if entry.is_empty() or bool(entry.get("talking", false)) == talking:
		return
	entry["talking"] = talking
	activity.emit(peer_id, talking)


func _drop_speaker(peer_id: int) -> void:
	_set_talking(peer_id, false)
	_speakers.erase(peer_id)
	if _backend != null:
		_backend.remove(peer_id)


func _emitter(peer_id: int) -> Node:
	var ref: WeakRef = _emitters.get(peer_id)
	if ref == null:
		return null
	var node := ref.get_ref() as Node
	if node == null or not node.is_inside_tree():
		return null
	return node


## Distance between two players' emitters, or -1 when either has none in the world.
func _distance(a: int, b: int) -> float:
	var first := _emitter(a)
	var second := _emitter(b)
	if first is Node3D and second is Node3D:
		return (first as Node3D).global_position.distance_to((second as Node3D).global_position)
	if first is Node2D and second is Node2D:
		return (first as Node2D).global_position.distance_to((second as Node2D).global_position)
	return -1.0


func _range_for(speaker: int) -> float:
	if range_override > 0.0:
		return range_override
	return RANGE_2D if _emitter(speaker) is Node2D else RANGE_3D


func _player_id(peer_id: int) -> String:
	return str((_host._players.get(peer_id, {}) as Dictionary).get("id", ""))


func _local_id() -> int:
	return _host.multiplayer.get_unique_id() if _in_session() else 0


func _in_session() -> bool:
	return _host.role() != "none"


## Whether this game's own voice can go out now: as a player in a session whose connection is open, which a player's
## game has only once it connected to peer 1.
func _can_send() -> bool:
	if not _in_session() or _is_server():
		return false
	var peer: MultiplayerPeer = _host.multiplayer.multiplayer_peer
	return peer != null and peer.get_connection_status() == MultiplayerPeer.CONNECTION_CONNECTED


func _is_server() -> bool:
	return _host.role() == "server"


## Peer 1 forwards: the lobby host, or the dedicated server.
func _is_forwarder() -> bool:
	var role: String = _host.role()
	return role == "host" or role == "server"


## Test runs take turns: each player talks for four seconds, in peer id order, so one talks at a time.
func _test_turn(now: float) -> bool:
	var talkers: Array[int] = []
	for key in _host._players:
		talkers.append(int(key))
	if talkers.is_empty():
		return false
	talkers.sort()
	return talkers[int(now / 4.0) % talkers.size()] == _local_id()


## What a test run heard: packets by speaker name.
func test_heard() -> Dictionary:
	return _test_heard.duplicate()


## How loud a test run played each speaker at most, from 0 to 1, by speaker name.
func test_gain() -> Dictionary:
	return _test_gain.duplicate()


func _test_name(speaker: int) -> String:
	return str((_host._players.get(speaker, {}) as Dictionary).get("name", str(speaker)))


func _now() -> float:
	return Time.get_ticks_msec() / 1000.0

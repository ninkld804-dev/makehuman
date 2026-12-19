# SPDX-License-Identifier: CC0-1.0
# The voice backend of test runs (WASD_TEST_VOICE): while its player's turn to talk lasts, it makes one packet of
# PACKET_BYTES every 40 ms, the size of 40 ms of speech at 32 kbit/s, and it plays nothing. It lets a test run measure
# what voice costs and check who hears whom without a microphone or speakers.
extends RefCounted

const PACKET_BYTES := 160
const FRAME_SECONDS := 0.04
## The frame flags of 40 ms packets (voice_native.gd).
const FLAGS_40MS := 1

var _capture := "off"
var _next_at := -1.0
var _packets: Array[PackedByteArray] = []
var _running := false


static func supported() -> bool:
	return true


func start() -> Dictionary:
	_running = true
	return {"ok": true, "talk": true}


func stop() -> void:
	_running = false
	_packets.clear()


func tick(now: float) -> void:
	if not _running or _capture != "on":
		_next_at = -1.0
		return
	if _next_at < 0.0 or now - _next_at > 1.0:
		_next_at = now
	while now >= _next_at:
		var packet := PackedByteArray()
		packet.resize(PACKET_BYTES)
		packet.fill(0x5A)
		_packets.append(packet)
		_next_at += FRAME_SECONDS


func take_problem() -> Dictionary:
	return {}


func set_capture(mode: String) -> void:
	_capture = mode


func take_packets() -> Array[PackedByteArray]:
	var taken := _packets
	_packets = []
	return taken


func sending() -> bool:
	return _running and _capture == "on"


func frame_flags() -> int:
	return FLAGS_40MS


func play(_speaker: int, _seq: int, _flags: int, _data: PackedByteArray, _offset: int) -> void:
	pass


func place(_speaker: int, _target: Node, _reach: float) -> void:
	pass


func set_mix(_speaker: int, _gain: float, _pan: float) -> void:
	pass


func remove(_speaker: int) -> void:
	pass


func set_volume(_volume: float) -> void:
	pass


func status() -> Dictionary:
	return {"echo_cancellation": "none"}

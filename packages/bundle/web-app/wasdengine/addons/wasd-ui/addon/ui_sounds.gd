# SPDX-License-Identifier: CC0-1.0
# The small sounds that WasdUi can play for what happens in the interface: a tick as the pointer comes onto a button,
# a click as it is pressed, two notes as a menu opens. They are made in code from a few notes each, in a voice for
# each family of looks, and are off until the game sets `WasdUi.sounds = true`.
extends RefCounted

## Samples a second.
const RATE := 22050
## What each sound is made of: its notes, each `[start in seconds, pitch in Hz, pitch at its end, length in seconds,
## loudness from 0 to 1]`.
const SOUNDS: Dictionary[String, Array] = {
	"hover": [[0.0, 880.0, 880.0, 0.03, 0.2]],
	"press": [[0.0, 520.0, 390.0, 0.07, 0.5]],
	"open": [[0.0, 392.0, 392.0, 0.07, 0.38], [0.055, 587.33, 587.33, 0.11, 0.38]],
	"close": [[0.0, 587.33, 587.33, 0.07, 0.38], [0.055, 392.0, 392.0, 0.11, 0.38]],
	"toast": [[0.0, 880.0, 880.0, 0.24, 0.34], [0.0, 1318.51, 1318.51, 0.16, 0.16]],
	"banner": [[0.0, 523.25, 523.25, 0.3, 0.34], [0.09, 659.26, 659.26, 0.3, 0.3], [0.18, 783.99, 783.99, 0.44, 0.34]],
	"type": [[0.0, 1400.0, 1400.0, 0.012, 0.12]],
}
## How each family of looks sounds: the wave ("sine", "triangle", or "square"), what every pitch is multiplied by,
## how long a note rings against its length, a second tone over each note (how many times its pitch, and how loud
## against it), and how loud the whole is.
const VOICES: Dictionary[String, Dictionary] = {
	"soft": {"wave": "sine", "pitch": 1.0, "ring": 1.0, "over": 2.0, "over_gain": 0.22, "gain": 1.0},
	"ornate": {"wave": "triangle", "pitch": 0.75, "ring": 1.35, "over": 3.0, "over_gain": 0.12, "gain": 1.15},
	"tech": {"wave": "sine", "pitch": 1.12, "ring": 0.9, "over": 1.5, "over_gain": 0.3, "gain": 0.95},
	"sticker": {"wave": "sine", "pitch": 1.26, "ring": 0.85, "over": 2.0, "over_gain": 0.1, "gain": 1.05},
	"pixel": {"wave": "square", "pitch": 1.0, "ring": 0.8, "over": 1.0, "over_gain": 0.0, "gain": 0.42},
}

static var _made: Dictionary[String, AudioStreamWAV] = {}


## The names of the sounds.
static func names() -> PackedStringArray:
	return PackedStringArray(SOUNDS.keys())


## A sound by its name, in the voice of a family of looks ("soft", "ornate", "tech", "sticker", or "pixel"), or null
## for a name that is not a sound's. Sounds are kept: asking twice gives the same one.
static func blip(kind: String, voice := "soft") -> AudioStreamWAV:
	if not SOUNDS.has(kind):
		return null
	var key := kind + "|" + voice
	if _made.has(key):
		return _made[key]
	var made := AudioStreamWAV.new()
	made.format = AudioStreamWAV.FORMAT_16_BITS
	made.mix_rate = RATE
	made.stereo = false
	made.data = _bytes(samples(kind, voice))
	_made[key] = made
	return made


## The samples of a sound, each from -1 to 1.
static func samples(kind: String, voice := "soft") -> PackedFloat32Array:
	var how: Dictionary = VOICES.get(voice, VOICES["soft"])
	var notes: Array = SOUNDS[kind]
	var ends := 0.0
	for note: Array in notes:
		ends = maxf(ends, float(note[0]) + float(note[3]) * float(how["ring"]))
	var out := PackedFloat32Array()
	out.resize(ceili(ends * RATE) + 1)
	for note: Array in notes:
		var from := int(float(note[0]) * RATE)
		var length := float(note[3]) * float(how["ring"])
		var count := int(length * RATE)
		var turn := 0.0
		for index: int in count:
			var along := float(index) / float(count)
			var pitch := lerpf(note[1], note[2], along) * float(how["pitch"])
			turn += pitch / RATE
			# A short rise, so that the note does not start with a click, and then it dies away to nothing.
			var loud := minf(float(index) / (0.004 * RATE), 1.0) * exp(-along * 3.2) * (1.0 - along)
			var value := _wave(how["wave"], turn) + _wave("sine", turn * float(how["over"])) * float(how["over_gain"])
			out[from + index] += value * loud * float(note[4]) * float(how["gain"])
	for index: int in out.size():
		out[index] = clampf(out[index], -0.95, 0.95)
	return out


static func _wave(kind: String, turn: float) -> float:
	var part := fposmod(turn, 1.0)
	match kind:
		"square":
			return 1.0 if part < 0.5 else -1.0
		"triangle":
			return 1.0 - 4.0 * absf(part - 0.5)
	return sin(part * TAU)


static func _bytes(from: PackedFloat32Array) -> PackedByteArray:
	var bytes := PackedByteArray()
	bytes.resize(from.size() * 2)
	for index: int in from.size():
		bytes.encode_s16(index * 2, roundi(from[index] * 32767.0))
	return bytes

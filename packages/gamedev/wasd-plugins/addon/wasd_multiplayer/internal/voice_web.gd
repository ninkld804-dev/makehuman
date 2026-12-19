# SPDX-License-Identifier: CC0-1.0
# The voice backend of Web builds: the browser captures the microphone with its echo cancellation, noise suppression,
# and gain control (asking for echoCancellation "all", which also cancels the game's own sounds where the browser
# supports it), encodes Opus with WebCodecs, decodes each speaker with WebCodecs, and plays them through Web Audio with
# a gain and a pan each. A Web build plays Godot's own sounds as Web Audio samples on the page's main thread, so voice
# stays out of Godot's mixer. GDScript only moves packets: once a frame it takes what the encoder made and hands over
# what arrived.
extends RefCounted

## window.__wasdVoice, installed once per page. Its states: off, starting, on (talks and listens), listening (the
## microphone failed; mic says why), and error (nothing plays; error says why). Each start() begins a run that stop()
## ends: a run that resumes after it ended, as when the browser's microphone prompt outlasts it, touches nothing of a
## newer run and stops the microphone it was given. A speaker's gain and pan outlast their decoder, which the page makes
## anew once WebCodecs closed it on an error, so the speaker keeps the mix that GDScript sent last.
##
## The encoder's settings match voice_native.gd's: at BITRATE with in-band FEC for FEC_LOSS percent loss, Opus keeps the
## full band of speech, where less would make it drop to wideband (8 kHz), which muffles consonants. The open microphone
## sends the PREROLL chunks it held back before the chunk whose level opened it, so a talk spurt keeps its soft start.
## Each speaker's decoded 48 kHz voice is resampled to the AudioContext's rate across frames before it plays, since a
## browser resamples each AudioBuffer of another rate alone, which spoils the sample at every frame's start.
const _SHIM := """
(function () {
	if (window.__wasdVoice) { return; }
	var RATE = 48000;
	var CHUNK = 960;
	var BITRATE = 32000;
	var COMPLEXITY = 9;
	var FEC_LOSS = 10;
	var PREROLL = 2;
	var JITTER = 0.08;
	var MAX_AHEAD = 0.4;
	var VAD_LEVEL = 0.012;
	var VAD_HOLD = 400;
	var MAX_QUEUE = 50;
	var WORKLET = "registerProcessor('wasd-voice-capture', class extends AudioWorkletProcessor {" +
		" constructor() { super(); this.b = new Float32Array(1024); this.n = 0; }" +
		" process(inputs) { var c = inputs[0] && inputs[0][0]; if (c) { for (var i = 0; i < c.length; i++) {" +
		" this.b[this.n++] = c[i]; if (this.n === 1024) { this.port.postMessage(this.b, [this.b.buffer]);" +
		" this.b = new Float32Array(1024); this.n = 0; } } } return true; } });";
	var V = {
		state: 'off', error: '', mic: '', echo: '', problem: '', frameMs: 40, ctx: null, master: null,
		stream: null, source: null, node: null, sink: null, encoder: null, pending: new Float32Array(CHUNK),
		filled: 0, toRate: null, ts: 0, out: [], recent: [], capture: 'off', sending: false, vadUntil: 0, level: 0,
		speakers: {}, run: 0
	};
	window.__wasdVoice = V;
	['pointerdown', 'keydown', 'touchstart'].forEach(function (type) {
		window.addEventListener(type, function () {
			if (V.ctx && V.ctx.state === 'suspended') { V.ctx.resume().catch(function () {}); }
		}, true);
	});

	function named(code) { var error = new Error(code); error.wasd = code; return error; }

	// A resampler from one rate to another, or null for the same rate: step is input samples per output sample. It
	// interpolates with Catmull-Rom splines over the input that resample() gave it so far, so blocks join without a seam,
	// two input samples late.
	function resampler(from, to) {
		return Math.abs(from / to - 1) > 0.000001 ? { step: from / to, pos: 1, last: new Float32Array(3) } : null;
	}

	function resample(state, input) {
		var last = state.last, n = input.length, p = state.pos, count = 0;
		var out = new Float32Array(Math.max(0, Math.ceil((n + 1 - p) / state.step)) + 1);
		function at(j) { return j < 3 ? last[j] : input[j - 3]; }
		while (p < n + 1) {
			var k = Math.floor(p), t = p - k, y0 = at(k - 1), y1 = at(k), y2 = at(k + 1), y3 = at(k + 2);
			out[count++] = y1 + 0.5 * t * (y2 - y0 + t * (2 * y0 - 5 * y1 + 4 * y2 - y3 + t * (3 * (y1 - y2) + y3 - y0)));
			p += state.step;
		}
		var tail = [at(n), at(n + 1), at(n + 2)];
		last.set(tail);
		state.pos = p - n;
		return out.subarray(0, count);
	}

	V.start = function () {
		if (V.state !== 'off' && V.state !== 'error') { return; }
		V.state = 'starting'; V.error = ''; V.mic = ''; V.problem = '';
		var run = ++V.run;
		begin(run).catch(function (error) {
			if (run !== V.run) { return; }
			V.error = (error && error.wasd) || 'voice_failed';
			V.stop();
			V.state = 'error';
		});
	};

	async function begin(run) {
		var Context = window.AudioContext || window.webkitAudioContext;
		if (!Context || typeof AudioDecoder !== 'function' || typeof EncodedAudioChunk !== 'function') {
			throw named('unsupported_browser');
		}
		var decoding = await AudioDecoder.isConfigSupported({ codec: 'opus', sampleRate: RATE, numberOfChannels: 1 });
		if (run !== V.run) { return; }
		if (!decoding || !decoding.supported) { throw named('unsupported_browser'); }
		V.ctx = new Context({ latencyHint: 'interactive' });
		V.master = V.ctx.createGain();
		V.master.connect(V.ctx.destination);
		if (V.ctx.state !== 'running') { V.ctx.resume().catch(function () {}); }
		await openMicrophone(run);
		if (run === V.run && V.state === 'starting') { V.state = V.mic === '' ? 'on' : 'listening'; }
	}

	async function openMicrophone(run) {
		try {
			if (typeof AudioEncoder !== 'function' || typeof AudioData !== 'function') { throw named('talk_unsupported'); }
			var policy = document.permissionsPolicy || document.featurePolicy;
			if (policy && typeof policy.allowsFeature === 'function' && !policy.allowsFeature('microphone')) {
				throw named('page_blocks_microphone');
			}
			if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { throw named('page_blocks_microphone'); }
			var config = await encoderConfig();
			if (run !== V.run) { return; }
			if (!config) { throw named('talk_unsupported'); }
			var stream = await navigator.mediaDevices.getUserMedia({ audio: {
				echoCancellation: 'all', noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
			if (run !== V.run) {
				stream.getTracks().forEach(function (track) { track.stop(); });
				return;
			}
			V.stream = stream;
			var track = V.stream.getAudioTracks()[0];
			var settings = track && track.getSettings ? track.getSettings() : {};
			V.echo = settings.echoCancellation === undefined ? '' : String(settings.echoCancellation);
			if (track) { track.addEventListener('ended', function () { problem('microphone_ended'); }); }
			V.source = V.ctx.createMediaStreamSource(V.stream);
			await openCapture(run);
			if (run !== V.run) { return; }
			V.encoder = new AudioEncoder({ output: onEncoded, error: function () { problem('microphone_failed'); } });
			V.encoder.configure(config);
			V.frameMs = config.opus && config.opus.frameDuration ? Math.round(config.opus.frameDuration / 1000) : 20;
		} catch (error) {
			if (run !== V.run) { return; }
			closeMicrophone();
			V.mic = (error && error.wasd) || micCode(error);
		}
	}

	function micCode(error) {
		var name = error && error.name;
		if (name === 'NotAllowedError' || name === 'SecurityError') { return 'microphone_denied'; }
		if (name === 'NotFoundError' || name === 'OverconstrainedError') { return 'no_microphone'; }
		if (name === 'NotReadableError' || name === 'AbortError') { return 'microphone_busy'; }
		return 'microphone_failed';
	}

	async function encoderConfig() {
		var durations = [40000, 20000];
		for (var i = 0; i < durations.length; i++) {
			var config = { codec: 'opus', sampleRate: RATE, numberOfChannels: 1, bitrate: BITRATE,
				opus: { frameDuration: durations[i], complexity: COMPLEXITY, application: 'voip', signal: 'voice', usedtx: true,
					useinbandfec: true, packetlossperc: FEC_LOSS } };
			try {
				var support = await AudioEncoder.isConfigSupported(config);
				if (support && support.supported) { return support.config || config; }
			} catch (error) { continue; }
		}
		return null;
	}

	async function openCapture(run) {
		V.toRate = resampler(V.ctx.sampleRate, RATE);
		V.sink = V.ctx.createGain();
		V.sink.gain.value = 0;
		V.sink.connect(V.ctx.destination);
		if (V.ctx.audioWorklet && typeof AudioWorkletNode === 'function') {
			var url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));
			try {
				await V.ctx.audioWorklet.addModule(url);
				if (run !== V.run) { return; }
				V.node = new AudioWorkletNode(V.ctx, 'wasd-voice-capture',
					{ numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' });
				V.node.port.onmessage = function (event) { onInput(event.data); };
			} catch (error) {
				if (run !== V.run) { return; }
				V.node = null;
			} finally {
				URL.revokeObjectURL(url);
			}
		}
		if (!V.node) {
			V.node = V.ctx.createScriptProcessor(1024, 1, 1);
			V.node.onaudioprocess = function (event) { onInput(event.inputBuffer.getChannelData(0).slice(0)); };
		}
		V.source.connect(V.node);
		V.node.connect(V.sink);
	}

	function onInput(samples) {
		if (!V.ctx) { return; }
		var input = V.toRate ? resample(V.toRate, samples) : samples;
		for (var i = 0; i < input.length; i++) {
			V.pending[V.filled++] = input[i];
			if (V.filled === CHUNK) { encodeChunk(V.pending); V.pending = new Float32Array(CHUNK); V.filled = 0; }
		}
	}

	function encodeChunk(frame) {
		var sum = 0;
		for (var i = 0; i < frame.length; i++) { sum += frame[i] * frame[i]; }
		var level = Math.sqrt(sum / frame.length);
		V.level = Math.max(level, V.level * 0.8);
		var now = performance.now();
		if (V.capture === 'vad' && level > VAD_LEVEL) { V.vadUntil = now + VAD_HOLD; }
		var send = V.capture === 'on' || (V.capture === 'vad' && now < V.vadUntil);
		if (V.sending && !send && V.encoder && V.encoder.state === 'configured') { V.encoder.flush().catch(function () {}); }
		var opened = send && !V.sending;
		V.sending = send;
		if (!send || !V.encoder || V.encoder.state !== 'configured') {
			if (V.capture === 'vad') {
				V.recent.push(frame);
				if (V.recent.length > PREROLL) { V.recent.shift(); }
			} else {
				V.recent = [];
			}
			return;
		}
		if (opened && V.capture === 'vad') { V.recent.forEach(encodeFrame); }
		V.recent = [];
		encodeFrame(frame);
	}

	function encodeFrame(frame) {
		var data = new AudioData({ format: 'f32-planar', sampleRate: RATE, numberOfFrames: frame.length,
			numberOfChannels: 1, timestamp: V.ts, data: frame });
		V.ts += Math.round(frame.length * 1000000 / RATE);
		try { V.encoder.encode(data); } finally { data.close(); }
	}

	function onEncoded(chunk) {
		var bytes = new Uint8Array(chunk.byteLength);
		chunk.copyTo(bytes);
		if (V.out.length >= MAX_QUEUE) { V.out.shift(); }
		V.out.push(bytes);
	}

	function opusMs(packet) {
		if (packet.length < 1) { return 0; }
		var config = packet[0] >> 3, code = packet[0] & 3, size;
		if (config < 12) { size = [10, 20, 40, 60][config & 3]; }
		else if (config < 16) { size = [10, 20][config & 1]; }
		else { size = [2.5, 5, 10, 20][config & 3]; }
		return size * (code === 0 ? 1 : code === 3 ? (packet.length > 1 ? packet[1] & 63 : 1) : 2);
	}

	function flagsOf(packet) {
		var ms = opusMs(packet);
		return ms === 20 ? 0 : ms === 40 ? 1 : ms === 60 ? 2 : ms === 10 ? 3 : 1;
	}

	V.poll = function (mode) {
		if (mode !== V.capture) {
			V.capture = mode;
			V.recent = [];
			if (mode === 'off') {
				if (V.sending && V.encoder && V.encoder.state === 'configured') { V.encoder.flush().catch(function () {}); }
				V.sending = false;
			}
		}
		var total = 0, i;
		for (i = 0; i < V.out.length; i++) { total += 3 + V.out[i].length; }
		var buffer = new Uint8Array(total), at = 0;
		for (i = 0; i < V.out.length; i++) {
			var packet = V.out[i];
			buffer[at] = packet.length & 255;
			buffer[at + 1] = packet.length >> 8;
			buffer[at + 2] = flagsOf(packet);
			buffer.set(packet, at + 3);
			at += 3 + packet.length;
		}
		V.out = [];
		return buffer.buffer;
	};

	function speakerOf(id) {
		var speaker = V.speakers[id];
		if (speaker || !V.ctx) { return speaker || null; }
		speaker = { gain: V.ctx.createGain(), pan: V.ctx.createStereoPanner ? V.ctx.createStereoPanner() : null,
			next: 0, ts: 0, decoder: null, from: 0, toRate: null };
		if (speaker.pan) { speaker.gain.connect(speaker.pan); speaker.pan.connect(V.master); }
		else { speaker.gain.connect(V.master); }
		V.speakers[id] = speaker;
		return speaker;
	}

	function decoderOf(speaker) {
		if (speaker.decoder && speaker.decoder.state !== 'closed') { return speaker.decoder; }
		try {
			speaker.decoder = new AudioDecoder({ output: function (audio) { onDecoded(speaker, audio); },
				error: function () { speaker.next = 0; } });
			speaker.decoder.configure({ codec: 'opus', sampleRate: RATE, numberOfChannels: 1 });
		} catch (error) {
			speaker.decoder = null;
		}
		return speaker.decoder;
	}

	V.receiveMany = function (list) {
		if (!V.ctx) { return; }
		if (V.ctx.state === 'suspended') { V.ctx.resume().catch(function () {}); }
		for (var i = 0; i < list.length; i++) {
			var speaker = speakerOf(list[i][0]);
			var decoder = speaker && decoderOf(speaker);
			if (!decoder || decoder.state !== 'configured') { continue; }
			var raw = atob(list[i][1]), bytes = new Uint8Array(raw.length);
			for (var j = 0; j < raw.length; j++) { bytes[j] = raw.charCodeAt(j); }
			try {
				decoder.decode(new EncodedAudioChunk({ type: 'key', timestamp: speaker.ts, data: bytes }));
				speaker.ts += 20000;
			} catch (error) {
				speaker.next = 0;
			}
		}
	};

	function onDecoded(speaker, audio) {
		try {
			if (!V.ctx) { return; }
			var frames = audio.numberOfFrames;
			var samples = new Float32Array(frames);
			var options = { planeIndex: 0 };
			if (audio.format !== 'f32' && audio.format !== 'f32-planar') { options.format = 'f32-planar'; }
			audio.copyTo(samples, options);
			if (speaker.from !== audio.sampleRate) {
				speaker.from = audio.sampleRate;
				speaker.toRate = resampler(audio.sampleRate, V.ctx.sampleRate);
			}
			var played = speaker.toRate ? resample(speaker.toRate, samples) : samples;
			if (played.length === 0) { return; }
			var buffer = V.ctx.createBuffer(1, played.length, V.ctx.sampleRate);
			buffer.copyToChannel(played, 0);
			var now = V.ctx.currentTime;
			if (speaker.next < now + 0.01) { speaker.next = now + JITTER; }
			else if (speaker.next - now > MAX_AHEAD) { return; }
			var source = V.ctx.createBufferSource();
			source.buffer = buffer;
			source.connect(speaker.gain);
			source.start(speaker.next);
			speaker.next += buffer.duration;
		} catch (error) {
			speaker.next = 0;
		} finally {
			audio.close();
		}
	}

	V.mix = function (list) {
		if (!V.ctx) { return; }
		var now = V.ctx.currentTime;
		for (var i = 0; i < list.length; i++) {
			var speaker = speakerOf(list[i][0]);
			if (!speaker) { continue; }
			speaker.gain.gain.setTargetAtTime(list[i][1], now, 0.05);
			if (speaker.pan) { speaker.pan.pan.setTargetAtTime(list[i][2], now, 0.05); }
		}
	};

	V.remove = function (id) {
		var speaker = V.speakers[id];
		if (!speaker) { return; }
		delete V.speakers[id];
		try {
			if (speaker.decoder && speaker.decoder.state !== 'closed') { speaker.decoder.close(); }
		} catch (error) {
			speaker.next = 0;
		}
		try { speaker.gain.disconnect(); if (speaker.pan) { speaker.pan.disconnect(); } } catch (error) { speaker.next = 0; }
	};

	V.setVolume = function (volume) { if (V.master) { V.master.gain.value = volume; } };

	function problem(code) {
		closeMicrophone();
		V.mic = code;
		V.problem = code;
		if (V.state === 'on') { V.state = 'listening'; }
	}

	function closeMicrophone() {
		if (V.stream) { V.stream.getTracks().forEach(function (track) { track.stop(); }); }
		if (V.node) {
			try { V.node.disconnect(); } catch (error) { V.node = null; }
			if (V.node && V.node.port) { V.node.port.onmessage = null; }
		}
		if (V.source) { try { V.source.disconnect(); } catch (error) { V.source = null; } }
		if (V.encoder && V.encoder.state !== 'closed') { try { V.encoder.close(); } catch (error) { V.encoder = null; } }
		V.stream = null; V.node = null; V.source = null; V.encoder = null; V.sending = false; V.filled = 0; V.recent = [];
	}

	V.stop = function () {
		V.run++;
		closeMicrophone();
		Object.keys(V.speakers).forEach(function (id) { V.remove(id); });
		if (V.ctx) { V.ctx.close().catch(function () {}); }
		V.ctx = null; V.master = null; V.sink = null; V.out = []; V.capture = 'off'; V.state = 'off';
	};

	V.status = function () {
		var reported = V.problem;
		V.problem = '';
		return JSON.stringify({ state: V.state, error: V.error, mic: V.mic, echo: V.echo, problem: reported,
			sending: V.sending, level: Math.round(V.level * 1000) / 1000, audio: V.ctx ? V.ctx.state : '' });
	};
})();
"""

## What each of the page's codes tells the player.
const MESSAGES := {
	"unsupported_browser": "This browser can't play voice chat. Try a recent Chrome, Edge, Firefox, or Safari.",
	"talk_unsupported": "This browser can play voice chat but can't send your voice. Try a recent Chrome, Edge, or "
			+ "Firefox.",
	"page_blocks_microphone": "The page that shows this game doesn't let it use the microphone.",
	"microphone_denied": "The browser blocked the microphone. Allow it for this page, then turn voice chat on again.",
	"no_microphone": "No microphone was found.",
	"microphone_busy": "Another app is using the microphone.",
	"microphone_failed": "The microphone could not start.",
	"microphone_ended": "The microphone stopped.",
	"microphone_waiting": "Allow the microphone in the browser's prompt to talk.",
	"voice_failed": "Voice chat could not start.",
}
## How long enable_voice() waits for the page's answer, a microphone prompt the player has yet to answer included.
const _START_SECONDS := 30.0
const _STATUS_SECONDS := 0.25

var _running := false
var _capture := "off"
var _packets: Array[PackedByteArray] = []
var _flags := 1
var _incoming: Array = []
var _mixes: Array = []
var _mix_sent := {}
var _status := {}
var _status_at := -1.0
var _problem := {}


static func supported() -> bool:
	return OS.has_feature("web") and Engine.has_singleton("JavaScriptBridge")


func start() -> Dictionary:
	JavaScriptBridge.eval(_SHIM, true)
	JavaScriptBridge.eval("window.__wasdVoice && window.__wasdVoice.start()", true)
	var deadline := Time.get_ticks_msec() + int(_START_SECONDS * 1000.0)
	_read_status()
	while str(_status.get("state", "")) == "starting" and Time.get_ticks_msec() < deadline:
		await Engine.get_main_loop().process_frame
		_read_status()
	var state := str(_status.get("state", ""))
	if state == "on":
		_running = true
		return {"ok": true, "talk": true}
	if state == "listening" or state == "starting":
		_running = true
		var code := str(_status.get("mic", "")) if state == "listening" else "microphone_waiting"
		return {"ok": true, "talk": false, "error": code, "message": _message(code)}
	var error := str(_status.get("error", ""))
	if error == "":
		error = "voice_failed"
	return {"ok": false, "error": error, "message": _message(error)}


func stop() -> void:
	_running = false
	_packets.clear()
	_incoming.clear()
	_mixes.clear()
	_mix_sent.clear()
	if supported():
		JavaScriptBridge.eval("window.__wasdVoice && window.__wasdVoice.stop()", true)


func tick(now: float) -> void:
	if not _running:
		return
	var taken: Variant = JavaScriptBridge.eval("window.__wasdVoice.poll(%s)" % JSON.stringify(_capture), true)
	if taken is PackedByteArray:
		_read_packets(taken as PackedByteArray)
	if not _incoming.is_empty():
		JavaScriptBridge.eval("window.__wasdVoice.receiveMany(%s)" % JSON.stringify(_incoming), true)
		_incoming.clear()
	if not _mixes.is_empty():
		JavaScriptBridge.eval("window.__wasdVoice.mix(%s)" % JSON.stringify(_mixes), true)
		_mixes.clear()
	if now - _status_at >= _STATUS_SECONDS:
		_status_at = now
		var before := str(_status.get("state", ""))
		_read_status()
		var state := str(_status.get("state", ""))
		var reported := str(_status.get("problem", ""))
		if reported != "":
			_problem = {"error": reported, "message": _message(reported), "talk": false, "listen": true}
		elif before == "starting" and state == "on":
			_problem = {"talk": true}
		elif before == "starting" and state == "listening":
			var code := str(_status.get("mic", "microphone_failed"))
			_problem = {"error": code, "message": _message(code), "talk": false, "listen": true}


func _read_packets(bytes: PackedByteArray) -> void:
	var at := 0
	while at + 3 <= bytes.size():
		var size := bytes.decode_u16(at)
		if at + 3 + size > bytes.size():
			break
		_flags = bytes[at + 2]
		_packets.append(bytes.slice(at + 3, at + 3 + size))
		at += 3 + size


func _read_status() -> void:
	var text: Variant = JavaScriptBridge.eval("window.__wasdVoice ? window.__wasdVoice.status() : ''", true)
	var parsed: Variant = JSON.parse_string(str(text)) if text is String and str(text) != "" else null
	_status = parsed if parsed is Dictionary else {"state": "error", "error": "voice_failed"}


func take_problem() -> Dictionary:
	var problem := _problem
	_problem = {}
	return problem


func set_capture(mode: String) -> void:
	_capture = mode


func take_packets() -> Array[PackedByteArray]:
	var taken := _packets
	_packets = []
	return taken


func sending() -> bool:
	return _running and _capture != "off" and bool(_status.get("sending", false))


func frame_flags() -> int:
	return _flags


func play(speaker: int, _seq: int, _flags_of_packet: int, data: PackedByteArray, offset: int) -> void:
	# WebCodecs reads each packet's frame length from the packet itself.
	_incoming.append([speaker, Marshalls.raw_to_base64(data.slice(offset))])


func place(_speaker: int, _target: Node, _reach: float) -> void:
	# The page has no nodes; set_mix() places each voice.
	pass


func set_mix(speaker: int, gain: float, pan: float) -> void:
	var mix := Vector2(snappedf(gain, 0.01), snappedf(pan, 0.01))
	if _mix_sent.get(speaker) == mix:
		return
	_mix_sent[speaker] = mix
	_mixes.append([speaker, mix.x, mix.y])


func remove(speaker: int) -> void:
	_mix_sent.erase(speaker)
	if _running:
		JavaScriptBridge.eval("window.__wasdVoice.remove(%d)" % speaker, true)


func set_volume(volume: float) -> void:
	if supported():
		JavaScriptBridge.eval("window.__wasdVoice && window.__wasdVoice.setVolume(%s)" % JSON.stringify(volume), true)


func status() -> Dictionary:
	return {"echo_cancellation": str(_status.get("echo", "")), "level": float(_status.get("level", 0.0))}


static func _message(code: String) -> String:
	return str(MESSAGES.get(code, MESSAGES["voice_failed"]))

---
description: "Audio for the agent: the audio_search and audio_review tools of every Session and of WASD Engine's MCP server, which list a game project's sound effects, dialogue, and music and measure them, many in one table or one in depth as the Audio tab plays it, with a picture of their waveforms on request; and the browser-safe audio module that the Audio tab, the SuperCollider tools, and the ElevenLabs sound effects share."
kind: "package-reference"
---

# @deepseek-ai/dsh-game-audio

English | [中文](README.zh.md)

## Summary

The audio plugin lets agents, which cannot listen, review a game's sound effects, dialogue, and music. `audio_search` lists the project's sounds by kind, format, and length. `audio_review` measures many sounds or folders in one table of length, loudness, peak, silence, and hits, or one sound in depth, with clipping, spectrum, loop seam, stereo channels, and Godot import; both draw waveforms on request, and it can open a sound in the user's Audio tab. Agents connected through WASD Engine's MCP server get the same tools. The `./audio` export holds the formats, decoders, measurements, and pictures the game tools share.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

### Default composition

The WASDEngine overlay [`game-tools.cordis.patch.yml`](../../bundle/web-app/wasdengine/game-tools.cordis.patch.yml) inserts the row `game-audio` into every Web and Desktop profile, after the Audio tab's row `ui-game-audio`, without configuration:

```yaml
- id: game-audio
  name: '@deepseek-ai/dsh-game-audio'
```

The plugin needs the `tools` and `workingDirectory` services. With the `attachments` and `llm` services it gives the picture to a Session whose model accepts images, and with the `gameMcp` service of [`@deepseek-ai/dsh-game-mcp`](../game-mcp/README.md) it offers its tools to connected agents. No Game tools switch lists it.

| Field | Default | Meaning |
|---|---|---|
| `measureTimeoutMs` | `60000` | Time a window has to read, decode, and measure one sound for `audio_review`; a call's wait behind other calls' sounds does not count |
| `maxReviewSeconds` | `300` | Longest stretch of each sound one `audio_review` call measures, in seconds |
| `maxReviewSounds` | `64` | Most sounds one `audio_review` call with `paths` measures in its table |
| `maxPreviewBytes` | `268435456` | Largest file a window, or the Host for a table's `.wav` file, reads to measure it, and most bytes of one file's samples the Host decodes, 256 MiB |
| `maxFolders` | `2000` | Folders one project walk lists, the project folder included |
| `maxSounds` | `5000` | Sounds one project walk collects |

### The tools

| Tool | What it does |
|---|---|
| `audio_search` | Walks the project folder for WAV, MP3, Ogg Vorbis and Opus, FLAC, and AIFF files, skipping hidden folders and `node_modules`, reads each one's headers, and lists the sounds with their kind, format, encoding, channels, sample rate, length, and size, and how many of each kind each folder holds. `query` ranks names that start with it, then names and paths that contain it, then paths that hold its letters in order; `kind` (`effect`, `dialogue`, or `music`) and `folder` narrow the list; `limit` (1 to 200, default 50) and `offset` page it |
| `audio_review` | With `paths`, measures up to `maxReviewSounds` sounds in one table, in the order named: a named folder adds the sounds in and below it in the order of the project walk, and a path that holds no sound keeps a row that says why. Each sound is measured from its start, at most `maxReviewSeconds` of it, for its kind, length, loudness (a sound shorter than one 400 ms block as the block that holds it followed by silence), peak, clipped samples, silence at either end, and, for a sound effect the Host measured, the times of its hits or that it is steady. The Host decodes `.wav` files of integer PCM or float samples itself, without a window, at most `maxPreviewBytes` of a sound's decoded samples; other formats, WAV files in other encodings, and files named `.wav` that are not WAV files go to a window one at a time, and a sound that fails, such as a damaged `.wav` file, keeps its row with the reason. `picture` adds one picture of the waveforms of the sounds the Host measured, numbered as the rows. With `path`, asks a WASD Engine window that may read the Session to decode one sound at its own sample rate and measure it: peak and RMS levels per channel, loudness after ITU-R BS.1770, silence below -60 dBFS at the start and end, the strongest spectral component and the centroid of the sound without its DC offset (none for a sound that holds nothing else), where the loop the game plays meets its own start, and how two channels correlate and balance. It reads how Godot imports the sound from the `.import` file beside it, returns the waveform and spectrogram picture only when `picture` is true and the model takes images, and with `show` opens the sound in the Audio tab of the Session the user follows: a subagent's or teammate's opens in its lead's. `start` and `end` measure part of a long track, at most `maxReviewSeconds`; a sound longer than the Audio tab decodes (its `maxDecodedSeconds`, 20 minutes by default), or whose decoded samples would take more memory than its `maxDecodedBytes` (512 MiB by default), fails with `AUDIO_TOO_LARGE` before the window decodes it |

A sound's kind comes from the first word of its file name, or of its folders from the nearest, that names one: `sfx`, `fx`, `sound`, `foley`, `ui`, or `ambience` for sound effects, `voice`, `vo`, `dialogue`, `speech`, `narrator`, or `bark` for dialogue, and `music`, `bgm`, `ost`, `soundtrack`, `song`, or `jingle` for music. A path without such a word is music from 30 seconds on and a sound effect otherwise.

Under a table, check lines name what a game plays badly: sounds of one kind whose loudness lies more than 6 dB apart, a sound effect or line that starts 50 ms or more late, clipped samples, music with 0.25 s or more of silence at an end, which a loop plays as a gap, and a sound measured only in part. A line then says what the table leaves out: sounds past the cap, folders the walk could not read or list in full, and sounds that need a window.

The one-sound review's text warns about what a game plays badly: samples that reach full scale and clip, samples that are NaN or infinite, which the figures count as silence, a peak 40 dB or more above full scale, as an unstable filter makes, a DC offset, a sound effect or line that starts with 50 ms or more of silence and so plays late, a seam that clicks where Godot loops the sound, channels in opposite phase, and stereo files whose channels hold the same samples.

The seam is that of the loop the game plays, measured from the samples on either side of its jump in the whole decoded sound, wherever the measured stretch lies: between the loop points of Godot's import, a WAV import's in sample frames and an Ogg or MP3 import's from its offset to the end of the sound, or between those of the first loop a WAV file's sampler chunk stores, which Godot follows by default: forward, back and forth, or backward, by the loop's type, and a loop of a type Godot does not play is no loop; a sound that nothing loops repeats whole. A ping-pong loop has no seam, a backward loop's jump joins the same two frames as a forward one's, and the review says when a loop lies outside the sound or its points cannot be placed, instead of measuring another seam.

Agents connected through WASD Engine's MCP server reach the tools under the provider `audio`, each with a required `project`, the absolute path of the game project's folder; both are marked read-only, run in the connected agent's Session of that project, take sound paths from the `project` folder also when a game project registered above it holds the Session, and send the picture as PNG bytes after the result's text. `search_game_tools` reports the provider ready, adding while no WASD Engine window is open that `audio_review` measures only `.wav` files, with `paths`, until the user opens one.

### The audio module

The `./audio` export is browser-safe and has no dependencies: the client bundle purity gate admits `@deepseek-ai/dsh-game-audio/audio`, and only it, as an inline wire layer, so the Audio tab inlines it while the Host tools and SuperCollider import it. Its errors therefore extend `Error` rather than `HarnessError`: `WavDecodeError` and `DecodePlanError` carry the reason a file does not decode, and each tool that calls the module reads it and reports the failure in its own words.

| Export | What it does |
|---|---|
| `audioFormatOf`, `AUDIO_EXTENSIONS` | The listed formats by lowercase extension, with the media type and whether a browser decodes the format |
| `audioCategoryOf`, `pathWords` | The kind of a sound from its path and length |
| `probeAudio` | What a file's headers say, from a few small byte windows: WAV and AIFF chunks with a WAV sampler chunk's first loop and its type, FLAC STREAMINFO, an MP3's Xing, Info, or VBRI frame count less the LAME encoder delay and padding, or an estimate from its first frame's bit rate, and an Ogg stream's last granule position; a crafted file may state less than it holds |
| `decodePlan`, `DecodePlanError` | How much audio a browser's decoder can make of a file, counted from all of its bytes before it is decoded, as the decoder reads them: a WAV file's samples to the end of the file, the samples of every FLAC frame header whose CRC-8 matches, whatever its STREAMINFO states, the chain of MP3 frames a decoder follows from the first, and the Ogg pages of the first audio stream whose CRC-32 matches, at the most each Opus or Vorbis packet yields; the count stops at a given length. For MP3 and Ogg the plan holds only the frames and pages it counted, which the window decodes alone, so the decoder cannot make more audio than the plan allows |
| `openAiff`, `decodeAiff` | AIFF and AIFC samples, which browsers do not decode: integer PCM of 8 to 32 bits in either byte order, unsigned 8-bit, and 32-bit and 64-bit float; `openAiff` locates them and reads one at a time without copying them, and `decodeAiff` copies them all |
| `decodeWav`, `decodeWavSteps`, `findWavData`, `encodeWav16`, `WavDecodeError`, `WAV_MAX_CHANNELS`, `WAV_SAMPLE_RATES` | WAV files of 8-, 16-, 24-, and 32-bit integer PCM or 32-bit float, also in the extensible format, with 1 to 64 channels at 1 to 768 kHz, decoded to float samples, with a reason for each file it does not decode: `findWavData` finds the samples from the chunks before them, also in the first bytes of a large file, and reads a data chunk that states 0 bytes, as a writer that streams leaves it, to the end of the file, and `decodeWav` decodes all of them or the first frames, as `decodeWavSteps` does in steps; and 16-bit PCM WAV files written from float samples, with a sampler chunk that marks the whole sound as a forward loop when asked |
| `analyzeAudio`, `integratedLoudness`, `paddedLoudness`, `loopSeam`, `seamFrames`, `stereoImage`, `seamClicks`, `FAR_BEYOND_FULL_SCALE` | The measurements of interleaved float samples, which count each NaN or infinite sample and read it as silence, so every figure stays finite; `paddedLoudness` reads a sound shorter than one 400 ms block as the block that holds it followed by silence, `loopSeam` measures a loop's seam from the frames that `seamFrames` names on either side of its jump, and `FAR_BEYOND_FULL_SCALE`, a peak of +40 dBFS, is where the audio tools and SuperCollider's analysis warn of a fault rather than a level |
| `countHits` | The hits of a sound: 10 ms windows of the channel mix every 5 ms that lie within 20 dB of the loudest, rise 9 dB or more above the quietest of the 40 ms before, and come 80 ms or more after the last such window; and whether the sound is steady, its windows' 10th to 90th percentiles under 8 dB apart |
| `trimAndLevel` | How a made sound effect is finished: the silence cut to 2 ms before and 20 ms after the sound, with a 2 ms fade in and a 10 ms fade out, unless it loops; then gain alone to a loudness, measured as a table measures it, held so the peak stays under a ceiling |
| `drawAudioImage`, `describeAudioImage` | The picture as raw RGB, and the sentence that states its panels and grid |
| `drawWaveformSheet`, `waveformColumns`, `waveformSheetSize` | One picture of the waveforms of many sounds: a numbered panel per sound, eight to a row, each over the sound's own length at full scale with a tick at each hit; a sound is reduced to its panel's columns once measured, and the caller passes the drawer of the numbers |
| `analyzeAudioSteps`, `stereoImageSteps`, `paddedLoudnessSteps`, `countHitsSteps`, `drawAudioImageSteps`, `waveformColumnsSteps`, `finish` | The same measurements and pictures as generators that pause after about `STEP_FRAMES` frames or one picture column: `finish` runs one to its end at once, and the Audio tab and the Host's table run them a slice at a time between their other events |
| `AUDIO_ERROR` | The tools' error codes, with which a window answers a request it cannot fulfil |

The `./png` export, `encodePng`, encodes the picture's RGB pixels as a PNG file with `node:zlib`, so only Host code imports it: the SuperCollider tools and `godot_audio`.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

`audio_review` resolves the path inside the project folder, checks its format and that a file is there, reads its headers and Godot import on the Host, and emits the scoped waterfall event `game-audio/measure` with the Session's Agent as scope, naming the loop the game plays, in seconds, as the loop whose seam to measure. The request names the sound from the folder in the Session's header, against which the window resolves the Session's paths, so an agent whose working directory moved below the project folder, as after `working_directory` or for a subagent started in a subfolder, measures the file it named. The Remote events allowlist forwards the request to the windows that may read the Session; the first browser plugin that answers reads the file through `workspaceFiles.readBytes`, decodes it, measures the window, and draws the picture, and the plugin's fallback rejects with `AUDIO_NO_WINDOW` when no window answers. While the Host's optional `typertGateway` reports no window connected, a review fails with `AUDIO_NO_WINDOW` at once instead of emitting the request, which the gateway would keep for a window that connects later. Every window answers every request it may, one sound at a time, so the Host sends one request at a time, in the order the calls came: a call's time limit, `measureTimeoutMs`, counts from its request, not from the start of its wait behind other calls, and a call that ends while it waits leaves the line without a request. The tool has no time limit of its own. The Host validates every field of the answer with bounds before it reaches a result: finite numbers, at most 64 channels, and a PNG of at most 16 MiB. A window's own failure keeps its message and code, such as `AUDIO_UNREADABLE`, and names the sound as the agent named it. `show` emits `game-audio/reveal` for the root of the caller's subagent tree, found through the optional `subagents` service, or for the caller's own Session when it has no live root; the Audio tab answers by opening the sound.

`audio_review` with `paths` first finds its rows: each path is resolved inside the project folder, a folder is walked as `audio_search` walks the project, with the same caps, and each sound counts once. The Host reads each `.wav` file, four at a time and a file over 16 MiB alone: the chunks before its samples, which `findWavData` finds in the first 64 KiB or else in the whole file, and then only the samples of its first `maxReviewSeconds`, at most as many frames as `maxPreviewBytes` holds once decoded to 32-bit float. It decodes them with `decodeWavSteps` and measures them with the generator measurements, hits, waveform columns, and the loudness of a short sound included, letting the Host handle its other events every 10 ms; a drawn sound keeps only its panel's columns. Once the call ends, the Host starts no further file, and the call fails with its reason after the measurements in progress stop at their next step. A WAV encoding the decoder does not read, such as ADPCM, A-law, or μ-law, a file named `.wav` that is not a RIFF WAVE file, and every other format go to the windows as the one-sound request without a picture, one at a time in row order, and once a request finds no window or goes unanswered, the remaining sounds are not asked. A `.wav` file without a format chunk of 1 to 64 channels at 1 to 768 kHz before its data, or without a data chunk, decodes nowhere and keeps its row with the reason at once, as does a file that cannot be read or a measurement that fails. The table is stored as the call's value, which the result's text is rendered from.

`audio_search` walks the folder on the Host and probes every listed sound, eight at a time; the plugin keeps each probe while the file's size and modification time stay the same, for as many files as `maxSounds`.

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Config, the probe cache, the measure request and its fallback, the Session's picture attachments, tool registration, and the game MCP provider |
| [`src/tools.ts`](src/tools.ts) | The tool definitions, their arguments, and their values |
| [`src/table.ts`](src/table.ts) | `audio_review` with `paths`: the rows, the measurements on the Host, the window's sounds, and the picture |
| [`src/window.ts`](src/window.ts) | A window's measurement of a sound, with the path as the window reads it |
| [`src/describe.ts`](src/describe.ts) | The text of the results |
| [`src/loop.ts`](src/loop.ts) | The loop the game plays, from the Godot import and the WAV file's sampler chunk |
| [`src/scan.ts`](src/scan.ts) | The project walk |
| [`src/files.ts`](src/files.ts) | Header probes over a file handle and the Godot import reader |
| [`src/result.ts`](src/result.ts) | Validation of a window's answer and of a stored result's fields |
| [`src/mcp.ts`](src/mcp.ts) | The tools for connected agents and the provider's instructions |
| [`src/types.ts`](src/types.ts) | The browser-safe request, answer, and reveal types and the two events |
| [`src/png.ts`](src/png.ts) | The `./png` module: PNG encoding of the picture on the Host |
| [`src/audio/`](src/audio/index.ts) | The `./audio` module |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

These pages cover the tab that plays the sounds and the server that offers the tools to other agents.

- [ui-game-audio](../ui-game-audio/README.md) — the Audio tab, which answers the measure requests.
- [game-mcp](../game-mcp/README.md) — the MCP server for agents on this computer.
- [supercollider](../supercollider/README.md) — the sound design tools, whose renders use the same measurements and picture.
- [Game tools subsystem page](../../../docs/subsystems/gamedev.md) — the game tools, their rows, and the MCP server.

-----

<a id="model-experience"></a>
## Model Experience

### Tool declarations

#### What the model sees

The Session's agent sees `audio_search`, with the optional `query`, `kind`, `folder`, `limit`, and `offset`, and `audio_review`, with the optional `paths`, `path`, `start`, `end`, `picture`, and `show`, of which a call passes `paths` or `path`. The descriptions name the formats, how a sound's kind is found, the measurements of the table and of one sound, which formats need a WASD Engine window, and that the agent cannot listen. A connected agent sees the same tools, each with a required `project`, the provider's line in the server instructions, and, when it searches the plugin, its guide, which asks it to measure sounds in one `audio_review` call with `paths` and to review the sound effects that `elevenlabs_sound_effect` measured only where a row leaves a question.

#### Token effect

The two declarations come to about 3,300 characters of JSON; the provider's line adds about 75 characters to the MCP server's instructions, and its guide, about 920, comes in the result of `search_game_tools` with `plugin` `audio`.

#### KV Cache effect

The declarations are static, so they stay in the cached tool prefix.

### Tool results

#### What the model sees

A search result names the number of sounds with the count of each kind and lists one line per sound with its kind, format, encoding, channels, sample rate, length, and size, followed by each folder's counts. A table names its columns, then has one numbered row per sound with its kind, length, loudness, peak, silence at either end, and hits, or why it was not measured, followed by the check lines, what the table leaves out, and that `path` measures one sound in depth; the picture of the waveforms follows as an attachment when the model accepts images. A one-sound review result names the sound's kind and format, how Godot imports it, the measured stretch, the levels and loudness, the silence at either end, the spectrum, the loop seam, the stereo channels, a warning for each problem it found, and a sentence that states the picture's panels and grid, followed by the picture as an attachment when the Session's model accepts images. A failure names the cause: a path outside the project, a missing file, a file that is not a sound, a bad argument, no open window, a sound longer than the window decodes or larger once decoded, or a sound the window could not read, decode, or measure.

#### Token effect

A search result is about 120 characters per sound, for 50 sounds by default and at most 200. A table is about 70 characters per sound and 300 more, for at most 64 sounds, plus with `picture` one PNG picture of 192 to 1,480 pixels by 72 to 520 pixels. A one-sound review result is about 1,000 characters, plus with `picture` one PNG picture of 1024 pixels by 418 to 536 pixels.

#### KV Cache effect

Append-only in the conversation.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits define what the tools measure and where; they are current package constraints.

- **A window decodes most formats** — `audio_review` with `path`, and a table's sounds in formats other than `.wav`, fail at once while no WASD Engine window is open, because the browser decodes MP3, Ogg, and FLAC; a table's `.wav` files and `audio_search` work without one.
- **Length** — a window decodes a whole sound to measure part of it, so a sound longer than the Audio tab decodes, or that would take more memory decoded, cannot be reviewed; an Ogg Vorbis sound counts at the most its packets can yield, so one close to the caps may be refused although it holds less.
- **No transcript** — a review measures dialogue but does not say what is spoken.
- **Fixed kind words** — the kinds come from English path words and length; a project that names its folders otherwise gets sound effects and music by length.
- **No loudness targets** — a review reports loudness and peak, and a table says when its sounds of one kind lie more than 6 dB apart, but nothing compares a sound with a target level.
- **Hits are a rule of thumb** — a table finds hits in the level envelope of the sound effects the Host measured, so a soft onset, or a second hit within 80 ms of the first, is not counted; the picture shows the waveforms.
- **Formats** — M4A, AAC, WebM, and tracker modules are not listed; a free-format MP3, whose frame headers state no size, and a WAV file in an encoding other than PCM, float, A-law, μ-law, or ADPCM are not decoded, since the window cannot count what they yield; only the first loop of a WAV sampler chunk is read.
- **Generic conversation rows** — the Web UI shows the tool calls in the generic tool row.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The measurements and the picture moved here from the SuperCollider package, which imports them for `render_audio` and `analyze_audio`, and reads its analysis files with `decodeWav`, so both tools report a sound the same way. `elevenlabs_sound_effect` finishes and measures its takes with `trimAndLevel`, `countHits`, and the waveform sheet, so the loudness its table reports is the one a table here measures in the saved file. Godot 4 imports WAV, Ogg Vorbis, and MP3; its WAV import names the loop mode as `edit/loop_mode` (0 follows the file's sampler chunk, 1 is off, 2 forward, 3 ping-pong, 4 backward) with `edit/loop_begin` and `edit/loop_end` in sample frames, and its Ogg and MP3 imports name `loop` and `loop_offset` in seconds.

</details>

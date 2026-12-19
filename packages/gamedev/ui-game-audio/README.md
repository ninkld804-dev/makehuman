---
description: "The right Sidebar's Audio tab: the game project's sound effects, dialogue, and music, searchable, filtered by kind, and grouped by folder with each sound's length, played with its waveform, a repeat that loops it seamlessly, and details of its format, loudness, and peak; it also decodes and measures sounds for the agent's audio_review, opens the sounds an agent shows, shows the conversation's row of the ElevenLabs music tool's calls, and credits ACE Music for the music it composed in that row, below each such Turn's answer, and in the tab."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-game-audio

English | [中文](README.zh.md)

## Summary

The Audio tab lets the user listen to the sounds of the Session's game project without leaving WASD Engine. It lists the project's sound effects, dialogue, and music by folder with their lengths, with search and a kind filter. A click plays a sound with its waveform, which a click or drag scrubs, and the arrow keys move on while one plays. A repeat control loops the sound without a gap, and the details show its format, length, loudness, and peak with notes on problems. The tab also decodes and measures sounds for the agent's `audio_review`.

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

The WASDEngine overlay [`game-tools.cordis.patch.yml`](../../bundle/web-app/wasdengine/game-tools.cordis.patch.yml) inserts the row `ui-game-audio` into every Web and Desktop profile, after the Assets tab's row, without configuration:

```yaml
- id: ui-game-audio
  name: '@deepseek-ai/dsh-client-ui-game-audio'
```

The row's Host half is empty; the Loader row exists so the Host serves the `./client` bundle. The browser plugin registers the right Sidebar's `audio` page type with a guide entry at order 3, after the Assets tab's.

| Field | Default | Meaning |
|---|---|---|
| `maxFolders` | `2000` | Folders one walk lists, the project folder included, before it stops and says the list is incomplete |
| `maxSounds` | `5000` | Sounds one walk collects before it stops and says the list is incomplete |
| `maxPreviewBytes` | `268435456` | Largest file the tab reads, 256 MiB; a larger sound shows a notice |
| `maxDecodedSeconds` | `1200` | Longest sound the tab decodes, 20 minutes; a longer sound shows a notice |
| `maxDecodedBytes` | `536870912` | Most memory a decoded sound's samples take, four bytes for each sample of each channel, 512 MiB; a sound that would take more shows a notice |
| `maxMeasuredSeconds` | `300` | Longest stretch from a sound's start that the details measure |

### What the tab lists

The tab walks the Session's workspace for WAV, MP3, Ogg Vorbis and Opus, FLAC, and AIFF files, skipping hidden folders and `node_modules`, and reads each sound's headers a few at a time for its length. The list groups the sounds under folder headings, which fold their sounds away; typing in the search field ranks sounds by how well their name or path matches. The All, Effects, Dialogue, and Music filter uses the kinds that `@deepseek-ai/dsh-game-audio` gives sounds: a word of the path such as `sfx`, `voice`, or `music`, or else the length. The list walks again when the tab shows and the last walk is older than 2 s or ten times its duration, and when the refresh control is pressed.

### Listening

A click on a sound selects it, decodes it, and plays it; a click on the sound that plays pauses it. The arrow keys move the selection and play the next sound while one plays. The player shows the waveform, which a click or a drag moves the playhead along, the position and length, the play control, the repeat control, which loops the sound sample-accurately, and the volume. One player serves the window, so one sound plays at a time across Sessions, and a sound stops when another is chosen, when its file changes, or when the tab closes. The selected sound reads again when its file changes, so a sound the agent made again plays as it is now.

### Details

Below the player the tab shows the sound's kind, format with its encoding, sample rate, and channels, length, size, loudness in LUFS, and peak in dBFS, measured by the same functions that the agent's `audio_review` uses. Notes name samples that clip, silence of 50 ms or more before a sound effect or line, a click where the sound's end meets its start while the repeat control is on, measured there also past the stretch the details measure, two channels that hold the same sound, a DC offset, and a sound longer than the details measure.

### Answers to the agent

For a `game-audio/measure` request of a Session that the window may read, the plugin reads the sound, decodes it at its own sample rate, measures the requested stretch and, from the samples on either side of its jump in the whole decoded sound, the seam of the requested loop, and draws the waveform and spectrogram picture as a PNG on a canvas when the request asks for it, one request at a time. Measuring and drawing run in slices of about 10 ms, with the page free to handle its events between them, so a long sound neither freezes the window nor, in a hidden window, waits on throttled timers. A sound longer than `maxDecodedSeconds`, or whose decoded samples would take more than `maxDecodedBytes`, fails with `AUDIO_TOO_LARGE` before it decodes, as the tab refuses it. A request whose call ended while it waited is dropped when its turn comes, and one being answered stops at its next step, an AIFF decode at its next slice; a browser decode, which cannot be stopped, runs to its end. The figures name the sample rate in whole hertz, as AIFF files may state a rate with a fraction. A request of another scope goes to the next window. For `game-audio/reveal`, the plugin opens the sound in that Session's Audio tab, after showing the Session when another one is on screen; a reveal that waits for its Session to come on screen stops when another reveal arrives.

### The music tool's row

The plugin also registers the conversation's row of the ElevenLabs music tool's calls, `elevenlabs_music` of [`@deepseek-ai/dsh-elevenlabs`](../elevenlabs/README.md), in the `tool.call.toolview` slot. The row looks like the generic tool row in every state: its icon and title, the tool name and the prompt's first line as the summary, a failure's first line in its place, and the call's input and output when expanded. For a piece of ACE Music's, the row adds ACE Music's link beside the summary of the collapsed row.

### ACE Music's credit

ACE Music's license asks an app to show its name, linked to https://acemusic.ai, on the screen where users create or play the music that it made, legibly, and not only on hover, at the end of a long page, or for a limited time. The plugin credits it in three places, each with the link "ACE Music" in the link color; a plain click opens the link where the Chat opens links, and a click with a modifier key or another button is left to the browser.

- **The music row** — when the result's metadata names `ace-music-v1-flash`, or its text holds the line `Credit: ACE Music, https://acemusic.ai`, as the text of a call that ended in an error after it saved its piece does, the link stands beside the summary of the collapsed row, outside the row's toggle, at the summary's size.
- **The Turn's line** — the Chat folds a finished Turn's tool rows, the music row among them, under the Turn's summary, so the plugin also registers a hidden Chat node for each `elevenlabs_music` call whose successful result's metadata names `ace-music-v1-flash`, or whose result's text holds that credit line, a call of the tool by a `run_code` program included, and a `conversation.chat.turnTail` entry that reads a Turn's nodes. A finished Turn with such a piece shows "Music by ACE Music" below its answer, outside the fold, in the Chat's secondary text. Both come and go with the conversation service (`uiConversation`); without it, the tab and the row stay.
- **The tab's footer** — after each walk, the tab reads the music record of each Godot project the walk listed, up to 16, `.wasdengine/music.json` beside its `project.godot`, in which the ElevenLabs plugin records the model of each piece it saves, within the Host's byte window. While the tab lists or selects a sound that a record credits to ACE Music, whatever its kind, or music that no record names, such as a piece made before the records were kept, a footer below the list reads "Music may be composed with ACE Music"; music that a record names as another model's brings none. Paths match without case, and a path that any entry credits to ACE Music counts as ACE Music's. The footer follows the scrolling list instead of ending it, so it stays on screen however long the list is.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The tab adds no Host service: it lists the workspace with `workspaceFiles.list`, reads headers and files with `workspaceFiles.readBytes`, and follows the selected file with the `file` resource; the Host reads a workspace path whose first segment is `~` in the home folder, so the tab sends a path through a folder named `~` as `./~/…`. Before a sound decodes, the tab and `audio_review` count how much audio the browser's decoder can make of it with `decodePlan` from `@deepseek-ai/dsh-game-audio/audio`, from all of its bytes and not the length its headers state, which a crafted file may understate: a WAV file's samples to its end, the samples of every FLAC frame header whose CRC-8 matches, the chain of MP3 frames a decoder follows, and the Ogg pages of the first audio stream whose CRC-32 matches, at the most each packet yields. A sound past `maxDecodedSeconds`, or whose samples would take more than `maxDecodedBytes` at the file's rate and channels, is refused before it decodes, and for MP3 and Ogg the browser decodes only the frames and pages that were counted, so its decoder cannot make more audio than the count allows; the decoded sound is held to both caps again. A file the count cannot read, such as a free-format MP3 or a WAV encoding other than PCM, float, A-law, μ-law, or ADPCM, is not decoded. Browsers decode WAV, MP3, Ogg, and FLAC through an `OfflineAudioContext` created at the rate the headers name, so the samples keep the file's rate; AIFF files decode with `openAiff` from `@deepseek-ai/dsh-game-audio/audio`, which the client bundle inlines: after checking that an AudioBuffer holds the file's channels and rate and that the sound is within `maxDecodedSeconds`, the samples go straight into the buffer a slice at a time, with the page free to handle its events between slices; the decode waits for those events through a message to the page, which Chromium does not throttle in a hidden window as it does timers. The player is one `AudioContext` for the window, created on the first play, with one gain node for the volume and a new `AudioBufferSourceNode` for each start.

| File | Role |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | Config, each Session's state, the tab type and seats, the player, the answers to the measure and reveal events, the music tool's row, and, with the conversation service, the pieces' Definition and the Turn's line |
| [`src/client/AudioTab.tsx`](src/client/AudioTab.tsx) | The tab body: search, filter, player, list, ACE Music's footer, and the empty and failed states |
| [`src/client/SoundList.tsx`](src/client/SoundList.tsx) | The list with its folder headings and keyboard movement |
| [`src/client/SoundPlayer.tsx`](src/client/SoundPlayer.tsx) | Reading and decoding the selected sound, the waveform, the controls, and the details |
| [`src/client/source.ts`](src/client/source.ts) | One Session's walk, header probes, music records, and choices |
| [`src/client/music-record.ts`](src/client/music-record.ts) | A Godot project's music record, read as whether ACE Music composed each piece |
| [`src/client/scan.ts`](src/client/scan.ts) | The sound walk over the Assets tab's project walk (`@deepseek-ai/dsh-client-ui-game-assets/client/project-tab`), which also gives the walk state, the Sessions' states, the reveal, and the file re-reads |
| [`src/client/rows.ts`](src/client/rows.ts) | The list rows: kinds, filter, search, folders, and arrow movement |
| [`src/client/read.ts`](src/client/read.ts) | Complete and windowed reads |
| [`src/client/decode.ts`](src/client/decode.ts) | Decoding, the measurements, and the picture |
| [`src/client/agent.ts`](src/client/agent.ts) | The answer to a measure request |
| [`src/client/playback.ts`](src/client/playback.ts) | The window's player |
| [`src/client/peaks.ts`](src/client/peaks.ts) | The waveform's shape |
| [`src/client/MusicRow.tsx`](src/client/MusicRow.tsx) | The `elevenlabs_music` row: the generic tool row's look, and ACE Music's link for a piece whose result's metadata names `ace-music-v1-flash` |
| [`src/client/music-tool.ts`](src/client/music-tool.ts) | The music tool's name, ACE Music v1 Flash's id in a result's metadata, the credit line of a result's text, and ACE Music's address |
| [`src/client/ace-music-definition.ts`](src/client/ace-music-definition.ts) | The hidden Chat node of each piece that ACE Music composed, by its call, and the id of the Turn's line |
| [`src/client/AceMusicCredit.tsx`](src/client/AceMusicCredit.tsx) | ACE Music's link, the copy around it, and the Turn's line |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

These pages cover the agent's audio tools, the music tool, and the tab beside this one.

- [game-audio](../game-audio/README.md) — the agent's audio tools and the shared audio module.
- [ui-game-assets](../ui-game-assets/README.md) — the Assets tab for the project's 2D and 3D art.
- [elevenlabs](../elevenlabs/README.md) — the music tool whose calls the music row shows, and where WASD Engine credits ACE Music.
- [Game tools subsystem page](../../../docs/subsystems/gamedev.md) — the game tools, their rows, and the MCP server.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through `dsh-game-audio`, whose `audio_review` renders the measurements and picture this package makes as bounded tool results.

#### KV Cache effect

No direct invalidation; the named consumer owns any request-prefix changes.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits define what the tab and the music row play and show; they are current package constraints.

- **No live list** — the list follows the project only when the tab shows or the refresh control is used; the selected sound itself reloads as it changes.
- **Whole-file decoding** — a sound decodes completely before it plays, so a long music track takes a moment and memory in proportion to its length.
- **Browser formats** — a WAV file in an encoding the browser does not decode, such as ADPCM, or whose output the decode count cannot bound, such as a free-format MP3, shows a notice instead of playing.
- **Fixed skip rule** — the walk always skips hidden folders and `node_modules`; sounds kept in a hidden folder do not show.
- **Volume is not kept** — the volume and the repeat control reset when WASD Engine starts again.
- **The tab's credit is general for unrecorded music** — the tab knows the model of a piece only from its project's music record, so music that no record names, such as a piece made before the records were kept, a piece in a project past the walk's caps, or a record that cannot be read, brings the credit "Music may be composed with ACE Music", also when ElevenLabs composed it.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

`decodeAudioData` resamples to its context's rate, so the decoding context takes the rate from the file's headers; a file whose headers name none decodes at 48 kHz. Chromium starts an `AudioContext` suspended until a user gesture, so the player creates its context on the first play, which a click or key press starts.

</details>

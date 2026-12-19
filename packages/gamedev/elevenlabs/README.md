---
description: "ElevenLabs for the agent: the elevenlabs_voices, elevenlabs_speech, elevenlabs_sound_effect, elevenlabs_music, elevenlabs_clone_voice, and elevenlabs_delete_voice tools of every Session and of WASD Engine's MCP server, which find or clone voices for characters and save speech, sound effects, and music into the game project, made by the WASD Engine API and charged to the signed-in account's plan."
kind: "package-reference"
---

# @deepseek-ai/dsh-elevenlabs

English | [中文](README.zh.md)

## Summary

The ElevenLabs plugin lets the agent voice a game's characters and make its sound effects and music with [ElevenLabs](https://elevenlabs.io). It finds voices in ElevenLabs' Voice Library or clones one from the user's recordings, speaks lines with Eleven v4 Turbo, makes a game's sound effects with SFX v3 in one call, cut and set to one loudness, and composes music with Music v2.5 or [ACE Music](https://acemusic.ai) v1 Flash, saving each in the game project. The WASD Engine API makes the audio and charges it to the signed-in account's plan. Agents connected through WASD Engine's MCP server get the same tools.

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

The WASDEngine overlay [`game-tools.cordis.patch.yml`](../../bundle/web-app/wasdengine/game-tools.cordis.patch.yml) inserts the row `elevenlabs` into every Web and Desktop profile, with the WASDEngine API origin, the same expression as the account sign-in's `inferenceOrigin` in [`gateway.cordis.patch.yml`](../../bundle/base/wasdengine/gateway.cordis.patch.yml):

```yaml
- id: elevenlabs
  name: '@deepseek-ai/dsh-elevenlabs'
  config:
    apiOrigin: !!js >-
      ctx.get('launchEnvironment')?.getFrom('WASDENGINE_ORIGIN', ['process', 'user-env'])?.value || 'https://api.wasdengine.com'
```

The Plugins page's Game tools tab lists the row, and its switch turns it off with `- id: elevenlabs` and `disabled: true` in the profile patch. Activation makes no request. The plugin needs the `tools` and `workingDirectory` services; each call reads the account token of the `deepseekAccount` service, and with the `gameMcp` service of [`@deepseek-ai/dsh-game-mcp`](../game-mcp/README.md) it offers its tools to connected agents.

| Field | Default | Meaning |
|---|---|---|
| `apiOrigin` | `https://api.wasdengine.com` | Origin of the WASD Engine API; the account sign-in releases its token only to its `inferenceOrigin`, so the two must match |
| `searchTimeoutMs` | `30000` | Time limit of one `elevenlabs_voices` call |
| `generationTimeoutMs` | `210000` | Time limit of the audio of one `elevenlabs_speech` call, which has 30 seconds more to save it, of one `elevenlabs_clone_voice` call, and of each sound of an `elevenlabs_sound_effect` call |
| `musicTimeoutMs` | `660000` | Time limit of the music of one `elevenlabs_music` call, which has 30 seconds more to save it |
| `batchTimeoutMs` | `600000` | Time limit of one `elevenlabs_sound_effect` call; no sound starts later than this less `generationTimeoutMs` and 30 seconds, so it must be longer than both together |
| `maxItems` | `64` | Most sounds one `elevenlabs_sound_effect` call makes |
| `maxConcurrent` | `2` | Most sounds made at once, shared by every call of the plugin |
| `busyRetries` | `5` | Most times one sound is tried again after busy answers |
| `busyWaitMs` | `120000` | Most time one `elevenlabs_sound_effect` call waits on busy answers |
| `defaultLoudness` | `-20` | Loudness in LUFS, from -40 to -10, that each `.wav` sound effect is set to when the call names none |

### The tools

| Tool | What it does |
|---|---|
| `elevenlabs_voices` | Lists voices for `query`, a description such as "old British wizard", in ElevenLabs' Voice Library, with `source` `default` its default voices, or with `source` `mine` the voices the account cloned, with each voice's id, name, gender, age, accent, language, use case, and description. `gender`, `age`, `accent`, `language`, and `use_case` filter the list; `page` and `limit` (1 to 30, default 10) page it. Free |
| `elevenlabs_speech` | Speaks `text` (at most 5,000 characters) in the voice `voice_id` with Eleven v4 Turbo and saves it at `path`. Audio tags in square brackets, such as `[whispers]`, direct the delivery; `language`, `speed` (0.7 to 1.2), `stability`, `similarity`, `style` (0 to 1), `seed`, `previous_text`, and `next_text` shape it |
| `elevenlabs_sound_effect` | Makes every sound effect of a set with SFX v3 in one call, each item of `items` with its `path` and `prompt`, or one sound from `prompt` and `path`; `style` goes before every prompt, `duration_seconds` (0.5 to 30) fixes a length, `loop` makes a sound repeat without a seam, and `prompt_influence` (0 to 1) sets how closely it follows the prompt. Each `.wav` is cut, set to `loudness` (-40 to -10 LUFS), and measured, and the result is one table with one picture of the waveforms |
| `elevenlabs_music` | Composes music from `prompt` with ACE Music v1 Flash or Music v2.5 and saves it at `path`; `duration_seconds` (3 to 300) fixes its length and `instrumental` leaves out vocals |
| `elevenlabs_clone_voice` | Clones a voice named `name` from the `samples`, 1 to 5 `.wav` or `.mp3` recordings of one speaker, after the user confirms consent; `description` and `remove_background_noise` are optional. The new voice speaks only for the account |
| `elevenlabs_delete_voice` | Deletes the account's clone `voice_id`, which frees its place |

`path` is relative to the Session's working directory or absolute, and its extension picks the file type: `.mp3` or `.wav` for speech and sound effects, `.mp3` for music. A call checks the path and every argument before the paid request: a path that names a folder or an existing file, unless `replace` is true, costs nothing. The file is written through a temporary file beside it and appears complete or not at all. A result names the file, its size, the audio's length, and, for a looping sound effect and for music, how Godot loops it: a `.wav` loop that the tool finished repeats with Godot's default import settings, and any other loop names the import option to set.

### Music and ACE Music's credit

WASD Engine's own servers compose an instrumental piece whose `duration_seconds` is 10 or more with ACE Music v1 Flash while one of them is free, and ElevenLabs Music v2.5 composes every other piece and any piece that those servers fail to make in time. The result names the model that composed the piece and keeps its id as the result's metadata; a piece of ACE Music's adds the line `Credit: ACE Music, https://acemusic.ai`. A call that ends in an error after it saved its piece, such as one stopped while the piece was saved, keeps the piece's text, with that line, after the error. Each piece saved in a Godot project goes, before the call ends, into the project's music record, `.wasdengine/music.json` in the folder of the nearest `project.godot` above the piece: a JSON object whose `format` is 1 and whose `pieces` list each piece's `path` in the project, `/`-separated, with the id of the `model` that composed it, earliest first. A piece saved again at the same path replaces its entry, the record keeps the latest 1,000 pieces, a piece outside every Godot project is not recorded, and a record that cannot be read or written stays as it was while the plugin logs a warning. Changes to one record run one at a time for the Session's agent and connected agents alike. ACE Music's license asks an app to show its name, linked to https://acemusic.ai, where users create or play the music that it made, so the Audio tab's browser plugin [`@deepseek-ai/dsh-client-ui-game-audio`](../ui-game-audio/README.md) shows the link "ACE Music" in three places: beside the summary of the collapsed row in which the Web shows such a call, a row like the generic tool row; below the answer of a finished Turn that made such a piece, as "Music by ACE Music", which stays when the Chat folds the Turn's tool rows; and below the Audio tab's list while it lists a piece that the record credits to ACE Music, or music that the record does not name, as "Music may be composed with ACE Music". A plain click opens it where the Chat opens links. [`@deepseek-ai/dsh-wasd-plugins`](../wasd-plugins/README.md) reads the record for a released game's credits and for the credit below a video in its video preview. ACE Music's terms forbid imitating the voice, name, or likeness of a real singer or artist without their consent, so the tool's description asks the agent to describe the sound and name no artists or songs.

### Sound effect sets

`elevenlabs_sound_effect` makes every sound of a set in one call. Each item of `items`, at most `maxItems`, names its `path`, relative to `folder` when the call gives one, and its `prompt`, and may set its own `duration_seconds`, `loop`, `prompt_influence`, and `loudness`, which take the place of the call's. Before the first request the call checks every item and holds every file, so a wrong path or argument costs nothing and no two calls write one file; a call refused there fails with a `ToolArgsError` (`INVALID_ARGS`) that lists every problem found. The sounds are made `maxConcurrent` at a time, a number that every call of the plugin shares, by the set runner of the [`@deepseek-ai/dsh-game-mcp`](../game-mcp/README.md) kit: a busy answer is tried again up to `busyRetries` times within `busyWaitMs`, a request that was never sent (a refused connection, a host name that does not resolve, or no connection in time) is tried once more, a sound whose request may have reached the API without audio coming back is not, since that could pay for it twice, a used-up plan stops the set and keeps the sounds already being made, and no sound starts once the call's time limit leaves too little time to make it.

Each `.wav` take is finished as it arrives: unless it loops or `trim` is false, its silence is cut to 2 ms before and 20 ms after the sound, with a 2 ms fade in and a 10 ms fade out; it is set by gain alone to the loudness asked for, `defaultLoudness` unless the call or item names one, held so that its peaks stay at or under -1 dBFS; and it is saved as 16-bit PCM at the take's rate and channels, a loop with a sampler (`smpl`) chunk that marks the whole sound as a forward loop, which Godot's WAV import follows at its default `edit/loop_mode` of 0 (Detect From WAV). The loudness is measured on the finished sound as a table of `audio_review` measures a file: integrated after ITU-R BS.1770, or for a sound shorter than 0.4 s, over the 400 ms that hold it. An `.mp3` take, a silent take, and a WAV file the decoder does not read are saved as they came. The result is one table, a row per saved sound with its length, loudness, peak, and hits and the gain and cut, or for a loop whether its seam clicks, then what was made but not saved, such as a sound whose download broke off after the API answered with it, and what was not made and why, with the sounds that may have been charged under their own heading; for a model that accepts images, which the tool asks before the first request, one picture of the waveforms follows, numbered as the rows, unless it cannot be drawn or kept, when the table stands alone. A single sound, from `prompt` and `path`, gets one sentence of the same figures.

Agents connected through WASD Engine's MCP server reach the tools under the provider `elevenlabs`, without a Session: `elevenlabs_voices` is marked read-only, the speech and music tools and a single sound effect require `path` as an absolute path, a sound effect set requires an absolute `folder` or, without one, absolute item paths, and `elevenlabs_clone_voice` requires absolute `samples` and `consent: true`. Their audio is charged to the account WASD Engine is signed in to, and the server refuses every call while it is signed out. The provider's description in the overview of the server instructions, and its guide, ask the agent to prefer these tools to SuperCollider for sound effects and music; the guide, the music tool's description, and its results credit ACE Music with its address, https://acemusic.ai. The provider spends the account's AI usage (`spendsUsage`), so after each of its calls the server reads the account again, and while the account is on Free with its usage used up, the server refuses every call ([Free accounts whose usage is used up](../game-mcp/README.md#free-accounts-whose-usage-is-used-up)).

### Prices and the account

The WASD Engine API charges each generation to the AI usage of the account's plan at ElevenLabs' API prices: speech by the characters of its text, sound effects and music by the length of the audio returned, music at the same price whichever model composed it. Voice searches, refused generations, and requests that were never sent cost nothing; a generation whose download breaks off after the API answered with it is charged, and a set names it among the sounds made but not saved. A generation may have been charged when its connection failed after the request was sent, a server on the way answered a 502 or 504 in the API's place, its answer held no audio, or no answer came within its time limit. Its error says so, as does a set's list of sounds not made. The requests go through the process's HTTP dispatcher, which follows the proxy settings, and wait for the answer and for each part of the audio up to the longest of `searchTimeoutMs`, `generationTimeoutMs`, and `musicTimeoutMs` and 60 s more, so that the tools' time limits, and not undici's own limits of 300 s, end a request. Once the plan's AI usage is used up, a call fails with the API's "Usage limit reached" message and asks the agent to have the user upgrade or turn on auto recharge. While WASD Engine is signed out, every call asks the agent to have the user sign in; a token the API refuses (HTTP 401) is reported to the account service, which signs the account out when it is still the stored one.

### Failure codes

A failed call names a code that usage reports count. A call refused before its request for an argument or a path, such as a file that exists without `replace`, a sample that cannot be read, or a file that another call is making, fails with `ElevenLabsError` and `ELEVENLABS_ARGUMENT`; an argument that breaks a tool's schema, and a sound effect set refused while it checks its items, fail with the harness's `ToolArgsError` (`INVALID_ARGS`). A failed request fails with `AudioRequestError` and a code for what the WASD Engine API answered: `ELEVENLABS_ACCOUNT` while WASD Engine is signed out and for HTTP 401 and 403, `ELEVENLABS_USAGE_LIMIT` for 402, `ELEVENLABS_BUSY` for 429, `ELEVENLABS_DECLINED` for 422, `ELEVENLABS_UNAVAILABLE` for a server error (5xx), also a 502 or 504 from a server on the way, `ELEVENLABS_GENERATION_TIMEOUT` when no answer came within the generation's time limit, and `ELEVENLABS_REQUEST` for any other failed request, such as a connection that failed. A single sound effect that stayed busy fails with `ElevenLabsError` and `ELEVENLABS_BUSY`, and a set that saved no sound with `ElevenLabsError` and the code that the failures of all of its sounds share, or without a code when they differ or one has none. A clone whose consent the user did not confirm, and a single sound that was made but not saved, fail without a code.

### Voice clones

`elevenlabs_clone_voice` clones a voice with ElevenLabs Instant Voice Cloning for the signed-in account alone: the WASD Engine API refuses the clone to every other account as an unknown voice, and `elevenlabs_voices` lists it only with `source` `mine`. Cloning needs a Pro or Max plan; it costs nothing, each account keeps up to three clones, and `elevenlabs_delete_voice` frees one. The recordings must be one speaker, 10 seconds to 5 minutes in all, best 1 to 2 minutes of clear speech, each at most 10 MB; they go to the API and on to ElevenLabs, and the plugin keeps no copy.

ElevenLabs makes its account holder confirm, for every clone, the right and consent to clone the voice. Before anything is sent, the user confirms this statement, version `2026-11-11` ([`src/consent.ts`](src/consent.ts)): "These recordings are of my own voice, or of a person who gave me express permission to clone their voice for this purpose, and I will not use the cloned voice to impersonate, deceive, or harm anyone." In a Session, the tool asks through WASD Engine's approval prompt (`ctx.approval`), in the user's language, and a clone that is not approved sends nothing; the Session's audit log records the question and the answer. An agent connected through the MCP server must show its user the statement and pass `consent: true`, because WASD Engine's prompt does not reach it. The API records with each clone the statement's version, where it was confirmed (`app` or `mcp`), and the token that asked.

<a id="plugin-icon"></a>
### Plugin icon

The Plugins page's Game tools tab ([`ui-game-tools`](../ui-game-tools/README.md)) shows the package's [`icon.svg`](icon.svg), which `package.json` names as `icon`. The file embeds ElevenLabs' app icon unaltered in a 36 × 36 canvas: the 11 symbol on a white rounded square, as `https://elevenlabs.io/icon.svg` serves it. ElevenLabs' [brand page](https://elevenlabs.io/brand) offers the symbol for app ecosystems in a square or circular holding shape, in black and white only. ElevenLabs and the ElevenLabs logo are trademarks of ElevenLabs; this repository's license does not cover the logo, which identifies the ElevenLabs integration only. WASD Engine is not affiliated with, made by, or endorsed by ElevenLabs.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Each call, and each sound of a sound effect set, posts one JSON object to the API: `POST /v1/audio/voices`, `/v1/audio/speech`, `/v1/audio/sound-effects`, or `/v1/audio/music` on `apiOrigin`; a clone posts multipart form data to `POST /v1/audio/voices/clone`, and a deletion calls `DELETE /v1/audio/voices/<voice id>`; each goes the token that `deepseekAccount.resolveRequestCredential` releases for that URL in its `x-dsh-auth-token` header, and never follows redirects. A generation's answer is the audio file with its length in milliseconds in `x-audio-duration-ms` and the id of the model that made it in `x-audio-model`, which the client takes as the route's ElevenLabs model (`eleven_v4_turbo`, `eleven_text_to_sound_v3`, or `music_v2_5`) when the header is missing or holds no model id; the client reads at most 64 MiB of audio and 4 MiB of JSON. A music request also sends `x-wasd-audio-credits: ace-music`, the client's promise that it credits ACE Music wherever it shows music that ACE Music composed; without it, the API composes every piece with ElevenLabs. An error answer that the API makes itself is JSON with `type` `error` and an `error` object of `type` and `message`, with an `x-request-id` header, and the client words its message for the agent by status; one whose body cannot be read is worded by its status alone. A 502 or 504 without that JSON, or one whose body broke off without that header, came from a server on the way, such as a proxy, which may have passed the request on: the client does not try it again.

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Config, the account token, the limiter that every call shares, the Session's picture attachments, tool registration, and the game MCP provider |
| [`src/api.ts`](src/api.ts) | The API client: voice search, generations, and error wording |
| [`src/errors.ts`](src/errors.ts) | The failure codes and `ElevenLabsError` |
| [`src/tools.ts`](src/tools.ts) | The tool definitions, argument checks, file writing, and result text |
| [`src/music-record.ts`](src/music-record.ts) | The music record of a Godot project and the order of its changes |
| [`src/sound-effect.ts`](src/sound-effect.ts) | `elevenlabs_sound_effect`: the run of a set's sounds and the result with its picture |
| [`src/sound-set.ts`](src/sound-set.ts) | A set's sounds and their checks, the holds on their files, the finishing of a take, and the result's fields |
| [`src/sound-text.ts`](src/sound-text.ts) | The text of a set's table and of a single sound |
| [`src/consent.ts`](src/consent.ts) | The consent statement, its version, and the approval prompt in eight languages |
| [`src/mcp.ts`](src/mcp.ts) | The tools for connected agents, their `consent` parameter, and the provider's instructions |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

These pages cover the MCP server that offers the tools to other agents and how the game tools connect.

- [game-mcp](../game-mcp/README.md) — the MCP server for agents on this computer.
- [Game tools subsystem page](../../../docs/subsystems/gamedev.md) — the game tools, their rows, and the MCP server.
- [ElevenLabs models](https://elevenlabs.io/docs/overview/models) — Eleven v4 Turbo, SFX v3, and Music v2.5.
- [ACE Music](https://acemusic.ai) — ACE Music v1 Flash, which composes instrumental pieces on WASD Engine's own servers.

-----

<a id="model-experience"></a>
## Model Experience

### Tool declarations

#### What the model sees

The Session's agent sees `elevenlabs_voices`, with the optional `query`, `source`, `gender`, `age`, `accent`, `language`, `use_case`, `page`, and `limit`; `elevenlabs_speech`, with `text`, `voice_id`, `path`, and the optional `language`, `speed`, `stability`, `similarity`, `style`, `seed`, `previous_text`, `next_text`, and `replace`; `elevenlabs_sound_effect`, with the optional `items`, `folder`, `style`, `prompt`, `path`, `duration_seconds`, `loop`, `prompt_influence`, `loudness`, `trim`, and `replace`, of which a call passes `items` or `prompt` and `path`; `elevenlabs_music`, with `prompt`, `path`, and the optional `duration_seconds`, `instrumental`, and `replace`; `elevenlabs_clone_voice`, with `name`, `samples`, and the optional `description` and `remove_background_noise`; and `elevenlabs_delete_voice`, with `voice_id`. The descriptions name the models, with ACE Music's credit and address beside ACE Music v1 Flash, give example descriptions, ask the agent to name no artists or songs in music, mention audio tags, ask for every sound effect of a set in one call, and say that a clone needs the speaker's permission, which the user confirms in WASD Engine, and a Pro or Max plan. A connected agent sees the same tools, with `path`, `folder`, and `samples` described as absolute paths and each item's `path` as relative to `folder` or else absolute, a required `consent` on the clone tool, the provider's line in the server instructions, and, when it searches the plugin, its guide, which asks it to make all of a game's sound effects in one call and judge them from its table and picture instead of calling `audio_review` for each file, to make a sound again only when it is the wrong sound, to give each sound the loudness it plays at beside the others so that the game's code plays every `.wav` at full volume, to name in its reply the files that loop and the loudness of each piece of music when another agent writes the code, and to measure the music in one `audio_review` call with `paths`, and quotes the consent statement. No text the model sees says what a generation costs, so the agent makes what the game needs; only the failure once the account's AI usage is used up asks it to pass on the upgrade to the user.

#### Token effect

The six declarations come to about 9,000 characters of JSON; the provider's line adds about 140 characters to the MCP server's instructions, and its guide, about 2,400, comes in the result of `search_game_tools` with `plugin` `elevenlabs`.

#### KV Cache effect

The declarations are static, so they stay in the cached tool prefix.

### Tool results

#### What the model sees

A voice search names the search and its filters, then one line per voice with its id, name, labels, and description cut to 160 characters, whether a next page exists, and that the id goes to `elevenlabs_speech`. A generation names the file, its size, whether it replaced a file, the audio's length, the model, and for speech the voice and character count, and music that ACE Music v1 Flash composed ends with the line `Credit: ACE Music, https://acemusic.ai`, which also follows the error of a call that ends in one after it saved its piece, after that piece's text; a looping sound effect and music add how Godot loops them: with its default import settings for a finished `.wav` loop, or with the import option they name. A sound effect set names how many sounds were made and how they were finished, then has one row per saved sound with its length, loudness, peak, and hits and the gain and cut, then what was not made and why, followed by the picture of the waveforms when the model accepts images; a single sound effect is one sentence of the same figures. A failure says what to change: an argument out of range, a path that exists, a voice the API refused, a used-up plan, whose message from the WASD Engine API names the account page where the user upgrades or turns on auto recharge and which the agent is asked to pass on to the user, or a signed-out app. A clone names the voice, its id, the recordings, and how many of its clones the account keeps; a deletion names the voice and the clones left.

#### Token effect

A voice search is about 250 characters per voice, for 10 voices by default and at most 30. A generation is one or two sentences. A sound effect set is about 60 characters per sound and 300 more, plus for a model that accepts images one PNG picture of 192 to 1,480 pixels by 72 to 520 pixels.

#### KV Cache effect

Append-only in the conversation.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits define what the tools offer; they are current package constraints.

- **No listening** — the agent cannot hear the audio; it judges a sound effect by its figures and the picture of its waveform, other audio by its length, and the user listens to the file.
- **No player in the conversation** — the Web UI shows the tool calls in the generic tool row, and `elevenlabs_music` in a row like it that credits ACE Music, all without a player; the user plays the files in the Audio tab of [`@deepseek-ai/dsh-client-ui-game-audio`](../ui-game-audio/README.md).
- **No voice design** — the tools use existing voices and clones from recordings; they do not design a voice from a description.
- **One line or piece per call** — a dialogue of several speakers is one call per line, and music is one piece per call without a composition plan or sections; only sound effects come in sets.
- **Loudness by gain alone** — nothing compresses or limits a sound effect, so one whose peaks are high for its loudness stays under the target, and its row says so.
- **MP3 sound effects are not finished** — an `.mp3` sound effect is saved as it comes, without the cut, the loudness, or the figures.
- **Music is MP3** — the API offers music only as MP3, which loops in Godot with the gap of MP3 encoder padding.
- **Library voices can be withdrawn** — when a voice's owner removes it from the Voice Library, it keeps working for the notice period the owner set, 30 days to 2 years, then stops; files already made keep playing, and new lines need another voice.
- **Consent is the user's word** — the tools cannot tell whose voice a recording holds; they record the user's confirmation, and the speaker's permission is the user's responsibility.
- **Clones share the service's voice slots** — every clone takes a custom voice slot in the service's one ElevenLabs workspace, so while the service keeps as many clones as its limit allows, new clones fail until some are deleted.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The API's audio routes pin the models and output formats, refuse voices whose owners set a custom price, and measure the audio they bill. Speech and sound effects come back as 44.1 kHz 128 kbps MP3 or 48 kHz 16-bit WAV, and music as MP3, ElevenLabs' at 48 kHz 192 kbps. The request fields are the tools' arguments under the same names, plus `format`, `mp3` or `wav`, from the file's extension; the voice search sends `limit` as `page_size`. A clone sends `name`, `description`, `remove_background_noise`, `consent` (`true`), `consent_statement` (the version), `consent_channel` (`app` or `mcp`), and each recording as `files`; the API refuses a statement version it does not know.

</details>

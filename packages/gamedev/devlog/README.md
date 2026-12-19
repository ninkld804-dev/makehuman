---
description: "The game's devlog for the agent: devlog_add adds a dated entry for one substantive change to devlog/DEVLOG.md in the game project's folder and files the videos and images that show it in devlog/videos/ and devlog/images/, named by date, so the user can make devlogs later; a system prompt section asks for one short entry for each substantive change, and for a new game one entry once it plays from start to end, with one godot_record video of ordinary play for each entry that shows on screen, for every Session and for connected agents; the Create devlog button turns chosen entries and clips into a devlog video, made by a new Session, or, in the projects view, by another agent from the prompt the dialog writes."
kind: "package-reference"
---

# @deepseek-ai/dsh-devlog

English | [中文](README.zh.md)

## Summary

The devlog plugin keeps a running log of a game's changes for the devlogs the user makes later. After each substantive change, the agent calls `devlog_add` with a short title and a few lines of details, and the entry goes into `devlog/DEVLOG.md` under the day's date; a `godot_record` clip of a change that shows on screen moves into `devlog/videos/`. Connected agents get the same tool. The Create devlog button beside Export / Share turns chosen entries and clips into a devlog video: a new Session narrates, scores, and edits it, or another agent does from the prompt the dialog writes.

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

The WASDEngine overlay [`game-tools.cordis.patch.yml`](../../bundle/web-app/wasdengine/game-tools.cordis.patch.yml) inserts the row `devlog` into every Web and Desktop profile, with its defaults:

```yaml
- id: devlog
  name: '@deepseek-ai/dsh-devlog'
```

| Field | Default | Meaning |
|---|---|---|
| `maxMedia` | `4` | Most videos and images one entry keeps |
| `maxDetailsChars` | `2000` | Longest details text of one entry, in characters, which keeps entries short |

The plugin needs the `tools`, `workingDirectory`, and `typert` services; with the `systemPrompt` service it adds the `devlog` section, with the `gameMcp` service of [`@deepseek-ai/dsh-game-mcp`](../game-mcp/README.md) it offers the tool to connected agents, and with the `connection` and `fs` services it serves the clips that the Create devlog dialog previews. The Plugins page's switch turns the row off, and the agent skips the devlog when the user or the project's instructions, such as its `AGENTS.md`, say not to keep one.

### The devlog

A game's devlog is the `devlog/` folder in the Session's working directory, the game project's folder: `DEVLOG.md` with the entries, `videos/` and `images/` with their files, and the folder's own `.gdignore` and `.gitattributes`. A new `DEVLOG.md` starts with a `# Devlog` heading and a line that says what the file holds. Each entry goes under a `## YYYY-MM-DD` heading of the computer's local date at the call, which the entries of one day share, oldest first, and links its files by their paths in the folder, so the links work wherever the folder is copied:

```markdown
## 2026-11-30

### Double jump and coyote time

The player can jump again in mid-air, and a jump pressed just after leaving a ledge still counts.
- Second jump: 70% of the first jump's height; coyote time 0.12 s

Video: [videos/2026-11-30-double-jump-and-coyote-time.mp4](videos/2026-11-30-double-jump-and-coyote-time.mp4)
```

An entry only appends to the file, so the user may edit or add to everything above it. Fenced code blocks open and close as CommonMark reads them, so a line that starts with inline code, whose backticks close on the same line, opens no block. When a person leaves a fenced code block open at the end of the file, the entry first closes it with a line of the block's opening fence, so the entry does not read as code. A new date heading follows unless the file's last level-1 or level-2 heading outside fenced code is the day's `## YYYY-MM-DD` heading, and a file written with Windows line breaks keeps them.

The files of an entry are named after the date and the entry's title in lowercase letters and digits of any script, joined by hyphens, with `-2`, `-3`, and so on for a name that another file has. A video moves into `videos/`, since a video in a game project is a recording, which no game file uses, and an image is copied into `images/`, since it may be one of the game's own assets. A file already in its folder, such as a video that `godot_record` saved at a `path` there, stays where it is.

The plugin writes the folder's empty `.gdignore`, so Godot neither imports the folder's files nor puts any of them into an export, and its `.gitattributes`, `DEVLOG.md merge=union`, so the entries that two branches add, such as those of Sessions in parallel worktrees, merge without a conflict; each file it finds there already stays as it is. The videos and images stay in version control, so they merge with their branch too.

### The tool

`devlog_add` takes `title`, the change in a few words, at most 100 characters on one line, without leading `#`; `details`, what changed and why as Markdown, at most `maxDetailsChars`, with no heading of levels 1 to 3 outside fenced code and no line of only `=` or `-` right under text, which makes the text a level 1 or 2 heading, as either would break the devlog's own headings, and no fenced code block, nor HTML block that only its end marker ends (one that starts with `<!--`, `<?`, `<!` and a letter, `<![CDATA[`, `<pre`, `<script`, `<style`, or `<textarea`), left open, which would make the entries after it read as code or HTML; and the optional `media`, up to `maxMedia` paths of videos (`.mp4`, `.webm`, `.mov`) and images (`.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`) inside the project folder, relative to it or absolute. Everything is checked before anything is written: a missing file, a folder, another format, a file outside the project folder, also through a symbolic link, and a Windows network path fail with a message that says what to pass. A `devlog/` that leads out of the project folder through a symbolic link, and a `DEVLOG.md` that is a folder or a link, fail before any file moves. An entry whose writing fails puts the videos it moved back and removes the images it copied. The result says where the entry went and where each file went, and from where.

One writer serves every Session of the WASD Engine process and every connected agent, so the entries of one project are written one at a time, in the order of the calls, and parallel calls keep every entry whole.

### Connected agents

Agents connected through WASD Engine's MCP server, such as Claude Code or Codex, reach the tool under the provider `devlog`, titled Devlog, without a Session: `project` is the game project's folder as an absolute path, and `media` paths are absolute or relative to it. The provider's line in the server instructions, `Log a new game once it plays and each later change, with a short video.`, is short because the instructions have to fit in the 4,096 characters that Claude Code passes to its model, and asks for one entry for a new game, not one for each of its features; its guide, which `search_game_tools` returns with `plugin` `devlog`, says the rest, as the Session's section does, with the video's absolute path. Their recordings come from `godot_record` as the Session's do, which saves them in the project's `recordings/` folder, and the tool moves them into the devlog. The provider spends no AI usage and is always ready.

### Create devlog

The browser half puts a Create devlog button right after Export / Share in the header of a game project's Session, and in the New Session row while the Session is blank, for a Peer that may prompt the Session. On a phone the header shows its icon alone, with its name for screen readers and its tooltip. Its dialog lists the devlog's entries, newest first, each with its date, the first line of its details, and a preview of each video and image it links, which plays while the pointer rests on it; a checkbox chooses each entry and each of its clips. Entries that a rendered devlog video covers are marked and start unchecked, the others checked with their clips. The dialog also takes the video's format, landscape (16:9, one to four minutes, for YouTube and Steam) or vertical (9:16, under a minute, for Shorts, TikTok, and Reels), and optional notes, such as what to say or the voice. While the devlog has no entries, Next asks for a video of the game as it is.

Next opens a Session of the project's Workspace, one blank Session that navigation reuses or a new one, and once that Session is open asks the `devlog` Remote to start the devlog video and sends the Session the prompt quoted under [Model Experience](#model-experience) in the user's language, which narrates the video in that language unless the notes ask for another; a Session that does not open leaves no video folder. The dialog shows why the video did not start; when navigation to another Session has taken the dialog away, the Create devlog button of the Session that opened shows the reason once, in a toast. The prompt names the video's folder, the devlog, and the clips by their absolute paths in the project folder: a new Session of a project that already has another Session may work in a worktree of the project, which lacks the new folder, and the absolute paths keep the video's files, with the rendered video that the dialog looks for, in the project folder. The voice-over and music count toward the user's AI usage, which the dialog says.

While the user builds games with another agent, Create devlog also sits under each project's title in the [projects view](../ui-game-mcp/README.md#the-projects-view) that replaces the conversation, after Export / Share, as a labeled button named with the project's title. Its dialog offers the same choices, and an entry without clips says the agent records some. Its last button, **Create prompt**, starts the devlog video through the `devlog` Remote as Next does and shows the prompt for that agent instead of opening a Session. Fixed rules write the prompt in the user's language: the project folder, which the agent passes to WASD Engine's tools as `project`, the video Next asks for, the steps of the `devlog-video` skill with WASD Engine's tool names, since the agent has no WASD Engine skills, and the notes, which win over the steps. **Copy prompt** copies it, or selects it where the window refuses the clipboard. **Back** returns to the choices; Create prompt again shows the same prompt for the same choices, and starts another devlog video, with its own folder, for other choices.

In the projects view, each project's tile also shows the devlog's latest clip, from the newest entry that links a file that is there, its last such file: a video plays muted on a loop, or shows its first frame for a user who asked for reduced motion, and an image, such as a GIF, shows as it is. It shows once it loads, so the view's placeholder stays while the devlog has no clip or the clip does not load. The tile reads the devlog when it appears and again whenever the window regains focus or becomes visible, such as after the other agent added an entry.

### Devlog videos

Each devlog video gets a folder in `devlog/episodes/` named after the local date it was started, with `-2`, `-3`, and so on for another one that day. Its `episode.json` holds the video's number, one more than the devlog videos rendered before it, the start time, the format, the notes, and the covered entries with their chosen clips, in the devlog's order; each entry is named by its date and title, and also by its `occurrence` when an earlier entry has both. The Session follows the bundled `devlog-video` skill of the WASDEngine overlay: it reads the entries and looks at every clip, records new footage with `godot_record` into the folder's `footage/` where a change lacks a good clip, writes the script into `script.md`, voices each scene and makes music with the ElevenLabs tools into `audio/`, and cuts it all with the Blender tools' [`edit_video`](../blender/README.md) into the video in the folder, with its captions as an `.srt` file beside it; another agent follows the same steps from its prompt. An entry counts as covered once a video file is in the folder of a devlog video that covers it.

`devlog/episodes/.gitignore` keeps the rendered videos, the `.mp4` files directly in each video's folder, out of git, since a few minutes of video can outgrow what a Git host takes in one file; the narration, music, footage, script, and `episode.json` that make the video stay in.

### The Remote and the media route

The `devlog` Remote has two methods, both `owner-only` in LiveShare, whose shares leave the namespace out:

| Method | Returns |
|---|---|
| `project(directory)` | The entries of the project folder's `devlog/DEVLOG.md`, each with its date, title, occurrence, summary, linked videos and images with whether each file exists, and the folder of the latest rendered devlog video that covers it; and the devlog videos started, with their number, start time, and rendered video |
| `startEpisode(directory, request)` | Checks the request's entries and clips against the devlog, then makes the video's folder with its `episode.json`, and returns the folder, the number, and the covered entries; refuses with `devlog/request` for no entry while the devlog has entries or notes over 2,000 characters, `devlog/unknown-entry` for an entry the devlog lacks, and `devlog/unknown-media` for a clip the entry does not link or that is gone |

The entries are read from `DEVLOG.md` as `devlog_add` writes it and as people edit it: an entry is a `###` heading under a `## YYYY-MM-DD` heading outside fenced code, and its files are the links into `videos/` and `images/` beside it that stay in their folder. Entries under one date may share a title, so each has an `occurrence`, which counts the entries with its date and title from 1 in the file's order; a request names an entry by its date, title, and `occurrence`, which it may leave out for the first. `GET /api/devlog.media?root=<project>&path=<file>` serves a video or image of the devlog with its media type, whole or the byte range a `Range` header asks for, and refuses a file whose real path leaves the project's `devlog/` folder; the connection authenticates it and serves it to the owner only.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

A video moves by a hard link to its new name, which fails while another file has the name, and then the old name goes; on a file system without hard links it is copied exclusively and the original removed. When the old name cannot be removed, such as for a file another program holds open, the video keeps it, after a hard link as a second name of the same file, and counts as copied, so an entry that fails removes only the new name. An image is copied exclusively. The writer makes the devlog folder and its two files when they are missing, reads `DEVLOG.md` once per entry to find its last day, files the media, and then appends the entry, or creates the file exclusively when it was missing; a file that holds only whitespace is written whole.

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Config, the tool's registration, the system prompt section, the media route, and the `devlog` Remote |
| [`src/devlog.ts`](src/devlog.ts) | The devlog's folder and format, the media's names, and the writer that adds each project's entries one at a time |
| [`src/tools.ts`](src/tools.ts) | The tool definition, its arguments, and its result |
| [`src/prompt.ts`](src/prompt.ts) | The system prompt section, and the MCP provider's description and guide |
| [`src/mcp.ts`](src/mcp.ts) | The tool for connected agents |
| [`src/episodes.ts`](src/episodes.ts) | Reading the entries and their files, the devlog videos and the entries they cover, and starting a devlog video |
| [`src/media.ts`](src/media.ts) | The media route |
| [`src/paths.ts`](src/paths.ts) | The path checks: network shares, and where a path lies inside a folder |
| [`src/types.ts`](src/types.ts) | The types the Remote shares with the browser half |
| [`src/client/`](src/client/) | The Create devlog button and dialog, its copy in eight languages, the prompts it sends or writes, and the devlog's latest clip on the projects view's tiles |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

These pages cover the recordings an entry keeps and where the game project's other files go.

- [godot](../godot/README.md) — `godot_record`, which records the videos with events or code that play the game, and the screenshots that Godot tools save with `save`, which stand in when a recording fails.
- [art-references](../art-references/README.md) — reference images, which the project keeps in `references/`, out of the game.
- [game-mcp](../game-mcp/README.md) — the MCP server for agents on this computer.
- [blender](../blender/README.md) — `edit_video`, which cuts a devlog video's clips, narration, and music into the video.
- [elevenlabs](../elevenlabs/README.md) — the voice-over and music of a devlog video.
- [Game tools subsystem page](../../../docs/subsystems/gamedev.md) — the game tools and their rows.

-----

<a id="model-experience"></a>
## Model Experience

### System prompt

#### What the model sees

While the Session has `devlog_add`, the `devlog` section, under `# Devlog`, says what the devlog is for; to add an entry for each substantive change once it works, before the turn ends, and to make it the last item of a todo list; what counts, that a new game gets one entry when the whole game first plays from start to end and none while it is built, and what to leave out; to leave the devlog to the agent that gave a helper its task; how short an entry is; and to skip the devlog when the user or the project's instructions say so. While the Session also has `godot_record`, it asks for one 5 to 15 second video of ordinary play for each entry that shows on screen or in play, taken once with events or code, with no script, scene, or cheat added to the game for it, and for a screenshot when recording fails; without it, for a video or screenshot when the agent can capture one. As the Web and Desktop profiles compose it, with the Godot tools:

##### The `devlog` section

```markdown
# Devlog

Keep the game's devlog, from which the user makes devlogs later: devlog/DEVLOG.md in the project folder, where devlog_add puts each entry under the date it was added and files its videos and images beside it.

- After each substantive change to the game, once it works, add an entry with devlog_add: a new or changed mechanic, control, level, character, enemy, item, menu, HUD, art, animation, lighting, effect, sound, or music; a fix that players would notice; a performance gain; or a release. The parts of one feature make one entry, and separate features one entry each. A new game is one change: add one entry for it when the whole game first plays from start to end, and none while you build it. Add it before you end your turn; when you keep a todo list, make the devlog its last item.
- Leave out what a devlog would not tell: small tweaks, refactors, setup, fixes of problems you caused earlier in the same task, and attempts you undid. When another agent gave you your task, leave the devlog to that agent.
- Keep each entry short: a title of a few words that names the change, and two to six lines of details on what changed and why, with the specifics worth telling, such as how it plays, tuning values, the tools and assets used, and the problem it solved.
- Show each change that can be seen on screen or in play: once the game runs it, record 5 to 15 seconds of ordinary play with godot_record at max_width 1280, one recording for each entry, with events or code that show the change in action, such as the new jump or the boss's attack, and pass the video's path in media. Take each recording once, and add no script, scene, or cheat to the game for it: godot_record takes the code that plays the game while it records. When recording fails, pass a screenshot that a Godot tool saved with save instead. Recordings have no sound, so name the sound and music files in details.
- Skip the devlog when the user or the project's instructions say not to keep one.
```

#### Token effect

The section comes to about 2,000 characters, or 1,500 without `godot_record`.

#### KV Cache effect

The section changes only when `godot_record` joins or leaves the Session's tools, so it stays in the cached system prompt.

### Tool declarations

#### What the model sees

`devlog_add` with `title` and `details`, and the optional `media`. The description says that the tool adds an entry for one substantive change to `devlog/DEVLOG.md` in the project folder once it works, under today's date, and files the videos and images that show the change in `devlog/videos/` and `devlog/images/` under the entry's date, linked from the entry. The parameters ask for a headline of a few words, two to six short lines of details without headings, and media paths relative to the working directory or absolute, inside the project folder, saying that videos move and images are copied. A connected agent sees the same tool with `project` first and media paths absolute or relative to it, the provider's line in the server instructions, and, when it searches the plugin, its guide, which is the Session's section with the project folder and absolute paths.

#### Token effect

The declaration comes to about 1,250 characters of JSON, 1,400 for connected agents; the provider's line adds 82 characters to the MCP server's instructions, and its guide, about 1,950, comes in the result of `search_game_tools` with `plugin` `devlog`.

#### KV Cache effect

The declaration is static, so it stays in the cached tool prefix.

### Tool results

#### What the model sees

A result is `Added "<title>" to devlog/DEVLOG.md in <project folder> under <date>.`, then one line per file: its path in the project, and for a moved or copied file `moved from` or `copied from` its earlier path. A failure says what to change: an empty or overlong title or details, a heading in the details, a code block or HTML block that the details leave open, too many media files, a media file that is missing, outside the project folder, not a file, or neither a video nor an image, a missing project folder, a devlog folder that leads outside it, or a `DEVLOG.md` that is not a file.

#### Token effect

A result is one line plus one per file.

#### KV Cache effect

Append-only in the conversation.

### Devlog video prompt

#### What the model sees

Next on the Create devlog dialog sends a new Session one user message in the user's language. The English text names the video's number, its format, `landscape video, 1920x1080, one to four minutes long` or `vertical video, 1080x1920, under a minute long` in place of `<format>`, its folder, the devlog, one line per covered entry with its chosen clips, or `no clip; record one`, and the notes after a blank line, when there are any; it names the folder, the devlog, and each clip by its absolute path in the project folder, with the separator of the project folder's path. Without entries it asks for a `<format> about the game as it is now, since its devlog has no entries yet`. The `devlog-video` skill, which the WASDEngine overlay bundles, holds the work's order: gathering, the script's structure and voice, the voice-over and music, the edit, and what to deliver. Create prompt in the projects view writes another prompt, which the user pastes into another agent, so no WASD Engine Session's model sees it; its English text begins with `Use WASD Engine's MCP tools on the game project in <project folder>, and pass that folder as project to each tool that takes one. The paths below are inside it.`, asks for the same video without naming the skill, lists the skill's six steps with the tools for each: `godot_run` with `engine_args` `["--fixed-fps", "30"]`, `godot_input`, and `godot_record` for footage, `elevenlabs_voices`, `elevenlabs_speech`, and `elevenlabs_music` for the voice-over and music, and `blender_edit_video` for the draft and the render, and ends with `My notes, which win over the steps above: <notes>` when there are notes.

##### The prompt

```markdown
Make devlog #<number> of this game with the devlog-video skill: a <format>. Keep its files in <project folder>/<folder>, whose episode.json lists what it covers. Cover these changes from <project folder>/devlog/DEVLOG.md:
- <date> · <title> (clips: <project folder>/<path>, <project folder>/<path>)
- <date> · <title> (no clip; record one)

My notes: <notes>
```

#### Token effect

The prompt is about 300 characters plus about 80 per entry, the project folder's path once for the folder, once for the devlog, and once per clip, and the notes; the skill adds about 5,300 characters when the Session loads it. The prompt for another agent is about 2,000 characters plus about 80 per entry and the notes.

#### KV Cache effect

Append-only: it is the new Session's first message.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits define what the devlog offers; they are current package constraints.

- **A short line for connected agents** — the MCP server's instructions, which have to fit in the 4,096 characters that Claude Code passes to its model, hold just the provider's one-line request; an agent reads how to record and what to leave out in the guide, through `search_game_tools`, before its first call.
- **Entries by instruction** — the section asks for an entry for each substantive change, one for a new game once it plays from start to end, and one recording of each change that shows on screen; the plugin cannot tell whether a change was substantive, recorded, or logged, or whether a new game plays yet, and a turn that ends without an entry leaves none.
- **Today's date** — an entry takes the date of the call, so a change logged after midnight carries the next day's date, and older changes go into the devlog by editing `DEVLOG.md` directly.
- **One process at a time** — the writer orders the entries of one WASD Engine process; another program that writes `DEVLOG.md` at the same moment can interleave with an entry.
- **Media in version control** — the videos and images stay in the project's git repository, so that they merge with their branch, which makes the repository grow by a few megabytes per video unless the user ignores `devlog/videos/` or tracks it with Git LFS.
- **Silent videos** — `godot_record` records no sound, so an entry about sound or music names its files instead.
- **Generic conversation row** — the Web UI shows the call in the generic tool row; the entry is in `devlog/DEVLOG.md`.
- **Videos need the Blender tools** — a devlog video is cut by `edit_video`, so it renders only where the Blender tools run, and its voice-over and music need the ElevenLabs tools and the user's AI usage.
- **Covered by a rendered file** — an entry counts as covered once any video file is in the folder of a devlog video that covers it, so a video the user deleted or one the Session left unfinished in the folder still counts, and a devlog video made without the button covers nothing.
- **A folder per prompt** — Create prompt in the projects view makes the devlog video's folder and `episode.json` before the agent sees the prompt, so a prompt the user never pastes leaves a folder with only its `episode.json`, which covers nothing and takes no number from later videos until the user deletes it.
- **Devlog videos in a worktree** — a devlog video's Session that works in a worktree of the project keeps the video's files in the project folder, outside its working folder: under a permission mode that confines file writes to the working folder, such as Workspace Write, its file tools need the user's approval to write there, and `godot_run` runs the worktree's copy of the game, as of the commit the worktree started from, whose recordings `godot_record` saves only inside the worktree, unless the Session passes the project folder as `project`.
- **Owner only** — the button, its Remote, and its media route serve the owner of the WASD Engine window; LiveShare viewers do not see the button.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>

---
description: "Version history and account backup of game projects: versions saved around every agent turn and between turns, restore and undo in the History tab, and backup and sync through the signed-in WASD Engine account, so a game continues on another computer."
kind: "package-reference"
---

# @deepseek-ai/dsh-project-history

English | [中文](README.zh.md)

## Summary

Undo what an agent did to a game, and continue the game on another computer. The plugin saves a version of a game project's files when each agent turn starts and ends, and every few minutes between turns, in a Git store of its own outside the project. The History tab restores a version or some of its files and undoes one turn. While an account is signed in, every game project on this computer backs up to it, and a newer version saved on another computer replaces the files here. Conversations stay on the computer that held them.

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

WASD Engine's game tools mount the plugin in the Desktop app and `dsh web`; the History tab and the History button then appear for game projects.

### Mount the plugin

The row in [game-tools.cordis.patch.yml](../../bundle/web-app/wasdengine/game-tools.cordis.patch.yml) keeps the version stores in the harness home:

```yaml
- id: project-history
  name: '@deepseek-ai/dsh-project-history'
  config:
    dataRoot: !!js dshHomePath('project-history')
```

The service needs `typert`. It reads the optional `agents`, `workingDirectory`, `workspaceRegistry`, and `deepseekAccount` services when it uses them: without an account service, nothing backs up, and without a Workspace registry, a sync of all projects covers no Workspace folders and a download has no Workspace to open in. The browser half, `@deepseek-ai/dsh-project-history/client`, is a client module (`dsh.client`) that the Web app loads with the plugin.

### Configure the plugin

| Field | Default | Meaning |
|---|---|---|
| `dataRoot` | required | Absolute folder of the version stores, this computer's id, temporary pack files, and the scratch store that lists the files of Workspace folders |
| `excludes` | Godot's `.godot/`, `.import/`, and `android/`, `.wasdengine/` but its `project.json`, `game.json`, `addons.json`, `addon-settings.json`, `credits.json`, and `music.json`, system files, `node_modules/`, Python caches, `.venv/`, and `*.tmp` | Git exclude patterns of what stays out of versions, besides the project's own and the user's [ignore rules](#versions) |
| `secretExcludes` | `.env` and `.env.*` but `.env.example`, `*.keystore`, `*.jks`, `*.p12`, `*.pfx`, `*.p8`, `*.pem`, `*.key`, `id_rsa`, `id_ecdsa`, and `id_ed25519` | Git exclude patterns, after `excludes`, of the files that usually hold secrets, which backups would send to the account; also such a file that an earlier version holds stays out of [later ones](#versions) |
| `maxFileBytes` | `104,857,600` (100 MiB) | Bytes a file not yet in a version may hold; a larger file stays out until it shrinks |
| `maxProjectFiles` | `50,000` | Files a project may hold when its first version is saved; a larger project keeps no versions |
| `maxProjectBytes` | `21,474,836,480` (20 GiB) | Bytes a project may hold when its first version is saved |
| `minFreeBytes` | `5,368,709,120` (5 GiB) | Free space on the disk of the stores that saving a project's first version, writing a backup's pack, and compacting a store leave; until the disk has room for them and this much more, they wait |
| `recountMs` | `900,000` | Time after a count of a project's files found too many or too large, or too large for the disk's free space, before they are counted again; the free space is read each time the project opens |
| `snapshotIntervalMs` | `300,000` | Time between the versions that save changes made between turns |
| `activeMs` | `1,800,000` | Time after a project's last turn, version, view in the app, or game tool call of a connected agent during which it counts as in use |
| `holdMs` | `300,000` | Time after a project's last turn, version, view, or game tool call of a connected agent during which this computer keeps holding it |
| `turnSyncWaitMs` | `15,000` | Time a turn's first tool waits for a newer version from another computer to replace the files |
| `turnStartWaitMs` | `60,000` | Time a turn's first tool waits for the version that starts the turn; after it, the turn runs without one and cannot be undone |
| `keepAllDays` | `14` | Days during which every version is kept |
| `keepHourlyDays` | `60` | Days during which the newest version of each hour is kept; older versions keep the newest of each day |
| `gitPath` | unset | Absolute path of the Git the stores use, instead of the shipped Git or the computer's own |
| `gitRetryMs` | `60,000` | Time after a search that found no Git before the next search, so Git installed meanwhile is found |
| `gitTimeoutMs` | `3,600,000` | Time one Git command may run |
| `gitOutputMaxBytes` | `268,435,456` (256 MiB) | Bytes of output one Git command may return |
| `gitBigFileBytes` | `16,777,216` (16 MiB) | Bytes from which Git keeps a file whole, written straight into a pack and never delta-compressed (`core.bigFileThreshold`), so versions and packs of large projects save in seconds instead of minutes |
| `syncStartDelayMs` | `10,000` | Time after the plugin starts before the first sync of every project |
| `syncIntervalMs` | `120,000` | Time between syncs of every project |
| `syncAfterTurnMs` | `2,000` | Time after a new version before its project syncs |
| `requestTimeoutMs` | `30,000` | Time one request to the WASD Engine site may take |
| `closeWaitMs` | `2,000` | Most time that closing the app waits for the versions of turns that ended; the closing of all plugins together gets 9 seconds in the Desktop app and 5 elsewhere |
| `downloadVersions` | `500` | Most of the account's newest versions that a download brings into History |
| `noteMaxFiles` | `30` | Most files one note to an agent names; the rest are counted |
| `noteWaitMs` | `5,000` | Most time that a restore, an undo, or a sync that changed files waits until the project's agents have the [note](#model-experience) about them; an agent whose folder takes longer to look up, as on a network drive that does not answer, gets the note later |
| `handoffPrompts` | `10` | Most prompts that the first conversation in a downloaded project is told about |
| `pageSize` | `50` | Most versions one History page holds |

Times are milliseconds, and every number is a whole number. `snapshotIntervalMs`, `activeMs`, `holdMs`, `turnStartWaitMs`, `gitRetryMs`, `gitTimeoutMs`, `syncIntervalMs`, and `requestTimeoutMs` take at least `1,000`, `gitOutputMaxBytes` at least 1 MiB, and the other count and size fields at least 1.

### Which folders keep versions

A folder keeps versions when it is a Godot project (`project.godot`), holds the identity file `.wasdengine/project.json`, or is a new, empty project folder as the Create game project dialog leaves it, unless it is a [read-only copy](#read-only-copies) of a game. The home folder, a drive's root, the home folder's direct folders such as Documents, and folders inside a project's `.agents/worktrees` never count. Only top-level Sessions save versions: a subagent works inside its parent's turn. The Session's folder is its working folder, or else its Workspace's folder.

When the plugin first opens a game project, it writes the identity file: the project's id and a fingerprint of the account signed in then. The file is one of the project's files, so the id travels with versions, the user's own Git repository, and copies of the folder. A copy of a folder whose original is still here gets an id of its own, which its identity file takes; inside a Git work tree, as in a second clone or a worktree of the user's repository, the identity file belongs to the repository, so it stays as it is and the copy's store records which project it copies. A folder whose original is gone takes over its store, as does a folder renamed only in letter case. A folder whose identity file is gone, as the user's own Git or a cleanup may leave it, keeps the id of the store that last served it while it holds at least half of a sample of that store's newest files; a new game in the folder of a deleted one gets an id of its own. A project that holds more than `maxProjectFiles` files or `maxProjectBytes` bytes when its first version would be saved keeps no versions, and the History tab says it is too large; its files are counted again `recountMs` later.

### Versions

The version store of a project is a Git folder at `<dataRoot>/stores/<project id>/`, never in the project, with its own index and configuration, so the user's own Git repository, hooks, filters, attributes, and line-ending settings never change the bytes of a version, and versions never change the user's repository. A version holds every file of the project but those that `excludes`, `secretExcludes`, the project's `.gitignore` files, the user's ignore rules, and `maxFileBytes` leave out. Since backups send versions to the account, `secretExcludes` keeps out the files that usually hold secrets, which the History tab says below the versions; a `!` pattern in the project's `.gitignore` brings such a file back, as the project's patterns take precedence over both. These rules and the size limit keep out files that no version holds yet; one that a version holds stays in later ones, as Git goes on saving the files it tracks. Only the files that `secretExcludes` keeps out also leave the versions after one that holds them, as earlier releases of WASD Engine saved them: they stay on disk, the next version does not list them as deleted, and none is saved only to leave them out. The user's ignore rules are the `.git/info/exclude` of the repository whose work tree is the project folder and the user's global ignore file: `core.excludesFile` of the user's global Git configuration, else `$XDG_CONFIG_HOME/git/ignore` or `~/.config/git/ignore`. A nested Git repository, such as an add-on cloned into the project, is saved as its files, without its `.git` folder:

| Kind | Saved |
|---|---|
| `turn-start` | When a top-level agent turn starts; the turn's first tool runs once this version is saved, or after `turnStartWaitMs` without it once no restore is writing the files |
| `turn` | When the turn ends, labeled with the first line of the prompt that started it |
| `timer` | Every `snapshotIntervalMs` while the project is in use and no turn runs, at the project's first sync of each run when its files changed since its newest version, and before a restore, undo, or sync changes the files |
| `restore`, `undo`, `sync` | After a restore, an undo, or another computer's version changed the files |

A version is saved only when the files differ from the newest version, except that a turn during which another version was saved, as by another Session's turn, gets a `turn` version of its own. Once a day, a project keeps every version from the last `keepAllDays` days, the newest of each hour until `keepHourlyDays` days, and the newest of each day after that, besides the versions that sync with the account needs. When that removes versions, Git compacts the store, which writes its files again before it deletes the old ones, so the compaction waits, also into later runs of the app, until the disk has room for the store's files and `minFreeBytes` more; one that closing the app ended starts again in the next run. A project whose first version the disk lacks room for, with `minFreeBytes` more, keeps no versions until it has room: its folder reports `no-space`.

### Restore and undo

The History tab of the right Sidebar lists the versions of the project that the Session works in, newest first and grouped by day, with what saved each one, when, on which computer, how many files it changed, and whether the account holds it. A version opens to list the files it changed. Restore brings back the whole version, or one file of it, and Undo turn takes back the changes of one agent turn while keeping later changes that combine with it; each saves the current files as a version first and asks the user before it runs. Neither runs while a turn runs in the project (`projectHistory/busy`), and an undo that does not combine with later changes changes nothing (`projectHistory/conflict`). The versions of a turn also hold the changes of other Sessions' turns that ran at the same time, so an undo of the turn treats every file such a turn changed as a conflict when the undo would change it. After files change, the project's agents get a note naming them ([Model Experience](#model-experience)); a restore and an undo end once the agents have it, so the user's next prompt reaches the model with the note.

A restore, an undo, and another computer's version write over the project's files, but never over a file or folder that no version holds: one that stands where they write, such as a file kept out for its size, first moves into a new folder `.wasdengine/kept/<time>/`, which versions leave out and whose `.gitignore` keeps it out of the user's repository, and the History tab and the note to the agents name that folder. Where the file system ignores letter case or Unicode form in names, a restore that changes only those in a file's name leaves the file under the version's name. Restoring a whole version leaves the files that `secretExcludes` keeps out as the folder has them, and writes one that the version holds only where the folder lacks it; restoring such a file alone writes it, and an undo leaves it as it is. A restore leaves the project's identity file as it is, so a version saved under another identity never brings that identity back.

### Backups and other computers

Backups have no setting: while an account is signed in, every game project on this computer backs up to it, and nothing asks the user first or turns backups off for the account or for one game. Every `syncIntervalMs`, a sync of all projects covers the projects that keep versions here, the projects opened this run, and, while an account is signed in, the folders of the app's Workspaces, so a game that keeps no versions yet, such as one last worked on before the plugin kept versions, gets its first version and backs up. A Workspace folder that has no identity file and holds no file a version would keep, such as an empty one or one that holds only what `excludes` leaves out, gets nothing: Git lists its files through the scratch store, never in the folder, and the folder gets its identity file once it holds such a file or a Session or History opens it. A project's first sync in each run also saves the files that changed since its newest version, as work done while the app was closed or in another program. Each sync uploads, as one pack, the versions this computer saved that the account lacks, with the newest version here when the account lacks it, whichever computer saved it; a pack leaves out the files of the versions that this computer knows the account holds. A version that holds a file `secretExcludes` keeps out, as an earlier release saved it, never uploads, and neither do the ones saved before it: the game's files upload as a new version without it. The pack is written beside the project's store before it uploads, so while the disk lacks room for the pack's files with `minFreeBytes` more, the sync fails with `no-space` and the versions wait on this computer. A pack that the site refuses for the account's full storage or for its size is deleted, and the sync reports `storage-full` or `refused` without writing another until the account has room for that pack's bytes beside all its packs, those whose upload has not finished included, or until the files to upload hold fewer bytes. Each sync then compares the version this computer and the account last agreed on with the newest version on each side:

| Case | What happens |
|---|---|
| Only this computer changed | Its newest version becomes the account's latest, while this computer holds the project |
| Only the account changed | The account's latest version replaces the files once no turn runs, after the current files are saved as a version |
| Both changed | The user chooses: keep this computer's version, use the account's, or combine them when the two share an earlier version; a combination that conflicts changes nothing |

One computer holds a project at a time, so two computers never both make the latest version. A turn, a connected agent's game tool call, or a view in the app renews this computer's hold for `holdMs`, and the account lets another computer take the project some minutes after the hold lapses. The user's own prompt takes the project from a computer that holds it; other turns, such as scheduled ones, run but leave it there, and their versions upload as history without becoming the latest. Continue here in the History tab's backup card takes the project explicitly; the banner above the message box says the project is open on another computer. Before a turn's first tool, the plugin waits up to `turnSyncWaitMs` for a newer version from the account to replace the files, which happens only when this computer has no changes of its own; this catch-up packs and uploads nothing, and it ends its wait once the project's pack is written or sent, which may take long.

The Create game project dialog offers Continue a game while the account backs up games: it lists the account's games, newest first, with each one's latest version and the computer that saved it. Download puts a game this computer lacks into a new folder of the games folder and opens it as a Workspace, and the first conversation there gets a hand-off note; Open shows a game this computer holds; Restore brings a deleted game back from the account's trash. Delete backup moves a game to the account's trash, from which the account deletes it for good after its trash period, and this computer keeps its copy and versions; the game uploads nothing until the user restores it or, once the account deleted it for good, backs it up again. A game that another account backs up stays out of this account's backups until the user backs it up as a game of this account, under a new id. Conversations do not sync: each computer keeps its own.

### Read-only copies

In the Desktop app, a link `wasdengine://playtest/<project id>` asks to open a read-only copy of a game project, also of one that another account backs up; the site decides which projects an account may copy and answers others as missing. A dialog asks first, then the copy downloads the project's current version into a new folder of the games folder and opens it as a Workspace. The copy's `.wasdengine/` folder holds only the mark `copy.json`, in place of the identity file and the link to a released game, so the copy keeps no versions, belongs to no account, is never backed up, and cannot replace the released game; the History tab says so. Its files are read-only, except Godot's import settings (`*.import`) and the game's `project.godot` and `export_presets.cfg`, which Godot and the export tools rewrite, and its folders stay writable, so Godot, builds, and the agent can add files. The temporary version store that fills the folder is deleted afterwards, and nothing of the project changes on the site.

### The `projectHistory` Remote

The browser half reads and changes everything through the `projectHistory` Remote, whose methods are all `owner-only` in LiveShare, whose shares leave the namespace out. Each method ends early on its `AbortSignal`, and each but `status` that takes a folder fails with `not-a-project` for a folder that keeps no versions and with `git-missing` when no Git runs:

| Method | Returns or does | Other failure codes |
|---|---|---|
| `status(directory)` | Whether the folder keeps versions and how it stands against the account | — |
| `versions(directory, before)` | One page of versions saved before `before`, newest first | — |
| `changes(directory, version)` | The files a version changed | `unknown-version` |
| `restore(directory, version, paths)` | Restores a version, or the files in `paths` | `unknown-version`, `busy` |
| `undoTurn(directory, version)` | Undoes the turn that a `turn` version ended | `unknown-version`, `busy`, `conflict` |
| `backupSettings()` | The account's backup storage | `account` |
| `backUpAgain(directory)` | Backs up again, as a new backup, a game whose backup the account deleted for good | — |
| `syncNow(directory)` | Syncs the game now | — |
| `takeOver(directory)` | Takes the game from the computer that holds it, then syncs it | `signed-out`, `account` |
| `resolve(directory, choice)` | Settles a game changed on two computers | `busy`, `no-base`, `conflict`, `signed-out`, `account` |
| `backUpAsMine(directory)` | Backs up another account's game under a new id | `busy`, `signed-out` |
| `deleteBackup(projectId)`, `restoreBackup(projectId)` | Moves a game to the account's trash or back | `not-found`, `signed-out`, `account` |
| `accountProjects()` | The account's games and where each is on this computer | `account` |
| `download(projectId, parent)` | Downloads a game into a new folder of `parent` and registers its Workspace | `not-found`, `exists`, `no-space`, `signed-out`, `account` |
| `downloadCopy(projectId, parent)` | Downloads a [read-only copy](#read-only-copies) of a game into a new folder of `parent` and registers its Workspace | `not-found`, `no-space`, `signed-out`, `account` |

Each code is `projectHistory/<code>`. A sync failure that a method does not throw shows in the game's status instead, and `account` carries the site's status and error code with its message.

### Git

The stores run the Git at `gitPath`, else the Git that the Desktop app ships, else a Git on `PATH` of release 2.26 or later, as [`@deepseek-ai/dsh-git-runtime`](../git-runtime/README.md) finds them; on a computer with none, folders report `git-missing` and keep no versions. Each command runs with the store's own Git folder and index, no system or global configuration (`GIT_CONFIG_NOSYSTEM`, `GIT_CONFIG_GLOBAL`), no prompts, and the C locale, at most `gitTimeoutMs`, mapping pack files into memory 32 MiB at a time and at most 256 MiB at once, as Git does on 32-bit platforms, so packing a store of many gigabytes keeps Git that small; only the lookup of the user's global ignore file reads the user's configuration. A search that found no Git runs again when the plugin needs Git `gitRetryMs` later, so History starts once Git is installed. The Desktop app's restart for an update waits while the plugin works: its `game-mcp/activity` entry, `project-history`, is busy while it saves a version, restores, syncs, or downloads. Closing the app, which the user's own restart for an update does, [ends that work](#understand-the-implementation) instead.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Each version is a commit with no parent that holds the whole project, so pruning a version frees exactly the files no other version holds. `refs/wasd/versions/<id>` lists the versions, `refs/wasd/latest` names the newest, and each commit's message carries its label and metadata as `WASD-*` trailers. A restore of another computer's version writes `applying.json` first, naming the version and the newest version before it. A restore that fails puts that newest version's files back and removes the file; one that a crash cut short finishes when the store opens again, unless the files changed meanwhile in another way, which a version saved first keeps. Pack links last an hour, so a download asks for new links after 45 minutes and once when storage refuses one, and records each pack it reads, so a download or sync tried again after one stopped reads only the packs it had not read. Each store keeps its sync record in `sync.json`. A pack keeps its file, `upload.pack`, and its entry in the record until the account records its versions, so a sync that an error or a closed app cut short goes on with the same pack and sends only what the account lacks of it, part by part for a large pack; a version the account recorded already is not recorded again. A pack the site refuses for the account's full storage, or for its size when asked for its upload, loses its file and entry, and the record keeps the refusal: the pack's bytes and, for its size, the bytes of its objects before compression, which the next pack's must be below. When storage refuses a part after the pack's links sent others, as when an upload outlasts its links, the sync asks the site for new links to the parts storage lacks and goes on; storage refusing links that sent no part fails the sync. Storage refuses an upload with a `Content-MD5` or `x-amz-` header that its link does not sign, so a request carries only the headers the site names for its link, and one whose answer has another ETag than the MD5 of its bytes is sent again, twice at most. Storage checks a pack sent in one piece against its SHA-256, and a pack in parts against none, so an upload in parts completes only while the pack's file still has the pack's SHA-256, and otherwise the pack is written again and its upload starts over without the parts it held. The log names what the site or storage answered to a sync it refused, storage's answer with its HTTP status, error code, and message but never the link, once while the syncs keep failing that way. A download reads the account's versions in pages of at most 200, the most the account returns at once. All work on one store, and all sync work on one project, runs in order. The plugin's disposal ends that work and the downloads and waits until none still runs, so nothing writes to the stores, the projects, or the sync records once it settles; turns, versions, and syncs that would start meanwhile do not. Backups, downloads, and compactions, which may take minutes, end at once, and the next run starts them again or goes on with them; the versions of turns that ended get `closeWaitMs`; a restore, an undo, or another computer's version that writes the project's files finishes; and then a version still being saved ends. A Git command that ends early, also at `gitTimeoutMs`, ends with the programs it started, which would otherwise work on.

| Source | Role |
|---|---|
| [src/index.ts](src/index.ts) | The service: turn observation, timers, notes, and the `projectHistory` Remote |
| [src/history.ts](src/history.ts) | Which folders are game projects, their ids and stores, versions around turns, restores, and undos |
| [src/store.ts](src/store.ts) | One project's version store |
| [src/git.ts](src/git.ts) | Runs a store's Git in its fixed environment |
| [src/project-file.ts](src/project-file.ts) | The identity file and the game project test |
| [src/sync.ts](src/sync.ts) | Backup and sync through the account |
| [src/account-api.ts](src/account-api.ts) | The site's game projects API and the pack transfers through signed links |
| [src/notes.ts](src/notes.ts) | The notes to agents |
| [src/types.ts](src/types.ts) | Views and failure codes shared with the browser half |
| [src/client/](src/client/) | The History tab and button, the backup banner, and Continue a game |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [`@deepseek-ai/dsh-git-runtime`](../git-runtime/README.md) finds the Git that the stores run.
- [The Git runtime's build guide](../../../wasdengine/git/BUILD.md) describes the Git that the Desktop app ships.

-----

<a id="model-experience"></a>
## Model Experience

### Changed-files note

#### What the model sees

After the user restores a version or files of one, undoes a turn, or a version from another computer replaces or combines with the files, every live top-level agent whose folder is in the project receives this note as a `project-history` notice in its next request, when files changed or were moved out of the way, or in a later request when its folder takes longer than `noteWaitMs` to look up; a Session that resumes later in the same app run receives the notes it missed, at most the newest 20 of the project. `<opening>` is `The user restored this project to the version saved at <time> UTC<label>.`, `The user restored files of this project from the version saved at <time> UTC<label>.`, `The user undid the changes of the turn<label> in this project.`, or `This project was updated to the newer version that the computer "<computer>" saved at <time> UTC<label>.`, where `<time>` is `YYYY-MM-DD HH:MM` and `<label>` is ` ("<first line of the prompt>")`, or empty for a version without one. Each changed file takes one line, `<change>` being `added`, `changed`, or `deleted`; after `noteMaxFiles` files, a last line counts the rest. When files that no version held were moved out of the way, the note goes on with the folder they moved into, `<kept folder>`, and one line for each of them, after `noteMaxFiles` files a count of the rest.

##### Note

```markdown
<opening> These files changed outside this conversation, so read a file again before you change it:
- <path> (<change>)
- and <count> more files
These files, which the project's history did not keep, were in the way and were moved into <kept folder>:
- <path>
- and <count> more
```

#### Token effect

Zero tokens until files change outside the conversation. Each note is retained history of one opening sentence, one line per named file, at most one count line, and, when files were moved out of the way, one more sentence, one line per named file, and at most one more count line, so `noteMaxFiles` caps its length.

#### KV Cache effect

Append-only; the note follows the reusable request prefix and does not invalidate existing KV-cache entries.

### Hand-off note

#### What the model sees

The first agent created in a project that was downloaded from the account receives this note as a `project-history` notice once. Each line of the list is one of the newest `handoffPrompts` turns with a label, newest first, `<time>` being `YYYY-MM-DD HH:MM`; without such a turn, the note ends after its first line.

##### Hand-off

```markdown
This game project was downloaded to this computer from the user's account. Earlier work on it happened on other computers, in conversations that are not on this computer.
The latest requests that changed it, newest first:
- <time> UTC on "<computer>": <first line of the prompt>
```

#### Token effect

Zero tokens in projects that were not downloaded. The note is retained history of two lines and at most `handoffPrompts` prompt lines, each as long as its prompt's first line.

#### KV Cache effect

Append-only; the note follows the reusable request prefix and does not invalidate existing KV-cache entries.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Conversations stay on each computer** — only game files sync; on another computer, the agent learns of earlier work only from the files and the hand-off note.
- **Turns are never blocked** — a turn that is not the user's own prompt runs in a project that another computer holds, and its versions upload as history only; a turn whose catch-up takes longer than `turnSyncWaitMs`, or that starts while the project's pack uploads, starts on the older files, and once it changes them, the newer version leaves the project changed on two computers for the user to settle; a turn whose starting version takes longer than `turnStartWaitMs`, as behind a compaction, runs without it and cannot be undone.
- **The account never compacts packs** — a pack leaves out only the files of the versions that this computer knows the account holds, so files that a computer uploads before it reads another computer's pack that holds them count against the account's storage once more, and the account deletes packs only with their project; a project whose uploads fill the storage reports `storage-full` and uploads again once the account has room. A download reads every pack of the project.
- **Earlier backups keep the secrets they hold** — earlier releases saved `.env` files and signing keys in versions, so an account that backed up a game with one holds those files until the game's backup is deleted, and this computer's History holds them until it removes those versions; the account's latest version holds them until the game next changes.
- **The user's global ignore file applies to every game** — a pattern there that matches game files, such as `*.png`, keeps those files out of versions, backups, and other computers' copies.
- **An undo cannot separate turns that ran at the same time** — the versions of a turn hold the changes of other Sessions' turns that overlapped it, so an undo of one changes nothing when it would change a file that another of them changed, and reports that file as a conflict.
- **A moved copy in a Git work tree starts over** — the store of a copy whose identity file belongs to the user's repository finds the copy by its folder, so the copy gets a new id and an empty History in another folder.
- **Large files stay out** — a file over `maxFileBytes` is in no version until it shrinks, so a restore or another computer's copy lacks it.
- **Changes outside the app wait** — a game that another program changes while no agent works on it in WASD Engine, such as in the Godot editor, gets a version of the change, and backs it up, only at its first sync of the next run or once it is in use again.
- **Closing the app can cost a turn its undo** — the version that ends a turn is lost when it takes longer than `closeWaitMs` after the app began to close, as with many new large files; the next run saves the files in a `timer` version.
- **The site's messages are English** — `projectHistory/account` failures carry the site's own message, which the History UI shows untranslated.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>

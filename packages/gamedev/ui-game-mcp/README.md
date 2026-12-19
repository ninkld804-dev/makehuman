---
description: "Browser half of WASD Engine's MCP server, for maintainers changing Set up with another agent, the Desktop introduction's setup step with the logos on its With another agent card and the Other agents section of Settings, with its agents' logos, setup prompt, connection state, and the choice of how the user builds games, which a switch at the top right of the main column also changes; the projects view that replaces the conversation while the user builds games with another agent, with the slots that fill each project's tile; or how the window opens the Session whose game a connected agent starts."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-game-mcp

English | [中文](README.zh.md)

## Summary

Let Claude Code, Codex, or another agent on this computer use WASD Engine's game tools. The Desktop introduction asks how the user builds games; With another agent leads to the prompt to paste into the agent. Settings keeps the setup as Other agents, and a switch at the main column's top right changes the choice. With that choice, the main column lists the game projects instead of the conversation, with Playtest, Start developing, and agent prompts. When a connected agent starts its game, the window opens its Session. The Host half, [`@deepseek-ai/dsh-game-mcp`](../game-mcp/README.md), serves the tools and writes the prompt.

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

In the Desktop app, the introduction asks **How will you build your games?**, and **With another agent** leads to **Set up with another agent**; a signed-out user signs in to WASD Engine after it. Later, switch between **Built-in agent** and **Your agent** at the top right of the main column to change the choice, or open **Settings → Other agents** to change it or see the setup. Copy the prompt, paste it into the other agent, and follow what the agent asks, such as restarting it.

### Default composition

The fork patch file [`game-tools.cordis.patch.yml`](../../bundle/web-app/wasdengine/game-tools.cordis.patch.yml) inserts this row after the `game-mcp` row into every Web and Desktop profile:

```yaml
- id: ui-game-mcp
  name: '@deepseek-ai/dsh-client-ui-game-mcp'
```

The row takes no configuration, and its Host half does nothing: the row exists so that the Host serves the browser half. The browser half mounts the `gameMcp` Remote of `@deepseek-ai/dsh-game-mcp` itself, fills the introduction's `settings.account.onboarding.agents` step and `settings.account.onboarding.agent-logos` row of [`ui-settings-account`](../../client/ui-settings-account/README.md), which then asks how the user builds games, adds the `other-agents` section to Settings and the switch to the root-scoped trailing seats of [`ui-conversation`](../../client/ui-conversation/README.md), `conversation.header.trailing` without a Session and `conversation.session.header.trailing` with one, shows the projects view in the main column while the choice is With another agent, and opens Sessions through `uiWorkspace`. A profile patch entry `- id: ui-game-mcp` with `disabled: true` removes the step, the logos, the choice, the section, the switch, the projects view, and the window's opening of Sessions, and leaves the server running.

### The setup

The step and the section show the same setup: the logos of ChatGPT, Claude, Gemini, Grok, MiniMax, DeepSeek, Kimi, and GLM on white tiles, in the website's order, the setup prompt, a Copy prompt button, and the server's state: starting, waiting for an agent, the name of the agent that connected, an agent that tried to connect with an old token and needs the prompt again, another WASD Engine that serves the agents while this one stands by, the reason the server does not run, or a lost connection to the Host. When the host refuses the clipboard, as an embedded browser does, the button selects the prompt so the user can copy it with the keyboard. The step takes the introduction's heading and classes. Continue finishes the introduction whether or not an agent connected: WASD Engine's introduction shows it at the right of the row under the page, opposite its Back, which returns to the choice before it, and the step shows a Continue of its own only when the introduction passes `next`.

Below the setup, the section shows the choice as two options, WASD Engine on its own and With another agent. The choice is the `workflow` field of the introduction's progress in the `ui-settings-account` settings namespace, so it belongs to the installation; a failed save says so and keeps the saved choice.

The same choice shows at the top right of the main column as a switch labeled **How you build games**, with **Built-in agent** and **Your agent**: in the conversation header, with or without a Session, while the user builds games in WASD Engine's Sessions, and in the projects view's top strip while they build them with another agent. A choice shows at once while it saves, and the main column follows the saved choice; a refused or failed save shows the saved choice again and says so under the switch for 5 seconds. While the choice loads or the Host takes no writes, the switch shows the saved choice and takes none. Where the row is at most 520px wide, or at most 920px wide with a game project's buttons in it, the switch shows only its icons and names each choice in its tooltip. The arrow keys move the choice, and a choice made from the keyboard hands the focus to the switch of the view that replaces this one.

The step and the section exist only while the Peer may call `gameMcp/watch`, which LiveShare keeps for the owner. They read the server's view through `gameMcp.watch` while they show and reopen the stream after a break, waiting 1 second at first and up to 30 seconds. Each logo file in `src/client/assets/` names its trademark owner and source.

<a id="the-projects-view"></a>
### The projects view

While the choice is With another agent, the main column shows **Your games** in place of the conversation: a large heading over every game project WASD Engine knows as a square tile in a left-aligned grid, with its title and folder below it, then its buttons, most recently active first by the latest change to the project or to one of its Sessions, and the project whose Session the window shows marked as current. The sidebar lists the same games as buttons under **Game projects** in place of its folders of Sessions, the current one marked; a click opens the project's Session, which marks its tile and scrolls it into view, and in the rail each game shows as its initial. A click on a tile's square outside its pills opens the project too. Opening a project from either place also expands the right column of its Session as soon as the window draws it, waiting at most 5 seconds, because the view hides the conversation header, whose button opens a collapsed column: the column comes back into view with the project's Game tab and the previews of its files. While no project exists, the view shows a **New game** tile drawn like a project's, whose click opens the Create game project dialog of [`ui-workspace`](../../client/ui-workspace/README.md) through the `workspace/game-project-request` event, as the first click on **Build** does, and beside it, as tall as the tile's square, or under it where the view is narrow, the setup prompt, which asks the user to have the agent make a game; while the choice holds, the top of the sidebar foot also shows the agent's status: **Connected to** the agent with a green check once an agent has called WASD Engine with the server's current token, also before the Host last started, **Reconnect your agent** until then, **Set up** the agent **again** with a warning once it called with an earlier token, and the server starting or stopped. The server keeps no open connection, so connected means a call with the current token, and the dialogs of Connected and Reconnect say that an agent session that started while WASD Engine was closed needs a new session or, in Claude Code, a reconnect from `/mcp`. A click opens the setup prompt in a dialog, which while no agent is connected says that the agent reconnects with its next session, since the token outlives restarts, and to paste the prompt again otherwise, and for an agent that called with an earlier token says to paste the prompt into it again. The conversation stays registered under the view and shows again when the choice changes back, and the right column keeps its Session, so the Game tab of a playtested game stays open.

Each project's tile holds three slots, which the view declares in root scope only while it shows, each with the owner `{ workspaceId, projectDir, title }`: the single slot `game-mcp.projects.cover`, the picture that fills the square over the view's placeholder, a dark card with the title's first letter that shows wherever the picture leaves the tile empty; the single slot `game-mcp.projects.play`, the button in the middle of the square, which the tile shows once the project's folder holds a game or cannot be read; and the list slot `game-mcp.projects.actions`, the buttons under the title, in `order`. Under the projects, or under the New game tile and the setup prompt while no project exists, the single slot `game-mcp.projects.areas`, with the owner `{}`, holds a section as wide as the view's column; the view gives the column's side padding as the CSS length `--dsh-game-projects-inset`, through which the section may run content to the view's edges. The shipped plugins fill them:

| Slot | Order | Entry | Package | What it does |
|---|---|---|---|---|
| `game-mcp.projects.cover` | | The devlog's latest clip | [devlog](../devlog/README.md) | Plays the newest video, muted on a loop, or shows the newest image, such as a GIF, of the project's devlog |
| `game-mcp.projects.play` | | Playtest | [godot](../godot/README.md) | Shows the project's Session with its Game tab and starts the game |
| `game-mcp.projects.actions` | 10 | Export / Share | [wasd-plugins](../wasd-plugins/README.md) | Writes the prompt that asks the agent to release and share the game, or to export it |
| `game-mcp.projects.actions` | 20 | Create devlog | [devlog](../devlog/README.md) | Makes the devlog video's folder and writes the prompt that asks the agent to make the video |
| `game-mcp.projects.areas` | | Better at every part of your game | [game-addons](../game-addons/README.md#the-pages-on-each-part-of-a-game) | Shows co-op and multiplayer, export and sharing, and every part of a game as slides in a row that scrolls sideways, with what WASD Engine does there, prompts that ask the agent for it, and the add-ons, tools, or ways that do it |

Playtest shows there as a white **Play** pill with the Play icon, and Export / Share and Create devlog as labeled buttons, each named for assistive technology with the project's title.

The middle of a project's tile follows its folder. While the folder holds no game yet, only hidden entries such as the Git repository that a new project starts with, a purple **Start developing** pill shows alone; once it holds a game, Play shows with a purple **Keep developing** pill beside it; while it cannot be read, Play shows alone. The view reads the folder through `gameMcp.projectState` ([game-mcp](../game-mcp/README.md#create-game-projects)) when the tile shows, again whenever the window regains focus or becomes visible, and, while the folder holds no game or cannot be read, 5 seconds after each read while the window shows, so Start developing gives way to Play and Keep developing within seconds of the agent writing the game's first files. A read that fails, on the Host or on the connection, counts as a folder that cannot be read.

Start developing opens a dialog that writes the start of a prompt for the agent, which the dialog names, such as Claude Code, or calls your agent. **Quick start** offers the game's basics as picture cards: the dimension, 2D, 2.5D, or 3D, and then the cameras and art styles that the chosen dimension suits, so first-person and third-person show only in 3D and isometric only in 2.5D; another dimension keeps the camera and style that it offers too. **Advanced** skips the choices. The prompt shows under the choices as they change: a line that names the project folder, then a sentence such as `Create my Dungeon Crawler Demo as a 3D first-person game in a low-poly style, where the player` that stops where the user goes on. The dialog stays open while the folder changes. Keep developing opens a dialog with the start of a prompt that continues the game: the same line, then `Keep developing my Dungeon Crawler Demo. Look at what the game has so far and keep to its style, then`, which the user finishes with what the game needs next. Each dialog marks the place where the user goes on and numbers the steps: copy the prompt, paste it into the agent, and finish the sentence there. **Copy prompt** puts the prompt on the clipboard, or selects it for a keyboard copy when the host refuses.

Fixed rules write the prompts from the project and the dialogs' choices, in the user's language; no model takes part. Each prompt names the project folder, which the agent passes to WASD Engine's tools as `project`.

### Games of connected agents

When a connected agent starts its game, the Host emits `game-mcp/reveal` with the agent's Session. Every window that may read the Session opens it, and the Session's Game tab opens for the run, as it does for any run an agent starts.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The browser plugin mounts the generated `gameMcp` Remote contribution first and withdraws it last. In a scope that waits for `remote.gameMcp`, it registers its dictionaries and the `game-mcp/reveal` subscription, and, while the Peer may call `gameMcp/watch`, `AgentSetupStep` into `settings.account.onboarding.agents`, `AgentLogoRow` into `settings.account.onboarding.agent-logos`, and `AgentSetupSection` into `settings.section` with `AgentSetupIcon`, a link, as its navigation icon, through `ctx.slots.inject()`. The introduction declares its slots only in the Desktop app, so the Web UI has the section alone. The view stream opens on its first subscriber and closes with its last, so no Remote call runs while neither shows.

The plugin reads the introduction's progress through `configForms` from the `ui-settings-account` entry, and the section saves the choice there. While `workflow` is `agent`, the plugin registers `AgentProjects` into `main` under the Conversation's key, `conversation`, at priority -1, ahead of the Conversation's own registration, with the `game-mcp.projects.actions`, `game-mcp.projects.cover`, `game-mcp.projects.play`, and `game-mcp.projects.areas` child slots, registers `AgentProjectList` into the single slot `sidebar.workspaces` at priority -1, ahead of the Workspace browser, which stays registered and opens a project through `uiWorkspace.openWorkspace`, and registers `AgentSetupLink` into `sidebar.footer.action` with order -10, ahead of the foot's other rows; it removes the three registrations, and with the view the slots and their entries, when the choice changes. The view reads the Workspace and Session lists through the standard slot props `useWorkspaces` and `useSessions`, and renders each project's slots and the section under the projects with `renderSlot`.

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Empty Host `apply` of the Loader row |
| [`src/client/index.ts`](src/client/index.ts) | Browser entry that mounts the Remote, then the UI |
| [`src/client/mount.ts`](src/client/mount.ts) | Dictionaries, the reveal subscription, and the slot registrations |
| [`src/client/source.ts`](src/client/source.ts) | The view stream and its reopening |
| [`src/client/AgentSetup.tsx`](src/client/AgentSetup.tsx), [`src/client/AgentSetup.module.css`](src/client/AgentSetup.module.css) | The agents' logos, the prompt box, the step, the choice, and the section |
| [`src/client/AgentProjects.tsx`](src/client/AgentProjects.tsx), [`src/client/AgentProjects.module.css`](src/client/AgentProjects.module.css) | The projects view |
| [`src/client/ProjectButtons.tsx`](src/client/ProjectButtons.tsx), [`src/client/ProjectButtons.module.css`](src/client/ProjectButtons.module.css) | The buttons in the middle of a project's tile, which follow its folder |
| [`src/client/StartDeveloping.tsx`](src/client/StartDeveloping.tsx), [`src/client/StartDeveloping.module.css`](src/client/StartDeveloping.module.css) | Start developing's dialog and its choices |
| [`src/client/KeepDeveloping.tsx`](src/client/KeepDeveloping.tsx), [`src/client/KeepDeveloping.module.css`](src/client/KeepDeveloping.module.css) | Keep developing's dialog |
| [`src/client/PromptFooter.tsx`](src/client/PromptFooter.tsx), [`src/client/PromptFooter.module.css`](src/client/PromptFooter.module.css) | The prompt, its steps, and Copy prompt under both dialogs |
| [`src/client/develop-prompt.ts`](src/client/develop-prompt.ts), [`src/client/start-art.ts`](src/client/start-art.ts) | Start developing's choices, both dialogs' prompts, and the choices' pictures |
| [`src/client/AgentProjectList.tsx`](src/client/AgentProjectList.tsx), [`src/client/AgentProjectList.module.css`](src/client/AgentProjectList.module.css) | The sidebar's game list |
| [`src/client/open-game.ts`](src/client/open-game.ts) | Opening a project from its tile or the game list, and expanding its Session's right column |
| [`src/client/AgentSetupLink.tsx`](src/client/AgentSetupLink.tsx), [`src/client/AgentSetupLink.module.css`](src/client/AgentSetupLink.module.css) | The agent status row at the sidebar foot and its dialog |
| [`src/client/projects.ts`](src/client/projects.ts) | The view's slots, the owner of a project's slots, and the order of the projects |
| [`src/client/assets/`](src/client/assets/) | The agents' logos, and in `start/` the pictures of Start developing's choices |
| [`src/client/locales.ts`](src/client/locales.ts) | `gameMcp` dictionaries in eight languages |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

These pages cover the server that writes the setup prompt, the introduction that holds the step and the choice, and the plugins that fill the projects view.

- [game-mcp](../game-mcp/README.md) — the server, its token, its tools, and the Sessions of connected agents.
- [ui-settings-account](../../client/ui-settings-account/README.md) — the required sign-in and the Desktop introduction with its workflow step, setup step, and sign-in.
- [Game tools subsystem page](../../../docs/subsystems/gamedev.md#mcp-server-for-other-agents) — how the server connects the game tools, the Sessions, and the window.
- [Godot package](../godot/README.md) — the Game tab that shows a connected agent's game, and Playtest.
- [WASD Engine Plugins](../wasd-plugins/README.md) — Export / Share and its prompts.
- [Devlog package](../devlog/README.md) — Create devlog and its prompts.

-----

<a id="model-experience"></a>
## Model Experience

### The setup, the projects view, and the window

#### What the model sees

Nothing. The setup, the projects view, and the `game-mcp/reveal` subscription add no Session event, prompt text, or tool; the user pastes the prompts into another agent, whose harness owns what its model sees, as [game-mcp](../game-mcp/README.md#model-experience) describes.

#### Token effect

Zero direct tokens.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits define what the setup and the projects view show and which windows follow a connected agent; they are current package constraints.

- **Every window follows** — each window that may read a connected agent's Session opens it when the agent starts its game, including a window where the user works in another Session.
- **Agents named by their calls** — the setup names an agent once it called the server with the current token, in this run or an earlier one, so an agent that the user removed the server from stays named until the token changes, and an agent that called with an earlier token is named only from its calls since the Host started.
- **Logos, not a list of supported agents** — the logos name AI products whose agents can connect over MCP; any agent with an MCP client connects, and the prompt gives commands for Claude Code and Codex only.
- **No conversation while With another agent** — no window of the installation shows a Session's conversation while the choice is With another agent, including Sessions of WASD Engine's own agent; changing the choice in Settings shows them again.
- **Projects, not agents** — the projects view lists every game project WASD Engine knows, whichever agent made it, and does not say which agent works in each.
- **The tile's buttons follow reads, not file changes** — the view reads a project's folder when its tile shows, when the window regains focus or becomes visible, and every 5 seconds while the window shows and the folder holds no game or cannot be read, and does not watch the folder, so Start developing can stay up to 5 seconds after an agent writes the game's first files, and a game deleted while the window keeps focus keeps Play and Keep developing until the window regains focus or becomes visible.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>

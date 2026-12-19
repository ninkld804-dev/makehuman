---
name: game-ui
description: Make a Godot game's menus and HUD look designed instead of assembled, in 2D and 3D, with the screens a finished game has (title, HUD, pause, settings, an end), what a HUD shows and where, one look for all of it from the wasd-ui add-on, and the checks that find text that is cut off, overlaps, or cannot be read. Read it before building any menu, HUD, or on-screen message, and when an interface looks plain, crowded, or broken.
---

# The interface of a game

An interface looks designed when all of it follows one look, every screen is about one thing, and nothing is cut off or overlaps at any window size. Labels and Buttons at positions typed by hand give the opposite: Godot's gray, the default font, a corner full of text. Build with the add-on `wasd-ui` instead: install it with the first control (`game_addons` action install) and read its guide (action guide, id `wasd-ui`) for the calls. It draws every control in one look with its own typefaces and icons and keeps a HUD's parts clear of one another, the same in a Web build as on desktop.

## 1. Decide it before any screen

Three lines in the design document:

- Look: one of the six below, and the accent, the one color kept for what the player must notice.
- Screens: which of step 2's the game has, and what leads to what.
- HUD: the three to five things the player reads while playing.

| Game | Look |
|---|---|
| Realistic, horror, most 3D | `clean`, with a red accent for horror |
| Casual, puzzle, low-poly | `light` |
| Fantasy, role-playing | `fantasy` |
| Sci-fi | `scifi` |
| Cartoon, platformer, family | `playful` |
| Pixel art, retro | `pixel` |

Set `WasdUi.look` and `WasdUi.accent` once, in the first scene, and style nothing by hand after that: no font, size, color, or StyleBox on a single control.

## 2. The screens a finished game has

| Screen | What it holds | Call |
|---|---|---|
| Title | the game's name, Play, Options, Quit, over a color, a picture, or the first level | `WasdUi.title_screen()` |
| Pause | Resume, Options, Restart, Quit, on Escape and a gamepad's Start | `WasdUi.pause_on()` |
| Settings | volume at the least | "Options" opens it |
| End | won or lost, the score, Retry or Next | `WasdUi.results_screen()` |

A game without them reads as a prototype however well it plays. Dialogue, a choice of upgrades, and a question are `WasdUi.say()`, `choose()`, and `confirm()`. Add `maaacks-menus-template` when players rebind keys or the game needs credits, `wasd-loading` between scenes that take time to load, and `controller-icons` when prompts must show a gamepad's buttons.

Every screen has one accent button, the choice most players want, first and focused, so that Enter or a gamepad's A takes it.

## 3. The HUD

- Show what the player acts on and nothing else: the health they can lose, what they spend, the goal, what is in hand. A number that changes no decision goes, and what happens once is a message that leaves by itself: `toast()`, `feed()`, `banner()`.
- An icon and a number, not a sentence: `WasdUi.stat("coins", 0)`, never a Label that says "Coins: 0". A bar for what drains.
- Places that players know: health and what the character spends at the top left, score or money at the top right, a timer or a boss's bar at the top, items at the bottom, key hints at the bottom left. The middle belongs to the game.
- Every change shows: a bar that glides and flashes, a number that counts up, a number rising from what was hit (`pop()`), a flash at the screen's edges when the player is hurt (`hurt()`).
- What belongs to a thing of the world stays with it: a name or a small bar over an enemy (`follow()`), and a prompt while the player can act (`prompt("E", "Open")`).
- In 2D the HUD never hangs under the player or the camera, where it moves and scales with them: `wasd-ui` draws on its own layer over the game.
- Each scene builds its HUD in `_ready()`. `wasd-ui` frees it with the scene, so a restart or the next level never shows two; a game that starts over in the same scene calls `WasdUi.clear_hud()` first.

## 4. Menus of the game's own

For an inventory, a shop, or a level list, fill `WasdUi.panel()` a line at a time, with `panel.item()` for each thing to choose, or build a scene from containers (`VBoxContainer`, `GridContainer`, a `ScrollContainer` with `vertical_scroll_mode = SCROLL_MODE_MAXIMIZE_FIRST` and a `custom_maximum_size.y` for a list that grows) and show it with `WasdUi.open()`, which dims the game and the HUD, gives a button the focus, answers a gamepad, keeps the menu inside the screen, and gives the buttons of a row or a grid one width. Set no positions. Put a header over each group, short words on buttons ("Play", "Buy", "Back"), one kind of button in a row, and at most seven choices in a column. A long name, such as a dish's or an item's, is body text that wraps on a line of its own, never a `"Number"` or a header, and sizes and effects go under it in a `"MutedLabel"`.

## 5. One size for every window

A new `project.godot` sets a base window and stretches it, so that the interface is as large on a phone as on a monitor: `window/size/viewport_width=1280`, `window/size/viewport_height=720`, `window/stretch/mode="canvas_items"`, and `window/stretch/aspect="expand"` under `[display]`; pixel art takes `"viewport"` as its mode. Add them to a `project.godot` that lacks them, and keep the values of one that has them. A window may then be wider or taller than the base, so nothing stands at a fixed position: the HUD's places and containers follow the window.

## Check

1. `godot_run`, then one `godot_play` call through the title, the HUD in play, the pause, and the end, with a code step that returns `WasdUi.audit()` and a shot on each, and shots of the HUD over the brightest and the darkest place of a level. Fix every problem the audits list and read their notes.
2. Look at each shot for a second: what the eye finds first must be what the screen is about.
3. One `godot_play` call with `ui_down` and `ui_accept` events through each menu, and Escape in play: the focus moves, buttons answer, the game pauses.
4. `godot_run` once more with another `width` and `height`, such as 960 by 540, or 720 by 1280 for a game held upright: the audit stays clean.

## When it looks wrong

| It looks | Change |
|---|---|
| Like a prototype | set the look and the accent; add step 2's screens; icons in place of words |
| Crowded | fewer things in the HUD; messages in place of lasting text; one accent button a screen |
| Unreadable over the game | the parts' own plates, or a `"HudLabel"`, in place of colored text |
| Uneven | containers in place of positions; one width and one kind for the buttons of a row, column, or grid |
| Too tall, or with a gap | a list in a ScrollContainer that grows up to its `custom_maximum_size.y`; fewer things at a time |
| Too large or at the edge | long words in body text that wraps; a PanelContainer, whose frame leaves room inside |
| Different on each screen | no font, color, or StyleBox on single controls; one look, set once |
| Cut off or overlapping | the HUD's places; a ScrollContainer; shorter words |

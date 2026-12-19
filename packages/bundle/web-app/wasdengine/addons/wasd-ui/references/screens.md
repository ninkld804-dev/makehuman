# WASD UI: screens, menus, and dialogs

## Title, pause, and results screens

`WasdUi.title_screen(options)`, `WasdUi.pause_screen(options)`, and `WasdUi.results_screen(options)` each build a whole screen from a Dictionary, show it at once, and return a WasdScreen. Its signal `chosen(id)` tells what the player picked.

| Option | What it sets |
|---|---|
| `title`, `subtitle`, `kicker` | the title, a line under it, and a small line over it |
| `items` | the buttons, each its words or a Dictionary: `{"id": "new", "text": "New game", "icon": "play", "kind": "accent", "disabled": false}`. The first is the accent button unless a `kind` says otherwise |
| `background` | a Color or a Texture2D behind the screen; without one the game shows behind, dimmed |
| `side` | `"center"` or `"left"`: where the column stands, as beside a picture's subject |
| `footer` | a small line at the bottom, such as a version |
| `stars`, `stars_of` | the stars earned, from 0, and how many there are (3) |
| `stats` | rows of a word and a value: `[["Score", 12480], ["Time", "3:42"]]` |
| `panel` | true sets the screen on a panel of the look, as the pause and results screens are |
| `pause` | true pauses the game while the screen shows |
| `back` | the id that Escape chooses |
| `keep` | true leaves the screen open after a choice, until `WasdUi.close(screen)` |
| `settings` | the game's own rows of the settings panel that "Options" opens |
| `width` | the buttons' width (300) |

An item's id is its words in small letters with `_` for spaces: "New game" gives `"new_game"`. Four ids act by themselves:

- `"options"` or `"settings"` opens the settings panel over the screen, which stays.
- `"quit"` or `"exit"` quits the game, and is left out of a Web build.
- `"restart"` or `"retry"` loads the scene again, unless the game is connected to `chosen` or awaits it.
- Every other id closes the screen and comes through `chosen`.

By the time `chosen` tells of a choice, the screen has closed and a game that it paused runs again.

## Pause

`WasdUi.pause_on()`, called once, makes Escape, or Start on a gamepad, pause the game under the pause screen. It needs no input action, and a second call replaces what the first set. Other items go in as `WasdUi.pause_on({"items": ["Resume", "Options", "Main menu"]})`: the Dictionary takes the options above, and `"action"`, an input action of the project's that pauses in place of Escape and resumes. `WasdUi.pause_off()` ends it. The signal `WasdUi.pause_chosen(id)` gives every choice but "resume", once the screen has closed and the game runs again:

```gdscript
WasdUi.pause_chosen.connect(func(id: String) -> void:
	if id == "main_menu":
		get_tree().change_scene_to_file("res://title.tscn"))
```

"Restart" loads the scene again by itself; once something is connected to `pause_chosen`, that code does it. The game is paused while the screen shows, so whatever must go on meanwhile needs `process_mode = Node.PROCESS_MODE_ALWAYS`. No pause opens over another screen, menu, dialog, or dialogue.

## Settings

`WasdUi.settings(extras)` opens a panel with a volume slider for each audio bus, a fullscreen switch, and the game's own rows:

```gdscript
WasdUi.settings([{"id": "shake", "text": "Screen shake", "value": true},
	{"id": "sensitivity", "text": "Mouse sensitivity", "value": 0.5, "min": 0.1, "max": 1.0}])
var shake: bool = WasdUi.setting("shake", true)   # what the player set, or the fallback
```

A bool makes a switch and a number a slider. Rows given once, here or as a screen's `settings`, show on every later panel. Volumes and the game's own settings are kept between runs in `user://wasd_ui.cfg`: `setting()` reads them from the start, also in an autoload that gets ready before WasdUi, and volumes are put back as the game starts. The signal `WasdUi.setting_changed(id, value)` tells of each change. Add buses named "Music" and "SFX" to the project and each gets its slider.

## Dialogs

- `await WasdUi.confirm(text, yes, no, title)` returns true for yes; Escape answers no.
- `await WasdUi.alert(text, ok, title)` returns once it is read.
- `await WasdUi.choose(title, cards)` returns the index of the card picked. A card has a `title`, a `text`, an `icon`, and a `tone` for the icon's color.
- `await WasdUi.say(speaker, text, choices, options)` writes a line of dialogue along the bottom and returns once the player reads on, or with `choices` the index of the answer. `{"portrait": texture}` shows the speaker.

The game goes on behind all four. Where the world must wait, as behind a choice of upgrades, set `get_tree().paused = true` before the call and `false` after it: they answer while the game is paused. A change of scene closes them: code that outlives the scene then gets false, or -1 from `choose()` and `say()`.

## Menus of the game's own

`WasdUi.panel(title)` gives a WasdPanel to fill and open: an inventory, a shop, a level list.

| Member | What it does |
|---|---|
| `row(id, text, value, icon)` | a word and its value; the same id again changes the row |
| `item(id, text, value, icon)` | a row that the player chooses: it takes the focus and emits `pressed(id)`, with its value at its right. The same id again changes the row. It returns the Button, to set `disabled` or a `tooltip_text` |
| `check(id, text, done)` | a thing to do with its mark |
| `text(words, id)` | a paragraph, which wraps |
| `line()` | a line across |
| `button(id, text, kind, icon)` | a button that emits `pressed(id)`; `kind` is `"accent"`, `"quiet"`, or empty. The same id again replaces it. It returns the Button |
| `add(control)` | any Control of the game's own, such as a GridContainer of items, which keeps its own text sizes |
| `remove(id)`, `clear()` | take a line, or all of them, away |
| `width` | the panel's width; 0 lets what it holds decide |
| `back` | the id that Escape presses |

`WasdUi.open(menu, dim, where)` shows any Control as a menu. `dim` is how dark the game goes behind it (0.55), and `where` is `"center"`, `"fill"`, `"top"`, `"bottom"`, `"left"`, or `"right"`. While it is open:

- No click reaches the game, a mouse pointer that the game hid or captured shows, and the first button has the focus.
- It stays inside the screen, scrolling when taller, and buttons sharing a row or a grid take one width.
- The pad or the stick of a gamepad moves the focus, A accepts, and B and Start do what Escape does, unless the game gave `ui_accept` or `ui_cancel` gamepad buttons of its own.
- The menu stands under WasdUi, so `$Menu` does not reach it: keep it in a variable. It works while the game is paused.
- A menu or a dialog opened over another dims it, and the lower one gets the focus back when the upper one closes.
- The game goes on behind it unless the game pauses itself.

A press closes nothing, so a shop sells until `WasdUi.close(menu)`, which frees the menu. `WasdUi.close(menu, true)` keeps it: a menu of the scene goes back to its parent as it was, hidden or shown, and one made in code waits to be opened again. A menu also closes when its scene leaves the tree.

## A menu that looks right

- Build it from containers inside a PanelContainer: `VBoxContainer`, `HBoxContainer`, `GridContainer`. Set no positions and no sizes but a `custom_minimum_size` where a width matters.
- One accent button a screen, for what the player most likely wants; the rest plain. Buttons of one row share a kind.
- A header (`"HeaderMedium"`), groups under a `"HeaderSmall"`, then the buttons at the bottom. Text that explains is a `"MutedLabel"`; a `"Caption"` is a word or two, never a sentence.
- A list that can grow goes into a ScrollContainer with `vertical_scroll_mode = SCROLL_MODE_MAXIMIZE_FIRST` and a `custom_maximum_size.y`, the most it may take.
- A long name is body text that wraps (`autowrap_mode`) on its own line; `"Number"` and headers are for a few words.
- Give icons to items the player finds by sight, as in an inventory, and none to plain words such as "Back".
- A `tooltip_text` shows in the look when the pointer rests on it: for what a row or an icon means, never what a gamepad player must know.

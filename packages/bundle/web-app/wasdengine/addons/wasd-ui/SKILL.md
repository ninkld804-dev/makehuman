---
name: wasd-ui
description: WASD UI 2.0.1 is installed in this project. The autoload WasdUi dresses every control in one of six looks with their own typefaces, frames, and icons, and builds the interface from single calls, a HUD of bars, stat chips, hotbar slots, key hints, toasts, and damage numbers in places that keep clear of one another, and title, pause, settings, results, dialog, and dialogue screens. WasdUi.audit() reports text that is cut off or overlaps. Load before building any menu, HUD, or on-screen message.
---

# WASD UI 2.0.1

`res://addons/wasd_ui/`: CC0 code by WASD Engine with typefaces under the SIL Open Font License and Lucide icons under ISC; `licenses/` has the texts. The autoload `WasdUi` gives every control the `clean` look from the first frame, sizes everything to the window, and builds the parts below. Write no Theme and place no HUD label by hand.

## Look

| Look | What it is | Typefaces | For |
|---|---|---|---|
| `clean` | dark glass, soft corners | Manrope | most games |
| `light` | white cards, dark text | Nunito | casual and puzzle games |
| `fantasy` | dark leather in a gold frame | Cinzel, Lora | role-playing, medieval |
| `scifi` | thin bright lines, cut corners, capitals | Oxanium | space, cyberpunk |
| `playful` | thick outlines, bright fills, sticker shadows | Fredoka | cartoon, family |
| `pixel` | hard blocks on a pixel grid | Pixelify Sans | pixel art, retro |

```gdscript
WasdUi.look = "fantasy"  # once, before the first screen
WasdUi.accent = Color(0.9, 0.3, 0.2)  # the game's own color for the button that matters, bars, and focus
WasdUi.display_font = load("res://fonts/title.ttf")  # a typeface of the game's own for titles; `font` for all text
```

## HUD

Every part stands in a place: `"top_left"`, `"top"`, `"top_right"`, `"left"`, `"center"`, `"right"`, `"bottom_left"`, `"bottom"`, `"bottom_right"`. Parts in one place stack, and the places keep clear of one another and of a phone's notch. A scene builds its HUD in `_ready()`: it is freed when the scene changes or reloads, or by `WasdUi.clear_hud()`; `set_meta("wasd_kept", true)` keeps a part.

```gdscript
var health := WasdUi.bar("HP", Color(0.86, 0.2, 0.22))  # top left
health.icon = "heart"
health.max_value = 120.0
health.value = 120.0  # later health.value -= 25.0 glides there
var coins := WasdUi.stat("coins", 0)  # top right; coins.value = 120 counts up
var time := WasdUi.stat("timer", "02:41", "top")
var hotbar := WasdUi.slots(4)  # bottom; the number keys pick a slot (hotbar.picked)
hotbar.set_slot(0, "sword")
hotbar.set_slot(1, "flask-round", 3)
hotbar.selected = 0
var goals := WasdUi.panel("Objectives", "top_right")
goals.check("key", "Find the key")  # the same with true once it is done
WasdUi.hints([["WASD", "Move"], ["Space", "Jump"]])  # bottom left
WasdUi.place(my_control, "bottom_right")  # anything else; a plain Label gets a dark outline
```

| Call | What shows |
|---|---|
| `WasdUi.toast("Checkpoint reached", {"icon": "flag"})` | a card under the top that leaves by itself |
| `WasdUi.feed("+3 arrows", {"icon": "bow-arrow"})` | a line at the bottom left, for what happens meanwhile |
| `WasdUi.banner("Wave 3", "12 enemies")` | large words across the screen for a moment |
| `WasdUi.pop("-25", enemy, Color.YELLOW)` | a number that rises from a node or a point of the world |
| `WasdUi.follow(label, enemy, Vector2(0, -60))` | keeps a control over a node, as a name or an enemy's bar |
| `WasdUi.prompt("E", "Open")` | a key cap and a word over the bottom; without arguments it goes |
| `WasdUi.crosshair()`, `WasdUi.radar(player)` | a crosshair in the middle; a radar, then `radar.track(enemy)` |
| `WasdUi.hurt(0.6)` | a red flash at the screen's edges |
| `await WasdUi.fade(Color.BLACK, 0.4).finished` | the screen covered in a color; `WasdUi.clear(0.4)` uncovers it |

`references/hud.md` has every part's options.

## Screens

```gdscript
var title := WasdUi.title_screen({"title": "Ember Deep", "subtitle": "The mountain remembers.",
	"items": ["Play", "Options", "Quit"], "background": Color(0.09, 0.07, 0.06)})
var id: String = await title.chosen  # "play"; Options opens the settings panel, Quit quits

WasdUi.pause_on()  # Escape or Start pauses under Resume, Options, Restart, Quit

var result := WasdUi.results_screen({"title": "Victory", "stars": 2, "stats": [["Score", 12480], ["Time", "3:42"]],
	"items": ["Next level", "Retry"]})
match await result.chosen:
	"next_level": load_next()
	"retry": get_tree().reload_current_scene()

if await WasdUi.confirm("Leave the level?", "Leave", "Stay"):
	leave()
var pick: int = await WasdUi.choose("Level up", [{"title": "Swift", "text": "+20% speed", "icon": "wind"},
	{"title": "Ironhide", "text": "+40 health", "icon": "shield"}])
await WasdUi.say("Mira", "You came back.")
var answer: int = await WasdUi.say("Mira", "Will you help?", ["Yes", "Not now"])
# a change of scene makes confirm() return false, choose() and say() -1
```

A menu of the game's own is a panel filled a line at a time:

```gdscript
var shop := WasdUi.panel("Shop")
shop.item("potion", "Potion", 30, "flask-round")
shop.item("bomb", "Bomb", 75, "bomb")
shop.button("close", "Close")
shop.back = "close"  # what Escape presses
WasdUi.open(shop)  # centered over a dimmed game, its first button focused, the pointer shown
var pressed: String = await shop.pressed  # "potion", "bomb", or "close"
WasdUi.close(shop)
```

Any Control of the scene opens the same way. A gamepad drives every menu: A accepts and B does what Escape does. `references/screens.md` has the screens' options, the settings panel, and what `open()` and `close()` do.

## Controls of the game's own

Name a control's part and the look does the rest:

- Buttons: `theme_type_variation = "AccentButton"` for the one button a screen is about, `"QuietButton"`, `"IconButton"`; `WasdUi.button("Play", "play", "accent")` makes one with an icon, and keeps what the game sets on it later.
- Labels: `"Display"`, `"HeaderLarge"`, `"HeaderMedium"`, `"HeaderSmall"`, `"Caption"`, `"MutedLabel"`, `"Number"`, `"GoodLabel"`, `"WarnLabel"`, `"BadLabel"`; over the game itself `"HudLabel"` and `"HudNumber"`, white with a dark outline.
- Panels: `"HudPanel"`, a quiet plate over the game, `"WellPanel"`, `"CardPanel"`.
- Icons: `WasdUi.icon("heart")`, `WasdUi.icon("coins", "warn", 32)`; words of games such as "health" and "gold" find one too. `references/icons.md` lists the names.

`references/style.md` has the look's colors, typefaces, sizes, and frames for widgets the game draws itself, and the interface sounds.

## Check it

While the game runs, WasdUi logs a `WasdUi check:` error for text or a button that the screen's edge cuts off, two that overlap, a row of buttons of two widths, long words set large, words at a panel's edge, and a menu taller than the screen. `WasdUi.audit()` returns that list and what is only likely: small buttons, tiny text, text outside its panel or with nothing behind it, a HUD moving with the camera, a paused menu without focus. Check the HUD in play and every menu in one `godot_play` call, with a code step that returns `WasdUi.audit()` and a shot on each: one accent button a screen, and HUD text readable over the level's brightest and darkest parts; there, `ui_down` and `ui_accept` events move the focus and press buttons.

## Pitfalls

- A Label set at pixel positions overlaps and gets cut off, and a HUD under a Node2D moves with the camera. Use the parts, `WasdUi.place()`, or containers.
- A look is built as the game runs: set `look` once.
- A Theme of the game's own comes before the look; change one thing with `add_theme_color_override()` and its kin.
- The HUD draws on layer 100, above the game's own CanvasLayers; a full-screen menu belongs in `WasdUi.open()`.
- `controller-icons` gives `prompt()` and `hints()` pictures of gamepad buttons, `maaacks-menus-template` adds key rebinding and credits in this look, and `wasd-loading` takes the accent: `WasdLoader.accent = WasdUi.color("accent")`.

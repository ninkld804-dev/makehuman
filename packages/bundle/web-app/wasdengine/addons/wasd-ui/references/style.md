# WASD UI: the look's values for widgets of the game's own

A widget that the game draws itself matches the rest when it takes its colors, typefaces, sizes, and frames from the look. The signal `WasdUi.look_changed` tells when to take them again: connect it to the widget's `queue_redraw` or to the function that styles it.

## Colors

`WasdUi.color(name)` gives a color of the look that is on, with the game's accent:

| Name | What it is for |
|---|---|
| `"accent"` | the button that matters, bars, focus, selection |
| `"text"`, `"muted"` | text on a panel, and quieter text |
| `"good"`, `"warn"`, `"bad"`, `"info"` | green, amber, red, and blue of the look, for a state: healed, low, hurt, a hint |
| `"panel"`, `"ink"` | a panel's fill and the darkest line |

Text over the game itself is not in a look's color but white with a dark outline: `"HudLabel"`. Color states the same way everywhere, and never tell two things apart by color alone: add an icon or a word.

## Type

| Call | What it gives |
|---|---|
| `WasdUi.face(kind)` | a Font: `"text"`, `"strong"` (buttons), `"caption"`, `"number"` (digits all as wide as one another), `"hud"`, `"pop"`, `"small"`, `"medium"`, `"large"`, or `"display"` |
| `WasdUi.size_of(kind)` | a text size in pixels for the window: `"body"`, `"button"`, `"caption"`, `"small"`, `"medium"`, `"large"`, `"display"`, `"hud"`, or `"number"` |
| `WasdUi.fit_size(pixels)` | the nearest size under a height that the typeface draws well: a face made of pixels takes multiples of its grid only |
| `WasdUi.cased(text)` | the text as the look writes titles and buttons, in capitals for `scifi` |

The `clean` look's sizes at a scale of 1 are caption 13, body 17, hud 18, small 20, number 24, medium 26, large 38, display 68. Keep to them: a screen reads well with three sizes, and badly with six. Numbers that change belong in `"number"`, so that they do not jump as their digits change.

`WasdUi.font = load("res://fonts/own.ttf")` sets all text in a font of the game's own, and `WasdUi.display_font` titles and headers only; null gives the look's back. A variable font takes the look's weights.

## Frames

`WasdUi.style(role, state, tint)` gives the frame of one part of the look as a StyleBox.

- `role`: `"panel"`, `"card"`, `"plate"` (the back of a HUD piece), `"well"` (sunken), `"tip"`, `"button"`, `"accent"`, `"quiet"`, `"field"`, `"track"` and `"fill"` (a bar), `"slot"`, `"key"` (a key cap), `"tab"`, `"row"`.
- `state`: `"normal"`, `"hover"`, `"pressed"`, `"disabled"`, or `"selected"`.
- `tint`: the color of a `"fill"`.

```gdscript
func _draw() -> void:
	draw_style_box(WasdUi.style("slot", "selected" if chosen else "normal"), Rect2(Vector2.ZERO, size))
	draw_texture_rect(WasdUi.icon("gem", "info", 28), Rect2(Vector2(8, 8), size - Vector2(16, 16)), false)

func _ready() -> void:
	add_theme_stylebox_override("panel", WasdUi.style("card"))   # on a PanelContainer of the game's own
	WasdUi.look_changed.connect(queue_redraw)
```

`WasdUi.values()` gives the look's own numbers too: `radius`, `edge`, and `shadow` in pixels at a scale of 1, and `frame`, which is `"soft"`, `"ornate"`, `"tech"`, `"sticker"`, or `"pixel"`.

## Icons

`WasdUi.icon(name, tint, size, shaded, filled)` gives a Texture2D that follows the look: thin lines in `scifi`, thick ones in `playful`, blocks in `pixel`. `tint` is a Color or a color's name, and null takes the text's. `size` is in pixels at a scale of 1 (24). `shaded` puts a dark line under the icon, for one that stands over the game itself, and `filled` fills its shapes, as for a star that was earned. A name that is not there gives null and a warning that names the nearest. Put one on a Button's `icon`, a TextureRect's `texture`, or draw it.

## Space and size

- The look sets the room inside panels and between the things in a container. Add room with a MarginContainer or an empty Control, in steps of 4, 8, 16, and 24 pixels times `WasdUi.get_ui_scale()`.
- Leave a control at the size its container gives it. A button of the look is tall enough for a finger; do not make one smaller.
- `WasdUi.scale_by` is 0, which works the scale out: 1 where the project stretches its window (`display/window/stretch/mode`), and otherwise the window's height over 720. Set it only where the interface must be larger or smaller than that, as on a phone.

## Movement and sound

Menus grow into place, numbers count, and buttons answer the pointer; `WasdUi.motion = false` stills all of it, and a button with the meta `wasd_still` stays still by itself.

`WasdUi.sounds = true` plays small sounds that are made in code in a voice of the look: a tick as the pointer comes onto a button, a click as it is pressed, two notes as a menu opens, and one each for a toast and a banner. They go to the audio bus "UI" if the project has one, and `WasdUi.sound_volume` (0.5) sets how loud they are. `WasdUi.sound("press", stream)` gives one a sound of the game's own, and the signal `WasdUi.cue(kind)` tells of each: `"hover"`, `"press"`, `"open"`, `"close"`, `"toast"`, `"banner"`, `"type"`.

## What ships

The typefaces are seven font files, about 1 MB, in `res://addons/wasd_ui/fonts/`. A game that keeps to one look may delete the others' files: a look whose file is missing falls back to Godot's own font, and `Manrope.ttf` lends its letters to the faces that lack some. `licenses/` holds each typeface's license and the icons', and the project's `THIRD_PARTY_NOTICES.md` names them: neither asks for a credit in the game, and both go with the game where it ships.

A control with the meta `wasd_unchecked` is left out of `WasdUi.audit()` and the check, with what it holds; `WasdUi.checks = false` turns the check off.

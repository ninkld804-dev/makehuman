# SPDX-License-Identifier: CC0-1.0
# The looks of WASD UI. Each is a whole Theme for Godot's controls: typefaces for text, titles, and numbers, a scale
# of text sizes, colors, and frames drawn for that look, such as gold lines round a bitten corner or a thick outline
# over a hard shadow. `WasdUiLooks.make("fantasy")` returns one; the WasdUi autoload puts one on the whole game.
class_name WasdUiLooks
extends RefCounted

const Fonts := preload("res://addons/wasd_ui/ui_fonts.gd")
const Frames := preload("res://addons/wasd_ui/ui_skin.gd")

## What a look is made of.
## Colors: `panel` and `panel_to` (a panel's top and bottom), `panel_edge`, `ink` (the darkest line), `text`, `muted`
## (quieter text), `accent` (buttons that matter, bars, focus, selection), `button`, `button_to`, `button_edge`,
## `well` (a sunken field), `plate` (the back of a HUD piece over the game), and `good`, `warn`, `bad`, `info`.
## Shapes: `frame` (how boxes are drawn: "soft", "ornate", "tech", "sticker", or "pixel"), `radius`, `edge`, and
## `shadow` in pixels at a scale of 1, and `drop`, the offset of a hard shadow.
## Type: `text_face`, `display_face` (titles and headers), and `number_face` are families in fonts/; the weights go
## from 100 to 1000, and a face made of pixels keeps its shapes only at 400; `tracking` is the space between a title's letters as a share of its size, and `label_tracking`
## that of small labels; `upper` sets the titles and buttons that WasdUi makes in capitals; `sizes` are text sizes in
## pixels at a scale of 1, and with `grid` every size is a multiple of it, as a face made of pixels needs.
## `icon_stroke` is the width of an icon's lines on its grid of 24.
## `bold`, `spacing`, `caps`, `cut`, and `bevel` describe the look to games that read them from WASD UI 1.
const LOOKS := {
	## Dark glass, soft corners: fits most games.
	"clean": {
		"frame": "soft", "radius": 14, "edge": 1, "shadow": 26, "drop": 0,
		"panel": Color(0.094, 0.106, 0.137, 0.95), "panel_to": Color(0.063, 0.071, 0.094, 0.95), "panel_edge": Color(1, 1, 1, 0.11),
		"ink": Color(0, 0, 0, 0.5), "text": Color(0.94, 0.95, 0.97), "muted": Color(0.62, 0.66, 0.73), "accent": Color(0.3, 0.6, 1.0),
		"button": Color(1, 1, 1, 0.11), "button_to": Color(1, 1, 1, 0.06), "button_edge": Color(1, 1, 1, 0.15),
		"well": Color(0, 0, 0, 0.32), "plate": Color(0.05, 0.06, 0.08, 0.68),
		"good": Color(0.24, 0.81, 0.56), "warn": Color(0.96, 0.72, 0.24), "bad": Color(1.0, 0.36, 0.36), "info": Color(0.35, 0.66, 1.0),
		"text_face": "Manrope", "text_weight": 500, "strong_weight": 700, "display_face": "Manrope", "display_weight": 800,
		"number_face": "Manrope", "number_weight": 700, "tracking": -0.015, "label_tracking": 0.08, "upper": false, "grid": 0,
		"sizes": {"body": 17, "button": 17, "caption": 13, "small": 20, "medium": 26, "large": 38, "display": 68, "hud": 18, "number": 24},
		"icon_stroke": 2.0, "bold": 0.1, "spacing": 0, "caps": false, "cut": false, "bevel": false,
	},
	## White cards, dark text: bright, casual, and puzzle games.
	"light": {
		"frame": "soft", "radius": 18, "edge": 1, "shadow": 30, "drop": 0,
		"panel": Color(1, 1, 1, 0.98), "panel_to": Color(0.96, 0.955, 0.945, 0.98), "panel_edge": Color(0.1, 0.12, 0.2, 0.1),
		"ink": Color(0.1, 0.12, 0.2, 0.25), "text": Color(0.11, 0.13, 0.19), "muted": Color(0.4, 0.44, 0.52), "accent": Color(0.18, 0.42, 1.0),
		"button": Color(0.945, 0.945, 0.957), "button_to": Color(0.89, 0.894, 0.918), "button_edge": Color(0.1, 0.12, 0.2, 0.13),
		"well": Color(0.1, 0.12, 0.2, 0.06), "plate": Color(1, 1, 1, 0.93),
		"good": Color(0.12, 0.66, 0.42), "warn": Color(0.85, 0.54, 0.0), "bad": Color(0.9, 0.28, 0.3), "info": Color(0.18, 0.42, 1.0),
		"text_face": "Nunito", "text_weight": 600, "strong_weight": 800, "display_face": "Nunito", "display_weight": 900,
		"number_face": "Nunito", "number_weight": 800, "tracking": -0.01, "label_tracking": 0.06, "upper": false, "grid": 0,
		"sizes": {"body": 18, "button": 18, "caption": 14, "small": 21, "medium": 27, "large": 40, "display": 70, "hud": 19, "number": 25},
		"icon_stroke": 2.25, "bold": 0.1, "spacing": 0, "caps": false, "cut": false, "bevel": false,
	},
	## Dark wood and gold: role-playing and medieval games.
	"fantasy": {
		"frame": "ornate", "radius": 11, "edge": 2, "shadow": 20, "drop": 0,
		"panel": Color(0.176, 0.129, 0.09, 0.97), "panel_to": Color(0.098, 0.067, 0.043, 0.97), "panel_edge": Color(0.79, 0.64, 0.36),
		"ink": Color(0.035, 0.024, 0.016), "text": Color(0.95, 0.89, 0.77), "muted": Color(0.71, 0.62, 0.48), "accent": Color(0.88, 0.69, 0.29),
		"button": Color(0.3, 0.19, 0.11), "button_to": Color(0.17, 0.105, 0.06), "button_edge": Color(0.79, 0.64, 0.36),
		"well": Color(0, 0, 0, 0.42), "plate": Color(0.08, 0.06, 0.04, 0.84),
		"good": Color(0.56, 0.77, 0.42), "warn": Color(0.91, 0.64, 0.24), "bad": Color(0.86, 0.33, 0.28), "info": Color(0.44, 0.66, 0.87),
		"text_face": "Lora", "text_weight": 500, "strong_weight": 700, "display_face": "Cinzel", "display_weight": 700,
		"number_face": "Cinzel", "number_weight": 700, "tracking": 0.04, "label_tracking": 0.1, "upper": false, "grid": 0,
		"sizes": {"body": 18, "button": 17, "caption": 13, "small": 19, "medium": 25, "large": 38, "display": 70, "hud": 18, "number": 24},
		"icon_stroke": 1.9, "bold": 0.45, "spacing": 1, "caps": false, "cut": false, "bevel": true,
	},
	## Thin bright lines on dark blue, cut corners, capitals: space and cyberpunk games.
	"scifi": {
		"frame": "tech", "radius": 14, "edge": 1, "shadow": 16, "drop": 0,
		"panel": Color(0.027, 0.082, 0.129, 0.9), "panel_to": Color(0.016, 0.047, 0.078, 0.9), "panel_edge": Color(0.18, 0.9, 1.0, 0.6),
		"ink": Color(0, 0, 0, 0.6), "text": Color(0.84, 0.96, 1.0), "muted": Color(0.44, 0.63, 0.7), "accent": Color(0.18, 0.9, 1.0),
		"button": Color(0.18, 0.9, 1.0, 0.1), "button_to": Color(0.18, 0.9, 1.0, 0.04), "button_edge": Color(0.18, 0.9, 1.0, 0.55),
		"well": Color(0, 0, 0, 0.42), "plate": Color(0.02, 0.07, 0.11, 0.76),
		"good": Color(0.24, 1.0, 0.69), "warn": Color(1.0, 0.76, 0.29), "bad": Color(1.0, 0.3, 0.42), "info": Color(0.18, 0.9, 1.0),
		"text_face": "Oxanium", "text_weight": 500, "strong_weight": 600, "display_face": "Oxanium", "display_weight": 700,
		"number_face": "Oxanium", "number_weight": 600, "tracking": 0.08, "label_tracking": 0.12, "upper": true, "grid": 0,
		"sizes": {"body": 17, "button": 16, "caption": 13, "small": 18, "medium": 24, "large": 36, "display": 66, "hud": 18, "number": 24},
		"icon_stroke": 1.8, "bold": 0.2, "spacing": 2, "caps": true, "cut": true, "bevel": false,
	},
	## Thick dark outlines, round corners, bright fills: cartoon and family games.
	"playful": {
		"frame": "sticker", "radius": 22, "edge": 3, "shadow": 0, "drop": 6,
		"panel": Color(1.0, 0.98, 0.94), "panel_to": Color(0.99, 0.93, 0.83), "panel_edge": Color(0.17, 0.145, 0.27),
		"ink": Color(0.17, 0.145, 0.27), "text": Color(0.17, 0.145, 0.27), "muted": Color(0.42, 0.4, 0.52), "accent": Color(1.0, 0.44, 0.32),
		"button": Color(1.0, 0.84, 0.36), "button_to": Color(1.0, 0.77, 0.18), "button_edge": Color(0.17, 0.145, 0.27),
		"well": Color(0.17, 0.145, 0.27, 0.09), "plate": Color(1, 1, 1, 0.97),
		"good": Color(0.18, 0.75, 0.44), "warn": Color(1.0, 0.67, 0.1), "bad": Color(1.0, 0.3, 0.37), "info": Color(0.24, 0.61, 1.0),
		"text_face": "Fredoka", "text_weight": 500, "strong_weight": 600, "display_face": "Fredoka", "display_weight": 700,
		"number_face": "Fredoka", "number_weight": 600, "tracking": 0.0, "label_tracking": 0.04, "upper": false, "grid": 0,
		"sizes": {"body": 19, "button": 20, "caption": 15, "small": 22, "medium": 28, "large": 42, "display": 74, "hud": 20, "number": 27},
		"icon_stroke": 2.5, "bold": 0.7, "spacing": 0, "caps": false, "cut": false, "bevel": false,
	},
	## Hard edges and flat blocks: pixel-art and retro games.
	"pixel": {
		"frame": "pixel", "radius": 0, "edge": 2, "shadow": 0, "drop": 4,
		"panel": Color(0.114, 0.106, 0.2), "panel_to": Color(0.114, 0.106, 0.2), "panel_edge": Color(0.914, 0.898, 0.824),
		"ink": Color(0.04, 0.035, 0.07), "text": Color(0.914, 0.898, 0.824), "muted": Color(0.6, 0.585, 0.68), "accent": Color(0.95, 0.714, 0.196),
		"button": Color(0.23, 0.224, 0.4), "button_to": Color(0.23, 0.224, 0.4), "button_edge": Color(0.914, 0.898, 0.824),
		"well": Color(0.06, 0.055, 0.115), "plate": Color(0.114, 0.106, 0.2, 0.9),
		"good": Color(0.37, 0.83, 0.37), "warn": Color(0.95, 0.714, 0.196), "bad": Color(0.91, 0.31, 0.31), "info": Color(0.37, 0.71, 0.91),
		"text_face": "PixelifySans", "text_weight": 400, "strong_weight": 400, "display_face": "PixelifySans", "display_weight": 400,
		"number_face": "PixelifySans", "number_weight": 400, "tracking": 0.0, "label_tracking": 0.0, "upper": false, "grid": 11, "crisp": true,
		"sizes": {"body": 22, "button": 22, "caption": 22, "small": 22, "medium": 33, "large": 44, "display": 77, "hud": 22, "number": 33},
		"icon_stroke": 2.4, "bold": 0.5, "spacing": 1, "caps": true, "cut": false, "bevel": false,
	},
}


## The names of the looks.
static func names() -> PackedStringArray:
	return PackedStringArray(LOOKS.keys())


## The values of a look, with `accent` replaced if one is given. An unknown name gives "clean".
static func values(look: String, accent: Variant = null) -> Dictionary:
	var result: Dictionary = (LOOKS.get(look, LOOKS["clean"]) as Dictionary).duplicate()
	if accent is Color:
		result["accent"] = accent
	result["on_accent"] = on(result["accent"])
	return result


## The color of text and icons that stand on a fill: dark on a light one, light on a dark one.
static func on(fill: Color) -> Color:
	return Color(0.07, 0.07, 0.1) if fill.get_luminance() > 0.6 else Color(1, 1, 1)


## The width in screen pixels of one block of a look made of pixels.
static func unit(scale: float) -> int:
	return maxi(roundi(2.0 * scale), 1)


## A text size of a look in screen pixels: "body", "button", "caption", "small", "medium", "large", "display", "hud",
## or "number".
static func size(v: Dictionary, name: String, scale: float) -> int:
	var sizes: Dictionary = v["sizes"]
	var wanted := float(sizes.get(name, sizes["body"])) * scale
	var grid := int(v.get("grid", 0))
	if grid > 0:
		return maxi(roundi(wanted / grid), 1) * grid
	return maxi(roundi(wanted), 6)


## The fonts of a look at a scale, by what they set: "text", "strong" (buttons), "caption", "small", "medium", "large",
## "display", "hud" (words over the game), "number" (digits all as wide as one another), and "pop" (numbers that rise
## from a hit). `own` replaces every face with a font of the game's, and `own_display` the face of titles and headers.
static func fonts(v: Dictionary, scale := 1.0, own: Font = null, own_display: Font = null) -> Dictionary:
	var crisp: bool = v.get("crisp", false)
	var text: Font = own if own != null else Fonts.face(v["text_face"], crisp)
	var display: Font = own_display if own_display != null else (own if own != null else Fonts.face(v["display_face"], crisp))
	var number: Font = own if own != null else Fonts.face(v["number_face"], crisp)
	var tracking: float = v["tracking"]
	var label_tracking: float = v["label_tracking"]
	var result := {
		"text": Fonts.cut(text, v["text_weight"]),
		"strong": Fonts.cut(display if v["frame"] == "ornate" else text, v["strong_weight"], roundi(label_tracking * 0.5 * size(v, "button", scale))),
		"caption": Fonts.cut(display if v["frame"] == "ornate" else text, v["strong_weight"], roundi(label_tracking * size(v, "caption", scale))),
		"hud": Fonts.cut(text, v["strong_weight"], 0, {"lnum": 1}),
		"number": Fonts.cut(number, v["number_weight"], 0, {"tnum": 1, "lnum": 1}),
		"pop": Fonts.cut(number, v["number_weight"], 0, {"lnum": 1}),
	}
	for header: String in ["small", "medium", "large", "display"]:
		result[header] = Fonts.cut(display, v["display_weight"], roundi(tracking * size(v, header, scale)))
	return result


## The frame of one part of a look, as a StyleBox. `role` is "panel", "card", "plate", "well", "tip", "button",
## "accent", "quiet", "icon", "field", "focus", "ring", "track", "fill", "slot", "key", "tab", "row", or "grab";
## `state` is "normal", "hover", "pressed", "disabled", "focus", or "selected"; `tint` is the color of a fill; and
## `more` replaces parts of the frame's description, as ui_skin.gd lists them: `{"room": 4.0}` for less space inside.
static func style(v: Dictionary, role: String, state := "normal", scale := 1.0, tint: Variant = null, more := {}) -> StyleBox:
	var spec := _spec(v, role, state, scale, tint)
	if not more.is_empty():
		spec.merge(more, true)
	if spec.get("empty", false):
		var room := StyleBoxEmpty.new()
		var sides: Array[float] = Frames._room(spec.get("room", 0.0))
		room.content_margin_left = sides[0]
		room.content_margin_top = sides[1]
		room.content_margin_right = sides[2]
		room.content_margin_bottom = sides[3]
		return room
	if v["frame"] == "pixel":
		return Frames.pixel_box(spec, unit(scale))
	return Frames.box(spec)


## The color that the frame of one part of a look is filled with, as `style()` draws it, halfway down a fill that
## shades from one color to another: `on()` of it gives the color of text that stands on the part.
static func fill(v: Dictionary, role: String, state := "normal", scale := 1.0) -> Color:
	var spec := _spec(v, role, state, scale, null)
	var top: Color = spec.get("fill", Color(0, 0, 0, 0))
	return top.lerp(spec["fill_to"], 0.5) if spec.get("fill_to") is Color else top


## The description of the frame of one part of a look, as ui_skin.gd draws it.
static func _spec(v: Dictionary, role: String, state: String, scale: float, tint: Variant) -> Dictionary:
	match String(v["frame"]):
		"ornate":
			return _ornate(v, role, state, scale, tint)
		"tech":
			return _tech(v, role, state, scale, tint)
		"sticker":
			return _sticker(v, role, state, scale, tint)
		"pixel":
			return _pixel(v, role, state, scale, tint)
	return _soft(v, role, state, scale, tint)


## A Theme for a look: every common control styled, sizes multiplied by `scale`. `font` replaces the look's
## typefaces with one of the game's own, and `display_font` those of titles and headers.
static func make(look := "clean", accent: Variant = null, scale := 1.0, font: Font = null, display_font: Font = null) -> Theme:
	var v := values(look, accent)
	var theme := Theme.new()
	var text: Color = v["text"]
	var muted: Color = v["muted"]
	var main: Color = v["accent"]
	var on_main: Color = v["on_accent"]
	var s := scale
	var cuts := fonts(v, s, font, display_font)
	var body := size(v, "body", s)

	theme.default_font = cuts["text"]
	theme.default_font_size = body
	# Godot's theme names a font and a size for each kind of control: every kind takes the look's.
	for kind: String in ["Label", "LinkButton", "LineEdit", "TextEdit", "CheckBox", "CheckButton", "ProgressBar", "TabContainer", "TabBar",
			"ItemList", "Tree", "PopupMenu", "TooltipLabel", "SpinBox"]:
		theme.set_font("font", kind, cuts["text"])
		theme.set_font_size("font_size", kind, body)
	for part: String in ["normal", "bold", "italics", "bold_italics", "mono"]:
		theme.set_font_size(part + "_font_size", "RichTextLabel", body)
	theme.set_font("normal_font", "RichTextLabel", cuts["text"])
	theme.set_font("bold_font", "RichTextLabel", Fonts.cut((cuts["text"] as FontVariation).base_font, v["strong_weight"]))
	theme.set_color("default_color", "RichTextLabel", text)
	theme.set_color("selection_color", "RichTextLabel", Color(main, 0.4))
	theme.set_constant("line_separation", "RichTextLabel", roundi(3.0 * s))

	# Panels: one that stands by itself, and the quieter kinds that the game asks for by name.
	var panel := style(v, "panel", "normal", s)
	for kind: String in ["Panel", "PanelContainer", "PopupPanel", "AcceptDialog", "TabContainer"]:
		theme.set_stylebox("panel", kind, panel)
	theme.set_stylebox("panel", "PopupMenu", style(v, "tip", "menu", s))
	theme.set_stylebox("panel", "TooltipPanel", style(v, "tip", "normal", s))
	for kind: Array in [["HudPanel", "plate"], ["WellPanel", "well"], ["CardPanel", "card"]]:
		theme.set_type_variation(kind[0], "PanelContainer")
		theme.set_stylebox("panel", kind[0], style(v, kind[1], "normal", s))
	var listed := style(v, "well", "normal", s)
	theme.set_stylebox("panel", "ItemList", listed)
	theme.set_stylebox("panel", "Tree", listed)
	theme.set_stylebox("panel", "ScrollContainer", StyleBoxEmpty.new())
	theme.set_stylebox("embedded_border", "Window", style(v, "panel", "window", s))
	theme.set_stylebox("embedded_unfocused_border", "Window", style(v, "panel", "window", s))
	theme.set_font("title_font", "Window", cuts["small"])
	theme.set_font_size("title_font_size", "Window", size(v, "small", s))
	theme.set_color("title_color", "Window", text)
	theme.set_constant("title_height", "Window", roundi(40.0 * s))
	theme.set_constant("buttons_separation", "AcceptDialog", roundi(12.0 * s))

	# Labels, headers, and the text of a HUD.
	theme.set_color("font_color", "Label", text)
	theme.set_color("font_shadow_color", "Label", Color(0, 0, 0, 0.0))
	theme.set_constant("line_spacing", "Label", roundi(3.0 * s))
	var header_color: Color = v["accent"].lerp(text, 0.55) if v["frame"] == "ornate" else text
	for header: Array in [["HeaderSmall", "small"], ["HeaderMedium", "medium"], ["HeaderLarge", "large"], ["Display", "display"]]:
		theme.set_type_variation(header[0], "Label")
		theme.set_font("font", header[0], cuts[header[1]])
		theme.set_font_size("font_size", header[0], size(v, header[1], s))
		theme.set_color("font_color", header[0], header_color)
		theme.set_constant("line_spacing", header[0], 0)
	theme.set_type_variation("MutedLabel", "Label")
	theme.set_color("font_color", "MutedLabel", muted)
	# A small label over a group of things: "OBJECTIVES", "VIDEO".
	theme.set_type_variation("Caption", "Label")
	theme.set_font("font", "Caption", cuts["caption"])
	theme.set_font_size("font_size", "Caption", size(v, "caption", s))
	theme.set_color("font_color", "Caption", muted)
	# A number on a panel, in the face whose digits are all as wide as one another.
	theme.set_type_variation("Number", "Label")
	theme.set_font("font", "Number", cuts["number"])
	theme.set_font_size("font_size", "Number", size(v, "number", s))
	theme.set_color("font_color", "Number", text)
	for tone: Array in [["AccentLabel", main if (v["panel"] as Color).get_luminance() < 0.5 else main.darkened(0.15)], ["GoodLabel", v["good"]], ["WarnLabel", v["warn"]], ["BadLabel", v["bad"]]]:
		theme.set_type_variation(tone[0], "Label")
		theme.set_color("font_color", tone[0], tone[1])
	# Text that stands over the game itself, not on a panel: light with a dark outline, whatever the look, so that
	# it reads over sky and over shadow.
	for over: Array in [["HudLabel", "hud", "hud"], ["HudNumber", "number", "number"]]:
		theme.set_type_variation(over[0], "Label")
		theme.set_font("font", over[0], cuts[over[1]])
		var high := size(v, over[2], s)
		theme.set_font_size("font_size", over[0], high)
		theme.set_color("font_color", over[0], Color(1, 1, 1))
		theme.set_color("font_outline_color", over[0], Color(0.02, 0.02, 0.04, 0.85))
		theme.set_constant("outline_size", over[0], 0 if v.get("crisp", false) else maxi(roundi(high * 0.26), 3))
		theme.set_color("font_shadow_color", over[0], Color(0, 0, 0, 0.55))
		theme.set_constant("shadow_offset_x", over[0], 0 if not v.get("crisp", false) else unit(s))
		theme.set_constant("shadow_offset_y", over[0], maxi(roundi(1.5 * s), 1) if not v.get("crisp", false) else unit(s))
		theme.set_constant("shadow_outline_size", over[0], 0 if v.get("crisp", false) else maxi(roundi(high * 0.26), 3))
	theme.set_color("font_color", "TooltipLabel", text)
	theme.set_font_size("font_size", "TooltipLabel", size(v, "caption", s) if int(v.get("grid", 0)) == 0 else body)

	# Buttons: a plain one, one in the accent for the choice that matters ("AccentButton"), one that is only its
	# words until the pointer is on it ("QuietButton"), and a square one for an icon ("IconButton").
	var button_size := size(v, "button", s)
	var on_button: Color = on(v["button"]) if (v["button"] as Color).a > 0.6 else text
	for kind: String in ["Button", "OptionButton", "MenuButton"]:
		_dress_button(theme, kind, v, "button", s, on_button, text, cuts["strong"], button_size)
	for kind: Array in [["AccentButton", "accent", on_main], ["QuietButton", "quiet", text], ["IconButton", "icon", on_button]]:
		theme.set_type_variation(kind[0], "Button")
		_dress_button(theme, kind[0], v, kind[1], s, kind[2], text, cuts["strong"], button_size)
	theme.set_color("font_hover_color", "QuietButton", main if text.get_luminance() > 0.5 else main.darkened(0.1))
	# A card to pick: one of a few upgrades, classes, or rewards. What it shows stands in it as its children.
	theme.set_type_variation("CardButton", "Button")
	for state: Array in [["normal", "normal"], ["hover", "hover"], ["pressed", "selected"], ["hover_pressed", "selected"], ["disabled", "normal"], ["focus", "selected"]]:
		theme.set_stylebox(state[0], "CardButton", style(v, "card", state[1], s))
	# A row to choose in a list, as a thing of an inventory, a good of a shop, or a level: a faint line that the pointer
	# lights up and a press fills. Its value stands in it as its child.
	theme.set_type_variation("RowButton", "Button")
	var grain := float(unit(s)) if int(v.get("grid", 0)) > 0 else 1.0
	var row_side := roundf(12.0 * s / grain) * grain
	var row_edge := roundf(8.0 * s / grain) * grain
	for state: Array in [["normal", "normal"], ["hover", "hover"], ["pressed", "selected"], ["hover_pressed", "selected"], ["disabled", "normal"]]:
		theme.set_stylebox(state[0], "RowButton", style(v, "row", state[1], s, null, {"room": [row_side, row_edge, row_side, row_edge]}))
	theme.set_stylebox("focus", "RowButton", style(v, "focus", "button", s))
	theme.set_font("font", "RowButton", cuts["text"])
	theme.set_font_size("font_size", "RowButton", body)
	for state: String in ["font_color", "font_hover_color", "font_focus_color"]:
		theme.set_color(state, "RowButton", text)
	for state: String in ["font_pressed_color", "font_hover_pressed_color"]:
		theme.set_color(state, "RowButton", on_main)
	theme.set_color("font_disabled_color", "RowButton", Color(text, 0.42))
	for state: String in ["icon_normal_color", "icon_hover_color", "icon_pressed_color", "icon_hover_pressed_color", "icon_focus_color"]:
		theme.set_color(state, "RowButton", Color.WHITE)
	theme.set_color("icon_disabled_color", "RowButton", Color(1, 1, 1, 0.42))
	theme.set_constant("h_separation", "RowButton", roundi(10.0 * s))
	theme.set_icon("arrow", "OptionButton", _arrow(v, s, "down", on_button))
	theme.set_constant("arrow_margin", "OptionButton", roundi(10.0 * s))
	theme.set_constant("modulate_arrow", "OptionButton", 0)
	theme.set_color("font_color", "LinkButton", main)
	theme.set_color("font_hover_color", "LinkButton", main.lightened(0.2))
	theme.set_color("font_pressed_color", "LinkButton", main.darkened(0.15))
	theme.set_stylebox("focus", "LinkButton", style(v, "ring", "normal", s))

	# Text entry.
	for kind: String in ["LineEdit", "TextEdit"]:
		theme.set_stylebox("normal", kind, style(v, "field", "normal", s))
		theme.set_stylebox("focus", kind, style(v, "field", "focus", s))
		theme.set_stylebox("read_only", kind, style(v, "field", "disabled", s))
		theme.set_color("font_color", kind, text)
		theme.set_color("font_uneditable_color", kind, Color(text, 0.55))
		theme.set_color("font_placeholder_color", kind, Color(muted, 0.8))
		theme.set_color("caret_color", kind, main)
		theme.set_color("selection_color", kind, Color(main, 0.4))
		theme.set_color("clear_button_color", kind, muted)
		theme.set_color("clear_button_color_pressed", kind, text)
	theme.set_icon("clear", "LineEdit", _arrow(v, s, "cross", muted))
	theme.set_icon("updown", "SpinBox", _arrow(v, s, "updown", muted))

	# Bars and sliders.
	theme.set_stylebox("background", "ProgressBar", style(v, "track", "normal", s))
	theme.set_stylebox("fill", "ProgressBar", style(v, "fill", "normal", s, main))
	theme.set_color("font_color", "ProgressBar", Color(1, 1, 1))
	theme.set_color("font_outline_color", "ProgressBar", Color(0, 0, 0, 0.7))
	theme.set_constant("outline_size", "ProgressBar", 0 if v.get("crisp", false) else maxi(roundi(4.0 * s), 2))
	theme.set_font("font", "ProgressBar", cuts["number"])
	theme.set_font_size("font_size", "ProgressBar", size(v, "caption", s))
	var thin := maxf(roundf(3.0 * s), 2.0)
	for kind: String in ["HSlider", "VSlider"]:
		var across := kind == "HSlider"
		for part: Array in [["slider", Color(text, 0.18)], ["grabber_area", main], ["grabber_area_highlight", main]]:
			var rail := StyleBoxFlat.new()
			rail.bg_color = part[1]
			rail.set_corner_radius_all(0 if v["frame"] in ["pixel", "tech"] else int(thin))
			rail.content_margin_top = thin if across else 0.0
			rail.content_margin_bottom = thin if across else 0.0
			rail.content_margin_left = 0.0 if across else thin
			rail.content_margin_right = 0.0 if across else thin
			theme.set_stylebox(part[0], kind, rail)
		theme.set_icon("grabber", kind, _knob(v, s, false))
		theme.set_icon("grabber_highlight", kind, _knob(v, s, true))
		theme.set_icon("grabber_disabled", kind, _knob(v, s, false))
	for kind: String in ["HScrollBar", "VScrollBar"]:
		theme.set_stylebox("scroll", kind, style(v, "grab", "normal", s))
		theme.set_stylebox("scroll_focus", kind, style(v, "grab", "normal", s))
		theme.set_stylebox("grabber", kind, style(v, "grab", "hover", s))
		theme.set_stylebox("grabber_highlight", kind, style(v, "grab", "selected", s))
		theme.set_stylebox("grabber_pressed", kind, style(v, "grab", "pressed", s))

	# Check boxes and switches. They stand on no box, so focus rings the whole control, with room inside.
	var toggle_room := style(v, "quiet", "room", s)
	for kind: String in ["CheckBox", "CheckButton"]:
		for state: String in ["font_color", "font_hover_color", "font_pressed_color", "font_hover_pressed_color", "font_focus_color"]:
			theme.set_color(state, kind, text)
		theme.set_color("font_disabled_color", kind, Color(text, 0.4))
		theme.set_constant("h_separation", kind, roundi(10.0 * s))
		for state: String in ["normal", "hover", "pressed", "hover_pressed", "disabled"]:
			theme.set_stylebox(state, kind, toggle_room)
		theme.set_stylebox("focus", kind, style(v, "ring", "normal", s))
	for state: Array in [["unchecked", false, false], ["checked", true, false], ["unchecked_disabled", false, true], ["checked_disabled", true, true]]:
		theme.set_icon(state[0], "CheckBox", _check(v, s, state[1], state[2], false))
		theme.set_icon("radio_" + String(state[0]), "CheckBox", _check(v, s, state[1], state[2], true))
		theme.set_icon(state[0], "CheckButton", _switch(v, s, state[1], state[2]))
		theme.set_icon(state[0], "PopupMenu", _check(v, s, state[1], state[2], false))
		theme.set_icon("radio_" + String(state[0]), "PopupMenu", _check(v, s, state[1], state[2], true))
	for state: Array in [["checked", true], ["unchecked", false]]:
		theme.set_icon(state[0], "Tree", _check(v, s, state[1], false, false))

	# Tabs.
	for kind: String in ["TabContainer", "TabBar"]:
		theme.set_stylebox("tab_selected", kind, style(v, "tab", "selected", s))
		theme.set_stylebox("tab_unselected", kind, style(v, "tab", "normal", s))
		theme.set_stylebox("tab_hovered", kind, style(v, "tab", "hover", s))
		theme.set_stylebox("tab_disabled", kind, style(v, "tab", "normal", s))
		theme.set_stylebox("tab_focus", kind, style(v, "ring", "tab", s))
		theme.set_color("font_selected_color", kind, text)
		theme.set_color("font_unselected_color", kind, muted)
		theme.set_color("font_hovered_color", kind, text)
		theme.set_color("font_disabled_color", kind, Color(muted, 0.5))
		theme.set_font("font", kind, cuts["strong"])
		theme.set_font_size("font_size", kind, button_size)
		theme.set_constant("h_separation", kind, roundi(6.0 * s))
	theme.set_stylebox("tabbar_background", "TabContainer", StyleBoxEmpty.new())
	theme.set_constant("side_margin", "TabContainer", roundi(8.0 * s))

	# Lists and menus.
	var on_row := on_main
	for kind: String in ["ItemList", "Tree", "PopupMenu"]:
		theme.set_color("font_color", kind, text)
		theme.set_color("font_selected_color", kind, on_row)
		theme.set_color("font_hover_color", kind, text)
		theme.set_color("font_hovered_color", kind, text)
		theme.set_color("font_disabled_color", kind, Color(text, 0.4))
		theme.set_constant("v_separation", kind, roundi(6.0 * s))
		theme.set_constant("h_separation", kind, roundi(8.0 * s))
	for kind: String in ["ItemList", "Tree"]:
		for state: String in ["selected", "selected_focus", "hovered_selected", "hovered_selected_focus"]:
			theme.set_stylebox(state, kind, style(v, "row", "selected", s))
		theme.set_stylebox("hovered", kind, style(v, "row", "hover", s))
		theme.set_stylebox("focus", kind, StyleBoxEmpty.new())
		theme.set_stylebox("cursor", kind, StyleBoxEmpty.new())
		theme.set_stylebox("cursor_unfocused", kind, StyleBoxEmpty.new())
	theme.set_icon("arrow", "Tree", _arrow(v, s, "down", muted))
	theme.set_icon("arrow_collapsed", "Tree", _arrow(v, s, "right", muted))
	theme.set_stylebox("hover", "PopupMenu", style(v, "row", "selected", s))
	theme.set_color("font_hover_color", "PopupMenu", on_row)
	theme.set_color("font_separator_color", "PopupMenu", muted)
	theme.set_color("font_accelerator_color", "PopupMenu", muted)
	theme.set_icon("submenu", "PopupMenu", _arrow(v, s, "right", muted))
	theme.set_constant("item_start_padding", "PopupMenu", roundi(10.0 * s))
	theme.set_constant("item_end_padding", "PopupMenu", roundi(10.0 * s))

	# Lines and the room between things.
	var line := StyleBoxLine.new()
	line.color = Color(v["panel_edge"], 0.45) if v["frame"] in ["ornate", "tech"] else Color(text, 0.14)
	line.thickness = unit(s) if v["frame"] == "pixel" else maxi(roundi(1.0 * s), 1)
	theme.set_stylebox("separator", "HSeparator", line)
	var upright := line.duplicate() as StyleBoxLine
	upright.vertical = true
	theme.set_stylebox("separator", "VSeparator", upright)
	theme.set_stylebox("separator", "PopupMenu", line)
	theme.set_constant("separation", "HSeparator", roundi(10.0 * s))
	theme.set_constant("separation", "VSeparator", roundi(10.0 * s))
	for kind: String in ["VBoxContainer", "HBoxContainer", "BoxContainer"]:
		theme.set_constant("separation", kind, roundi(10.0 * s))
	theme.set_constant("h_separation", "GridContainer", roundi(14.0 * s))
	theme.set_constant("v_separation", "GridContainer", roundi(10.0 * s))
	for kind: String in ["HFlowContainer", "VFlowContainer", "FlowContainer"]:
		theme.set_constant("h_separation", kind, roundi(10.0 * s))
		theme.set_constant("v_separation", kind, roundi(10.0 * s))
	for side: String in ["margin_left", "margin_top", "margin_right", "margin_bottom"]:
		theme.set_constant(side, "MarginContainer", roundi(16.0 * s))
	return theme


## Gives one kind of button its frames, its font, and its colors. `role` is the frame's ("button", "accent",
## "quiet", "icon"), `ink` the color of its words, and `plain` the color of words on no fill.
static func _dress_button(theme: Theme, kind: String, v: Dictionary, role: String, s: float, ink: Color, plain: Color, font: Font, font_size: int) -> void:
	for state: String in ["normal", "hover", "pressed", "disabled"]:
		theme.set_stylebox(state, kind, style(v, role, state, s))
	theme.set_stylebox("hover_pressed", kind, style(v, role, "pressed", s))
	theme.set_stylebox("focus", kind, style(v, "focus", role, s))
	theme.set_font("font", kind, font)
	theme.set_font_size("font_size", kind, font_size)
	var words := plain if role == "quiet" else ink
	for state: String in ["font_color", "font_hover_color", "font_pressed_color", "font_hover_pressed_color", "font_focus_color"]:
		theme.set_color(state, kind, words)
	theme.set_color("font_disabled_color", kind, Color(words, 0.42))
	for state: String in ["icon_normal_color", "icon_hover_color", "icon_pressed_color", "icon_hover_pressed_color", "icon_focus_color"]:
		theme.set_color(state, kind, Color.WHITE)
	theme.set_color("icon_disabled_color", kind, Color(1, 1, 1, 0.42))
	theme.set_constant("h_separation", kind, roundi(8.0 * s))


# The frames of each family of looks. Each returns the description that ui_skin.gd draws for a role and a state.


static func _soft(v: Dictionary, role: String, state: String, s: float, tint: Variant) -> Dictionary:
	var text: Color = v["text"]
	var main: Color = v["accent"]
	var dark := text.get_luminance() > 0.5
	var r := float(v["radius"]) * s
	var button_r := roundf(r * 0.68)
	# What a state adds to a fill: light on a dark look, shade on a light one.
	var lift := Color(1, 1, 1, 0.07) if dark else Color(0.1, 0.12, 0.2, 0.05)
	var gloss := Color(1, 1, 1, 0.08) if dark else Color(1, 1, 1, 0.95)
	match role:
		"panel", "card":
			var spec := {"corner": "round", "radius": r, "fill": v["panel"], "fill_to": v["panel_to"], "edge": v["panel_edge"], "edge_width": 1.0, "gloss": gloss,
				"shadow": float(v["shadow"]) * s, "shadow_y": float(v["shadow"]) * s * 0.36, "shadow_color": Color(0.02, 0.03, 0.08, 0.5 if dark else 0.22), "room": roundf(22.0 * s)}
			if role == "card":
				spec["shadow"] = float(v["shadow"]) * s * 0.5
				spec["shadow_y"] = float(v["shadow"]) * s * 0.2
				spec["room"] = roundf(18.0 * s)
				if state == "hover":
					spec["edge"] = Color(main, 0.7)
					spec["fill"] = (v["panel"] as Color).blend(lift)
				elif state == "selected":
					spec["edge"] = main
					spec["edge_width"] = maxf(roundf(2.0 * s), 2.0)
					spec["glow"] = 10.0 * s
					spec["glow_color"] = Color(main, 0.4)
			if state == "window":
				spec["room"] = [roundf(12.0 * s), roundf(44.0 * s), roundf(12.0 * s), roundf(12.0 * s)]
			return spec
		"plate":
			return {"corner": "round", "radius": roundf(r * 0.72), "fill": v["plate"], "edge": Color(1, 1, 1, 0.09) if dark else Color(0.1, 0.12, 0.2, 0.1), "edge_width": 1.0,
				"shadow": 0.0 if dark else 10.0 * s, "shadow_y": 3.0 * s, "shadow_color": Color(0.05, 0.07, 0.15, 0.18), "room": [roundf(12.0 * s), roundf(7.0 * s), roundf(12.0 * s), roundf(7.0 * s)]}
		"well":
			return {"corner": "round", "radius": roundf(r * 0.6), "fill": v["well"], "edge": Color(1, 1, 1, 0.07) if dark else Color(0.1, 0.12, 0.2, 0.09), "edge_width": 1.0, "room": roundf(10.0 * s)}
		"tip":
			var solid := Color(v["panel_to"], 0.98)
			return {"corner": "round", "radius": roundf(r * 0.6), "fill": solid, "edge": v["panel_edge"], "edge_width": 1.0, "shadow": 12.0 * s, "shadow_y": 4.0 * s,
				"shadow_color": Color(0.02, 0.03, 0.08, 0.4 if dark else 0.2), "room": roundf(6.0 * s) if state == "menu" else [roundf(10.0 * s), roundf(6.0 * s), roundf(10.0 * s), roundf(6.0 * s)]}
		"button", "icon":
			var room: Variant = roundf(10.0 * s) if role == "icon" else Vector2(roundf(20.0 * s), roundf(10.0 * s))
			var spec := {"corner": "round", "radius": button_r, "fill": v["button"], "fill_to": v["button_to"], "edge": v["button_edge"], "edge_width": 1.0, "gloss": gloss, "room": room}
			if not dark:
				spec["shadow"] = 5.0 * s
				spec["shadow_y"] = 2.0 * s
				spec["shadow_color"] = Color(0.05, 0.07, 0.15, 0.14)
			match state:
				"hover":
					spec["fill"] = (v["button"] as Color).blend(lift) if not dark else Color(1, 1, 1, 0.18)
					spec["fill_to"] = (v["button_to"] as Color).blend(lift) if not dark else Color(1, 1, 1, 0.11)
					spec["edge"] = Color(main, 0.75)
				"pressed":
					spec["fill"] = Color(main, 0.3) if dark else (v["button_to"] as Color).darkened(0.06)
					spec["fill_to"] = Color(main, 0.22) if dark else (v["button_to"] as Color).darkened(0.1)
					spec["edge"] = main
					spec["sink"] = maxf(roundf(1.0 * s), 1.0)
					spec.erase("gloss")
					spec.erase("shadow")
				"disabled":
					spec["fill"] = Color(v["button"], (v["button"] as Color).a * 0.45)
					spec["fill_to"] = Color(v["button_to"], (v["button_to"] as Color).a * 0.45)
					spec["edge"] = Color(v["button_edge"], (v["button_edge"] as Color).a * 0.45)
					spec.erase("gloss")
					spec.erase("shadow")
			return spec
		"accent":
			var spec := {"corner": "round", "radius": button_r, "fill": main.lightened(0.1), "fill_to": main.darkened(0.1), "edge": Color(main.lightened(0.35), 0.9), "edge_to": main.darkened(0.2),
				"edge_width": 1.0, "gloss": Color(1, 1, 1, 0.28), "shadow": 12.0 * s, "shadow_y": 4.0 * s, "shadow_color": Color(main.darkened(0.2), 0.42), "room": Vector2(roundf(22.0 * s), roundf(10.0 * s))}
			match state:
				"hover":
					spec["fill"] = main.lightened(0.2)
					spec["fill_to"] = main
					spec["shadow"] = 16.0 * s
					spec["shadow_color"] = Color(main, 0.5)
				"pressed":
					spec["fill"] = main.darkened(0.12)
					spec["fill_to"] = main.darkened(0.2)
					spec["sink"] = maxf(roundf(1.0 * s), 1.0)
					spec.erase("gloss")
					spec.erase("shadow")
				"disabled":
					spec["fill"] = Color(main.lerp(v["muted"], 0.6), 0.5)
					spec["fill_to"] = spec["fill"]
					spec["edge"] = Color(0, 0, 0, 0)
					spec["edge_to"] = Color(0, 0, 0, 0)
					spec.erase("gloss")
					spec.erase("shadow")
			return spec
		"quiet":
			var room := Vector2(roundf(14.0 * s), roundf(8.0 * s)) if state != "room" else Vector2(roundf(6.0 * s), roundf(5.0 * s))
			if state == "hover":
				return {"corner": "round", "radius": button_r, "fill": Color(text, 0.08), "room": room}
			if state == "pressed":
				return {"corner": "round", "radius": button_r, "fill": Color(text, 0.14), "room": room, "sink": maxf(roundf(1.0 * s), 1.0)}
			return {"empty": true, "room": room}
		"field":
			var spec := {"corner": "round", "radius": roundf(r * 0.6), "fill": v["well"], "edge": Color(1, 1, 1, 0.12) if dark else Color(0.1, 0.12, 0.2, 0.16), "edge_width": 1.0,
				"room": Vector2(roundf(14.0 * s), roundf(9.0 * s))}
			if state == "focus":
				spec["edge"] = main
				spec["edge_width"] = maxf(roundf(2.0 * s), 2.0)
				spec["glow"] = 6.0 * s
				spec["glow_color"] = Color(main, 0.3)
			elif state == "disabled":
				spec["fill"] = Color(v["well"], (v["well"] as Color).a * 0.5)
				spec["edge"] = Color(text, 0.06)
			return spec
		"focus", "ring":
			var around := button_r if role == "focus" else roundf(r * 0.5)
			var spec := {"corner": "round", "radius": around + 3.0 * s, "edge": main if state != "accent" else text, "edge_width": maxf(roundf(2.0 * s), 2.0), "grow": roundf(3.0 * s),
				"glow": 5.0 * s, "glow_color": Color(main, 0.35)}
			if state == "tab":
				spec["corners"] = [1, 1, 0, 0]
				spec["grow"] = 0.0
			return spec
		"track":
			return {"corner": "round", "pill": true, "fill": Color(0, 0, 0, 0.42) if dark else Color(0.1, 0.12, 0.2, 0.14), "edge": Color(1, 1, 1, 0.1) if dark else Color(0.1, 0.12, 0.2, 0.1), "edge_width": 1.0,
				"room": [0.0, roundf(4.0 * s), 0.0, roundf(4.0 * s)]}
		"fill":
			var color: Color = tint if tint is Color else main
			return {"corner": "round", "pill": true, "fill": color.lightened(0.16), "fill_to": color.darkened(0.06), "gloss": Color(1, 1, 1, 0.3), "grow": -1.0}
		"slot":
			var spec := {"corner": "round", "radius": roundf(r * 0.72), "fill": Color(0, 0, 0, 0.5) if dark else Color(1, 1, 1, 0.92), "fill_to": Color(0, 0, 0, 0.36) if dark else Color(0.95, 0.95, 0.96, 0.92),
				"edge": Color(1, 1, 1, 0.14) if dark else Color(0.1, 0.12, 0.2, 0.14), "edge_width": 1.0, "room": roundf(6.0 * s)}
			if not dark:
				spec["shadow"] = 8.0 * s
				spec["shadow_y"] = 3.0 * s
				spec["shadow_color"] = Color(0.05, 0.07, 0.15, 0.16)
			if state == "selected":
				spec["edge"] = main
				spec["edge_width"] = maxf(roundf(2.0 * s), 2.0)
				spec["glow"] = 8.0 * s
				spec["glow_color"] = Color(main, 0.45)
			elif state == "hover":
				spec["edge"] = Color(main, 0.6)
			return spec
		"key":
			var cap := text if dark else Color(1, 1, 1)
			return {"corner": "round", "radius": roundf(6.0 * s), "fill": cap, "fill_to": cap.darkened(0.08), "lip": maxf(roundf(3.0 * s), 2.0), "lip_color": cap.darkened(0.34),
				"edge": Color(0, 0, 0, 0.0) if dark else Color(0.1, 0.12, 0.2, 0.25), "edge_width": 0.0 if dark else 1.0,
				"room": [roundf(8.0 * s), roundf(1.0 * s), roundf(8.0 * s), roundf(4.0 * s)]}
		"tab":
			var room := Vector2(roundf(16.0 * s), roundf(9.0 * s))
			if state == "selected":
				return {"corner": "round", "radius": roundf(r * 0.5), "corners": [1, 1, 0, 0], "fill": Color(text, 0.08), "under": main, "under_height": maxf(roundf(3.0 * s), 2.0), "room": room}
			if state == "hover":
				return {"corner": "round", "radius": roundf(r * 0.5), "corners": [1, 1, 0, 0], "fill": Color(text, 0.05), "room": room}
			return {"empty": true, "room": room}
		"row":
			if state == "selected":
				return {"corner": "round", "radius": roundf(r * 0.42), "fill": main, "room": roundf(5.0 * s)}
			return {"corner": "round", "radius": roundf(r * 0.42), "fill": Color(text, 0.045 if state == "normal" else 0.08), "room": roundf(5.0 * s)}
		"grab":
			var shades := {"normal": 0.06, "hover": 0.3, "selected": 0.45, "pressed": 1.0}
			return {"corner": "round", "pill": true, "fill": main if state == "pressed" else Color(text, float(shades.get(state, 0.3))), "room": roundf(4.0 * s)}
	return {"empty": true}


static func _ornate(v: Dictionary, role: String, state: String, s: float, tint: Variant) -> Dictionary:
	var text: Color = v["text"]
	var main: Color = v["accent"]
	var gold: Color = v["panel_edge"]
	var ink: Color = v["ink"]
	var r := float(v["radius"]) * s
	var one := maxf(roundf(1.0 * s), 1.0)
	var two := maxf(roundf(2.0 * s), 2.0)
	match role:
		"panel", "card":
			var spec := {"corner": "notch", "radius": r, "fill": v["panel"], "fill_to": v["panel_to"], "edge": ink, "edge_width": two,
				"lines": [[two, two, gold], [two * 2.0 + one, one, Color(0, 0, 0, 0.5)], [two * 2.0 + one * 3.0, one, Color(gold, 0.26)]],
				"studs": gold.lightened(0.15), "stud_size": roundf(3.0 * s), "shadow": float(v["shadow"]) * s, "shadow_y": float(v["shadow"]) * s * 0.4, "shadow_color": Color(0, 0, 0, 0.6),
				"pattern": {"kind": "grain", "color": Color(gold.lightened(0.25), 0.075)}, "room": roundf(26.0 * s)}
			if role == "card":
				spec["radius"] = roundf(r * 0.8)
				spec["shadow"] = float(v["shadow"]) * s * 0.5
				spec["room"] = roundf(20.0 * s)
				if state == "hover":
					spec["lines"] = [[two, two, gold.lightened(0.3)], [two * 2.0 + one, one, Color(0, 0, 0, 0.5)], [two * 2.0 + one * 3.0, one, Color(gold, 0.4)]]
					spec["fill"] = (v["panel"] as Color).lightened(0.06)
				elif state == "selected":
					spec["lines"] = [[two, two, main.lightened(0.35)], [two * 2.0 + one, one, Color(0, 0, 0, 0.5)], [two * 2.0 + one * 3.0, one, Color(main, 0.6)]]
					spec["glow"] = 12.0 * s
					spec["glow_color"] = Color(main, 0.45)
			if state == "window":
				spec["room"] = [roundf(14.0 * s), roundf(46.0 * s), roundf(14.0 * s), roundf(14.0 * s)]
			return spec
		"plate":
			return {"corner": "notch", "radius": roundf(6.0 * s), "fill": v["plate"], "edge": ink, "edge_width": one, "lines": [[one, one, Color(gold, 0.85)]],
				"room": [roundf(13.0 * s), roundf(7.0 * s), roundf(13.0 * s), roundf(7.0 * s)]}
		"well":
			return {"corner": "cut", "radius": roundf(4.0 * s), "fill": v["well"], "edge": Color(0, 0, 0, 0.6), "edge_to": Color(gold, 0.3), "edge_width": one, "room": roundf(10.0 * s)}
		"tip":
			return {"corner": "cut", "radius": roundf(5.0 * s), "fill": Color(v["panel_to"], 0.98), "edge": ink, "edge_width": one, "lines": [[one, one, Color(gold, 0.8)]], "shadow": 12.0 * s,
				"shadow_y": 4.0 * s, "shadow_color": Color(0, 0, 0, 0.5), "room": roundf(7.0 * s) if state == "menu" else [roundf(11.0 * s), roundf(7.0 * s), roundf(11.0 * s), roundf(7.0 * s)]}
		"button", "icon":
			var room: Variant = roundf(11.0 * s) if role == "icon" else Vector2(roundf(24.0 * s), roundf(11.0 * s))
			var spec := {"corner": "notch", "radius": roundf(6.0 * s), "fill": v["button"], "fill_to": v["button_to"], "edge": ink, "edge_width": one, "lines": [[one, one, Color(gold, 0.82)]],
				"gloss": Color(1, 1, 1, 0.1), "room": room}
			match state:
				"hover":
					spec["fill"] = (v["button"] as Color).lightened(0.1)
					spec["fill_to"] = (v["button_to"] as Color).lightened(0.08)
					spec["lines"] = [[one, one, gold.lightened(0.35)]]
					spec["glow"] = 8.0 * s
					spec["glow_color"] = Color(main, 0.3)
				"pressed":
					spec["fill"] = (v["button_to"] as Color).darkened(0.15)
					spec["fill_to"] = (v["button"] as Color).darkened(0.1)
					spec["lines"] = [[one, one, main.lightened(0.2)]]
					spec["sink"] = one
				"disabled":
					spec["fill"] = Color((v["button"] as Color).lerp(Color(0.2, 0.2, 0.2), 0.5), 0.6)
					spec["fill_to"] = Color((v["button_to"] as Color).lerp(Color(0.15, 0.15, 0.15), 0.5), 0.6)
					spec["lines"] = [[one, one, Color(gold, 0.3)]]
			return spec
		"accent":
			var spec := {"corner": "notch", "radius": roundf(6.0 * s), "fill": main.lightened(0.28), "fill_to": main.darkened(0.2), "edge": ink, "edge_width": one,
				"lines": [[one, one, Color(1, 0.96, 0.8, 0.75)]], "shadow": 10.0 * s, "shadow_y": 3.0 * s, "shadow_color": Color(main.darkened(0.3), 0.45), "room": Vector2(roundf(26.0 * s), roundf(11.0 * s))}
			match state:
				"hover":
					spec["fill"] = main.lightened(0.42)
					spec["fill_to"] = main.darkened(0.08)
					spec["shadow"] = 14.0 * s
					spec["shadow_color"] = Color(main, 0.55)
				"pressed":
					spec["fill"] = main.darkened(0.18)
					spec["fill_to"] = main.darkened(0.05)
					spec["sink"] = one
					spec.erase("shadow")
				"disabled":
					spec["fill"] = Color(main.lerp(Color(0.3, 0.28, 0.25), 0.7), 0.6)
					spec["fill_to"] = spec["fill"]
					spec["lines"] = []
					spec.erase("shadow")
			return spec
		"quiet":
			var room := Vector2(roundf(14.0 * s), roundf(8.0 * s)) if state != "room" else Vector2(roundf(6.0 * s), roundf(5.0 * s))
			if state == "hover":
				return {"corner": "cut", "radius": roundf(4.0 * s), "fill": Color(gold, 0.14), "room": room}
			if state == "pressed":
				return {"corner": "cut", "radius": roundf(4.0 * s), "fill": Color(gold, 0.24), "room": room, "sink": one}
			return {"empty": true, "room": room}
		"field":
			var spec := {"corner": "cut", "radius": roundf(4.0 * s), "fill": v["well"], "edge": Color(0, 0, 0, 0.6), "edge_to": Color(gold, 0.4), "edge_width": one,
				"room": Vector2(roundf(14.0 * s), roundf(9.0 * s))}
			if state == "focus":
				spec["edge"] = main
				spec["edge_to"] = main
				spec["glow"] = 6.0 * s
				spec["glow_color"] = Color(main, 0.3)
			elif state == "disabled":
				spec["fill"] = Color(v["well"], 0.2)
			return spec
		"focus", "ring":
			var spec := {"corner": "notch" if role == "focus" else "cut", "radius": roundf(8.0 * s) if role == "focus" else roundf(5.0 * s), "edge": main.lightened(0.3) if state != "accent" else text,
				"edge_width": two, "grow": roundf(3.0 * s), "glow": 5.0 * s, "glow_color": Color(main, 0.4)}
			if state == "tab":
				spec["grow"] = 0.0
			return spec
		"track":
			return {"corner": "cut", "radius": roundf(4.0 * s), "fill": Color(0, 0, 0, 0.6), "edge": ink, "edge_width": one, "lines": [[one, one, Color(gold, 0.8)]],
				"room": [0.0, roundf(5.0 * s), 0.0, roundf(5.0 * s)]}
		"fill":
			var color: Color = tint if tint is Color else main
			return {"corner": "cut", "radius": roundf(2.0 * s), "fill": color.lightened(0.2), "fill_to": color.darkened(0.22), "gloss": Color(1, 1, 1, 0.3), "grow": -(one * 2.0 + 1.0)}
		"slot":
			var spec := {"corner": "notch", "radius": roundf(5.0 * s), "fill": Color(0, 0, 0, 0.55), "fill_to": Color(0.1, 0.07, 0.04, 0.6), "edge": ink, "edge_width": one, "lines": [[one, one, Color(gold, 0.6)]],
				"room": roundf(7.0 * s)}
			if state == "selected":
				spec["lines"] = [[one, two, main.lightened(0.3)]]
				spec["glow"] = 9.0 * s
				spec["glow_color"] = Color(main, 0.5)
			elif state == "hover":
				spec["lines"] = [[one, one, gold.lightened(0.3)]]
			return spec
		"key":
			return {"corner": "cut", "radius": roundf(3.0 * s), "fill": text, "fill_to": text.darkened(0.12), "lip": maxf(roundf(3.0 * s), 2.0), "lip_color": text.darkened(0.45), "edge": ink,
				"edge_width": one, "room": [roundf(8.0 * s), roundf(2.0 * s), roundf(8.0 * s), roundf(5.0 * s)]}
		"tab":
			var room := Vector2(roundf(16.0 * s), roundf(9.0 * s))
			if state == "selected":
				return {"corner": "cut", "radius": roundf(5.0 * s), "corners": [1, 1, 0, 0], "fill": Color(gold, 0.12), "under": gold, "under_height": two, "room": room}
			if state == "hover":
				return {"corner": "cut", "radius": roundf(5.0 * s), "corners": [1, 1, 0, 0], "fill": Color(gold, 0.07), "room": room}
			return {"empty": true, "room": room}
		"row":
			if state == "selected":
				return {"corner": "cut", "radius": roundf(3.0 * s), "fill": main.darkened(0.05), "fill_to": main.darkened(0.25), "room": roundf(5.0 * s)}
			return {"corner": "cut", "radius": roundf(3.0 * s), "fill": Color(gold, 0.07 if state == "normal" else 0.12), "room": roundf(5.0 * s)}
		"grab":
			var shades := {"normal": 0.08, "hover": 0.45, "selected": 0.7, "pressed": 1.0}
			return {"corner": "cut", "radius": roundf(2.0 * s), "fill": Color(gold, float(shades.get(state, 0.45))), "room": roundf(4.0 * s)}
	return {"empty": true}


static func _tech(v: Dictionary, role: String, state: String, s: float, tint: Variant) -> Dictionary:
	var text: Color = v["text"]
	var main: Color = v["accent"]
	var r := float(v["radius"]) * s
	var one := maxf(roundf(1.0 * s), 1.0)
	var two := maxf(roundf(2.0 * s), 2.0)
	# The upper left and the lower right corner are cut, the other two are square.
	var cut := [1, 0, 1, 0]
	match role:
		"panel", "card":
			var spec := {"corner": "cut", "radius": r, "corners": cut, "fill": v["panel"], "fill_to": v["panel_to"], "edge": Color(main, 0.55), "edge_width": one,
				"lines": [[one * 3.0, one, Color(main, 0.1)]], "ticks": main, "tick_length": roundf(14.0 * s), "tick_width": two, "shadow": float(v["shadow"]) * s, "shadow_y": 0.0,
				"shadow_color": Color(main.darkened(0.5), 0.22), "pattern": {"kind": "lines", "color": Color(main, 0.045), "step": maxi(roundi(4.0 * s), 3)}, "room": roundf(24.0 * s)}
			if role == "card":
				spec["radius"] = roundf(r * 0.8)
				spec["room"] = roundf(18.0 * s)
				spec["shadow"] = 0.0
				if state == "hover":
					spec["edge"] = main
					spec["fill"] = (v["panel"] as Color).lerp(main, 0.1)
				elif state == "selected":
					spec["edge"] = main.lightened(0.3)
					spec["edge_width"] = two
					spec["glow"] = 12.0 * s
					spec["glow_color"] = Color(main, 0.45)
			if state == "window":
				spec["room"] = [roundf(14.0 * s), roundf(46.0 * s), roundf(14.0 * s), roundf(14.0 * s)]
			return spec
		"plate":
			return {"corner": "cut", "radius": roundf(9.0 * s), "corners": cut, "fill": v["plate"], "edge": Color(main, 0.42), "edge_width": one,
				"room": [roundf(13.0 * s), roundf(7.0 * s), roundf(13.0 * s), roundf(7.0 * s)]}
		"well":
			return {"corner": "cut", "radius": roundf(6.0 * s), "corners": cut, "fill": v["well"], "edge": Color(main, 0.22), "edge_width": one, "room": roundf(10.0 * s)}
		"tip":
			return {"corner": "cut", "radius": roundf(7.0 * s), "corners": cut, "fill": Color(v["panel_to"], 0.97), "edge": Color(main, 0.6), "edge_width": one, "shadow": 10.0 * s,
				"shadow_color": Color(0, 0, 0, 0.45), "room": roundf(7.0 * s) if state == "menu" else [roundf(11.0 * s), roundf(6.0 * s), roundf(11.0 * s), roundf(6.0 * s)]}
		"button", "icon":
			var room: Variant = roundf(10.0 * s) if role == "icon" else Vector2(roundf(22.0 * s), roundf(10.0 * s))
			var spec := {"corner": "cut", "radius": roundf(9.0 * s), "corners": cut, "fill": v["button"], "fill_to": v["button_to"], "edge": v["button_edge"], "edge_width": one, "room": room}
			match state:
				"hover":
					spec["fill"] = Color(main, 0.26)
					spec["fill_to"] = Color(main, 0.14)
					spec["edge"] = main
					spec["glow"] = 8.0 * s
					spec["glow_color"] = Color(main, 0.3)
				"pressed":
					spec["fill"] = Color(main, 0.45)
					spec["fill_to"] = Color(main, 0.32)
					spec["edge"] = main.lightened(0.3)
					spec["sink"] = one
				"disabled":
					spec["fill"] = Color(main, 0.03)
					spec["fill_to"] = Color(main, 0.02)
					spec["edge"] = Color(main, 0.2)
			return spec
		"accent":
			var spec := {"corner": "cut", "radius": roundf(9.0 * s), "corners": cut, "fill": main.lightened(0.18), "fill_to": main.darkened(0.14), "edge": Color(1, 1, 1, 0.6), "edge_to": main,
				"edge_width": one, "glow": 10.0 * s, "glow_color": Color(main, 0.42), "room": Vector2(roundf(24.0 * s), roundf(10.0 * s))}
			match state:
				"hover":
					spec["fill"] = main.lightened(0.4)
					spec["fill_to"] = main
					spec["glow"] = 14.0 * s
					spec["glow_color"] = Color(main, 0.6)
				"pressed":
					spec["fill"] = main.darkened(0.2)
					spec["fill_to"] = main.darkened(0.3)
					spec["sink"] = one
					spec.erase("glow")
				"disabled":
					spec["fill"] = Color(main.lerp(v["muted"], 0.7), 0.4)
					spec["fill_to"] = spec["fill"]
					spec["edge"] = Color(main, 0.2)
					spec["edge_to"] = Color(main, 0.2)
					spec.erase("glow")
			return spec
		"quiet":
			var room := Vector2(roundf(14.0 * s), roundf(8.0 * s)) if state != "room" else Vector2(roundf(6.0 * s), roundf(5.0 * s))
			if state == "hover":
				return {"corner": "cut", "radius": roundf(6.0 * s), "corners": cut, "fill": Color(main, 0.14), "room": room}
			if state == "pressed":
				return {"corner": "cut", "radius": roundf(6.0 * s), "corners": cut, "fill": Color(main, 0.26), "room": room, "sink": one}
			return {"empty": true, "room": room}
		"field":
			var spec := {"corner": "cut", "radius": roundf(6.0 * s), "corners": cut, "fill": v["well"], "edge": Color(main, 0.32), "edge_width": one, "room": Vector2(roundf(14.0 * s), roundf(9.0 * s))}
			if state == "focus":
				spec["edge"] = main
				spec["glow"] = 7.0 * s
				spec["glow_color"] = Color(main, 0.35)
			elif state == "disabled":
				spec["edge"] = Color(main, 0.12)
			return spec
		"focus", "ring":
			var spec := {"corner": "cut", "radius": roundf(11.0 * s) if role == "focus" else roundf(7.0 * s), "corners": cut, "edge": Color(1, 1, 1) if state != "accent" else text, "edge_width": two,
				"grow": roundf(3.0 * s), "glow": 6.0 * s, "glow_color": Color(main, 0.5)}
			if state == "tab":
				spec["grow"] = 0.0
				spec["corners"] = [1, 0, 0, 0]
			return spec
		"track":
			return {"corner": "cut", "radius": roundf(5.0 * s), "corners": cut, "fill": Color(0, 0, 0, 0.55), "edge": Color(main, 0.5), "edge_width": one, "room": [0.0, roundf(4.0 * s), 0.0, roundf(4.0 * s)]}
		"fill":
			var color: Color = tint if tint is Color else main
			return {"corner": "cut", "radius": roundf(3.0 * s), "corners": cut, "fill": color.lightened(0.22), "fill_to": color.darkened(0.1), "gloss": Color(1, 1, 1, 0.35), "grow": -(one + 1.0)}
		"slot":
			var spec := {"corner": "cut", "radius": roundf(8.0 * s), "corners": cut, "fill": Color(0, 0.03, 0.06, 0.6), "edge": Color(main, 0.35), "edge_width": one, "room": roundf(6.0 * s)}
			if state == "selected":
				spec["edge"] = main.lightened(0.2)
				spec["edge_width"] = two
				spec["fill"] = Color(main.darkened(0.6), 0.75)
				spec["glow"] = 9.0 * s
				spec["glow_color"] = Color(main, 0.5)
			elif state == "hover":
				spec["edge"] = main
			return spec
		"key":
			return {"corner": "cut", "radius": roundf(5.0 * s), "corners": cut, "fill": main.lightened(0.15), "fill_to": main.darkened(0.1), "lip": two, "lip_color": main.darkened(0.45),
				"room": [roundf(8.0 * s), roundf(2.0 * s), roundf(8.0 * s), roundf(4.0 * s)]}
		"tab":
			var room := Vector2(roundf(16.0 * s), roundf(9.0 * s))
			if state == "selected":
				return {"corner": "cut", "radius": roundf(7.0 * s), "corners": [1, 0, 0, 0], "fill": Color(main, 0.14), "under": main, "under_height": two, "room": room}
			if state == "hover":
				return {"corner": "cut", "radius": roundf(7.0 * s), "corners": [1, 0, 0, 0], "fill": Color(main, 0.07), "room": room}
			return {"empty": true, "room": room}
		"row":
			if state == "selected":
				return {"corner": "cut", "radius": roundf(4.0 * s), "corners": cut, "fill": main, "room": roundf(5.0 * s)}
			return {"corner": "cut", "radius": roundf(4.0 * s), "corners": cut, "fill": Color(main, 0.07 if state == "normal" else 0.14), "room": roundf(5.0 * s)}
		"grab":
			var shades := {"normal": 0.08, "hover": 0.4, "selected": 0.65, "pressed": 1.0}
			return {"corner": "cut", "radius": 0.0, "fill": Color(main, float(shades.get(state, 0.4))), "room": roundf(3.0 * s)}
	return {"empty": true}


static func _sticker(v: Dictionary, role: String, state: String, s: float, tint: Variant) -> Dictionary:
	var text: Color = v["text"]
	var main: Color = v["accent"]
	var ink: Color = v["ink"]
	var r := float(v["radius"]) * s
	var line := maxf(roundf(float(v["edge"]) * s), 2.0)
	var drop := maxf(roundf(float(v["drop"]) * s), 2.0)
	var lip := maxf(roundf(5.0 * s), 3.0)
	match role:
		"panel", "card":
			var spec := {"corner": "round", "radius": r, "fill": v["panel"], "fill_to": v["panel_to"], "edge": ink, "edge_width": line, "drop": Vector2(0, drop), "drop_color": ink,
				"pattern": {"kind": "dots", "color": Color(ink, 0.05), "step": maxi(roundi(18.0 * s), 8)}, "room": roundf(26.0 * s)}
			if role == "card":
				spec["radius"] = roundf(r * 0.82)
				spec["room"] = roundf(20.0 * s)
				if state == "hover":
					spec["fill"] = Color(1, 1, 1)
					spec["fill_to"] = v["panel"]
					spec["drop"] = Vector2(0, drop + roundf(2.0 * s))
				elif state == "selected":
					spec["edge"] = main
					spec["edge_width"] = line + maxf(roundf(1.0 * s), 1.0)
					spec["drop_color"] = main.darkened(0.25)
			if state == "window":
				spec["room"] = [roundf(14.0 * s), roundf(46.0 * s), roundf(14.0 * s), roundf(14.0 * s)]
			return spec
		"plate":
			return {"corner": "round", "radius": roundf(r * 0.72), "fill": v["plate"], "edge": ink, "edge_width": line, "drop": Vector2(0, roundf(drop * 0.6)), "drop_color": ink,
				"room": [roundf(13.0 * s), roundf(6.0 * s), roundf(13.0 * s), roundf(6.0 * s)]}
		"well":
			return {"corner": "round", "radius": roundf(r * 0.55), "fill": v["well"], "edge": Color(ink, 0.3), "edge_width": maxf(roundf(2.0 * s), 2.0), "room": roundf(10.0 * s)}
		"tip":
			return {"corner": "round", "radius": roundf(r * 0.5), "fill": Color(1, 1, 1), "edge": ink, "edge_width": line, "drop": Vector2(0, roundf(drop * 0.5)), "drop_color": ink,
				"room": roundf(7.0 * s) if state == "menu" else [roundf(11.0 * s), roundf(6.0 * s), roundf(11.0 * s), roundf(6.0 * s)]}
		"button", "icon", "accent":
			var face: Color = main if role == "accent" else v["button"]
			var face_to: Color = main.darkened(0.08) if role == "accent" else v["button_to"]
			var side := roundf(11.0 * s) if role == "icon" else roundf(24.0 * s)
			var spec := {"corner": "round", "radius": roundf(r * 0.72), "fill": face.lightened(0.06), "fill_to": face_to, "edge": ink, "edge_width": line, "lip": lip, "lip_color": face_to.darkened(0.26),
				"gloss": Color(1, 1, 1, 0.38), "gloss_height": roundf(6.0 * s), "room": [side, roundf(9.0 * s), side, roundf(9.0 * s) + lip]}
			match state:
				"hover":
					spec["fill"] = face.lightened(0.24)
					spec["fill_to"] = face_to.lightened(0.12)
				"pressed":
					# The key is down: its face sits lower and its side hardly shows.
					spec["lip"] = maxf(roundf(1.0 * s), 1.0)
					spec["push"] = lip - float(spec["lip"])
					spec["fill"] = face_to
					spec["fill_to"] = face_to.darkened(0.06)
					spec["room"] = [side, roundf(9.0 * s) + float(spec["push"]), side, roundf(9.0 * s) + float(spec["lip"])]
					spec.erase("gloss")
				"disabled":
					var grey := face.lerp(Color(0.75, 0.74, 0.78), 0.75)
					spec["fill"] = grey
					spec["fill_to"] = grey
					spec["lip_color"] = grey.darkened(0.18)
					spec["edge"] = Color(ink, 0.45)
					spec.erase("gloss")
			return spec
		"quiet":
			var room := Vector2(roundf(14.0 * s), roundf(8.0 * s)) if state != "room" else Vector2(roundf(6.0 * s), roundf(5.0 * s))
			if state == "hover":
				return {"corner": "round", "radius": roundf(r * 0.6), "fill": Color(ink, 0.09), "room": room}
			if state == "pressed":
				return {"corner": "round", "radius": roundf(r * 0.6), "fill": Color(ink, 0.17), "room": room}
			return {"empty": true, "room": room}
		"field":
			var spec := {"corner": "round", "radius": roundf(r * 0.6), "fill": Color(1, 1, 1), "edge": ink, "edge_width": line, "room": Vector2(roundf(15.0 * s), roundf(9.0 * s))}
			if state == "focus":
				spec["edge"] = main
				spec["drop"] = Vector2(0, roundf(3.0 * s))
				spec["drop_color"] = main.darkened(0.25)
			elif state == "disabled":
				spec["fill"] = Color(1, 1, 1, 0.5)
				spec["edge"] = Color(ink, 0.4)
			return spec
		"focus", "ring":
			var spec := {"corner": "round", "radius": roundf(r * 0.72) + 4.0 * s if role == "focus" else roundf(r * 0.5), "edge": main if state != "accent" else Color(1, 1, 1), "edge_width": line,
				"grow": roundf(4.0 * s)}
			if state == "tab":
				spec["grow"] = 0.0
				spec["corners"] = [1, 1, 0, 0]
			return spec
		"track":
			return {"corner": "round", "pill": true, "fill": Color(ink.lightened(0.12), 0.95), "edge": ink, "edge_width": line, "room": [0.0, roundf(5.0 * s), 0.0, roundf(5.0 * s)]}
		"fill":
			var color: Color = tint if tint is Color else main
			return {"corner": "round", "pill": true, "fill": color.lightened(0.14), "fill_to": color.darkened(0.04), "gloss": Color(1, 1, 1, 0.42), "grow": -line}
		"slot":
			var spec := {"corner": "round", "radius": roundf(r * 0.64), "fill": Color(1, 1, 1, 0.96), "fill_to": v["panel_to"], "edge": ink, "edge_width": line, "drop": Vector2(0, roundf(drop * 0.6)),
				"drop_color": ink, "room": roundf(7.0 * s)}
			if state == "selected":
				spec["edge"] = main
				spec["edge_width"] = line + maxf(roundf(1.0 * s), 1.0)
				spec["fill"] = Color(1, 1, 1)
				spec["fill_to"] = main.lerp(Color(1, 1, 1), 0.72)
				spec["drop_color"] = main.darkened(0.3)
			elif state == "hover":
				spec["fill_to"] = Color(1, 1, 1)
			return spec
		"key":
			return {"corner": "round", "radius": roundf(8.0 * s), "fill": Color(1, 1, 1), "fill_to": Color(0.96, 0.95, 0.97), "edge": ink, "edge_width": maxf(roundf(2.0 * s), 2.0), "lip": maxf(roundf(3.0 * s), 2.0),
				"lip_color": Color(0.8, 0.79, 0.86), "room": [roundf(9.0 * s), roundf(2.0 * s), roundf(9.0 * s), roundf(5.0 * s)]}
		"tab":
			var room := Vector2(roundf(18.0 * s), roundf(9.0 * s))
			if state == "selected":
				return {"corner": "round", "radius": roundf(r * 0.55), "fill": main, "edge": ink, "edge_width": line, "room": room}
			if state == "hover":
				return {"corner": "round", "radius": roundf(r * 0.55), "fill": Color(ink, 0.09), "room": room}
			return {"empty": true, "room": room}
		"row":
			if state == "selected":
				return {"corner": "round", "radius": roundf(r * 0.4), "fill": main, "room": roundf(5.0 * s)}
			return {"corner": "round", "radius": roundf(r * 0.4), "fill": Color(ink, 0.05 if state == "normal" else 0.09), "room": roundf(5.0 * s)}
		"grab":
			var shades := {"normal": 0.08, "hover": 0.4, "selected": 0.6, "pressed": 1.0}
			return {"corner": "round", "pill": true, "fill": main if state == "pressed" else Color(ink, float(shades.get(state, 0.4))), "room": roundf(4.0 * s)}
	return {"empty": true}


static func _pixel(v: Dictionary, role: String, state: String, s: float, tint: Variant) -> Dictionary:
	var text: Color = v["text"]
	var main: Color = v["accent"]
	var ink: Color = v["ink"]
	var u := float(unit(s))
	var face: Color = v["button"]
	match role:
		"panel", "card":
			var spec := {"fill": v["panel"], "outline": ink, "rim": v["panel_edge"], "drop": 2, "drop_color": Color(0, 0, 0, 0.5), "room": u * 9.0,
				"pattern": {"kind": "specks", "color": (v["panel"] as Color).lightened(0.1), "step": int(u) * 4, "block": int(u)}}
			if role == "card":
				spec["rim"] = Color(v["panel_edge"], 1.0).darkened(0.35)
				spec["drop"] = 1
				spec["room"] = u * 7.0
				if state == "hover":
					spec["rim"] = v["panel_edge"]
					spec["fill"] = (v["panel"] as Color).lightened(0.08)
				elif state == "selected":
					spec["rim"] = main
			if state == "window":
				spec["room"] = [u * 6.0, u * 22.0, u * 6.0, u * 6.0]
			return spec
		"plate":
			return {"fill": v["plate"], "outline": ink, "light": (v["panel"] as Color).lightened(0.22), "dark": (v["panel"] as Color).darkened(0.35), "room": [u * 5.0, u * 3.0, u * 5.0, u * 3.0]}
		"well":
			return {"fill": v["well"], "light": (v["panel"] as Color).lightened(0.2), "dark": (v["well"] as Color).darkened(0.4), "sunken": true, "room": u * 4.0}
		"tip":
			return {"fill": v["panel"], "outline": ink, "rim": Color(v["panel_edge"], 1.0).darkened(0.3), "drop": 1, "drop_color": Color(0, 0, 0, 0.5),
				"room": u * 3.0 if state == "menu" else [u * 5.0, u * 3.0, u * 5.0, u * 3.0]}
		"button", "icon", "accent":
			if role == "accent":
				face = main
			var side := u * 5.0 if role == "icon" else u * 10.0
			var spec := {"fill": face, "outline": ink, "light": face.lightened(0.34), "dark": face.darkened(0.42), "room": [side, u * 4.0, side, u * 4.0]}
			match state:
				"hover":
					spec["fill"] = face.lightened(0.14)
					spec["light"] = face.lightened(0.5)
				"pressed":
					spec["sunken"] = true
					spec["fill"] = face.darkened(0.14)
					spec["sink"] = u
				"disabled":
					var grey := face.lerp(Color(0.3, 0.3, 0.36), 0.75)
					spec["fill"] = grey
					spec["light"] = grey.lightened(0.14)
					spec["dark"] = grey.darkened(0.2)
			return spec
		"quiet":
			var room: Variant = [u * 6.0, u * 3.0, u * 6.0, u * 3.0] if state != "room" else [u * 3.0, u * 2.0, u * 3.0, u * 2.0]
			if state == "hover":
				return {"fill": Color(text, 0.14), "room": room}
			if state == "pressed":
				return {"fill": Color(text, 0.26), "room": room}
			return {"empty": true, "room": room}
		"field":
			var spec := {"fill": v["well"], "outline": ink, "rim": Color(text, 1.0).darkened(0.5), "room": [u * 6.0, u * 4.0, u * 6.0, u * 4.0]}
			if state == "focus":
				spec["rim"] = main
			elif state == "disabled":
				spec["rim"] = Color(text, 1.0).darkened(0.72)
			return spec
		"focus", "ring":
			return {"outline": main if state != "accent" else Color(1, 1, 1), "grow": 0 if state == "tab" else 1}
		"track":
			return {"fill": v["well"], "outline": ink, "rim": Color(v["panel_edge"], 1.0).darkened(0.25), "room": [0.0, u * 3.0, 0.0, u * 3.0]}
		"fill":
			var color: Color = tint if tint is Color else main
			return {"fill": color, "light": color.lightened(0.38), "dark": color.darkened(0.32), "grow": -2}
		"slot":
			var spec := {"fill": v["well"], "outline": ink, "light": (v["panel"] as Color).lightened(0.25), "dark": (v["well"] as Color).darkened(0.5), "sunken": true, "room": u * 4.0}
			if state == "selected":
				spec["outline"] = main
				spec["fill"] = (v["well"] as Color).lightened(0.12)
			elif state == "hover":
				spec["outline"] = Color(text, 1.0)
			return spec
		"key":
			return {"fill": text, "outline": ink, "light": Color(1, 1, 1), "dark": text.darkened(0.4), "room": [u * 4.0, u * 2.0, u * 4.0, u * 2.0]}
		"tab":
			var room: Variant = [u * 7.0, u * 4.0, u * 7.0, u * 4.0]
			if state == "selected":
				return {"fill": face, "outline": ink, "light": face.lightened(0.34), "dark": face.darkened(0.42), "under": main, "room": room}
			if state == "hover":
				return {"fill": Color(text, 0.12), "room": room}
			return {"empty": true, "room": room}
		"row":
			return {"fill": main if state == "selected" else Color(text, 0.08 if state == "normal" else 0.14), "room": u * 2.0}
		"grab":
			var shades := {"normal": 0.1, "hover": 0.45, "selected": 0.7, "pressed": 1.0}
			return {"fill": main if state == "pressed" else Color(text, float(shades.get(state, 0.45))), "room": u * 2.0}
	return {"empty": true}


# The small pictures of a look: check boxes, switches, a slider's knob, and arrows.


## A check box or, with `round`, a radio button, 22 pixels at a scale of 1.
static func _check(v: Dictionary, s: float, checked: bool, disabled: bool, round: bool) -> ImageTexture:
	var side := roundi(22.0 * s)
	var main: Color = v["accent"]
	var text: Color = v["text"]
	var frame: String = v["frame"]
	var heavy := frame == "sticker"
	var rim: Color = v["ink"] if heavy or frame == "pixel" else (main if checked else Color(text, 0.5))
	var width := 2.5 if heavy else (2.0 if frame == "pixel" else 1.5)
	var inside: Color = (main if checked else (Color(1, 1, 1) if heavy else v["well"]))
	var shape := ""
	if round:
		shape = "<circle cx='11' cy='11' r='%s' %s %s stroke-width='%s'/>" % [Frames._n(10.0 - width * 0.5), Frames.paint("fill", Color(1, 1, 1) if heavy else v["well"]), Frames.paint("stroke", rim), Frames._n(width)]
		if checked:
			shape += "<circle cx='11' cy='11' r='4.6' %s/>" % Frames.paint("fill", main)
	else:
		var half := width * 0.5 + 0.5
		var corner := "cut" if frame in ["tech", "ornate"] else "round"
		var bend := {"soft": 6.0, "sticker": 7.0, "tech": 5.0, "ornate": 3.0, "pixel": 0.0}
		var shares := [1, 0, 1, 0] if frame == "tech" else [1, 1, 1, 1]
		var path := Frames.outline(Rect2(half, half, 22.0 - half * 2.0, 22.0 - half * 2.0), [bend[frame] * shares[0], bend[frame] * shares[1], bend[frame] * shares[2], bend[frame] * shares[3]], corner)
		shape = "<path d='%s' %s %s stroke-width='%s'/>" % [path, Frames.paint("fill", inside), Frames.paint("stroke", rim), Frames._n(width)]
		if checked:
			shape += "<path d='M6.3 11.5l3.2 3.2 6.3-7' fill='none' %s stroke-width='2.6' stroke-linecap='%s' stroke-linejoin='%s'/>" % [
				Frames.paint("stroke", v["on_accent"]), "square" if frame == "pixel" else "round", "miter" if frame == "pixel" else "round"]
	if disabled:
		shape = "<g opacity='0.4'>%s</g>" % shape
	return Frames.picture(shape, side, side, 22.0, 22.0, unit(s) if frame == "pixel" else 0)


## A switch, off or on: 40 by 22 pixels at a scale of 1.
static func _switch(v: Dictionary, s: float, on_now: bool, disabled: bool) -> ImageTexture:
	var high := roundi(22.0 * s)
	var wide := roundi(40.0 * s)
	var main: Color = v["accent"]
	var text: Color = v["text"]
	var frame: String = v["frame"]
	var square := frame in ["tech", "pixel"]
	var track: Color = main if on_now else Color(text, 0.24)
	var knob_at := 29.0 if on_now else 11.0
	var knob: Color = v["on_accent"] if on_now else (text if text.get_luminance() > 0.5 else Color(1, 1, 1))
	var shape := ""
	if frame == "sticker":
		shape = "<rect x='1.5' y='2.5' width='37' height='17' rx='8.5' %s %s stroke-width='2.5'/>" % [Frames.paint("fill", main if on_now else Color(text, 0.16)), Frames.paint("stroke", v["ink"])]
		shape += "<circle cx='%s' cy='11' r='5' %s %s stroke-width='2'/>" % [Frames._n(knob_at), Frames.paint("fill", Color(1, 1, 1)), Frames.paint("stroke", v["ink"])]
	elif frame == "ornate":
		shape = "<rect x='1' y='3' width='38' height='16' rx='3' %s %s stroke-width='1.2'/>" % [Frames.paint("fill", main.darkened(0.45) if on_now else Color(0, 0, 0, 0.55)), Frames.paint("stroke", Color(v["panel_edge"], 0.9))]
		shape += "<path d='M%s 5.5l5.5 5.5-5.5 5.5-5.5-5.5z' %s %s stroke-width='1'/>" % [Frames._n(knob_at), Frames.paint("fill", main.lightened(0.25) if on_now else Color(v["muted"], 1.0)), Frames.paint("stroke", v["ink"])]
	elif square:
		shape = "<rect x='1' y='3' width='38' height='16' %s %s stroke-width='%s'/>" % [Frames.paint("fill", Color(main, 0.3) if on_now else Color(0, 0, 0, 0.45)), Frames.paint("stroke", main if on_now else Color(text, 0.4)), "2" if frame == "pixel" else "1.2"]
		shape += "<rect x='%s' y='6' width='12' height='10' %s/>" % [Frames._n(knob_at - 6.0), Frames.paint("fill", main if on_now else Color(text, 0.6))]
	else:
		shape = "<rect x='1' y='2' width='38' height='18' rx='9' %s/>" % Frames.paint("fill", track)
		shape += "<circle cx='%s' cy='12' r='6.5' fill='#000000' fill-opacity='0.22'/><circle cx='%s' cy='11' r='6.5' %s/>" % [Frames._n(knob_at), Frames._n(knob_at), Frames.paint("fill", knob)]
	if disabled:
		shape = "<g opacity='0.4'>%s</g>" % shape
	return Frames.picture(shape, wide, high, 40.0, 22.0, unit(s) if frame == "pixel" else 0)


## A slider's knob, 20 pixels at a scale of 1 with 5 of room round it, where focus or the pointer lights a halo.
static func _knob(v: Dictionary, s: float, lit: bool) -> ImageTexture:
	var side := roundi(30.0 * s)
	var main: Color = v["accent"]
	var text: Color = v["text"]
	var frame: String = v["frame"]
	var fill: Color = text if text.get_luminance() > 0.5 else Color(1, 1, 1)
	var shape := ""
	if lit and frame != "pixel":
		shape += "<circle cx='15' cy='15' r='14' %s/>" % Frames.paint("fill", Color(main, 0.32))
	match frame:
		"sticker":
			shape += "<circle cx='15' cy='16.5' r='8.5' %s/><circle cx='15' cy='14.5' r='8' %s %s stroke-width='2.5'/>" % [Frames.paint("fill", v["ink"]), Frames.paint("fill", main if lit else Color(1, 1, 1)), Frames.paint("stroke", v["ink"])]
		"ornate":
			shape += "<path d='M15 5l10 10-10 10-10-10z' %s %s stroke-width='1.4'/><path d='M15 9.5l5.5 5.5-5.5 5.5-5.5-5.5z' %s/>" % [Frames.paint("fill", main.lightened(0.3) if lit else Color(v["panel_edge"], 1.0)), Frames.paint("stroke", v["ink"]), Frames.paint("fill", Color(v["ink"], 0.45))]
		"tech":
			shape += "<path d='M9 6h9l4 4v14h-9l-4-4z' %s %s stroke-width='1.4'/>" % [Frames.paint("fill", main if lit else Color(main.darkened(0.55), 1.0)), Frames.paint("stroke", main.lightened(0.3))]
		"pixel":
			shape += "<rect x='7' y='5' width='16' height='20' %s/><rect x='9' y='7' width='12' height='16' %s/>" % [Frames.paint("fill", v["ink"]), Frames.paint("fill", main if lit else fill)]
		_:
			shape += "<circle cx='15' cy='16.2' r='9' fill='#000000' fill-opacity='0.28'/><circle cx='15' cy='15' r='8.5' %s %s stroke-width='1'/>" % [Frames.paint("fill", fill), Frames.paint("stroke", Color(0, 0, 0, 0.18))]
			if text.get_luminance() <= 0.5:
				shape += "<circle cx='15' cy='15' r='3.2' %s/>" % Frames.paint("fill", main)
	return Frames.picture(shape, side, side, 30.0, 30.0, unit(s) if frame == "pixel" else 0)


## An arrow 16 pixels at a scale of 1: "down", "right", "updown", or a "cross".
static func _arrow(v: Dictionary, s: float, kind: String, color: Color) -> ImageTexture:
	var side := roundi(16.0 * s)
	var frame: String = v["frame"]
	var paths := {"down": "M4 6l4 4 4-4", "right": "M6 4l4 4-4 4", "updown": "M4.5 6.5L8 3.5l3.5 3M4.5 9.5L8 12.5l3.5-3", "cross": "M4.5 4.5l7 7M11.5 4.5l-7 7"}
	var width := 2.4 if frame in ["sticker", "pixel"] else 1.8
	var shape := "<path d='%s' fill='none' %s stroke-width='%s' stroke-linecap='%s' stroke-linejoin='%s'/>" % [paths[kind], Frames.paint("stroke", color), Frames._n(width), "square" if frame == "pixel" else "round", "miter" if frame == "pixel" else "round"]
	return Frames.picture(shape, side, side, 16.0, 16.0, unit(s) if frame == "pixel" else 0)

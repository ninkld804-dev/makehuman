# SPDX-License-Identifier: CC0-1.0
# The game's interface from one autoload, `WasdUi`: a look for every control in the game, with its own typefaces,
# icons, and frames; the places of a HUD and the pieces that stand in them; messages, numbers, and prompts over the
# game; whole screens for a title, a pause, and a result; dialogs and dialogue; and a check of what is on screen.
# Frames and icons are drawn in code and sized to the window; the typefaces are the font files in fonts/.
class_name WasdUiKit
extends CanvasLayer

## The look, the accent, a font, or the scale changed: widgets draw themselves again.
signal look_changed
## Something happened that a game may give a sound: "hover" and "press" for a button, "open" and "close" for a menu,
## "toast", "banner", and "type" for the letters of dialogue as they appear.
signal cue(kind: String)
## The player changed a setting on the settings panel: its id and its new value.
signal setting_changed(id: String, value: Variant)
## The player chose an item of the pause screen that `pause_on()` shows: its id.
signal pause_chosen(id: String)
## The player answered what `say()` asked, or read on: the answer's index, or -1.
signal said(index: int)

const Frames := preload("res://addons/wasd_ui/ui_skin.gd")
const Fonts := preload("res://addons/wasd_ui/ui_fonts.gd")
const Icons := preload("res://addons/wasd_ui/ui_icons.gd")
const Places := preload("res://addons/wasd_ui/ui_layout.gd")
const Stage := preload("res://addons/wasd_ui/ui_stage.gd")
const Audit := preload("res://addons/wasd_ui/ui_audit.gd")
const Sounds := preload("res://addons/wasd_ui/ui_sounds.gd")
const VIGNETTE := "
shader_type canvas_item;
uniform vec4 tone : source_color = vec4(0.8, 0.05, 0.05, 1.0);
uniform float strength = 0.0;

void fragment() {
	vec2 from_middle = (UV - 0.5) * 2.0;
	float edge = smoothstep(0.45, 1.25, length(from_middle * vec2(0.9, 1.0)));
	COLOR = vec4(tone.rgb, edge * strength);
}
"
## The sides of a control, in the order in which a menu's anchors and offsets are kept and put back.
const SIDES: Array[Side] = [SIDE_LEFT, SIDE_TOP, SIDE_RIGHT, SIDE_BOTTOM]
## Where the settings panel keeps what the player set.
const SAVED := "user://wasd_ui.cfg"
## The most icons that are drawn again when the look changes.
const ICONS_KEPT := 400

## The look by name: one of WasdUiLooks.names(), on every control of the game. Empty gives Godot's own back.
var look := "clean": set = _set_look
## A color of the game's own for buttons that matter, bars, focus, and selection; null keeps the look's.
var accent: Variant = null: set = _set_accent
## A font of the game's own for all text; null keeps the look's typefaces.
var font: Font = null: set = _set_font
## A font of the game's own for titles and headers only; null keeps the look's, or `font` if that is set.
var display_font: Font = null: set = _set_display_font
## What text and widgets are multiplied by. 0 works it out: 1 where the project stretches its window, and
## otherwise the window's height over 720, in steps of 0.05.
var scale_by := 0.0: set = _set_scale_by
## Whether things move as they come and change: menus grow into place, numbers count, buttons answer the pointer.
var motion := true
## Whether, in a debug build, what `audit()` calls a problem is reported as an error, once each: text and buttons
## that the screen cuts off or that lie over one another, buttons of one row or grid that differ in width, long words
## set larger than their row, words against their panel's edge, and a menu that needs more room than the screen has.
## `audit()` reports them whenever it is called.
var checks := true
## Whether WasdUi plays small sounds of its own for what `cue` tells of: a tick, a click, two notes as a menu opens.
## They are made in code, in a voice that fits the look, and go to the audio bus "UI" if the game has one.
var sounds := false
## How loud those sounds, and the ones that `sound()` sets, are: from 0 to 1.
var sound_volume := 0.5

var _root := Control.new()
var _hud: Places = Places.new()
var _toasts := Places.Column.new()
var _prompt := PanelContainer.new()
var _prompt_key := Label.new()
var _prompt_icon := TextureRect.new()
var _prompt_text := Label.new()
var _prompt_fade: Tween
var _plates := Control.new()
var _pops := Control.new()
var _banners := Control.new()
var _banner_glide: Tween
var _hurt := ColorRect.new()
var _hurt_fade: Tween
var _cover := ColorRect.new()
var _cover_fade: Tween
var _dim := ColorRect.new()
var _stage: Stage = Stage.new()
var _scale := 1.0
var _values := {}
var _fonts := {}
## What the look on the game was last built from.
var _built := []
## Godot's own default theme as it was, to give back when the look is taken off.
var _godot_theme: Theme
## The icons handed out, by what they were asked as: each a texture, the icon's name, its color, its size, and
## whether it is shaded and filled. They are drawn again when the look or the scale changes.
var _icons: Dictionary[String, Array] = {}
var _missed := {}
## The instance ids of the buttons that `button()` made, which `_dress()` gives the look's case and icon colors again.
var _made_buttons: Array[int] = []
## What follows a node of the game: each a control's instance id, the node's, and how far over it the control stands.
var _follows: Array[Array] = []
## The parts of the HUD, by instance id, that were placed and are not yet tied to the scene they go with.
var _placed: Array[int] = []
## The parts of the HUD that wait out of the tree for the scene they are tied to, which the game took out of the tree,
## by the scene's instance id, in the order they were taken out: each the instance ids of the part and of the node it
## stood in, its place among that node's children, "hints" or "feed" for those, and the pairs that the hints show.
var _away: Dictionary[int, Array] = {}
## Whether a call that ties them waits for the end of the frame.
var _tie_queued := false
var _hints: HFlowContainer
var _hint_pairs: Array = []
var _feed: VBoxContainer
var _settings: WasdPanel
## The game's own rows of the settings panel, as they were given last.
var _settings_rows: Array = []
var _config := ConfigFile.new()
## The sounds of the game's own that `sound()` set, by what they are for: null for one that is silent.
var _own_sounds: Dictionary[String, AudioStream] = {}
var _voices: Array[AudioStreamPlayer] = []
var _voice := 0
var _pause_action := ""
var _pause_options := {}
## The instance id of the pause screen that `pause_on()` showed last.
var _pause_shown := 0
var _say_box: PanelContainer
var _say_speaker: Label
var _say_words: Label
var _say_portrait: TextureRect
var _say_answers: VBoxContainer
var _say_more: Control
var _say_turn := 0
var _say_typing := false
var _say_waiting := false
var _say_shown := 0.0
var _say_choices: Array = []
## The findings of the last check, by their keys, and the keys already reported.
var _found_before := {}
var _told := {}
## The instance id of the control that had the focus before each open menu took it, by the menu's instance id.
var _focus_before := {}
## Where each open menu came from, by the menu's instance id: the instance id of the parent it had (0 for none), its
## place among that parent's children, whether it showed, its layout (anchors and offsets in the order of `SIDES`,
## rotation, scale, pivot), and which of its nodes the scene owned; and the nodes whose leaving the tree closes it,
## each with the Callable connected to its `tree_exited`.
var _homes := {}
## The tween that brings each open menu in, by the menu's instance id.
var _arriving: Dictionary[int, Tween] = {}
## How dark the game is behind each open menu, by the menu's instance id.
var _dims: Dictionary[int, float] = {}
## Whether each open menu under the uppermost took the focus before WasdUi kept it from that, by its instance id.
var _focus_rules: Dictionary[int, Control.FocusBehaviorRecursive] = {}
## The control that takes the focus first in a menu that WasdUi fills itself, by the menu's instance id.
var _focus_wanted: Dictionary[int, int] = {}
## Whether the places of the HUD and the prompt are faded out under a menu that dims the game, and the Tween that fades
## them.
var _hud_hidden := false
var _hud_fade: Tween
## Whether menus show a mouse pointer that the game had hidden or captured, until it goes back after the last one
## closes; the mode the game had; and the mode that shows the pointer.
var _pointer_shown := false
var _pointer_before := Input.MOUSE_MODE_VISIBLE
var _pointer_while := Input.MOUSE_MODE_VISIBLE


func _init() -> void:
	layer = 100
	process_mode = Node.PROCESS_MODE_ALWAYS
	_root.set_anchors_preset(Control.PRESET_FULL_RECT)
	_root.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(_root)
	var vignette := Shader.new()
	vignette.code = VIGNETTE
	var hurt_material := ShaderMaterial.new()
	hurt_material.shader = vignette
	_hurt.material = hurt_material
	for sheet: Control in [_hurt, _cover, _plates, _pops, _hud]:
		sheet.set_anchors_preset(Control.PRESET_FULL_RECT)
		sheet.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_hurt.visible = false
	_cover.visible = false
	_root.add_child(_hurt)
	_root.add_child(_plates)
	_root.add_child(_pops)
	_root.add_child(_hud)
	# Messages come in under the top's middle, and the prompt stands over the bottom's. Messages are drawn over the
	# menus as well, so that no menu dims one or hides part of it, and under the cover.
	_toasts.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_toasts.z_index = 1
	_hud.add_child(_toasts)
	_hud.under_top = _toasts
	_prompt.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_prompt.theme_type_variation = &"HudPanel"
	_prompt.visible = false
	var row := HBoxContainer.new()
	row.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_prompt_key.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_prompt_key.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	row.add_child(_prompt_key)
	_prompt_icon.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	_prompt_icon.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	_prompt_icon.visible = false
	row.add_child(_prompt_icon)
	_prompt_text.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	row.add_child(_prompt_text)
	_prompt.add_child(row)
	_hud.add_child(_prompt)
	_hud.over_bottom = _prompt
	# A banner stands under the messages, over the rest of the HUD.
	_banners.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_hud.add_child(_banners)
	_hud.across = _banners
	_hud.across_moved.connect(_glide_banner)
	# Menus stand over a dimmed game and over the HUD, and no click on them, even between their buttons, reaches the
	# game. The shade that dims stands under the uppermost menu, so that it dims the menus beneath as well.
	_dim.mouse_filter = Control.MOUSE_FILTER_STOP
	_stage.shade = _dim
	_stage.add_child(_dim)
	_stage.set_anchors_preset(Control.PRESET_FULL_RECT)
	_stage.visible = false
	_stage.left.connect(_menu_left)
	_root.add_child(_stage)
	_cover.z_index = 2
	_root.add_child(_cover)
	# What the player set in earlier runs, which `setting()` reads also before WasdUi is ready.
	_config.load(SAVED)


func _ready() -> void:
	get_tree().root.size_changed.connect(_apply)
	get_tree().node_added.connect(_on_node_added)
	# The buttons that came into the tree before WasdUi was ready: those of the first scene, and of autoloads.
	for found: Node in get_tree().root.find_children("*", "BaseButton", true, false):
		_on_node_added(found)
	cue.connect(_play)
	_apply()
	_put_volumes_back()
	if OS.is_debug_build():
		var clock := Timer.new()
		clock.wait_time = 1.5
		clock.timeout.connect(_check)
		add_child(clock)
		clock.start()


## The WasdUi autoload of the game: of the tree that a node is in, or, for a node that is in none yet, of the game
## that runs, so that a panel can be filled before it is shown. Null if the game has none.
static func of(node: Node) -> WasdUiKit:
	if node != null and node.is_inside_tree():
		return node.get_node_or_null(^"/root/WasdUi") as WasdUiKit
	var tree := Engine.get_main_loop() as SceneTree
	return tree.root.get_node_or_null(^"WasdUi") as WasdUiKit if tree != null else null


## The names of the looks.
func names() -> PackedStringArray:
	return WasdUiLooks.names()


## The colors and numbers of the look that is on, with the game's accent: for widgets of the game's own that
## should match.
func values() -> Dictionary:
	return _values.duplicate() if not _values.is_empty() else WasdUiLooks.values(look, accent)


## What text and widgets are multiplied by now.
func get_ui_scale() -> float:
	return _scale


## A color of the look by its name: "accent", "text", "muted", "good" (green), "warn" (amber), "bad" (red), "info"
## (blue), "panel", or "ink". A Color comes back as it is.
func color(name: Variant) -> Color:
	if name is Color:
		return name
	var v := _look_values()
	if v.has(str(name)) and v[str(name)] is Color:
		return v[str(name)]
	push_warning("WasdUi: no color named %s; there are accent, text, muted, good, warn, bad, info, panel, and ink." % name)
	return v["text"]


## An icon by its name, as a texture: `WasdUi.icon("heart")`, `WasdUi.icon("coins", Color.GOLD, 32)`. Words of games
## find one too: "health", "gold", "settings". `tint` is a Color or the name of one of the look's; null takes the
## look's text color. `size` is in pixels at a scale of 1. `shaded` puts a dark line under the icon's own, for one
## that stands over the game itself, and `filled` fills its shapes. The texture follows the look and the scale as they
## change. `icons()` lists the names; one that is not there gives null and a warning that names the nearest.
func icon(name: String, tint: Variant = null, size := 24.0, shaded := false, filled := false) -> Texture2D:
	var found := Icons.find(name)
	if found == "":
		if not _missed.has(name):
			_missed[name] = true
			var near := Icons.near(name)
			push_warning("WasdUi: no icon named \"%s\".%s WasdUi.icons() lists them all." % [name, (" Near it: %s." % ", ".join(near)) if not near.is_empty() else ""])
		return null
	var key := "%s|%s|%s|%s|%s" % [found, tint, size, shaded, filled]
	if _icons.has(key):
		return _icons[key][0]
	if _icons.size() >= ICONS_KEPT:
		_icons.clear()
	var entry := [ImageTexture.new(), found, tint, size, shaded, filled]
	_icons[key] = entry
	_paint_icon(entry)
	return entry[0]


## The names of all icons, in the order of the alphabet.
func icons() -> PackedStringArray:
	return Icons.names()


## The frame of one part of the look as a StyleBox, for a control of the game's own: `role` is "panel", "card",
## "plate", "well", "tip", "button", "accent", "quiet", "field", "track", "fill", "slot", "key", "tab", or "row";
## `state` is "normal", "hover", "pressed", "disabled", or "selected"; `tint` is the color of a "fill".
func style(role: String, state := "normal", tint: Variant = null, more := {}) -> StyleBox:
	return WasdUiLooks.style(_look_values(), role, state, _scale, tint, more)


## A typeface of the look: "text", "strong" (buttons), "caption", "number" (digits all as wide as one another), "hud"
## (words over the game), "pop" (numbers that rise from a hit), "small", "medium", "large", or "display".
func face(kind := "text") -> Font:
	return _fonts.get(kind, _fonts.get("text", ThemeDB.fallback_font))


## A text size of the look in pixels, at the scale that is on: "body", "button", "caption", "small", "medium",
## "large", "display", "hud", or "number".
func size_of(kind := "body") -> int:
	return WasdUiLooks.size(_look_values(), kind, _scale)


## The text size nearest under a height in pixels that the look's typeface draws well: any size for most, and a
## multiple of its grid for a face made of pixels.
func fit_size(pixels: float) -> int:
	var grid := int(_look_values().get("grid", 0))
	if grid > 0:
		return maxi(int(pixels / grid), 1) * grid
	return maxi(roundi(pixels), 6)


## Words as the look writes its titles and buttons: in capitals for a look that sets them so.
func cased(text: String) -> String:
	return text.to_upper() if _look_values().get("upper", false) else text


## A button of the look with an icon in the color of its words: `kind` is "accent" for the one that matters, "quiet"
## for one that is only its words, "icon" for a square one, or empty. It takes the case and the icon colors of each
## look that is set later; words, a `theme_type_variation`, or an icon that the game gives it stay as the game set them.
func button(text: String, icon_name := "", kind := "") -> Button:
	var made := Button.new()
	made.set_meta(&"wasd_button", [text, icon_name, kind])
	_dress(made)
	_made_buttons.append(made.get_instance_id())
	return made


## Puts a control of any kind into a place of the HUD: `where` is "top_left", "top", "top_right", "left", "center",
## "right", "bottom_left", "bottom", or "bottom_right", a Corner, or a container that `row()` gave. Controls in one
## place stack, and the places keep clear of one another. A plain Label becomes a "HudLabel": white with a dark
## outline, which reads over the game whatever the look. A crosshair stands in the middle of the screen wherever it
## is placed, and whatever else stands in the middle. Slots whose `process_mode` is left as it was made stop while the
## game is paused, as the game does. A control of a scene that places itself in its own `_ready()` moves once its
## parent is ready.
## What is placed goes with the scene that is current then, or with the next one when the game changes its scene in
## that frame: it is freed when the game changes to another scene or loads that one again, so a scene builds its HUD in
## `_ready()` and never has two. A scene that the game takes out of the tree and adds again, as a level kept in memory,
## takes its parts out of their places and back with it, and they are freed once it is. What a game's autoload places
## as the game starts, before a node of the first scene is ready, stays for the whole game, and so does a control with
## the meta "wasd_kept".
func place(control: Control, where: Variant = CORNER_TOP_LEFT) -> void:
	if _wait_for_parent(control, place.bind(control, where)):
		return
	if control.get_parent() != null:
		control.get_parent().remove_child(control)
	_note_placed(control)
	if control is Label and (control as Label).theme_type_variation == &"":
		(control as Label).theme_type_variation = &"HudLabel"
	if control is WasdPanel:
		(control as WasdPanel).compact = true
	if control is WasdSlots and control.process_mode == Node.PROCESS_MODE_INHERIT:
		# A hotbar is part of the game in play, under WasdUi that runs always: while the game is paused, its cooldowns
		# wait and its keys pick nothing.
		control.process_mode = Node.PROCESS_MODE_PAUSABLE
	if control is WasdCrosshair:
		# On a sheet of its own, which it covers, so that its middle is the screen's.
		_plates.add_child(control)
		control.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
		return
	# The size flags that a placing set, or none, are those of the new place; flags that the game set stay.
	var given: Array = control.get_meta(&"wasd_flags", [Control.SIZE_FILL, Control.SIZE_FILL])
	var ours: bool = control.size_flags_horizontal == given[0] and control.size_flags_vertical == given[1]
	if ours:
		control.size_flags_horizontal = Control.SIZE_FILL
		control.size_flags_vertical = Control.SIZE_FILL
	if where is Container:
		(where as Container).add_child(control)
		control.remove_meta(&"wasd_flags")
		return
	var name := _place_name(where)
	if ours:
		# Against the screen's edge, at the size the control needs.
		if name == "top" or name == "bottom":
			control.size_flags_vertical = Control.SIZE_SHRINK_BEGIN if name == "top" else Control.SIZE_SHRINK_END
		else:
			control.size_flags_horizontal = Places.flags(name)
		control.set_meta(&"wasd_flags", [control.size_flags_horizontal, control.size_flags_vertical])
	_hud.stacks[name].add_child(control)


## A row in a place of the HUD, for things that stand side by side there: `var row := WasdUi.row("top_right")`, then
## `WasdUi.place(control, row)`.
func row(where: Variant = "top_right") -> HBoxContainer:
	var made := HBoxContainer.new()
	made.mouse_filter = Control.MOUSE_FILTER_IGNORE
	made.add_theme_constant_override(&"separation", roundi(8.0 * _scale))
	place(made, where)
	return made


## A bar in a place of the HUD, with a word before it: `var health := WasdUi.bar("HP", Color.RED)`, then
## `health.value = 60`. `health.icon = "heart"` puts an icon before it. Bars in one place stack.
func bar(label := "", fill := Color(0.86, 0.2, 0.22), where: Variant = CORNER_TOP_LEFT) -> WasdBar:
	var made := WasdBar.new()
	made.label = label
	made.color = fill
	place(made, where)
	return made


## A number with its icon in a place of the HUD: `var coins := WasdUi.stat("coins", 0)`, then `coins.value = 120`,
## which counts up. A String shows as it is: `WasdUi.stat("timer", "02:41", "top")`.
func stat(icon_name: String, value: Variant = 0, where: Variant = "top_right", caption := "") -> WasdStat:
	var made := WasdStat.new()
	made.icon = icon_name
	made.value = value
	made.caption = caption
	place(made, where)
	return made


## A row of slots in a place of the HUD, for items, weapons, or abilities: `var hotbar := WasdUi.slots(5)`, then
## `hotbar.set_slot(0, "sword")`, `hotbar.selected = 0`, `hotbar.cooldown(1, 4.0)`.
func slots(count := 5, where: Variant = "bottom") -> WasdSlots:
	var made := WasdSlots.new()
	made.count = count
	place(made, where)
	return made


## A panel with a title, filled a line at a time. With `where` it stands in that place of the HUD, small and quiet:
## `var goals := WasdUi.panel("Objectives", "top_right")`, then `goals.check("key", "Find the key")`. Without, it is
## a menu to fill and show: `var menu := WasdUi.panel("Shop")`, `menu.button("buy", "Buy")`, `WasdUi.open(menu)`.
func panel(title := "", where: Variant = null) -> WasdPanel:
	var made := WasdPanel.new()
	made.title = title
	if where != null:
		place(made, where)
	return made


## A crosshair in the middle of the screen.
func crosshair() -> WasdCrosshair:
	var made := WasdCrosshair.new()
	place(made, "center")
	return made


## A radar in a place of the HUD that shows what lies round `center`, the player.
func radar(center: Node, where: Variant = "top_right") -> WasdRadar:
	var made := WasdRadar.new()
	made.center = center
	place(made, where)
	return made


## A line that slides in under the top of the screen and leaves by itself: "Checkpoint reached", "Key found". It stands
## in the middle, or as near to it as the top's corners leave room, and where they leave less than a third of the
## screen's width, under the corner that ends higher; a line longer than that room wraps. Four show at the most, fewer
## where what is placed under them, the screen's edge, or a banner leaves less room: the oldest gives way. Toasts stand
## over open menus, so that a menu's own buttons can tell the player of something with one; those that show as a menu
## that dims the game opens wait out of sight until it closes, if their time is not up. Options:
## `seconds` (float, 2.5); `icon` (the name of an icon, or a Texture2D); `tone` (the icon's color: a Color, or "good",
## "warn", "bad", "info"); `color` (Color) of the text.
func toast(text: String, options := {}) -> void:
	var card := PanelContainer.new()
	card.mouse_filter = Control.MOUSE_FILTER_IGNORE
	card.theme_type_variation = &"HudPanel"
	var line := HBoxContainer.new()
	line.mouse_filter = Control.MOUSE_FILTER_IGNORE
	line.add_theme_constant_override(&"separation", roundi(8.0 * _scale))
	var picture := _picture(options.get("icon", ""), options.get("tone", "accent"), float(size_of("body")) * 1.15 / _scale)
	if picture != null:
		line.add_child(picture)
	var words := Label.new()
	words.text = text
	if options.has("color"):
		words.add_theme_color_override(&"font_color", options["color"])
	line.add_child(words)
	card.add_child(line)
	# The card stands in a holder of its size, so that it can slide without its stack putting it back.
	var holder := Control.new()
	holder.mouse_filter = Control.MOUSE_FILTER_IGNORE
	holder.size_flags_horizontal = Control.SIZE_SHRINK_CENTER
	holder.add_child(card)
	_toasts.add_child(holder)
	# A panel of a Theme of the game's own stays as the game drew it; over one that draws nothing, the words are a
	# HudLabel, which reads over the game.
	if card.get_theme_stylebox(&"panel") is StyleBoxEmpty:
		words.theme_type_variation = &"HudLabel"
	# Wider than the room under the top's middle, the words wrap there. The lines they wrap into at that width decide
	# the card's height, so the words are measured again at that width before the card, which came in as wide as one
	# line, takes the size it needs, and its holder that size.
	var most := floorf(_hud.room_under_top() - card.get_combined_minimum_size().x + words.get_combined_minimum_size().x)
	if most > 0.0 and words.get_combined_minimum_size().x > most:
		words.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		words.custom_minimum_size.x = most
		words.size.x = most
		words.update_minimum_size()
		card.reset_size()
	holder.custom_minimum_size = card.get_combined_minimum_size()
	# Four at the most: the oldest gives way.
	while _toasts.get_child_count() > 4:
		var oldest := _toasts.get_child(0)
		_toasts.remove_child(oldest)
		oldest.queue_free()
	card.modulate.a = 0.0
	var life := create_tween()
	if motion:
		card.position.y = -roundf(14.0 * _scale)
		life.set_parallel(true)
		life.tween_property(card, ^"position:y", 0.0, 0.24).set_ease(Tween.EASE_OUT).set_trans(Tween.TRANS_BACK)
	life.tween_property(card, ^"modulate:a", 1.0, 0.18)
	life.set_parallel(false)
	life.tween_interval(float(options.get("seconds", 2.5)))
	life.tween_property(card, ^"modulate:a", 0.0, 0.3)
	life.tween_callback(holder.queue_free)
	cue.emit("toast")


## A line in a corner that leaves by itself, for what happens while the game goes on: "+3 arrows", "Mira joined".
## Each line stands on a plate of its own, the newest under the others, six at the most. Options: `icon` (the name of
## an icon, or a Texture2D), `tone`, `seconds` (float, 5), and, the first time, `where` (a place of the HUD,
## "bottom_left", where the list stands over what else is there). The list goes with the scene that wrote to it last.
func feed(text: String, options := {}) -> void:
	if _feed == null or not is_instance_valid(_feed):
		_feed = VBoxContainer.new()
		_feed.mouse_filter = Control.MOUSE_FILTER_IGNORE
		_feed.add_theme_constant_override(&"separation", roundi(4.0 * _scale))
		place(_feed, options.get("where", "bottom_left"))
		# In a place at the bottom, over the parts there, so that they keep still while lines come and go.
		var home := _feed.get_parent()
		if home != null and str(home.name).begins_with("bottom"):
			home.move_child(_feed, 0)
	_note_placed(_feed)
	var plate := PanelContainer.new()
	plate.mouse_filter = Control.MOUSE_FILTER_IGNORE
	plate.theme_type_variation = &"HudPanel"
	# Against the side of the place that the list stands in.
	var stack := _feed.get_parent()
	plate.size_flags_horizontal = _feed.size_flags_horizontal if _feed.size_flags_horizontal != Control.SIZE_FILL or stack == null else Places.flags(str(stack.name))
	var line := HBoxContainer.new()
	line.mouse_filter = Control.MOUSE_FILTER_IGNORE
	line.add_theme_constant_override(&"separation", roundi(7.0 * _scale))
	var picture := _picture(options.get("icon", ""), options.get("tone", "accent"), float(size_of("body")) * 1.15 / _scale)
	if picture != null:
		line.add_child(picture)
	var words := Label.new()
	words.text = text
	line.add_child(words)
	plate.add_child(line)
	_feed.add_child(plate)
	# Over a panel of a Theme of the game's own that draws nothing, the words read over the game, as a toast's do.
	if plate.get_theme_stylebox(&"panel") is StyleBoxEmpty:
		words.theme_type_variation = &"HudLabel"
	while _feed.get_child_count() > 6:
		var oldest := _feed.get_child(0)
		_feed.remove_child(oldest)
		oldest.queue_free()
	plate.modulate.a = 0.0
	var life := plate.create_tween()
	life.tween_property(plate, ^"modulate:a", 1.0, 0.15)
	life.tween_interval(float(options.get("seconds", 5.0)))
	life.tween_property(plate, ^"modulate:a", 0.0, 0.6)
	life.tween_callback(plate.queue_free)


## Large words across the screen for a moment: "WAVE 3", "LEVEL UP", "BOSS DEFEATED". The banner stands a sixth of the
## way down the screen or lower, under the toasts, with its words clear of what is placed in the HUD wherever the
## screen has room for them; toasts that leave it no room give way, the oldest first. It stays where it stands while it
## shows, moving down only for toasts that come in. A title too wide for the screen shrinks, and a subtitle wraps.
## Options: `seconds` (float, 2); `color` (Color) of the title; `icon` (the name of an icon before the title).
func banner(title: String, subtitle := "", options := {}) -> void:
	for old: Node in _banners.get_children():
		_banners.remove_child(old)
		old.queue_free()
	var whole := get_viewport().get_visible_rect().size
	var holder := Control.new()
	holder.mouse_filter = Control.MOUSE_FILTER_IGNORE
	holder.set_anchors_preset(Control.PRESET_FULL_RECT)
	_banners.add_child(holder)
	var column := VBoxContainer.new()
	column.mouse_filter = Control.MOUSE_FILTER_IGNORE
	column.add_theme_constant_override(&"separation", 0)
	var head := HBoxContainer.new()
	head.alignment = BoxContainer.ALIGNMENT_CENTER
	head.add_theme_constant_override(&"separation", roundi(14.0 * _scale))
	var high := fit_size(float(size_of("large")) * 1.45)
	var tone: Color = options.get("color", Color.WHITE)
	var picture := _picture(options.get("icon", ""), tone, float(high) * 0.9 / _scale, true)
	if picture != null:
		head.add_child(picture)
	var words := Label.new()
	words.text = cased(title)
	words.add_theme_font_override(&"font", face("display"))
	words.add_theme_font_size_override(&"font_size", high)
	_over_game(words, high, tone)
	head.add_child(words)
	column.add_child(head)
	var under: Label = null
	if subtitle != "":
		under = Label.new()
		under.text = subtitle
		under.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		under.add_theme_font_override(&"font", face("strong"))
		under.add_theme_font_size_override(&"font_size", size_of("small"))
		_over_game(under, size_of("small"), color("accent").lerp(Color.WHITE, 0.45))
		column.add_child(under)
	# A dark band behind the words that fades out to both sides.
	var fall := Gradient.new()
	fall.offsets = PackedFloat32Array([0.0, 0.5, 1.0])
	fall.colors = PackedColorArray([Color(0, 0, 0, 0), Color(0, 0, 0, 0.6), Color(0, 0, 0, 0)])
	var shade := GradientTexture1D.new()
	shade.gradient = fall
	shade.width = 64
	var band := TextureRect.new()
	band.mouse_filter = Control.MOUSE_FILTER_IGNORE
	band.texture = shade
	band.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	band.stretch_mode = TextureRect.STRETCH_SCALE
	holder.add_child(band)
	holder.add_child(column)
	# A title wider than the band, less its room at both ends, shrinks until it fits there, and a subtitle wraps there.
	var room := roundf(18.0 * _scale)
	var wide := roundf(whole.x * 0.76)
	var most := wide - room * 2.0
	while head.get_combined_minimum_size().x > most:
		var smaller := mini(fit_size(float(high) * most / head.get_combined_minimum_size().x), fit_size(float(high) - 1.0))
		if smaller >= high:
			break
		high = smaller
		words.add_theme_font_size_override(&"font_size", high)
		_over_game(words, high, tone)
		if picture != null:
			picture.custom_minimum_size = Vector2.ONE * roundf(float(high) * 0.9)
	if under != null and under.get_combined_minimum_size().x > most:
		under.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		under.custom_minimum_size.x = most
		under.size.x = most
		under.update_minimum_size()
	var own := column.get_combined_minimum_size()
	band.size = Vector2(wide, own.y + room * 2.0)
	band.pivot_offset = band.size * 0.5
	column.size = own
	column.position = Vector2((band.size.x - own.x) * 0.5, room).round()
	column.pivot_offset = own * 0.5
	# The HUD's places stand the band under the messages that come in under the top, with the words on it clear of
	# what is placed.
	_banners.custom_minimum_size = band.size
	_hud.across_words = Rect2(column.position, own)
	holder.modulate.a = 0.0
	var life := holder.create_tween()
	if motion:
		column.scale = Vector2.ONE * 1.3
		band.scale = Vector2(1.0, 0.2)
		life.set_parallel(true)
		life.tween_property(column, ^"scale", Vector2.ONE, 0.26).set_ease(Tween.EASE_OUT).set_trans(Tween.TRANS_BACK)
		life.tween_property(band, ^"scale", Vector2.ONE, 0.2).set_ease(Tween.EASE_OUT)
	life.tween_property(holder, ^"modulate:a", 1.0, 0.14)
	life.set_parallel(false)
	life.tween_interval(float(options.get("seconds", 2.0)))
	life.tween_property(holder, ^"modulate:a", 0.0, 0.4)
	life.tween_callback(_banners.set.bind(&"custom_minimum_size", Vector2.ZERO))
	life.tween_callback(holder.queue_free)
	cue.emit("banner")


## The places moved the banner down, or up, by so many pixels: with motion on, it glides there from where it stood.
func _glide_banner(by: float) -> void:
	if not motion:
		return
	for holder: Node in _banners.get_children():
		if holder is Control:
			var moving := holder as Control
			moving.position.y -= by
			if _banner_glide != null and _banner_glide.is_valid():
				_banner_glide.kill()
			_banner_glide = moving.create_tween()
			_banner_glide.tween_property(moving, ^"position:y", 0.0, 0.2).set_ease(Tween.EASE_OUT).set_trans(Tween.TRANS_CUBIC)


## A number or a word that rises from a place and fades: damage, healing, points, "Miss". `at` is a place in the
## 3D world (Vector3), in the 2D world (Vector2), or a node there. Options: `size` (float, 1): larger for a
## critical hit; `seconds` (float, 0.8).
func pop(text: String, at: Variant, tone := Color.WHITE, options := {}) -> void:
	var found: Variant = _on_screen(at, null)
	if found == null:
		return
	var point: Vector2 = found
	var number := Label.new()
	number.text = text
	number.mouse_filter = Control.MOUSE_FILTER_IGNORE
	var high := fit_size(22.0 * _scale * float(options.get("size", 1.0)))
	number.add_theme_font_override(&"font", face("pop"))
	number.add_theme_font_size_override(&"font_size", high)
	_over_game(number, high, tone)
	_pops.add_child(number)
	number.reset_size()
	# Numbers from one place do not hide one another: each starts a little to one side.
	number.position = point - number.size * 0.5 + Vector2(randf_range(-14.0, 14.0), randf_range(-6.0, 6.0)) * _scale
	number.pivot_offset = number.size * 0.5
	number.scale = Vector2.ONE * 1.5
	var seconds: float = options.get("seconds", 0.8)
	var life := create_tween().set_parallel(true)
	life.tween_property(number, ^"position:y", number.position.y - 64.0 * _scale, seconds).set_ease(Tween.EASE_OUT).set_trans(Tween.TRANS_CUBIC)
	life.tween_property(number, ^"scale", Vector2.ONE, 0.16).set_ease(Tween.EASE_OUT).set_trans(Tween.TRANS_BACK)
	life.tween_property(number, ^"modulate:a", 0.0, seconds * 0.4).set_delay(seconds * 0.6)
	life.chain().tween_callback(number.queue_free)


## Keeps a control over a node of the game as both move: a name over a character, a bar over an enemy. `offset` is
## how far over the node it stands: a Vector3 in a 3D world, a Vector2 in a 2D one. The control is freed with the
## node, and hides while the node is behind the camera. Told to follow another node, it follows that one alone, as a
## lock-on mark that moves to the next enemy. A control of a scene that follows from its own `_ready()` moves once its
## parent is ready.
func follow(control: Control, target: Node, offset: Variant = null) -> void:
	if _wait_for_parent(control, follow.bind(control, target, offset)):
		return
	if control.get_parent() != null:
		control.get_parent().remove_child(control)
	if control is Label and (control as Label).theme_type_variation == &"":
		(control as Label).theme_type_variation = &"HudLabel"
	control.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_plates.add_child(control)
	var id := control.get_instance_id()
	for index: int in range(_follows.size() - 1, -1, -1):
		if _follows[index][0] == id:
			_follows.remove_at(index)
	_follows.append([id, target.get_instance_id(), offset])


## Shows what a key does at the bottom of the screen, as a key cap and a word: `WasdUi.prompt("E", "Open")`. `key` is
## the cap's letter, or a picture of the key or button, such as a ControllerIconTexture of the controller-icons
## add-on, which changes with the device the player uses. Without arguments it takes the prompt away, and it goes
## with the scene, as what `place()` puts into the HUD does, but a scene that comes back into the tree gets it back only
## once the game shows it again.
func prompt(key: Variant = "", text := "") -> void:
	if _prompt_fade != null:
		_prompt_fade.kill()
	_prompt_fade = create_tween()
	var picture: Texture2D = key if key is Texture2D else null
	var letter := str(key) if picture == null and key != null else ""
	if picture == null and letter == "" and text == "":
		_prompt_fade.tween_property(_prompt, ^"modulate:a", 0.0, 0.12)
		_prompt_fade.tween_callback(_prompt.hide)
		return
	_prompt_key.text = letter
	_prompt_key.visible = letter != ""
	_prompt_icon.texture = picture
	_prompt_icon.visible = picture != null
	_prompt_text.text = text
	_prompt_text.visible = text != ""
	if not _prompt.visible:
		_prompt.modulate.a = 0.0
		_prompt.show()
	_note_placed(_prompt)
	# Under a menu that dims the game it waits, faded out with the HUD, until the menu closes.
	_prompt_fade.tween_property(_prompt, ^"modulate:a", 0.0 if _hud_hidden else 1.0, 0.12)


## The keys of the game in a place of the HUD, each as a key cap and a word: `WasdUi.hints([["WASD", "Move"],
## ["Space", "Jump"], ["E", "Use"]])`. A key may be a picture, as for `prompt()`. Calling it again replaces them and
## moves them to its `where`, and an empty list takes them away. They go with the scene that set them last, as what
## `place()` puts into the HUD does. More hints than fit a third of the screen's width stand on lines under one
## another, so that they stay a block in their corner and leave the middle of the bottom to what stands there.
func hints(pairs: Array, where: Variant = "bottom_left") -> void:
	_hint_pairs = pairs
	if pairs.is_empty():
		if _hints != null and is_instance_valid(_hints):
			_hints.queue_free()
		_hints = null
		return
	if _hints == null or not is_instance_valid(_hints):
		_hints = HFlowContainer.new()
		_hints.mouse_filter = Control.MOUSE_FILTER_IGNORE
	if not where is Container:
		where = _place_name(where)
	if _hints.get_parent() != (where if where is Container else _hud.stacks[where]):
		place(_hints, where)
		# Their lines begin at the screen's edge that their place is on.
		var side := str(_hints.get_parent().name)
		_hints.alignment = FlowContainer.ALIGNMENT_END if side.ends_with("right") else (FlowContainer.ALIGNMENT_BEGIN if side.ends_with("left") else FlowContainer.ALIGNMENT_CENTER)
	# They go with the scene that set them last.
	_note_placed(_hints)
	_fill_hints()


## Makes the hints' key caps and words again, from the pairs that were set last, in the look that is on.
func _fill_hints() -> void:
	for old: Node in _hints.get_children():
		_hints.remove_child(old)
		old.queue_free()
	_hints.add_theme_constant_override(&"h_separation", roundi(16.0 * _scale))
	_hints.add_theme_constant_override(&"v_separation", roundi(6.0 * _scale))
	for pair: Array in _hint_pairs:
		var one := HBoxContainer.new()
		one.mouse_filter = Control.MOUSE_FILTER_IGNORE
		one.add_theme_constant_override(&"separation", roundi(7.0 * _scale))
		if pair[0] is Texture2D:
			var picture := TextureRect.new()
			picture.mouse_filter = Control.MOUSE_FILTER_IGNORE
			picture.texture = pair[0]
			picture.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
			picture.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
			picture.custom_minimum_size = Vector2.ONE * roundf(30.0 * _scale)
			one.add_child(picture)
		else:
			var cap := Label.new()
			cap.text = str(pair[0])
			cap.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
			cap.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
			_dress_key(cap, true)
			one.add_child(cap)
		var words := Label.new()
		words.text = str(pair[1]) if pair.size() > 1 else ""
		words.theme_type_variation = &"HudLabel"
		one.add_child(words)
		_hints.add_child(one)
	_wrap_hints()


## Gives the hints the width of their longest line, where a line holds as many hints as fit a third of the screen's
## width.
func _wrap_hints() -> void:
	if _hints == null or not is_instance_valid(_hints):
		return
	var between := float(_hints.get_theme_constant(&"h_separation"))
	var most := get_viewport().get_visible_rect().size.x * 0.32
	var widest := 0.0
	var line := 0.0
	for one: Node in _hints.get_children():
		var own := (one as Control).get_combined_minimum_size().x
		if line > 0.0 and line + between + own > most:
			widest = maxf(widest, line)
			line = own
		else:
			line += own + (between if line > 0.0 else 0.0)
	_hints.custom_minimum_size.x = ceilf(maxf(widest, line))


## Takes away the HUD that the game built: every part that stands in a place, the crosshair, the hints, the feed,
## and the prompt. A change of scene does this by itself; call it where a game starts over without loading its scene
## again. What a game's autoload placed as the game started stays, and so do a part with the meta "wasd_kept" and the
## parts of a scene that the game took out of the tree, which wait for it.
func clear_hud() -> void:
	_take_parts(true)


## A flash at the screen's edges, as when the player is hurt: `strength` from 0 to 1, in red or another color
## (green for poison, white for a blinding light).
func hurt(strength := 0.6, color := Color(0.8, 0.05, 0.05)) -> void:
	var sheet := _hurt.material as ShaderMaterial
	sheet.set_shader_parameter(&"tone", color)
	sheet.set_shader_parameter(&"strength", clampf(strength, 0.0, 1.0))
	_hurt.show()
	if _hurt_fade != null:
		_hurt_fade.kill()
	_hurt_fade = create_tween()
	_hurt_fade.tween_property(sheet, ^"shader_parameter/strength", 0.0, 0.5 + strength * 0.4).set_ease(Tween.EASE_OUT).set_trans(Tween.TRANS_QUAD)
	_hurt_fade.tween_callback(_hurt.hide)


## Shows a menu of the game's own, such as a pause or settings panel, over a dimmed game and above the HUD, and gives
## its first button that shows the focus unless the game gives a control of the menu the focus first. While a menu is
## open, a gamepad's A does what Enter does and its B and Start what Escape does, unless the game gave `ui_accept` or
## `ui_cancel` a gamepad's button of its own; Escape presses the `back` of a WasdPanel and chooses the `back` option of
## a WasdScreen, and a menu of the game's own goes back on it only where the game's code handles `ui_cancel`. `where` is
## "center" for the middle of the screen at the size the menu needs, "fill" for the whole screen, "top" or "bottom"
## for a band along that edge, or "left" or "right". A hidden menu shows. A menu stays inside the screen, clear of its
## edges unless it fills it, and one that needs more room scrolls, following the focus; the buttons that share a row,
## a column, or a grid of the menu take one width, that of the widest, until it closes. While a menu with a `dim`
## over 0 is open, the places of the HUD and the prompt fade out, and toasts still show. While it is open the menu
## stands under WasdUi, so a path from its scene, such as `$PauseMenu`, does not reach it. A mouse pointer that the
## game hid or captured shows while menus are open. `close()` takes the menu away again, and the menu closes by itself
## when the scene that was current as it opened, or the parent it had, leaves the tree: one that had a parent goes back
## to it, and one made in code is freed. A menu that the game frees or moves elsewhere closes as well, and the focus and
## the pointer go back as `close()` gives them back. The game goes on behind it unless the game pauses itself. A
## control of a scene that opens itself in its own `_ready()`, also the root of the game's first scene, opens once its
## parent is ready.
func open(menu: Control, dim := 0.55, where := "center") -> void:
	if _wait_for_parent(menu, open.bind(menu, dim, where)):
		return
	var id := menu.get_instance_id()
	if not _focus_before.has(id):
		var had := get_viewport().gui_get_focus_owner()
		_focus_before[id] = had.get_instance_id() if had != null and had != menu and not menu.is_ancestor_of(had) else 0
	var mode := Input.mouse_mode
	if not _stage.visible and mode in [Input.MOUSE_MODE_HIDDEN, Input.MOUSE_MODE_CAPTURED, Input.MOUSE_MODE_CONFINED_HIDDEN]:
		_pointer_shown = true
		_pointer_before = mode
		_pointer_while = Input.MOUSE_MODE_CONFINED if mode == Input.MOUSE_MODE_CONFINED_HIDDEN else Input.MOUSE_MODE_VISIBLE
		Input.mouse_mode = _pointer_while
	if not menu.has_meta(&"wasd_where") or where != "center":
		menu.set_meta(&"wasd_where", where)
	if _stage.holds(menu):
		# Open already: it comes to the top.
		_stage.move_child(_stage.frame_of(menu), -1)
	else:
		_take(menu)
	var frame := _stage.frame_of(menu)
	if frame == null:
		# Its parent kept it, and Godot told why: the menu does not open, and the pointer goes back.
		_focus_before.erase(id)
		var scene := get_tree().current_scene
		_give_pointer_back(scene.get_instance_id() if scene != null else 0)
		return
	_dims[id] = dim
	menu.show()
	_rank()
	# The menu's frame comes in, which a container would not let the menu itself do.
	frame.scale = Vector2.ONE
	frame.modulate.a = 0.0
	_stop_arriving(id)
	var arrive := frame.create_tween().set_parallel(true)
	_arriving[id] = arrive
	arrive.tween_property(frame, ^"modulate:a", 1.0, 0.14)
	if motion and str(menu.get_meta(&"wasd_where", "center")) == "center":
		frame.scale = Vector2.ONE * 0.94
		arrive.tween_property(frame, ^"scale", Vector2.ONE, 0.2).set_ease(Tween.EASE_OUT).set_trans(Tween.TRANS_BACK)
	cue.emit("open")
	# Once the input that opened the menu is done, so that it does not press the new button as well, and once the game
	# has filled a menu that it opened empty.
	_focus_first.call_deferred(id)


## Takes a menu that `open()` showed away again. With `keep` true, a menu that had a parent goes back there as it was:
## in its place, shown or hidden, laid out, and owned by its scene, so that `$` paths and `%` names reach it again;
## one made in code stays out of the tree for the game to open again, but is freed if its scene leaves the tree while
## it is open, so a menu that must outlive its scene belongs, hidden, under an autoload. Otherwise the menu is freed.
## If the focus was in the menu or nowhere, it goes back to the control that had it before, or else to the first
## button that shows of the menu still open beneath, unless the game gives the focus to a control first. Once the last
## menu has gone and the input that closed it is done, the mouse pointer goes back as the game had it, unless a menu is
## open again by then, the game changed the pointer or the scene meanwhile, or, in a browser, the game had captured
## it: a browser captures the pointer only on a click, and the game captures it again on the next one.
func close(menu: Control, keep := false) -> void:
	var scene := get_tree().current_scene
	_close(menu, keep, scene.get_instance_id() if scene != null else 0)


## A title screen made from a few words, shown at once: `var title := WasdUi.title_screen({"title": "Ember Deep",
## "items": ["Play", "Options", "Quit"]})`, then `var id: String = await title.chosen`, which gives "play". The
## options: `title`, `subtitle`, and `kicker` (a small line over the title); `items`, each its words or a Dictionary
## of `id`, `text`, `icon`, `kind`, and `disabled`; `background` (a Color or a Texture2D; without, the game shows
## behind); `side` ("center" or "left"); `footer` (a small line at the bottom); `stars` and `stars_of` and `stats`
## (rows of a word and a value) for a result; `panel` (true sets the screen on a panel of the look); `pause` (true
## pauses the game while it shows); `back` (the id that Escape chooses); `keep` (true leaves the screen open after a
## choice). An item "options" opens `settings()` and "quit" quits, and is left out in a browser; every other choice
## closes the screen and comes through `chosen`.
func title_screen(options := {}) -> WasdScreen:
	return _show_screen(options, {"dim": 0.3})


## A pause screen, shown at once, that pauses the game: "Resume", "Options", "Restart", and "Quit" unless `items`
## says otherwise. Escape resumes, as do B and Start on a gamepad. "restart" loads the scene again unless the game
## listens to `chosen` or awaits it.
## See `title_screen()` for the options, and `pause_on()` for a pause that needs no code.
func pause_screen(options := {}) -> WasdScreen:
	return _show_screen(options, {"title": "Paused", "items": ["Resume", "Options", "Restart", "Quit"], "panel": true, "pause": true, "back": "resume", "dim": 0.6, "width": 260.0})


## The result of a level or a run, shown at once: `WasdUi.results_screen({"title": "Victory", "stars": 2, "stats":
## [["Score", 12480], ["Time", "3:42"]], "items": ["Next level", "Retry", "Quit"]})`. See `title_screen()`.
func results_screen(options := {}) -> WasdScreen:
	return _show_screen(options, {"title": "Results", "items": ["Continue"], "panel": true, "dim": 0.62})


## From now on Escape, and Start on a gamepad, pauses the game under `pause_screen(options)`: `WasdUi.pause_on()`, or
## with items of the game's own `WasdUi.pause_on({"items": ["Resume", "Options", "Main menu"]})`. The option `action`
## names an input action of the project's to pause on in place of "ui_cancel", which is Escape, and that resumes as
## Escape still does: Start pauses with it unless it has a gamepad's button of its own, and Escape pauses in place of
## an action that the project lacks. Every choice but "resume" comes through `pause_chosen`, once the screen has
## closed and the game runs again; "restart" loads the scene again when nothing listens to it. A call replaces what
## the call before it set, and `pause_off()` ends it.
func pause_on(options := {}) -> void:
	_pause_options = options
	_pause_action = str(options.get("action", "ui_cancel"))
	# Once the frame is done, so that a game which adds its actions in code may do so after this call.
	_check_pause_action.call_deferred()


## Ends what `pause_on()` began: nothing pauses the game by itself.
func pause_off() -> void:
	_pause_action = ""


## A panel of settings, shown at once: the volume of each audio bus, the whole screen or a window, and the settings
## the game adds, each a Dictionary of `id`, `text`, and `value` (a bool for a switch; a number, with `min`, `max`,
## and `step`, for a slider). What the player sets is kept between runs: volumes are put back when the game starts,
## `setting(id, fallback)` reads the others, and `setting_changed` tells of each change. The game's rows are
## remembered: once given, here or as a screen's `settings`, they show on every later panel, so the pause's "Options"
## has the rows that the title's was given.
func settings(extras: Array = []) -> WasdPanel:
	if _settings != null and is_instance_valid(_settings):
		open(_settings)
		return _settings
	if not extras.is_empty():
		_settings_rows = extras.duplicate(true)
	var made := WasdPanel.new()
	made.title = "Options"
	made.width = 440.0
	made.back = "back"
	_settings = made
	open(made)
	for index: int in AudioServer.bus_count:
		var bus := AudioServer.get_bus_name(index)
		var slider := HSlider.new()
		slider.max_value = 1.0
		slider.step = 0.05
		slider.value = 0.0 if AudioServer.is_bus_mute(index) else db_to_linear(AudioServer.get_bus_volume_db(index))
		slider.value_changed.connect(_set_volume.bind(bus))
		_settings_row(made, ("%s volume" % bus) if index == 0 else bus, slider)
	if not OS.has_feature("mobile"):
		var whole := CheckButton.new()
		whole.button_pressed = get_window().mode in [Window.MODE_FULLSCREEN, Window.MODE_EXCLUSIVE_FULLSCREEN]
		whole.toggled.connect(_set_fullscreen)
		_settings_row(made, "Fullscreen", whole)
	for extra: Dictionary in _settings_rows:
		var id: String = extra.get("id", "")
		var now: Variant = setting(id, extra.get("value", false))
		if now is bool:
			var switch := CheckButton.new()
			switch.button_pressed = now
			switch.toggled.connect(_set_setting.bind(id))
			_settings_row(made, str(extra.get("text", id.capitalize())), switch)
		else:
			var slider := HSlider.new()
			slider.min_value = float(extra.get("min", 0.0))
			slider.max_value = float(extra.get("max", 1.0))
			slider.step = float(extra.get("step", (slider.max_value - slider.min_value) / 20.0))
			slider.value = float(now)
			slider.value_changed.connect(_set_setting.bind(id))
			_settings_row(made, str(extra.get("text", id.capitalize())), slider)
	made.line()
	made.button("back", "Back", "accent")
	made.pressed.connect(func(_id: String) -> void: close(made))
	return made


## What the player set a setting of the game's own to on the settings panel, or `fallback` if it was never set.
func setting(id: String, fallback: Variant = null) -> Variant:
	return _config.get_value("game", id, fallback)


## Asks a question over the game and returns the answer once the player gives it: `if await WasdUi.confirm("Leave the
## level?", "Leave", "Stay"):`. Escape answers no. A change of scene closes the question, and it answers no once the
## scene that left is gone.
func confirm(text: String, yes := "OK", no := "Cancel", title := "") -> bool:
	return await _ask(title, text, [no, yes]) == 1


## Tells the player something and returns once it is read, or once a change of scene has closed it and the scene
## that left is gone: `await WasdUi.alert("Saved.")`.
func alert(text: String, ok := "OK", title := "") -> void:
	await _ask(title, text, [ok])


## Offers cards to pick one of, as for an upgrade, a class, or a reward, and returns the index of the one picked:
## `var pick: int = await WasdUi.choose("Level up", [{"title": "Swift", "text": "+20% speed", "icon": "zap"}, ...])`.
## A card has a `title`, a `text`, an `icon`, and a `tone` for the icon's color. A change of scene closes the cards,
## and the call returns -1 once the scene that left is gone.
func choose(title: String, cards: Array) -> int:
	var column := VBoxContainer.new()
	column.add_user_signal(&"picked", [{"name": "index", "type": TYPE_INT}])
	column.set_meta(&"wasd_unanswered", column.emit_signal.bind(&"picked", -1))
	column.alignment = BoxContainer.ALIGNMENT_CENTER
	column.add_theme_constant_override(&"separation", roundi(22.0 * _scale))
	if title != "":
		var head := Label.new()
		head.text = cased(title)
		head.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		head.add_theme_font_override(&"font", face("large"))
		head.add_theme_font_size_override(&"font_size", size_of("large"))
		_over_game(head, size_of("large"), Color.WHITE)
		column.add_child(head)
	var line := HBoxContainer.new()
	line.alignment = BoxContainer.ALIGNMENT_CENTER
	line.add_theme_constant_override(&"separation", roundi(18.0 * _scale))
	for index: int in cards.size():
		var card: Dictionary = cards[index] if cards[index] is Dictionary else {"title": str(cards[index])}
		var made := Button.new()
		made.theme_type_variation = &"CardButton"
		made.custom_minimum_size = Vector2(228.0, 276.0) * _scale
		var inside := VBoxContainer.new()
		inside.mouse_filter = Control.MOUSE_FILTER_IGNORE
		# From the top, so that the cards' pictures and titles stand in a line however long their texts are.
		inside.alignment = BoxContainer.ALIGNMENT_BEGIN
		inside.add_theme_constant_override(&"separation", roundi(10.0 * _scale))
		inside.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT, Control.PRESET_MODE_MINSIZE, roundi(20.0 * _scale))
		inside.offset_top = roundf(44.0 * _scale)
		var picture := _picture(card.get("icon", ""), card.get("tone", "accent"), 60.0)
		if picture != null:
			picture.size_flags_horizontal = Control.SIZE_SHRINK_CENTER
			inside.add_child(picture)
		for part: Array in [["title", &"HeaderSmall"], ["text", &"MutedLabel"]]:
			if str(card.get(part[0], "")) != "":
				var words := Label.new()
				words.text = str(card[part[0]])
				words.theme_type_variation = part[1]
				words.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
				words.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
				inside.add_child(words)
		made.add_child(inside)
		made.pressed.connect(column.emit_signal.bind(&"picked", index))
		line.add_child(made)
	column.add_child(line)
	open(column, 0.72)
	var picked: int = await Signal(column, &"picked")
	close(column)
	return picked


## A line of dialogue in a box along the bottom of the screen, written a letter at a time. It returns once the
## player reads on (Enter, Space, a click, a tap, or A on a gamepad): `await WasdUi.say("Mira", "You came
## back.")`. With `choices` it returns the index of the answer picked: `var answer: int = await WasdUi.say("Mira",
## "Will you help?", ["Yes", "Not now"])`. Lines one after another keep the box open. Options: `portrait` (a
## Texture2D of the speaker). A change of scene closes the box, and the call returns -1 once the scene that left is
## gone, while a line said after the change waits for an answer of its own.
func say(speaker: String, text: String, choices: Array = [], options := {}) -> int:
	_say_turn += 1
	var turn := _say_turn
	if _say_box == null or not is_instance_valid(_say_box):
		_build_say()
		open(_say_box, 0.0, "bottom")
	var box := _say_box
	_say_speaker.text = cased(speaker)
	_say_speaker.visible = speaker != ""
	_say_words.text = text
	_say_portrait.texture = options.get("portrait")
	_say_portrait.visible = _say_portrait.texture != null
	for old: Node in _say_answers.get_children():
		_say_answers.remove_child(old)
		old.queue_free()
	# The mark that there is more keeps its room while it is hidden, so that the box does not jump.
	_say_more.modulate.a = 0.0
	_say_choices = choices
	_say_waiting = false
	_say_shown = 0.0
	_say_typing = motion
	_say_words.visible_characters = 0 if motion else -1
	if not motion:
		_say_typed()
	var picked: int = await Signal(box, &"answered")
	if turn == _say_turn:
		_end_say.call_deferred(turn)
	return picked


## What is wrong with the interface that is on screen now, as text: words and buttons that the screen's edge cuts
## off or that lie over one another, buttons of one row, column, or grid that differ in width, long words set larger
## than the rest of their row, words against the edge of their panel, and a menu that needs more room than the screen
## leaves it; and what is only likely: buttons too small to hit, text too small to read, text that sticks out of its
## panel, text over the game with nothing to set it off, a list that leaves its menu a gap, a HUD that moves with the
## camera, a menu that a keyboard cannot reach. Call it while the screen to check shows.
func audit() -> String:
	var found := _crowded()
	found.append_array(Audit.run(get_tree().root, get_viewport().get_visible_rect(), _scale, true, _unchecked()))
	var lines := PackedStringArray()
	var noted := PackedStringArray()
	var controls := 0
	for finding: Dictionary in found:
		if finding["kind"] == "count":
			controls = finding["controls"]
		elif finding["sure"]:
			lines.append("- problem: " + str(finding["text"]))
		else:
			noted.append("- note: " + str(finding["text"]))
	var problems := lines.size()
	var notes := noted.size()
	# What is almost certainly a mistake comes first.
	lines.append_array(noted)
	if lines.is_empty():
		return "WasdUi.audit: no problems in %d controls on screen." % controls
	if lines.size() > 24:
		var more := lines.size() - 24
		lines = lines.slice(0, 24)
		lines.append("- and %d more." % more)
	return "WasdUi.audit: %d problems and %d notes in %d controls on screen.\n%s" % [problems, notes, controls, "\n".join(lines)]


## Gives something that happens in the interface a sound of the game's own: `kind` is one of those that `cue` tells
## of ("hover", "press", "open", "close", "toast", "banner", "type"). It plays whether `sounds` is on or not, and null
## keeps that one silent.
func sound(kind: String, stream: AudioStream) -> void:
	_own_sounds[kind] = stream


## Covers the screen in a color over `seconds` and returns the Tween to await: before a cut, a death, a level's
## end. The HUD is covered with it. `clear()` uncovers.
func fade(color := Color.BLACK, seconds := 0.4) -> Tween:
	if _cover_fade != null:
		_cover_fade.kill()
	if not _cover.visible:
		_cover.color = Color(color, 0.0)
		_cover.show()
	_cover.mouse_filter = Control.MOUSE_FILTER_STOP
	_cover_fade = create_tween()
	_cover_fade.tween_property(_cover, ^"color", Color(color, 1.0), seconds)
	return _cover_fade


## Uncovers the screen again over `seconds` and returns the Tween.
func clear(seconds := 0.4) -> Tween:
	if _cover_fade != null:
		_cover_fade.kill()
	_cover_fade = create_tween()
	_cover_fade.tween_property(_cover, ^"color:a", 0.0, seconds)
	_cover_fade.tween_callback(_cover.hide)
	_cover_fade.tween_callback(func() -> void: _cover.mouse_filter = Control.MOUSE_FILTER_IGNORE)
	return _cover_fade


func _process(delta: float) -> void:
	if _say_typing and _say_box != null and is_instance_valid(_say_box):
		var before := int(_say_shown)
		_say_shown += delta * 48.0
		_say_words.visible_characters = int(_say_shown)
		if int(_say_shown) / 3 != before / 3:
			cue.emit("type")
		if _say_shown >= _say_words.get_total_character_count():
			_say_typed()
	for index: int in range(_follows.size() - 1, -1, -1):
		var control := instance_from_id(_follows[index][0]) as Control
		var target := instance_from_id(_follows[index][1]) as Node
		if control == null or target == null or not target.is_inside_tree():
			if control != null:
				control.queue_free()
			_follows.remove_at(index)
			continue
		var found: Variant = _on_screen(target, _follows[index][2])
		control.visible = found != null and (not target is CanvasItem or (target as CanvasItem).is_visible_in_tree()) and (not target is Node3D or (target as Node3D).is_visible_in_tree())
		if found != null:
			var point: Vector2 = found
			control.reset_size()
			control.position = (point - Vector2(control.size.x * 0.5, control.size.y)).round()
	# A scene that the game took out of the tree may be freed by now, and its parts with it.
	if not _away.is_empty():
		_end_waits()


func _notification(what: int) -> void:
	if what == NOTIFICATION_PREDELETE:
		# The parts that still wait for their scene as the game quits go with WasdUi.
		for waiting: Array in _away.values():
			for waits: Array in waiting:
				var part := instance_from_id(int(waits[0])) as Node
				if part != null and part.get_parent() == null:
					part.free()


func _input(event: InputEvent) -> void:
	var open_now := _stage.menus()
	if not _stage.visible or open_now.is_empty():
		return
	if _from_pad(event):
		return
	var top := open_now[-1]
	if top == _say_box and (_say_typing or _say_waiting):
		var press := event as InputEventMouseButton
		var touch := event as InputEventScreenTouch
		if event.is_action_pressed(&"ui_accept") or (press != null and press.pressed and press.button_index == MOUSE_BUTTON_LEFT) or (touch != null and touch.pressed):
			get_viewport().set_input_as_handled()
			# Godot makes a click of each touch, and a touch of each click where the project asks it to; the event that it
			# makes reads on nothing, so that one tap or click reads on once.
			if (press != null or touch != null) and event.device == InputEvent.DEVICE_ID_EMULATION:
				return
			if _say_typing:
				_say_typed()
			else:
				_say_waiting = false
				_say_answer(-1)
	elif top is WasdPanel and (top as WasdPanel).back != "" and event.is_action_pressed(&"ui_cancel"):
		get_viewport().set_input_as_handled()
		(top as WasdPanel).pressed.emit((top as WasdPanel).back)


func _unhandled_input(event: InputEvent) -> void:
	if _pause_action == "":
		return
	# An action that the project lacks would never pause the game: Escape does in its place.
	var action := _pause_action if InputMap.has_action(_pause_action) else "ui_cancel"
	if not InputMap.has_action(action):
		return
	# Start pauses as well where the action has no button of a gamepad: Godot's own `ui_cancel` is Escape alone.
	var pad := event as InputEventJoypadButton
	var start := pad != null and pad.pressed and pad.button_index == JOY_BUTTON_START and not _has_pad(action)
	if not start and not event.is_action_pressed(action):
		return
	# The action resumes the game, as Escape does, while its pause screen is the uppermost menu.
	var paused_by := instance_from_id(_pause_shown) as WasdScreen
	var menus := _stage.menus()
	if paused_by != null and not menus.is_empty() and menus[-1] == paused_by:
		get_viewport().set_input_as_handled()
		if str(paused_by.options.get("back", "")) != "":
			paused_by.choose(str(paused_by.options["back"]))
		return
	if _stage.visible or get_tree().paused:
		return
	get_viewport().set_input_as_handled()
	var shown := pause_screen(_pause_options)
	_pause_shown = shown.get_instance_id()
	shown.chosen.connect(func(id: String) -> void:
		if id == "resume":
			return
		# The screen leaves a restart to whoever listens to it, and here that is WasdUi alone.
		if (id == "restart" or id == "retry") and pause_chosen.get_connections().is_empty():
			get_tree().reload_current_scene()
		pause_chosen.emit(id))


## Warns of a pause on an input action that the project lacks, which a wrong name is more often than a plan.
func _check_pause_action() -> void:
	if _pause_action != "" and not InputMap.has_action(_pause_action):
		push_warning("WasdUi.pause_on: the project has no input action \"%s\", so Escape pauses the game instead. Add the action to the project's input map, or leave `action` out." % _pause_action)


## While a menu is open, a gamepad's lower button accepts and its right button and Start go back, where the game gave
## `ui_accept` and `ui_cancel` no button of a gamepad: Godot's own have none, so no menu would answer one. True for an
## event that was taken as one of the two.
func _from_pad(event: InputEvent) -> bool:
	var pad := event as InputEventJoypadButton
	if pad == null:
		return false
	var action := &""
	if pad.button_index == JOY_BUTTON_A:
		action = &"ui_accept"
	elif pad.button_index == JOY_BUTTON_B or pad.button_index == JOY_BUTTON_START:
		action = &"ui_cancel"
	if action == &"" or _has_pad(action):
		return false
	get_viewport().set_input_as_handled()
	var meant := InputEventAction.new()
	meant.action = action
	meant.pressed = pad.pressed
	# Once this event is done with: one sent from inside another would take that one's place.
	Input.parse_input_event.call_deferred(meant)
	return true


## Whether the game gave an action a button of a gamepad.
func _has_pad(action: StringName) -> bool:
	if not InputMap.has_action(action):
		return false
	for bound: InputEvent in InputMap.action_get_events(action):
		if bound is InputEventJoypadButton:
			return true
	return false


## The values of the look that is on, as they were when it was built.
func _look_values() -> Dictionary:
	if _values.is_empty():
		_values = WasdUiLooks.values(look, accent)
	return _values


## Builds the look for the window as it is and lays the HUD out for it, unless the look, the accent, the fonts, the
## scale, and how far the canvas is stretched are all as they were the last time: building a look takes some tens of
## milliseconds in a browser.
func _apply() -> void:
	var window := get_tree().root
	var stretched := str(ProjectSettings.get_setting("display/window/stretch/mode", "disabled")) != "disabled"
	# In steps, so that a window dragged to another size, or a phone's toolbar coming and going, builds no look for
	# each pixel.
	var wanted := scale_by if scale_by > 0.0 else (1.0 if stretched else snappedf(clampf(window.size.y / 720.0, 0.75, 3.0), 0.05))
	# Where the canvas is stretched over a larger window, pictures hold that many more pixels, as text does.
	var over := clampf(ceilf(window.get_stretch_transform().get_scale().y * 4.0 - 0.01) / 4.0, 1.0, 4.0)
	var made_of := [look, accent, font, display_font, wanted, over]
	if made_of == _built:
		# The window may be another width all the same.
		_wrap_hints()
		return
	_built = made_of
	_scale = wanted
	Frames.oversample = over
	Frames.forget()
	Fonts.forget()
	_values = WasdUiLooks.values(look, accent)
	_fonts = WasdUiLooks.fonts(_values, _scale, font, display_font)
	# The look goes into the default theme, which every control falls back on wherever it stands in the tree: a
	# theme set on the window would not reach controls under a CanvasLayer. A Theme of the game's own, on a control
	# or in the project settings, still comes first. Controls hear of the change once, when the theme is whole: laid
	# out for a theme half built, a panel could stay smaller than what it holds.
	var shared := ThemeDB.get_default_theme()
	if _godot_theme == null:
		# Godot's own, before the first look goes into it. The first build may come before `_ready()`, from an autoload
		# of the game's that gets ready before WasdUi and sets the look.
		_godot_theme = shared.duplicate(true)
	shared.set_block_signals(true)
	shared.clear()
	shared.merge_with(_godot_theme)
	shared.default_font = _godot_theme.default_font
	shared.default_font_size = _godot_theme.default_font_size
	if look != "":
		var made := WasdUiLooks.make(look, accent, _scale, font, display_font)
		shared.merge_with(made)
		shared.default_font = made.default_font
		shared.default_font_size = made.default_font_size
	shared.set_block_signals(false)
	shared.emit_changed()
	for entry: Array in _icons.values():
		_paint_icon(entry)
	for index: int in range(_made_buttons.size() - 1, -1, -1):
		var made_button := instance_from_id(_made_buttons[index]) as Button
		if made_button == null:
			_made_buttons.remove_at(index)
		else:
			_dress(made_button)
	_hud.edge = roundf(20.0 * _scale)
	_hud.gap = roundf(12.0 * _scale)
	_hud.lift = roundf(44.0 * _scale)
	_stage.edge = roundf(24.0 * _scale)
	for stack: BoxContainer in _hud.stacks.values():
		stack.add_theme_constant_override(&"separation", roundi(8.0 * _scale))
	_toasts.add_theme_constant_override(&"separation", roundi(6.0 * _scale))
	(_prompt.get_child(0) as HBoxContainer).add_theme_constant_override(&"separation", roundi(10.0 * _scale))
	_dress_key(_prompt_key, false)
	_prompt_icon.custom_minimum_size = Vector2.ONE * roundi(34.0 * _scale)
	if _hints != null and is_instance_valid(_hints):
		_fill_hints()
	look_changed.emit()


## Draws an icon that was handed out again, in the look and at the scale that are on.
func _paint_icon(entry: Array) -> void:
	var v := _look_values()
	var texture: ImageTexture = entry[0]
	var tint: Variant = entry[2]
	var shaded: bool = entry[4]
	var paint: Color = Color.WHITE if shaded else v["text"]
	if tint is Color:
		paint = tint
	elif tint is String and v.has(tint) and v[tint] is Color:
		paint = v[tint]
	var pixels := maxi(roundi(float(entry[3]) * _scale), 4)
	var blocky := WasdUiLooks.unit(_scale) if v["frame"] == "pixel" else 0
	var drawn := Icons.image(entry[1], paint, pixels, v["icon_stroke"], entry[5], blocky, 0.6 if shaded else 0.0)
	if drawn == null:
		drawn = Image.create_empty(pixels, pixels, false, Image.FORMAT_RGBA8)
	texture.set_image(drawn)
	texture.set_size_override(Vector2i(pixels, pixels))


## A picture for a line of the HUD, `size` pixels at a scale of 1: an icon by its name, or a Texture2D of the game's
## own; null for none.
func _picture(icon_name: Variant, tone: Variant, size: float, shaded := false) -> TextureRect:
	var drawn: Texture2D = icon_name if icon_name is Texture2D else null
	if drawn == null:
		if not icon_name is String or icon_name == "":
			return null
		drawn = icon(icon_name, tone, size, shaded)
	if drawn == null:
		return null
	var made := TextureRect.new()
	made.mouse_filter = Control.MOUSE_FILTER_IGNORE
	made.texture = drawn
	made.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	made.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	made.custom_minimum_size = Vector2.ONE * roundf(size * _scale)
	made.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	return made


## Sets a label as words that stand over the game itself: in a color, with a dark outline, or for a face made of
## pixels a hard shadow.
func _over_game(words: Label, high: int, tone: Color) -> void:
	var crisp: bool = _look_values().get("crisp", false)
	words.add_theme_color_override(&"font_color", tone)
	words.add_theme_color_override(&"font_outline_color", Color(0.02, 0.02, 0.04, 0.85))
	words.add_theme_constant_override(&"outline_size", 0 if crisp else maxi(roundi(high * 0.26), 3))
	words.add_theme_color_override(&"font_shadow_color", Color(0, 0, 0, 0.6))
	words.add_theme_constant_override(&"shadow_offset_x", WasdUiLooks.unit(_scale) if crisp else 0)
	words.add_theme_constant_override(&"shadow_offset_y", WasdUiLooks.unit(_scale) if crisp else maxi(roundi(high * 0.06), 1))
	words.add_theme_constant_override(&"shadow_outline_size", 0 if crisp else maxi(roundi(high * 0.26), 3))


## Gives a button that `button()` made its words, its kind, and its icon, in the look that is on. Words, a
## `theme_type_variation`, or an icon that the game set on the button after WasdUi stay as the game set them, and an
## icon of WasdUi's takes the colors of the variation that the button has.
func _dress(made: Button) -> void:
	var kept: Array = made.get_meta(&"wasd_button")
	var v := _look_values()
	# What WasdUi set the last time, by property: one that the game has set since is the game's from then on.
	var dressed: Dictionary = made.get_meta(&"wasd_dressed", {&"text": made.text, &"theme_type_variation": made.theme_type_variation, &"icon": made.icon})
	for property: StringName in dressed.keys():
		if made.get(property) != dressed[property]:
			dressed.erase(property)
	if dressed.has(&"text"):
		made.text = cased(kept[0])
	if dressed.has(&"theme_type_variation"):
		made.theme_type_variation = {"accent": &"AccentButton", "quiet": &"QuietButton", "icon": &"IconButton"}.get(kept[2], &"")
	if dressed.has(&"icon") and str(kept[1]) != "":
		var ink: Color = v["text"]
		if made.theme_type_variation == &"AccentButton":
			ink = v["on_accent"]
		elif made.theme_type_variation != &"QuietButton" and (v["button"] as Color).a > 0.6:
			ink = WasdUiLooks.on(v["button"])
		made.icon = icon(kept[1], ink, float(size_of("button")) * 1.2 / _scale)
	for property: StringName in dressed.keys():
		dressed[property] = made.get(property)
	made.set_meta(&"wasd_dressed", dressed)


## Sets a label as a key cap of the look, its letter dark on a light cap and light on a dark one, as on the scifi
## look's cap in a dark accent.
func _dress_key(cap: Label, small: bool) -> void:
	cap.add_theme_stylebox_override(&"normal", style("key"))
	cap.add_theme_font_override(&"font", face("strong"))
	cap.add_theme_font_size_override(&"font_size", size_of("caption" if small else "button"))
	cap.add_theme_color_override(&"font_color", WasdUiLooks.on(WasdUiLooks.fill(_look_values(), "key", "normal", _scale)))
	cap.custom_minimum_size = Vector2.ONE * roundi((24.0 if small else 30.0) * _scale)


## Puts `then` off until the parent of a control is ready, if the parent is getting its children ready, as the nodes of
## a scene that enters the tree are: a parent cannot let a child go until then. True if it puts `then` off. `then` does
## not run if what it was given was freed meanwhile.
func _wait_for_parent(control: Control, then: Callable) -> bool:
	var parent := control.get_parent()
	if parent == null or not parent.is_inside_tree() or parent.is_node_ready():
		return false
	var go_on := func() -> void:
		for given: Variant in then.get_bound_arguments():
			if typeof(given) == TYPE_OBJECT and not is_instance_valid(given):
				return
		then.call()
	parent.ready.connect(go_on, CONNECT_ONE_SHOT)
	return true


## The name of a place of the HUD for what `place()` was given: a name, however it is written, or a Corner.
func _place_name(where: Variant) -> String:
	if where is int:
		match where:
			CORNER_TOP_RIGHT:
				return "top_right"
			CORNER_BOTTOM_LEFT:
				return "bottom_left"
			CORNER_BOTTOM_RIGHT:
				return "bottom_right"
		return "top_left"
	var name := str(where).to_lower().strip_edges().replace("-", "_").replace(" ", "_").replace("centre", "center").replace("middle", "center")
	name = {"top_center": "top", "center_top": "top", "bottom_center": "bottom", "center_bottom": "bottom", "center_left": "left", "left_center": "left",
		"center_right": "right", "right_center": "right", "topleft": "top_left", "topright": "top_right", "bottomleft": "bottom_left", "bottomright": "bottom_right"}.get(name, name)
	if not _hud.stacks.has(name):
		push_warning("WasdUi: no place named %s; the places are %s." % [where, ", ".join(Places.PLACES)])
		return "top_left"
	return name


## Where a place of the game is on the screen: of a node, or of a Vector3 or a Vector2 in the world, moved by an
## offset of the same kind. Null for what is behind the camera or is no place.
func _on_screen(at: Variant, offset: Variant) -> Variant:
	var view := get_viewport()
	if at is Node3D:
		at = (at as Node3D).global_position
	elif at is Node2D:
		at = (at as Node2D).global_position
	elif at is Control:
		at = (at as Control).get_global_rect().get_center()
	if at is Vector3:
		var camera := view.get_camera_3d()
		var point: Vector3 = at + (offset if offset is Vector3 else Vector3.ZERO)
		if camera == null or camera.is_position_behind(point):
			return null
		return camera.unproject_position(point)
	if at is Vector2:
		return view.get_canvas_transform() * ((at as Vector2) + (offset if offset is Vector2 else Vector2.ZERO))
	return null


func _show_screen(options: Dictionary, defaults: Dictionary) -> WasdScreen:
	var made := WasdScreen.new()
	var merged := defaults.duplicate()
	merged.merge(options, true)
	made.options = merged
	open(made, 0.0 if merged.get("background") != null else float(merged.get("dim", 0.5)), "fill")
	return made


## Asks with a panel of a text and buttons, and returns the index of the button pressed; Escape presses the first.
func _ask(title: String, text: String, answers: Array) -> int:
	var box := WasdPanel.new()
	box.title = title
	box.width = 400.0
	box.back = "0"
	box.set_meta(&"wasd_unanswered", box.pressed.emit.bind(box.back))
	open(box, 0.6)
	box.text(text)
	var line := HBoxContainer.new()
	line.alignment = BoxContainer.ALIGNMENT_END
	line.add_theme_constant_override(&"separation", roundi(10.0 * _scale))
	for index: int in answers.size():
		var made := button(str(answers[index]), "", "accent" if index == answers.size() - 1 else "")
		made.custom_minimum_size.x = roundf(110.0 * _scale)
		made.pressed.connect(box.pressed.emit.bind(str(index)))
		line.add_child(made)
	box.add(line)
	_focus_wanted[box.get_instance_id()] = line.get_child(line.get_child_count() - 1).get_instance_id()
	var picked: String = await box.pressed
	close(box)
	return int(picked)


func _settings_row(made: WasdPanel, text: String, control: Control) -> void:
	var line := HBoxContainer.new()
	var words := Label.new()
	words.text = text
	words.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	line.add_child(words)
	if control is Range:
		control.custom_minimum_size.x = roundf(200.0 * _scale)
	control.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	line.add_child(control)
	made.add(line)


func _set_volume(share: float, bus: String) -> void:
	var index := AudioServer.get_bus_index(bus)
	if index >= 0:
		AudioServer.set_bus_mute(index, share <= 0.001)
		AudioServer.set_bus_volume_db(index, linear_to_db(maxf(share, 0.001)))
	_config.set_value("volume", bus, share)
	_config.save(SAVED)
	setting_changed.emit("volume:" + bus, share)


func _set_fullscreen(whole: bool) -> void:
	get_window().mode = Window.MODE_FULLSCREEN if whole else Window.MODE_WINDOWED
	setting_changed.emit("fullscreen", whole)


func _set_setting(value: Variant, id: String) -> void:
	_config.set_value("game", id, value)
	_config.save(SAVED)
	setting_changed.emit(id, value)


## Puts the volumes back that the player set on the settings panel in an earlier run.
func _put_volumes_back() -> void:
	if not _config.has_section("volume"):
		return
	for bus: String in _config.get_section_keys("volume"):
		var index := AudioServer.get_bus_index(bus)
		var share := float(_config.get_value("volume", bus, 1.0))
		if index >= 0:
			AudioServer.set_bus_mute(index, share <= 0.001)
			AudioServer.set_bus_volume_db(index, linear_to_db(maxf(share, 0.001)))


func _build_say() -> void:
	var box := PanelContainer.new()
	# The lines that await this box hear their answer from it, and -1 if it closes with its scene unanswered: a box
	# built after it awaits answers of its own.
	box.add_user_signal(&"answered", [{"name": "index", "type": TYPE_INT}])
	box.set_meta(&"wasd_unanswered", box.emit_signal.bind(&"answered", -1))
	var line := HBoxContainer.new()
	line.add_theme_constant_override(&"separation", roundi(18.0 * _scale))
	var portrait := TextureRect.new()
	portrait.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	portrait.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	portrait.custom_minimum_size = Vector2.ONE * roundf(104.0 * _scale)
	line.add_child(portrait)
	var column := VBoxContainer.new()
	column.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	column.add_theme_constant_override(&"separation", roundi(6.0 * _scale))
	var speaker := Label.new()
	speaker.theme_type_variation = &"HeaderSmall"
	speaker.add_theme_color_override(&"font_color", color("accent") if (_look_values()["panel"] as Color).get_luminance() < 0.5 else color("accent").darkened(0.2))
	column.add_child(speaker)
	var words := Label.new()
	words.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	words.custom_minimum_size = Vector2(roundf(280.0 * _scale), roundf(float(size_of("body")) * 2.9))
	words.size_flags_vertical = Control.SIZE_EXPAND_FILL
	column.add_child(words)
	var answers := VBoxContainer.new()
	answers.add_theme_constant_override(&"separation", roundi(6.0 * _scale))
	column.add_child(answers)
	var more := _picture("chevron-down", "muted", 20.0)
	if more == null:
		more = TextureRect.new()
	more.size_flags_horizontal = Control.SIZE_SHRINK_END
	column.add_child(more)
	line.add_child(column)
	box.add_child(line)
	_say_box = box
	_say_speaker = speaker
	_say_words = words
	_say_portrait = portrait
	_say_answers = answers
	_say_more = more


## The line that `say()` writes is all there: its answers show, or the mark that there is more.
func _say_typed() -> void:
	_say_typing = false
	_say_words.visible_characters = -1
	if _say_choices.is_empty():
		_say_waiting = true
		_say_more.modulate.a = 1.0
		return
	for index: int in _say_choices.size():
		var made := button(str(_say_choices[index]))
		made.alignment = HORIZONTAL_ALIGNMENT_LEFT
		made.pressed.connect(_say_answer.bind(index))
		_say_answers.add_child(made)
	(_say_answers.get_child(0) as Control).grab_focus.call_deferred()


## The player read on, with -1, or picked the answer of an index. The lines that await the box go on before `said`
## tells of it, so that a line said at once in reply awaits an answer of its own.
func _say_answer(index: int) -> void:
	if _say_box != null and is_instance_valid(_say_box):
		_say_box.emit_signal(&"answered", index)
	said.emit(index)


func _end_say(turn: int) -> void:
	if turn == _say_turn and _say_box != null and is_instance_valid(_say_box):
		close(_say_box)
		_say_box = null


## A button of the game, as it comes into the tree or as WasdUi gets ready: it tells of the pointer and the press, and
## answers them with a small movement.
func _on_node_added(node: Node) -> void:
	if node is Container and _stage.visible:
		# A row or a grid that a menu that is open fills anew.
		_stage.adopt(node as Container)
	var made := node as BaseButton
	# A button that comes into the tree again, as one of a menu that opens a second time, is heard already, and its
	# signals stay connected once.
	if made == null or made.button_down.is_connected(_on_button):
		return
	var id := made.get_instance_id()
	made.mouse_entered.connect(_on_button.bind(id, "hover"))
	made.focus_entered.connect(_on_button.bind(id, "hover"))
	made.button_down.connect(_on_button.bind(id, "press"))


func _on_button(id: int, kind: String) -> void:
	var made := instance_from_id(id) as BaseButton
	if made == null or made.disabled or not made.is_visible_in_tree():
		return
	cue.emit(kind)
	if not motion or made.has_meta(&"wasd_still") or made is CheckBox or made is CheckButton or made is LinkButton or made is TextureButton:
		return
	var moving: Tween = made.get_meta(&"wasd_moving") if made.has_meta(&"wasd_moving") else null
	if moving != null and moving.is_valid():
		moving.kill()
	elif not made.scale.is_equal_approx(Vector2.ONE):
		# The game scales this button itself.
		return
	var pivot := made.pivot_offset
	made.pivot_offset = made.size * 0.5
	made.scale = Vector2.ONE * (0.955 if kind == "press" else 1.035)
	moving = made.create_tween()
	moving.tween_property(made, ^"scale", Vector2.ONE, 0.16).set_ease(Tween.EASE_OUT).set_trans(Tween.TRANS_BACK)
	moving.tween_callback(made.set.bind(&"pivot_offset", pivot))
	made.set_meta(&"wasd_moving", moving)


## Plays the sound of something that happened in the interface: the game's own, or WasdUi's if `sounds` is on.
func _play(kind: String) -> void:
	var stream: AudioStream = _own_sounds.get(kind)
	if stream == null:
		if _own_sounds.has(kind) or not sounds:
			return
		stream = Sounds.blip(kind, str(_look_values().get("frame", "soft")))
	if stream == null or sound_volume <= 0.0:
		return
	if _voices.is_empty():
		for index: int in 4:
			var voice := AudioStreamPlayer.new()
			if AudioServer.get_bus_index(&"UI") >= 0:
				voice.bus = &"UI"
			add_child(voice)
			_voices.append(voice)
	_voice = (_voice + 1) % _voices.size()
	var player := _voices[_voice]
	player.stream = stream
	player.volume_db = linear_to_db(clampf(sound_volume, 0.001, 1.0))
	player.play()


## What `audit()` and the check leave out: the sheets that WasdUi draws over the game itself.
func _unchecked() -> Array[Node]:
	return [_hurt, _cover, _pops, _banners, _plates]


## The open menus that need more room than the screen leaves them, which their frames scroll, as findings of the check.
func _crowded() -> Array[Dictionary]:
	var found: Array[Dictionary] = []
	for entry: Array in _stage.crowded():
		var menu: Control = entry[0]
		var needs: Vector2 = entry[1]
		var room: Vector2 = entry[2]
		var path := str(menu.get_path()).trim_prefix("/root/")
		var tall := needs.y > room.y + 0.5
		found.append({"kind": "crowded", "path": path, "sure": true, "key": "crowded|" + path,
			"text": "%s needs %d px of %s, and the screen leaves it %d, so it scrolls and part of it is out of sight. Make it smaller: give the part that grows, such as a list or a grid, a ScrollContainer with vertical_scroll_mode = SCROLL_MODE_MAXIMIZE_FIRST and a custom_maximum_size, show fewer things at a time, or set groups side by side." % [
				Audit._name(menu), roundi(needs.y if tall else needs.x), "height" if tall else "width", roundi(room.y if tall else room.x)]})
	return found


## In a debug build, reports as an error what has been wrong on screen for two checks in a row: once each, and three
## at the most at a time.
func _check() -> void:
	if not checks or not is_inside_tree():
		return
	var found := _crowded()
	found.append_array(Audit.run(get_tree().root, get_viewport().get_visible_rect(), _scale, false, _unchecked()))
	var now := {}
	var told := 0
	for finding: Dictionary in found:
		if not finding.get("sure", false):
			continue
		var key: String = finding["key"]
		now[key] = true
		if _found_before.has(key) and not _told.has(key) and told < 3:
			_told[key] = true
			told += 1
			push_error("WasdUi check: %s (WasdUi.audit() lists everything on screen; WasdUi.checks = false turns this check off.)" % finding["text"])
	_found_before = now


## Notes a part of the HUD that was placed or set, to tie it to the scene it goes with once the code that did so has
## run: a scene that the game adds by hand is the current one only then, and until then a part goes with the scene
## it was tied to before. Not while the game starts and no node of the first scene is ready: the game's autoloads
## get ready then, and what they place stays for the whole game.
func _note_placed(part: Control) -> void:
	if not is_inside_tree() or _placed.has(part.get_instance_id()):
		return
	var scene := get_tree().current_scene
	if scene != null and Engine.get_process_frames() == 0:
		# The first of a scene's nodes to get ready is the one that a walk down its first children ends at.
		var first: Node = scene
		while first.get_child_count(true) > 0:
			first = first.get_child(0, true)
		if not first.is_node_ready():
			return
	if not _tie_queued:
		_tie_queued = true
		_tie_placed.call_deferred()
	_placed.append(part.get_instance_id())


## Ties the parts noted since the last time to the scene that is current now: they leave when it leaves the tree, and
## come back if it does. While the game changes its scene there is none, from the moment the old one leaves until the
## new one is in: the parts wait for the new one, or for a part placed later, which ties them all to the scene that is
## current then.
func _tie_placed() -> void:
	_tie_queued = false
	if not is_inside_tree() or _placed.is_empty():
		return
	var scene := get_tree().current_scene
	if scene == null or not scene.is_inside_tree():
		if not get_tree().scene_changed.is_connected(_tie_placed):
			get_tree().scene_changed.connect(_tie_placed, CONNECT_ONE_SHOT)
		return
	for id: int in _placed:
		var part := instance_from_id(id) as Control
		if part != null:
			part.set_meta(&"wasd_scene", scene.get_instance_id())
	_placed = []
	if not scene.tree_exited.is_connected(_scene_left):
		scene.tree_exited.connect(_scene_left)
	if not scene.tree_entered.is_connected(_end_waits):
		scene.tree_entered.connect(_end_waits)


## A scene that parts of the HUD are tied to has left the tree: as it does when the game changes to another or loads it
## again, which frees it, or when the game takes it out to add it again later. Its parts leave their places at once
## and wait out of the tree until it is back or freed. Not while the game quits.
func _scene_left() -> void:
	if is_inside_tree():
		_take_parts(false)


## Takes parts of the HUD out of their places at once, so that what is placed next stands there alone, and hides the
## prompt: with `all`, those of every scene and those not yet tied to one, which are freed, and otherwise those whose
## scene has left the tree, which wait out of the tree for it. A part with the meta "wasd_kept" stays, and so does what
## was never tied to a scene.
func _take_parts(all: bool) -> void:
	for part: Node in _root.find_children("*", "Control", true, false):
		var tied := part.has_meta(&"wasd_scene")
		var noted := _placed.has(part.get_instance_id())
		if part.has_meta(&"wasd_kept") or not (tied or (all and noted)):
			continue
		var scene := int(part.get_meta(&"wasd_scene", 0))
		if not all:
			var left := instance_from_id(scene) as Node
			if left != null and left.is_inside_tree():
				continue
		if all and noted:
			_placed.erase(part.get_instance_id())
		if part == _prompt:
			# It shows again when the game shows it.
			_prompt.remove_meta(&"wasd_scene")
			if _prompt_fade != null:
				_prompt_fade.kill()
			_prompt.hide()
			continue
		var holder := part.get_parent()
		var waits := [part.get_instance_id(), holder.get_instance_id(), part.get_index(), "", []]
		if part == _hints:
			waits[3] = "hints"
			waits[4] = _hint_pairs
			_hints = null
			_hint_pairs = []
		elif part == _feed:
			waits[3] = "feed"
			_feed = null
		holder.remove_child(part)
		if all:
			part.queue_free()
		elif _away.has(scene):
			_away[scene].append(waits)
		else:
			_away[scene] = [waits]


## Ends the wait of the parts of the HUD whose scene left the tree, where the scene is back or freed: they go back where
## they stood, in their order, or are freed with it. The hints and the feed come back unless the game has set others
## since that still show. A part that the game freed or placed elsewhere meanwhile stays as it is.
func _end_waits() -> void:
	for scene: int in _away.keys():
		var waited := instance_from_id(scene) as Node
		if waited != null and not waited.is_inside_tree():
			continue
		var waiting: Array = _away[scene]
		_away.erase(scene)
		# The last one taken out goes back first, so that each finds its place among those that stood before it.
		for index: int in range(waiting.size() - 1, -1, -1):
			var waits: Array = waiting[index]
			var part := instance_from_id(int(waits[0])) as Control
			if part == null or part.get_parent() != null:
				continue
			var holder := instance_from_id(int(waits[1])) as Node
			var replaced: bool = (waits[3] == "hints" and is_instance_valid(_hints)) or (waits[3] == "feed" and is_instance_valid(_feed))
			if waited == null or holder == null or replaced:
				part.queue_free()
				continue
			holder.add_child(part)
			holder.move_child(part, mini(int(waits[2]), holder.get_child_count() - 1))
			if waits[3] == "hints":
				_hints = part as HFlowContainer
				_hint_pairs = waits[4]
				# In the look that is on now.
				_fill_hints()
			elif waits[3] == "feed":
				_feed = part as VBoxContainer


## Moves a menu under WasdUi, and remembers where it came from and what closes it: the scene that is current now, and
## the parent it had.
func _take(menu: Control) -> void:
	var id := menu.get_instance_id()
	var home := menu.get_parent()
	var record := {"home": 0, "ties": []}
	if home != null:
		# Moved out of its scene, the menu and its parts lose the owner the scene gave them, and with it their `%` names.
		var owned := []
		var parts: Array[Node] = menu.find_children("*", "", true, false)
		parts.append(menu)
		for part: Node in parts:
			if part.owner != null and part.owner != menu and not menu.is_ancestor_of(part.owner):
				owned.append([part.get_instance_id(), part.owner.get_instance_id()])
		# What showing the menu changes: the stage sets its anchors to 0, its offsets, and its pivot, and turns it back
		# to none, and opening it scales it.
		var layout := []
		for side: Side in SIDES:
			layout.append(menu.get_anchor(side))
		for side: Side in SIDES:
			layout.append(menu.get_offset(side))
		layout.append_array([menu.rotation, menu.scale, menu.pivot_offset])
		record = {
			"home": home.get_instance_id(), "index": menu.get_index(), "visible": menu.visible, "owned": owned,
			"layout": layout, "ties": [],
		}
		home.remove_child(menu)
		if menu.get_parent() != null:
			# A parent that is getting its children ready keeps them, as Godot's error says.
			return
	_stage.hold(menu)
	var ties: Array[Node] = []
	for tie: Node in [get_tree().current_scene, home]:
		if tie != null and tie.is_inside_tree() and not ties.has(tie):
			ties.append(tie)
	for tie: Node in ties:
		# A Callable of its own for each menu: a signal takes a method once, whatever arguments are bound to it.
		var tie_id := tie.get_instance_id()
		var ends := func() -> void: _left(id, tie_id)
		tie.tree_exited.connect(ends)
		(record["ties"] as Array).append([tie_id, ends])
	_homes[id] = record


## Closes a menu as `close()` describes; `scene` is the instance id of the scene that the pointer goes back for.
func _close(menu: Control, keep: bool, scene: int) -> void:
	var id := menu.get_instance_id()
	var held := get_viewport().gui_get_focus_owner()
	var was_in_menu := held == null or held == menu or menu.is_ancestor_of(held)
	var record := _untie(id)
	_stop_arriving(id)
	if _stage.holds(menu):
		_stage.let_go(menu)
		cue.emit("close")
		if not keep:
			menu.queue_free()
		elif int(record.get("home", 0)) != 0:
			_put_back(menu, record)
	_free_focus(menu)
	_closed(id, was_in_menu, scene)


## Ends the closing of a menu, by its instance id, once it is out of its frame: the menus left take their order; once
## none is left, the mouse pointer goes back for the scene whose instance id is `scene`; and if the focus was in the
## menu or nowhere (`refocus`), it goes to the control that had it before the menu opened, or else to the first
## control of the menu still open beneath.
func _closed(id: int, refocus: bool, scene: int) -> void:
	var back := instance_from_id(_focus_before.get(id, 0)) as Control
	_focus_before.erase(id)
	_dims.erase(id)
	_focus_rules.erase(id)
	_rank()
	var left := _stage.menus()
	if left.is_empty():
		if _pointer_shown:
			_give_pointer_back.call_deferred(scene)
	elif not _focusable(back) or not _stage.is_ancestor_of(back):
		back = _first_focus(left[-1])
	if refocus and back != null:
		_give_focus.call_deferred(back.get_instance_id(), 0)


## Sets the open menus in their order: the shade stands under the uppermost one, as dark as that one asked for, and
## the menus beneath it take no focus until they are uppermost again, so that an arrow key does not leave a dialog
## for the menu under it.
func _rank() -> void:
	var open_now := _stage.menus()
	_stage.visible = not open_now.is_empty()
	_shade_hud()
	if open_now.is_empty():
		return
	var top := open_now[-1]
	_stage.move_child(_dim, -1)
	_stage.move_child(_stage.frame_of(top), -1)
	_dim.color = Color(0, 0, 0, _dims.get(top.get_instance_id(), 0.55))
	for menu: Control in open_now:
		if menu == top:
			_free_focus(menu)
		elif not _focus_rules.has(menu.get_instance_id()):
			_focus_rules[menu.get_instance_id()] = menu.focus_behavior_recursive
			menu.focus_behavior_recursive = Control.FOCUS_BEHAVIOR_DISABLED


## Fades the places of the HUD, the prompt, banners, and the toasts that show out while a menu that dims the game is
## open, so that none of them stands beside the menu or half under it, and in again once none is. The toasts leave
## their column until then, so that those that come while the menu is open, over it, stand at its top.
func _shade_hud() -> void:
	var under := false
	for menu: Control in _stage.menus():
		under = under or float(_dims.get(menu.get_instance_id(), 0.0)) > 0.0
	if under == _hud_hidden:
		return
	_hud_hidden = under
	if _hud_fade != null:
		_hud_fade.kill()
	var to := 0.0 if under else 1.0
	var parts: Array[Control] = [_banners]
	parts.append_array(_hud.stacks.values())
	if _prompt.visible:
		parts.append(_prompt)
	var toasts: Array[Control] = []
	for holder: Node in _toasts.get_children():
		if holder.is_queued_for_deletion() or holder.has_meta(&"wasd_shaded") == under:
			continue
		toasts.append(holder as Control)
		if under:
			holder.set_meta(&"wasd_shaded", true)
		else:
			holder.remove_meta(&"wasd_shaded")
			(holder as Control).visible = true
	parts.append_array(toasts)
	if not motion:
		for part: Control in parts:
			part.modulate.a = to
		if under:
			_tuck(toasts)
		return
	_hud_fade = create_tween().set_parallel(true)
	for part: Control in parts:
		_hud_fade.tween_property(part, ^"modulate:a", to, 0.15)
	if under:
		_hud_fade.chain().tween_callback(_tuck.bind(toasts))


## Takes faded toasts out of their column, while those whose time is up are freed by their own tween.
func _tuck(toasts: Array[Control]) -> void:
	for holder: Variant in toasts:
		if is_instance_valid(holder) and (holder as Control).has_meta(&"wasd_shaded"):
			(holder as Control).visible = false


## Lets a menu take the focus again as it did before another stood over it.
func _free_focus(menu: Control) -> void:
	var id := menu.get_instance_id()
	if _focus_rules.has(id):
		menu.focus_behavior_recursive = _focus_rules[id]
		_focus_rules.erase(id)


func _stop_arriving(id: int) -> void:
	var arrive: Tween = _arriving.get(id)
	_arriving.erase(id)
	if arrive != null and arrive.is_valid():
		arrive.kill()


## Puts a menu back where `open()` took it from, as it was there; one whose parent is gone stays out of the tree.
func _put_back(menu: Control, record: Dictionary) -> void:
	var home := instance_from_id(int(record["home"])) as Node
	if home == null:
		return
	home.add_child(menu)
	home.move_child(menu, mini(int(record["index"]), home.get_child_count() - 1))
	menu.visible = record["visible"]
	# The anchors first, since the offsets count from them.
	var layout: Array = record["layout"]
	for index: int in SIDES.size():
		menu.set_anchor(SIDES[index], layout[index], true)
	for index: int in SIDES.size():
		menu.set_offset(SIDES[index], layout[SIDES.size() + index])
	menu.rotation = layout[8]
	menu.scale = layout[9]
	menu.pivot_offset = layout[10]
	for pair: Array in record["owned"]:
		var part := instance_from_id(int(pair[0])) as Node
		var owned_by := instance_from_id(int(pair[1])) as Node
		if part != null and owned_by != null and owned_by.is_ancestor_of(part):
			part.owner = owned_by


## Forgets where a menu came from and what closes it, and returns what was remembered.
func _untie(id: int) -> Dictionary:
	var record: Dictionary = _homes.get(id, {})
	_homes.erase(id)
	for tie: Array in record.get("ties", []):
		var node := instance_from_id(int(tie[0])) as Node
		if node != null and node.tree_exited.is_connected(tie[1]):
			node.tree_exited.disconnect(tie[1])
	return record


## A menu left its frame without `close()`: the game freed it or moved it. It closes once that is done.
func _menu_left(id: int) -> void:
	_left.call_deferred(id, 0)


## A node that an open menu is tied to, by instance id, has left the tree, as a scene does when the game changes to
## another, or the menu left its frame without `close()` (`tie` 0): the menu closes. One that had a parent goes back
## there, as `close(menu, true)` puts it, and is freed with that scene if it was in it; one made in code is freed, as
## `close(menu)` frees it, and a dialog of WasdUi's that is still awaited first answers as `_answer_later()` tells. One
## that the game freed gives back the focus that was in it and the pointer, as `close()` does. The pointer stays as it
## is when the scene went: the scene the game changes to sets its own.
func _left(id: int, tie: int) -> void:
	if not is_inside_tree():
		# The game is quitting.
		return
	var scene := get_tree().current_scene
	var scene_id := scene.get_instance_id() if scene != null else tie
	var menu := instance_from_id(id) as Control
	if menu == null:
		# The game freed the menu while it was open, and with it the focus if that was in the menu.
		_untie(id)
		_stop_arriving(id)
		_closed(id, get_viewport().gui_get_focus_owner() == null, scene_id)
		return
	var record: Dictionary = _homes.get(id, {})
	var unanswered := menu.has_meta(&"wasd_unanswered")
	_close(menu, int(record.get("home", 0)) != 0 or unanswered, scene_id)
	if unanswered:
		if menu == _say_box:
			# The next line builds a box of its own.
			_say_box = null
			_say_typing = false
			_say_waiting = false
		_answer_later(menu, tie)


## Answers a dialog of WasdUi's that closed with its scene before the player answered it, as no answer does: a
## question as Escape would, and cards and dialogue with -1; then frees it. It waits until that scene is freed, as a
## change of scene frees it, or is back in the tree, so that the code that awaits the dialog goes on if it outlives
## the scene, as an autoload's does, and never runs out of the tree if it went with it.
func _answer_later(menu: Control, scene: int) -> void:
	while is_inside_tree():
		var gone := instance_from_id(scene) as Node
		if gone == null or gone.is_inside_tree():
			break
		await get_tree().process_frame
	if is_instance_valid(menu) and is_inside_tree():
		(menu.get_meta(&"wasd_unanswered") as Callable).call()
	if is_instance_valid(menu):
		menu.queue_free()


## Gives the focus to the first control of an open menu that takes it, as `_give_focus()` does.
func _focus_first(id: int) -> void:
	var menu := instance_from_id(id) as Control
	if menu == null or not _stage.holds(menu):
		return
	var wanted := instance_from_id(_focus_wanted.get(id, 0)) as Control
	_focus_wanted.erase(id)
	var first := wanted if _focusable(wanted) else _first_focus(menu)
	if first != null:
		_give_focus(first.get_instance_id(), id)


## The control of a menu that takes the focus first: the next in focus order if the menu itself takes the focus, and
## otherwise the first of its controls that shows and takes the focus, a button, a slider, or a field, but no button
## that is disabled; none of `refused`.
func _first_focus(menu: Control, refused: Array[Control] = []) -> Control:
	var first := menu.find_next_valid_focus() if _focusable(menu) else null
	if first != null and not refused.has(first):
		return first
	for part: Node in menu.find_children("*", "Control", true, false):
		var control := part as Control
		if _focusable(control) and not refused.has(control) and not (control is BaseButton and (control as BaseButton).disabled):
			return control
	return null


## Whether a control can take the focus: it is there, in the tree, shown, and takes the focus, and in no menu that
## another stands over. A control that takes it only for a screen reader, as a RichTextLabel, a LinkButton, a
## MenuButton, and a scroll bar do unless the game sets them otherwise, takes it only while a screen reader runs.
func _focusable(control: Control) -> bool:
	if control == null or not control.is_inside_tree() or not control.is_visible_in_tree():
		return false
	var mode := control.get_focus_mode_with_override()
	return mode == Control.FOCUS_ALL or mode == Control.FOCUS_CLICK or (mode == Control.FOCUS_ACCESSIBILITY and control.get_tree().is_accessibility_enabled())


## Gives the focus to a control, by its instance id, if it can still take it, if the game has not given the focus
## meanwhile (to a control of the menu whose instance id is `menu`, or, for 0, to any control), and if, while menus
## are open, the control is in one of them. A control that does not keep the focus, as one that lets it go as it gets
## it, passes it on to the next control of the uppermost menu that takes it, unless the focus went to another control.
func _give_focus(id: int, menu: int) -> void:
	var held := get_viewport().gui_get_focus_owner()
	var opened := instance_from_id(menu) as Node
	if held != null and (opened == null or opened == held or opened.is_ancestor_of(held)):
		return
	var control := instance_from_id(id) as Control
	var refused: Array[Control] = []
	while _focusable(control) and (not _stage.visible or _stage.is_ancestor_of(control)):
		control.grab_focus()
		var now := get_viewport().gui_get_focus_owner()
		if control.has_focus() or (now != null and now != held):
			return
		refused.append(control)
		var open_now := _stage.menus()
		control = _first_focus(open_now[-1], refused) if not open_now.is_empty() else null


## Gives the mouse pointer back as the game had it before the first menu showed it, as `close()` describes; `scene` is
## the instance id of the scene that was current when the last menu closed.
func _give_pointer_back(scene: int) -> void:
	if _stage.visible or not _pointer_shown:
		return
	_pointer_shown = false
	var current := get_tree().current_scene
	var same_scene := (current.get_instance_id() if current != null else 0) == scene
	var browser_capture := _pointer_before == Input.MOUSE_MODE_CAPTURED and OS.has_feature("web")
	if same_scene and Input.mouse_mode == _pointer_while and not browser_capture:
		Input.mouse_mode = _pointer_before


func _set_look(to: String) -> void:
	if to != "" and not WasdUiLooks.LOOKS.has(to):
		push_warning("WasdUi: no look named %s; the looks are %s." % [to, ", ".join(WasdUiLooks.names())])
		to = "clean"
	look = to
	if is_inside_tree():
		_apply()


func _set_accent(to: Variant) -> void:
	accent = to
	if is_inside_tree():
		_apply()


func _set_font(to: Font) -> void:
	font = to
	if is_inside_tree():
		_apply()


func _set_display_font(to: Font) -> void:
	display_font = to
	if is_inside_tree():
		_apply()


func _set_scale_by(to: float) -> void:
	scale_by = maxf(to, 0.0)
	if is_inside_tree():
		_apply()

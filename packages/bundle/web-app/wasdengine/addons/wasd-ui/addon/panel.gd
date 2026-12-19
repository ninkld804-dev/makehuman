# SPDX-License-Identifier: CC0-1.0
# A panel with a title, filled a line at a time: rows of a word and its value, rows that the player chooses, a list
# of things to do with their check marks, text, buttons. In a place of the HUD it is small and quiet; opened as a
# menu it is a panel of the look with a header.
class_name WasdPanel
extends PanelContainer

## The player pressed one of the panel's buttons: the id it was given.
signal pressed(id: String)

## The words over the panel; empty for none.
@export var title := "": set = _set_title
## Small and quiet, for a place of the HUD: WasdUi sets it for a panel that it places.
@export var compact := false: set = _set_compact
## The panel's width in pixels at a scale of 1; 0 lets what it holds decide.
@export var width := 0.0: set = _set_width
## The id that Escape, or B or Start on a gamepad, presses while the panel is the uppermost menu: `pressed` tells of
## it as of a click on a button. Empty for none.
@export var back := ""

var _column := VBoxContainer.new()
var _title := Label.new()
## The lines that have an id, by it.
var _lines: Dictionary[String, Control] = {}


func _init() -> void:
	_column.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(_column)
	_title.visible = false
	_column.add_child(_title)


func _ready() -> void:
	_fit()
	var kit := WasdUiKit.of(self)
	if kit != null:
		kit.look_changed.connect(_fit)


## A row of a word and its value: `row("kills", "Enemies", "12")`. Calling it again with the same id changes that
## row. `icon` is the name of an icon of WasdUi.
func row(id: String, text: String, value: Variant = "", icon := "") -> void:
	var line := _line(id, "row") as HBoxContainer
	(line.get_node(^"Text") as Label).text = text
	var shown := line.get_node(^"Value") as Label
	shown.text = str(value)
	shown.visible = shown.text != ""
	_set_picture(line, icon, null)


## A thing to do, with a mark when it is done: `check("key", "Find the key")`, later `check("key", "Find the key",
## true)`. One that is done goes quiet.
func check(id: String, text: String, done := false) -> void:
	var line := _line(id, "row") as HBoxContainer
	var words := line.get_node(^"Text") as Label
	words.text = text
	words.theme_type_variation = &"MutedLabel" if done else &""
	words.modulate.a = 0.6 if done else 1.0
	(line.get_node(^"Value") as Label).visible = false
	_set_picture(line, "circle-check" if done else "circle", "good" if done else "muted")


## A row that the player chooses, as a thing of an inventory, a good of a shop, or a level: `item("potion", "Potion",
## 30, "flask-round")`. It takes the focus as a button does and emits `pressed` with its id, and `value` stands at its
## right, as a price or a count. Calling it again with the same id changes that row. It returns the Button: set
## `disabled` on a row that cannot be chosen now.
func item(id: String, text: String, value: Variant = "", icon := "") -> Button:
	var made: Button = null
	if _lines.has(id) and is_instance_valid(_lines[id]):
		if _lines[id].has_meta(&"wasd_item"):
			made = _lines[id] as Button
		else:
			_lines[id].queue_free()
	if made == null:
		made = Button.new()
		made.name = "Item_" + id.validate_node_name()
		made.theme_type_variation = &"RowButton"
		made.alignment = HORIZONTAL_ALIGNMENT_LEFT
		# A row of a list keeps its size under the pointer, where a button of a menu grows.
		made.set_meta(&"wasd_still", true)
		var shown := Label.new()
		shown.name = "Value"
		shown.theme_type_variation = &"Number"
		shown.mouse_filter = Control.MOUSE_FILTER_IGNORE
		made.add_child(shown)
		made.pressed.connect(func() -> void: pressed.emit(id))
		# A row that cannot be chosen dims its value with its words.
		made.draw.connect(func() -> void: shown.modulate.a = 0.42 if made.disabled else 1.0)
		_column.add_child(made)
		_lines[id] = made
	made.text = text
	made.set_meta(&"wasd_item", [str(value), icon])
	_size_line(made)
	return made


## A paragraph of text; with an id, calling it again changes it.
func text(words: String, id := "") -> Label:
	var line := _line(id, "text") as Label
	line.text = words
	return line


## A line across the panel.
func line() -> void:
	_column.add_child(HSeparator.new())


## A button that emits `pressed` with its id. `kind` is "accent" for the one that matters, "quiet" for one that is
## only its words, or empty; `icon` is the name of an icon of WasdUi. Calling it again with the same id puts the new
## button in the place of the line that had the id, and gives it the focus if that line had it.
func button(id: String, text: String, kind := "", icon := "") -> Button:
	var kit := WasdUiKit.of(self)
	var made: Button = kit.button(text, icon, kind) if kit != null else Button.new()
	if kit == null:
		made.text = text
	made.pressed.connect(func() -> void: pressed.emit(id))
	_column.add_child(made)
	var old: Control = _lines[id] if _lines.has(id) and is_instance_valid(_lines[id]) else null
	var focused := old != null and old.has_focus()
	if old != null:
		if old.get_parent() == _column:
			_column.move_child(made, old.get_index())
			_column.remove_child(old)
		old.queue_free()
	made.name = "Button_" + id.validate_node_name()
	_lines[id] = made
	if focused:
		made.grab_focus()
	return made


## Puts a control of the game's own into the panel, under what is there. It keeps the text sizes that it has.
func add(control: Control) -> void:
	if control.get_parent() != null:
		control.get_parent().remove_child(control)
	_column.add_child(control)


## Takes a line with an id away, also one that the game freed itself.
func remove(id: String) -> void:
	if _lines.has(id):
		if is_instance_valid(_lines[id]):
			_lines[id].queue_free()
		_lines.erase(id)


## Empties the panel of everything but its title.
func clear() -> void:
	for child: Node in _column.get_children():
		if child != _title:
			_column.remove_child(child)
			child.queue_free()
	_lines.clear()


## The line with an id, made if there is none: a "row" of a picture, a word, and a value, or a "text". A line of
## another kind that has the id, such as an item, a button, or a text asked for as a row, gives its place to a new one.
func _line(id: String, kind: String) -> Control:
	var old: Control = _lines[id] if id != "" and _lines.has(id) and is_instance_valid(_lines[id]) else null
	if old != null and old.has_meta(&"wasd_line") and (old is Label) == (kind == "text"):
		return old
	var made: Control
	if kind == "text":
		var words := Label.new()
		words.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		words.custom_minimum_size.x = 160.0
		made = words
	else:
		var row := HBoxContainer.new()
		var picture := TextureRect.new()
		picture.name = "Picture"
		picture.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
		picture.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
		picture.visible = false
		row.add_child(picture)
		var words := Label.new()
		words.name = "Text"
		words.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		row.add_child(words)
		var value := Label.new()
		value.name = "Value"
		value.theme_type_variation = &"Number"
		value.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
		row.add_child(value)
		made = row
	made.mouse_filter = Control.MOUSE_FILTER_IGNORE
	# The panel's own, which `_fit()` sizes; a control that the game added keeps its sizes.
	made.set_meta(&"wasd_line", true)
	_column.add_child(made)
	if old != null:
		if old.get_parent() == _column:
			_column.move_child(made, old.get_index())
			_column.remove_child(old)
		old.queue_free()
	if id != "":
		_lines[id] = made
	_size_line(made)
	return made


func _set_picture(line: HBoxContainer, icon: String, tone: Variant) -> void:
	var kit := WasdUiKit.of(self)
	var picture := line.get_node(^"Picture") as TextureRect
	picture.set_meta(&"wasd_icon", [icon, tone])
	picture.visible = icon != "" and kit != null
	if picture.visible:
		var side := float(kit.size_of("hud" if compact else "body")) * 1.1
		var paint: Variant = kit.color(tone) if tone is String else tone
		picture.texture = kit.icon(icon, paint, side / kit.get_ui_scale())
		picture.custom_minimum_size = Vector2(side, side).round()


## The sizes of a line's text for the panel as it is: smaller in a place of the HUD.
func _size_line(made: Control) -> void:
	var kit := WasdUiKit.of(self)
	if kit == null:
		return
	var text_size := kit.size_of("hud" if compact else "body")
	if made is Button and made.has_meta(&"wasd_item"):
		var chosen := made as Button
		var kept: Array = chosen.get_meta(&"wasd_item")
		var shown := chosen.get_node(^"Value") as Label
		chosen.add_theme_font_size_override(&"font_size", text_size)
		shown.add_theme_font_size_override(&"font_size", text_size)
		shown.text = kept[0]
		shown.visible = shown.text != ""
		chosen.icon = kit.icon(kept[1], null, float(text_size) * 1.1 / kit.get_ui_scale()) if kept[1] != "" else null
		# The value stands at the right inside the row, and the row is wide enough for its words and its value.
		shown.reset_size()
		shown.set_anchors_and_offsets_preset(Control.PRESET_CENTER_RIGHT, Control.PRESET_MODE_MINSIZE, roundi(chosen.get_theme_stylebox(&"normal").get_margin(SIDE_RIGHT)))
		chosen.custom_minimum_size.x = chosen.get_minimum_size().x + (shown.get_minimum_size().x + roundf(16.0 * kit.get_ui_scale()) if shown.visible else 0.0)
	if made is Label:
		made.add_theme_font_size_override(&"font_size", text_size)
	if made is HBoxContainer:
		for part: String in ["Text", "Value"]:
			var words := made.get_node_or_null(part) as Label
			if words != null:
				words.add_theme_font_size_override(&"font_size", text_size)
		var picture := made.get_node_or_null(^"Picture") as TextureRect
		if picture != null and picture.has_meta(&"wasd_icon"):
			var kept: Array = picture.get_meta(&"wasd_icon")
			_set_picture(made as HBoxContainer, kept[0], kept[1])


## Takes the frame, the typefaces, and the sizes that the look and the scale give now.
func _fit() -> void:
	var kit := WasdUiKit.of(self)
	if kit == null:
		return
	var scale := kit.get_ui_scale()
	theme_type_variation = &"HudPanel" if compact else &""
	# In the HUD a panel lets clicks through to the game, as the other parts do; its own buttons still take them.
	mouse_filter = Control.MOUSE_FILTER_IGNORE if compact else Control.MOUSE_FILTER_STOP
	_title.visible = title != ""
	_title.text = kit.cased(title)
	_title.theme_type_variation = &"Caption" if compact else &"HeaderMedium"
	_column.add_theme_constant_override(&"separation", roundi((5.0 if compact else 12.0) * scale))
	custom_minimum_size.x = width * scale
	for child: Node in _column.get_children():
		# Rows, items, and text that the panel made; the title keeps the size of its kind, a header on a menu and a
		# caption in the HUD.
		if child.has_meta(&"wasd_line") or child.has_meta(&"wasd_item"):
			_size_line(child as Control)


func _set_title(to: String) -> void:
	title = to
	if is_inside_tree():
		_fit()


func _set_compact(to: bool) -> void:
	compact = to
	if is_inside_tree():
		_fit()


func _set_width(to: float) -> void:
	width = to
	if is_inside_tree():
		_fit()

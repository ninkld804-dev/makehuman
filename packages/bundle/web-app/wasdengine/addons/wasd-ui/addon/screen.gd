# SPDX-License-Identifier: CC0-1.0
# A whole screen of the game made from a few words: a title screen, a pause, the result of a level. It sets a
# title, what there is to say under it, stars and numbers for a result, and the choices as buttons of one width, over
# a backdrop or over the game. A value of a result too long for a number stands on a line of its own and wraps. A
# screen needs the room of what it says, so on a small screen it scrolls. `WasdUi.title_screen()`, `pause_screen()`,
# and `results_screen()` make one and show it.
class_name WasdScreen
extends Control

## The player chose an item: its id, which for an item given as its words alone is those words in small letters
## with `_` for spaces ("New game" gives "new_game").
signal chosen(id: String)

## What the screen is made of: see `WasdUi.title_screen()`.
var options := {}

var _paused_before := false
var _did_pause := false
var _done := false
var _buttons: Array[Button] = []
## What the screen says, without what stands behind it: it hides while the settings stand over the screen.
var _content: Array[Control] = []
## The parts that take the look and the scale, made once.
var _margin: MarginContainer
var _page: VBoxContainer
var _column: VBoxContainer
var _kicker: Label
var _title: Label
var _subtitle: Label
var _star_row: HBoxContainer
var _stars: Array[TextureRect] = []
var _card: PanelContainer
var _choices: VBoxContainer
var _footer: Label
## The room over and under what the screen says: as much as the screen can spare, from `_tight` up to `_roomy`.
var _roomy := 0
var _tight := 0
## Whether the look changed while the screen stood out of the tree, as one that `WasdUi.close(screen, true)` keeps.
var _stale := false


## Pauses the game each time the screen shows, also when one that `WasdUi.close(screen, true)` kept opens again:
## leaving the tree gave the game back as it was.
func _enter_tree() -> void:
	if options.get("pause", false) and not _did_pause:
		_did_pause = true
		_paused_before = get_tree().paused
		get_tree().paused = true


func _ready() -> void:
	set_meta(&"wasd_where", "fill")
	mouse_filter = Control.MOUSE_FILTER_STOP
	_build()
	var kit := WasdUiKit.of(self)
	if kit != null:
		kit.look_changed.connect(_restyle)


func _notification(what: int) -> void:
	if what == NOTIFICATION_RESIZED:
		_fit()
	elif what == NOTIFICATION_POST_ENTER_TREE and _stale:
		# Once its parts are back in the tree too, so that they read the sizes of the look that is on.
		_stale = false
		_style()


## The look or the scale changed: the screen takes them in place, so that its button with the focus keeps it and
## what the settings hide stays hidden. A screen out of the tree takes them as it comes back.
func _restyle() -> void:
	if is_inside_tree():
		_style()
	else:
		_stale = true


func _exit_tree() -> void:
	if _did_pause and is_inside_tree():
		get_tree().paused = _paused_before
		_did_pause = false


func _input(event: InputEvent) -> void:
	var back: String = options.get("back", "")
	if back != "" and not _done and event.is_action_pressed(&"ui_cancel") and _on_top():
		get_viewport().set_input_as_handled()
		choose(back)


## Chooses an item as the player would: emits `chosen` and, unless the screen was made with `keep`, closes it.
func choose(id: String) -> void:
	var kit := WasdUiKit.of(self)
	if _done or kit == null:
		return
	if id == "options" or id == "settings":
		var panel := kit.settings(options.get("settings", []))
		for part: Control in _content:
			part.visible = false
		if not panel.tree_exited.is_connected(_show_content):
			panel.tree_exited.connect(_show_content, CONNECT_ONE_SHOT)
		return
	var heard := not chosen.get_connections().is_empty()
	# The game's tree, also once the screen has closed and left it.
	var tree := kit.get_tree()
	if not options.get("keep", false):
		_done = true
		if _did_pause:
			tree.paused = _paused_before
			_did_pause = false
		kit.close(self)
	chosen.emit(id)
	if id == "quit" or id == "exit":
		tree.quit()
	elif (id == "restart" or id == "retry") and not heard:
		tree.reload_current_scene()


func _show_content() -> void:
	for part: Control in _content:
		if is_instance_valid(part):
			part.visible = true


## Whether no other menu stands over this one. WasdUi holds a menu that it shows in a frame of its own, the uppermost
## last.
func _on_top() -> bool:
	var frame := get_parent()
	if frame == null:
		return true
	var stage := frame.get_parent() if frame is ScrollContainer else null
	if stage == null:
		return frame.get_child(frame.get_child_count() - 1) == self
	return stage.get_child(stage.get_child_count() - 1) == frame


## What the screen says and the least room around it: a screen too small for that scrolls.
func _get_minimum_size() -> Vector2:
	if not is_instance_valid(_page):
		return Vector2.ZERO
	var page := _page.get_combined_minimum_size()
	return Vector2(page.x + _margin.get_theme_constant(&"margin_left") + _margin.get_theme_constant(&"margin_right"), page.y + 2.0 * _tight)


## Gives what the screen says as much room over and under it as the screen can spare.
func _fit() -> void:
	if not is_instance_valid(_page):
		return
	var page := _page.get_combined_minimum_size()
	var room := clampi(floori((size.y - page.y) * 0.5), _tight, _roomy)
	for side: StringName in [&"margin_top", &"margin_bottom"]:
		if _margin.get_theme_constant(side) != room:
			_margin.add_theme_constant_override(side, room)
	update_minimum_size()


## Makes the screen's parts from its options, once: `_style()` gives them the look and the scale.
func _build() -> void:
	var kit := WasdUiKit.of(self)
	if kit == null:
		return
	var background: Variant = options.get("background")
	var boxed: bool = options.get("panel", false)
	var left: bool = options.get("side", "center") == "left"
	if background is Color:
		var sheet := TextureRect.new()
		var shade := Gradient.new()
		shade.set_color(0, (background as Color).lightened(0.06))
		shade.set_color(1, (background as Color).darkened(0.28))
		var fall := GradientTexture2D.new()
		fall.gradient = shade
		fall.fill_from = Vector2(0.5, 0.0)
		fall.fill_to = Vector2(0.5, 1.0)
		fall.width = 8
		fall.height = 64
		sheet.texture = fall
		sheet.stretch_mode = TextureRect.STRETCH_SCALE
		_cover(sheet)
	elif background is Texture2D:
		var art := TextureRect.new()
		art.texture = background
		art.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
		art.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_COVERED
		_cover(art)
	if not boxed and not background is Color:
		# A shade behind the words, so that they read over whatever is there.
		var shade := Gradient.new()
		shade.set_color(0, Color(0, 0, 0, 0.62 if left else 0.0))
		shade.set_color(1, Color(0, 0, 0, 0.0 if left else 0.5))
		var fall := GradientTexture2D.new()
		fall.gradient = shade
		fall.fill_from = Vector2(0.0, 0.5) if left else Vector2(0.5, 0.25)
		fall.fill_to = Vector2(0.7, 0.5) if left else Vector2(0.5, 1.0)
		fall.width = 64
		fall.height = 64
		var scrim := TextureRect.new()
		scrim.texture = fall
		scrim.stretch_mode = TextureRect.STRETCH_SCALE
		_cover(scrim)

	_margin = MarginContainer.new()
	_margin.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_margin.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	add_child(_margin)
	_content.append(_margin)
	# What the screen says, in the middle of what the footer leaves, and the footer under it.
	_page = VBoxContainer.new()
	_page.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_margin.add_child(_page)
	_margin.minimum_size_changed.connect(_fit)
	_column = VBoxContainer.new()
	_column.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_column.alignment = BoxContainer.ALIGNMENT_CENTER
	_column.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN if left else Control.SIZE_SHRINK_CENTER
	_column.size_flags_vertical = Control.SIZE_EXPAND | Control.SIZE_SHRINK_CENTER
	var across := HORIZONTAL_ALIGNMENT_LEFT if left else HORIZONTAL_ALIGNMENT_CENTER
	if boxed:
		var box := PanelContainer.new()
		box.size_flags_horizontal = _column.size_flags_horizontal
		box.size_flags_vertical = _column.size_flags_vertical
		_column.size_flags_vertical = Control.SIZE_FILL
		_page.add_child(box)
		box.add_child(_column)
	else:
		_page.add_child(_column)

	if str(options.get("kicker", "")) != "":
		_kicker = _words(&"Caption", across)
	if str(options.get("title", "")) != "":
		_title = _words(&"HeaderLarge" if boxed else &"Display", across)
	var subtitle: String = options.get("subtitle", "")
	if subtitle != "":
		_subtitle = _words(&"MutedLabel" if boxed else &"", across)
		_subtitle.text = subtitle
		_subtitle.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_gap(8.0)

	if options.has("stars"):
		_star_row = HBoxContainer.new()
		_star_row.alignment = BoxContainer.ALIGNMENT_BEGIN if left else BoxContainer.ALIGNMENT_CENTER
		for index: int in int(options.get("stars_of", 3)):
			var star := TextureRect.new()
			star.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
			star.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
			_star_row.add_child(star)
			_stars.append(star)
		_column.add_child(_star_row)
		_gap(4.0)
	var stats: Array = options.get("stats", [])
	if not stats.is_empty():
		_card = PanelContainer.new()
		_card.theme_type_variation = &"WellPanel" if boxed else &"CardPanel"
		var rows := VBoxContainer.new()
		_card.add_child(rows)
		# In the tree before the rows, so that a value can be measured in the look's fonts.
		_column.add_child(_card)
		var wide := roundf(340.0 * kit.get_ui_scale())
		for stat: Variant in stats:
			var pair: Array = stat if stat is Array else [stat.get("text", ""), stat.get("value", "")]
			var row := HBoxContainer.new()
			rows.add_child(row)
			var name := Label.new()
			name.text = str(pair[0])
			name.theme_type_variation = &"MutedLabel"
			name.size_flags_horizontal = Control.SIZE_EXPAND_FILL
			row.add_child(name)
			var value := Label.new()
			value.text = WasdStat._grouped(pair[1]) if pair[1] is int else str(pair[1])
			value.theme_type_variation = &"Number"
			row.add_child(value)
			if pair[1] is String and value.get_minimum_size().x > wide * 0.45:
				# Words, not a number: on a line of their own under the name, in body text that wraps.
				row.remove_child(value)
				value.theme_type_variation = &""
				value.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
				value.size_flags_horizontal = Control.SIZE_EXPAND_FILL
				rows.add_child(value)
				rows.move_child(value, row.get_index() + 1)
		_gap(8.0)

	var items: Array = options.get("items", [])
	# The buttons take the width of the widest of them, not that of the title over them; on a panel, its width.
	_choices = VBoxContainer.new()
	_choices.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_choices.size_flags_horizontal = Control.SIZE_FILL if boxed else _column.size_flags_horizontal
	_column.add_child(_choices)
	var first := true
	for item: Variant in items:
		var entry: Dictionary = item if item is Dictionary else {"text": str(item)}
		var id: String = entry.get("id", str(entry.get("text", "")).to_snake_case())
		if (id == "quit" or id == "exit") and OS.has_feature("web"):
			# A page cannot close itself.
			continue
		var kind: String = entry.get("kind", "accent" if first else "")
		var made := kit.button(str(entry.get("text", id.capitalize())), entry.get("icon", ""), kind)
		if left:
			# Words and icons at one line down the column, under the title's.
			made.alignment = HORIZONTAL_ALIGNMENT_LEFT
		made.disabled = entry.get("disabled", false)
		made.pressed.connect(choose.bind(id))
		_choices.add_child(made)
		_buttons.append(made)
		first = false
	var footer: String = options.get("footer", "")
	if footer != "":
		_footer = Label.new()
		_footer.text = footer
		_footer.mouse_filter = Control.MOUSE_FILTER_IGNORE
		_footer.theme_type_variation = &"Caption"
		_footer.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN if left else Control.SIZE_SHRINK_CENTER
		_page.add_child(_footer)
	_style()
	if kit.motion and is_inside_tree():
		# The lines come in one after another.
		var wait := 0.0
		var lines: Array[Node] = _column.get_children()
		lines.remove_at(lines.find(_choices))
		lines.append_array(_choices.get_children())
		for child: Node in lines:
			var line := child as Control
			line.modulate.a = 0.0
			create_tween().tween_property(line, ^"modulate:a", 1.0, 0.22).set_delay(wait)
			wait += 0.045


## Gives the parts the look and the scale that are on: the colors and the case of the words, the stars, and the room
## around and between the parts.
func _style() -> void:
	var kit := WasdUiKit.of(self)
	if kit == null or _column == null:
		return
	var scale := kit.get_ui_scale()
	var v := kit.values()
	var background: Variant = options.get("background")
	var boxed: bool = options.get("panel", false)
	var left: bool = options.get("side", "center") == "left"
	# What the words stand on decides their color: the look's own on a panel, dark or light on a color of the game's,
	# and white with a dark outline over a picture or over the game itself.
	var ink: Color = v["text"]
	var outlined := not boxed and not background is Color
	if background is Color and not boxed:
		ink = WasdUiLooks.on(background)
	elif outlined:
		ink = Color.WHITE
	var whole := get_viewport_rect().size
	var side_room := roundi(maxf(whole.x * (0.07 if left else 0.04), 24.0 * scale))
	for side: String in ["margin_left", "margin_right"]:
		_margin.add_theme_constant_override(side, side_room)
	_roomy = roundi(maxf(whole.y * 0.06, 24.0 * scale))
	_tight = roundi(8.0 * scale)
	_page.add_theme_constant_override(&"separation", roundi(12.0 * scale))
	_column.add_theme_constant_override(&"separation", roundi(10.0 * scale))
	_choices.add_theme_constant_override(&"separation", roundi(10.0 * scale))
	if _kicker != null:
		_kicker.text = kit.cased(str(options["kicker"]))
		# As large as body text, so that it reads over a picture.
		_kicker.add_theme_font_size_override(&"font_size", kit.size_of("body"))
		_kicker.add_theme_color_override(&"font_color", kit.color("accent") if outlined or boxed else Color(ink, 0.8))
		if outlined:
			_outline(_kicker, scale)
	if _title != null:
		_title.text = kit.cased(str(options["title"]))
		if not boxed:
			_title.add_theme_color_override(&"font_color", ink)
		if outlined:
			_outline(_title, scale)
	if _subtitle != null:
		_subtitle.custom_minimum_size.x = roundf(320.0 * scale)
		if not boxed:
			_subtitle.add_theme_color_override(&"font_color", Color(ink, 0.86))
			_subtitle.add_theme_font_size_override(&"font_size", kit.size_of("small"))
		if outlined:
			_outline(_subtitle, scale)
	for part: Node in _column.get_children():
		if part.has_meta(&"wasd_gap"):
			(part as Control).custom_minimum_size.y = roundf(float(part.get_meta(&"wasd_gap")) * scale)
	if _star_row != null:
		_star_row.add_theme_constant_override(&"separation", roundi(8.0 * scale))
		var earned := int(options["stars"])
		var side := roundf(54.0 * scale)
		for index: int in _stars.size():
			_stars[index].custom_minimum_size = Vector2(side, side)
			_stars[index].texture = kit.icon("star", kit.color("warn") if index < earned else Color(ink, 0.28), side / scale, outlined and index < earned, index < earned)
	if _card != null:
		_card.custom_minimum_size.x = roundf(340.0 * scale)
		(_card.get_child(0) as VBoxContainer).add_theme_constant_override(&"separation", roundi(8.0 * scale))
	for made: Button in _buttons:
		made.custom_minimum_size.x = roundf(float(options.get("width", 300.0)) * scale)
	if _footer != null:
		# Under the panel, if there is one: on the color of the game's backdrop, or white with an outline over a
		# picture or over the game, as large as body text.
		_footer.add_theme_font_size_override(&"font_size", kit.size_of("body"))
		_footer.add_theme_color_override(&"font_color", Color(WasdUiLooks.on(background) if background is Color else Color.WHITE, 0.86))
		if not background is Color:
			_outline(_footer, scale)
	_fit()


func _cover(sheet: Control) -> void:
	sheet.mouse_filter = Control.MOUSE_FILTER_IGNORE
	sheet.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	add_child(sheet)


func _words(variation: StringName, across: HorizontalAlignment) -> Label:
	var made := Label.new()
	made.mouse_filter = Control.MOUSE_FILTER_IGNORE
	made.theme_type_variation = variation
	made.horizontal_alignment = across
	_column.add_child(made)
	return made


## Room in the column, `high` pixels high at a scale of 1.
func _gap(high: float) -> void:
	var room := Control.new()
	room.mouse_filter = Control.MOUSE_FILTER_IGNORE
	room.set_meta(&"wasd_gap", high)
	_column.add_child(room)


## A dark outline and a shadow for words that stand over a picture or over the game.
func _outline(words: Label, scale: float) -> void:
	var high := words.get_theme_font_size(&"font_size")
	var around := clampi(roundi(high * 0.1), 3, roundi(7.0 * scale))
	words.add_theme_color_override(&"font_outline_color", Color(0.02, 0.02, 0.04, 0.75))
	words.add_theme_constant_override(&"outline_size", around)
	words.add_theme_color_override(&"font_shadow_color", Color(0, 0, 0, 0.4))
	words.add_theme_constant_override(&"shadow_offset_y", maxi(roundi(high * 0.05), 1))
	words.add_theme_constant_override(&"shadow_outline_size", around)

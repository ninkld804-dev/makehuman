# SPDX-License-Identifier: CC0-1.0
# A bar for health, stamina, mana, a boss, or progress: it glides to a new value, shows for a moment what was
# lost, flashes when hit, and pulses when low. It takes its frame, its typeface, and its icon from the look that
# WasdUi has on. Bars that stack in one place begin at one line, whatever the lengths of their words.
class_name WasdBar
extends Control

## The value fell to nothing.
signal emptied

## The most the bar holds, and how much it holds now. Setting `value` moves the bar there. `value` stays between 0 and
## `max_value`, as a ProgressBar's does: set `max_value` first, and a lower one takes `value` down with it.
@export var max_value := 100.0: set = _set_max_value
@export var value := 100.0: set = _set_value
## The fill's color, and a word before the bar, such as "HP".
@export var color := Color(0.86, 0.2, 0.22): set = _set_color
@export var label := "": set = _set_label
## Shows "62 / 100" on the bar.
@export var numbers := false: set = _set_numbers
## Cuts the bar into this many pieces, as for hearts or ammunition; 0 leaves it whole.
@export_range(0, 40) var pieces := 0: set = _set_pieces
## Below this share of the whole the bar pulses.
@export_range(0.0, 1.0, 0.01) var low_at := 0.25
## The bar's length and height in pixels at a scale of 1.
@export var length := 260.0: set = _set_length
@export var height := 20.0: set = _set_height
## A picture before the bar: the name of an icon of WasdUi, such as "heart", or a texture of the game's own.
var icon: Variant = "": set = _set_icon

var _shown := 1.0
var _lost := 1.0
var _hold := 0.0
var _flash := 0.0
var _clock := 0.0
var _track: StyleBox
var _fill: StyleBox
var _was: StyleBox
var _white: StyleBox
var _picture: Texture2D
## How much room this bar's own icon and its own word take before the bar, each with the gap after it.
var _icon_room := 0.0
var _word_room := 0.0
## Where the word and the bar itself begin: after the widest icon, and after the widest word, among the bars that
## stack with this one.
var _word_from := 0.0
var _bar_from := 0.0


func _ready() -> void:
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	_shown = _share()
	_lost = _shown
	_fit()
	var kit := WasdUiKit.of(self)
	if kit != null:
		kit.look_changed.connect(_fit)


func _notification(what: int) -> void:
	if not is_node_ready():
		return
	if what == NOTIFICATION_ENTER_TREE or what == NOTIFICATION_VISIBILITY_CHANGED:
		_line_up()
	elif what == NOTIFICATION_EXIT_TREE:
		_line_up(true)


func _process(delta: float) -> void:
	_clock += delta
	var wanted := _share()
	var moved := false
	if not is_equal_approx(_shown, wanted):
		_shown = move_toward(_shown, wanted, maxf(delta * 1.5, absf(wanted - _shown) * delta * 10.0))
		moved = true
	# What was lost stays a moment, then follows.
	_hold = maxf(_hold - delta, 0.0)
	if _lost > _shown and _hold <= 0.0:
		_lost = move_toward(_lost, _shown, delta * 0.6)
		moved = true
	elif _lost < _shown:
		_lost = _shown
	if _flash > 0.0:
		_flash = maxf(_flash - delta * 4.0, 0.0)
		moved = true
	if moved or (wanted > 0.0 and wanted <= low_at):
		queue_redraw()


func _draw() -> void:
	var kit := WasdUiKit.of(self)
	if kit == null or _track == null:
		return
	var scale := kit.get_ui_scale()
	var bar := Rect2(_bar_from, 0.0, length * scale, height * scale)
	bar.position.y = roundf((size.y - bar.size.y) * 0.5)
	if _picture != null:
		var side := _icon_side(scale)
		draw_texture_rect(_picture, Rect2(0.0, roundf((size.y - side) * 0.5), side, side), false)
	if label != "":
		# The word stands over the game itself: white with a dark outline, whatever the look.
		var font := kit.face("caption")
		var font_size := kit.size_of("caption")
		var word := kit.cased(label)
		var at := Vector2(_word_from, size.y * 0.5 + font_size * 0.36)
		draw_string_outline(font, at, word, HORIZONTAL_ALIGNMENT_LEFT, -1, font_size, maxi(roundi(4.0 * scale), 3), Color(0.02, 0.02, 0.04, 0.8))
		draw_string(font, at, word, HORIZONTAL_ALIGNMENT_LEFT, -1, font_size, Color.WHITE)
	draw_style_box(_track, bar)
	if _lost > _shown:
		draw_style_box(_was, Rect2(bar.position, Vector2(bar.size.x * _lost, bar.size.y)))
	if _shown > 0.0:
		var filled := Rect2(bar.position, Vector2(bar.size.x * _shown, bar.size.y))
		draw_style_box(_fill, filled)
		var low := _share() > 0.0 and _share() <= low_at
		var lit := clampf(_flash + (0.22 + 0.22 * sin(_clock * 9.0) if low else 0.0), 0.0, 1.0)
		if lit > 0.01:
			_white.set(&"tone", Color(1, 1, 1, lit))
			draw_style_box(_white, filled)
	for piece: int in range(1, pieces):
		var x := roundf(bar.position.x + bar.size.x * piece / pieces)
		draw_line(Vector2(x, bar.position.y + 1.0), Vector2(x, bar.end.y - 1.0), Color(0, 0, 0, 0.6), maxf(roundf(2.0 * scale), 1.0))
	if numbers:
		var font := kit.face("number")
		var font_size := kit.fit_size(bar.size.y * 0.66)
		var shown := "%d / %d" % [roundi(value), roundi(max_value)]
		var across := font.get_string_size(shown, HORIZONTAL_ALIGNMENT_LEFT, -1, font_size).x
		var at := Vector2(bar.position.x + (bar.size.x - across) * 0.5, bar.position.y + bar.size.y * 0.5 + font_size * 0.36).round()
		draw_string_outline(font, at, shown, HORIZONTAL_ALIGNMENT_LEFT, -1, font_size, maxi(roundi(3.0 * scale), 2), Color(0, 0, 0, 0.75))
		draw_string(font, at, shown, HORIZONTAL_ALIGNMENT_LEFT, -1, font_size, Color.WHITE)


func _share() -> float:
	return clampf(value / max_value, 0.0, 1.0) if max_value > 0.0 else 0.0


func _icon_side(scale: float) -> float:
	return roundf(maxf(height * 1.3, 22.0) * scale)


func _word_width(kit: WasdUiKit) -> float:
	return kit.face("caption").get_string_size(kit.cased(label), HORIZONTAL_ALIGNMENT_LEFT, -1, kit.size_of("caption")).x


## Takes the frames, the icon, and the size that the look and the scale give now.
func _fit() -> void:
	var kit := WasdUiKit.of(self)
	if kit == null:
		return
	var scale := kit.get_ui_scale()
	_track = kit.style("track")
	_fill = kit.style("fill", "normal", color)
	_was = kit.style("fill", "normal", Color(1.0, 0.95, 0.8))
	_white = kit.style("fill", "normal", Color.WHITE)
	_picture = null
	if icon is Texture2D:
		_picture = icon
	elif icon is String and icon != "":
		_picture = kit.icon(icon, null, _icon_side(scale) / scale, true)
	_icon_room = _icon_side(scale) + roundf(6.0 * scale) if _picture != null else 0.0
	_word_room = ceilf(_word_width(kit)) + roundf(8.0 * scale) if label != "" else 0.0
	_line_up()


## Sets where the word and the bar begin, for this bar and for the bars that stack with it in one place, so that all
## begin at one line: after the widest icon and the widest word among those that show. `leaving` leaves this bar out,
## as it goes.
func _line_up(leaving := false) -> void:
	var stack := get_parent() as BoxContainer
	var bars: Array[WasdBar] = []
	if stack != null and stack.vertical:
		for other: Node in stack.get_children():
			if other is WasdBar and (other as WasdBar).visible and not (leaving and other == self):
				bars.append(other)
	elif not leaving:
		bars.append(self)
	var icon_room := 0.0
	var word_room := 0.0
	for bar: WasdBar in bars:
		icon_room = maxf(icon_room, bar._icon_room)
		word_room = maxf(word_room, bar._word_room)
	for bar: WasdBar in bars:
		bar._begin_at(icon_room, icon_room + word_room)


func _begin_at(word_from: float, bar_from: float) -> void:
	var kit := WasdUiKit.of(self)
	if kit == null:
		return
	var scale := kit.get_ui_scale()
	_word_from = word_from
	_bar_from = bar_from
	var high := height * scale
	if _picture != null:
		high = maxf(high, _icon_side(scale))
	if label != "":
		high = maxf(high, float(kit.size_of("caption")))
	custom_minimum_size = Vector2(_bar_from + length * scale, high)
	queue_redraw()


func _set_value(to: float) -> void:
	var before := value
	value = clampf(to, 0.0, max_value)
	if value < before:
		# A hit: what was lost stays in view for a moment, and the fill flashes. A value given before the bar is in
		# play, as by a scene, is where it starts.
		if is_node_ready():
			_hold = 0.45
			_flash = 0.8
		if value <= 0.0 and before > 0.0:
			emptied.emit()
	queue_redraw()


func _set_max_value(to: float) -> void:
	max_value = maxf(to, 0.0001)
	if value > max_value:
		value = max_value
	queue_redraw()


func _set_color(to: Color) -> void:
	color = to
	if is_inside_tree():
		_fit()


func _set_label(to: String) -> void:
	label = to
	if is_inside_tree():
		_fit()


func _set_icon(to: Variant) -> void:
	icon = to
	if is_inside_tree():
		_fit()


func _set_numbers(to: bool) -> void:
	numbers = to
	queue_redraw()


func _set_pieces(to: int) -> void:
	pieces = to
	queue_redraw()


func _set_length(to: float) -> void:
	length = to
	if is_inside_tree():
		_fit()


func _set_height(to: float) -> void:
	height = to
	if is_inside_tree():
		_fit()

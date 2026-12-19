# SPDX-License-Identifier: CC0-1.0
# A number of the game with its icon: coins, ammunition, a score, a wave, a timer. A number counts to its new value
# and the chip jumps a little as it changes. It stands on a plate of the look, or with `plate` off over the game
# itself, white with a dark outline.
class_name WasdStat
extends Container

## The picture before the number: the name of an icon of WasdUi, such as "coins", or a texture of the game's own.
var icon: Variant = "": set = _set_icon
## What the chip shows. An int or a float counts to its new value and shows with its thousands apart ("12,480"); a
## String shows as it is ("3 / 5", "02:41").
var value: Variant = 0: set = _set_value
## A small word over the number, such as "SCORE".
@export var caption := "": set = _set_caption
## How a number is written, as for `%`: "%d / 30", "%05d", "x%d", or "%.1f s" for a fraction. A whole number's
## conversion writes it rounded. Empty writes it with its thousands apart.
@export var format := "": set = _set_format
## The icon's color: a Color, or "accent", "good", "warn", "bad", or "info". Null keeps the text's.
var tone: Variant = null: set = _set_tone
## Stands on a plate of the look. Off, the chip is white with a dark outline, for a number over the game itself.
@export var plate := true: set = _set_plate
## Larger, for the one number that matters most.
@export var large := false: set = _set_large

var _icon := TextureRect.new()
var _value := Label.new()
var _caption := Label.new()
var _shown := 0.0
## Whether `format` has a conversion with a fraction, as "%.1f" is, which writes the number as it is.
var _fraction := false
var _count: Tween
var _jump: Tween
var _back: StyleBox
var _gap := 8.0


func _init() -> void:
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	_icon.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_icon.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	_icon.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	add_child(_icon)
	_value.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(_value)
	_caption.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(_caption)


func _ready() -> void:
	_shown = float(value) if value is int or value is float else 0.0
	_fit()
	var kit := WasdUiKit.of(self)
	if kit != null:
		kit.look_changed.connect(_fit)


## Makes the chip jump without a change of its value: a pickup that was refused, a purchase that cannot be paid.
func bump() -> void:
	var kit := WasdUiKit.of(self)
	if kit == null or not kit.motion or not is_inside_tree():
		return
	if _jump != null:
		_jump.kill()
	_value.pivot_offset = _value.size * 0.5
	_value.scale = Vector2.ONE * 1.24
	_jump = create_tween()
	_jump.tween_property(_value, ^"scale", Vector2.ONE, 0.26).set_ease(Tween.EASE_OUT).set_trans(Tween.TRANS_BACK)


func _notification(what: int) -> void:
	if what == NOTIFICATION_SORT_CHILDREN:
		_lay_out()


func _get_minimum_size() -> Vector2:
	var room := _room()
	var words := _words_size()
	var wide := words.x
	var high := words.y
	if _icon.visible:
		wide += _icon.custom_minimum_size.x + _gap
		high = maxf(high, _icon.custom_minimum_size.y)
	return Vector2(room[0] + wide + room[2], room[1] + high + room[3])


func _draw() -> void:
	if plate and _back != null:
		draw_style_box(_back, Rect2(Vector2.ZERO, size))


## The children are set by hand, so that the number's jump is not put back by a container.
func _lay_out() -> void:
	var room := _room()
	var x := room[0]
	var inside := size.y - room[1] - room[3]
	if _icon.visible:
		var side := _icon.custom_minimum_size
		_icon.position = Vector2(x, room[1] + roundf((inside - side.y) * 0.5))
		_icon.size = side
		x += side.x + _gap
	var words := _words_size()
	var y := room[1] + roundf((inside - words.y) * 0.5)
	if _caption.visible:
		var own := _caption.get_combined_minimum_size()
		_caption.position = Vector2(x, y)
		_caption.size = own
		y += own.y - roundf(own.y * 0.12)
	var own_value := _value.get_combined_minimum_size()
	_value.position = Vector2(x, y)
	_value.size = own_value
	_value.pivot_offset = own_value * 0.5


func _words_size() -> Vector2:
	var number := _value.get_combined_minimum_size()
	if not _caption.visible:
		return number
	var word := _caption.get_combined_minimum_size()
	return Vector2(maxf(number.x, word.x), number.y + word.y - roundf(word.y * 0.12))


func _room() -> Array[float]:
	if plate and _back != null:
		return [_back.content_margin_left, _back.content_margin_top, _back.content_margin_right, _back.content_margin_bottom]
	return [0.0, 0.0, 0.0, 0.0]


## Takes the frame, the typefaces, and the icon that the look and the scale give now.
func _fit() -> void:
	var kit := WasdUiKit.of(self)
	if kit == null:
		return
	var scale := kit.get_ui_scale()
	_gap = roundf((8.0 if large else 6.0) * scale)
	_back = kit.style("plate")
	set_meta(&"wasd_backed", plate)
	_value.theme_type_variation = &"Number" if plate else &"HudNumber"
	_caption.theme_type_variation = &"Caption" if plate else &"HudLabel"
	var number_size := kit.size_of("medium" if large else "number")
	_value.add_theme_font_size_override(&"font_size", number_size)
	_caption.add_theme_font_override(&"font", kit.face("caption"))
	_caption.add_theme_font_size_override(&"font_size", kit.size_of("caption"))
	_caption.text = kit.cased(caption)
	_caption.visible = caption != ""
	var side := roundf(number_size * (1.5 if caption != "" else 1.15))
	var picture: Texture2D = null
	if icon is Texture2D:
		picture = icon
	elif icon is String and icon != "":
		var paint: Variant = kit.color(tone) if tone is String else tone
		if paint == null and not plate:
			paint = Color.WHITE
		picture = kit.icon(icon, paint, side / scale, not plate)
	_icon.texture = picture
	_icon.visible = picture != null
	_icon.custom_minimum_size = Vector2(side, side)
	_write()
	update_minimum_size()
	queue_sort()
	queue_redraw()


func _write() -> void:
	if value is int or value is float:
		if format == "":
			_value.text = _grouped(roundi(_shown))
		elif _fraction:
			_value.text = format % _shown
		else:
			_value.text = format % roundi(_shown)
	else:
		_value.text = str(value)


## A whole number with its thousands apart: 12480 as "12,480".
static func _grouped(number: int) -> String:
	var digits := str(absi(number))
	var out := ""
	while digits.length() > 3:
		out = "," + digits.right(3) + out
		digits = digits.left(-3)
	return ("-" if number < 0 else "") + digits + out


func _set_value(to: Variant) -> void:
	var before: Variant = value
	value = to
	if not is_node_ready():
		return
	var kit := WasdUiKit.of(self)
	var counts := (to is int or to is float) and (before is int or before is float)
	if _count != null:
		_count.kill()
	if counts and kit != null and kit.motion and not is_equal_approx(float(to), float(before)):
		_count = create_tween()
		_count.tween_method(_count_to, _shown, float(to), clampf(absf(float(to) - _shown) * 0.02, 0.12, 0.45)).set_ease(Tween.EASE_OUT).set_trans(Tween.TRANS_CUBIC)
		bump()
	else:
		_shown = float(to) if to is int or to is float else 0.0
		_write()
		if typeof(before) != typeof(to) or before != to:
			bump()


func _count_to(at: float) -> void:
	_shown = at
	_write()


func _set_icon(to: Variant) -> void:
	icon = to
	if is_node_ready():
		_fit()


func _set_caption(to: String) -> void:
	caption = to
	if is_node_ready():
		_fit()


func _set_format(to: String) -> void:
	format = to
	# The conversions one after another, so that `%%`, a sign of percent, does not start one.
	_fraction = false
	for found: RegExMatch in RegEx.create_from_string("%[-+ 0-9.*]*([a-zA-Z%])").search_all(to):
		_fraction = _fraction or found.get_string(1) == "f"
	if is_node_ready():
		_write()


func _set_tone(to: Variant) -> void:
	tone = to
	if is_node_ready():
		_fit()


func _set_plate(to: bool) -> void:
	plate = to
	if is_node_ready():
		_fit()


func _set_large(to: bool) -> void:
	large = to
	if is_node_ready():
		_fit()

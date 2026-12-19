# SPDX-License-Identifier: CC0-1.0
# A row of slots: a hotbar of items, weapons, or abilities. Each slot shows an icon, a count, the key that picks
# it, and a cooldown that runs out; one slot is the one in hand.
class_name WasdSlots
extends Control

## The player picked a slot: with its number key, or with a click or a touch if `clickable` is on.
signal picked(index: int)

## How many slots the row has.
@export_range(1, 12) var count := 5: set = _set_count
## The slot in hand, from 0; -1 for none.
@export var selected := -1: set = _set_selected
## Shows 1, 2, 3 on the slots, and the number keys pick them.
@export var keys := true: set = _set_keys
## A click or a touch on a slot picks it. Off, the row lets every click through to the game.
@export var clickable := false: set = _set_clickable
## A slot's width in pixels at a scale of 1.
@export var slot_size := 58.0: set = _set_slot_size

## What each slot holds, by its index: "icon" (a name or a Texture2D), "count" (int, shown from 2), "until" and
## "whole" (a cooldown's end, in seconds of the game, and its length), and "off" (true for one that cannot be used).
var _held: Dictionary[int, Dictionary] = {}
var _pictures: Dictionary[int, Texture2D] = {}
var _frames: Dictionary[String, StyleBox] = {}
var _clock := 0.0


func _ready() -> void:
	mouse_filter = Control.MOUSE_FILTER_STOP if clickable else Control.MOUSE_FILTER_IGNORE
	_fit()
	var kit := WasdUiKit.of(self)
	if kit != null:
		kit.look_changed.connect(_fit)


## Puts something into a slot: `icon` is the name of an icon of WasdUi or a texture of the game's own, and `amount`
## shows from 2. An empty name empties the slot.
func set_slot(index: int, icon: Variant = "", amount := 1) -> void:
	if (icon is String and icon == "") or icon == null:
		_held.erase(index)
	else:
		var slot: Dictionary = _held.get(index, {})
		slot["icon"] = icon
		slot["count"] = amount
		_held[index] = slot
	_fit()


## Shows another count on a slot; one that reaches 0 dims.
func set_count(index: int, amount: int) -> void:
	if _held.has(index):
		_held[index]["count"] = amount
		queue_redraw()


## Dims a slot that cannot be used now, or lights it again.
func set_off(index: int, off := true) -> void:
	if _held.has(index):
		_held[index]["off"] = off
		queue_redraw()


## Runs a cooldown down over a slot for `seconds`.
func cooldown(index: int, seconds: float) -> void:
	if _held.has(index) and seconds > 0.0:
		_held[index]["until"] = _clock + seconds
		_held[index]["whole"] = seconds
		queue_redraw()


## Whether a slot's cooldown is still running.
func is_cooling(index: int) -> bool:
	return _held.has(index) and float(_held[index].get("until", 0.0)) > _clock


func _process(delta: float) -> void:
	_clock += delta
	for index: int in _held:
		if float(_held[index].get("until", 0.0)) > _clock - 0.2:
			queue_redraw()
			return


func _unhandled_key_input(event: InputEvent) -> void:
	var key := event as InputEventKey
	if not keys or key == null or not key.pressed or key.echo or not is_visible_in_tree():
		return
	# The key's place on the keyboard: on a French one the number row types & é " without Shift. An event that a game
	# makes in code may set its keycode alone.
	var code := key.physical_keycode if key.physical_keycode != KEY_NONE else key.keycode
	var index := code - KEY_1 if code >= KEY_1 and code <= KEY_9 else (9 if code == KEY_0 else -1)
	if index >= 0 and index < count:
		selected = index
		picked.emit(index)


func _gui_input(event: InputEvent) -> void:
	var press := event as InputEventMouseButton
	if clickable and press != null and press.pressed and press.button_index == MOUSE_BUTTON_LEFT:
		var index := _slot_at(press.position)
		if index >= 0:
			selected = index
			picked.emit(index)
			accept_event()


func _draw() -> void:
	var kit := WasdUiKit.of(self)
	if kit == null or _frames.is_empty():
		return
	var scale := kit.get_ui_scale()
	var side := roundf(slot_size * scale)
	var number := kit.face("number")
	var number_size := kit.fit_size(side * 0.3)
	var small := kit.face("caption")
	var small_size := kit.fit_size(side * 0.24)
	var outline := maxi(roundi(3.0 * scale), 2)
	# Numbers are light on a dark slot and dark on a light one.
	var words := kit.color("text")
	var light := words.get_luminance() < 0.5
	var ink := Color(words, 1.0) if light else Color.WHITE
	var halo := Color(1, 1, 1, 0.9) if light else Color(0, 0, 0, 0.8)
	for index: int in count:
		var box := _slot_rect(index, scale)
		var slot: Dictionary = _held.get(index, {})
		draw_style_box(_frames["selected" if index == selected else "normal"], box)
		var cooling := float(slot.get("until", 0.0)) - _clock
		var dim: bool = slot.get("off", false) or int(slot.get("count", 1)) <= 0
		if _pictures.has(index):
			var room := roundf(side * 0.17)
			draw_texture_rect(_pictures[index], box.grow(-room), false, Color(1, 1, 1, 0.35 if dim or cooling > 0.0 else 1.0))
		if cooling > 0.0:
			# What is left of the cooldown covers the slot from the top down, with its seconds in the middle.
			var left := clampf(cooling / maxf(float(slot.get("whole", 1.0)), 0.001), 0.0, 1.0)
			var inner := box.grow(-roundf(3.0 * scale))
			draw_rect(Rect2(inner.position, Vector2(inner.size.x, inner.size.y * left)), Color(0, 0, 0, 0.55))
			var seconds := "%d" % ceili(cooling) if cooling >= 1.0 else "%.1f" % cooling
			var wide := number.get_string_size(seconds, HORIZONTAL_ALIGNMENT_LEFT, -1, number_size).x
			var at := (box.get_center() + Vector2(-wide * 0.5, number_size * 0.36)).round()
			draw_string_outline(number, at, seconds, HORIZONTAL_ALIGNMENT_LEFT, -1, number_size, outline, Color(0, 0, 0, 0.8))
			draw_string(number, at, seconds, HORIZONTAL_ALIGNMENT_LEFT, -1, number_size, Color.WHITE)
		if int(slot.get("count", 1)) > 1:
			var amount := str(int(slot["count"]))
			var wide := number.get_string_size(amount, HORIZONTAL_ALIGNMENT_LEFT, -1, number_size).x
			var at := Vector2(box.end.x - wide - roundf(6.0 * scale), box.end.y - roundf(7.0 * scale)).round()
			draw_string_outline(number, at, amount, HORIZONTAL_ALIGNMENT_LEFT, -1, number_size, outline, halo)
			draw_string(number, at, amount, HORIZONTAL_ALIGNMENT_LEFT, -1, number_size, ink)
		if keys and index < 10:
			var name := str((index + 1) % 10)
			var at := Vector2(box.position.x + roundf(7.0 * scale), box.position.y + roundf(5.0 * scale) + small_size * 0.8).round()
			if not light:
				draw_string_outline(small, at, name, HORIZONTAL_ALIGNMENT_LEFT, -1, small_size, outline, Color(0, 0, 0, 0.7))
			draw_string(small, at, name, HORIZONTAL_ALIGNMENT_LEFT, -1, small_size, Color(ink, 0.6 if light else 0.9))


func _slot_rect(index: int, scale: float) -> Rect2:
	var side := roundf(slot_size * scale)
	return Rect2(index * (side + roundf(8.0 * scale)), 0.0, side, side)


func _slot_at(point: Vector2) -> int:
	var kit := WasdUiKit.of(self)
	var scale := kit.get_ui_scale() if kit != null else 1.0
	for index: int in count:
		if _slot_rect(index, scale).has_point(point):
			return index
	return -1


## Takes the frames, the icons, and the size that the look and the scale give now.
func _fit() -> void:
	var kit := WasdUiKit.of(self)
	if kit == null:
		return
	var scale := kit.get_ui_scale()
	var side := roundf(slot_size * scale)
	_frames = {"normal": kit.style("slot"), "selected": kit.style("slot", "selected")}
	_pictures.clear()
	for index: int in _held:
		var icon: Variant = _held[index].get("icon", "")
		if icon is Texture2D:
			_pictures[index] = icon
		elif icon is String and icon != "":
			var made := kit.icon(icon, null, roundf(side * 0.66) / scale)
			if made != null:
				_pictures[index] = made
	custom_minimum_size = Vector2(count * side + (count - 1) * roundf(8.0 * scale), side)
	queue_redraw()


func _set_count(to: int) -> void:
	count = clampi(to, 1, 12)
	if is_inside_tree():
		_fit()


func _set_selected(to: int) -> void:
	selected = to
	queue_redraw()


func _set_keys(to: bool) -> void:
	keys = to
	queue_redraw()


func _set_clickable(to: bool) -> void:
	clickable = to
	mouse_filter = Control.MOUSE_FILTER_STOP if clickable else Control.MOUSE_FILTER_IGNORE


func _set_slot_size(to: float) -> void:
	slot_size = to
	if is_inside_tree():
		_fit()

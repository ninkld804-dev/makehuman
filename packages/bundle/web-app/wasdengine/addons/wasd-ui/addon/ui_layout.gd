# SPDX-License-Identifier: CC0-1.0
# The places of a HUD: a stack in each corner, one in the middle of each side, and one in the middle of the screen.
# What stands in one place is kept clear of what stands in the next: the top's middle sits between the top's
# corners, and the prompt stands over the bottom's middle. Messages come in under the top's middle, in the room that
# the top's corners leave there, and reach no further down than what is placed under them: the oldest gives way. A
# banner stands under the messages with its words clear of every place where the screen has room for them, and stays
# where it stands while it shows. A phone's notch and rounded corners are left free.
extends Container

## The banner moved by so many pixels, down or, where what is placed came into its way, up: WasdUi glides it there.
signal across_moved(by: float)

const PLACES: PackedStringArray = ["top_left", "top", "top_right", "left", "center", "right", "bottom_left", "bottom", "bottom_right"]

## The room between the screen's edge and the HUD, and between two places, in pixels.
var edge := 20.0: set = _set_edge
var gap := 12.0: set = _set_gap
## The stack of each place, by its name.
var stacks: Dictionary[String, BoxContainer] = {}
## The messages that come in under the top's middle and what stands over the bottom's middle, if the HUD has them.
var under_top: Column
var over_bottom: Control
## What stands across the screen for a moment, a banner, if the HUD has one, and where its words are within it: they
## keep clear of the places. Setting the words places the banner afresh, as a new one.
var across: Control
var across_words := Rect2(): set = _set_across_words
## How far the prompt stands over the bottom's edge when nothing is under it.
var lift := 44.0: set = _set_lift

## Where the top of the banner that shows stands, or -1 before it is placed, and the size of the HUD when it was.
var _across_at := -1.0
var _laid_at := Vector2.ZERO


## A column of messages, the oldest first, as wide as the room that it is given. Each stands in the middle of the
## screen, or as near to it as that room allows, so that one that comes or goes moves none of the others sideways.
class Column extends Container:
	## Where the middle of the screen is along the column, in its own pixels.
	var middle := 0.0: set = _set_middle

	## How many messages it shows.
	func count() -> int:
		return _shown().size()

	## How tall it is without its `oldest` first messages.
	func height_without(oldest: int) -> float:
		var shown := _shown()
		var high := 0.0
		for index: int in range(oldest, shown.size()):
			high += shown[index].get_combined_minimum_size().y
		return high + float(get_theme_constant(&"separation") * maxi(shown.size() - oldest - 1, 0))

	func _get_minimum_size() -> Vector2:
		var widest := 0.0
		for child: Control in _shown():
			widest = maxf(widest, child.get_combined_minimum_size().x)
		return Vector2(widest, height_without(0))

	func _notification(what: int) -> void:
		if what == NOTIFICATION_SORT_CHILDREN:
			var y := 0.0
			for child: Control in _shown():
				var own := child.get_combined_minimum_size()
				fit_child_in_rect(child, Rect2(Vector2(clampf(middle - own.x * 0.5, 0.0, maxf(size.x - own.x, 0.0)), y).round(), own))
				y += own.y + get_theme_constant(&"separation")
		elif what == NOTIFICATION_THEME_CHANGED:
			update_minimum_size()
			queue_sort()

	func _shown() -> Array[Control]:
		var found: Array[Control] = []
		for child: Node in get_children():
			if child is Control and (child as Control).visible:
				found.append(child as Control)
		return found

	func _set_middle(to: float) -> void:
		if to != middle:
			middle = to
			queue_sort()


func _init() -> void:
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	for place: String in PLACES:
		# The middles of the top and the bottom fill along the screen's edge, and every other place stacks.
		var stack: BoxContainer = HBoxContainer.new() if place == "top" or place == "bottom" else VBoxContainer.new()
		stack.name = place
		stack.mouse_filter = Control.MOUSE_FILTER_IGNORE
		stack.alignment = BoxContainer.ALIGNMENT_CENTER
		if place.begins_with("top_"):
			stack.alignment = BoxContainer.ALIGNMENT_BEGIN
		elif place.begins_with("bottom_"):
			stack.alignment = BoxContainer.ALIGNMENT_END
		stack.minimum_size_changed.connect(queue_sort)
		stacks[place] = stack
		add_child(stack)


## How a control stands across its stack: against the screen's edge on the left and the right, and in the middle
## elsewhere.
static func flags(place: String) -> Control.SizeFlags:
	if place.ends_with("left"):
		return Control.SIZE_SHRINK_BEGIN
	if place.ends_with("right"):
		return Control.SIZE_SHRINK_END
	return Control.SIZE_SHRINK_CENTER


func _notification(what: int) -> void:
	if what == NOTIFICATION_SORT_CHILDREN:
		_lay_out()


func _lay_out() -> void:
	var free := _free_area()
	var sizes: Dictionary[String, Vector2] = {}
	for place: String in PLACES:
		sizes[place] = stacks[place].get_combined_minimum_size()
	var tl := sizes["top_left"]
	var tr := sizes["top_right"]
	var bl := sizes["bottom_left"]
	var br := sizes["bottom_right"]
	_put("top_left", free.position, tl)
	_put("top_right", Vector2(free.end.x - tr.x, free.position.y), tr)
	_put("bottom_left", Vector2(free.position.x, free.end.y - bl.y), bl)
	_put("bottom_right", free.end - br, br)
	var top := sizes["top"]
	var bottom := sizes["bottom"]
	_put("top", Vector2(_between(free, top.x, tl.x, tr.x), free.position.y), top)
	_put("bottom", Vector2(_between(free, bottom.x, bl.x, br.x), free.end.y - bottom.y), bottom)
	# The sides, between the corners over and under them.
	for side: String in ["left", "right"]:
		var own := sizes[side]
		var over := tl.y if side == "left" else tr.y
		var under := bl.y if side == "left" else br.y
		var from := free.position.y + (over + gap if over > 0.0 else 0.0)
		var to := free.end.y - (under + gap if under > 0.0 else 0.0) - own.y
		var y := clampf(free.get_center().y - own.y * 0.5, minf(from, to), maxf(from, to)) if to >= from else free.get_center().y - own.y * 0.5
		_put(side, Vector2(free.position.x if side == "left" else free.end.x - own.x, y), own)
	var middle := sizes["center"]
	_put("center", (size - middle) * 0.5, middle)
	# What is placed, as it stands now: the messages keep clear of it.
	var taken: Array[Rect2] = []
	for place: String in PLACES:
		if sizes[place].x > 0.0 and sizes[place].y > 0.0:
			taken.append(stacks[place].get_rect())
	if over_bottom != null:
		var own := over_bottom.get_combined_minimum_size()
		var floor_y := free.end.y - (bottom.y + gap if bottom.y > 0.0 else lift)
		var at := Rect2(Vector2(free.get_center().x - own.x * 0.5, floor_y - own.y), own)
		fit_child_in_rect(over_bottom, at)
		if over_bottom.visible:
			taken.append(at)
	_lay_out_messages(free, taken)
	_laid_at = size


## The messages under the top's middle, and the banner under them.
func _lay_out_messages(free: Rect2, taken: Array[Rect2]) -> void:
	var room := _message_room(free)
	if under_top != null:
		# While the messages would reach past what is placed under them, the oldest gives way; the newest stays.
		var lowest := _lowest(_column_at(room, free), taken, free)
		while under_top.count() > 1 and room.position.y + under_top.height_without(0) > lowest:
			_give_way()
	if across != null:
		var own := across.get_combined_minimum_size()
		if own.y <= 0.0 or size != _laid_at:
			_across_at = -1.0
		var y := 0.0
		if own.y > 0.0:
			y = _across_spot(own, across_words if across_words.has_area() else Rect2(Vector2.ZERO, own), room, taken, free)
			if _across_at >= 0.0 and y != _across_at:
				across_moved.emit(y - _across_at)
			_across_at = y
		fit_child_in_rect(across, Rect2(Vector2(roundf((size.x - own.x) * 0.5), y), own))
	if under_top != null:
		var at := _column_at(room, free)
		fit_child_in_rect(under_top, at)
		under_top.middle = free.get_center().x - at.position.x


## Where the messages stand: across the room, or, where one is wider than that, as near to the room's middle as the
## free area allows.
func _column_at(room: Rect2, free: Rect2) -> Rect2:
	var own := under_top.get_combined_minimum_size()
	var wide := maxf(room.size.x, own.x)
	var x := clampf(room.get_center().x - wide * 0.5, free.position.x, maxf(free.end.x - wide, free.position.x))
	return Rect2(Vector2(x, room.position.y).round(), Vector2(wide, own.y))


## How wide a message under the top's middle may be: the room there, less a gap, so that a corner that grows a little
## moves none of the messages.
func room_under_top() -> float:
	return maxf(_message_room(_free_area()).size.x - gap, 0.0)


## Where the top of the banner stands: as high as it can, a sixth of the way down the screen or lower, under the
## messages and with its words inside the free area and clear of what is placed; while there is no such place, the
## oldest messages give way, one at a time, all but the newest. Where its words cannot stand clear of what is placed
## anywhere, it stands under the messages over that, and where its words fit nowhere, a sixth of the way down. A
## banner that shows stays where it stands while that is still such a place: it moves down for a message that comes
## in, but never up for one that leaves.
func _across_spot(own: Vector2, words: Rect2, room: Rect2, taken: Array[Rect2], free: Rect2) -> float:
	var shown := under_top.count() if under_top != null else 0
	var can_clear := _spot(own, words, -INF, taken, free, true) >= 0.0
	for clear: bool in [true, false]:
		if clear and not can_clear:
			continue
		for gone: int in range(maxi(shown, 1)):
			var below := room.position.y + under_top.height_without(gone) if shown > 0 else -INF
			var y := _across_at
			if y < 0.0 or not _fits(y, own, words, below, taken, free, clear):
				y = _spot(own, words, below, taken, free, clear)
			if y < 0.0:
				continue
			for _index: int in gone:
				_give_way()
			return y
	return roundf(clampf(size.y / 6.0, free.position.y - words.position.y, free.end.y - words.end.y))


## The highest place for the top of the banner, of the size `own` and with its words at `words` within it, a sixth of
## the way down the screen or lower, where it `_fits()`; -1 where there is none.
func _spot(own: Vector2, words: Rect2, below: float, taken: Array[Rect2], free: Rect2, clear: bool) -> float:
	var from := ceilf(maxf(size.y / 6.0, below + gap))
	var tries: Array[float] = [from, ceilf(free.position.y - words.position.y)]
	if clear:
		for part: Rect2 in taken:
			tries.append(ceilf(part.end.y + gap - words.position.y))
	tries.sort()
	for y: float in tries:
		if y >= from and _fits(y, own, words, below, taken, free, clear):
			return y
	return -1.0


## Whether the top of the banner may stand at `y`: a gap under `below`, with its words inside the free area and, if
## `clear`, a gap clear of what is placed.
func _fits(y: float, own: Vector2, words: Rect2, below: float, taken: Array[Rect2], free: Rect2, clear: bool) -> bool:
	if y < below + gap:
		return false
	var at := Rect2(Vector2((size.x - own.x) * 0.5 + words.position.x, y + words.position.y), words.size)
	if at.position.y < free.position.y or at.end.y > free.end.y:
		return false
	if clear:
		for part: Rect2 in taken:
			if at.grow(gap).intersects(part):
				return false
	return true


## The room for messages under the top's middle: down from a gap under the top's middle, and across between the top's
## corners that reach down beside it. Where those leave less than a third of the screen's width, it starts a gap under
## the corner that ends higher, and reaches across to the screen's edge on that side, or under both.
func _message_room(free: Rect2) -> Rect2:
	var top := stacks["top"].get_combined_minimum_size()
	var left := stacks["top_left"].get_combined_minimum_size()
	var right := stacks["top_right"].get_combined_minimum_size()
	var from := free.position.y + (top.y + gap if top.y > 0.0 else 0.0)
	var left_end := free.position.y + left.y + gap if left.x > 0.0 and left.y > 0.0 else -INF
	var right_end := free.position.y + right.y + gap if right.x > 0.0 and right.y > 0.0 else -INF
	var tries: Array[float] = [from]
	for end: float in [left_end, right_end]:
		if end > from:
			tries.append(end)
	tries.sort()
	var room := Rect2()
	for y: float in tries:
		var from_x := free.position.x + (left.x + gap if left_end > y else 0.0)
		var to_x := free.end.x - (right.x + gap if right_end > y else 0.0)
		room = Rect2(from_x, y, to_x - from_x, free.end.y - y)
		if room.size.x >= free.size.x / 3.0:
			break
	return room


## How far down messages that stand at `column` may reach: to a gap over the highest of what is placed across from
## them and under their top, or to the bottom of the free area.
func _lowest(column: Rect2, taken: Array[Rect2], free: Rect2) -> float:
	var lowest := free.end.y
	for part: Rect2 in taken:
		if part.end.y > column.position.y and part.position.x < column.end.x and part.end.x > column.position.x:
			lowest = minf(lowest, part.position.y - gap)
	return lowest


## The oldest message under the top's middle gives way.
func _give_way() -> void:
	for child: Node in under_top.get_children():
		if child is Control and (child as Control).visible:
			under_top.remove_child(child)
			child.queue_free()
			return


## Where along the screen a middle stack of a width starts: in the middle, or as near to it as the corners on its
## left and its right, of the widths given, leave room.
func _between(free: Rect2, wide: float, left: float, right: float) -> float:
	var centered := free.get_center().x - wide * 0.5
	var from := free.position.x + (left + gap if left > 0.0 else 0.0)
	var to := free.end.x - (right + gap if right > 0.0 else 0.0) - wide
	return clampf(centered, from, to) if to >= from else centered


func _put(place: String, at: Vector2, wanted: Vector2) -> void:
	fit_child_in_rect(stacks[place], Rect2(at.round(), wanted))


## The part of the screen that a HUD may stand in: all of it but `edge`, and on a phone all but its notch.
func _free_area() -> Rect2:
	var free := Rect2(Vector2.ZERO, size).grow(-edge)
	if OS.has_feature("mobile") and is_inside_tree():
		var window := get_window()
		var safe := Rect2(DisplayServer.get_display_safe_area())
		var whole := Rect2(Vector2(window.position), Vector2(window.size))
		if safe.size.x > 0.0 and whole.size.x > 0.0 and whole.size.y > 0.0:
			# From the screen's pixels to the canvas's.
			var per := size / whole.size
			var left := maxf(safe.position.x - whole.position.x, 0.0) * per.x
			var top := maxf(safe.position.y - whole.position.y, 0.0) * per.y
			var right := maxf(whole.end.x - safe.end.x, 0.0) * per.x
			var bottom := maxf(whole.end.y - safe.end.y, 0.0) * per.y
			free = Rect2(Vector2.ZERO, size).grow_individual(-maxf(left, edge), -maxf(top, edge), -maxf(right, edge), -maxf(bottom, edge))
	return free


func _set_edge(to: float) -> void:
	edge = to
	queue_sort()


func _set_gap(to: float) -> void:
	gap = to
	queue_sort()


func _set_lift(to: float) -> void:
	lift = to
	queue_sort()


func _set_across_words(to: Rect2) -> void:
	across_words = to
	_across_at = -1.0
	queue_sort()

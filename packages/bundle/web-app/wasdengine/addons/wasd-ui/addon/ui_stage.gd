# SPDX-License-Identifier: CC0-1.0
# Where menus stand while WasdUi shows them: each in a frame of its own, in the middle of the screen at the size it
# needs, or where its "wasd_where" says: over the whole screen ("fill"), along the top or the bottom, or down the left
# or the right. A frame stays inside the screen, `edge` away from its sides unless the menu fills it, and a menu that
# needs more room than that scrolls inside its frame. While a menu stands here, the buttons that share one of its
# rows, columns, or grids take the width of the widest. Unlike Godot's own containers the stage leaves a frame's scale
# alone, so that a menu can grow into place.
extends Container

## A menu left its frame without `let_go()`, as one that the game frees or moves does: the menu's instance id.
signal left(menu: int)

const Audit := preload("res://addons/wasd_ui/ui_audit.gd")

## The room between the screen's edge and a menu that stands at one, in pixels.
var edge := 24.0: set = _set_edge
## The shade under the uppermost menu, which WasdUi keeps there: it covers the whole screen.
var shade: ColorRect

## The callables that even the buttons of each box of a menu, by the box's instance id.
var _evening: Dictionary[int, Callable] = {}


## What holds one menu on the stage: as large as the menu needs, up to the room it is given, and scrolled past that.
class Frame extends ScrollContainer:
	## The menu that it holds.
	var menu: Control
	## The size flags that the menu had before the frame took it, horizontal and vertical.
	var flags: Array[int] = []
	## Whether the stage is taking the menu out, which is no news.
	var letting_go := false

	func _init() -> void:
		horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_MAXIMIZE_FIRST
		vertical_scroll_mode = ScrollContainer.SCROLL_MODE_MAXIMIZE_FIRST
		follow_focus = true
		focus_mode = Control.FOCUS_NONE
		# Nothing of its own shows, whatever Theme the game has: a menu draws its own back.
		add_theme_stylebox_override(&"panel", StyleBoxEmpty.new())
		add_theme_stylebox_override(&"focus", StyleBoxEmpty.new())


func _init() -> void:
	mouse_filter = Control.MOUSE_FILTER_STOP


func _notification(what: int) -> void:
	if what == NOTIFICATION_SORT_CHILDREN:
		for child: Node in get_children():
			if child == shade:
				shade.position = Vector2.ZERO
				shade.size = size
			elif child is Frame and (child as Frame).visible:
				_place(child as Frame)


## The menus that stand here, the lowest first.
func menus() -> Array[Control]:
	var found: Array[Control] = []
	for child: Node in get_children():
		var frame := child as Frame
		if frame != null and is_instance_valid(frame.menu) and frame.menu.get_parent() == frame:
			found.append(frame.menu)
	return found


## Whether a menu stands here.
func holds(menu: Control) -> bool:
	return frame_of(menu) != null


## The frame that holds a menu here, or null.
func frame_of(menu: Control) -> Frame:
	if menu == null:
		return null
	var frame := menu.get_parent() as Frame
	return frame if frame != null and frame.get_parent() == self and frame.menu == menu else null


## Puts a menu that has no parent here, in a frame of its own over the other menus. It fills its frame while it stands
## here: its size flags are given back by `let_go()`.
func hold(menu: Control) -> void:
	var frame := Frame.new()
	# A menu made in code has no name until it is in the tree.
	var called := String(menu.name).validate_node_name()
	frame.name = "Frame_" + (called if called != "" else menu.get_class())
	frame.menu = menu
	frame.flags = [menu.size_flags_horizontal, menu.size_flags_vertical]
	add_child(frame)
	frame.add_child(menu)
	menu.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	menu.size_flags_vertical = Control.SIZE_EXPAND_FILL
	frame.child_exiting_tree.connect(_on_leaving.bind(frame))
	if menu is Container:
		adopt(menu as Container)
	for box: Node in menu.find_children("*", "Container", true, false):
		adopt(box as Container)


## Takes a menu out of its frame and the frame away, and gives the menu back its size flags and its buttons their
## widths, as they were before `hold()`.
func let_go(menu: Control) -> void:
	var frame := frame_of(menu)
	if frame == null:
		return
	frame.letting_go = true
	_release(frame)
	frame.remove_child(menu)
	remove_child(frame)
	frame.queue_free()


## Evens the buttons of a box from now on while it stands in a menu here: a row, a column, or a grid.
func adopt(box: Container) -> void:
	if box == null or not (box is BoxContainer or box is GridContainer or box is FlowContainer) or not is_ancestor_of(box):
		return
	var id := box.get_instance_id()
	if _evening.has(id) and box.pre_sort_children.is_connected(_evening[id]):
		return
	var even := _even.bind(box)
	_evening[id] = even
	box.pre_sort_children.connect(even)
	box.queue_sort()


## The menus that need more room than the screen leaves them here: each the menu, the size it needs, and the room.
func crowded() -> Array[Array]:
	var found: Array[Array] = []
	for menu: Control in menus():
		if not menu.is_visible_in_tree():
			continue
		var needs := menu.get_combined_minimum_size()
		var room := _room(str(menu.get_meta(&"wasd_where", "center"))).size
		if needs.x > room.x + 0.5 or needs.y > room.y + 0.5:
			found.append([menu, needs, room])
	return found


## The room that a menu standing `where` may take: the whole screen for "fill", and otherwise all but `edge` of it.
func _room(where: String) -> Rect2:
	var whole := Rect2(Vector2.ZERO, size)
	return whole if where == "fill" else whole.grow(-edge)


func _place(frame: Frame) -> void:
	var menu := frame.menu
	if not is_instance_valid(menu) or menu.get_parent() != frame:
		return
	var where: String = menu.get_meta(&"wasd_where", "center")
	var inside := _room("center")
	var room := _room(where)
	if not frame.custom_maximum_size.is_equal_approx(room.size):
		frame.custom_maximum_size = room.size
	var own := frame.get_combined_minimum_size().min(room.size)
	var to := Rect2((size - own) * 0.5, own)
	match where:
		"fill":
			to = room
		"top", "bottom":
			# A band as wide as reads well, and no wider than the screen.
			var wide := minf(maxf(own.x, minf(inside.size.x, maxf(inside.size.y * 1.25, 560.0))), inside.size.x)
			to = Rect2(Vector2((size.x - wide) * 0.5, inside.position.y if where == "top" else inside.end.y - own.y), Vector2(wide, own.y))
		"left", "right":
			to = Rect2(Vector2(inside.position.x if where == "left" else inside.end.x - own.x, (size.y - own.y) * 0.5), own)
	# A frame clips only a menu that scrolls: one that lays its parts out by their anchors may draw past its size.
	var needs := menu.get_combined_minimum_size()
	frame.clip_contents = needs.x > to.size.x + 0.5 or needs.y > to.size.y + 0.5
	frame.rotation = 0.0
	frame.position = to.position.round()
	frame.size = to.size
	frame.pivot_offset = to.size * 0.5


## Gives the buttons of a box the width of the widest, unless the game set them a width of their own since.
func _even(box: Container) -> void:
	if not is_instance_valid(box):
		return
	if not is_ancestor_of(box):
		# Taken out of its menu while the menu is open.
		_unhook(box)
		for made: Node in box.get_children():
			_put_width_back(made as Button)
		return
	var peers := Audit.peers(box)
	if peers.size() < 2:
		return
	if (box is VBoxContainer or box is VFlowContainer) and peers.all(func(made: Button) -> bool: return made.size_flags_horizontal & Control.SIZE_FILL != 0):
		# A column fills its buttons to one width by itself.
		return
	var widest := 0.0
	for made: Button in peers:
		widest = maxf(widest, _own_width(made))
	widest = ceilf(widest)
	for made: Button in peers:
		if not made.has_meta(&"wasd_width"):
			made.set_meta(&"wasd_width", made.custom_minimum_size.x)
		made.set_meta(&"wasd_evened", widest)
		made.custom_minimum_size.x = widest


## The width that a button would take by itself: its own words and icon, or a width the game gave it.
func _own_width(made: Button) -> float:
	var given := made.custom_minimum_size.x
	if made.has_meta(&"wasd_width"):
		if is_equal_approx(given, float(made.get_meta(&"wasd_evened", -1.0))):
			given = made.get_meta(&"wasd_width")
		else:
			# The game set a width of its own after the stage evened it.
			made.set_meta(&"wasd_width", given)
	return maxf(given, made.get_minimum_size().x)


## Gives a frame's menu back its size flags and its buttons their widths, and stops evening them.
func _release(frame: Frame) -> void:
	var menu := frame.menu
	for box: Node in menu.find_children("*", "Container", true, false):
		_unhook(box)
	_unhook(menu)
	for made: Node in menu.find_children("*", "Button", true, false):
		_put_width_back(made as Button)
	menu.size_flags_horizontal = frame.flags[0]
	menu.size_flags_vertical = frame.flags[1]
	for id: int in _evening.keys():
		if not is_instance_valid(instance_from_id(id)):
			_evening.erase(id)


func _put_width_back(made: Button) -> void:
	if made == null or not made.has_meta(&"wasd_width"):
		return
	if is_equal_approx(made.custom_minimum_size.x, float(made.get_meta(&"wasd_evened", -1.0))):
		made.custom_minimum_size.x = made.get_meta(&"wasd_width")
	made.remove_meta(&"wasd_width")
	made.remove_meta(&"wasd_evened")


func _unhook(box: Node) -> void:
	var id := box.get_instance_id()
	if _evening.has(id):
		var even: Callable = _evening[id]
		_evening.erase(id)
		if (box as Container).pre_sort_children.is_connected(even):
			(box as Container).pre_sort_children.disconnect(even)


## A menu leaves its frame: by `let_go()`, or because the game freed it or moved it, which `left` tells of. The frame
## goes once the menu has.
func _on_leaving(child: Node, frame: Frame) -> void:
	if child != frame.menu or frame.letting_go:
		return
	frame.letting_go = true
	_release(frame)
	frame.visible = false
	_drop.call_deferred(frame)
	left.emit(child.get_instance_id())


func _drop(frame: Frame) -> void:
	if is_instance_valid(frame) and frame.get_parent() == self:
		remove_child(frame)
		frame.queue_free()


func _set_edge(to: float) -> void:
	edge = to
	queue_sort()

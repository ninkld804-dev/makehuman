# SPDX-License-Identifier: CC0-1.0
# A check of the interface that is on screen now: text and buttons that the screen's edge cuts off or that lie over
# one another, buttons of one row, column, or grid that differ in width, long words set larger than the rest of their
# row, and words against the edge of their panel; and, when asked for all of it, buttons too small to hit, text too
# small to read, text that sticks out of the panel it stands on, text that stands over the game with nothing to set it
# off, a list that leaves its menu a gap, a HUD that moves with the camera, and a menu that a keyboard cannot reach.
# `WasdUi.audit()` returns it as text.
extends RefCounted

## The most controls with words that are compared with one another.
const COMPARED := 400
## The most findings of a kind that is as often meant as not, such as text that moves with the camera.
const OFTEN_MEANT := 3


## What is wrong with the controls under `root` that show now. Each finding is a Dictionary: "kind", "path", "text"
## (what is wrong and what to do about it), "sure" (true for what is almost certainly a mistake), and "key" (which
## stays the same while the finding does and its control stays where it is). `view` is the screen in the canvas's
## pixels, `scale` what the interface is
## multiplied by, `deep` adds what is only likely, and the parts of the nodes in `skip` are left out, as is every
## control with the meta "wasd_unchecked" and what it holds. The last entry is `{"kind": "count", "controls": n}`.
static func run(root: Node, view: Rect2, scale: float, deep: bool, skip: Array[Node]) -> Array[Dictionary]:
	var found: Array[Dictionary] = []
	var shown: Array[Dictionary] = []
	var backs: Array[Dictionary] = []
	var scrolls: Array[ScrollContainer] = []
	# How many controls there are, how many nodes were drawn before the next, and whether a game is drawn under them.
	var seen := [0, 0, false]
	_gather(root, skip, shown, backs, scrolls, seen, Rect2(-1e7, -1e7, 2e7, 2e7), 1.0, 0)
	var in_tree := root.is_inside_tree()
	var camera_moves := in_tree and root.get_viewport().get_camera_2d() != null
	var game_under: bool = seen[2] or (in_tree and root.get_viewport().get_camera_3d() != null)
	var moving := 0
	# What the screen's edge cuts off, by the parent it is under: a list that runs off the screen is one mistake, not
	# one for each line of it.
	var cuts: Dictionary[int, Array] = {}
	for entry: Dictionary in shown:
		var control: Control = entry["control"]
		var rect: Rect2 = entry["rect"]
		var words_at: Rect2 = entry["text_whole"]
		var name := _name(control)
		if entry["world"]:
			if deep and camera_moves and entry["words"] and moving < OFTEN_MEANT:
				moving += 1
				found.append(_finding("moves", control, false, "%s is under a Node2D, so it moves with the world as the camera does. That is right for a name over a character or a sign in a level; a part of the HUD belongs under a CanvasLayer, or in a place of WasdUi: WasdUi.place(control, \"top_left\")." % name))
			continue
		# Cut off by the screen's edge, unless it scrolls or is clipped on purpose. A picture may well be larger than
		# the screen, and a label matters only as far as its words go.
		var edged := words_at if control is Label else rect
		if (entry["words"] or control is BaseButton or control is Range) and not entry["clipped"] and edged.size.x > 0.0 and edged.size.y > 0.0 \
				and (edged.intersects(view) or _laid_off(control, view)):
			var over_left := view.position.x - edged.position.x
			var over_top := view.position.y - edged.position.y
			var over_right := edged.end.x - view.end.x
			var over_bottom := edged.end.y - view.end.y
			var most := maxf(maxf(over_left, over_right), maxf(over_top, over_bottom))
			if most > maxf(3.0, minf(edged.size.x, edged.size.y) * 0.06):
				var sides := PackedStringArray()
				for side: Array in [[over_left, "left"], [over_top, "top"], [over_right, "right"], [over_bottom, "bottom"]]:
					if float(side[0]) > 3.0:
						sides.append("%s by %d px" % [side[1], roundi(side[0])])
				var holder := control.get_parent()
				var group := holder.get_instance_id() if holder != null else 0
				if not cuts.has(group):
					cuts[group] = []
				cuts[group].append([control, "%s is cut off by the screen's edge (%s). Put it in a container, or in a place of WasdUi with WasdUi.place(), so that it stays on screen at every window size." % [name, ", ".join(sides)],
					str(edged.position.round())])
		if entry["words"] and (control is Label or control is RichTextLabel):
			var cramped := _at_edge(control, words_at, view, scale)
			if cramped != "":
				found.append(_finding("edge", control, true, cramped))
			var loud := _loud(control as Label) if control is Label else ""
			if loud != "":
				found.append(_finding("loud", control, true, loud))
		if deep and entry["words"]:
			# Words that stick out of the panel they stand on.
			var under := _stands_on(control)
			if under != null:
				var base := under.get_global_transform_with_canvas() * Rect2(Vector2.ZERO, under.size)
				var out_by := maxf(maxf(base.position.x - words_at.position.x, words_at.end.x - base.end.x), maxf(base.position.y - words_at.position.y, words_at.end.y - base.end.y))
				if not base.grow(1.0).encloses(view) and out_by > maxf(4.0, minf(words_at.size.x, words_at.size.y) * 0.2):
					found.append(_finding("spill", control, false, "%s sticks out of the %s it stands on by %d px%s. Put it in a container inside the panel, wrap or shorten the text, or let the panel grow with what it holds, as a PanelContainer does." % [
						name, under.get_class(), roundi(out_by), ", which cuts it off there" if under.clip_contents else ""]))
		if deep and control is BaseButton and minf(rect.size.x, rect.size.y) < 26.0 * scale and rect.size.x > 0.0:
			found.append(_finding("small", control, false, "%s is %d by %d px: small to hit. Give it custom_minimum_size of at least %d." % [name, roundi(rect.size.x), roundi(rect.size.y), roundi(32.0 * scale)]))
		if deep and control is Label and entry["words"]:
			var label := control as Label
			var high := label.get_theme_font_size(&"font_size")
			if high < roundi(11.0 * scale):
				found.append(_finding("tiny", control, false, "%s is set at %d px: small to read. The look's smallest text is %d px." % [name, high, roundi(13.0 * scale)]))
			var plain := label.get_theme_constant(&"outline_size") <= 0 and label.get_theme_color(&"font_shadow_color").a < 0.2
			if game_under and plain and label.get_theme_stylebox(&"normal") is StyleBoxEmpty and not _on_a_back(entry, backs):
				found.append(_finding("bare", control, false, "%s stands over the game with no outline and nothing behind it, so it reads badly on a bright or busy view. Set theme_type_variation = \"HudLabel\", or put it on a panel." % name))
	for group: int in cuts:
		var members: Array = cuts[group]
		var holder := instance_from_id(group) as Container
		if holder != null and members.size() >= 3:
			found.append(_finding("cut", holder, true, "%d things in %s run off the screen, the first of them %s. Put the container in a ScrollContainer, show fewer at a time, or make them smaller." % [
				members.size(), _name(holder), _name(members[0][0])], str(members.size())))
		else:
			for member: Array in members:
				found.append(_finding("cut", member[0], true, member[1], member[2]))
	# Buttons that share a row, a column, or a grid, of different widths.
	var holders: Dictionary[int, bool] = {}
	for entry: Dictionary in shown:
		if entry["control"] is Button and not entry["world"] and (entry["control"] as Control).get_parent() is Container:
			holders[(entry["control"] as Control).get_parent().get_instance_id()] = true
	for id: int in holders:
		var holder := instance_from_id(id) as Container
		if not (holder is BoxContainer or holder is GridContainer or holder is FlowContainer):
			continue
		var members := peers(holder)
		var narrow := INF
		var wide := 0.0
		for made: Button in members:
			var across := (made.get_global_transform_with_canvas() * Rect2(Vector2.ZERO, made.size)).size.x
			narrow = minf(narrow, across)
			wide = maxf(wide, across)
		if members.size() >= 2 and wide - narrow > maxf(8.0 * scale, wide * 0.1):
			found.append(_finding("uneven", holder, true, "The %d buttons of %s differ in width, from %d to %d px. Give them one width, the widest one's, as custom_minimum_size.x of each, or cells of one size in a GridContainer; WasdUi.open() evens them in a menu that it shows." % [
				members.size(), _name(holder), roundi(narrow), roundi(wide)]))
	# Words that lie over other words, unless a panel or a shade between the two sets the upper ones off: a menu
	# over a HUD is meant.
	var worded: Array[Dictionary] = []
	for entry: Dictionary in shown:
		if entry["words"] and not entry["world"] and worded.size() < COMPARED:
			worded.append(entry)
	worded.sort_custom(_before)
	for first: int in worded.size():
		var under: Dictionary = worded[first]
		for second: int in range(first + 1, worded.size()):
			var over: Dictionary = worded[second]
			var shared := (under["text_rect"] as Rect2).intersection(over["text_rect"])
			if shared.size.x <= 4.0 or shared.size.y <= 4.0:
				continue
			var smaller := minf((under["text_rect"] as Rect2).get_area(), (over["text_rect"] as Rect2).get_area())
			if smaller <= 0.0 or shared.get_area() < smaller * 0.25:
				continue
			var a: Control = under["control"]
			var b: Control = over["control"]
			if a.is_ancestor_of(b) or b.is_ancestor_of(a):
				continue
			if a is Label and b is Label and (a as Label).text == (b as Label).text:
				# The same words again behind a text are its shadow.
				continue
			var set_off := false
			for back: Dictionary in backs:
				if _before(under, back) and _before(back, over) and (back["rect"] as Rect2).grow(2.0).encloses(shared):
					set_off = true
					break
			if not set_off:
				found.append(_finding("overlap", a, true, "%s and %s lie over one another. Put them in one container (a VBoxContainer or an HBoxContainer), or in different places of WasdUi." % [_name(a), _name(b)],
					"%s|%s|%s" % [b.get_path(), (under["text_rect"] as Rect2).position.round(), (over["text_rect"] as Rect2).position.round()]))
	if deep:
		# A list whose set height leaves its menu a gap while it holds little.
		for scroll: ScrollContainer in scrolls:
			var held := scroll.get_child(0) as Control if scroll.get_child_count() > 0 else null
			if held == null or not held.visible:
				continue
			var holds := held.get_combined_minimum_size().y
			var given := scroll.custom_minimum_size.y
			if given > holds + 40.0 * scale and scroll.size.y < given + 1.0:
				found.append(_finding("gap", scroll, false, "%s is %d px tall and holds %d px, which leaves its menu a gap. Set vertical_scroll_mode = ScrollContainer.SCROLL_MODE_MAXIMIZE_FIRST and custom_maximum_size.y in place of custom_minimum_size.y: it then takes what it holds, up to that height, and scrolls past it." % [
					_name(scroll), roundi(given), roundi(holds)]))
	if deep and root.is_inside_tree():
		var buttons := 0
		for entry: Dictionary in shown:
			if entry["control"] is BaseButton and not (entry["control"] as BaseButton).disabled and (entry["control"] as Control).focus_mode != Control.FOCUS_NONE:
				buttons += 1
		if buttons >= 2 and root.get_viewport().gui_get_focus_owner() == null and root.get_tree().paused:
			found.append({"kind": "focus", "path": "", "sure": false, "key": "focus",
				"text": "The game is paused under %d buttons and none has the focus, so a keyboard or a gamepad cannot reach them. Call grab_focus() on the first, or show the menu with WasdUi.open(), which does." % buttons})
	found.append({"kind": "count", "controls": seen[0]})
	return found


## The buttons of a row, a column, or a grid that share one width: those that show words, but not a check box, a
## switch, a list to pick from, or a button that a row stretches on purpose.
static func peers(box: Container) -> Array[Button]:
	var found: Array[Button] = []
	var along := box is HBoxContainer or box is HFlowContainer
	for child: Node in box.get_children():
		var made := child as Button
		if made == null or not made.visible or made.is_set_as_top_level() or made.is_queued_for_deletion() or made.text.strip_edges() == "" or made is CheckBox or made is CheckButton \
				or made is OptionButton or made is ColorPickerButton:
			continue
		if along and made.size_flags_horizontal & Control.SIZE_EXPAND != 0:
			continue
		found.append(made)
	return found


## What is wrong with words that stand against the edge of the panel they are on, or "": not with a count or a mark,
## which may stand in a corner on purpose.
static func _at_edge(control: Control, words_at: Rect2, view: Rect2, scale: float) -> String:
	var words := (control as Label).text if control is Label else (control as RichTextLabel).get_parsed_text()
	if words.strip_edges().length() < 4 or words_at.size.x <= 0.0 or words_at.size.y <= 0.0:
		return ""
	var under := _stands_on(control)
	if not (under is Panel or under is PanelContainer):
		return ""
	var base := under.get_global_transform_with_canvas() * Rect2(Vector2.ZERO, under.size)
	if base.grow(1.0).encloses(view) or not base.grow(1.0).encloses(words_at):
		return ""
	var room := minf(minf(words_at.position.x - base.position.x, base.end.x - words_at.end.x), minf(words_at.position.y - base.position.y, base.end.y - words_at.end.y))
	if room >= maxf(3.0, 4.0 * scale):
		return ""
	return "%s stands %d px from the edge of the %s it is on, against its frame. Put it in a PanelContainer, whose StyleBox gives room inside, as the look's panels do, or in a MarginContainer within the panel." % [
		_name(control), maxi(roundi(room), 0), under.get_class()]


## What is wrong with a label of long words that is set larger than the other words of its row, after one of them, as
## a value after its name, or "". A title at the head of its row is meant to be larger.
static func _loud(label: Label) -> String:
	var row := label.get_parent() as HBoxContainer
	if row == null or label.text.strip_edges().length() < 20:
		return ""
	var high := label.get_theme_font_size(&"font_size")
	var smallest := 0
	var named := false
	var others := 0.0
	for child: Node in row.get_children():
		var other := child as Label
		if other == null or other == label or not other.visible or other.text.strip_edges() == "":
			continue
		var size := other.get_theme_font_size(&"font_size")
		smallest = size if smallest == 0 else mini(smallest, size)
		others += _text_rect(other).size.x
		named = named or (other.get_index() < label.get_index() and float(size) * 1.2 <= float(high))
	if not named or float(high) < float(smallest) * 1.2 or _text_rect(label).size.x <= others:
		return ""
	return "%s sets long words at %d px beside %d px words in its row: large type is for a number or a word or two. Set it at the row's size (theme_type_variation \"\" or \"MutedLabel\") with autowrap_mode on, or give it a line of its own." % [
		_name(label), high, smallest]


static func _finding(kind: String, control: Control, sure: bool, text: String, more := "") -> Dictionary:
	var path := str(control.get_path()).trim_prefix("/root/")
	return {"kind": kind, "path": path, "sure": sure, "text": text, "key": "%s|%s|%s" % [kind, path, more]}


static func _name(control: Control) -> String:
	var words := ""
	if control is Label:
		words = (control as Label).text
	elif control is Button:
		words = (control as Button).text
	words = words.strip_edges().replace("\n", " ")
	if words.length() > 28:
		words = words.left(26) + "…"
	var path := str(control.get_path()).trim_prefix("/root/")
	return "%s \"%s\" (%s)" % [control.get_class(), words, path] if words != "" else "%s (%s)" % [control.get_class(), path]


## Whether one gathered control is drawn before another: on a lower canvas layer, or earlier on the same one.
static func _before(first: Dictionary, second: Dictionary) -> bool:
	if int(first["layer"]) != int(second["layer"]):
		return int(first["layer"]) < int(second["layer"])
	return int(first["order"]) < int(second["order"])


## Gathers the controls under a node that show something of their own, each with where it is on screen, those that
## draw a back, and the ScrollContainers. `clip` is what the controls over the node leave to see of it, `alpha` how
## much they let through, and `layer` the canvas layer it is drawn on.
static func _gather(node: Node, skip: Array[Node], shown: Array[Dictionary], backs: Array[Dictionary], scrolls: Array[ScrollContainer], seen: Array, clip: Rect2, alpha: float,
		layer: int) -> void:
	if skip.has(node) or node.has_meta(&"wasd_unchecked") or node.is_queued_for_deletion():
		# What the game frees at the end of this frame is gone before it is drawn again.
		return
	if node is CanvasItem and not (node as CanvasItem).visible:
		return
	if node is CanvasLayer:
		if not (node as CanvasLayer).visible:
			return
		layer = (node as CanvasLayer).layer
		clip = Rect2(-1e7, -1e7, 2e7, 2e7)
		alpha = 1.0
	if node is CanvasItem:
		alpha *= (node as CanvasItem).modulate.a
		if alpha < 0.05:
			return
	# A node of a kind that draws or moves, or one with a script, is part of a game; a bare Node2D only holds others.
	if node is Node3D or (node is Node2D and (node.get_class() != "Node2D" or node.get_script() != null)):
		seen[2] = true
	if node is Control:
		seen[0] += 1
		seen[1] += 1
		var control := node as Control
		var onto := control.get_global_transform_with_canvas()
		var rect := onto * Rect2(Vector2.ZERO, control.size)
		var words := (control is Label and (control as Label).text.strip_edges() != "") or (control is RichTextLabel and (control as RichTextLabel).get_parsed_text().strip_edges() != "") \
			or (control is Button and (control as Button).text.strip_edges() != "") or control is LineEdit
		var content := words or control is BaseButton or control is Range or (control is TextureRect and (control as TextureRect).texture != null) \
			or (control.get_script() != null and not control is Container and control.get_child_count() == 0 and control.size.x > 0.0 and control.size.x < 4000.0)
		var left := rect.intersection(clip)
		if content and left.size.x > 0.0 and left.size.y > 0.0:
			shown.append({
				"control": control, "rect": rect, "words": words, "text_whole": onto * _text_rect(control), "text_rect": (onto * _text_rect(control)).intersection(clip),
				"world": _in_world(control), "clipped": _clipped(control), "layer": layer, "order": seen[1],
			})
		if _draws_back(control) and left.size.x > 0.0 and left.size.y > 0.0:
			backs.append({"rect": left, "layer": layer, "order": seen[1]})
		if control is ScrollContainer:
			scrolls.append(control as ScrollContainer)
		# A ScrollContainer clips what it holds unless it is told not to, as WasdUi's frame of a menu that fits is.
		if control.clip_contents:
			clip = left
	for child: Node in node.get_children():
		if child is Viewport:
			continue
		_gather(child, skip, shown, backs, scrolls, seen, clip, alpha, layer)


## Where a control's words are within it: a Label's text takes only as much of the label as it needs, a button's
## words stand in its middle unless it is told otherwise, and a RichTextLabel's begin at its top.
static func _text_rect(control: Control) -> Rect2:
	var whole := Rect2(Vector2.ZERO, control.size)
	if control is Button:
		var button := control as Button
		var takes := button.get_minimum_size().min(whole.size)
		var x := (whole.size.x - takes.x) * 0.5
		match button.alignment:
			HORIZONTAL_ALIGNMENT_LEFT:
				x = 0.0
			HORIZONTAL_ALIGNMENT_RIGHT:
				x = whole.size.x - takes.x
		return Rect2(Vector2(x, (whole.size.y - takes.y) * 0.5), takes)
	if control is RichTextLabel:
		var rich := control as RichTextLabel
		if rich.vertical_alignment != VERTICAL_ALIGNMENT_TOP:
			return whole
		return Rect2(Vector2.ZERO, Vector2(whole.size.x, minf(rich.get_content_height(), whole.size.y)))
	var label := control as Label
	if label == null:
		return whole
	var needs := label.get_minimum_size()
	if label.autowrap_mode != TextServer.AUTOWRAP_OFF:
		needs = Vector2(whole.size.x, label.get_line_count() * label.get_line_height())
	needs = needs.min(whole.size)
	var at := Vector2.ZERO
	match label.horizontal_alignment:
		HORIZONTAL_ALIGNMENT_CENTER:
			at.x = (whole.size.x - needs.x) * 0.5
		HORIZONTAL_ALIGNMENT_RIGHT:
			at.x = whole.size.x - needs.x
	match label.vertical_alignment:
		VERTICAL_ALIGNMENT_CENTER:
			at.y = (whole.size.y - needs.y) * 0.5
		VERTICAL_ALIGNMENT_BOTTOM:
			at.y = whole.size.y - needs.y
	return Rect2(at, needs)


## Whether a control is drawn in the game's world and not on the screen: under a Node2D with no CanvasLayer between.
static func _in_world(control: Control) -> bool:
	var above := control.get_parent()
	while above != null:
		if above is CanvasLayer or above is Viewport:
			return false
		if above is Node2D:
			return true
		above = above.get_parent()
	return false


## Whether a control that is wholly off the screen was laid out there by a container that is itself on screen, as
## the last lines of a list too long for the screen are. A menu that waits off screen is there with its containers.
static func _laid_off(control: Control, view: Rect2) -> bool:
	var above := control.get_parent()
	while above is Container:
		var holder := above as Container
		if (holder.get_global_transform_with_canvas() * Rect2(Vector2.ZERO, holder.size)).intersects(view):
			return true
		above = above.get_parent()
	return false


## Whether something over a control clips it, as a ScrollContainer does, so that being cut off is meant.
static func _clipped(control: Control) -> bool:
	var above := control.get_parent()
	while above is Control:
		if (above as Control).clip_contents:
			return true
		above = above.get_parent()
	return false


## The panel or the picture that a control stands on: the nearest control over it in the tree that draws a back.
## None for what scrolls, and none where that back is a button's or a list's.
static func _stands_on(control: Control) -> Control:
	var above := control.get_parent()
	while above is Control:
		if above is ScrollContainer and (above as Control).clip_contents:
			return null
		if _draws_back(above as Control):
			if above is Panel or above is PanelContainer or above is NinePatchRect or above is ColorRect or above is TextureRect:
				return above as Control
			return null
		above = above.get_parent()
	return null


## Whether something that draws a back, a panel, a shade, or a picture, is drawn before a gathered control and
## behind all of its words.
static func _on_a_back(entry: Dictionary, backs: Array[Dictionary]) -> bool:
	var words_at: Rect2 = entry["text_whole"]
	for back: Dictionary in backs:
		if _before(back, entry) and (back["rect"] as Rect2).grow(2.0).encloses(words_at):
			return true
	return false


static func _draws_back(control: Control) -> bool:
	if control.has_meta(&"wasd_backed"):
		return control.get_meta(&"wasd_backed")
	if control is ColorRect:
		return (control as ColorRect).color.a > 0.25
	return control is Panel or control is PanelContainer or control is TextureRect or control is NinePatchRect or control is BaseButton or control is TabContainer or control is ItemList \
		or control is Tree or control is LineEdit or control is TextEdit

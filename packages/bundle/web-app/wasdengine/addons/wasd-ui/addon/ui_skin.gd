# SPDX-License-Identifier: CC0-1.0
# The frames of WASD UI. A panel, a button, or a bar is described by a few numbers and colors: the shape of its
# corners, its fill, its edges, a shadow. `box()` returns a StyleBox for a description. When a control first draws it,
# it makes a small vector picture of the description, whose corners keep their size while its middle stretches, so
# one picture frames a control of any size. A control too small for the picture's corners, and an engine that draws
# no vector pictures, get a flat box of the same colors.
extends StyleBox

## The middle of a frame's picture, in pixels at a scale of 1: the part that stretches.
const MIDDLE := 6.0

## How many pixels a picture has for each pixel of the game's canvas. WasdUi sets it above 1 where the project
## stretches its canvas over a larger window, so that frames stay as sharp as text does.
static var oversample := 1.0

## The pictures made so far, by their description and `oversample`.
static var _kept: Dictionary[String, Dictionary] = {}
## The patterns made so far, by what they are made of.
static var _tiles: Dictionary[String, ImageTexture] = {}
static var _number := 0

var _spec: Dictionary = {}
## For a box of hard pixels, the width of one of them; 0 for a drawn frame.
var _unit := 0
var _over := 0.0
var _picture: Dictionary = {}
var _tried := false
## For a pill, whose ends are as round as it is high: its pictures by their radius.
var _by_radius: Dictionary[int, Dictionary] = {}
var _plain: StyleBoxFlat
## `_plain` as one rect needs it, where that differs: in its colors times `tone`, and inside a rect thinner than its
## margins.
var _fitted: StyleBoxFlat
## What the frame's picture, or the flat box in its place, is multiplied by when it is drawn: a part that draws a
## frame itself sets it first, as a bar does to flash.
var tone := Color.WHITE


## A StyleBox for a description. Sizes are in pixels. The keys, all optional:
## `corner` ("round", "cut" for a straight cut, "notch" for a round bite), `radius`, and `corners` (four numbers
## from 0 to 1 for the top left, top right, bottom right, and bottom left corner: how much of the radius each takes);
## `pill` (true for ends as round as the box is high, whatever its height); `fill` and `fill_to` (the colors at the
## top and the bottom); `edge`, `edge_to`, and `edge_width`; `lines` (inner lines, each `[inset, width, color]`);
## `gloss` (a light line under the top edge) or, with `gloss_height`, a light band; `lip` and `lip_color` (a thick
## lower edge, as of a key); `shadow`, `shadow_y`, and `shadow_color` (soft); `drop` (Vector2) and `drop_color`
## (hard); `glow` and `glow_color`; `studs` and `stud_size` (a mark in each corner); `ticks`, `tick_length`, and
## `tick_width` (brackets round cut corners); `under` and `under_height` (a bar along the bottom); `grow` (how far
## the frame stands outside its control, or, below 0, inside it); `push` (how far below the control's top the box
## begins, as a key that is held down sits lower); `room` (the space inside: one number, a Vector2 of the sides' and
## the top and bottom's, or four numbers for left, top, right, bottom); `sink` (how far a pressed control's content
## moves down); `pattern` (a Dictionary for `tile()`, of `kind`, `color`, `step`, and `block`: a pattern that repeats
## over the frame's inside).
static func box(spec: Dictionary) -> StyleBox:
	var made := new()
	made._spec = spec
	made._set_room(spec)
	return made


## A box of hard pixels, each `unit` screen pixels wide: an outline, a rim, a raised or sunken edge, corners cut in
## one step, and a hard shadow. The keys: `fill`, `outline`, `rim` (inside the outline), `light` and `dark` (the
## raised edge's upper left and lower right), `sunken`, `drop` (in units), `drop_color`, `under` (a bar along the
## bottom), `grow` (in units), `room`, `sink`, and `pattern`.
static func pixel_box(spec: Dictionary, unit: int) -> StyleBox:
	var made := new()
	made._spec = spec
	made._unit = maxi(unit, 1)
	made._set_room(spec)
	return made


## An Image `wide` by `high` pixels drawn from the inside of an SVG document whose own size is `across` by `down`: a
## check mark, a knob, an arrow, an icon. `blocky` draws it in large pixels, each that many screen pixels wide, and
## each there or not: `alpha` is how much such a picture lets through, since a faint one would have no pixels at all.
## With `oversample` above 1 the image holds more pixels than that. Null where the engine draws no vector pictures.
static func image(inside: String, wide: int, high: int, across: float, down: float, blocky := 0, alpha := 1.0) -> Image:
	var made := Image.new()
	wide = maxi(wide, 1)
	high = maxi(high, 1)
	var cells_wide := maxi(wide / blocky, 1) if blocky > 0 else ceili(wide * oversample)
	var cells_high := maxi(high / blocky, 1) if blocky > 0 else ceili(high * oversample)
	var svg := "<svg xmlns='http://www.w3.org/2000/svg' width='%d' height='%d' viewBox='0 0 %s %s'>%s</svg>" % [cells_wide, cells_high, _n(across), _n(down), inside]
	if made.load_svg_from_string(svg, 1.0) != OK or made.is_empty():
		return null
	if blocky > 0:
		# Every pixel is there or is not, and then grows to a block.
		for y: int in made.get_height():
			for x: int in made.get_width():
				var seen := made.get_pixel(x, y)
				made.set_pixel(x, y, Color(seen, alpha if seen.a >= 0.42 else 0.0))
		var block := maxi(roundi(blocky * oversample), 1)
		made.resize(cells_wide * block, cells_high * block, Image.INTERPOLATE_NEAREST)
	return made


## A small picture that repeats over the inside of a frame, in `color`: `kind` is "lines" (a line across every
## `step` pixels), "dots" (dots `step` pixels apart, every other row moved over), "specks" (one block, `block` pixels
## wide, in every `step`, for a look made of pixels), or "grain" (fine noise).
static func tile(kind: String, color: Color, step := 4, block := 1) -> ImageTexture:
	var per := maxi(ceili(oversample), 1)
	var key := "%s|%s|%d|%d|%d" % [kind, color.to_html(true), step, block, per]
	if _tiles.has(key):
		return _tiles[key]
	step = maxi(step, 2)
	var high := 64 if kind == "grain" else step
	var wide := 1 if kind == "lines" else high
	var made := Image.create_empty(wide * per, high * per, false, Image.FORMAT_RGBA8)
	made.fill(Color(color, 0.0))
	match kind:
		"lines":
			for y: int in per:
				for x: int in wide * per:
					made.set_pixel(x, y, color)
		"specks":
			for y: int in mini(block, step) * per:
				for x: int in mini(block, step) * per:
					made.set_pixel(x, y, color)
		"dots":
			var radius := high * per * 0.11
			for y: int in high * per:
				for x: int in wide * per:
					var at := Vector2(x + 0.5, y + 0.5)
					var near := minf(at.distance_to(Vector2(wide, high) * per * 0.25), at.distance_to(Vector2(wide, high) * per * 0.75))
					made.set_pixel(x, y, Color(color, color.a * clampf(radius - near + 0.5, 0.0, 1.0)))
		_:
			# The same grain every time, so that a panel does not change as it is drawn again.
			var chance := RandomNumberGenerator.new()
			chance.seed = 20261
			for y: int in high * per:
				for x: int in wide * per:
					var much := chance.randf()
					made.set_pixel(x, y, Color(color, color.a * much * much))
	var texture := ImageTexture.create_from_image(made)
	if per > 1:
		texture.set_size_override(Vector2i(wide, high))
	_tiles[key] = texture
	return texture


## The same as a texture that is `wide` by `high` pixels on the canvas, however many its image holds.
static func picture(inside: String, wide: int, high: int, across: float, down: float, blocky := 0) -> ImageTexture:
	wide = maxi(wide, 1)
	high = maxi(high, 1)
	var drawn := image(inside, wide, high, across, down, blocky)
	if drawn == null:
		return ImageTexture.create_from_image(Image.create_empty(wide, high, false, Image.FORMAT_RGBA8))
	var made := ImageTexture.create_from_image(drawn)
	if drawn.get_width() != wide or drawn.get_height() != high:
		made.set_size_override(Vector2i(wide, high))
	return made


## A color as an SVG paint: the attribute `name` and, for a color that is not opaque, `name-opacity`.
static func paint(name: String, color: Color) -> String:
	if color.a >= 0.999:
		return "%s='#%s'" % [name, color.to_html(false)]
	return "%s='#%s' %s-opacity='%s'" % [name, color.to_html(false), name, String.num(color.a, 3)]


## The outline of a box as SVG path data: `rect` with each corner shaped as `corner` says, `radii` for the top left,
## top right, bottom right, and bottom left.
static func outline(rect: Rect2, radii: Array, corner: String) -> String:
	var x0 := rect.position.x
	var y0 := rect.position.y
	var x1 := rect.end.x
	var y1 := rect.end.y
	var most := minf(rect.size.x, rect.size.y) * 0.5
	var r: Array[float] = []
	for index: int in 4:
		r.append(clampf(float(radii[index]), 0.0, most))
	# A round corner bulges out, a notch bites in, and a cut is straight.
	var sweep := 0 if corner == "notch" else 1
	var parts := PackedStringArray()
	parts.append("M%s %s" % [_n(x0 + r[0]), _n(y0)])
	parts.append("H%s" % _n(x1 - r[1]))
	parts.append(_turn(r[1], x1, y0 + r[1], corner, sweep))
	parts.append("V%s" % _n(y1 - r[2]))
	parts.append(_turn(r[2], x1 - r[2], y1, corner, sweep))
	parts.append("H%s" % _n(x0 + r[3]))
	parts.append(_turn(r[3], x0, y1 - r[3], corner, sweep))
	parts.append("V%s" % _n(y0 + r[0]))
	parts.append(_turn(r[0], x0 + r[0], y0, corner, sweep))
	parts.append("Z")
	return "".join(parts)


## Forgets the pictures made so far: a look that is built again draws its own.
static func forget() -> void:
	_kept.clear()
	_tiles.clear()


func _draw(to_canvas_item: RID, rect: Rect2) -> void:
	if _over != oversample:
		_over = oversample
		_picture = {}
		_tried = false
		_by_radius.clear()
	var part := _fitting(rect.size)
	if part.is_empty():
		if _plain == null:
			_plain = _flat_pixels(_spec, _unit) if _unit > 0 else _flat(_spec)
		var shown := _plain_in(rect)
		# Nothing shows of a box under a pixel high or wide, which only a rect under a pixel leaves.
		var inside := rect.grow_individual(shown.expand_margin_left, shown.expand_margin_top, shown.expand_margin_right, shown.expand_margin_bottom)
		if inside.size.x >= 1.0 and inside.size.y >= 1.0:
			shown.draw(to_canvas_item, rect)
		return
	var cut: Array = part["cut"]
	var out: Array = part["out"]
	var size: Vector2 = part["size"]
	var per: Vector2 = part["per"]
	var texture: RID = (part["texture"] as Texture2D).get_rid()
	var left: float = rect.position.x - out[0]
	var top: float = rect.position.y - out[1]
	var right: float = rect.end.x + out[2]
	var bottom: float = rect.end.y + out[3]
	# Nine pieces: the corners as they are, the edges stretched along, the middle both ways.
	var xs: Array[float] = [left, left + cut[0], right - cut[2], right]
	var ys: Array[float] = [top, top + cut[1], bottom - cut[3], bottom]
	var us: Array[float] = [0.0, cut[0] * per.x, (size.x - cut[2]) * per.x, size.x * per.x]
	var vs: Array[float] = [0.0, cut[1] * per.y, (size.y - cut[3]) * per.y, size.y * per.y]
	for row: int in 3:
		var high := ys[row + 1] - ys[row]
		if high <= 0.0:
			continue
		for column: int in 3:
			var wide := xs[column + 1] - xs[column]
			if wide <= 0.0:
				continue
			RenderingServer.canvas_item_add_texture_rect_region(to_canvas_item, Rect2(xs[column], ys[row], wide, high), texture,
					Rect2(us[column], vs[row], us[column + 1] - us[column], vs[row + 1] - vs[row]), tone, false, false)
	var pattern: Dictionary = _spec.get("pattern", {})
	if not pattern.is_empty():
		# The pattern lies over the frame's inside: within its lines, and clear of what its corners cut away.
		var field := rect.grow(float(_spec.get("grow", 0.0)) * (float(_unit) if _unit > 0 else 1.0) - _field_inset())
		var laid := tile(pattern.get("kind", "grain"), pattern.get("color", Color(1, 1, 1, 0.05)), int(pattern.get("step", 4)), int(pattern.get("block", 1)))
		if laid != null and field.size.x > 2.0 and field.size.y > 2.0:
			RenderingServer.canvas_item_add_texture_rect(to_canvas_item, field, laid.get_rid(), true, tone)


## The flat box in place of the picture, for a rect: in its colors times `tone`. A box that stands inside its rect, as
## the fill of a bar does, stands in by its margins where the rect holds them and a pixel of the box; in a thinner rect,
## as of a thin bar, by as much as leaves that pixel, drawn whole.
func _plain_in(rect: Rect2) -> StyleBoxFlat:
	var margin := _plain.expand_margin_left
	var across := margin
	var down := margin
	if margin < 0.0:
		across = minf(maxf(margin, (1.0 - rect.size.x) * 0.5), 0.0)
		down = minf(maxf(margin, (1.0 - rect.size.y) * 0.5), 0.0)
	var taken_in := across != margin or down != margin
	if tone == Color.WHITE and not taken_in:
		return _plain
	if _fitted == null:
		_fitted = _plain.duplicate() as StyleBoxFlat
	_fitted.bg_color = _plain.bg_color * tone
	_fitted.border_color = _plain.border_color * tone
	# Smoothed edges would leave a line a pixel high half on each of two rows of pixels, in half its color.
	_fitted.anti_aliasing = _plain.anti_aliasing and not taken_in
	_fitted.expand_margin_left = across
	_fitted.expand_margin_right = across
	_fitted.expand_margin_top = down
	_fitted.expand_margin_bottom = down
	return _fitted


## How far inside its box a frame's pattern begins.
func _field_inset() -> float:
	if _unit > 0:
		return float(_unit) * 2.0
	var corner: String = _spec.get("corner", "round")
	var share := 0.3 if corner == "round" else (0.5 if corner == "cut" else 0.71)
	var deepest: float = _spec.get("edge_width", 0.0)
	for line: Array in _spec.get("lines", []):
		deepest = maxf(deepest, float(line[0]) + float(line[1]))
	return ceilf(maxf(deepest, float(_spec.get("radius", 0.0)) * share)) + 1.0


func _set_room(spec: Dictionary) -> void:
	var room := _room(spec.get("room", 0.0))
	var sink: float = spec.get("sink", 0.0)
	content_margin_left = room[0]
	content_margin_top = room[1] + sink
	content_margin_right = room[2]
	content_margin_bottom = maxf(room[3] - sink, 0.0)


## The picture for a control of a size, or nothing if no picture fits it.
func _fitting(size: Vector2) -> Dictionary:
	var part: Dictionary
	if _unit == 0 and _spec.get("pill", false):
		var radius := int(floorf((minf(size.x, size.y) + float(_spec.get("grow", 0.0)) * 2.0) * 0.5))
		if radius < 1:
			return {}
		if not _by_radius.has(radius):
			var spec := _spec.duplicate()
			spec["radius"] = float(radius)
			_by_radius[radius] = _made(spec, 0)
		part = _by_radius[radius]
	else:
		if not _tried:
			_tried = true
			_picture = _made(_spec, _unit)
		part = _picture
	if part.is_empty():
		return part
	var need: Vector2 = part["need"]
	if size.x < need.x - 0.5 or size.y < need.y - 0.5:
		return {}
	return part


static func _made(spec: Dictionary, unit: int) -> Dictionary:
	var key := "%s|%d|%s" % [spec, unit, oversample]
	if not _kept.has(key):
		_kept[key] = _pixels(spec, unit) if unit > 0 else _drawn(spec)
	return _kept[key]


static func _turn(radius: float, x: float, y: float, corner: String, sweep: int) -> String:
	if radius <= 0.0:
		return ""
	if corner == "cut":
		return "L%s %s" % [_n(x), _n(y)]
	return "A%s %s 0 0 %d %s %s" % [_n(radius), _n(radius), sweep, _n(x), _n(y)]


static func _n(value: float) -> String:
	return String.num(value, 2)


static func _room(given: Variant) -> Array[float]:
	if given is Array:
		return [float(given[0]), float(given[1]), float(given[2]), float(given[3])]
	if given is Vector2:
		return [(given as Vector2).x, (given as Vector2).y, (given as Vector2).x, (given as Vector2).y]
	return [float(given), float(given), float(given), float(given)]


## How much of the radius an outline keeps when it is drawn `inset` pixels inside the box: a line that follows a
## cut or a notch at a steady distance turns less far in than one that follows a round corner.
static func _inner_radius(radius: float, inset: float, corner: String) -> float:
	var lost := inset
	if corner == "cut":
		lost = inset * 0.586
	elif corner == "notch":
		lost = inset * 0.414
	return maxf(radius - lost, 0.0)


static func _radii(spec: Dictionary, inset: float) -> Array:
	var radius: float = spec.get("radius", 0.0)
	var corner: String = spec.get("corner", "round")
	var shares: Array = spec.get("corners", [1, 1, 1, 1])
	var result := []
	for index: int in 4:
		var whole := radius * float(shares[index])
		result.append(_inner_radius(whole, inset, corner) if whole > 0.0 else 0.0)
	return result


## A gradient from the top of a picture's middle to its bottom, so that the corners above and below it are of one
## color each and the change of color stretches with the middle.
static func _gradient(id: String, from: Color, to: Color, top: float) -> String:
	return "<linearGradient id='%s' gradientUnits='userSpaceOnUse' x1='0' y1='%s' x2='0' y2='%s'><stop offset='0' %s/><stop offset='1' %s/></linearGradient>" % [
		id, _n(top), _n(top + MIDDLE), paint("stop-color", from).replace("stop-color-opacity", "stop-opacity"), paint("stop-color", to).replace("stop-color-opacity", "stop-opacity")]


## The picture of a description and how it is cut into corners, edges, and a middle: `texture`; `size`, in pixels of
## the canvas; `per`, the texture's pixels for each of them; `cut`, how much of the left, top, right, and bottom
## keeps its size; `out`, how far the picture stands outside its control on each side; and `need`, the smallest
## control it fits. Empty where the engine draws no vector pictures.
static func _drawn(spec: Dictionary) -> Dictionary:
	var corner: String = spec.get("corner", "round")
	var radius: float = spec.get("radius", 0.0)
	var fill: Color = spec.get("fill", Color(0, 0, 0, 0))
	var fill_to: Color = spec.get("fill_to", fill)
	var edge: Color = spec.get("edge", Color(0, 0, 0, 0))
	var edge_to: Color = spec.get("edge_to", edge)
	var edge_width: float = spec.get("edge_width", 0.0) if edge.a > 0.0 or edge_to.a > 0.0 else 0.0
	var lines: Array = spec.get("lines", [])
	var lip: float = ceilf(spec.get("lip", 0.0))
	var shadow: float = spec.get("shadow", 0.0)
	var shadow_y: float = spec.get("shadow_y", 0.0)
	var glow: float = spec.get("glow", 0.0)
	var drop: Vector2 = spec.get("drop", Vector2.ZERO)
	var grow: float = spec.get("grow", 0.0)
	var stud: float = spec.get("stud_size", 0.0) if spec.has("studs") else 0.0
	var tick: float = spec.get("tick_length", 0.0) if spec.has("ticks") else 0.0
	var tick_width: float = spec.get("tick_width", 2.0)
	var gloss_height: float = spec.get("gloss_height", 0.0)
	var under_height: float = spec.get("under_height", 0.0) if spec.has("under") else 0.0
	var push: float = ceilf(spec.get("push", 0.0))
	var pill: bool = spec.get("pill", false)

	# Room round the box for what spills out of it.
	var blur := ceilf(shadow * 1.6)
	var halo := ceilf(glow * 1.6)
	var pad_left := maxf(maxf(blur, halo), ceilf(-drop.x))
	var pad_right := maxf(maxf(blur, halo), ceilf(drop.x))
	var pad_top := maxf(maxf(blur - floorf(shadow_y), halo), maxf(ceilf(-drop.y), 0.0))
	var pad_bottom := maxf(maxf(blur + ceilf(shadow_y) if shadow > 0.0 else 0.0, halo), ceilf(drop.y))
	# The corners keep their size: each reaches as far along an edge as anything in it turns. A line that follows a
	# cut or a notch from inside ends its turn farther from the corner than the outline does.
	var deepest := edge_width
	for line: Array in lines:
		deepest = maxf(deepest, float(line[0]) + float(line[1]))
	var spread := 0.414 if corner == "cut" else (0.586 if corner == "notch" else 0.0)
	var reach := radius + deepest * spread if radius > 0.0 else 0.0
	if tick > 0.0:
		reach = maxf(reach, radius + tick + tick_width)
	if stud > 0.0:
		reach = maxf(reach, (radius * 0.36 if corner == "notch" else maxf(radius * 0.3, edge_width) + stud) + stud)
	var zone := ceilf(maxf(reach, deepest)) + (0.0 if pill else 1.0)
	var zone_top := maxf(zone, ceilf(edge_width + gloss_height + 4.0) if gloss_height > 0.0 else zone)
	var zone_bottom := maxf(zone, ceilf(edge_width + under_height + 1.0)) + lip
	var zone_side := maxf(zone, ceilf(edge_width + gloss_height * 0.5 + 5.0) if gloss_height > 0.0 else zone)
	var wide := pad_left + zone_side * 2.0 + MIDDLE + pad_right
	var high := pad_top + push + zone_top + MIDDLE + zone_bottom + pad_bottom
	var whole := Rect2(pad_left, pad_top + push, wide - pad_left - pad_right, high - pad_top - push - pad_bottom)
	var face := Rect2(whole.position, Vector2(whole.size.x, whole.size.y - lip))
	var middle_top := pad_top + push + zone_top

	_number += 1
	var id := "w%d" % _number
	var defs := PackedStringArray()
	var body := PackedStringArray()
	for kind: Array in [["s", shadow], ["g", glow]]:
		if float(kind[1]) > 0.0:
			defs.append("<filter id='%s%s' x='-200%%' y='-200%%' width='500%%' height='500%%'><feGaussianBlur stdDeviation='%s'/></filter>" % [id, kind[0], _n(float(kind[1]) * 0.5)])
	var shape := outline(whole, _radii(spec, 0.0), corner)
	if shadow > 0.0:
		body.append("<path d='%s' %s filter='url(#%ss)' transform='translate(0 %s)'/>" % [shape, paint("fill", spec.get("shadow_color", Color(0, 0, 0, 0.4))), id, _n(shadow_y)])
	if glow > 0.0:
		body.append("<path d='%s' %s filter='url(#%sg)'/>" % [shape, paint("fill", spec.get("glow_color", Color(1, 1, 1, 0.4))), id])
	if drop != Vector2.ZERO:
		body.append("<path d='%s' %s transform='translate(%s %s)'/>" % [shape, paint("fill", spec.get("drop_color", Color(0, 0, 0, 1))), _n(drop.x), _n(drop.y)])

	var half := edge_width * 0.5
	var stroke := ""
	if edge_width > 0.0:
		if edge_to != edge:
			defs.append(_gradient(id + "e", edge, edge_to, middle_top))
			stroke = " stroke='url(#%se)' stroke-width='%s'" % [id, _n(edge_width)]
		else:
			stroke = " %s stroke-width='%s'" % [paint("stroke", edge), _n(edge_width)]
	if lip > 0.0:
		body.append("<path d='%s' %s%s/>" % [outline(whole.grow(-half), _radii(spec, half), corner), paint("fill", spec.get("lip_color", fill_to.darkened(0.3))), stroke])
	var filling := paint("fill", fill)
	if fill_to != fill:
		defs.append(_gradient(id + "f", fill, fill_to, middle_top))
		filling = "fill='url(#%sf)'" % id
	elif fill.a <= 0.0:
		filling = "fill='none'"
	body.append("<path d='%s' %s%s/>" % [outline(face.grow(-half), _radii(spec, half), corner), filling, stroke])

	if spec.has("gloss"):
		var gloss: Color = spec["gloss"]
		if gloss_height > 0.0:
			# A light band inside the top, round at its ends.
			var band := Rect2(face.position.x + edge_width + 4.0, face.position.y + edge_width + 3.0, face.size.x - edge_width * 2.0 - 8.0, gloss_height)
			body.append("<rect x='%s' y='%s' width='%s' height='%s' rx='%s' %s/>" % [_n(band.position.x), _n(band.position.y), _n(band.size.x), _n(band.size.y), _n(minf(gloss_height * 0.5, maxf(radius - edge_width - 3.0, 1.0))), paint("fill", gloss)])
		else:
			var from := face.position.x + maxf(radius, edge_width + 1.0)
			var to := face.end.x - maxf(radius, edge_width + 1.0)
			body.append("<path d='M%s %sH%s' %s stroke-width='1' fill='none'/>" % [_n(from), _n(face.position.y + edge_width + 0.5), _n(to), paint("stroke", gloss)])
	for line: Array in lines:
		var inset := float(line[0]) + float(line[1]) * 0.5
		body.append("<path d='%s' fill='none' %s stroke-width='%s'/>" % [outline(face.grow(-inset), _radii(spec, inset), corner), paint("stroke", line[2]), _n(float(line[1]))])
	if under_height > 0.0:
		var from := face.position.x + maxf(radius, edge_width)
		var to := face.end.x - maxf(radius, edge_width)
		body.append("<rect x='%s' y='%s' width='%s' height='%s' %s/>" % [_n(from), _n(face.end.y - edge_width - under_height), _n(to - from), _n(under_height), paint("fill", spec["under"])])
	var shares: Array = spec.get("corners", [1, 1, 1, 1])
	var corners_at: Array[Vector2] = [whole.position, Vector2(whole.end.x, whole.position.y), whole.end, Vector2(whole.position.x, whole.end.y)]
	var inward: Array[Vector2] = [Vector2(1, 1), Vector2(-1, 1), Vector2(-1, -1), Vector2(1, -1)]
	if stud > 0.0:
		for index: int in 4:
			if float(shares[index]) <= 0.0:
				continue
			# In the bite of a notch, or just inside any other corner.
			var middle := corners_at[index] + inward[index] * (radius * 0.36 if corner == "notch" else maxf(radius * 0.3, edge_width) + stud)
			body.append("<path d='M%s %sL%s %sL%s %sL%sZ' %s/>" % [_n(middle.x), _n(middle.y - stud), _n(middle.x + stud), _n(middle.y), _n(middle.x), _n(middle.y + stud), "%s %s" % [_n(middle.x - stud), _n(middle.y)], paint("fill", spec["studs"])])
	if tick > 0.0:
		var inset := tick_width * 0.5
		for index: int in 4:
			var bend := radius * float(shares[index])
			if bend <= 0.0:
				continue
			var at := corners_at[index] + inward[index] * inset
			var along := Vector2(inward[index].x, 0.0)
			var down := Vector2(0.0, inward[index].y)
			var cut := _inner_radius(bend, inset, corner)
			var points := [at + down * (cut + tick), at + down * cut, at + along * cut, at + along * (cut + tick)]
			body.append("<path d='M%s %sL%s %sL%s %sL%s %s' fill='none' %s stroke-width='%s' stroke-linecap='square'/>" % [_n(points[0].x), _n(points[0].y), _n(points[1].x), _n(points[1].y), _n(points[2].x), _n(points[2].y), _n(points[3].x), _n(points[3].y), paint("stroke", spec["ticks"]), _n(tick_width)])

	var pixels_wide := ceili(wide * oversample)
	var pixels_high := ceili(high * oversample)
	var svg := "<svg xmlns='http://www.w3.org/2000/svg' width='%d' height='%d' viewBox='0 0 %s %s' preserveAspectRatio='none'><defs>%s</defs>%s</svg>" % [
		pixels_wide, pixels_high, _n(wide), _n(high), "".join(defs), "".join(body)]
	var image := Image.new()
	if image.load_svg_from_string(svg, 1.0) != OK or image.is_empty():
		return {}
	var cut: Array[float] = [pad_left + zone_side, pad_top + push + zone_top, pad_right + zone_side, pad_bottom + zone_bottom]
	var out: Array[float] = [pad_left + grow, pad_top + grow, pad_right + grow, pad_bottom + grow]
	return {
		"texture": ImageTexture.create_from_image(image), "size": Vector2(wide, high), "per": Vector2(pixels_wide / wide, pixels_high / high), "cut": cut, "out": out,
		"need": Vector2(cut[0] + cut[2] - out[0] - out[2], cut[1] + cut[3] - out[1] - out[3]),
	}


## A flat box of a description's colors, for a control too small for its picture and for an engine that draws no
## vector pictures.
static func _flat(spec: Dictionary) -> StyleBoxFlat:
	var made := StyleBoxFlat.new()
	var fill: Color = spec.get("fill", Color(0, 0, 0, 0))
	made.bg_color = fill.lerp(spec.get("fill_to", fill), 0.5)
	made.draw_center = made.bg_color.a > 0.0
	var lines: Array = spec.get("lines", [])
	var edge_width: int = ceili(spec.get("edge_width", 0.0))
	made.border_color = spec.get("edge", Color(0, 0, 0, 0))
	if not lines.is_empty() and edge_width <= 1:
		# The line that carries the frame's color, in place of the dark one round it.
		made.border_color = lines[0][2]
		edge_width = maxi(edge_width, 1)
	made.set_border_width_all(edge_width)
	var shares: Array = spec.get("corners", [1, 1, 1, 1])
	var radius: float = 4096.0 if spec.get("pill", false) else float(spec.get("radius", 0.0))
	made.corner_radius_top_left = roundi(radius * float(shares[0]))
	made.corner_radius_top_right = roundi(radius * float(shares[1]))
	made.corner_radius_bottom_right = roundi(radius * float(shares[2]))
	made.corner_radius_bottom_left = roundi(radius * float(shares[3]))
	made.corner_detail = 1 if spec.get("corner", "round") == "cut" else 8
	made.anti_aliasing = radius > 0.0
	var grow: float = spec.get("grow", 0.0)
	made.set_expand_margin_all(grow)
	return made


## The picture of a box of hard pixels, as `_drawn()` gives one for a frame.
static func _pixels(spec: Dictionary, unit: int) -> Dictionary:
	var fill: Color = spec.get("fill", Color(0, 0, 0, 0))
	var outline_color: Color = spec.get("outline", Color(0, 0, 0, 0))
	var rim: Color = spec.get("rim", Color(0, 0, 0, 0))
	var light: Color = spec.get("light", Color(0, 0, 0, 0))
	var dark: Color = spec.get("dark", Color(0, 0, 0, 0))
	var drop: int = spec.get("drop", 0)
	var grow: int = spec.get("grow", 0)
	if spec.get("sunken", false):
		var swap := light
		light = dark
		dark = swap
	# In units: an outline, a rim, an edge, and two of the middle.
	var rings := (1 if outline_color.a > 0.0 else 0) + (1 if rim.a > 0.0 else 0) + (1 if light.a > 0.0 or dark.a > 0.0 else 0)
	var cells := rings * 2 + 2 + drop
	var image := Image.create_empty(cells, cells, false, Image.FORMAT_RGBA8)
	var size := cells - drop
	var cut_corners := outline_color.a > 0.0
	if drop > 0:
		var shade: Color = spec.get("drop_color", Color(0, 0, 0, 0.5))
		for y: int in size:
			for x: int in size:
				if not _corner_cell(x, y, size, cut_corners):
					image.set_pixel(x + drop, y + drop, shade)
	for y: int in size:
		for x: int in size:
			if _corner_cell(x, y, size, cut_corners):
				if drop == 0 or x < drop or y < drop or _corner_cell(x - drop, y - drop, size, cut_corners):
					image.set_pixel(x, y, Color(0, 0, 0, 0))
				continue
			var ring := mini(mini(x, y), mini(size - 1 - x, size - 1 - y))
			var color := fill
			var index := ring
			if outline_color.a > 0.0:
				if index == 0:
					color = outline_color
				index -= 1
			if rim.a > 0.0:
				if index == 0:
					color = rim
				index -= 1
			if (light.a > 0.0 or dark.a > 0.0) and index == 0:
				# The upper left catches the light.
				color = light if (x == ring or y == ring) and not (x == size - 1 - ring or y == size - 1 - ring) else dark
				if (x == ring and y == size - 1 - ring) or (y == ring and x == size - 1 - ring):
					color = light.lerp(dark, 0.5)
			image.set_pixel(x, y, color)
	if spec.has("under"):
		for x: int in range(rings, size - rings):
			image.set_pixel(x, size - 1 - rings, spec["under"])
	var block := maxi(roundi(unit * oversample), 1)
	image.resize(cells * block, cells * block, Image.INTERPOLATE_NEAREST)
	var margin := float((rings + 1) * unit)
	var cut: Array[float] = [margin, margin, margin + drop * unit, margin + drop * unit]
	var out: Array[float] = [float(grow * unit), float(grow * unit), float((drop + grow) * unit), float((drop + grow) * unit)]
	return {
		"texture": ImageTexture.create_from_image(image), "size": Vector2(cells * unit, cells * unit), "per": Vector2(float(block) / unit, float(block) / unit), "cut": cut, "out": out,
		"need": Vector2(cut[0] + cut[2] - out[0] - out[2], cut[1] + cut[3] - out[1] - out[3]),
	}


## A flat box of the colors of a box of hard pixels, for a control too small for its picture.
static func _flat_pixels(spec: Dictionary, unit: int) -> StyleBoxFlat:
	var made := StyleBoxFlat.new()
	made.bg_color = spec.get("fill", Color(0, 0, 0, 0))
	made.draw_center = made.bg_color.a > 0.0
	var around: Color = spec.get("outline", Color(0, 0, 0, 0))
	if around.a <= 0.0:
		around = spec.get("rim", Color(0, 0, 0, 0))
	made.border_color = around
	made.set_border_width_all(unit if around.a > 0.0 else 0)
	made.anti_aliasing = false
	made.set_expand_margin_all(float(int(spec.get("grow", 0)) * unit))
	return made


## Whether a cell is one of the four that a box of pixels leaves out at its corners.
static func _corner_cell(x: int, y: int, size: int, cut: bool) -> bool:
	return cut and (x == 0 or x == size - 1) and (y == 0 or y == size - 1)

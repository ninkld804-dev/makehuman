# SPDX-License-Identifier: CC0-1.0
# Weather in one node: rain, drizzle, storms with lightning, snow, blizzards, and fog by name, with a wind that
# everything shares and what the weather leaves behind, snow that settles and wet ground with puddles. The rain and
# snow fill a box of air round the camera, moved by a shader with no particle system. With a WASD Look node in the
# scene the sky goes gray and the fog thickens with the weather; without one, only what falls and blows changes.
class_name WasdWeather3D
extends Node3D

## The weather began to change to another.
signal weather_changed(weather: String)
## Lightning struck: the flash shows now, and the thunder is due after `seconds_to_thunder`.
signal lightning(seconds_to_thunder: float)

const FALL_SHADER := preload("res://addons/wasd_weather/fall.gdshader")
const SPLASH_SHADER := preload("res://addons/wasd_weather/splash.gdshader")
const COVER_SHADER := preload("res://addons/wasd_weather/cover.gdshader")

## What each weather is made of: how much rain and snow falls (0 to 1), how far the sky clouds over (0 to 1), the
## fog it adds as a density per meter, the wind in meters a second, and lightning strikes a minute.
const WEATHERS := {
	"clear": {"rain": 0.0, "snow": 0.0, "overcast": 0.0, "fog": 0.0, "wind": 1.0, "lightning": 0.0},
	"cloudy": {"rain": 0.0, "snow": 0.0, "overcast": 0.6, "fog": 0.0005, "wind": 2.0, "lightning": 0.0},
	"drizzle": {"rain": 0.3, "snow": 0.0, "overcast": 0.8, "fog": 0.0015, "wind": 2.0, "lightning": 0.0},
	"rain": {"rain": 0.7, "snow": 0.0, "overcast": 0.9, "fog": 0.003, "wind": 4.0, "lightning": 0.0},
	"storm": {"rain": 1.0, "snow": 0.0, "overcast": 1.0, "fog": 0.006, "wind": 10.0, "lightning": 6.0},
	"snow": {"rain": 0.0, "snow": 0.6, "overcast": 0.8, "fog": 0.003, "wind": 1.5, "lightning": 0.0},
	"blizzard": {"rain": 0.0, "snow": 1.0, "overcast": 1.0, "fog": 0.02, "wind": 12.0, "lightning": 0.0},
	"fog": {"rain": 0.0, "snow": 0.0, "overcast": 0.7, "fog": 0.03, "wind": 0.5, "lightning": 0.0},
}
## Nodes in this group with a method `set_wind(wind: Vector3)` are told the wind whenever it changes, and within
## half a second of joining. When the weather leaves the tree, those it told are told Vector3.ZERO.
const WIND_GROUP := &"wasd_wind"
## Nodes in this group, and everything under them, never take snow or wetness.
const BARE_GROUP := &"wasd_weather_bare"
const RAIN_CARDS := 2400
const SNOW_CARDS := 2000
## The boxes of air round the camera that the rain and the snow fill, in meters.
const RAIN_BOX := Vector3(20, 14, 20)
const SNOW_BOX := Vector3(18, 10, 18)
const SPLASH_CARDS := 600
## The cover's render priority: below WASD Decals' marks (-1) and everything else, which draws at 0.
const COVER_PRIORITY := -2
## Covered meshes looked at each frame while things are wet or snowy, for one whose own overlay the game has taken
## off again: that one takes the cover back.
const RECHECKS := 32

## The weather by name: one of WEATHERS. Setting it changes the weather over `change_seconds`.
@export var weather := "clear": set = set_weather
## Seconds a change of weather takes.
@export_range(0.0, 600.0, 0.1) var change_seconds := 8.0
## The compass direction the wind blows toward, in degrees (0 toward -Z, 90 toward +X), and what multiplies each
## weather's wind.
@export_range(-180.0, 360.0, 0.1) var wind_heading := 70.0
@export_range(0.0, 4.0, 0.01) var wind_strength := 1.0
## Rings where rain meets level ground, at the height `ground`. Leave them off over hills.
@export var splashes := false
@export var ground := 0.0
## True while the camera is indoors or under a roof: nothing falls before it, and the rest of the weather goes on.
@export var sheltered := false
## Seconds of steady rain or snow until the ground is soaked or covered, and how many times longer drying and
## melting take.
@export_range(1.0, 3600.0, 0.1) var settle_seconds := 40.0
@export_range(0.1, 20.0, 0.1) var clear_slowness := 3.0

## How wet things are and how much snow lies, from 0 to 1. The weather moves both; set them to begin a scene soaked
## or snowed in.
var wetness := 0.0
var snow_cover := 0.0

var _from: Dictionary = WEATHERS["clear"]
var _to: Dictionary = WEATHERS["clear"]
var _mixed := 1.0
var _mix_seconds := 0.0
var _now: Dictionary = WEATHERS["clear"].duplicate()
var _clock := 0.0
var _rain := MultiMeshInstance3D.new()
var _snow := MultiMeshInstance3D.new()
var _rings := MultiMeshInstance3D.new()
var _rain_material := ShaderMaterial.new()
var _snow_material := ShaderMaterial.new()
var _ring_material := ShaderMaterial.new()
var _cover_material := ShaderMaterial.new()
## How far the rain and the snow have come since the start: the wind changes, and what is in the air keeps its place.
var _rain_way := Vector3.ZERO
var _snow_way := Vector3.ZERO
var _cover_roots: Array[WeakRef] = []
var _covered: Array[WeakRef] = []
var _covering := false
## The covered mesh looked at last for an overlay the game has taken off.
var _recheck := 0
## Plants that snow buries, each as [the node, its height without snow]: LiteTerrain's lifted grass, which an
## overlay cannot follow, and SimpleGrassTextured's tufts.
var _buried: Array[Array] = []
var _buried_at := -1.0
var _flash := DirectionalLight3D.new()
var _flash_left := 0.0
var _flash_energy := 0.0
## The environment whose sky a flash brightens, and how bright that sky was before the flash.
var _flash_shown: Environment
var _flash_sky := 1.0
## The look that was told the overcast and the fog, by instance id. Another that takes its place is told them anew, as
## the one that WasdVisuals.refresh() makes.
var _told_look := 0
var _told_overcast := -1.0
var _told_fog := -1.0
var _told_wind := Vector3(INF, 0, 0)
## The nodes of the wind group that have been told the wind, by instance id, and the seconds until the group is
## looked through again for nodes that joined since.
var _wind_told := {}
var _wind_check := 0.0
## SimpleGrassTextured's own wind direction and strength from before the weather first set them, given back when the
## weather leaves.
var _grass_wind: Array = []


func _init() -> void:
	_rain_material.shader = FALL_SHADER
	_rain_material.set_shader_parameter(&"box", RAIN_BOX)
	_snow_material.shader = FALL_SHADER
	_snow_material.set_shader_parameter(&"box", SNOW_BOX)
	_snow_material.set_shader_parameter(&"color", Color(0.95, 0.96, 0.98))
	_snow_material.set_shader_parameter(&"opacity", 0.95)
	_snow_material.set_shader_parameter(&"solidity", 0.9)
	_snow_material.set_shader_parameter(&"width", 0.06)
	_snow_material.set_shader_parameter(&"streak", 0.0)
	_snow_material.set_shader_parameter(&"wander", 0.35)
	_ring_material.shader = SPLASH_SHADER
	_rain.multimesh = _cards(RAIN_CARDS)
	_rain.material_override = _rain_material
	_snow.multimesh = _cards(SNOW_CARDS)
	_snow.material_override = _snow_material
	_rings.multimesh = _cards(SPLASH_CARDS)
	_rings.material_override = _ring_material
	# The cards and the flash below are the node's own: internal children, which code that walks a scene's children,
	# such as WasdSurface.paint() and the effects of WasdFx, does not reach.
	for cards: MultiMeshInstance3D in [_rain, _snow, _rings]:
		cards.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		# The shader places the cards round the camera, wherever this node is.
		cards.custom_aabb = AABB(Vector3.ONE * -100000.0, Vector3.ONE * 200000.0)
		cards.visible = false
		cards.top_level = true
		add_child(cards, false, Node.INTERNAL_MODE_BACK)
	var noise := FastNoiseLite.new()
	noise.noise_type = FastNoiseLite.TYPE_SIMPLEX_SMOOTH
	noise.frequency = 0.02
	noise.fractal_octaves = 3
	var uneven := NoiseTexture2D.new()
	uneven.noise = noise
	uneven.seamless = true
	uneven.width = 128
	uneven.height = 128
	uneven.generate_mipmaps = true
	_cover_material.shader = COVER_SHADER
	_cover_material.set_shader_parameter(&"noise", uneven)
	# The cover lies on its mesh, so it is drawn before every other see-through thing: whatever stands before the mesh,
	# such as a fire, is drawn over it, and WASD Decals' marks (-1) show on the snow.
	_cover_material.render_priority = COVER_PRIORITY
	# The flash of lightning: a light that is always there at no energy, so that a strike changes nothing but its
	# brightness.
	_flash.shadow_enabled = false
	_flash.light_energy = 0.0
	_flash.light_color = Color(0.85, 0.9, 1.0)
	_flash.sky_mode = DirectionalLight3D.SKY_MODE_LIGHT_ONLY
	add_child(_flash, false, Node.INTERNAL_MODE_BACK)


func _enter_tree() -> void:
	get_tree().node_added.connect(_on_node_added)


func _exit_tree() -> void:
	get_tree().node_added.disconnect(_on_node_added)
	_end_flash()
	# What the weather left goes with it: the cover comes off all it covered, and buried plants stand up again. Each
	# mesh keeps what another hand has put over it.
	var fx := _effects()
	for kept: WeakRef in _covered:
		var mesh := kept.get_ref() as GeometryInstance3D
		if mesh != null:
			_set_cover(mesh, false, fx)
	_covering = false
	for plant: Array in _buried:
		if (plant[0] as WeakRef).get_ref() != null:
			_bury(plant, 0.0)
	_buried_at = -1.0
	var look := _look()
	if look != null and look.get_instance_id() == _told_look:
		look.set(&"overcast", 0.0)
		look.set(&"added_fog", 0.0)
	_told_look = 0
	_told_overcast = -1.0
	_told_fog = -1.0
	# The wind goes with the weather, also from autoloads such as WasdFx that outlive the scene.
	for id: int in _wind_told:
		var node := instance_from_id(id) as Node
		if node != null and node.is_inside_tree() and node.has_method(&"set_wind"):
			node.call(&"set_wind", Vector3.ZERO)
	_wind_told.clear()
	_told_wind = Vector3(INF, 0, 0)
	var grass := get_node_or_null(^"/root/SimpleGrass")
	if grass != null and _grass_wind.size() == 2:
		if _grass_wind[0] is Vector3:
			grass.call(&"set_wind_direction", _grass_wind[0])
		if _grass_wind[1] is float:
			grass.call(&"set_wind_strength", _grass_wind[1])
	_grass_wind = []


func _notification(what: int) -> void:
	# A flash would otherwise stand at its height for as long as the game is paused.
	if what == NOTIFICATION_PAUSED:
		_end_flash()


## The names of the weathers.
static func names() -> PackedStringArray:
	return PackedStringArray(WEATHERS.keys())


## Changes the weather over `change_seconds`. An unknown name gives "clear" and a warning.
func set_weather(value: String) -> void:
	if not WEATHERS.has(value):
		push_warning("WasdWeather3D: no weather named %s; the weathers are %s." % [value, ", ".join(names())])
		value = "clear"
	weather = value
	_from = _now.duplicate()
	_to = WEATHERS[value]
	if change_seconds > 0.0 and is_inside_tree():
		_mixed = 0.0
		_mix_seconds = change_seconds
	else:
		_mixed = 1.0
		_now = _to.duplicate()
	weather_changed.emit(value)


## Changes the weather over `seconds` of its own.
func fade_to(next: String, seconds: float) -> void:
	var usual := change_seconds
	change_seconds = seconds
	weather = next
	change_seconds = usual


## The wind now with its gusts, in meters a second along the world's axes: for sails, flags, and anything else the
## game pushes itself.
func get_wind() -> Vector3:
	var gust := 1.0 + 0.25 * sin(_clock * 0.7) + 0.15 * sin(_clock * 1.9 + 1.3)
	return _steady_wind() * gust


## How much rain and snow fall now, from 0 to 1: for the loudness of a rain loop, or to send people indoors.
func get_rain() -> float:
	return _now["rain"]


func get_snow() -> float:
	return _now["snow"]


## Lets the weather leave snow and wetness on every mesh under `root`, `root` included, and on those that come
## under it later: ground, walls, roofs, props, characters. Each such mesh is drawn once more while snow lies or
## things are wet. Left bare: see-through materials, the meshes that WASD packs draw by their own means (water, light,
## marks, cloth), and everything in the group "wasd_weather_bare" or under such a node; a material that another hand
## puts over a mesh stays, and the cover is off that mesh meanwhile. With WASD FX the cover waits under a flash, an
## outline, or a dissolve. Snow buries the grass of LiteTerrain and SimpleGrassTextured under `root`. When the weather
## leaves the tree, the cover comes off and the grass stands up again.
func cover(root: Node) -> void:
	_cover_roots.append(weakref(root))
	_cover_under(root)


## Takes the cover off every mesh under `root` again.
func uncover(root: Node) -> void:
	for index: int in range(_cover_roots.size() - 1, -1, -1):
		var kept: Object = _cover_roots[index].get_ref()
		if kept == null or kept == root:
			_cover_roots.remove_at(index)
	var fx := _effects()
	for index: int in range(_covered.size() - 1, -1, -1):
		var node: Node = _covered[index].get_ref()
		if node == null or node == root or root.is_ancestor_of(node):
			if node != null:
				_set_cover(node as GeometryInstance3D, false, fx)
			_covered.remove_at(index)
	for index: int in range(_buried.size() - 1, -1, -1):
		var plant: Node = (_buried[index][0] as WeakRef).get_ref()
		if plant == null or plant == root or root.is_ancestor_of(plant):
			if plant != null:
				_bury(_buried[index], 0.0)
			_buried.remove_at(index)


## Strikes lightning now: a flash of light over the scene and the sky, and the `lightning` signal with the seconds
## until its thunder. Storms strike by themselves.
func strike() -> void:
	if _flash_left <= 0.0:
		_flash_shown = _environment()
		_flash_sky = _flash_shown.background_energy_multiplier if _flash_shown != null else 1.0
	_flash.rotation = Vector3(deg_to_rad(randf_range(-70.0, -35.0)), randf() * TAU, 0.0)
	_flash_energy = randf_range(1.2, 2.2)
	_flash_left = 0.35
	lightning.emit(randf_range(0.3, 4.0))


func _process(delta: float) -> void:
	_clock += delta
	if _mixed < 1.0:
		_mixed = minf(_mixed + delta / maxf(_mix_seconds, 0.001), 1.0)
		for key: String in _to:
			_now[key] = lerpf(_from[key], _to[key], smoothstep(0.0, 1.0, _mixed))
	var camera := get_viewport().get_camera_3d()
	var middle := camera.global_position if camera != null else global_position
	var wind := get_wind()
	var look := _look()
	var lit: float = look.call(&"get_light_level") if look != null and look.has_method(&"get_light_level") else 1.0
	var rain: float = _now["rain"]
	var snow: float = _now["snow"]
	_rain.visible = rain > 0.01 and not sheltered
	_snow.visible = snow > 0.01 and not sheltered
	_rings.visible = rain > 0.01 and splashes and not sheltered
	var rain_flight := wind * 0.8 + Vector3(0.0, -9.5, 0.0)
	var snow_flight := wind * 0.7 + Vector3(0.0, -1.3, 0.0)
	# The ways start over after a hundred boxes, where every card is back at its place: numbers stay small however
	# long the game runs.
	_rain_way = (_rain_way + rain_flight * delta).posmodv(RAIN_BOX * 100.0)
	_snow_way = (_snow_way + snow_flight * delta).posmodv(SNOW_BOX * 100.0)
	if _rain.visible:
		_rain.multimesh.visible_instance_count = int(RAIN_CARDS * rain)
		_rain_material.set_shader_parameter(&"box_middle", middle)
		_rain_material.set_shader_parameter(&"way", _rain_way)
		_rain_material.set_shader_parameter(&"flight", rain_flight)
		_rain_material.set_shader_parameter(&"light_level", lit)
	if _snow.visible:
		_snow.multimesh.visible_instance_count = int(SNOW_CARDS * snow)
		_snow_material.set_shader_parameter(&"box_middle", middle)
		_snow_material.set_shader_parameter(&"way", _snow_way)
		_snow_material.set_shader_parameter(&"clock", _clock)
		_snow_material.set_shader_parameter(&"flight", snow_flight)
		_snow_material.set_shader_parameter(&"light_level", lit)
	if _rings.visible:
		_rings.multimesh.visible_instance_count = int(SPLASH_CARDS * rain)
		_ring_material.set_shader_parameter(&"field_middle", middle)
		_ring_material.set_shader_parameter(&"ground", ground)
		_ring_material.set_shader_parameter(&"clock", _clock)
		_ring_material.set_shader_parameter(&"light_level", lit)

	# What the weather leaves behind.
	wetness = clampf(wetness + (delta / settle_seconds * rain if rain > 0.05 else -delta / (settle_seconds * clear_slowness)), 0.0, 1.0)
	snow_cover = clampf(snow_cover + (delta / settle_seconds * snow if snow > 0.05 else -delta / (settle_seconds * clear_slowness)), 0.0, 1.0)
	_cover_material.set_shader_parameter(&"wet", wetness)
	_cover_material.set_shader_parameter(&"snow", snow_cover)
	_cover_material.set_shader_parameter(&"rain", 0.0 if sheltered else rain)
	var covering := wetness > 0.001 or snow_cover > 0.001
	if covering != _covering:
		_covering = covering
		var fx := _effects()
		for index: int in range(_covered.size() - 1, -1, -1):
			var node: Object = _covered[index].get_ref()
			if node == null:
				_covered.remove_at(index)
			else:
				_set_cover(node as GeometryInstance3D, covering, fx)
	elif _covering and not _covered.is_empty():
		# A mesh whose own overlay the game has taken off since takes the cover again, a few meshes a frame, unless the
		# rules leave it bare by now: it turned see-through, or it or a node over it joined the bare group. Such a mesh
		# is let go.
		var fx := _effects()
		for _step: int in mini(RECHECKS, _covered.size()):
			if _covered.is_empty():
				break
			_recheck = (_recheck + 1) % _covered.size()
			var mesh := _covered[_recheck].get_ref() as GeometryInstance3D
			if mesh == null or mesh.material_overlay != null:
				continue
			if _shows_through(mesh) or _bare_above(mesh):
				_covered.remove_at(_recheck)
				_recheck -= 1
			else:
				_set_cover(mesh, true, fx)
	if absf(snow_cover - _buried_at) > 0.004 or (snow_cover == 0.0 and _buried_at != 0.0):
		_buried_at = snow_cover
		for index: int in range(_buried.size() - 1, -1, -1):
			if (_buried[index][0] as WeakRef).get_ref() == null:
				_buried.remove_at(index)
			else:
				_bury(_buried[index], snow_cover)

	# Lightning: storms strike by chance, and a flash dies away in two beats, on the ground and in the sky.
	var strikes: float = _now["lightning"]
	if strikes > 0.0 and _flash_left <= 0.0 and randf() < strikes / 60.0 * delta:
		strike()
	if _flash_left > 0.0:
		_flash_left -= delta
		var beat := maxf(_flash_left, 0.0) / 0.35
		var flash := beat * beat * (1.0 if fmod(beat * 3.0, 1.0) > 0.3 else 0.35)
		_flash.light_energy = _flash_energy * flash
		if _flash_shown != null:
			_flash_shown.background_energy_multiplier = _flash_sky * (1.0 + 0.5 * _flash_energy * flash)
		if _flash_left <= 0.0:
			_end_flash()

	# The sky and the fog follow, where a WASD Look node is the scene's lighting; the wind goes to whatever asks.
	if look != null:
		var overcast: float = _now["overcast"]
		var fog: float = _now["fog"]
		if look.get_instance_id() != _told_look or absf(overcast - _told_overcast) > 0.004 or absf(fog - _told_fog) > 0.0001 or (_mixed >= 1.0 and (overcast != _told_overcast or fog != _told_fog)):
			_told_look = look.get_instance_id()
			_told_overcast = overcast
			_told_fog = fog
			look.set(&"overcast", overcast)
			look.set(&"added_fog", fog)
	var steady := _steady_wind()
	_wind_check -= delta
	if steady.distance_to(_told_wind) > 0.2:
		_told_wind = steady
		_wind_told.clear()
		_wind_check = 0.0
		# SimpleGrassTextured's grass takes its wind from its autoload.
		var grass := get_node_or_null(^"/root/SimpleGrass")
		if grass != null and grass.has_method(&"set_wind_strength"):
			if _grass_wind.is_empty():
				_grass_wind = [grass.get(&"wind_direction"), grass.get(&"wind_strength")]
			if steady.length() > 0.01:
				grass.call(&"set_wind_direction", steady.normalized())
			grass.call(&"set_wind_strength", clampf(steady.length() * 0.05, 0.03, 0.6))
	if _wind_check <= 0.0:
		# Each node of the group is told the wind once, also one that joined after the wind last changed.
		_wind_check = 0.5
		var told := {}
		for node: Node in get_tree().get_nodes_in_group(WIND_GROUP):
			if node.has_method(&"set_wind"):
				if not _wind_told.has(node.get_instance_id()):
					node.call(&"set_wind", _told_wind)
				told[node.get_instance_id()] = true
		_wind_told = told


## Ends a flash of lightning at once: its light goes out, and the sky it brightened is as bright as before.
func _end_flash() -> void:
	_flash_left = 0.0
	_flash.light_energy = 0.0
	if _flash_shown != null:
		_flash_shown.background_energy_multiplier = _flash_sky
	_flash_shown = null


## The wind without its gusts.
func _steady_wind() -> Vector3:
	var heading := deg_to_rad(wind_heading)
	return Vector3(sin(heading), 0.0, -cos(heading)) * float(_now["wind"]) * wind_strength


## The scene's WASD Look node, if it has one.
func _look() -> Node:
	return get_tree().get_first_node_in_group(&"wasd_look") if is_inside_tree() else null


## The environment that shows now: a WASD Look node's or the scene's own WorldEnvironment's.
func _environment() -> Environment:
	var world := get_viewport().find_world_3d() if is_inside_tree() else null
	return world.environment if world != null else null


## Whether a node and all under it stay bare: by the group, or because a WASD pack draws it by its own means, a mesh
## whose script is a WASD pack's or extends one. A WASD node that draws nothing itself, such as a WasdCharacter3D,
## leaves the model under it to be covered.
func _is_bare(node: Node) -> bool:
	if node.is_in_group(BARE_GROUP):
		return true
	if not (node is GeometryInstance3D):
		return false
	var script := node.get_script() as Script
	while script != null:
		if script.resource_path.begins_with("res://addons/wasd_"):
			return true
		script = script.get_base_script()
	return false


## Whether a node or one over it stays bare (see _is_bare()).
func _bare_above(node: Node) -> bool:
	var at := node
	while at != null:
		if _is_bare(at):
			return true
		at = at.get_parent()
	return false


func _cover_under(node: Node) -> void:
	if _is_bare(node):
		return
	_cover_node(node)
	for child: Node in node.get_children():
		_cover_under(child)


## Shows a plant as deep in snow as `snow` (0 to 1) says. LiteTerrain lifts its grass out of the ground in its
## shader, where the cover would lie hidden beneath it: the lift goes as the first snow settles. SimpleGrassTextured's
## tufts sink until the snow has them.
func _bury(plant: Array, snow: float) -> void:
	var node: Node = (plant[0] as WeakRef).get_ref()
	if node is MultiMeshInstance3D:
		node.set(&"scale_h", float(plant[1]) * (1.0 - 0.75 * smoothstep(0.1, 0.7, snow)))
		(node as MultiMeshInstance3D).visible = snow < 0.75
		return
	var ground := node.get(&"_mat") as ShaderMaterial
	if ground == null:
		return
	if plant[1] == null:
		plant[1] = ground.get_shader_parameter(&"grass_height")
	if plant[1] != null:
		ground.set_shader_parameter(&"grass_height", float(plant[1]) * (1.0 - smoothstep(0.0, 0.2, snow)))


## Whether the scene shows through a surface of a mesh, where the cover would lie over its holes and clear parts: a
## BaseMaterial3D with transparency, or a shader that writes ALPHA, as WASD Materials' cut-out leaves, glass, hair, and
## lashes do. A CSG shape is drawn with its own material and those of the CSG shapes combined into it.
static func _shows_through(mesh: GeometryInstance3D) -> bool:
	var materials: Array[Material] = [mesh.material_override]
	if mesh.material_override == null and mesh is MeshInstance3D and (mesh as MeshInstance3D).mesh != null:
		for surface: int in (mesh as MeshInstance3D).mesh.get_surface_count():
			materials.append((mesh as MeshInstance3D).get_active_material(surface))
	elif mesh.material_override == null and mesh is CSGShape3D:
		var shapes: Array[Node] = [mesh]
		while not shapes.is_empty():
			var shape: Node = shapes.pop_back()
			if not (shape is CSGShape3D):
				continue
			materials.append(shape.get(&"material") as Material)
			var shape_mesh: Mesh = shape.get(&"mesh") as Mesh
			if shape.get(&"material") == null and shape_mesh != null:
				for surface: int in shape_mesh.get_surface_count():
					materials.append(shape_mesh.surface_get_material(surface))
			shapes.append_array(shape.get_children())
	for material: Material in materials:
		if material is BaseMaterial3D and (material as BaseMaterial3D).transparency != BaseMaterial3D.TRANSPARENCY_DISABLED:
			return true
		if material is ShaderMaterial and (material as ShaderMaterial).shader != null and (material as ShaderMaterial).shader.code.contains("ALPHA"):
			return true
	return false


func _cover_node(node: Node) -> void:
	if not is_instance_valid(node):
		return
	var script: Script = node.get_script()
	var written := script.resource_path if script != null else ""
	if written == "res://addons/lite_terrain/chunk_terrain.gd" or written == "res://addons/simplegrasstextured/grass.gd":
		var plant := [weakref(node), node.get(&"scale_h") if node is MultiMeshInstance3D else null]
		_buried.append(plant)
		if snow_cover > 0.0:
			_bury(plant, snow_cover)
		return
	if not (node is MeshInstance3D or node is CSGShape3D):
		return
	var mesh := node as GeometryInstance3D
	if _shows_through(mesh):
		return
	if _covered.size() % 256 == 255:
		_covered = _covered.filter(func(kept: WeakRef) -> bool: return kept.get_ref() != null)
	_covered.append(weakref(node))
	if _covering:
		_set_cover(mesh, true, _effects())


## Puts the cover over a mesh, or with `on` false takes it off again, where the mesh shows no material of another
## hand's: through WASD FX's `put_under()` when the game has WASD FX (`fx`), so that the cover waits under its effects.
func _set_cover(mesh: GeometryInstance3D, on: bool, fx: Node) -> void:
	var wanted: Material = _cover_material if on else null
	var was: Material = null if on else _cover_material
	if fx != null:
		fx.call(&"put_under", mesh, wanted, was)
	elif mesh.material_overlay == was:
		mesh.material_overlay = wanted


## WASD FX's autoload, when the game has it.
func _effects() -> Node:
	var fx := get_node_or_null(^"/root/WasdFx") if is_inside_tree() else null
	return fx if fx != null and fx.has_method(&"put_under") else null


## A mesh that enters the tree under a covered root is covered too, once it has had its turn to set itself up.
func _on_node_added(node: Node) -> void:
	if _cover_roots.is_empty() or not (node is GeometryInstance3D or node is StaticBody3D):
		return
	var at := node
	while at != null:
		if _is_bare(at):
			return
		for kept: WeakRef in _cover_roots:
			if kept.get_ref() == at:
				_cover_later.call_deferred(node.get_instance_id())
				return
		at = at.get_parent()


## Covers a mesh that came into the tree once it has had its turn to set itself up, unless it is gone by then.
func _cover_later(id: int) -> void:
	var node := instance_from_id(id) as Node
	if node != null:
		_cover_node(node)


## Cards for a shader to place: each with four random numbers.
static func _cards(count: int) -> MultiMesh:
	var card := QuadMesh.new()
	card.size = Vector2.ONE
	var cards := MultiMesh.new()
	cards.transform_format = MultiMesh.TRANSFORM_3D
	cards.use_custom_data = true
	cards.mesh = card
	cards.instance_count = count
	var random := RandomNumberGenerator.new()
	random.seed = 4201 + count
	for index: int in count:
		cards.set_instance_transform(index, Transform3D.IDENTITY)
		cards.set_instance_custom_data(index, Color(random.randf(), random.randf(), random.randf(), random.randf()))
	return cards

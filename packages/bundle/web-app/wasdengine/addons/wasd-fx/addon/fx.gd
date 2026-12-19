# SPDX-License-Identifier: CC0-1.0
# Effects by name, from anywhere in the game: `WasdFx.play("explosion", position)`. The installation adds this
# script as the autoload `WasdFx`. Every effect is a few layers of cards that one shader moves, so there is no
# particle system to set up, nothing to load, and one shader to compile for all of them. Effects that are over go
# back into a store and are used again.
class_name WasdFxLibrary
extends Node

const SHADER := preload("res://addons/wasd_fx/fx.gdshader")
const FLASH_SHADER := preload("res://addons/wasd_fx/thing_flash.gdshader")
const OUTLINE_SHADER := preload("res://addons/wasd_fx/thing_outline.gdshader")
const DISSOLVE_SHADER := preload("res://addons/wasd_fx/thing_dissolve.gdshader")
## Effects of one name kept for use again.
const STORE_SIZE := 16
## Meters nearer each layer of an effect counts than the one before when see-through things are sorted, so that an
## effect's layers draw in their order while effects and other see-through things draw by how far they are.
const LAYER_SORTING := 0.01

## How brightly smoke, dust, and other covering particles are lit, from 0 to 1: 1 by day, about 0.25 at night. Left
## at -1, a WasdLook3D in the scene tells it, and without one it is 1.
var light_level := -1.0
## The pull on sparks, debris, and drops, in meters per second squared.
var gravity := Vector3(0.0, -9.8, 0.0)
## The wind in meters a second along the world's axes: smoke, steam, dust, and embers go with it, flames lean, and
## what flies free, such as sparks, does not. WASD Weather sets it; so may the game.
var wind := Vector3.ZERO

var _noise: NoiseTexture2D
var _card := QuadMesh.new()
var _swarms := {}
var _stores := {}
## The effects on things, by the instance id of the node given. What flashes: {"material", "meshes" (their instance
## ids), "fade" (its tween)}; what is outlined: {"material", "meshes"}; what dissolves or appears: {"turn" (the
## number of the call, as only a node's latest call finishes), "meshes", "clock" (the tween that runs its seconds)}.
var _flashing := {}
var _outlined := {}
var _dissolving := {}
## By the instance id of each mesh that dissolves or appears: {"own": what each of its surfaces wore before the first
## call that reached it, "override": its material_override then, "calls": [the turn of each call that reaches it and
## that call's materials, one a surface], the latest last}. Calls that overlap, such as a dissolve of a body and an
## appear of the sword in its hand, share the record: the mesh wears the latest call that still runs, and its own
## materials again once the last has ended.
var _worn := {}
## By the instance id of each mesh that an effect on things draws on: {"base": what was over the mesh before, or what
## another hand has put there since, "shown": what WasdFx put there last, "flash" and "outline": the materials of
## those effects or null, "hidden": how many dissolves and appears keep everything off it}.
var _overs := {}
var _turns := 0


func _init() -> void:
	var source := FastNoiseLite.new()
	source.noise_type = FastNoiseLite.TYPE_SIMPLEX_SMOOTH
	source.frequency = 0.03
	source.fractal_octaves = 3
	_noise = NoiseTexture2D.new()
	_noise.noise = source
	_noise.seamless = true
	_noise.width = 128
	_noise.height = 128
	_noise.generate_mipmaps = true
	_card.size = Vector2.ONE


func _ready() -> void:
	# WASD Weather tells the wind to every node of this group that has a `set_wind`.
	add_to_group(&"wasd_wind")


## The names of the effects.
func names() -> PackedStringArray:
	return WasdFxEffects.names()


func set_wind(value: Vector3) -> void:
	wind = value


## Plays an effect at a place in the world and returns it. A burst ends by itself; an effect that runs on, such as
## "fire" or "smoke", keeps running until the returned node's `stop()`. Options, all optional:
## `normal` (Vector3): the surface's normal or the effect's direction, which the effect's own +Y turns to; up when
## left out. `scale` (float): 1 is the size the effect was made at. `color` (Color): multiplies the effect's
## colors, so a white effect such as "magic" takes it whole. `parent` (Node3D): the effect becomes its child and
## moves with it, as a muzzle flash does with a gun.
func play(effect: String, at: Vector3, options := {}) -> WasdFxInstance3D:
	if not WasdFxEffects.EFFECTS.has(effect):
		push_warning("WasdFx: no effect named %s; the effects are %s." % [effect, ", ".join(names())])
		return null
	var instance := _take(effect)
	var parent: Node = options.get("parent", self)
	if instance.get_parent() != parent:
		if instance.get_parent() != null:
			instance.get_parent().remove_child(instance)
		parent.add_child(instance)
	var normal: Vector3 = options.get("normal", Vector3.UP)
	var size: float = options.get("scale", 1.0)
	var tint: Color = options.get("color", Color.WHITE)
	var up := normal.normalized() if normal.length_squared() > 0.000001 else Vector3.UP
	# The effect's +Y along the normal, with any steady pair of axes beside it.
	var side := up.cross(Vector3.FORWARD if absf(up.dot(Vector3.FORWARD)) < 0.99 else Vector3.RIGHT).normalized()
	instance.global_transform = Transform3D(Basis(side, up, side.cross(up)), at)
	var lit := light_level if light_level >= 0.0 else _scene_light_level()
	var definition: Dictionary = WasdFxEffects.EFFECTS[effect]
	var layers: Array = definition["layers"]
	var to_own := instance.global_basis.inverse()
	for index: int in layers.size():
		var layer: Dictionary = layers[index]
		var material := instance._materials[index]
		var falls: float = layer.get("gravity", 0.0)
		var rises: float = layer.get("rise", 0.0)
		material.set_shader_parameter(&"pull", to_own * (gravity * falls - gravity.normalized() * rises * size))
		material.set_shader_parameter(&"wind", to_own * wind)
		material.set_shader_parameter(&"scale", size)
		material.set_shader_parameter(&"tint", tint)
		material.set_shader_parameter(&"variation", randf())
		material.set_shader_parameter(&"light_level", lit)
		material.set_shader_parameter(&"age", 0.0)
		material.set_shader_parameter(&"fade", 1.0)
	instance._fit(wind.length())
	if instance._light != null:
		var light: Dictionary = definition["light"]
		instance._light.light_color = (light["color"] as Color) * Color(tint.r, tint.g, tint.b)
		instance._light.omni_range = float(light["range"]) * size
		instance._light.position = Vector3(0.0, float(light.get("height", 0.2)) * size, 0.0)
		instance._light_energy = light["energy"]
		instance._light_seconds = light.get("seconds", 1.0)
		instance._light.light_energy = instance._light_energy
		instance._light.visible = true
	instance.age = 0.0
	instance._fade = 1.0
	instance._fade_seconds = 0.0
	instance._library = self
	instance._wind = wind
	instance._own_wind = to_own * wind
	instance._start_way()
	instance.visible = true
	instance.set_process(true)
	return instance


## Flashes a thing in one color, as when it is hit: every mesh and CSG shape under `node`, `node` included, for
## `seconds`, except what WASD packs draw by their own means (see _parts()). A second flash before the first is over
## starts it again. An outline under it shows again once it is over.
func flash(node: Node, color := Color.WHITE, seconds := 0.12) -> void:
	var id := node.get_instance_id()
	var now: Dictionary = _flashing.get(id, {})
	if now.is_empty():
		var material := ShaderMaterial.new()
		material.shader = FLASH_SHADER
		now = {"material": material, "meshes": _parts(node, true)}
		_flashing[id] = now
		for mesh: int in now["meshes"]:
			_put_over(mesh, &"flash", material)
	else:
		(now["fade"] as Tween).kill()
	var over := now["material"] as ShaderMaterial
	over.set_shader_parameter(&"color", color)
	over.set_shader_parameter(&"strength", 1.0)
	var fade := create_tween()
	fade.tween_property(over, ^"shader_parameter/strength", 0.0, maxf(seconds, 0.01)).set_ease(Tween.EASE_IN)
	fade.tween_callback(func() -> void:
		_flashing.erase(id)
		for mesh: int in now["meshes"]:
			_take_over(mesh, &"flash", over))
	now["fade"] = fade


## Draws an outline of `width` pixels round a thing: what the player aims at, has selected, or can pick up. It
## stays until `clear_outline(node)`, also through a flash or a dissolve. It wants smooth normals; on a plain box the
## line opens at the corners.
func outline(node: Node, color := Color(1.0, 0.85, 0.3), width := 3.0) -> void:
	var id := node.get_instance_id()
	if not _outlined.has(id):
		# Things that were outlined and freed since are let go.
		for gone: int in _outlined.keys():
			if not is_instance_id_valid(gone):
				_clear_outline(gone)
		var material := ShaderMaterial.new()
		material.shader = OUTLINE_SHADER
		_outlined[id] = {"material": material, "meshes": _parts(node, true)}
		for mesh: int in _outlined[id]["meshes"]:
			_put_over(mesh, &"outline", material)
	var over := (_outlined[id] as Dictionary)["material"] as ShaderMaterial
	over.set_shader_parameter(&"color", color)
	over.set_shader_parameter(&"width", width)


## Takes the outline off a thing again.
func clear_outline(node: Node) -> void:
	_clear_outline(node.get_instance_id())


## For a pack that draws over things itself, as WASD Weather draws wet and snowy ground: puts `material` over a mesh
## in place of `was` (null for nothing), beneath WasdFx's own effects. While a flash, an outline, or a dissolve shows
## on the mesh, the material waits under it and shows once the effect is over. What another hand has put over the
## mesh in place of `was` stays.
func put_under(mesh: GeometryInstance3D, material: Material, was: Material) -> void:
	var id := mesh.get_instance_id()
	var state: Dictionary = _overs.get(id, {})
	if state.is_empty():
		if mesh.material_overlay == was:
			mesh.material_overlay = material
		return
	if mesh.material_overlay != state["shown"]:
		state["base"] = mesh.material_overlay
		state["shown"] = mesh.material_overlay
	if state["base"] == was:
		state["base"] = material
	_show_over(id)


## Dissolves a thing away over `seconds`: it is eaten in patches with a glowing edge, as a defeated enemy or a
## spent pickup goes. Await it; the thing is hidden at the end and, with `free` true, freed. For the seconds it
## takes, each mesh wears a plain material in its own color, picture, vertex colors, and cut-out holes, with nothing
## drawn over it. The seconds stand still while WasdFx is paused, as when the game pauses. A later dissolve or appear
## of the same thing takes over, and this one ends without hiding it. Options: `color` (Color): the edge's glow;
## `patch_size` (float, 1.0): meters across the patches; `free` (bool, false).
func dissolve(node: Node, seconds := 0.8, options := {}) -> void:
	var id := node.get_instance_id()
	var record := _wear_dissolve(node, options, 0.0, seconds)
	await (record["clock"] as Tween).finished
	if not _finishes(id, record["turn"]):
		return
	if node is Node3D:
		(node as Node3D).visible = false
	_end_dissolve(id)
	if options.get("free", false):
		node.queue_free()


## The other way round: a hidden thing appears out of nothing over `seconds`, with the same glowing edge, and
## wears its own materials again at the end. Await it. Called while the thing still dissolves, it takes over: a
## teleport is a dissolve here and an appear there.
func appear(node: Node, seconds := 0.8, options := {}) -> void:
	var id := node.get_instance_id()
	var record := _wear_dissolve(node, options, 1.0, seconds)
	if node is Node3D:
		(node as Node3D).visible = true
	await (record["clock"] as Tween).finished
	if _finishes(id, record["turn"]):
		_end_dissolve(id)


## The instance ids of the meshes under a node, `node` included, that the effects on things draw on: each
## MeshInstance3D with a mesh, and each CSG shape when `shapes` is true. What a WASD pack draws by its own means, a
## mesh whose script is a WASD pack's or extends one (blob shadows, halos, light shafts, gobos, fog banks, water,
## ropes), is left out with all under it; WASD Cloth's sheets, soft bodies drawn with the game's own material, are
## not. Internal children, such as WASD Weather's rain, are not walked.
func _parts(node: Node, shapes: bool) -> Array[int]:
	var found: Array[int] = []
	var open: Array[Node] = [node]
	while not open.is_empty():
		var part: Node = open.pop_back()
		if part is GeometryInstance3D and not (part is SoftBody3D) and _drawn_by_wasd(part):
			continue
		if (part is MeshInstance3D and (part as MeshInstance3D).mesh != null) or (shapes and part is CSGShape3D):
			found.append(part.get_instance_id())
		open.append_array(part.get_children())
	return found


## Whether a node's script is a WASD pack's or extends one.
static func _drawn_by_wasd(node: Node) -> bool:
	var script := node.get_script() as Script
	while script != null:
		if script.resource_path.begins_with("res://addons/wasd_"):
			return true
		script = script.get_base_script()
	return false


func _clear_outline(id: int) -> void:
	var was: Dictionary = _outlined.get(id, {})
	_outlined.erase(id)
	for mesh: int in was.get("meshes", []):
		_take_over(mesh, &"outline", was["material"])


## A mesh's entry in _overs, made when it has none; empty for a mesh that is gone.
func _over(id: int) -> Dictionary:
	var mesh := instance_from_id(id) as GeometryInstance3D
	if mesh == null:
		_overs.erase(id)
		return {}
	if not _overs.has(id):
		_overs[id] = {"base": mesh.material_overlay, "shown": mesh.material_overlay, "flash": null, "outline": null, "hidden": 0}
	return _overs[id]


## Puts the material of a flash or an outline (`kind` &"flash" or &"outline") over a mesh.
func _put_over(id: int, kind: StringName, material: Material) -> void:
	var state := _over(id)
	if not state.is_empty():
		state[kind] = material
		_show_over(id)


## Takes the material of a flash or an outline off a mesh again, unless another of its kind has taken its place.
func _take_over(id: int, kind: StringName, material: Material) -> void:
	var state: Dictionary = _overs.get(id, {})
	if state.get(kind) == material:
		state[kind] = null
	_show_over(id)


## Keeps everything off a mesh while it dissolves or appears (`change` 1), or lets it back (-1).
func _hide_over(id: int, change: int) -> void:
	var state := _over(id)
	if not state.is_empty():
		state["hidden"] = maxi(int(state["hidden"]) + change, 0)
		_show_over(id)


## Puts over a mesh what its effects call for: nothing while it dissolves, else its flash, else its outline, else what
## was over it before. What another hand has put over the mesh since WasdFx last did counts as what was over it before.
func _show_over(id: int) -> void:
	var mesh := instance_from_id(id) as GeometryInstance3D
	var state: Dictionary = _overs.get(id, {})
	if mesh == null or state.is_empty():
		_overs.erase(id)
		return
	if mesh.material_overlay != state["shown"]:
		state["base"] = mesh.material_overlay
	var wanted: Material = state["base"]
	if int(state["hidden"]) > 0:
		wanted = null
	elif state["flash"] != null:
		wanted = state["flash"]
	elif state["outline"] != null:
		wanted = state["outline"]
	mesh.material_overlay = wanted
	_hold([wanted])
	state["shown"] = wanted
	if int(state["hidden"]) == 0 and state["flash"] == null and state["outline"] == null:
		_overs.erase(id)


## Gives every surface under a node the dissolving material in that surface's own color and picture, at `gone` and
## going to the other end over `seconds`, and keeps everything off the meshes meanwhile. Returns the call's record in
## _dissolving. A node that dissolves or appears already ends that call first; what each mesh wore of its own is kept
## in _worn by the first call that reaches it.
func _wear_dissolve(node: Node, options: Dictionary, gone: float, seconds: float) -> Dictionary:
	var id := node.get_instance_id()
	if _dissolving.has(id):
		_end_dissolve(id)
	_turns += 1
	# The call's seconds run as a tween of WasdFx's, which stands still while WasdFx is paused.
	var clock := create_tween().set_parallel()
	clock.tween_interval(maxf(seconds, 0.0))
	var meshes := _parts(node, false)
	for part: int in meshes:
		var mesh := instance_from_id(part) as MeshInstance3D
		var worn: Dictionary = _worn.get(part, {})
		if worn.is_empty():
			var own: Array[Material] = []
			for surface: int in mesh.mesh.get_surface_count():
				own.append(mesh.get_surface_override_material(surface))
			worn = {"own": own, "override": mesh.material_override, "calls": []}
			_worn[part] = worn
		var materials: Array[Material] = []
		for surface: int in mesh.mesh.get_surface_count():
			var material := _dissolve_material(_own_material(mesh, worn, surface), mesh, options, gone)
			clock.tween_property(material, ^"shader_parameter/gone", 1.0 - gone, maxf(seconds, 0.0))
			materials.append(material)
		(worn["calls"] as Array).append([_turns, materials])
		_show_worn(part)
		_hide_over(part, 1)
	var record := {"turn": _turns, "meshes": meshes, "clock": clock}
	_dissolving[id] = record
	return record


## What a surface of a mesh wears of its own, as the record in _worn kept it.
static func _own_material(mesh: MeshInstance3D, worn: Dictionary, surface: int) -> Material:
	if worn["override"] != null:
		return worn["override"]
	var own: Array = worn["own"]
	if surface < own.size() and own[surface] != null:
		return own[surface]
	return mesh.mesh.surface_get_material(surface)


## The dissolving material for a surface that wears `own`: its color and picture, laid on the UV map as `own` lays
## them, its vertex colors where `own` shows them, and its holes where `own` is a cut-out. Materials of another make
## are read by the names such shaders commonly give these, WASD Materials' among them.
func _dissolve_material(own: Material, mesh: MeshInstance3D, options: Dictionary, gone: float) -> ShaderMaterial:
	var material := ShaderMaterial.new()
	material.shader = DISSOLVE_SHADER
	material.set_shader_parameter(&"noise", _noise)
	material.set_shader_parameter(&"edge_color", options.get("color", Color(1.0, 0.55, 0.15)))
	material.set_shader_parameter(&"patch_size", options.get("patch_size", 1.0))
	var bounds := mesh.mesh.get_aabb()
	material.set_shader_parameter(&"span", Vector2(bounds.position.y, bounds.end.y))
	material.set_shader_parameter(&"gone", gone)
	if own is BaseMaterial3D:
		var base := own as BaseMaterial3D
		material.set_shader_parameter(&"color", base.albedo_color)
		material.set_shader_parameter(&"picture", base.albedo_texture)
		material.set_shader_parameter(&"roughness", base.roughness)
		material.set_shader_parameter(&"uv_scale", Vector2(base.uv1_scale.x, base.uv1_scale.y))
		material.set_shader_parameter(&"uv_offset", Vector2(base.uv1_offset.x, base.uv1_offset.y))
		if base.vertex_color_use_as_albedo:
			material.set_shader_parameter(&"vertex_colors", 2 if base.vertex_color_is_srgb else 1)
		match base.transparency:
			BaseMaterial3D.TRANSPARENCY_ALPHA_SCISSOR:
				material.set_shader_parameter(&"holes_below", base.alpha_scissor_threshold)
				material.set_shader_parameter(&"alpha_scale", base.albedo_color.a)
			BaseMaterial3D.TRANSPARENCY_ALPHA_HASH:
				material.set_shader_parameter(&"holes_below", 0.5)
				material.set_shader_parameter(&"alpha_scale", base.albedo_color.a)
			BaseMaterial3D.TRANSPARENCY_DISABLED:
				pass
			_:
				# Blended: the holes of its picture, while a see-through color such as glass's shows solid.
				material.set_shader_parameter(&"holes_below", 0.4)
	elif own is ShaderMaterial:
		var shader_material := own as ShaderMaterial
		var color: Variant = _shader_value(shader_material, [&"color", &"albedo", &"albedo_color", &"tint"], TYPE_COLOR)
		if color != null:
			material.set_shader_parameter(&"color", color)
		var picture: Variant = _shader_value(shader_material, [&"picture", &"texture_albedo", &"albedo_texture", &"color_map"], TYPE_OBJECT)
		if picture is Texture2D:
			material.set_shader_parameter(&"picture", picture)
		var roughness: Variant = _shader_value(shader_material, [&"roughness"], TYPE_FLOAT)
		if roughness != null:
			material.set_shader_parameter(&"roughness", roughness)
		var region: Variant = _shader_value(shader_material, [&"region"], TYPE_VECTOR4)
		var scale: Variant = _shader_value(shader_material, [&"uv1_scale"], TYPE_VECTOR3)
		var offset: Variant = _shader_value(shader_material, [&"uv1_offset"], TYPE_VECTOR3)
		if region != null:
			material.set_shader_parameter(&"uv_offset", Vector2((region as Vector4).x, (region as Vector4).y))
			material.set_shader_parameter(&"uv_scale", Vector2((region as Vector4).z, (region as Vector4).w))
		if scale != null:
			material.set_shader_parameter(&"uv_scale", Vector2((scale as Vector3).x, (scale as Vector3).y))
		if offset != null:
			material.set_shader_parameter(&"uv_offset", Vector2((offset as Vector3).x, (offset as Vector3).y))
		# A shader that writes ALPHA has holes: in its picture or in an opacity picture of its own.
		if shader_material.shader != null and shader_material.shader.code.contains("ALPHA"):
			var opacity: Variant = _shader_value(shader_material, [&"opacity_map", &"alpha_map", &"opacity_texture"], TYPE_OBJECT)
			if opacity is Texture2D:
				material.set_shader_parameter(&"holes", opacity)
			var threshold: Variant = _shader_value(shader_material, [&"threshold", &"alpha_scissor_threshold"], TYPE_FLOAT)
			material.set_shader_parameter(&"holes_below", threshold if threshold != null else 0.4)
	return material


## The first of `names` that a shader material has a value for, its own or its shader's default, of type `type`, or
## null.
static func _shader_value(material: ShaderMaterial, names: Array[StringName], type: Variant.Type) -> Variant:
	for key: StringName in names:
		var value: Variant = material.get_shader_parameter(key)
		if value == null and material.shader != null:
			value = RenderingServer.shader_get_parameter_default(material.shader.get_rid(), key)
		if typeof(value) == type:
			return value
	return null


## Has a mesh wear the materials of the latest call that reaches it, or its own again once none does.
func _show_worn(id: int) -> void:
	var mesh := instance_from_id(id) as MeshInstance3D
	var worn: Dictionary = _worn.get(id, {})
	if mesh == null or worn.is_empty():
		_worn.erase(id)
		return
	var count := mesh.mesh.get_surface_count() if mesh.mesh != null else 0
	var calls: Array = worn["calls"]
	if calls.is_empty():
		var own: Array = worn["own"]
		for surface: int in mini(own.size(), count):
			mesh.set_surface_override_material(surface, own[surface])
		mesh.material_override = worn["override"]
		_worn.erase(id)
		_hold([worn["override"]] + own)
		return
	var materials: Array = (calls.back() as Array)[1]
	for surface: int in mini(materials.size(), count):
		mesh.set_surface_override_material(surface, materials[surface])
	mesh.material_override = null


## Keeps materials that a mesh was just given for two frames. The renderer takes in a mesh's new materials when it next
## draws, and a mesh freed before that, as a thing freed in the frame its dissolve ends, lets go of the materials that
## only it holds before the renderer lets go of the mesh, which then reads them after they are gone.
func _hold(materials: Array) -> void:
	var held := materials.filter(func(material: Variant) -> bool: return material != null)
	if held.is_empty() or not is_inside_tree():
		return
	var tree := get_tree()
	await tree.process_frame
	await tree.process_frame


## Whether a call of dissolve() or appear() is still its node's latest, the one that finishes. The record of a node
## freed meanwhile is let go.
func _finishes(id: int, turn: int) -> bool:
	if (_dissolving.get(id, {}) as Dictionary).get("turn", -1) != turn:
		return false
	if not is_instance_id_valid(id):
		_end_dissolve(id)
		return false
	return true


## Ends a node's dissolve or appear: each of its meshes wears the latest call that still reaches it, or what it wore
## of its own, and gets back what was over it.
func _end_dissolve(id: int) -> void:
	var record: Dictionary = _dissolving.get(id, {})
	_dissolving.erase(id)
	for part: int in record.get("meshes", []):
		var worn: Dictionary = _worn.get(part, {})
		if not worn.is_empty():
			var calls: Array = worn["calls"]
			for index: int in range(calls.size() - 1, -1, -1):
				if (calls[index] as Array)[0] == record["turn"]:
					calls.remove_at(index)
			_show_worn(part)
		_hide_over(part, -1)


## Draws every effect once, tiny and for a moment, before the camera that draws the scene, so that the one shader
## they share is compiled before the first real effect: `await WasdFx.warm_up()` behind a loading screen. Without it
## the first effect of a game can stall a frame, most of all in a Web build.
func warm_up() -> void:
	var camera := get_viewport().get_camera_3d()
	if camera == null:
		return
	var before := camera.global_position - camera.global_basis.z * (camera.near + 1.0)
	var shown: Array[WasdFxInstance3D] = []
	for effect: String in ["sparks", "impact", "splash"]:
		var instance := play(effect, before, {"scale": 0.02})
		if instance != null:
			shown.append(instance)
	# The flash, the outline, and the dissolve are shaders of their own: a speck of each is drawn too.
	var specks: Array[MeshInstance3D] = []
	for shader: Shader in [FLASH_SHADER, OUTLINE_SHADER, DISSOLVE_SHADER]:
		var speck := MeshInstance3D.new()
		var quad := QuadMesh.new()
		quad.size = Vector2.ONE * 0.002
		var material := ShaderMaterial.new()
		material.shader = shader
		material.set_shader_parameter(&"noise", _noise)
		quad.material = material
		speck.mesh = quad
		add_child(speck)
		speck.global_position = before
		specks.append(speck)
	await get_tree().process_frame
	await get_tree().process_frame
	for speck: MeshInstance3D in specks:
		speck.queue_free()
	for instance: WasdFxInstance3D in shown:
		instance.age = 100.0


## An effect from the store, or a new one.
func _take(effect: String) -> WasdFxInstance3D:
	var store: Array = _stores.get_or_add(effect, [])
	while not store.is_empty():
		# An effect that was freed with its parent, as sparks played in a room go with the room, is still in the store.
		var kept: Variant = store.pop_back()
		if not is_instance_valid(kept) or (kept as WasdFxInstance3D).is_queued_for_deletion():
			continue
		var reused := kept as WasdFxInstance3D
		# What the game connected to `finished` was for the play that is over.
		for connection: Dictionary in reused.finished.get_connections():
			reused.finished.disconnect(connection["callable"])
		return reused
	var definition: Dictionary = WasdFxEffects.EFFECTS[effect]
	var instance := WasdFxInstance3D.new()
	instance.effect = effect
	instance.looping = definition.get("looping", false)
	var longest := 0.0
	for layer_changes: Dictionary in definition["layers"]:
		var layer: Dictionary = WasdFxEffects.LAYER.duplicate()
		layer.merge(layer_changes, true)
		var material := ShaderMaterial.new()
		material.shader = SHADER
		material.set_shader_parameter(&"noise", _noise)
		material.set_shader_parameter(&"looping", instance.looping)
		material.set_shader_parameter(&"way_step", WasdFxInstance3D.WAY_STEP)
		for key: StringName in [&"life", &"delay", &"spawn_over", &"shape", &"spread", &"radius", &"offset", &"speed", &"drag", &"wobble", &"carried", &"size", &"size_variance", &"stretch", &"spin", &"lies_flat", &"look",
				&"color_start", &"color_mid", &"color_end", &"mid_at", &"energy", &"rainbow", &"through", &"self_lit"]:
			material.set_shader_parameter(key, layer[key])
		var cards := MultiMeshInstance3D.new()
		cards.multimesh = _swarm(layer["count"])
		cards.material_override = material
		cards.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		# Effects sort among other see-through things by how far they are, as one: every layer's box has the effect's
		# origin as its middle, and later layers, such as smoke over the fire it comes from, count a hair nearer.
		cards.sorting_offset = LAYER_SORTING * instance._materials.size()
		instance.add_child(cards)
		instance._materials.append(material)
		longest = maxf(longest, float(layer["life"]) + float(layer["delay"]) + float(layer["spawn_over"]))
	instance._seconds = longest
	if definition.has("light"):
		instance._light = OmniLight3D.new()
		instance._light.shadow_enabled = false
		instance.add_child(instance._light)
	return instance


## Takes an effect that is over back into the store; the effect calls it once `finished` has been emitted.
func _keep(instance: WasdFxInstance3D) -> void:
	var store: Array = (_stores.get(instance.effect, []) as Array).filter(func(kept: Variant) -> bool: return is_instance_valid(kept))
	_stores[instance.effect] = store
	if store.size() < STORE_SIZE:
		store.append(instance)
	else:
		instance.queue_free()


## The cards of a layer of `count` particles: one mesh for every layer of that count, each card with four random
## numbers that the shader makes its flight from.
func _swarm(count: int) -> MultiMesh:
	if _swarms.has(count):
		return _swarms[count]
	var swarm := MultiMesh.new()
	swarm.transform_format = MultiMesh.TRANSFORM_3D
	swarm.use_custom_data = true
	swarm.mesh = _card
	swarm.instance_count = count
	var random := RandomNumberGenerator.new()
	random.seed = 7919 + count
	for index: int in count:
		swarm.set_instance_transform(index, Transform3D.IDENTITY)
		swarm.set_instance_custom_data(index, Color(random.randf(), random.randf(), random.randf(), (index + random.randf()) / count))
	_swarms[count] = swarm
	return swarm


## How brightly the scene is lit, as a WasdLook3D in it tells, or 1.
func _scene_light_level() -> float:
	for look: Node in get_tree().get_nodes_in_group(&"wasd_look"):
		if look.has_method(&"get_light_level"):
			return look.call(&"get_light_level")
	return 1.0

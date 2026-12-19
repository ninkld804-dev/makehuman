# SPDX-License-Identifier: CC0-1.0
## A seeded highland basin. Local +X faces the lake and -Z follows the trail. One unit is one metre.
class_name WasdLandscape3D
extends Node3D

const Ground := preload("res://addons/wasd_look/highlands.gd")
const Plants := preload("res://addons/wasd_look/woodland.gd")
const Surfaces := preload("res://addons/wasd_look/outdoors.gd")
const Views := preload("res://addons/wasd_look/composition.gd")

@export var world_seed := 281
@export_range(240.0, 1600.0) var lake_span := 540.0
@export_range(0.1, 0.65) var relief := 0.39
## How strongly fault lines and gullies cut into the ridges above the lake.
@export_range(0.0, 1.5) var ruggedness := 1.0
@export_range(0.0, 2.0) var ground_cover := 1.0
## Multiplier for the low grass, shrubs and lupines within the ground cover.
@export_range(0.0, 2.0) var understory := 1.0
## Cloud shade on generated surfaces in the High outdoor daylight rig.
@export_range(0.0, 1.0) var cloud_shadows := 0.85
@export_range(0.0, 2.0) var woodland := 1.0
@export_range(0.0, 1.5) var snow_line := 0.79
## Strength of the low layer in the High outdoor daylight rig. Zero disables the volume.
@export_range(0.0, 2.0) var valley_mist := 0.84
@export var maps: Dictionary[String, Texture2D] = {}
@export_flags_3d_render var detail_layer := 1
@export var generate_on_ready := true

var ground: Ground
var plants: Plants
var _world: Node3D


func _ready() -> void:
	if generate_on_ready:
		generate()


## Replace only this generator's children. Call before adding gameplay objects that sample the trail.
func generate() -> void:
	if is_instance_valid(_world):
		_world.free()
	_world = Node3D.new()
	_world.name = "Basin"
	add_child(_world)
	ground = Ground.new(world_seed, clampf(lake_span, 240.0, 1600.0), clampf(relief, 0.1, 0.65))
	ground.ruggedness = clampf(ruggedness, 0.0, 1.5)
	var materials := Surfaces.new(maps, ground.summit * snow_line, global_position.y)
	var bed := MeshInstance3D.new()
	bed.name = "Watershed"
	bed.mesh = ground.build()
	bed.material_override = materials.terrain()
	_world.add_child(bed)
	plants = Plants.new(ground, materials)
	plants.detail_layer = detail_layer
	plants.daylight_surfaces.append(bed.material_override)
	plants.grow(_world, clampf(ground_cover, 0.0, 2.0), clampf(woodland, 0.0, 2.0), clampf(understory, 0.0, 2.0))
	var shelter := plants.shelter()
	(bed.material_override as ShaderMaterial).set_shader_parameter("shelter", shelter)
	set_meta(&"skyline_metres", ground.peak.length())
	add_to_group(&"wasd_landscape")


## Supply a WasdWater3D from WASD Water. This add-on can also run without water.
func fill_lake(water: Node3D, mirror := true) -> void:
	if not water.has_method("water_time"):
		push_error("Pass a WasdWater3D to fill_lake.")
		return
	if water.get_parent() == null:
		add_child(water)
	var span := ground.span
	water.global_transform = global_transform.translated_local(Vector3(0.49 * span, 0, 0))
	water.set("size", Vector2(span * 1.36, span * 1.55))
	Surfaces.lake(water, span, mirror, true)


## Trail point in world coordinates. Distance increases toward local -Z.
func trail(distance: float) -> Vector3:
	return to_global(ground.point(ground.trail_x(-distance), -distance))


## Local terrain height for a controller or object placement, including the lake bed.
func height_at(x: float, z: float) -> float:
	return ground.height(x, z)


## World height of the terrain under a world position, wherever the level landscape stands and faces. A character of
## WASD Character takes it as its feet.height_at.
func world_height_at(x: float, z: float) -> float:
	var under := to_local(Vector3(x, global_position.y, z))
	under.y = height_at(under.x, under.z)
	return to_global(under).y


## Clamp a local walking position to dry ground between trees and boulders.
func walk(from: Vector3, motion: Vector3, radius := 0.28) -> Vector3:
	var stride := motion.slide(Vector3.UP).limit_length(ground.reach * 2.0)
	var steps := maxi(1, ceili(stride.length() / 0.16))
	var result := from
	for i in steps:
		result = _step(result, stride / steps, radius)
	return result


func _step(from: Vector3, motion: Vector3, radius: float) -> Vector3:
	var next := from + motion
	next.z = clampf(next.z, -ground.reach, ground.reach)
	next.x = clampf(next.x, ground.trail_x(next.z) - 18.0, ground.shore(next.z) - radius)
	next = plants.slide(next, radius)
	if absf(next.z) > ground.reach or next.x > ground.shore(next.z) - radius or next.x < ground.trail_x(next.z) - 18.0:
		return from
	next.y = ground.height(next.x, next.z)
	if next.y < 0.06 or absf(next.y - from.y) > maxf(0.34, motion.length() * 0.92):
		return from
	return next


## Select a clear starting angle from the trail tangent, distant peak and nearby obstacles.
func compose(distance := 0.0, boom := 4.0, horizontal_fov := 82.0) -> Vector3:
	var p := to_local(trail(distance))
	var ahead := to_local(trail(distance + 12.0))
	return global_basis * Views.choose(p, ahead, ground.peak, plants.obstacles, boom, horizontal_fov)


## Retract a local third-person camera before terrain and solid scenery.
func camera_position(target: Vector3, desired: Vector3) -> Vector3:
	var steps := maxi(1, ceili(target.distance_to(desired) / 0.18))
	var result := target
	for i in range(1, steps + 1):
		var p := target.lerp(desired, float(i) / steps)
		if p.y < maxf(0.0, height_at(p.x, p.z)) + 0.2 or plants.blocked(p, 0.16):
			break
		result = p
	return result

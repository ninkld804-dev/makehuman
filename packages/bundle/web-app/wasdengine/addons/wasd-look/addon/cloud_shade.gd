# SPDX-License-Identifier: CC0-1.0
## Follow the active rig's cloud field without relying on project-global shader state.
extends Node

var landscape: WasdLandscape3D
var _materials: Array[ShaderMaterial] = []
var _previous_sun := Vector3.ZERO
var _previous_cover := Vector2.ZERO
var _previous_offset := Vector2.ZERO


func _ready() -> void:
	_process(0.0)


func _process(_delta: float) -> void:
	if not is_instance_valid(landscape) or not landscape.is_inside_tree():
		queue_free()
		return
	var rig := get_parent() as WasdLook3D
	var sky := rig.environment.sky.sky_material as ShaderMaterial
	if rig.panorama != null or not rig.sun.visible or landscape.cloud_shadows <= 0.0:
		_clear()
		return
	var sun: Vector3 = sky.get_shader_parameter("sun_direction")
	var amount: float = sky.get_shader_parameter("clouds")
	var shade := clampf(landscape.cloud_shadows,0.0,1.0)*smoothstep(0.0,0.31,sun.y)
	shade *= smoothstep(0.0,0.24,amount)*(1.0-smoothstep(0.6,1.0,amount))
	if shade <= 0.0:
		_clear()
		return
	var fresh := not is_same(_materials,landscape.plants.daylight_surfaces)
	if fresh:
		_clear()
		_materials = landscape.plants.daylight_surfaces
		var origin := landscape.global_position
		var height := maxf(landscape.ground.peak.y*1.48,180.0)
		for mat in _materials:
			mat.set_shader_parameter("cloud_noise",sky.get_shader_parameter("cloud_noise"))
			mat.set_shader_parameter("cloud_plane",Vector4(origin.x,origin.y,origin.z,height))
	var offset: Vector2 = sky.get_shader_parameter("cloud_offset")
	var cover := Vector2(amount,shade)
	if fresh or sun != _previous_sun or cover != _previous_cover:
		for mat in _materials:
			mat.set_shader_parameter("towards_sun",sun)
			mat.set_shader_parameter("clouds",amount)
			mat.set_shader_parameter("cloud_shadows",shade)
		_previous_sun = sun
		_previous_cover = cover
	if fresh or offset != _previous_offset:
		for mat in _materials:
			mat.set_shader_parameter("cloud_offset",offset)
		_previous_offset = offset


func _clear() -> void:
	if not _materials.is_empty():
		for mat in _materials:
			mat.set_shader_parameter("cloud_shadows",0.0)
			mat.set_shader_parameter("cloud_noise",null)
		_materials = []


func _exit_tree() -> void:
	_clear()

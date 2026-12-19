# SPDX-License-Identifier: CC0-1.0
## Materials accept optional sRGB textures and OpenGL tangent-space normals. Heights are in world metres.
class_name WasdOutdoorMaterials
extends RefCounted

const GROUND := preload("res://addons/wasd_look/ground.gdshader")
const LEAF := preload("res://addons/wasd_look/leaf.gdshader")
var _maps: Dictionary
var _snow: float
var _level: float


func _init(maps: Dictionary = {}, snow_height := 200.0, water_level := 0.0) -> void:
	_maps = maps
	_snow = snow_height
	_level = water_level


func terrain(stone_only := false) -> ShaderMaterial:
	var surface := ShaderMaterial.new()
	surface.shader = GROUND
	surface.set_shader_parameter("water_level", _level)
	surface.set_shader_parameter("snow_line", _snow)
	surface.set_shader_parameter("stone_only", stone_only)
	for key in ["granite", "strata", "granite_normal", "soil", "soil_normal", "gravel", "meadow", "granite_roughness", "soil_roughness"]:
		if _maps.get(key) != null:
			surface.set_shader_parameter(key, _maps[key])
			surface.set_shader_parameter("use_" + key, true)
	return surface


## Pass a transparent branch sprite for fine leaf tips. Color alpha weights wind along each stem.
func foliage(sprite: Texture2D = null, wind := 0.035) -> ShaderMaterial:
	var mat := ShaderMaterial.new()
	mat.shader = LEAF
	mat.set_shader_parameter("wind", wind)
	if sprite != null:
		mat.set_shader_parameter("tips", sprite)
		mat.set_shader_parameter("cutout", true)
	return mat


## Follows the UVs and vertex tints of a procedurally grown trunk.
func juniper_bark() -> ShaderMaterial:
	var mat := ShaderMaterial.new()
	mat.shader = preload("res://addons/wasd_look/bark.gdshader")
	for key in ["bark", "bark_normal", "bark_roughness"]:
		if _maps.get(key) != null:
			mat.set_shader_parameter("use_" + key,true)
			mat.set_shader_parameter(key,_maps[key])
	return mat


func bark() -> StandardMaterial3D:
	var mat := StandardMaterial3D.new()
	mat.cull_mode = BaseMaterial3D.CULL_DISABLED
	mat.roughness = 0.87
	mat.albedo_color = Color("906349")
	if _maps.get("bark") != null:
		mat.albedo_color = Color("ffe1bb")
		mat.albedo_texture = _maps.bark
	if _maps.get("bark_normal") != null:
		mat.normal_enabled = true
		mat.normal_texture = _maps.bark_normal
	if _maps.get("bark_roughness") != null:
		mat.roughness_texture = _maps.bark_roughness
		mat.roughness_texture_channel = BaseMaterial3D.TEXTURE_CHANNEL_RED
		mat.roughness = 1.0
	mat.texture_filter = BaseMaterial3D.TEXTURE_FILTER_LINEAR_WITH_MIPMAPS_ANISOTROPIC
	return mat


## Apply the alpine water profile to WASD Water after selecting the lake dimensions.
static func lake(water: Node3D, span: float, mirror := true, clipped_bed := false) -> void:
	water.set("preset", "lake")
	water.set("cell", clampf(span / 235.0, 0.55, 3.5))
	water.set("reflection", 2 if mirror else 0)
	water.set("reflection_resolution", 2048)
	var wide := clipped_bed and "perspective_reflection" in water
	if "perspective_reflection" in water:
		water.set("perspective_reflection", wide)
	water.set("reflection_distance", span * 1.4 if wide else clampf(span * 0.86, 70.0, 980.0))
	water.set("deep_color", Color("0a6057"))
	water.set("shallow_color", Color("4ebfa8"))
	water.set("clarity", 6.5)
	water.set("color_depth", 4.8)
	water.set("wave_height", 0.037)
	water.set("surface_strength", 0.225)
	water.set("surface_scale", 1.23)
	water.set("roughness", 0.074)
	water.set("reflection_distortion", 0.56 if wide else 0.31)
	water.set("glint_strength", 0.32)
	water.set("shore_foam", 0.31)

# SPDX-License-Identifier: CC0-1.0
## Calibrate outdoor light to the distance to the skyline, independent of the shadow budget.
extends RefCounted

const CloudShade := preload("res://addons/wasd_look/cloud_shade.gd")


static func distance(scene: Node, camera: Camera3D) -> float:
	var view := camera.get_viewport()
	var extent := 0.0
	for site in scene.get_tree().get_nodes_in_group(&"wasd_landscape"):
		if site is Node3D and site.get_viewport() == view and (site == scene or scene.is_ancestor_of(site)):
			if site.has_meta(&"skyline_metres"):
				return clampf(float(site.get_meta(&"skyline_metres")), 1.0, camera.far)
	for mesh: MeshInstance3D in scene.find_children("*", "MeshInstance3D", true, false):
		if mesh.mesh == null or mesh.get_viewport() != view or not mesh.is_visible_in_tree():
			continue
		var box: AABB = mesh.global_transform * mesh.get_aabb()
		if box.size.y > 12.0 and maxf(box.size.x, box.size.z) > 180.0:
			extent = maxf(extent, minf(camera.far, box.size.length() * 0.26))
	return extent


# Limit the denser layer to generated basins with a known water level.
static func reset(rig: WasdLook3D) -> void:
	for child in rig.get_children():
		if child is CloudShade or (child is FogVolume and child.has_meta(&"wasd_mist")):
			child.free()
	rig.environment.volumetric_fog_enabled = false
	rig.environment.fog_aerial_perspective = 0.0
	rig.environment.fog_sun_scatter = 0.0
	rig.environment.sky.sky_material.set_shader_parameter("cloud_depth", 0.0)


static func _atmosphere(rig: WasdLook3D, metres: float) -> void:
	if rig.quality < 2 or RenderingServer.get_current_rendering_method() != "forward_plus":
		return
	for land in rig.get_tree().get_nodes_in_group(&"wasd_landscape"):
		if not land is WasdLandscape3D or land.get_viewport() != rig.get_viewport():
			continue
		if land != rig.get_parent() and not rig.get_parent().is_ancestor_of(land):
			continue
		var shade := CloudShade.new()
		shade.name = "CloudShade"
		shade.landscape = land
		rig.add_child(shade)
		if land.valley_mist <= 0.0:
			continue
		var env := rig.environment
		env.volumetric_fog_enabled = true
		env.volumetric_fog_density = 0.0
		env.volumetric_fog_length = metres*1.28
		env.volumetric_fog_detail_spread = 1.25
		env.volumetric_fog_ambient_inject = 0.31
		env.volumetric_fog_sky_affect = 0.0
		var bank := FogVolume.new()
		bank.set_meta(&"wasd_mist", true)
		bank.name = "ValleyMist"
		bank.size = Vector3(2.9,0.22,3.1)*land.ground.span
		var shader := ShaderMaterial.new()
		shader.shader = preload("res://addons/wasd_look/hollow.gdshader")
		shader.set_shader_parameter("turbulence", env.sky.sky_material.get_shader_parameter("cloud_noise"))
		shader.set_shader_parameter("extinction", land.valley_mist*1.58/metres)
		shader.set_shader_parameter("clear_radius", land.ground.span*0.075)
		bank.material = shader
		rig.add_child(bank)
		bank.global_position = land.global_position + Vector3.UP*land.ground.span*0.026


static func apply(rig: WasdLook3D, angle: float, metres: float, cinematic: bool) -> void:
	var wide := smoothstep(80.0, 820.0, metres)
	var light := {
		"sun_elevation": 28.0 if cinematic else 41.0,
		"sun_azimuth": angle + (138.0 if cinematic else 106.0),
		"sun_energy": 2.65 if cinematic else 2.15,
		"sun_color": Color("ffebce") if cinematic else Color("fff2dd"),
		"ambient": 1.03, "exposure": lerpf(1.02, 0.89, wide),
		"sky_top": Color("204979"), "sky_horizon": Color("d5e2ea"),
		"clouds": 0.415, "contrast": 1.077, "saturation": 1.025,
		"fog": 0.48 / metres, "bounce": 0.0
	}
	rig.set_values(light)
	var env := rig.environment
	env.fog_light_color = Color("84a5d2")
	env.fog_light_energy = 0.57
	env.fog_aerial_perspective = 0.12
	env.fog_sun_scatter = 0.04
	env.sky.sky_material.set_shader_parameter("cloud_depth", 1.0 if rig.quality >= 2 else 0.0)
	_atmosphere(rig, metres)
	rig.sun.directional_shadow_max_distance = clampf(metres * 0.18, 65.0, 114.0) if rig.quality >= 2 else 72.0
	var fill := DirectionalLight3D.new()
	fill.name = "SkyFill"
	fill.sky_mode = DirectionalLight3D.SKY_MODE_LIGHT_ONLY
	fill.shadow_enabled = false
	fill.rotation_degrees = Vector3(-53.0, -angle + 39.0, 0)
	fill.light_energy = lerpf(0.29, 0.42, wide)
	fill.light_color = Color("bddaff")
	rig.add_child(fill)

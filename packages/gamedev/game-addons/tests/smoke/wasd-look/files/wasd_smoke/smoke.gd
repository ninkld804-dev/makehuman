extends Node3D
## WASD Look smoke test (render run on the Compatibility renderer, the one every Web build uses): the sky lights the
## scene as brightly as it looks, also when it is dark; every look applies; the sun casts a shadow and gets the lower
## energy this renderer needs; the day's clock, fades, the view distance, a photographed sky, and the lamp helper do
## what they say; values given as whole numbers fade; a look, an hour, or a fade stops a running fade, whose waiters
## go on; a sky with no light above 1, as Web builds hand every picture back, is read whole through a pass of its
## own; when the wind stops, the clouds drift as they did before it; a look out of the tree takes a quality that it
## sets once it is back; and with no clock running, a look or a fade that brings the night or ends it tells
## night_changed, and clouds over a night look leave it night. The automatic light stands beside the weather of the
## wasd-weather add-on, which the suite installs beside this one, and makes room for light that was computed before;
## the lightmap that bake.gd made of yard.tscn, before this run, lights a mirrored mesh as its twin; and a landscape
## tells its height at a place in the world.

const ID := "wasd-look"

var look: WasdLook3D
var camera: Camera3D
var changes: Array[String] = []


func _ready() -> void:
	get_tree().create_timer(70.0).timeout.connect(func() -> void: _fail("timed out"))
	_run()


func _fail(reason: String) -> void:
	print("SMOKE_FAIL ", reason)
	get_tree().quit(1)


func _frame(file: String, frames := 12) -> Image:
	for _i: int in frames:
		await get_tree().process_frame
	await RenderingServer.frame_post_draw
	var image := get_viewport().get_texture().get_image()
	image.save_png(ProjectSettings.globalize_path("res://wasd_smoke/" + file))
	return image


## The mean brightness of a part of the picture, given as fractions of its size.
func _mean(image: Image, part: Rect2) -> float:
	var size := Vector2(image.get_size())
	var total := 0.0
	var count := 0
	for y: int in range(int(part.position.y * size.y), int(part.end.y * size.y), 2):
		for x: int in range(int(part.position.x * size.x), int(part.end.x * size.x), 2):
			total += image.get_pixel(x, y).get_luminance()
			count += 1
	return total / float(count)


## A lightmap's brightness at a place, filtered between four texels as a renderer reads it.
func _filtered(map: Image, at: Vector2) -> float:
	var place := at * Vector2(map.get_size()) - Vector2(0.5, 0.5)
	var low := Vector2i(place.floor())
	var share := place - Vector2(low)
	var total := 0.0
	for offset: Vector2i in [Vector2i(0, 0), Vector2i(1, 0), Vector2i(0, 1), Vector2i(1, 1)]:
		var texel := (low + offset).clamp(Vector2i.ZERO, map.get_size() - Vector2i.ONE)
		total += map.get_pixelv(texel).get_luminance() * absf(1.0 - offset.x - share.x) * absf(1.0 - offset.y - share.y)
	return total


## What is wrong with the lightmap that bake.gd made of yard.tscn, where a wedge and its mirror image stand on a floor
## in the sun; empty when both take the same light, the sun's own and not the dark lightning of the weather node before
## it, above 1 where it is, no edge of theirs shows the black of a texel without light, and the side in the sun stays
## bright down to the floor.
func _bake_fault() -> String:
	var packed := load("res://wasd_smoke/yard_polished.scn") as PackedScene
	if packed == null:
		return "there is no baked yard"
	var yard := packed.instantiate()
	var light := yard.get_node("BakedLighting")
	var map: Image = light.irradiance
	var means: Array[float] = []
	var brightest := 0.0
	var darkest := INF
	var sunny_edge := INF
	for title: String in ["Wedge", "Mirrored"]:
		var part := yard.get_node(title) as MeshInstance3D
		var tile: Rect2 = light.receivers[light.get_path_to(part)]
		var arrays := part.mesh.surface_get_arrays(0)
		var corners: PackedInt32Array = arrays[Mesh.ARRAY_INDEX]
		var places: PackedVector2Array = arrays[Mesh.ARRAY_TEX_UV2]
		var normals: PackedVector3Array = arrays[Mesh.ARRAY_NORMAL]
		var total := 0.0
		for first: int in range(0, corners.size(), 3):
			var in_sun := normals[corners[first]].z > 0.9
			for side: int in 3:
				var from := places[corners[first + side]]
				var to := places[corners[first + (side + 1) % 3]]
				var inner := places[corners[first + (side + 2) % 3]]
				for step: int in 9:
					var edge := from.lerp(to, step / 8.0)
					var along := _filtered(map, tile.position + edge * tile.size)
					darkest = minf(darkest, along)
					if in_sun:
						sunny_edge = minf(sunny_edge, along)
					var within := _filtered(map, tile.position + edge.lerp(inner, 0.3) * tile.size)
					brightest = maxf(brightest, within)
					total += within
		means.append(total / (corners.size() * 9))
	yard.free()
	if absf(means[1] / means[0] - 1.0) > 0.1:
		return "the mirrored wedge takes %.3f of light, its twin %.3f" % [means[1], means[0]]
	if brightest < 1.2:
		return "the light reaches %.3f in the sun" % [brightest]
	if darkest < 0.1 or sunny_edge < 0.4:
		return "along an edge the light falls to %.3f, and to %.3f on the side in the sun" % [darkest, sunny_edge]
	return ""


func _run() -> void:
	if RenderingServer.get_current_rendering_method() != "gl_compatibility":
		return _fail("the run draws with %s" % [RenderingServer.get_current_rendering_method()])
	camera = Camera3D.new()
	camera.position = Vector3(0, 1.6, 6)
	camera.rotation_degrees = Vector3(-8, 0, 0)
	add_child(camera)
	# A white matte floor and a box that throws a shadow on it.
	var ground := MeshInstance3D.new()
	var plane := PlaneMesh.new()
	plane.size = Vector2(80, 80)
	var white := StandardMaterial3D.new()
	white.albedo_color = Color.WHITE
	white.roughness = 1.0
	white.metallic_specular = 0.0
	plane.material = white
	ground.mesh = plane
	add_child(ground)
	var box := MeshInstance3D.new()
	var cube := BoxMesh.new()
	cube.size = Vector3(1, 2, 1)
	cube.material = white
	box.mesh = cube
	box.position = Vector3(0, 1, 0)
	add_child(box)

	look = WasdLook3D.new()
	look.cloud_drift = 0.0
	add_child(look)
	look.night_changed.connect(func(is_night: bool) -> void: changes.append("night" if is_night else "day"))
	if look.sun.get_parent() != look or look.bounce.get_parent() != look or look.environment == null:
		return _fail("the node did not build its sun, bounce light, and environment")
	var sky_part := Rect2(0.05, 0.02, 0.2, 0.12)
	var floor_part := Rect2(0.05, 0.86, 0.2, 0.1)

	# 1. An even sky lights the floor as brightly as the sky looks, in daylight and in the dark. Without the sky
	# shader's corrections this renderer shows the floor far darker than the sky, and black under a dark one.
	var material: ShaderMaterial = look.environment.sky.sky_material
	look.sun.visible = false
	look.bounce.visible = false
	look.environment.fog_enabled = false
	look.environment.ssao_enabled = false
	look.environment.adjustment_contrast = 1.0
	look.environment.adjustment_saturation = 1.0
	material.set_shader_parameter(&"light_gain", 1.0)
	material.set_shader_parameter(&"sun_shine", 0.0)
	material.set_shader_parameter(&"clouds", 0.0)
	material.set_shader_parameter(&"stars", 0.0)
	for level: float in [0.3, 0.03]:
		var even := Color(level, level, level).linear_to_srgb()
		for key: StringName in [&"sky_top", &"sky_horizon", &"ground_horizon", &"ground_bottom"]:
			material.set_shader_parameter(key, even)
		var picture := await _frame("even_%s.png" % [level], 30)
		var sky := _mean(picture, sky_part)
		var lit := _mean(picture, floor_part)
		if sky < 0.05 or absf(lit - sky) > maxf(0.05, sky * 0.25):
			return _fail("under an even sky of %f the sky shows %f and the floor it lights %f" % [level, sky, lit])

	# 2. Every look applies; day is brighter than night; the sun's shadow shows.
	var by_look := {}
	for name: String in WasdLookPresets.names():
		look.look = name
		look.sun_azimuth = 135.0
		var picture := await _frame("look_%s.png" % [name], 14)
		by_look[name] = picture
		if look.look != name:
			return _fail("look %s did not stay set" % [name])
	# The night look's stars tell night_changed that the moon took over, and the next look that the sun did.
	if changes != ["night", "day"]:
		return _fail("going through the looks, night_changed told %s" % [changes])
	changes.clear()
	var noon: Image = by_look["noon"]
	var night: Image = by_look["night"]
	if _mean(noon, floor_part) < _mean(night, floor_part) + 0.2:
		return _fail("noon's floor (%f) is not clearly brighter than night's (%f)" % [_mean(noon, floor_part), _mean(night, floor_part)])
	if _mean(night, floor_part) < 0.04:
		return _fail("the night look leaves the floor black (%f)" % [_mean(night, floor_part)])
	look.look = "noon"
	look.sun_azimuth = 90.0
	look.sun_elevation = 45.0
	var shadowed := await _frame("shadow.png", 14)
	# The sun shines from +X at 45 degrees: the box's shadow falls on the floor to its left, toward -X.
	var in_shadow := camera.unproject_position(Vector3(-1.6, 0.0, 0.0)) / Vector2(shadowed.get_size())
	var in_sun := camera.unproject_position(Vector3(1.6, 0.0, 0.0)) / Vector2(shadowed.get_size())
	var dark := _mean(shadowed, Rect2(in_shadow - Vector2(0.01, 0.01), Vector2(0.02, 0.02)))
	var bright := _mean(shadowed, Rect2(in_sun - Vector2(0.01, 0.01), Vector2(0.02, 0.02)))
	if dark > bright - 0.1:
		return _fail("no shadow of the sun: %f in the shadow, %f beside it" % [dark, bright])
	if not look.sun.shadow_enabled or look.sun.light_energy <= 0.1:
		return _fail("the sun casts no shadow or has no energy")
	# 3. This renderer needs less energy for a sun with shadows; without shadows the look's energy stands.
	var with_shadows := look.sun.light_energy
	look.shadows = false
	var without := look.sun.light_energy
	look.shadows = true
	if not is_equal_approx(without, 1.5) or with_shadows > without * 0.75 or with_shadows < without * 0.15:
		return _fail("the sun has energy %f with shadows and %f without" % [with_shadows, without])

	# 4. The day's clock.
	look.day_peak_elevation = 60.0
	look.hour = 12.0
	if look.is_night() or absf(look.sun_elevation - 60.0) > 0.5:
		return _fail("at hour 12 the sun is at %f and night is %s" % [look.sun_elevation, look.is_night()])
	look.hour = 0.0
	if not look.is_night() or absf(look.sun_elevation - 60.0) > 0.5 or look.sun.light_energy <= 0.0:
		return _fail("at hour 0 the moon is at %f with energy %f and night is %s" % [look.sun_elevation, look.sun.light_energy, look.is_night()])
	look.hour = 18.0
	if look.sun.light_energy > 0.001:
		return _fail("at hour 18 the light still has energy %f" % [look.sun.light_energy])
	look.hour = 9.0
	# The clock's first hour tells which light is up, then each change.
	if changes != ["day", "night", "day"]:
		return _fail("night_changed told %s" % [changes])
	# At 0.8 game hours a second even a frame of several seconds, as on a software renderer, stays before dusk.
	look.day_minutes = 0.5
	var started := Time.get_ticks_msec()
	while look.hour <= 9.5 and Time.get_ticks_msec() - started < 10_000:
		await get_tree().process_frame
	look.day_minutes = 0.0
	if look.hour <= 9.5:
		return _fail("the clock did not run: hour %f" % [look.hour])

	# 5. A fade ends at its look and stops the clock; the clock's next start tells which light is up again.
	var tween := look.fade_to("sunset", 0.2)
	await tween.finished
	if look.look != "sunset" or look.hour >= 0.0 or absf(look.sun_elevation - 5.0) > 0.01:
		return _fail("fade_to ended at look %s, hour %f, sun at %f" % [look.look, look.hour, look.sun_elevation])
	look.hour = 9.0
	if changes != ["day", "night", "day", "day"]:
		return _fail("after a fade the clock's first hour told %s" % [changes])
	# Values given as whole numbers fade like the rest: halfway from no fog to night's, the fog is half night's.
	look.look = "noon"
	look.set_values({"fog": 0, "stars": 0, "sun": 1})
	var halfway := look.fade_to("night", 10.0)
	halfway.pause()
	halfway.custom_step(5.0)
	var half_fog := look.environment.fog_density
	var half_stars := float(material.get_shader_parameter(&"stars"))
	if absf(half_fog - 0.002) > 0.0002 or absf(half_stars - 0.5) > 0.01:
		return _fail("halfway from whole numbers to night the fog is %f and the stars %f" % [half_fog, half_stars])
	# A look, a running hour, or another fade stops a fade where it is, and code that waits for the stopped fade to
	# finish goes on.
	for stop: String in ["look", "hour", "fade"]:
		look.look = "noon"
		var running := look.fade_to("night", 10.0)
		var resumed: Array[bool] = [false]
		(func() -> void:
			await running.finished
			resumed[0] = true).call()
		await get_tree().process_frame
		var other: Tween = null
		if stop == "look":
			look.look = "golden_hour"
		elif stop == "hour":
			look.hour = 12.0
		else:
			other = look.fade_to("sunset", 0.1)
			await other.finished
		for _i: int in 3:
			await get_tree().process_frame
		var wanted := {"look": 13.0, "hour": 60.0, "fade": 5.0}[stop] as float
		if running.is_valid() or not resumed[0] or absf(look.sun_elevation - wanted) > 0.01:
			return _fail("a %s during a fade left it running %s, its waiter resumed %s, the sun at %f" % [stop, running.is_valid(), resumed[0], look.sun_elevation])

	# 6. Single values change, and a view distance ends the fog there.
	look.look = "noon"
	look.set_values({"fog": 0.02, "sky_horizon": Color(0.9, 0.5, 0.2)})
	var horizon := look.get_horizon_color()
	if not is_equal_approx(look.environment.fog_density, 0.02) or horizon.r > 0.9 or horizon.r < 0.8 or absf(horizon.g / horizon.r - 0.5 / 0.9) > 0.05 or not is_equal_approx(horizon.a, 1.0):
		return _fail("set_values left fog density %f and horizon color %s" % [look.environment.fog_density, horizon])
	look.look = "noon"
	look.view_distance = 30.0
	var near := await _frame("view_distance.png", 10)
	if look.environment.fog_mode != Environment.FOG_MODE_DEPTH or not is_equal_approx(look.environment.fog_depth_end, 30.0):
		return _fail("view_distance did not set fog that ends there")
	# The floor's far edge, 40 meters off, shows the sky's horizon color: no edge between them.
	var edge := camera.unproject_position(Vector3(0.0, 0.0, -39.0)) / Vector2(near.get_size())
	var just_below := _mean(near, Rect2(Vector2(0.3, edge.y + 0.004), Vector2(0.4, 0.004)))
	var just_above := _mean(near, Rect2(Vector2(0.3, edge.y - 0.02), Vector2(0.4, 0.004)))
	if absf(just_below - just_above) > 0.06:
		return _fail("the floor's far edge shows against the sky: %f below, %f above" % [just_below, just_above])
	look.view_distance = 0.0
	if look.environment.fog_mode != Environment.FOG_MODE_EXPONENTIAL:
		return _fail("view_distance 0 did not bring back fog by density")

	# 7. A photographed sky: its sun is found, it lights the floor, and null brings the drawn sky back.
	var picture := Image.create(256, 128, false, Image.FORMAT_RGBF)
	var turn := deg_to_rad(40.0)
	var height := deg_to_rad(30.0)
	var to_sun := Vector3(sin(turn) * cos(height), sin(height), -cos(turn) * cos(height))
	for y: int in 128:
		var latitude := (0.5 - (y + 0.5) / 128.0) * PI
		for x: int in 256:
			var longitude := (x + 0.5) / 256.0 * TAU
			var direction := Vector3(sin(longitude) * cos(latitude), sin(latitude), -cos(longitude) * cos(latitude))
			var color := Color(1.2, 1.6, 2.4) if direction.y > 0.0 else Color(0.3, 0.3, 0.3)
			if direction.dot(to_sun) > cos(deg_to_rad(2.5)):
				color = Color(3000, 3000, 3000)
			picture.set_pixel(x, y, color)
	look.panorama = ImageTexture.create_from_image(picture)
	var found := look.find_sun_in_panorama()
	if absf(found.x - 40.0) > 2.0 or absf(found.y - 30.0) > 2.0:
		return _fail("the photographed sky's sun, made at (40, 30), was found at %s" % [found])
	var under_picture := await _frame("panorama.png", 30)
	if _mean(under_picture, floor_part) < 0.3 or _mean(under_picture, sky_part) < 0.3:
		return _fail("under the photographed sky the floor shows %f and the sky %f" % [_mean(under_picture, floor_part), _mean(under_picture, sky_part)])
	# A sky with no light above 1, as a Web build hands every picture back, is read whole through a pass of its own a
	# frame later: until then the sun stays, then it moves to the picture's, and the horizon keeps the sky's blue.
	var dim := Image.create(256, 128, false, Image.FORMAT_RGBF)
	for y: int in 128:
		for x: int in 256:
			dim.set_pixel(x, y, picture.get_pixel(x, y) * (0.0003 if picture.get_pixel(x, y).r > 100.0 else 0.1))
	look.sun_azimuth = 0.0
	look.sun_elevation = 60.0
	look.panorama = ImageTexture.create_from_image(dim)
	var waiting := look.find_sun_in_panorama()
	for _i: int in 3:
		await get_tree().process_frame
	var far := look.get_horizon_color()
	if waiting != Vector2(0.0, 60.0) or absf(look.sun_azimuth - 40.0) > 2.0 or absf(look.sun_elevation - 30.0) > 2.0 or far.b < far.r * 1.15:
		return _fail("a dim photographed sky left the sun at %s, then at (%f, %f), and the horizon %s" % [waiting, look.sun_azimuth, look.sun_elevation, far])
	look.panorama = null
	if look.environment.sky.sky_material != material:
		return _fail("panorama = null did not bring the drawn sky back")

	# 8. A lamp with shadows gets less energy in daylight on this renderer, and nearly all of it in a dim room.
	var lamp := OmniLight3D.new()
	lamp.shadow_enabled = true
	add_child(lamp)
	look.look = "overcast"
	look.set_shadowed_light(lamp, 4.0, Color(1.0, 0.8, 0.6))
	var by_day := lamp.light_energy
	look.look = "interior"
	look.set_shadowed_light(lamp, 4.0, Color(1.0, 0.8, 0.6))
	var indoors := lamp.light_energy
	if by_day > 2.0 or indoors < 2.0 or indoors > 4.0:
		return _fail("a lamp of energy 4 got %f in daylight and %f indoors" % [by_day, indoors])
	lamp.queue_free()

	# 9. Clouded over, the sun weakens and the sky closes; added fog brings the fog's end near and takes the sky;
	# the range for a material's own haze keeps step; the wind turns the clouds; other packs find the node.
	look.look = "noon"
	look.view_distance = 1000.0
	var clear_energy := look.sun.light_energy
	var clear_level := look.get_light_level()
	var clear_haze := look.get_haze_range()
	look.overcast = 1.0
	if look.sun.light_energy > clear_energy * 0.5 or look.get_light_level() >= clear_level or float(material.get_shader_parameter(&"clouds")) < 1.0:
		return _fail("clouded over: sun %f of %f, light level %f of %f, clouds %s" % [look.sun.light_energy, clear_energy, look.get_light_level(), clear_level, material.get_shader_parameter(&"clouds")])
	look.overcast = 0.0
	look.added_fog = 0.03
	var foggy_haze := look.get_haze_range()
	if look.environment.fog_depth_end > 100.0 or look.environment.fog_sky_affect < 0.5 or foggy_haze.y < 20.0 or foggy_haze.y > clear_haze.y * 0.2:
		return _fail("added fog: the fog ends at %f, takes %f of the sky, haze range %s (clear %s)" % [look.environment.fog_depth_end, look.environment.fog_sky_affect, foggy_haze, clear_haze])
	look.added_fog = 0.0
	if not is_equal_approx(look.environment.fog_depth_end, 1000.0) or look.environment.fog_sky_affect > 0.01:
		return _fail("without added fog the fog ends at %f and takes %f of the sky" % [look.environment.fog_depth_end, look.environment.fog_sky_affect])
	look.view_distance = 0.0
	look.cloud_drift = 2.0
	var own_drift := Vector2(look.cloud_drift, look.cloud_heading)
	look.set_wind(Vector3(6, 0, 0))
	if not is_equal_approx(look.cloud_heading, 90.0) or not is_equal_approx(look.cloud_drift, 3.0) or not look.is_in_group(&"wasd_look") or not look.is_in_group(&"wasd_wind"):
		return _fail("a wind toward +X left cloud heading %f and drift %f" % [look.cloud_heading, look.cloud_drift])
	# No wind, as a weather that leaves tells, gives the clouds back their own drift.
	look.set_wind(Vector3(0, 0, 8))
	look.set_wind(Vector3.ZERO)
	if not Vector2(look.cloud_drift, look.cloud_heading).is_equal_approx(own_drift):
		return _fail("after the wind stopped the clouds drift %f toward %f, not %s" % [look.cloud_drift, look.cloud_heading, own_drift])
	look.cloud_drift = 0.0

	# 10. Clouds drift.
	look.look = "noon"
	look.cloud_drift = 8.0
	var offset_before: Vector2 = material.get_shader_parameter(&"cloud_offset")
	await get_tree().create_timer(0.15).timeout
	if (material.get_shader_parameter(&"cloud_offset") as Vector2).is_equal_approx(offset_before):
		return _fail("the clouds did not drift")

	# 11. A look taken out of the tree, as a game keeps it for a later level, takes another quality without an error,
	# and sets it on the viewport when it enters the tree again.
	look.quality = 0
	remove_child(look)
	look.quality = 2
	if get_viewport().msaa_3d != Viewport.MSAA_DISABLED:
		return _fail("a look out of the tree set the viewport's edge smoothing to %d" % [get_viewport().msaa_3d])
	add_child(look)
	if get_viewport().msaa_3d != Viewport.MSAA_4X or not get_viewport().use_debanding:
		return _fail("a look back in the tree left the viewport's edge smoothing at %d" % [get_viewport().msaa_3d])
	for quality: int in 4:
		look.quality = quality
		await get_tree().process_frame

	# 12. With no clock running, a look or a fade that brings the night or ends it tells night_changed, and clouds over
	# a night look, as a weather's, leave it night.
	changes.clear()
	look.look = "noon"
	look.overcast = 0.9
	look.look = "night"
	if not look.is_night() or changes != ["night"]:
		return _fail("a night look under clouds is night: %s, and night_changed told %s" % [look.is_night(), changes])
	await look.fade_to("noon", 0.1).finished
	if look.is_night() or changes != ["night", "day"]:
		return _fail("after a fade from night to noon, night is %s and night_changed told %s" % [look.is_night(), changes])
	look.overcast = 0.0
	# The authored environment took precedence. Removing it leaves the camera eligible for defaults.
	if is_instance_valid(WasdVisuals.look):
		return _fail("automatic light beside the authored rig")
	look.free()
	var plain := MeshInstance3D.new()
	plain.mesh = BoxMesh.new()
	add_child(plain)
	await get_tree().process_frame
	await get_tree().process_frame
	if not is_instance_valid(WasdVisuals.look) or plain.get_active_material(0) == null:
		return _fail("missing automatic lighting or neutral material")
	if WasdVisuals.look.find_children("*", "ReflectionProbe", true, false).size() != 1:
		return _fail("expected one local reflection probe")
	for style in WasdVisuals.STYLES.size():
		WasdVisuals.configure(style, 2)
		if get_viewport().use_taa or get_viewport().msaa_3d != Viewport.MSAA_2X or WasdVisuals.look.environment.sdfgi_enabled:
			return _fail("High did not fall back to Standard on Compatibility")
	# Light computed before takes the place of the rig's own bounce for as long as the scene has it.
	WasdVisuals.configure(0, 1)
	for computed: VisualInstance3D in [LightmapGI.new(), VoxelGI.new()]:
		var bounced := [WasdVisuals.look.bounce.visible]
		add_child(computed)
		await _frame("computed_light.png", 2)
		bounced.append(WasdVisuals.look.bounce.visible)
		computed.free()
		await _frame("own_light.png", 2)
		bounced.append(WasdVisuals.look.bounce.visible)
		if bounced != [true, false, true]:
			return _fail("before, beside, and after a light computed before, the rig's bounce shows %s" % [bounced])
	var fault := _bake_fault()
	if fault != "":
		return _fail("the baked yard: " + fault)
	# The lightning that a weather keeps for itself is no sun of the scene: the automatic light stays and clouds over,
	# and so does the one that a refresh under the same rain makes.
	var rain := WasdWeather3D.new()
	rain.weather = "rain"
	add_child(rain)
	for made: String in ["standing", "new"]:
		await _frame("rain.png", 3)
		if not is_instance_valid(WasdVisuals.look) or not is_equal_approx(WasdVisuals.look.overcast, 0.9):
			return _fail("in the rain the %s automatic light is %s" % [made, "gone" if not is_instance_valid(WasdVisuals.look) else "clouded by %f" % [WasdVisuals.look.overcast]])
		WasdVisuals.refresh()
	rain.free()
	await _frame("after_rain.png", 2)
	var hills := WasdLandscape3D.new()
	hills.lake_span = 240
	hills.ground_cover = 0.04
	hills.woodland = 0.05
	hills.detail_layer = 2
	add_child(hills)
	var start := hills.trail(0)
	var heading := hills.compose()
	if not heading.is_normalized() or heading.z >= 0 or start.y <= 0:
		return _fail("landscape spawn or opening direction")
	if hills.walk(start, Vector3.FORWARD * 0.08).z >= start.z:
		return _fail("blocked trailhead")
	# The height at a place in the world, of a landscape that stands elsewhere and faces another way.
	hills.transform = Transform3D(Basis(Vector3.UP, 0.8), Vector3(31, 7, -12))
	var bend := hills.trail(40)
	if absf(hills.world_height_at(bend.x, bend.z) - bend.y) > 0.001:
		return _fail("the ground under %s is at %f" % [bend, hills.world_height_at(bend.x, bend.z)])
	hills.transform = Transform3D.IDENTITY
	var sample := hills.height_at(3, 15)
	var peak := hills.ground.peak
	var rough := hills.height_at(248.0, -264.0)
	var bed := hills.get_node("Basin/Watershed") as MeshInstance3D
	var shade: Texture2D = bed.material_override.get_shader_parameter("shelter")
	var foot := hills.plants.obstacles[0]
	var shade_map := shade.get_image()
	if shade_map.get_pixel(int(128+foot.x*4),int(640+foot.z*4)).r > 0.59 or shade_map.get_pixel(0,0).r < 0.99:
		return _fail("ground contact outside tree footprint or missing at trunk")
	var maps := WasdOutdoorMaterials.new({"granite_roughness": shade, "bark_roughness": shade})
	var rock := maps.terrain(true)
	if rock.get_shader_parameter("granite_roughness") != shade or not rock.get_shader_parameter("use_granite_roughness") or maps.bark().roughness_texture != shade:
		return _fail("outdoor roughness map bindings")
	hills.ground.ruggedness = 0.0
	if is_equal_approx(rough, hills.height_at(248.0, -264.0)) or not start.is_equal_approx(hills.trail(0)):
		return _fail("ruggedness must affect the ridge and preserve the trail")
	for group in ["Crown0", "Pines"]:
		var batch := hills.get_node("Basin/"+group).get_child(0) as MultiMeshInstance3D
		var tips: Texture2D = batch.material_override.get_shader_parameter("tips")
		if tips == null or not tips.get_image().has_mipmaps() or tips.get_image().get_pixel(0,0).a > 0.0:
			return _fail("missing transparent mipmapped foliage for "+group)
	var obstacles := hills.plants.obstacles.duplicate()
	for group in ["Turf", "Shrub", "Lupine"]:
		if not hills.has_node("Basin/"+group):
			return _fail("missing understory group "+group)
		for batch: MultiMeshInstance3D in hills.get_node("Basin/"+group).get_children():
			if batch.layers != 2 or batch.visibility_range_end <= 0.0:
				return _fail("understory visibility in "+group)
			for i in batch.multimesh.instance_count:
				var root := batch.multimesh.get_instance_transform(i).origin
				if absf(root.x-hills.ground.trail_x(root.z)) < 0.72 or root.y < 0.1:
					return _fail("understory on the trail or underwater")
	hills.understory = 0.0
	hills.generate()
	if hills.has_node("Basin/Turf") or hills.has_node("Basin/Shrub") or hills.has_node("Basin/Lupine") or not hills.has_node("Basin/Sedge0"):
		return _fail("understory opt-out must keep the meadow")
	if obstacles != hills.plants.obstacles or not heading.is_equal_approx(hills.compose()):
		return _fail("vegetation density changed solid obstacles or composition")
	if not peak.is_equal_approx(hills.ground.peak):
		return _fail("ridge did not reproduce from the seed")
	if not is_equal_approx(sample, hills.height_at(3, 15)) or hills.get_child_count() != 1:
		return _fail("landscape regeneration")
	WasdVisuals.configure(1, 1)
	var rig := WasdVisuals.look
	if not rig.has_node("SkyFill") or not is_equal_approx(rig.environment.fog_density, 0.48 / hills.ground.peak.length()):
		return _fail("outdoor light scale")
	if rig.has_node("CloudShade") or rig.environment.volumetric_fog_enabled or rig.has_node("ValleyMist") or rig.environment.sky.sky_material.get_shader_parameter("cloud_depth") != 0.0:
		return _fail("Compatibility enabled high outdoor effects")
	# Exercise the same lifecycle as High, without requiring volumetric fog.
	var shade_driver := preload("res://addons/wasd_look/cloud_shade.gd").new()
	shade_driver.landscape = hills
	rig.add_child(shade_driver)
	var sky := rig.environment.sky.sky_material as ShaderMaterial
	var source: Texture2D = sky.get_shader_parameter("cloud_noise")
	for mat in hills.plants.daylight_surfaces:
		if mat.get_shader_parameter("cloud_noise") != source or mat.get_shader_parameter("cloud_shadows") <= 0.0:
			return _fail("cloud shading did not use the active sky")
	var surface := hills.plants.daylight_surfaces[0]
	rig.clouds = 0.0
	await get_tree().process_frame
	await get_tree().process_frame
	if surface.get_shader_parameter("cloud_shadows") != 0.0:
		return _fail("clear sky still casts cloud shadows")
	rig.clouds = 0.4
	await get_tree().process_frame
	await get_tree().process_frame
	if surface.get_shader_parameter("cloud_offset") != sky.get_shader_parameter("cloud_offset") or surface.get_shader_parameter("cloud_shadows") <= 0.0:
		return _fail("cloud shadows did not follow sky motion")
	WasdVisuals.configure(1, 1)
	if surface.get_shader_parameter("cloud_shadows") != 0.0 or surface.get_shader_parameter("cloud_noise") != null:
		return _fail("outdoor shade survived a rig reset")
	if rig.find_children("SkyFill*", "DirectionalLight3D", false, false).size() != 1:
		return _fail("duplicate sky fill")
	var black := Image.create(4, 4, false, Image.FORMAT_RGB8)
	black.fill(Color.BLACK)
	if WasdShotReview.measure(black).issues.is_empty():
		return _fail("missed empty exposure")
	var review := await WasdShotReview.capture(camera, {"behind": camera.global_position + camera.global_basis.z})
	if not review.has("contrast") or not review.issues.has("behind is outside the frame."):
		return _fail("shot review missed framing")
	hills.free()
	WasdVisuals.configure(0, 1)
	if rig.has_node("SkyFill"):
		return _fail("sky fill stayed after landscape removal")
	var manual := DirectionalLight3D.new()
	add_child(manual)
	await get_tree().process_frame
	await get_tree().process_frame
	if is_instance_valid(WasdVisuals.look) or plain.get_active_material(0) != null:
		return _fail("new authored sun did not restore the original scene")
	print("SMOKE_PASS ", ID)
	get_tree().quit(0)

# SPDX-License-Identifier: CC0-1.0
## Autoload for the main game viewport. An authored sun, sky or camera environment wins.
extends Node

signal changed

const STYLES := ["Natural", "Cinematic", "Golden hour", "Stylized", "Cozy", "Horror", "Retro"]
const QUALITY := ["Auto", "Standard", "High"]
const LOOKS := ["noon", "noon", "golden_hour", "noon", "golden_hour", "night", "noon"]
const DAYLIGHT := preload("res://addons/wasd_look/daylight.gd")
const MATERIALS := preload("res://addons/wasd_look/surfaces.gd")

var look: WasdLook3D
var style := 0
var quality := 0
var _pending := false
var _enabled := true
var _menu: CanvasLayer
var _mouse_mode := Input.MOUSE_MODE_VISIBLE
var _previous: Dictionary = {}
var _materials := MATERIALS.new()
var _scene_id := 0
var _opening_angle := 0.0
## Whether a LightmapGI or VoxelGI lit the scene when the rig was last applied.
var _precomputed := false
var _desktop := RenderingServer.get_current_rendering_method() == "forward_plus"


func _ready() -> void:
	_enabled = ProjectSettings.get_setting("wasd/visuals/enabled", true)
	if not _enabled or OS.has_feature("dedicated_server") or DisplayServer.get_name() == "headless":
		_enabled = false
		return
	style = _choice("style", STYLES, "natural")
	quality = _choice("quality", QUALITY, "auto")
	get_tree().scene_changed.connect(_schedule)
	get_tree().node_added.connect(_on_node)
	get_tree().node_removed.connect(_on_node)
	_schedule()


func _choice(key: String, choices: Array, fallback: String) -> int:
	var value := str(ProjectSettings.get_setting("wasd/visuals/" + key, fallback)).to_lower().replace("_", " ")
	for i in choices.size():
		if choices[i].to_lower() == value:
			return i
	push_warning("Unknown WASD " + key + " " + value + ". Using " + fallback)
	return 0


func _on_node(node: Node) -> void:
	if node is Camera3D or node is DirectionalLight3D or node is WorldEnvironment or node is LightmapGI or node is VoxelGI:
		_schedule()
	elif node is MeshInstance3D and is_instance_valid(look):
		_prepare_mesh.call_deferred(weakref(node))


func _prepare_mesh(ref: WeakRef) -> void:
	var mesh := ref.get_ref() as MeshInstance3D
	if is_instance_valid(look) and is_instance_valid(mesh) and mesh.is_inside_tree() and mesh.get_viewport() == get_viewport():
		if ProjectSettings.get_setting("wasd/visuals/materials", true):
			_materials.prepare(mesh)


func _schedule() -> void:
	if not _pending and _enabled:
		_pending = true
		_sync.call_deferred()


## Reconsider a changed camera override, probe layout or static geometry after an editor operation.
func refresh() -> void:
	if is_instance_valid(look):
		_remove_look()
	_schedule()


## Pause or resume the automatic rig while comparing lighting or editing the scene.
func set_active(active: bool) -> void:
	_enabled = active
	if active:
		_schedule()
	else:
		_remove_look()


func _sync() -> void:
	_pending = false
	if not _enabled:
		return
	var scene := get_tree().current_scene
	var camera := get_viewport().get_camera_3d()
	if scene == null or camera == null or camera.environment != null or not (scene == camera or scene.is_ancestor_of(camera)):
		_remove_look()
		return
	if _scene_id != scene.get_instance_id():
		_remove_look()
		_scene_id = scene.get_instance_id()
	var env := camera.get_world_3d().environment
	if env != null and (not is_instance_valid(look) or env != look.environment):
		_remove_look()
		return
	for type in ["WorldEnvironment", "DirectionalLight3D"]:
		for node in placed(scene, type):
			if node.get_viewport() != get_viewport():
				continue
			if is_instance_valid(look) and (node == look or look.is_ancestor_of(node)):
				continue
			_remove_look()
			return
	if scene is WorldEnvironment or scene is DirectionalLight3D:
		_remove_look()
		return
	if is_instance_valid(look):
		if _has_precomputed(scene) != _precomputed:
			_apply_again()
		return
	var vp := get_viewport()
	_previous = {"msaa": vp.msaa_3d, "taa": vp.use_taa, "deband": vp.use_debanding, "aa": vp.screen_space_aa}
	look = WasdLook3D.new()
	look.name = "DefaultLighting"
	look.quality = 3
	scene.add_child(look)
	if ProjectSettings.get_setting("wasd/visuals/materials", true):
		for mesh in scene.find_children("*", "MeshInstance3D", true, false):
			if mesh.get_viewport() == vp:
				_materials.prepare(mesh)
	_opening_angle = rad_to_deg(atan2(-camera.global_basis.z.x, camera.global_basis.z.z))
	_apply()
	_place_probes(scene, camera)


## The nodes of a type that stand in a scene. A child that a node keeps internal is its own business, such as the
## lightning of WasdWeather3D, a DirectionalLight3D, and is left out with everything under it.
static func placed(scene: Node, type: String) -> Array[Node]:
	var found: Array[Node] = []
	for node in scene.find_children("*", type, true, false):
		var above := node
		while above != scene and above.get_parent().get_children().has(above):
			above = above.get_parent()
		if above == scene:
			found.append(node)
	return found


func _has_precomputed(scene: Node) -> bool:
	return not (scene.find_children("*", "LightmapGI", true, false) + scene.find_children("*", "VoxelGI", true, false)).is_empty()


func _remove_look() -> void:
	if is_instance_valid(look):
		look.free()
	if _previous.is_empty():
		return
	_hide_menu()
	var vp := get_viewport()
	vp.use_taa = _previous.taa
	vp.msaa_3d = _previous.msaa
	vp.use_debanding = _previous.deband
	vp.screen_space_aa = _previous.aa
	_previous.clear()
	_materials.restore()
	RenderingServer.directional_shadow_atlas_set_size(ProjectSettings.get_setting("rendering/lights_and_shadows/directional_shadow/size", 4096), ProjectSettings.get_setting("rendering/lights_and_shadows/directional_shadow/16_bits", true))
	RenderingServer.directional_soft_shadow_filter_set_quality(ProjectSettings.get_setting("rendering/lights_and_shadows/directional_shadow/soft_shadow_filter_quality", 2))


## Select art direction independently of the device budget. High falls back to Standard outside Forward+.
func configure(style_index: int, quality_index: int) -> void:
	style = clampi(style_index, 0, STYLES.size() - 1)
	quality = clampi(quality_index, 0, QUALITY.size() - 1)
	if is_instance_valid(look):
		_apply_again()


## Apply the style and the budget to the standing rig, and have its probes look again.
func _apply_again() -> void:
	_apply()
	for child in look.get_children():
		if child is ReflectionProbe:
			child.update_mode = ReflectionProbe.UPDATE_ONCE


func _apply() -> void:
	var high := _desktop and quality != 1
	var scene := get_tree().current_scene
	_precomputed = _has_precomputed(scene)
	var indirect: bool = high and not _precomputed and ProjectSettings.get_setting("wasd/visuals/gi", true)
	var vp := get_viewport()
	vp.use_taa = false
	vp.screen_space_aa = Viewport.SCREEN_SPACE_AA_DISABLED
	look.quality = 2 if high else 1
	if high:
		vp.msaa_3d = Viewport.MSAA_DISABLED
		vp.use_taa = true
	var fill := look.get_node_or_null("SkyFill")
	if fill:
		fill.free()
	DAYLIGHT.reset(look)
	apply_style(look, style, indirect or _precomputed)
	var camera := vp.get_camera_3d()
	if camera and style <= 1 and ProjectSettings.get_setting("wasd/visuals/adaptive", true):
		var metres := DAYLIGHT.distance(scene, camera)
		if metres >= 75.0:
			DAYLIGHT.apply(look, _opening_angle, metres, style == 1)
	var env := look.environment
	env.sdfgi_use_occlusion = indirect
	env.sdfgi_enabled = indirect
	env.ssr_enabled = high and ProjectSettings.get_setting("wasd/visuals/ssr", false)
	if RenderingServer.get_current_rendering_method() == "mobile":
		env.ssao_enabled = false
	changed.emit()


## Apply the same sun and grade for live and precomputed lighting.
static func apply_style(rig: WasdLook3D, index: int, has_gi: bool) -> void:
	rig.look = LOOKS[index]
	var changes := {}
	match index:
		0: changes = {"sun_elevation": 33.0, "sun_azimuth": -106.0}
		1: changes = {"sun_elevation": 24.0, "sun_azimuth": -68.0, "sun_color": Color("ffdaab"), "sun_energy": 2.5, "contrast": 1.12, "fog": 0.0021, "clouds": 0.42}
		3: changes = {"saturation": 1.24, "contrast": 1.12, "clouds": 0.2}
		4: changes = {"sun_elevation": 24.0, "ambient": 1.14, "contrast": 0.99, "glow": 0.82}
		5: changes = {"fog": 0.016, "mist": 0.06, "saturation": 0.65}
		6: changes = {"contact_shading": false, "glow": 0.0, "contrast": 1.18, "saturation": 0.82}
	if has_gi:
		changes.bounce = 0.0
	rig.set_values(changes)


func _place_probes(scene: Node, camera: Camera3D) -> void:
	if not ProjectSettings.get_setting("wasd/visuals/probes", true):
		return
	if not scene.find_children("*", "ReflectionProbe", true, false).is_empty():
		return
	var sites := get_tree().get_nodes_in_group(&"wasd_reflection")
	var placed := 0
	for site in sites:
		if site is Node3D and scene.is_ancestor_of(site) and site.get_viewport() == get_viewport():
			_probe(site.global_position, site.get_meta("probe_size", Vector3(16, 8, 16)))
			placed += 1
			if placed >= 8:
				return
	if placed == 0:
		_probe(camera.global_position - camera.global_basis.z * 4.0, Vector3(28, 14, 28))


func _probe(center: Vector3, size: Vector3) -> void:
	var probe := ReflectionProbe.new()
	probe.size = size.abs().max(Vector3.ONE)
	probe.enable_shadows = true
	probe.ambient_mode = ReflectionProbe.AMBIENT_DISABLED
	probe.update_mode = ReflectionProbe.UPDATE_ONCE
	look.add_child(probe)
	probe.global_position = center


func _unhandled_key_input(event: InputEvent) -> void:
	if not is_instance_valid(look) or not event.is_pressed() or event.is_echo():
		return
	if not ProjectSettings.get_setting("wasd/visuals/menu", true):
		return
	if event.keycode == KEY_F8 or (event.keycode == KEY_ESCAPE and is_instance_valid(_menu)):
		get_viewport().set_input_as_handled()
		if is_instance_valid(_menu):
			_hide_menu()
		else:
			_show_menu()


func _show_menu() -> void:
	_mouse_mode = Input.mouse_mode
	Input.mouse_mode = Input.MOUSE_MODE_VISIBLE
	_menu = CanvasLayer.new()
	_menu.layer = 100
	_menu.process_mode = Node.PROCESS_MODE_ALWAYS
	add_child(_menu)
	var panel := PanelContainer.new()
	_menu.add_child(panel)
	panel.position = Vector2(24, 24)
	var box := VBoxContainer.new()
	var margin := MarginContainer.new()
	for edge in ["left", "top", "right", "bottom"]:
		margin.add_theme_constant_override("margin_" + edge, 16)
	panel.add_child(margin)
	margin.add_child(box)
	box.add_theme_constant_override("separation", 10)
	for field in ["Visual style", "Graphics quality"]:
		var title := Label.new()
		title.text = field
		box.add_child(title)
		var options := OptionButton.new()
		options.custom_minimum_size = Vector2(240, 38)
		box.add_child(options)
		if field == "Visual style":
			for entry in STYLES: options.add_item(entry)
			options.select(style)
			options.item_selected.connect(func(id: int): configure(id, quality))
		else:
			for entry in QUALITY: options.add_item(entry)
			options.set_item_disabled(2, not _desktop)
			options.select(quality if _desktop or quality != 2 else 1)
			options.item_selected.connect(func(id: int): configure(style, id))
	var close := Button.new()
	close.text = "Done"
	close.pressed.connect(_hide_menu)
	box.add_child(close)


func _hide_menu() -> void:
	if is_instance_valid(_menu):
		_menu.queue_free()
		_menu = null
		Input.mouse_mode = _mouse_mode

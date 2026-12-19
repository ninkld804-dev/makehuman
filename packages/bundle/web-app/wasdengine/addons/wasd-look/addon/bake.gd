# SPDX-License-Identifier: CC0-1.0
## Polish Lighting. CPU, one diffuse bounce. Run through godot_script with input and new output paths.
extends SceneTree

const VISUALS := preload("res://addons/wasd_look/visuals.gd")
const RAYS := 24
const LIMIT := 2048
var triangles := TriangleMesh.new()
var faces := PackedVector3Array()
var diffuse := PackedColorArray()
var sun_dir := Vector3.ZERO
var sun_rgb := Color.BLACK
var sky := Color(0.37, 0.44, 0.54)
var tiles: Array[Dictionary] = []
var texel := 0.18


func _initialize() -> void:
	var args := OS.get_cmdline_user_args()
	if args.size() < 2 or args.size() > 3 or not args[0].begins_with("res://") or not args[1].begins_with("res://") or ".." in args[1] or not args[1].ends_with(".scn") or FileAccess.file_exists(args[1]):
		_fail("Give a saved level and an unused res:// output ending in .scn, optionally meters per texel.")
		return
	if args.size() == 3:
		texel = clampf(args[2].to_float(), 0.04, 2.0)
	var source := load(args[0]) as PackedScene
	if source == null:
		_fail("The input must be a saved 3D level.")
		return
	# Keep the hierarchy detached. Never run the level's _ready methods or save transient game nodes.
	var level := source.instantiate()
	if level is Node3D:
		_bake(level, args[1])
	else:
		_fail("Use a Node3D root.")
	level.free()


func _fail(message: String) -> void:
	push_error("Polish Lighting failed. " + message)
	quit(1)


func _bake(level: Node3D, target: String) -> void:
	if level is MeshInstance3D or level.scene_file_path == target or level.find_child("*", true, false) == null:
		_fail("Use a level with static child meshes.")
		return
	for kind in ["LightmapGI", "VoxelGI"]:
		if not level.find_children("*", kind, true, false).is_empty():
			_fail("This level already has baked lighting.")
			return
	var suns := VISUALS.placed(level, "DirectionalLight3D")
	if not suns.is_empty():
		var sun := suns[0] as DirectionalLight3D
		sun_dir = _transform(sun).basis.z.normalized()
		sun_rgb = sun.light_color.srgb_to_linear() * sun.light_energy
	elif VISUALS.placed(level, "WorldEnvironment").is_empty():
		var rig := WasdLook3D.new()
		var style := VISUALS.STYLES.map(func(s: String) -> String: return s.to_lower()).find(str(ProjectSettings.get_setting("wasd/visuals/style", "natural")).replace("_", " ").to_lower())
		if style < 0:
			style = 0
		VISUALS.apply_style(rig, style, true)
		sun_dir = rig.sun.basis.z.normalized()
		sun_rgb = rig.sun.light_color.srgb_to_linear() * rig.sun.light_energy
		sky *= rig.environment.ambient_light_energy
		rig.free()
	for node in level.find_children("*", "MeshInstance3D", true, false):
		if node.owner == level and node.visible and node.gi_mode == GeometryInstance3D.GI_MODE_STATIC and node.mesh != null and node.skin == null and not node.is_in_group(&"wasd_dynamic"):
			_collect(node)
	if tiles.is_empty() or not triangles.create_from_faces(faces):
		_fail("No static triangle meshes directly owned by this level.")
		return
	var size := _layout()
	if size.x > LIMIT or size.y > LIMIT:
		_fail("Atlas exceeds 2048. Increase meters per texel or bake a smaller level.")
		return
	var image := Image.create_empty(size.x, size.y, false, Image.FORMAT_RGBAH)
	var light := preload("res://addons/wasd_look/lightmap.gd").new()
	light.name = "BakedLighting"
	level.add_child(light, true)
	light.owner = level
	light.receivers = {}
	for tile in tiles:
		var rect: Rect2i = tile.rect
		var node: MeshInstance3D = tile.node
		var map := _paint(node.mesh, tile.pose, rect.size)
		image.blit_rect(map, Rect2i(Vector2i.ZERO, rect.size), rect.position)
		light.receivers[light.get_path_to(node)] = Rect2(Vector2(rect.position) / Vector2(size), Vector2(rect.size) / Vector2(size))
	image = _pad(image)
	image.convert(Image.FORMAT_RGBH)
	light.irradiance = image
	var baked := PackedScene.new()
	if baked.pack(level) != OK or ResourceSaver.save(baked, target, ResourceSaver.FLAG_COMPRESS) != OK:
		_fail("Could not save the baked copy.")
		return
	print("POLISHED ", target, "  meshes ", tiles.size(), "  atlas ", size)
	quit()


func _transform(node: Node3D) -> Transform3D:
	var result := node.transform
	while not node.top_level and node.get_parent() is Node3D:
		node = node.get_parent()
		result = node.transform * result
	return result


func _collect(node: MeshInstance3D) -> void:
	var pose := _transform(node)
	var mesh := ArrayMesh.new()
	var original := node.mesh
	for i in original.get_surface_count():
		if original is ArrayMesh and original.surface_get_primitive_type(i) != Mesh.PRIMITIVE_TRIANGLES:
			return
		var arrays := original.surface_get_arrays(i)
		if arrays.is_empty() or arrays[Mesh.ARRAY_NORMAL] == null or arrays[Mesh.ARRAY_BONES] != null:
			return
		mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays)
		mesh.surface_set_material(i, original.surface_get_material(i))
	if mesh.get_surface_count() == 0 or mesh.lightmap_unwrap(pose, texel) != OK:
		return
	var size := mesh.get_lightmap_size_hint()
	if size.x <= 0 or size.y <= 0:
		return
	for i in mesh.get_surface_count():
		var mat := node.get_active_material(i) as BaseMaterial3D
		var color := mat.albedo_color.srgb_to_linear() if mat != null else Color.WHITE
		var arrays := mesh.surface_get_arrays(i)
		var points: PackedVector3Array = pose * arrays[Mesh.ARRAY_VERTEX]
		for k in arrays[Mesh.ARRAY_INDEX]:
			faces.append(points[k])
			if faces.size() % 3 == 0:
				diffuse.append(color * 0.48)
	node.mesh = mesh
	tiles.append({"node": node, "pose": pose, "rect": Rect2i(Vector2i.ZERO, size)})


func _layout() -> Vector2i:
	tiles.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return a.rect.size.y > b.rect.size.y)
	var cursor := Vector2i.ZERO
	var size := Vector2i.ZERO
	for tile in tiles:
		var rect: Rect2i = tile.rect
		if cursor.x + rect.size.x > LIMIT:
			cursor = Vector2i(0, size.y + 2)
		rect.position = cursor
		tile.rect = rect
		size = size.max(rect.end)
		cursor.x += rect.size.x + 2
	return size


## Grow the painted texels by two into the empty ones beside them. Filtering reads those along every chart's border
## and would mix in their black. Image.fix_alpha_edges() pads RGBA8 only, which cannot hold light above 1.
func _pad(image: Image) -> Image:
	var all := Rect2i(Vector2i.ZERO, image.get_size())
	for step in 2:
		var grown := Image.create_empty(all.size.x, all.size.y, false, image.get_format())
		# A later copy covers an earlier one: corners, then sides, then the texels that were there.
		for shift: Vector2i in [Vector2i(-1, -1), Vector2i(1, -1), Vector2i(-1, 1), Vector2i(1, 1), Vector2i.LEFT, Vector2i.RIGHT, Vector2i.UP, Vector2i.DOWN, Vector2i.ZERO]:
			grown.blit_rect_mask(image, image, all, shift)
		image = grown
	return image


func _paint(mesh: ArrayMesh, pose: Transform3D, size: Vector2i) -> Image:
	var map := Image.create_empty(size.x, size.y, false, Image.FORMAT_RGBAH)
	# A mirrored mesh, as with scale.x = -1, has its triangles wound the other way round.
	var outward := -1.0 if pose.basis.determinant() < 0.0 else 1.0
	for i in mesh.get_surface_count():
		var arrays := mesh.surface_get_arrays(i)
		var vertices: PackedVector3Array = pose * arrays[Mesh.ARRAY_VERTEX]
		var uv: PackedVector2Array = arrays[Mesh.ARRAY_TEX_UV2]
		var indices: PackedInt32Array = arrays[Mesh.ARRAY_INDEX]
		for j in range(0, indices.size(), 3):
			var a := indices[j]
			var b := indices[j+1]
			var c := indices[j+2]
			var normal := outward * (vertices[c] - vertices[a]).cross(vertices[b] - vertices[a]).normalized()
			var middle := (vertices[a] + vertices[b] + vertices[c]) / 3.0
			var p := uv[a] * Vector2(size)
			var q := uv[b] * Vector2(size)
			var r := uv[c] * Vector2(size)
			var area := (q - p).cross(r - p)
			if absf(area) < 0.00001:
				continue
			var low := Vector2i(p.min(q).min(r).floor()).max(Vector2i.ZERO)
			var high := Vector2i(p.max(q).max(r).ceil()).min(size)
			for y in range(low.y, high.y):
				for x in range(low.x, high.x):
					var point := Vector2(x + 0.5, y + 0.5) - p
					var u := point.cross(r - p) / area
					var v := (q - p).cross(point) / area
					if u < 0.0 or v < 0.0 or u + v > 1.0:
						continue
					var origin := vertices[a] * (1.0 - u - v) + vertices[b] * u + vertices[c] * v
					# Rays from the very edge would start in the plane of a floor or wall that meets it and miss that one.
					origin += (middle - origin).limit_length(0.01)
					map.set_pixel(x, y, _sample(origin + normal * 0.008, normal))
	return map


func _sample(origin: Vector3, normal: Vector3) -> Color:
	var tangent := normal.cross(Vector3.UP if absf(normal.y) < 0.9 else Vector3.RIGHT).normalized()
	var bitangent := normal.cross(tangent)
	var total := Color.BLACK
	for i in RAYS:
		var angle := i * 2.399963
		var radius := sqrt((i + 0.5) / RAYS)
		var ray := normal * sqrt(1.0 - radius * radius) + radius * (tangent * cos(angle) + bitangent * sin(angle))
		var hit := triangles.intersect_ray(origin, ray)
		if hit.is_empty():
			total += sky * (0.34 + 0.66 * maxf(ray.y, 0.0))
		else:
			# The side that the ray met, however the triangle is wound.
			var n: Vector3 = hit.normal
			var incoming := sky * 0.18
			var cosine := n.dot(sun_dir)
			if cosine > 0.0 and triangles.intersect_ray(hit.position + n * 0.008, sun_dir).is_empty():
				incoming += sun_rgb * cosine
			total += diffuse[hit.face_index] * incoming
	total /= RAYS
	total.a = 1.0
	return total

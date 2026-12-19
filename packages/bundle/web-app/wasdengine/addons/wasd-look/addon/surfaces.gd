# SPDX-License-Identifier: CC0-1.0
## Reversible instance overrides. Imported meshes and shared resources stay untouched.
extends RefCounted

var _changes: Array = []
var _cache := {}
var _stone := StandardMaterial3D.new()


func _init() -> void:
	_stone.albedo_color = Color("c3beb4")
	_stone.roughness = 0.78
	_stone.uv1_world_triplanar = true
	_stone.uv1_triplanar = true


func prepare(node: MeshInstance3D) -> void:
	if node.mesh == null or node.material_override != null or node.is_in_group(&"wasd_manual_material"):
		return
	for i in node.mesh.get_surface_count():
		if node.get_surface_override_material(i) != null:
			continue
		var source := node.mesh.surface_get_material(i)
		var replacement: Material
		if source == null:
			if node.mesh is ArrayMesh and node.mesh.surface_get_format(i) & Mesh.ARRAY_FORMAT_COLOR:
				continue
			replacement = _stone
		elif source is StandardMaterial3D and source.albedo_texture != null:
			if not _cache.has(source):
				_cache[source] = _complete(source)
			replacement = _cache[source]
		if replacement != null:
			_changes.append([weakref(node), i, replacement])
			node.set_surface_override_material(i, replacement)


func _complete(source: StandardMaterial3D) -> Material:
	var path := source.albedo_texture.resource_path
	if not path.begins_with("res://") or path.contains("::"):
		return null
	var name := path.get_file().get_basename()
	for token in ["_diff", "_albedo", "_basecolor", "_Color"]:
		if not name.contains(token):
			continue
		var copy := source.duplicate() as StandardMaterial3D
		if not copy.normal_enabled and copy.normal_texture == null:
			var normal := _map(path, token, ["_nor_gl", "_NormalGL", "_normal"])
			if normal != null:
				copy.normal_texture = normal
				copy.normal_enabled = true
		if copy.roughness_texture == null:
			copy.roughness_texture = _map(path, token, ["_rough", "_roughness", "_Roughness"])
		if copy.metallic_texture == null:
			var metal := _map(path, token, ["_metal", "_metallic", "_Metalness"])
			if metal != null:
				copy.metallic_texture = metal
				copy.metallic = 1.0
		if not copy.ao_enabled and copy.ao_texture == null:
			var ao := _map(path, token, ["_ao", "_AmbientOcclusion"])
			if ao != null:
				copy.ao_texture = ao
				copy.ao_enabled = true
		if copy.texture_filter == BaseMaterial3D.TEXTURE_FILTER_LINEAR_WITH_MIPMAPS:
			copy.texture_filter = BaseMaterial3D.TEXTURE_FILTER_LINEAR_WITH_MIPMAPS_ANISOTROPIC
		return copy
	return null


func _map(path: String, token: String, suffixes: Array) -> Texture2D:
	for suffix in suffixes:
		var candidate := path.get_base_dir().path_join(path.get_file().replace(token, suffix))
		if ResourceLoader.exists(candidate, "Texture2D"):
			return load(candidate) as Texture2D
	return null


func restore() -> void:
	for change in _changes:
		var node := change[0].get_ref() as MeshInstance3D
		if node != null and node.mesh != null and change[1] < node.mesh.get_surface_count() and node.get_surface_override_material(change[1]) == change[2]:
			node.set_surface_override_material(change[1], null)
	_changes.clear()
	_cache.clear()

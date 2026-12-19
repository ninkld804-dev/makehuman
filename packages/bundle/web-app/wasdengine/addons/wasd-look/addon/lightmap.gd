# SPDX-License-Identifier: CC0-1.0
## A headless godot_script can save CPU image data. Upload it once when the level actually renders.
extends LightmapGI

@export_storage var irradiance: Image
@export_storage var receivers: Dictionary


func _enter_tree() -> void:
	if light_data != null or irradiance == null or DisplayServer.get_name() == "headless":
		return
	var atlas := Texture2DArray.new()
	if atlas.create_from_images([irradiance]) != OK:
		push_error("Polish Lighting could not upload the baked lightmap.")
		return
	var data := LightmapGIData.new()
	data.set_uses_spherical_harmonics(false)
	data.set_lightmap_textures([atlas])
	for path: NodePath in receivers:
		data.add_user(path, receivers[path], 0, -1)
	light_data = data

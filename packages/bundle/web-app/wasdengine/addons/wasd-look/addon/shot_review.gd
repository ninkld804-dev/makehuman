# SPDX-License-Identifier: CC0-1.0
## On-demand diagnostics from the rendered image. No frame reads during normal gameplay.
class_name WasdShotReview
extends RefCounted


static func capture(camera: Camera3D, subjects: Dictionary = {}) -> Dictionary:
	if not is_instance_valid(camera) or DisplayServer.get_name() == "headless" or not camera.is_current():
		return {"error": "Run with an active 3D camera and a rendering viewport."}
	await RenderingServer.frame_post_draw
	if not is_instance_valid(camera) or not camera.is_current():
		return {"error": "Camera changed before capture."}
	var image := camera.get_viewport().get_texture().get_image()
	var result := measure(image)
	var size := camera.get_viewport().get_visible_rect().size
	for key in subjects:
		var point: Vector3 = subjects[key]
		if not camera.is_position_in_frustum(point):
			result.issues.append(str(key) + " is outside the frame.")
		else:
			var uv := camera.unproject_position(point) / size
			if uv.x < 0.06 or uv.x > 0.94 or uv.y < 0.05 or uv.y > 0.95:
				result.issues.append(str(key) + " is close to the edge.")
	return result


static func measure(image: Image) -> Dictionary:
	var issues: Array[String] = []
	if image == null or image.is_empty():
		return {"issues": ["Empty frame. Check the active camera and rendering viewport."]}
	var light := 0.0
	var squares := 0.0
	var dark := 0
	var bright := 0
	var count := 0
	for y in range(0, image.get_height(), maxi(1, image.get_height()/90)):
		for x in range(0, image.get_width(), maxi(1, image.get_width()/160)):
			var lum := image.get_pixel(x, y).get_luminance()
			light += lum
			squares += lum * lum
			count += 1
			if lum < 0.038:
				dark += 1
			if lum > 0.965:
				bright += 1
	var mean := light / count
	var spread := sqrt(maxf(0.0, squares / count - mean * mean))
	if mean < 0.19 or dark > count * 0.14:
		issues.append("Deep shadows. Check fill and exposure.")
	if mean > 0.83 or bright > count * 0.09:
		issues.append("Bright clipping. Lower the sun or exposure.")
	if spread < 0.095:
		issues.append("Low contrast. Check fog distance and silhouette separation.")
	return {"mean": snappedf(mean, 0.001), "contrast": snappedf(spread, 0.001), "black_fraction": float(dark)/count, "white_fraction": float(bright)/count, "issues": issues}

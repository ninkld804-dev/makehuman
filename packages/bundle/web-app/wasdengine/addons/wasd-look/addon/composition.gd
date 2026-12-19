# SPDX-License-Identifier: CC0-1.0
## Score an opening shot in local coordinates. Keep the route and landmark on opposite sides of the player.
class_name WasdComposition
extends RefCounted


## Obstacles are Vector4(x, top, z, radius) in the same space as the shot.
static func choose(player: Vector3, ahead: Vector3, landmark: Vector3, obstacles: Array, boom := 4.0, horizontal_fov := 82.0) -> Vector3:
	var path := (ahead - player).slide(Vector3.UP).normalized()
	if path.is_zero_approx():
		path = Vector3.FORWARD
	var aim := (landmark - player).slide(Vector3.UP).normalized()
	var side := signf(path.signed_angle_to(aim, Vector3.UP))
	if is_zero_approx(side):
		side = 1.0
	var best := -INF
	var winner := path
	var width := tan(deg_to_rad(clampf(horizontal_fov, 30.0, 130.0)) * 0.5)
	for i in range(-6, 23):
		var axis := path.rotated(Vector3.UP, side * i * 2.0 * PI / 180.0)
		var eye := player - axis * boom
		var right := axis.cross(Vector3.UP)
		var route := (ahead - eye).dot(right) / (width * maxf(0.1, (ahead - eye).dot(axis)))
		var subject := (landmark - eye).dot(right) / (width * maxf(0.1, (landmark - eye).dot(axis)))
		var score := -absf(route - side * 0.32) - absf(subject + side * 0.21) - 3.0 * maxf(0.0, absf(subject) - 0.75)
		for o: Vector4 in obstacles:
			var v := Vector3(o.x, o.y, o.z) - eye
			var depth := v.dot(axis)
			if o.y < player.y or depth < -o.w or depth > boom + 16.0:
				continue
			var gap := absf(v.dot(right)) - o.w
			if depth < boom and gap < 0.33:
				score -= 4.0
			elif gap > 0.0 and depth > boom:
				var edge := gap / (depth * width)
				score += 0.025 * smoothstep(0.45, 0.83, edge) * (1.0 - smoothstep(0.84, 1.1, edge))
		if score > best:
			winner = axis
			best = score
	return winner

# SPDX-License-Identifier: CC0-1.0
## Smoothly spaced terrain grid with a dense walking corridor and ridged, eroded slopes.
extends RefCounted

var span: float
var summit: float
var ruggedness := 1.0
var peak: Vector3
var reach: float
var noise := FastNoiseLite.new()
var phase: float


func _init(world_seed: int, width: float, relief: float) -> void:
	span = width
	reach = minf(span * 0.34, 150.0)
	summit = width * relief
	peak = Vector3(width * 0.78, summit, -width * 1.04)
	noise.seed = world_seed
	noise.frequency = 1.0
	noise.fractal_type = FastNoiseLite.FRACTAL_NONE
	phase = float(posmod(world_seed, 183)) / 29.0


func n(x: float, z: float) -> float:
	return noise.get_noise_2d(x, z)


func trail_x(z: float) -> float:
	return 0.52 * sin(-z * 0.31) + 2.9 * sin(-z * 0.088) + 3.9 * (cos(z * 0.059 + phase) - cos(phase)) + z * z * 0.00036


func shore(z: float) -> float:
	return trail_x(z) + 3.7 + 0.84 * sin(z * 0.22 + phase) + 0.48 * n(z * 0.31, 2.1)


func point(x: float, z: float) -> Vector3:
	return Vector3(x, height(x, z), z)


func height(x: float, z: float) -> float:
	var u := x / span
	var v := z / span
	var basin := Vector2((u - 0.5) * 2.0, v * 1.69).length()
	var rim := (basin - 1.0 + 0.14 * n(u * 4.1, v * 4.1)) * span * 0.5
	var near := (1.0 - smoothstep(reach + 6.0, span * 0.56, absf(z))) * (1.0 - smoothstep(28.0, 72.0, absf(x)))
	var edge := lerpf(rim, shore(z) - x, near)
	var grain := n(x * 0.28, z * 0.28)
	var beach := clampf(edge * 0.35, -9.0, 1.07) + grain * 0.18 + n(x * 0.056, z * 0.056) * 0.53
	if edge < -14.0:
		return beach
	var bank := maxf(0.0, edge - 4.4)
	beach += minf(bank, 110.0) * (0.132 + 0.087 * n(x * 0.029, z * 0.029) + 0.014 * grain)
	if near > 0.0:
		var path := 1.04 + 0.27 * sin(z * 0.09) + 0.19 * sin(z * 0.172) + 0.04 * grain
		beach = lerpf(beach, path, near * (1.0 - smoothstep(0.92, 3.0, absf(x - trail_x(z)))))
	if edge < 13.0:
		return beach
	return beach + summit * _range_height(u, v) * smoothstep(13.0, span * 0.54, edge)


# Work along the crest and down the face. Overlapping spurs leave saddles between
# peaks. The broad profile stays legible when smaller fractures are out of view.
func _range_height(u: float, v: float) -> float:
	var along := (u - 1.02) * 0.83 + (v + 1.08) * 0.56
	var down := (v + 1.08) * 0.83 - (u - 1.02) * 0.56
	var a := along + 0.055 * n(u * 2.7, v * 2.7) + 0.014 * n(11.1 * u, 9.4 * v)
	var b := down + 0.097 * n(v * 2.6, u * 2.6)
	var high := 0.795 - absf(a) * 1.24 - absf(b) * 1.63
	var west := 0.61 - absf(a + 0.58) * 1.24 - absf(b + 0.22) * 1.35
	var east := 0.49 - absf(a - 0.78) * 1.03 - absf(b - 0.07) * 1.19
	var spur := 0.54 - absf(a-0.424)*1.48 - absf(b-0.09)*1.52
	var crest := maxf(0.0, maxf(maxf(high, spur), maxf(west, east)))
	var hills := 0.17 + 0.12 * n(a * 2.5, b * 2.9)
	# Long tilted joints form cliffs. Smaller channels subdivide the buttresses.
	var joints := n(a * 8.1 + b * 2.2, b * 3.8)
	var scarp := smoothstep(-0.11, 0.13, joints) - 0.5
	var cuts := scarp * 0.134
	var weight := 0.24
	var frequency := 3.4
	for i in 6:
		var fold := 1.0 - absf(n((a - b * 0.32) * frequency, b * frequency * 0.69))
		cuts += (fold * fold - 0.43) * weight
		weight *= 0.53
		frequency *= 2.11
	var relief := (0.47 + 0.48 * smoothstep(0.0, 0.55, crest)) * ruggedness
	var mass := hills + crest + cuts * relief
	# Exposed tips weather fastest. Limit isolated needles above the main crest.
	return maxf(0.02, mass - maxf(0.0, mass-1.04)*0.25)


func _axis(dense: float) -> PackedFloat32Array:
	var axis := PackedFloat32Array([0.0])
	var d := 0.0
	while d < span * 2.25:
		d += minf(span / 176.0, 0.32 + maxf(0.0, d - dense) * 0.021)
		axis.append(d)
		axis.insert(0, -d)
	return axis


func build() -> ArrayMesh:
	var xs := _axis(19.0)
	var zs := _axis(reach * 0.48)
	var w := xs.size()
	var h := zs.size()
	var vertices := PackedVector3Array()
	var normals := PackedVector3Array()
	var colors := PackedColorArray()
	var triangles := PackedInt32Array()
	vertices.resize(w * h)
	normals.resize(w * h)
	colors.resize(w * h)
	triangles.resize(6 * (w - 1) * (h - 1))
	var high := 0.0
	for j in h:
		var z := zs[j]
		var trail := trail_x(z)
		for i in w:
			var x := xs[i]
			var k := j * w + i
			var p := point(x, z)
			vertices[k] = p
			var dirt := absf(x - trail) + 0.24 * n(x * 1.08, z * 1.08) + 0.14 * sin(z * 0.32)
			var wear := (1.0 - smoothstep(0.77, 1.36, dirt)) * (1.0 - smoothstep(reach, reach + 13.0, absf(z)))
			colors[k] = Color(wear, 0.5 + 0.5 * n(x * 0.048, z * 0.048), 0.5 + 0.5 * n(x * 0.006, z * 0.006))
			if j + 1 == h or i + 1 == w:
				continue
			var t := (j * (w - 1) + i) * 6
			triangles[t] = k
			triangles[t + 1] = k + 1
			triangles[t + 2] = k + w
			triangles[t + 3] = k + w
			triangles[t + 4] = k + 1
			triangles[t + 5] = k + w + 1
	_erode(vertices, w)
	for j in h:
		for i in w:
			var k := j * w + i
			var p := vertices[k]
			if p.y > high and p.z < -span * 0.72 and p.x > 0.0 and p.x < -p.z * 1.1:
				peak = p
				high = p.y
			var dx := vertices[mini(k + 1, j * w + w - 1)] - vertices[maxi(k - 1, j * w)]
			var dz := vertices[mini(k + w, w * h - w + i)] - vertices[maxi(k - w, i)]
			normals[k] = dz.cross(dx).normalized()
	var arrays := []
	arrays.resize(Mesh.ARRAY_MAX)
	arrays[Mesh.ARRAY_VERTEX] = vertices
	arrays[Mesh.ARRAY_NORMAL] = normals
	arrays[Mesh.ARRAY_COLOR] = colors
	arrays[Mesh.ARRAY_INDEX] = triangles
	var mesh := ArrayMesh.new()
	mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays)
	return mesh


# Trace short runoff paths on the upland grid, cutting channels on steep sections and depositing below.
func _erode(points: PackedVector3Array, width: int) -> void:
	var drops := RandomNumberGenerator.new()
	drops.seed = noise.seed
	var offsets := PackedInt32Array([-width-1, -width, -width+1, -1, 1, width-1, width, width+1])
	for i in points.size()/7:
		var k := drops.randi_range(width+1, points.size()-width-2)
		if points[k].y < 21.0:
			continue
		var sediment := 0.0
		for step in 19:
			if k % width == 0 or k % width == width-1 or k < width or k >= points.size()-width:
				break
			var p := points[k]
			if absf(p.z) < reach + 12.0 and absf(p.x) < 37.0:
				break
			if p.y < 19.0:
				break
			var lowest := k
			var slope := 0.0
			for offset in offsets:
				var flow := p-points[k+offset]
				var rate := flow.y / maxf(0.01, Vector2(flow.x, flow.z).length())
				if rate > slope:
					slope = rate
					lowest = k+offset
			var capacity := minf(slope*1.85, 3.7)
			var cut := (capacity-sediment)*0.36
			points[k].y -= cut
			sediment += cut
			if lowest == k:
				break
			k = lowest

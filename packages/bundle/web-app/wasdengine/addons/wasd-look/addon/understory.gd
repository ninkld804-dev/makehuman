# SPDX-License-Identifier: CC0-1.0
## Small plants share a mesh per species. Vertex alpha follows the flex of the parent stem.
extends "res://addons/wasd_look/growth.gd"


## Fine leaning blades fill gaps between the larger clumps of sedge.
func turf() -> ArrayMesh:
	for i in 27:
		var out := _axis(i*2.4)
		var base := out*rng.randf_range(0.02,0.31) + Vector3.DOWN*0.046
		var side := out.cross(Vector3.UP)*rng.randf_range(0.005,0.014)
		var tip := base + Vector3.UP*rng.randf_range(0.13,0.32) + out*rng.randf_range(0.04,0.19)
		var green := Color("31502a").lerp(Color("a5ac4b"),rng.randf()).srgb_to_linear()
		var root := green*0.17
		root.a = 0.0
		green.a = 0.42
		var k := verts.size()
		var n := (out+Vector3.UP).normalized()
		_vertex(base-side, n, 0, 0, root)
		_vertex(base+side, n, 1, 0, root)
		_vertex(tip, Vector3.UP, 0.5, 1, green)
		faces.append_array(PackedInt32Array([k,k+1,k+2]))
		if i%4==0:
			distant_faces.append_array(PackedInt32Array([k,k+1,k+2]))
	return mesh(0.019)


func _stem(start: Vector3, end: Vector3, side: Vector3, tint: Color, flex: float, start_flex := 0.0) -> void:
	var k := verts.size()
	tint.a = start_flex
	_vertex(start-side,Vector3.UP,0,0,tint)
	_vertex(start+side,Vector3.UP,1,0,tint)
	tint.a = flex
	_vertex(end-side*0.38,Vector3.UP,0,1,tint)
	_vertex(end+side*0.38,Vector3.UP,1,1,tint)
	_quad(k,k+1,k+2,k+3)


# Softly folded leaves with pale new growth on the outer branches.
func _leaf(base: Vector3, out: Vector3, length: float, tint: Color, flex: float) -> void:
	var side := out.cross(Vector3.UP)
	var up := Vector3.UP*rng.randf_range(0.17,0.83)
	var mid := base + (out*0.61+up*0.75)*length
	var tip := base + (out+up)*length
	var normal := (Vector3.UP-out*up.y).normalized()
	var k := verts.size()
	var root := tint*0.52
	root.a = flex
	tint.a = flex+0.06
	_vertex(base,normal,0.5,0,root)
	_vertex(mid-side*length*0.26,(normal-side*0.68).normalized(),0,0.6,tint)
	_vertex(mid+side*length*0.26,(normal+side*0.68).normalized(),1,0.6,tint)
	_vertex(tip,Vector3.UP,0.5,1,tint)
	_quad(k,k+1,k+2,k+3)


func shrub() -> ArrayMesh:
	for i in 16:
		var out := _axis(i*2.4)
		var start := out*0.077+Vector3.DOWN*0.095
		var end := out*rng.randf_range(0.13,0.55)+Vector3.UP*rng.randf_range(0.41,0.78)
		var first := faces.size()
		_stem(start,end,out.cross(Vector3.UP)*0.009,Color("734938").srgb_to_linear(),0.41)
		for j in 14:
			var t := 0.31+0.69*j/13.0
			var hue := Color("204334").lerp(Color("859d44"),t*t*rng.randf_range(0.31,1.0))
			var axis := (_axis(j*2.4)+out*0.38).normalized()
			_leaf(start.lerp(end,t),axis,rng.randf_range(0.081,0.173),hue.srgb_to_linear(),t*0.41)
		if i%3==0:
			distant_faces.append_array(faces.slice(first))
	return mesh(0.019)


## Whorls of open violet flowers taper to a pale bud at the top of each spike.
func lupine() -> ArrayMesh:
	for i in 5:
		var out := _axis(i*2.4)
		var start := out*rng.randf_range(0.03,0.19)+Vector3.DOWN*0.046
		var tip := start + out*rng.randf_range(0.035,0.11) + Vector3.UP*rng.randf_range(0.35,0.62)
		var green := Color("4e793a").srgb_to_linear()
		var first := faces.size()
		_stem(start,tip,out.cross(Vector3.UP)*0.005,green,0.72)
		_stem(start,tip,out*0.005,green,0.72)
		var violet := Color("5125af").lerp(Color("8752dd"),rng.randf()).srgb_to_linear()
		var axis_tip := tip+(Vector3.UP+out*0.16)*0.205
		for side in [out, out.cross(Vector3.UP)]:
			_stem(tip,axis_tip,side*0.005,violet,0.92,0.72)
		for j in 12:
			var t := j/12.0
			var base := tip + (Vector3.UP+out*0.16)*t*0.205
			var tint := violet.lerp(Color("d8c8ff").srgb_to_linear(),t*t*t*0.73)
			for k in 3:
				var axis := _axis(k*TAU/3.0+j*1.37)
				_leaf(base,axis,0.038*(1.0-0.64*t),tint,0.72+t*0.2)
		if i%2==0:
			distant_faces.append_array(faces.slice(first))
		for j in 7:
			_leaf(start.lerp(tip,0.52),_axis(j*TAU/7.0),0.083,green,0.37)
	return mesh(0.019)

# SPDX-License-Identifier: CC0-1.0
## Four silhouettes per atlas. Draw each branch from its parent so that open sky
## can show through the crown without cutting off needles at the edge of a card.
extends RefCounted

const TILE := 384
var _rng := RandomNumberGenerator.new()
var _image := Image.create(TILE*2, TILE*2, false, Image.FORMAT_RGBA8)
var _offset: Vector2i


func _init(value: int) -> void:
	_rng.seed = value


func atlas(trees := false) -> Texture2D:
	for i in 4:
		_offset = Vector2i(i % 2, i / 2) * TILE
		if trees:
			_pine()
		else:
			_shoot()
	_image.fix_alpha_edges()
	_image.generate_mipmaps()
	return ImageTexture.create_from_image(_image)


# A tapered segment. Units are texels in one tile.
func _stroke(a: Vector2, b: Vector2, width: float, light: float) -> void:
	var steps := maxi(1, ceili(a.distance_to(b)))
	var tint := Color(light, light, light, 1.0)
	for i in steps:
		var t := float(i)/steps
		var d := maxf(width*(1.0-0.75*t), 1.0)
		var p := Vector2i(a.lerp(b,t) - Vector2.ONE*d*0.5)
		var size := ceili(d)
		if p.x >= 2 and p.y >= 2 and p.x+size < TILE-2 and p.y+size < TILE-2:
			_image.fill_rect(Rect2i(p+_offset,Vector2i(size,size)),tint)


func _shoot() -> void:
	var base := Vector2(TILE*0.5,TILE-5)
	var tip := Vector2(TILE*0.5+_rng.randf_range(-35,35),28)
	_stroke(base,tip,7,0.48)
	for i in 23:
		var t := (i+_rng.randf())/23.0
		var start := base.lerp(tip,t)
		var sign_x := 1.0 if i%2 == 0 else -1.0
		var extent := 0.18 + 0.82*sin(PI*pow(t,0.58))
		var end := start + Vector2(sign_x*_rng.randf_range(55,139),-_rng.randf_range(44,105))*extent
		_stroke(start,end,4,0.62)
		for j in 10:
			var u := (j+_rng.randf())/10.0
			var origin := start.lerp(end,u)
			var angle := sign_x*_rng.randf_range(-0.15,1.32)
			var axis := Vector2.UP.rotated(angle)
			var length := _rng.randf_range(13,49)*(1.0-u*0.32)*sqrt(extent)
			var tint := _rng.randf_range(0.55,0.81) + t*0.12
			_stroke(origin,origin+axis*length,3,tint)
			for k in 10:
				var point := origin + axis*length*(k/10.0)
				var needle := axis.rotated(_rng.randf_range(-0.97,0.97))*_rng.randf_range(4.0,13.0)
				_stroke(point,point+needle,1.81,tint+0.12*k/10.0)


func _pine() -> void:
	var foot := Vector2(TILE*0.5,TILE-5)
	var leader := Vector2(TILE*0.5+_rng.randf_range(-11,11),11)
	_stroke(foot,leader,10,0.42)
	for i in 46:
		var t := (i+_rng.randf())/46.0
		var start := foot.lerp(leader,0.105+0.895*t)
		var sign_x := 1.0 if i%2 == 0 else -1.0
		var spread := pow(1.0-t,0.76)
		var end := start + Vector2(sign_x*_rng.randf_range(59,161)*spread,_rng.randf_range(-13,39)*spread-8)
		var light := _rng.randf_range(0.39,0.82)+0.18*t
		_stroke(start,end,7.0,light)
		for j in 15:
			var origin := start.lerp(end,_rng.randf())
			var top := origin+Vector2(sign_x*_rng.randf_range(-5,23),-_rng.randf_range(2,37))*(0.25+spread)
			_stroke(origin,top,6,light+_rng.randf_range(-0.09,0.18))

# SPDX-License-Identifier: CC0-1.0
## Clustered placement in terrain coordinates. Only the walking corridor needs solid obstacles.
extends RefCounted

const Understory := preload("res://addons/wasd_look/understory.gd")
const Sprays := preload("res://addons/wasd_look/sprays.gd")
const Growth := preload("res://addons/wasd_look/growth.gd")
const Ground := preload("res://addons/wasd_look/highlands.gd")
const Materials := preload("res://addons/wasd_look/outdoors.gd")

var ground: Ground
var surfaces: Materials
var detail_layer := 1
var obstacles: Array[Vector4] = []
## Share one cloud field across the generated materials, including all instances.
var daylight_surfaces: Array[ShaderMaterial] = []
var _cells: Dictionary = {}
var _rng := RandomNumberGenerator.new()
var _groups: Dictionary = {}
var _models: Dictionary = {}


func _init(terrain: Ground, materials: Materials) -> void:
	ground = terrain
	surfaces = materials
	_rng.seed = ground.noise.seed


func _new() -> Growth:
	return Growth.new(_rng.randi())


func grow(root: Node3D, cover: float, density: float, understory := 1.0) -> void:
	var granite := surfaces.terrain(true)
	var leaves := surfaces.foliage(null, 0.057)
	for i in 6:
		_models["Stone%d" % i] = [_new().stone(16), granite, 250.0]
		_models["Cobble%d" % i] = [Growth.new(ground.noise.seed+i).stone(5), granite, 93.0]
		_models["Sedge%d" % i] = [_new().meadow(i, false), leaves, 51.0]
		if i < 3:
			_models["Flowers%d" % i] = [_new().meadow(i, true), leaves, 39.0]
	_models.Rosette = [Growth.new(ground.noise.seed).rosette(), leaves, 35.0]
	_models.Pebble = [_new().stone(2), granite, 39.0]
	if density > 0.0:
		var bark := surfaces.juniper_bark()
		var tips := surfaces.foliage(Sprays.new(_rng.randi()).atlas(), 0.023)
		for i in 4:
			var tree := _new().juniper(_new())
			_models["Wood%d" % i] = [tree[0], bark, 152.0]
			_models["Crown%d" % i] = [tree[1], tips, 152.0]
		var pines := surfaces.foliage(Sprays.new(ground.noise.seed).atlas(true), 0.012)
		pines.set_shader_parameter("distant", true)
		_models.Pines = [_new().conifer(), pines, 0.0]
		_forest(density)
		_saplings(density)
		_lakeside(density)
	# Changes in the distant forest must not move the boulders or trail plants.
	_rng.seed = ground.noise.seed ^ 36751
	_bank()
	_rng.seed = ground.noise.seed ^ 25423
	_carpet(cover)
	if cover*understory > 0.0:
		_rng.seed = ground.noise.seed ^ 58271
		_models.Turf = [Understory.new(_rng.randi()).turf(), leaves, 26.0]
		_models.Shrub = [Understory.new(_rng.randi()).shrub(), leaves, 70.0]
		_models.Lupine = [Understory.new(_rng.randi()).lupine(), leaves, 37.0]
		_verge(cover*understory)
	_flush(root)


func _place(kind: String, p: Vector3, scale: Vector3, turn: float) -> void:
	var cell_size := 9.0 if kind == "Turf" or kind.begins_with("Sedge") else 16.0
	if kind == "Pines":
		cell_size = ground.span * 0.29
	var key := (Vector2(p.x, p.z) / cell_size).floor()
	if not _groups.has(kind):
		_groups[kind] = {}
	var row: Dictionary = _groups[kind]
	if not row.has(key):
		row[key] = []
	var basis := Basis(Vector3.UP, turn).scaled_local(scale)
	row[key].append(Transform3D(basis, p))


func _flush(root: Node3D) -> void:
	for kind: String in _groups:
		var data: Array = _models[kind]
		if not daylight_surfaces.has(data[1]):
			daylight_surfaces.append(data[1])
		var group := Node3D.new()
		group.name = kind
		root.add_child(group)
		for cell: Array in _groups[kind].values():
			var batch := MultiMesh.new()
			batch.transform_format = MultiMesh.TRANSFORM_3D
			batch.mesh = data[0]
			batch.instance_count = cell.size()
			for i in cell.size():
				batch.set_instance_transform(i, cell[i])
			var node := MultiMeshInstance3D.new()
			node.multimesh = batch
			node.material_override = data[1]
			node.visibility_range_end = data[2]
			if kind in ["Rosette", "Turf", "Shrub", "Lupine"] or kind.begins_with("Sedge") or kind.begins_with("Flowers") or kind == "Pebble":
				node.layers = detail_layer
			if kind in ["Pines", "Pebble", "Turf", "Lupine"] or kind.begins_with("Flowers"):
				node.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
			group.add_child(node)
	_groups.clear()
	_models.clear()


# Bake root and boulder contact into one local-space texture for the corridor.
# This also shades plants and stones beyond the last directional shadow split.
func shelter() -> Texture2D:
	var map := Image.create(256, 1280, false, Image.FORMAT_L8)
	map.fill(Color.WHITE)
	for o in obstacles:
		var size := o.w*4.0
		var crown := o.y - ground.height(o.x,o.z) > 2.6
		var radius := size*(6.0 if crown else 1.86)
		var origin := Vector2(o.x*4.0+128.0,o.z*4.0+640.0)
		for y in range(maxi(0,floori(origin.y-radius)),mini(1280,ceili(origin.y+radius))):
			for x in range(maxi(0,floori(origin.x-radius)),mini(256,ceili(origin.x+radius))):
				var d := Vector2(x+0.5,y+0.5).distance_to(origin)
				var contact := smoothstep(size*0.54,size*1.86,d)
				var shade := lerpf(0.16,1.0,contact)
				if crown:
					shade *= lerpf(0.63,1.0,smoothstep(size,radius,d))
				map.set_pixel(x,y,Color.WHITE*minf(map.get_pixel(x,y).r,shade))
	map.generate_mipmaps()
	return ImageTexture.create_from_image(map)


func _solid(p: Vector3, radius: float, height: float) -> void:
	var item := Vector4(p.x, p.y+height, p.z, radius)
	obstacles.append(item)
	var key := floori(p.z / 5.0)
	if not _cells.has(key):
		_cells[key] = []
	_cells[key].append(item)


func slide(p: Vector3, radius: float) -> Vector3:
	var key := floori(p.z / 5.0)
	for i in range(key - 1, key + 2):
		for o: Vector4 in _cells.get(i, []):
			var delta := Vector2(p.x-o.x, p.z-o.z)
			if p.y > o.y or delta.length_squared() > (o.w+radius)*(o.w+radius):
				continue
			var away := delta.normalized() if not delta.is_zero_approx() else Vector2.RIGHT
			p.x = o.x + away.x * (o.w+radius)
			p.z = o.z + away.y * (o.w+radius)
	return p


func blocked(p: Vector3, radius: float) -> bool:
	return not p.is_equal_approx(slide(p, radius))


func _forest(density: float) -> void:
	for i in int(ground.reach*1.48*density):
		var z := _rng.randf_range(-ground.reach-8.0, ground.reach+8.0)
		var distance := _rng.randf_range(2.45, 24.0)
		if i % 5 == 0:
			distance = _rng.randf_range(2.4, 4.4)
		if i % 27 == 1 and absf(z)>12.0:
			distance = -2.15
		if i == 0:
			z = -4.65
			distance = 5.55
		elif i == 1:
			z = 5.66
			distance = -2.79
		elif z> -13.0 and z < 3.0 and distance < 6.8:
			continue
		var p := ground.point(ground.trail_x(z) - distance, z)
		if p.y < 0.27 or blocked(p - Vector3.UP*1.4, 2.2):
			continue
		var variant := str(i%4)
		var scale := _rng.randf_range(0.65, 1.16)
		if i == 1:
			scale = 1.23
		var turn := _rng.randf()*TAU
		_place("Wood"+variant, p, Vector3.ONE*scale, turn)
		_place("Crown"+variant, p, Vector3.ONE*scale, turn)
		_solid(p, 0.54*scale, 4.6*scale)
	# Break the distant tree line into stands, thinning with height and on bare slopes.
	for i in int(85000*density):
		var x := _rng.randf_range(-1.04, 1.46)*ground.span
		var z := _rng.randf_range(-1.36, 1.36)*ground.span
		if absf(z) <= ground.reach + 6.0 and absf(x) < 31.0:
			continue
		var p := ground.point(x, z)
		var band := ground.n(x*0.019, z*0.019)*0.68 + ground.n(x*0.072,z*0.072)*0.39
		if p.y < 0.37 or p.y > (0.36+0.15*band)*ground.summit or band < -0.42:
			continue
		if absf(ground.height(x+2, z)-p.y) > 1.66:
			continue
		for j in 3:
			var q := ground.point(x + _rng.randf_range(-3.9, 3.9), z + _rng.randf_range(-4.6, 4.6))
			if q.y <= 0.22 or absf(q.y-p.y) > 3.0:
				continue
			var scale := _rng.randf_range(0.285, 0.736)
			_place("Pines", q-Vector3.UP*0.35, Vector3(scale, scale*1.17, scale), _rng.randf()*TAU)


# Stagger juvenile trees along the inland side of the path, outside its walking width.
func _saplings(density: float) -> void:
	_rng.seed = ground.noise.seed ^ 14489
	for i in int(ground.reach*0.27*density):
		var z := _rng.randf_range(-ground.reach,ground.reach)
		if absf(z)<7.0:
			continue
		var p := ground.point(ground.trail_x(z)-_rng.randf_range(2.15,5.75),z)
		if p.y<0.28 or blocked(p-Vector3.UP,1.38):
			continue
		var scale := _rng.randf_range(0.49,0.87)
		var size := Vector3(scale,scale*_rng.randf_range(0.79,1.27),scale)
		var turn := _rng.randf()*TAU
		_place("Wood"+str(i%4),p,size,turn)
		_place("Crown"+str(i%4),p,size,turn)
		_solid(p,0.54*scale,4.6*size.y)


func _bank() -> void:
	for i in int(ground.reach * 1.82):
		var z := _rng.randf_range(-ground.reach, ground.reach)
		var x := ground.shore(z) + _rng.randf_range(-0.57, 3.4)
		var r := _rng.randf_range(0.36, 1.76)
		if i % 4 == 2:
			x = ground.trail_x(z) - _rng.randf_range(3.3, 18.0)
		if i == 0:
			x = ground.shore(-1.25) + 0.24
			z = -1.25
			r = 2.16
		elif z > -5.0 and z < 5.0:
			continue
		if absf(x - ground.trail_x(z)) < 1.24+r or blocked(Vector3(x, -3, z), r*0.74):
			continue
		var p := ground.point(x, z)
		if i == 0:
			p.y = 0.44
		var size := Vector3(r, r*_rng.randf_range(0.76, 1.26), r*1.14)
		_place("Stone%d" % (i%6), p, size, _rng.randf()*TAU)
		_solid(p, r*0.96, size.y*0.86)
		for j in 5:
			var q := ground.point(x+_rng.randf_range(-r, r), z+_rng.randf_range(-r, r)*1.8)
			_place("Cobble%d" % (j%6), q, Vector3.ONE*_rng.randf_range(0.18, 0.56)*r, _rng.randf()*TAU)


func _carpet(cover: float) -> void:
	for i in int(ground.reach*423*cover):
		var z := _rng.randf_range(-ground.reach-10, ground.reach+10)
		var d := _rng.randf_range(-8.8, 4.0)
		var x := ground.trail_x(z) + d
		var patch := ground.n(x*0.67, z*0.67)
		if absf(d) < 1.04 + patch*0.22 + 0.14*sin(z*0.32):
			continue
		var p := ground.point(x, z)
		if p.y < 0.17:
			continue
		var v := _rng.randi_range(0, 5)
		var species := "Sedge%d" % v
		if i%7 == 1 and patch > -0.24:
			species = "Rosette"
		elif i%14 == 0 and patch>0.09:
			species = "Flowers%d" % posmod(floori(z*0.43 + x*0.78), 3)
		var s := _rng.randf_range(0.62, 1.05)*(1.0+patch*0.41)
		_place(species, p, Vector3(s, s*s, s), _rng.randf()*TAU)
	for i in int(ground.reach*42):
		var z := _rng.randf_range(-ground.reach, ground.reach)
		var d := _rng.randf_range(-1.7, 2.3)
		var p := ground.point(ground.trail_x(z)+d, z)
		var scale := _rng.randf_range(0.023, 0.121)*clampf(absf(d), 0.34, 1.57)
		_place("Pebble", p, Vector3(scale, scale*0.51, scale), _rng.randf()*TAU)


# Sow clumps across the verge, then grow colonies around scattered parent plants.
# Sample the trail again at each offset so the inside of a bend stays walkable.
func _verge(amount: float) -> void:
	for i in int(ground.reach*252.0*amount):
		var z := _rng.randf_range(-ground.reach,ground.reach)
		var d := _rng.randf_range(-5.3,3.9)
		var x := ground.trail_x(z)+d
		var patch := ground.n(x*0.68,z*0.68)
		if absf(d) < 0.91+0.18*patch or patch < -0.59:
			continue
		var p := ground.point(x,z)
		if p.y < 0.108:
			continue
		var s := _rng.randf_range(0.67,1.21)*(1.0+0.32*patch)
		_place("Turf",p,Vector3(s,s*s,s),_rng.randf()*TAU)
	_rng.seed = ground.noise.seed ^ 60149
	for i in int(ground.reach*5.7*amount):
		var z := _rng.randf_range(-ground.reach,ground.reach)
		var bush := i%3!=0
		var d := _rng.randf_range(-12.8,-1.9) if bush else _rng.randf_range(-3.7,-1.14)
		if i%5<2:
			d = _rng.randf_range(1.26,3.85)
		var x := ground.trail_x(z)+d
		var patch := ground.n(x*0.29,z*0.29)
		var extent := _rng.randf_range(0.54,1.71)
		for j in (6 if bush else 8):
			var px := x+_rng.randfn(0.0,0.38)*extent
			var pz := z+_rng.randfn(0.0,0.73)*extent
			var setback := absf(px-ground.trail_x(pz))
			if setback < (1.54 if bush else 1.09):
				continue
			var p := ground.point(px,pz)
			if p.y < 0.16 or blocked(p-Vector3.UP*0.5,0.04):
				continue
			var s := _rng.randf_range(0.62,1.16)*(1.0+patch*0.37)
			if bush:
				s *= smoothstep(0.2,2.51,setback)
				if d>0:
					s *= 0.68
			_place("Shrub" if bush else "Lupine",p,Vector3.ONE*s,_rng.randf()*TAU)


# Low, uneven stands break up the bare strip between the water and the main forest.
# Keep the crossed silhouettes outside the walkable part of the basin.
func _lakeside(density: float) -> void:
	_rng.seed = ground.noise.seed ^ 31877
	for i in int(ground.span*8.0*density):
		var angle := _rng.randf()*TAU
		var rim := Vector2(cos(angle)*0.5,sin(angle)*0.59)
		var site := Vector2(ground.span*0.5,0)+rim*(ground.span+_rng.randf_range(-46.0,132.0))
		if absf(site.x)<42.0 and absf(site.y)<ground.reach+26.0:
			continue
		var stand := ground.n(site.x*0.047,site.y*0.047)
		if stand < -0.4:
			continue
		for j in 6:
			var p := ground.point(site.x+_rng.randf_range(-7.0,7.0),site.y+_rng.randf_range(-7.0,7.0))
			if p.y<0.36 or p.y>14.0 or absf(p.y-ground.height(p.x,p.z+2.0))>1.1:
				continue
			var s := _rng.randf_range(0.24,0.69)*(1.0+stand*0.44)
			var h := s*_rng.randf_range(0.87,1.51)
			_place("Pines",p-Vector3.UP*0.21,Vector3(s,h,s),_rng.randf()*TAU)

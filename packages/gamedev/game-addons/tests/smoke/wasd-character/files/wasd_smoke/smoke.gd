extends Node3D
## WASD Character smoke test (render run on the Compatibility renderer): a character that code steers reaches its walk,
## run, and sprint speeds, stops, turns its model toward where it goes, and plays the clip of each gait at a pace that
## follows its speed; it jumps to its jump height, tells when it jumps and lands, cannot jump twice with one jump and
## can with two, jumps a moment after walking off an edge, and pushes a crate; an action clip plays once and holds it in
## place, is found by its whole name too, and ends with stop_action(), a held one keeps it from jumping, a jump ends one
## that does not hold and a hard landing does not, one begun on jumped plays, and a looping clip plays through once,
## after each of which it runs on with its run clip; teleported out of a fall onto the ground it reports no landing,
## and a fall from where it is put lands at that fall's speed; it walks up and down a flight of stairs without leaving
## the ground or its walk clip, and stops before a step higher than it may take; a humanoid's feet stand on the slope
## under them, which they miss without foot placement, and stay as animated on level ground, and it has no face without
## the add-on that gives one; a character whose body is turned faces where it goes in the world, and where face_toward()
## and teleport() say; a clip that stands in for a missing gait plays at the pace of its own, and a model with no clip
## for its gait moves without asking for one; on a lift that starts, rises, stops, and sinks, the model rides with the
## body; a character the player controls, with actions renamed in part before and after it enters the tree, adds its
## actions, moves on a held key relative to its orbit camera, and gets a capsule, and its camera takes the mouse
## pointer on a click and not on a turn of the wheel; and the camera stays in front of a wall, comes along at once when
## the character teleports, and moves with the character in the physics steps that move it and in every frame in
## which a Tween carries it.

const ID := "wasd-character"


func _ready() -> void:
	get_tree().create_timer(120.0).timeout.connect(func() -> void: _fail("timed out"))
	_run()


func _fail(reason: String) -> void:
	print("SMOKE_FAIL ", reason)
	get_tree().quit(1)


func _seconds(seconds: float) -> void:
	for _i: int in int(seconds * Engine.physics_ticks_per_second):
		await get_tree().physics_frame


## A stand-in model: a box under a node, with an animation player that holds empty clips by the usual names.
func _model(clip_names: Array) -> Node3D:
	var model := Node3D.new()
	model.name = "Model"
	var mesh := MeshInstance3D.new()
	var box := BoxMesh.new()
	box.size = Vector3(0.6, 1.7, 0.4)
	mesh.mesh = box
	mesh.position.y = 0.85
	model.add_child(mesh)
	var player := AnimationPlayer.new()
	var library := AnimationLibrary.new()
	for clip_name: String in clip_names:
		var clip := Animation.new()
		clip.length = 0.5 if clip_name in ["Jump_Start", "Jump_Land", "Wave"] else 1.0
		clip.loop_mode = Animation.LOOP_NONE if clip_name in ["Jump_Start", "Jump_Land", "Wave"] else Animation.LOOP_LINEAR
		library.add_animation(clip_name, clip)
	player.add_animation_library(&"moves", library)
	model.add_child(player)
	return model


func _block(size: Vector3, at: Vector3) -> StaticBody3D:
	var body := StaticBody3D.new()
	var shape := CollisionShape3D.new()
	var box := BoxShape3D.new()
	box.size = size
	shape.shape = box
	body.add_child(shape)
	body.position = at
	add_child(body)
	return body


## Whether the character, told to run toward +X, runs with its run clip: no action is left over. It stops after.
func _runs_on(hero: WasdCharacter3D, after: String) -> bool:
	hero.wish_direction = Vector3(1, 0, 0)
	await _seconds(0.5)
	var speed := hero.get_ground_speed()
	var clip := hero.animation_player.current_animation
	hero.wish_direction = Vector3.ZERO
	await _seconds(0.6)
	if speed < 3.0 or clip != "moves/Jog_Fwd":
		_fail("after %s the character, told to run, moves at %.2f m/s with the clip %s" % [after, speed, clip])
		return false
	return true


## Actions after the first: one named by its whole name, which stop_action() ends; a held one, which keeps the
## character from jumping; one that does not hold, which a jump ends and a hard landing does not cut short; one begun
## on the jumped signal; and a clip that loops, which plays through once and holds the character meanwhile.
func _actions(hero: WasdCharacter3D) -> bool:
	var player := hero.animation_player
	hero.wish_gait = "run"
	if not hero.play_action("MOVES/wave") or player.current_animation != "moves/Wave":
		_fail("play_action(\"MOVES/wave\") plays %s" % [player.current_animation])
		return false
	hero.stop_action()
	if not await _runs_on(hero, "stop_action()"):
		return false
	hero.play_action("Wave")
	await _seconds(0.1)
	if hero.jump():
		_fail("the character jumped during an action that holds it")
		return false
	await _seconds(0.6)
	if not await _runs_on(hero, "a jump refused during an action"):
		return false
	hero.play_action("Wave", false)
	await _seconds(0.1)
	if not hero.jump():
		_fail("the character could not jump during an action that does not hold it")
		return false
	await _seconds(1.5)
	if not await _runs_on(hero, "a jump during an action"):
		return false
	# A fall of 1.5 m lands at about 7 m/s, before the wave ends.
	hero.teleport(hero.global_position + Vector3.UP * 1.5)
	hero.play_action("Wave", false)
	await _seconds(1.0)
	if not await _runs_on(hero, "a hard landing during an action"):
		return false
	# An action begun when the character jumps, such as a flip, plays.
	var flip := func() -> void: hero.play_action("Wave", false)
	hero.jumped.connect(flip)
	hero.jump()
	hero.jumped.disconnect(flip)
	await get_tree().physics_frame
	if player.current_animation != "moves/Wave":
		_fail("an action begun on jumped gave way to %s" % [player.current_animation])
		return false
	await _seconds(1.5)
	if not await _runs_on(hero, "an action begun on jumped"):
		return false
	hero.play_action("Dance")
	hero.wish_direction = Vector3(1, 0, 0)
	await _seconds(0.5)
	if player.current_animation != "moves/Dance" or hero.get_ground_speed() > 0.01:
		_fail("half through a looping action the clip is %s and the speed %.2f" % [player.current_animation, hero.get_ground_speed()])
		return false
	hero.wish_direction = Vector3.ZERO
	await _seconds(0.7)
	return await _runs_on(hero, "a looping action of one second")


## A character whose body is turned a quarter turn, with a model that faces its own +X (`model_turn` -90): the model
## faces where the character goes in the world, and where face_toward() and teleport() say.
func _turned() -> bool:
	var turned := WasdCharacter3D.new()
	turned.controlled = false
	turned.position = Vector3(-20, 0.05, 0)
	turned.rotation.y = PI * 0.5
	turned.model_turn = -90.0
	turned.add_child(_model(["Idle", "Walk"]))
	add_child(turned)
	await _seconds(0.3)
	var front := func() -> Vector3: return turned.model.global_basis.x.normalized()
	turned.wish_direction = Vector3(0, 0, -1)
	await _seconds(1.0)
	if front.call().dot(Vector3(0, 0, -1)) < 0.98:
		_fail("a turned character going toward -Z faces %s" % [front.call()])
		return false
	turned.wish_direction = Vector3.ZERO
	await _seconds(0.5)
	turned.face_toward(Vector3(1, 0, 0))
	if front.call().dot(Vector3(1, 0, 0)) < 0.999:
		_fail("a turned character told to face +X faces %s" % [front.call()])
		return false
	turned.teleport(Vector3(-20, 0.05, 5), Vector3(0, 0, 1))
	if front.call().dot(Vector3(0, 0, 1)) < 0.999:
		_fail("a turned character teleported facing +Z faces %s" % [front.call()])
		return false
	turned.queue_free()
	return true


## A respawn ends the fall it interrupts: put back on the ground in the middle of a fall, the character reports no
## landing, and put 1.5 m over the ground, it lands at the speed of a fall of 1.5 m.
func _respawn(hero: WasdCharacter3D) -> bool:
	var landings: Array[float] = []
	var count := func(speed: float) -> void: landings.append(speed)
	hero.landed.connect(count)
	var falling := 0.0
	for to: Vector3 in [Vector3(0, 0.05, 60), Vector3(0, 1.5, 60)]:
		hero.teleport(Vector3(0, 60, 60))
		await _seconds(1.5)
		falling = maxf(falling, -hero.velocity.y)
		hero.teleport(to)
		await _seconds(1.0)
	hero.landed.disconnect(count)
	var expected := sqrt(2.0 * 9.8 * hero.fall_gravity * 1.5)
	if falling < 15.0 or landings.size() != 1 or absf(landings[0] - expected) > 0.5:
		_fail("teleported to the ground and to 1.5 m over it from falls of %.1f m/s, the character landed at %s m/s, not once at %.1f" % [falling, landings, expected])
		return false
	return true


## A clip that stands in for a missing gait plays at the pace of its own: with only a walk, a run plays it at 1.8 times,
## faster than a walk does, and with only a jog, a walk plays it at 0.6 times.
func _stand_ins() -> bool:
	for setup: Array in [[["Idle", "Walk"], "run", "moves/Walk", 1.8], [["Idle", "Jog_Fwd"], "walk", "moves/Jog_Fwd", 0.6]]:
		var stand_in := WasdCharacter3D.new()
		stand_in.controlled = false
		stand_in.position = Vector3(-40, 0.05, 80)
		stand_in.add_child(_model(setup[0]))
		add_child(stand_in)
		await _seconds(0.2)
		stand_in.wish_direction = Vector3(1, 0, 0)
		stand_in.wish_gait = setup[1]
		await _seconds(1.0)
		var clip := stand_in.animation_player.current_animation
		var pace := stand_in.animation_player.speed_scale
		stand_in.queue_free()
		if clip != setup[2] or absf(pace - float(setup[3])) > 0.01:
			_fail("with the clips %s, at a %s the character plays %s at %.2f times, not %s at %.2f" % [setup[0], setup[1], clip, pace, setup[2], setup[3]])
			return false
	return true


## A model with no clip for its gait moves on with the clip it plays, and asks for no clip it lacks, which would print
## an error in every physics step: one with only an Idle, and one with an Idle and a run clip that the game names after
## add_child, which plays at a run.
func _missing_gaits() -> bool:
	for setup: Array in [[["Idle"], {}], [["Idle", "Running_A"], {"run": "moves/Running_A"}]]:
		var bare := WasdCharacter3D.new()
		bare.controlled = false
		bare.position = Vector3(-60, 0.05, 80)
		bare.add_child(_model(setup[0]))
		add_child(bare)
		await _seconds(0.2)
		bare.clips.merge(setup[1], true)
		bare.wish_direction = Vector3(1, 0, 0)
		var speeds: Array[float] = []
		var played: Array[String] = []
		for gait: String in ["walk", "run"]:
			bare.wish_gait = gait
			await _seconds(0.6)
			speeds.append(bare.get_ground_speed())
			played.append(bare.animation_player.current_animation)
		var wanted: Array[String] = ["moves/Idle", (setup[1] as Dictionary).get("run", "moves/Idle")]
		var moved := absf(speeds[0] - bare.walk_speed) < 0.05 and absf(speeds[1] - bare.run_speed) < 0.05
		bare.queue_free()
		if not moved or played != wanted:
			_fail("with the clips %s and %s named after add_child, a walk and a run went at %s m/s with %s, not %s" % [setup[0], setup[1], speeds, played, wanted])
			return false
	return true


## A lift that starts, rises at 3 m/s, stops, sinks at 2 m/s, and stops again with a character on it: the model rides
## with the body, since the floor's motion is no step, and the body stays on the lift.
func _lift() -> bool:
	var lift := AnimatableBody3D.new()
	var shape := CollisionShape3D.new()
	var box := BoxShape3D.new()
	box.size = Vector3(4, 0.4, 4)
	shape.shape = box
	lift.add_child(shape)
	lift.position = Vector3(40, -0.2, -40)
	add_child(lift)
	var rider := WasdCharacter3D.new()
	rider.controlled = false
	rider.position = Vector3(40, 0.05, -40)
	rider.add_child(_model(["Idle", "Walk"]))
	add_child(rider)
	await _seconds(0.3)
	var strayed := 0.0
	for rate: float in [3.0, 0.0, -2.0, 0.0]:
		for _i: int in 30:
			await get_tree().physics_frame
			lift.position.y += rate / Engine.physics_ticks_per_second
			strayed = maxf(strayed, absf(rider.model.position.y))
	var over := rider.global_position.y - (lift.global_position.y + 0.2)
	rider.queue_free()
	lift.queue_free()
	if strayed > 0.01 or absf(over) > 0.06:
		_fail("on a moving lift the model strayed %.2f m from the body, which ended %.2f m over the lift" % [strayed, over])
		return false
	return true


## Over 60 frames, each as it is drawn: in how many the character moved and its camera rig did not, and in how many
## the rig moved and the character did not.
func _apart(character: WasdCharacter3D) -> Array[int]:
	var counts: Array[int] = [0, 0]
	var body := character.global_position
	var rig := character.camera_rig.global_position
	for _i: int in 60:
		await RenderingServer.frame_pre_draw
		var moved := character.global_position != body
		var followed := character.camera_rig.global_position != rig
		if moved and not followed:
			counts[0] += 1
		elif followed and not moved:
			counts[1] += 1
		body = character.global_position
		rig = character.camera_rig.global_position
	return counts


## Six steps of 18 cm that rise toward -Z from z = -60, a landing behind them, and beside them a step of 50 cm.
func _stairs() -> bool:
	for index: int in 6:
		_block(Vector3(3.0, 0.18 * (index + 1), 0.3), Vector3(0, 0.09 * (index + 1), -60.0 - index * 0.3))
	_block(Vector3(3.0, 1.08, 3.0), Vector3(0, 0.54, -63.3))
	_block(Vector3(3.0, 0.5, 3.0), Vector3(6.0, 0.25, -61.5))
	var walker := WasdCharacter3D.new()
	walker.controlled = false
	walker.position = Vector3(0, 0.05, -58.5)
	walker.add_child(_model(["Idle", "Walk", "Jog_Fwd", "Jump"]))
	add_child(walker)
	var falls: Array[float] = []
	walker.landed.connect(func(speed: float) -> void: falls.append(speed))
	await _seconds(0.4)
	falls.clear()
	walker.wish_gait = "walk"
	for way: Vector3 in [Vector3(0, 0, -1), Vector3(0, 0, 1)]:
		walker.wish_direction = way
		var airborne := 0
		var other_clips := {}
		for _i: int in 330:
			await get_tree().physics_frame
			if not walker.is_grounded():
				airborne += 1
			if walker.animation_player.current_animation != "moves/Walk":
				other_clips[walker.animation_player.current_animation] = true
			if (way.z < 0.0 and walker.global_position.z < -63.0) or (way.z > 0.0 and walker.global_position.z > -58.6):
				break
		var up := way.z < 0.0
		if absf(walker.global_position.y - (1.08 if up else 0.0)) > 0.03:
			_fail("walking %s the stairs the character came to a height of %.2f m at z %.2f" % ["up" if up else "down", walker.global_position.y, walker.global_position.z])
			return false
		if airborne > 0 or not other_clips.is_empty() or not falls.is_empty():
			_fail("walking %s the stairs the character left the ground for %d steps, played %s, and landed %s" % ["up" if up else "down", airborne, other_clips.keys(), falls])
			return false
	# A step of 50 cm is more than it may take: it stops there.
	walker.teleport(Vector3(6.0, 0.05, -58.5))
	walker.wish_direction = Vector3(0, 0, -1)
	await _seconds(2.0)
	if walker.global_position.y > 0.05 or walker.global_position.z < -59.8:
		_fail("a step of 50 cm let the character through to %s" % [walker.global_position])
		return false
	walker.step_height = 0.0
	walker.teleport(Vector3(0, 0.05, -58.5))
	await _seconds(2.0)
	if walker.global_position.y > 0.05:
		_fail("with no step height the character climbed to %.2f m" % [walker.global_position.y])
		return false
	walker.queue_free()
	return true


## A stand-in humanoid: Godot's humanoid bone names for the hips and legs, the knees a little forward, and one clip
## that holds the pose. Ankles are 8 cm over the model's origin.
func _humanoid() -> Node3D:
	var model := Node3D.new()
	model.name = "Model"
	var skeleton := Skeleton3D.new()
	skeleton.name = "GeneralSkeleton"
	model.add_child(skeleton)
	skeleton.owner = model
	skeleton.unique_name_in_owner = true
	var hips := skeleton.add_bone("Hips")
	skeleton.set_bone_rest(hips, Transform3D(Basis.IDENTITY, Vector3(0, 0.9, 0)))
	for side: Array in [["Left", 0.1], ["Right", -0.1]]:
		var upper := skeleton.add_bone("%sUpperLeg" % [side[0]])
		skeleton.set_bone_parent(upper, hips)
		skeleton.set_bone_rest(upper, Transform3D(Basis.IDENTITY, Vector3(side[1], 0, 0)))
		var lower := skeleton.add_bone("%sLowerLeg" % [side[0]])
		skeleton.set_bone_parent(lower, upper)
		skeleton.set_bone_rest(lower, Transform3D(Basis.IDENTITY, Vector3(0, -0.41, 0.04)))
		var foot := skeleton.add_bone("%sFoot" % [side[0]])
		skeleton.set_bone_parent(foot, lower)
		skeleton.set_bone_rest(foot, Transform3D(Basis.IDENTITY, Vector3(0, -0.41, -0.04)))
	skeleton.reset_bone_poses()
	var player := AnimationPlayer.new()
	var library := AnimationLibrary.new()
	var clip := Animation.new()
	clip.length = 1.0
	clip.loop_mode = Animation.LOOP_LINEAR
	library.add_animation("Idle", clip)
	player.add_animation_library(&"moves", library)
	model.add_child(player)
	return model


## How high each ankle of a character stands over the ground under it, read while the skeleton holds what its
## modifiers made of the pose.
func _ankles(character: WasdCharacter3D) -> Array[float]:
	var skeleton := character.model.get_node("%GeneralSkeleton") as Skeleton3D
	var seen := {}
	var read := func() -> void:
		for bone: String in ["LeftFoot", "RightFoot"]:
			seen[bone] = skeleton.global_transform * skeleton.get_bone_global_pose(skeleton.find_bone(bone)).origin
	skeleton.skeleton_updated.connect(read)
	for _i: int in 5:
		await get_tree().process_frame
	skeleton.skeleton_updated.disconnect(read)
	if seen.size() < 2:
		# A skeleton whose pose nothing changes does not update: its bones are as they stand.
		read.call()
	var heights: Array[float] = []
	for bone: String in ["LeftFoot", "RightFoot"]:
		var at: Vector3 = seen[bone]
		var query := PhysicsRayQueryParameters3D.create(at + Vector3.UP * 0.6, at + Vector3.DOWN * 1.5, 1, [character.get_rid()])
		var hit := get_world_3d().direct_space_state.intersect_ray(query)
		heights.append(at.y - float(hit["position"].y) if not hit.is_empty() else -9.0)
	return heights


## A humanoid on level ground, then on a slope of 20 degrees that rises to its left.
func _feet() -> bool:
	var ramp := _block(Vector3(8.0, 0.4, 8.0), Vector3(0, 1.0, -90.0))
	ramp.rotation.z = deg_to_rad(-20.0)
	var human := WasdCharacter3D.new()
	human.controlled = false
	human.position = Vector3(12.0, 0.05, -90.0)
	human.add_child(_humanoid())
	add_child(human)
	await _seconds(0.6)
	if human.feet == null or not human.feet.active:
		_fail("a humanoid got no foot placement")
		return false
	# A face comes from the wasd-face add-on, which is not installed here; that add-on's smoke test has one.
	if human.face != null:
		_fail("without the wasd-face add-on the character has the face %s" % [human.face])
		return false
	var level := await _ankles(human)
	if absf(level[0] - 0.08) > 0.01 or absf(level[1] - 0.08) > 0.01:
		_fail("on level ground the ankles stand %s m over it, not 0.08" % [level])
		return false
	human.teleport(Vector3(0, 2.2, -90.0), Vector3(0, 0, -1))
	await _seconds(1.5)
	if not human.is_grounded():
		_fail("the humanoid does not stand on the slope")
		return false
	var placed := await _ankles(human)
	if absf(placed[0] - 0.08) > 0.03 or absf(placed[1] - 0.08) > 0.03:
		_fail("on the slope the ankles stand %s m over it, not 0.08" % [placed])
		return false
	# Without foot placement one foot is in the slope and the other over it.
	human.foot_placement = false
	await _seconds(0.5)
	var loose := await _ankles(human)
	if absf(loose[0] - loose[1]) < 0.05:
		_fail("without foot placement the ankles stand %s m over the slope: the slope does not tell the feet apart" % [loose])
		return false
	human.queue_free()
	return true


## A game can own movement and supply terrain heights, asked for at places in the world, while the character handles
## posture, feet and gaits.
func _driven() -> bool:
	var hero := WasdCharacter3D.new()
	hero.external_motion = true
	hero.position = Vector3(7, 1, 0)
	var model := _humanoid()
	hero.add_child(model)
	var skeleton := model.get_node("%GeneralSkeleton") as Skeleton3D
	var parent := skeleton.find_bone("Hips")
	for bone: String in ["Chest", "Neck", "Head"]:
		var index := skeleton.add_bone(bone)
		skeleton.set_bone_parent(index, parent)
		skeleton.set_bone_rest(index, Transform3D(Basis.IDENTITY, Vector3.UP * 0.2))
		parent = index
	skeleton.reset_bone_poses()
	var player := model.get_child(1) as AnimationPlayer
	var library := player.get_animation_library(&"moves")
	for gait: String in ["Walk", "Jog_Fwd"]:
		library.add_animation(gait, library.get_animation("Idle").duplicate())
	add_child(hero)
	if hero.posture == null or hero.feet == null or hero.camera_rig != null:
		return false
	var samples := []
	hero.feet.height_at = func(x: float, z: float) -> float:
		samples.append(Vector2(x, z))
		return 1.0
	hero.drive_motion(Vector3.BACK * 1.3, 0.02)
	await _seconds(0.2)
	if player.current_animation != "moves/Walk" or samples.is_empty() or hero.position != Vector3(7, 1, 0):
		return false
	if samples.any(func(at: Vector2) -> bool: return at.distance_to(Vector2(7, 0)) > 0.5):
		return false
	player.seek(0.43, true)
	hero.drive_motion(Vector3.BACK * 5.3, 0.02)
	if player.current_animation != "moves/Jog_Fwd" or absf(player.current_animation_position - 0.43) > 0.001:
		return false
	for frame: int in 18:
		hero.drive_motion(Vector3.ZERO, 0.02)
	if hero.feet.rest_weight < 0.95:
		return false
	hero.posture_enabled = false
	hero.drive_motion(Vector3.DOWN, 0.02, false)
	var ok := not hero.posture.active and not hero.is_grounded()
	hero.queue_free()
	return ok


## Only tagged, fully bound adult bodies should receive the upright locomotion correction, which lifts them by the
## soles of their shoes, whether the export tailored those or kept MakeHuman's own.
func _adult_stance() -> bool:
	const AdultPose = preload("res://addons/wasd_character/adult_pose.gd")
	var skeleton := Skeleton3D.new()
	var body := MeshInstance3D.new()
	body.mesh = BoxMesh.new()
	body.skin = Skin.new()
	skeleton.add_child(body)
	var names := AdultPose.TRUNK.duplicate()
	for side: String in ["Left", "Right"]:
		for part: String in AdultPose.CHAINS:
			names.append(side + part)
	for key: String in names:
		var index := skeleton.add_bone(key)
		if index > 0:
			skeleton.set_bone_parent(index, index - 1 if index < AdultPose.TRUNK.size() else 0)
		body.skin.add_named_bind(key, Transform3D.IDENTITY)
	add_child(skeleton)
	skeleton.reset_bone_poses()
	var upper := skeleton.find_bone("UpperChest")
	skeleton.set_bone_pose_rotation(upper, Quaternion(Vector3.RIGHT, 0.56))
	var accepted_legacy := AdultPose.new().fit(skeleton)
	body.mesh.resource_name = "WASD_Adult_base"
	var fit := AdultPose.new()
	var tagged := fit.fit(skeleton)
	var shod := true
	for title: String in ["WASD_Tailored_shoes02", "shoes02"]:
		var shoes := MeshInstance3D.new()
		var sole := BoxMesh.new()
		sole.size = Vector3(0.1, 0.04, 0.3)
		sole.resource_name = title
		shoes.mesh = sole
		skeleton.add_child(shoes)
		var standing := AdultPose.new()
		shod = shod and standing.fit(skeleton) and is_equal_approx(standing.sole_height, 0.02)
		shoes.free()
	if tagged:
		fit.apply(skeleton, 1.0, 1.0, 0.0, 0.0, Vector2.ZERO, 0.72)
	var tilt := skeleton.get_bone_global_pose(upper).basis.get_euler().x
	body.skin.clear_binds()
	var accepted_incomplete := AdultPose.new().fit(skeleton)
	skeleton.free()
	return tagged and shod and not accepted_legacy and not accepted_incomplete and absf(tilt) < 0.06


## A mesh under a skeleton with blend shapes of these names, as MPFB's clothes and hair have them.
func _garment(skeleton: Skeleton3D, shapes: Array[String]) -> MeshInstance3D:
	var mesh := ArrayMesh.new()
	var vertices := []
	vertices.resize(Mesh.ARRAY_MAX)
	vertices[Mesh.ARRAY_VERTEX] = PackedVector3Array([Vector3.ZERO, Vector3.RIGHT, Vector3.UP])
	var targets: Array[Array] = []
	for shape: String in shapes:
		mesh.add_blend_shape(shape)
		targets.append(vertices)
	mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, vertices, targets)
	var garment := MeshInstance3D.new()
	garment.mesh = mesh
	skeleton.add_child(garment)
	return garment


## Only a named knee fold follows a bent leg. A teleport must reset the moving locks. Boots and a wig that the game has
## freed must leave the rest moving.
func _secondary_motion() -> bool:
	var model := _humanoid()
	var skeleton := model.get_node("%GeneralSkeleton") as Skeleton3D
	skeleton.add_bone("Head")
	var boots := _garment(skeleton, ["WASD_Knee_l"])
	var wig := _garment(skeleton, ["WASD_Hair_Left", "WASD_Hair_Right", "WASD_Hair_Back"])
	var panel := _garment(skeleton, ["WASD_Knee_l", "Custom", "WASD_Hair_Left", "WASD_Hair_Right", "WASD_Hair_Back"])
	panel.set_blend_shape_value(1, 0.25)
	add_child(model)
	var motion := preload("res://addons/wasd_character/secondary_motion.gd").new()
	if not motion.fit(skeleton):
		motion.free()
		model.free()
		return false
	skeleton.add_child(motion)
	var knee := skeleton.find_bone("LeftLowerLeg")
	skeleton.set_bone_pose_rotation(knee, Quaternion(Vector3.RIGHT, 1.6))
	for frame in 15:
		model.position.z += 0.05
		motion._process_modification_with_delta(1.0 / 60.0)
	var bent := panel.get_blend_shape_value(0) > 0.8 and panel.get_blend_shape_value(4) > 0.15
	model.position.z += 5.0
	skeleton.reset_bone_poses()
	for frame in 15:
		motion._process_modification_with_delta(1.0 / 60.0)
	var reset := panel.get_blend_shape_value(0) < 0.1 and panel.get_blend_shape_value(4) == 0.0
	var preserved := panel.get_blend_shape_value(1) == 0.25
	boots.free()
	wig.free()
	skeleton.set_bone_pose_rotation(knee, Quaternion(Vector3.RIGHT, 1.6))
	for frame in 15:
		model.position.z += 0.05
		motion._process_modification_with_delta(1.0 / 60.0)
	var undressed := panel.get_blend_shape_value(0) > 0.8 and panel.get_blend_shape_value(4) > 0.15
	model.free()
	return bent and reset and preserved and undressed


func _run() -> void:
	if not _secondary_motion():
		return _fail("knee folds, hair damping, custom control preservation or the motion beside freed garments failed")
	if not _adult_stance():
		return _fail("adult posture correction or skin detection failed")
	if RenderingServer.get_current_rendering_method() != "gl_compatibility":
		return _fail("the run draws with %s" % [RenderingServer.get_current_rendering_method()])
	var ground := StaticBody3D.new()
	var shape := CollisionShape3D.new()
	var box := BoxShape3D.new()
	box.size = Vector3(200, 1, 200)
	shape.shape = box
	ground.add_child(shape)
	ground.position.y = -0.5
	add_child(ground)

	if not await _driven():
		return _fail("external motion lost its gait phase, grounding, posture or terrain")
	# A character that code steers, with clips for every gait.
	var hero := WasdCharacter3D.new()
	hero.controlled = false
	hero.add_child(_model(["Idle", "Walk", "Jog_Fwd", "Sprint", "Jump_Start", "Jump", "Jump_Land", "Wave", "Dance"]))
	add_child(hero)
	var events: Array[String] = []
	hero.jumped.connect(func() -> void: events.append("jumped"))
	hero.landed.connect(func(speed: float) -> void: events.append("landed %.1f" % [speed]))
	await _seconds(0.3)
	var player := hero.animation_player
	if player == null or hero.clips.size() < 7 or hero.clips["run"] != "moves/Jog_Fwd" or hero.clips["air"] != "moves/Jump":
		return _fail("the character found the clips %s" % [hero.clips])
	if player.current_animation != "moves/Idle":
		return _fail("at rest the clip is %s" % [player.current_animation])
	var paces := {}
	for gait: String in ["walk", "run", "sprint"]:
		hero.wish_direction = Vector3(1, 0, 0)
		hero.wish_gait = gait
		await _seconds(1.2)
		var wanted: float = hero.get("%s_speed" % [gait])
		if absf(hero.get_ground_speed() - wanted) > 0.05:
			return _fail("at a %s the character moves at %.2f m/s, not %.2f" % [gait, hero.get_ground_speed(), wanted])
		if player.current_animation != hero.clips[gait]:
			return _fail("at a %s the clip is %s" % [gait, player.current_animation])
		paces[gait] = player.speed_scale
	# The walk clip keeps a foot planted at 1.17 m/s, so 1.4 m/s plays it faster; the run's 5.2 m/s is under its 6.6.
	if absf(paces["walk"] - 1.4 / 1.17) > 0.03 or absf(paces["run"] - 5.2 / 6.6) > 0.03:
		return _fail("the clips play at %s times their speed" % [paces])
	var model := hero.model
	if model == null or absf(angle_difference(model.rotation.y, PI * 0.5)) > 0.1:
		return _fail("moving toward +X turned the model to %.2f rad" % [model.rotation.y if model != null else -1.0])
	hero.wish_direction = Vector3.ZERO
	await _seconds(0.6)
	if hero.get_ground_speed() > 0.01 or player.current_animation != "moves/Idle":
		return _fail("told to stop, the character moves at %.2f m/s with the clip %s" % [hero.get_ground_speed(), player.current_animation])

	# A jump reaches its height, tells of itself, and a second press in the air does nothing with one jump.
	var from := hero.global_position.y
	var highest := from
	if not hero.jump() or hero.jump():
		return _fail("with one jump, the first jump or a second in the air went wrong")
	for _i: int in 90:
		await get_tree().physics_frame
		highest = maxf(highest, hero.global_position.y)
		if player.current_animation == "moves/Jump":
			events.append("air clip")
	if absf(highest - from - hero.jump_height) > 0.12 or not hero.is_on_floor():
		return _fail("a jump of %.2f m rose %.2f m" % [hero.jump_height, highest - from])
	if events.count("jumped") != 1 or not events.has("air clip") or events.filter(func(event: String) -> bool: return event.begins_with("landed")).size() != 1:
		return _fail("the jump told %s" % [events])
	hero.max_jumps = 2
	hero.jump()
	await _seconds(0.2)
	if not hero.jump():
		return _fail("with two jumps, the second in the air was refused")
	await _seconds(1.5)
	hero.max_jumps = 1

	# An action clip plays once and holds the character where it stands.
	if not hero.play_action("Wave") or hero.play_action("NoSuchClip"):
		return _fail("play_action found a clip that is not there, or not the one that is")
	hero.wish_direction = Vector3(0, 0, 1)
	await _seconds(0.3)
	if player.current_animation != "moves/Wave" or hero.get_ground_speed() > 0.01:
		return _fail("during an action the clip is %s and the speed %.2f" % [player.current_animation, hero.get_ground_speed()])
	await _seconds(0.6)
	if hero.get_ground_speed() < 1.0:
		return _fail("after the action the character does not walk on")
	hero.wish_direction = Vector3.ZERO
	await _seconds(0.5)
	if not await _actions(hero):
		return

	# It pushes a crate, and jumps a moment after walking off an edge.
	var crate := RigidBody3D.new()
	var crate_shape := CollisionShape3D.new()
	var crate_box := BoxShape3D.new()
	crate_box.size = Vector3.ONE * 0.8
	crate_shape.shape = crate_box
	crate.add_child(crate_shape)
	crate.mass = 10.0
	hero.teleport(Vector3(0, 0.05, 20))
	crate.position = Vector3(2.0, 0.45, 20)
	add_child(crate)
	hero.wish_direction = Vector3(1, 0, 0)
	hero.wish_gait = "walk"
	await _seconds(2.5)
	if crate.global_position.x < 2.4:
		return _fail("the crate moved to x %.2f" % [crate.global_position.x])
	hero.wish_direction = Vector3.ZERO
	var ledge := StaticBody3D.new()
	var ledge_shape := CollisionShape3D.new()
	var ledge_box := BoxShape3D.new()
	ledge_box.size = Vector3(4, 1, 4)
	ledge_shape.shape = ledge_box
	ledge.add_child(ledge_shape)
	ledge.position = Vector3(0, 4.5, 40)
	add_child(ledge)
	hero.teleport(Vector3(1.5, 5.05, 40))
	await _seconds(0.3)
	hero.wish_direction = Vector3(1, 0, 0)
	hero.wish_gait = "run"
	var jumped_late := false
	for _i: int in 60:
		await get_tree().physics_frame
		if not hero.is_on_floor() and not jumped_late:
			# Three frames after the edge: within the forgiving moment.
			for _wait: int in 3:
				await get_tree().physics_frame
			jumped_late = hero.jump()
			break
	if not jumped_late:
		return _fail("a jump just after walking off an edge was refused")
	hero.wish_direction = Vector3.ZERO
	await _seconds(2.0)
	if not await _respawn(hero):
		return

	if not await _stairs():
		return
	if not await _feet():
		return
	if not await _turned():
		return
	if not await _stand_ins():
		return
	if not await _missing_gaits():
		return
	if not await _lift():
		return

	# A character the player controls, with its walk renamed before it enters the tree and its sprint after: it adds its
	# actions and its capsule, keeps the usual actions of the other roles, and a held key moves it away from its camera.
	var played := WasdCharacter3D.new()
	played.position = Vector3(0, 0.05, -30)
	played.actions = {"walk": "stroll"}
	played.add_child(_model(["Idle", "Walk"]))
	add_child(played)
	played.actions = {"sprint": "dash"}
	await _seconds(0.3)
	for action: String in ["move_left", "move_right", "move_forward", "move_back", "jump", "sprint", "stroll", "dash"]:
		if not InputMap.has_action(action):
			return _fail("the action %s was not added" % [action])
	if played.actions.get("left", "") != "move_left" or played.actions.get("walk", "") != "stroll" or played.actions.get("sprint", "") != "dash":
		return _fail("actions renamed in part read %s" % [played.actions])
	# A turn of the mouse wheel leaves the mouse pointer as it is; a click takes it.
	var modes: Array[int] = []
	for button: MouseButton in [MOUSE_BUTTON_WHEEL_UP, MOUSE_BUTTON_WHEEL_DOWN, MOUSE_BUTTON_LEFT]:
		var press := InputEventMouseButton.new()
		press.button_index = button
		press.position = Vector2(320, 180)
		press.pressed = true
		Input.parse_input_event(press)
		var release := press.duplicate() as InputEventMouseButton
		release.pressed = false
		Input.parse_input_event(release)
		for _i: int in 2:
			await get_tree().process_frame
		modes.append(Input.mouse_mode)
	Input.mouse_mode = Input.MOUSE_MODE_VISIBLE
	if modes != [Input.MOUSE_MODE_VISIBLE, Input.MOUSE_MODE_VISIBLE, Input.MOUSE_MODE_CAPTURED]:
		return _fail("after a wheel step up, one down, and a click, the mouse modes were %s" % [modes])
	var has_capsule := false
	for child: Node in played.get_children():
		if child is CollisionShape3D and (child as CollisionShape3D).shape is CapsuleShape3D:
			has_capsule = true
	if not has_capsule or played.camera_rig == null or not played.camera_rig.camera.current:
		return _fail("the played character has a capsule %s and a current camera %s" % [has_capsule, played.camera_rig != null])
	if played.clips.get("run", "") != "moves/Walk":
		return _fail("a model with a walk clip only runs with %s" % [played.clips.get("run", "nothing")])
	var forward := played.camera_rig.get_forward()
	var start := played.global_position
	Input.action_press(&"move_forward")
	await _seconds(1.0)
	Input.action_release(&"move_forward")
	var went := played.global_position - start
	if went.length() < 2.0 or went.normalized().dot(forward) < 0.95:
		return _fail("holding forward moved the character %s, with the camera looking along %s" % [went, forward])
	await _seconds(0.5)
	# A wall just behind the character: the camera stays in front of it.
	var wall := StaticBody3D.new()
	var wall_shape := CollisionShape3D.new()
	var wall_box := BoxShape3D.new()
	wall_box.size = Vector3(20, 10, 0.5)
	wall_shape.shape = wall_box
	wall.add_child(wall_shape)
	wall.global_transform = Transform3D(Basis.looking_at(forward, Vector3.UP), played.global_position - forward * 1.5 + Vector3.UP * 2.0)
	add_child(wall)
	await _seconds(0.5)
	var back := (played.camera_rig.camera.global_position - played.global_position).dot(-forward)
	if back > 1.5 or back < 0.2:
		return _fail("with a wall 1.5 m behind, the camera is %.2f m behind the character" % [back])
	# A teleport 40 m away takes the camera along at once, not across what lies between.
	played.teleport(played.global_position + Vector3(40, 0, 0))
	await get_tree().process_frame
	var behind := played.camera_rig.global_position.distance_to(played.global_position + Vector3.UP * played.camera_rig.height)
	if behind > 0.2:
		return _fail("a frame after a teleport of 40 m the camera rig is %.2f m from its place" % [behind])
	# With fewer physics steps than frames, the rig moves with a walk only in the steps that move the character, and
	# with a Tween that carries the character in every frame, so that neither shakes on the screen.
	var ticks := Engine.physics_ticks_per_second
	Engine.physics_ticks_per_second = 20
	Input.action_press(&"move_forward")
	var walking := await _apart(played)
	Input.action_release(&"move_forward")
	await _seconds(0.5)
	var carry := create_tween()
	carry.tween_property(played, "position:x", played.position.x + 10.0, 2.0)
	var carried := await _apart(played)
	carry.kill()
	Engine.physics_ticks_per_second = ticks
	if walking[1] > 1 or carried[0] > 3:
		return _fail("in 60 frames the rig moved without the walking character in %d, and stood while a Tween carried it in %d" % [walking[1], carried[0]])
	await RenderingServer.frame_post_draw
	print("SMOKE_PASS ", ID)
	get_tree().quit(0)

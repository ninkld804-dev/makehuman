# SPDX-License-Identifier: CC0-1.0
## A standing frame for WASD adult meshes, recovered from the original skin after humanoid retargeting.
## The standardized T pose rotates the pelvis, spine, neck and ankles by different amounts on each body.
extends RefCounted

const TRUNK := ["Hips", "Spine", "Chest", "UpperChest", "Neck", "Head"]
const CHAINS := ["Shoulder", "UpperArm", "LowerArm", "Hand", "UpperLeg", "LowerLeg", "Foot", "Toes"]
var bones: Dictionary = {}
var rest: Dictionary = {}
var bind: Dictionary = {}
var source: Dictionary = {}
var standing: Dictionary = {}
var sole_height := 0.0
var order: Array[String] = []


func fit(skeleton: Skeleton3D) -> bool:
	var skin: Skin
	for child in skeleton.get_children():
		if not child is MeshInstance3D or child.mesh == null:
			continue
		if child.mesh.resource_name.contains("WASD_Adult_"):
			skin = child.skin
		# Shoes are authored in the same local metres as the skinned body. Account for sole thickness. A light export,
		# as of a human for a crowd, keeps MakeHuman's name for them, such as shoes02, without WASD_Tailored_.
		if child.mesh.resource_name.contains("shoes"):
			sole_height = clampf(-child.mesh.get_aabb().position.y, 0.0, 0.065)
	if skin == null:
		return false
	for j in skin.get_bind_count():
		var key := String(skin.get_bind_name(j))
		if key.is_empty() and skin.get_bind_bone(j) >= 0 and skin.get_bind_bone(j) < skeleton.get_bone_count():
			key = skeleton.get_bone_name(skin.get_bind_bone(j))
		bind[key] = skin.get_bind_pose(j).affine_inverse()
	order.assign(TRUNK)
	for side in ["Left", "Right"]:
		for part in CHAINS:
			order.append(side + part)
	for key in order:
		var index := skeleton.find_bone(key)
		if index < 0 or not bind.has(key):
			return false
		bones[key] = index
		rest[key] = skeleton.get_bone_global_rest(index).basis.orthonormalized()
		standing[key] = (bind[key] as Transform3D).basis.orthonormalized()
	for side: String in ["Left", "Right"]:
		var sign_x := 1.0 if side == "Left" else -1.0
		# A slight elbow bend brings the thumb forward and leaves space between the wrist and hip.
		_limb(side+"UpperArm", Vector3(0.067 + 0.038*sign_x, -0.09*sign_x, -1.342*sign_x))
		_limb(side+"LowerArm", Vector3(-0.196 + 0.024*sign_x, -0.21*sign_x, -1.502*sign_x))
		_limb(side+"Hand", Vector3(-0.19, -0.24*sign_x, -1.563*sign_x))
		_limb(side+"UpperLeg", Vector3(-0.084 - sign_x*0.061, 0.07*sign_x, 0.022*sign_x))
		_limb(side+"LowerLeg", Vector3(-0.005 - sign_x*0.029, 0.068*sign_x, -0.015*sign_x))
		for part: String in ["Foot","Toes"]:
			var key := side + part
			standing[key] = Basis(Vector3.UP, 0.095 * sign_x) * standing[key]
	return true


func _limb(key: String, angles: Vector3) -> void:
	standing[key] = Basis.from_euler(angles) * rest[key]


func apply(skeleton: Skeleton3D, idle: float, weight: float, breath: float, phase: float, lean: Vector2, stabilize: float) -> void:
	# Cache the authored global rotations before changing any parent. Keep the swing of walking arms,
	# leg timing, turning and side-to-side movement while removing the reference clip's forward hunch.
	for key in order:
		source[key] = skeleton.get_bone_global_pose(bones[key]).basis
	var hips := skeleton.get_bone_global_pose(bones["Hips"])
	var home: Vector3 = bind["Hips"].origin
	home.y += sole_height
	# Shift weight over the planted leg slowly. Counter-rotate the shoulders to keep the gaze steady.
	var shift := sin(phase * 0.52) * 0.67 + sin(phase * 0.87) * 0.33
	home.x -= home.y * (0.009 + 0.021 * shift)
	hips.origin = hips.origin.lerp(home, idle * weight)
	skeleton.set_bone_global_pose(bones["Hips"], hips)
	for key in order:
		var basis: Basis = source[key]
		var target: Basis = standing[key]
		var amount := idle
		if key in TRUNK or key.ends_with("Shoulder"):
			var angles: Vector3 = (basis.orthonormalized() * (rest[key] as Basis).inverse()).get_euler()
			var upper := key == "UpperChest" or key.ends_with("Shoulder")
			var gaze := key == "Head" or key == "Neck"
			var pitch := angles.x * 0.42
			if upper:
				pitch = (angles.x - 0.535) * 0.40
			if gaze:
				pitch = (angles.x - 0.46) * 0.29 + 0.029
			var travel := Vector3(pitch, angles.y, angles.z)
			var quiet := Vector3(0.057 if gaze else 0.018, angles.y * 0.18, angles.z * 0.34)
			if key == "Hips":
				quiet.z = -0.016 - shift * 0.026
			if upper or key == "Chest":
				quiet.z += 0.022 * shift
				quiet.y += 0.027 * sin(phase * 0.68)
			if gaze:
				quiet.z = 0.012 * shift
				quiet.y += 0.032 * sin(phase * 0.73)
				travel.z *= 0.38
				travel.y *= 0.48
			if key.ends_with("Shoulder"):
				quiet.z += -0.053 if key.begins_with("Left") else 0.053
			var offset := travel.lerp(quiet, idle)
			if upper or key == "Chest":
				offset.x += lean.x - breath
				offset.z += lean.y
			if gaze:
				offset.x += 0.32 * lean.x - 0.3 * breath
				amount = minf(1.0, stabilize * 1.39)
			else:
				amount = 1.0
			target = Basis.from_euler(offset) * target
		elif key.ends_with("UpperArm") or key.ends_with("LowerArm") or key.ends_with("Hand"):
			# Retain the clip's swing but take a little tension out of the raised elbows.
			var slack := 0.12 if key.ends_with("UpperArm") else 0.078
			amount = lerpf(slack, 1.0, idle)
			var side := 1.0 if key.begins_with("Left") else -1.0
			var hang := Vector3(0.028 * shift * side - breath, 0.014 * side, 0.01 * shift)
			target = Basis.from_euler(hang) * target
		elif key.ends_with("UpperLeg") or key.ends_with("LowerLeg"):
			# The feet stay quiet as the pelvis crosses from one side to the other.
			target = Basis(Vector3.BACK, 0.025 * shift) * target
		var pose := skeleton.get_bone_global_pose(bones[key])
		pose.basis = basis.orthonormalized().slerp(target, weight * amount).scaled_local(basis.get_scale())
		skeleton.set_bone_global_pose(bones[key], pose)

# SPDX-License-Identifier: CC0-1.0
## Drive WASD's exported garment and hair shapes from the finished pose, after foot placement.
extends SkeletonModifier3D

const JOINTS := {
	"Knee": ["UpperLeg", "LowerLeg", "Foot"],
	"Elbow": ["UpperArm", "LowerArm", "Hand"],
	"Hip": ["Spine", "UpperLeg", "LowerLeg"],
}
const LOCKS := ["WASD_Hair_Left", "WASD_Hair_Right", "WASD_Hair_Back"]

var _panels: Array[Dictionary] = []
var _hair: Array[Dictionary] = []
var _head := -1
var _hips := -1
var _spring := Vector2.ZERO
var _rate := Vector2.ZERO
var _last := Vector3.ZERO
var _primed := false


func fit(skeleton: Skeleton3D) -> bool:
	_head = skeleton.find_bone("Head")
	_hips = skeleton.find_bone("Hips")
	for child in skeleton.get_children():
		var part := child as MeshInstance3D
		if part == null or not part.mesh is ArrayMesh or part.mesh.get_blend_shape_count() == 0:
			continue
		var ids: Array[int] = []
		for key: String in LOCKS:
			ids.append(part.find_blend_shape_by_name(key))
		if _head >= 0 and not ids.has(-1):
			_hair.append({"node": part, "ids": ids})
		for side: String in ["Left", "Right"]:
			for joint: String in JOINTS:
				var shape := part.find_blend_shape_by_name("WASD_" + joint + ("_l" if side == "Left" else "_r"))
				if shape < 0:
					continue
				var chain: Array[int] = []
				for bone: String in JOINTS[joint]:
					chain.append(skeleton.find_bone(bone if bone == "Spine" else side + bone))
				if not chain.has(-1) and (joint != "Hip" or _hips >= 0):
					_panels.append({"node": part, "shape": shape, "chain": chain, "hip": joint == "Hip"})
	return not (_hair.is_empty() and _panels.is_empty())


## Let go of the garments and hair that the game has freed, as a jacket taken off. A typed variable takes no freed node.
static func _forget_freed(parts: Array[Dictionary]) -> void:
	for index in range(parts.size() - 1, -1, -1):
		if not is_instance_valid(parts[index].node):
			parts.remove_at(index)


func _process_modification_with_delta(delta: float) -> void:
	var skeleton := get_skeleton()
	if skeleton == null or delta <= 0.0:
		return
	_forget_freed(_panels)
	_forget_freed(_hair)
	for panel in _panels:
		var mesh: MeshInstance3D = panel.node
		var a := skeleton.get_bone_global_pose(panel.chain[0]).origin
		var b := skeleton.get_bone_global_pose(panel.chain[1]).origin
		var c := skeleton.get_bone_global_pose(panel.chain[2]).origin
		if panel.hip:
			# Pelvis width should not count as hip flexion.
			a = b + (a - skeleton.get_bone_global_pose(_hips).origin)
		var angle := (b - a).angle_to(c - b)
		var target := smoothstep(0.09, 1.03 if panel.hip else 1.65, angle)
		var value := mesh.get_blend_shape_value(panel.shape)
		mesh.set_blend_shape_value(panel.shape, lerpf(value, target, 1.0 - exp(-32.0 * delta)))
	if _hair.is_empty():
		return
	# Track a point just behind the skull. A teleport or a stalled frame must not throw the hair.
	var head := skeleton.get_bone_global_pose(_head)
	var point := skeleton.global_transform * (head.origin - head.basis.z * 0.11)
	var velocity := (point - _last) / delta
	_last = point
	if not _primed or delta > 0.12 or velocity.length_squared() > 144.0:
		_rate = Vector2.ZERO
		_spring = Vector2.ZERO
		velocity = Vector3.ZERO
		_primed = true
	var local := skeleton.global_basis.orthonormalized().inverse() * velocity
	var goal := Vector2(-local.x * 0.62, maxf(0.0, local.z * 0.135 + local.y * 0.32)).limit_length()
	var steps := maxi(1, ceili(delta * 90.0)) if delta <= 0.12 else 1
	var dt := minf(delta / steps, 1.0 / 90.0)
	for i in steps:
		_rate += ((goal - _spring) * 132.0 - _rate * 13.0) * dt
		_spring += _rate * dt
	var amount := Vector3(maxf(_spring.x, 0.), maxf(-_spring.x, 0.), maxf(_spring.y, 0.)).limit_length()
	for locks in _hair:
		for i in 3:
			locks.node.set_blend_shape_value(locks.ids[i], amount[i])

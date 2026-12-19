# SPDX-License-Identifier: CC0-1.0
## Add breathing and balance to retargeted locomotion before the face turns to a target.
class_name WasdPosture3D
extends SkeletonModifier3D

## Amount of correction for a downward head pitch left by a retargeted idle or travel clip.
@export_range(0.0, 1.0) var stabilization := 0.72
## Amount of chest movement at rest.
@export_range(0.0, 2.0) var breathing := 1.0
## Amount of lean into starts, stops and turns.
@export_range(0.0, 2.0) var balance := 1.0

## How far to relax clenched hands and a wide stance when idle.
@export_range(0.0, 1.0) var relaxation := 1.0
var idle_weight := 0.0
var _fingers: Array[int] = []
var _adult: RefCounted
var _head := -1
var _neck := -1
var _chest := -1
var _phase := 0.0
var _effort := 0.0
var _previous := Vector3.ZERO
var _lean := Vector2.ZERO
var _weight := 0.0
var _grounded := false


func _skeleton_changed(_old: Skeleton3D, skeleton: Skeleton3D) -> void:
	_head = -1
	_fingers.clear()
	_adult = null
	if skeleton == null:
		return
	_adult = preload("res://addons/wasd_character/adult_pose.gd").new()
	if not _adult.fit(skeleton):
		_adult = null
	_head = skeleton.find_bone("Head")
	for side: String in ["Left","Right"]:
		for finger: String in ["Index","Middle","Ring","Little","Thumb"]:
			for joint: String in ["Proximal","Intermediate","Distal"]:
				var index := skeleton.find_bone(side+finger+joint)
				if index >= 0:
					_fingers.append(index)
	_neck = skeleton.find_bone("Neck")
	_chest = skeleton.find_bone("Chest")
	if _chest == -1:
		_chest = skeleton.find_bone("Spine")


## Feed actual world velocity after movement. Fade out during authored actions and in the air.
func travel(velocity: Vector3, grounded: bool, delta: float, idle := false) -> void:
	var skeleton := get_skeleton()
	if not is_inside_tree() or skeleton == null or delta <= 0.0:
		return
	var change := (velocity-_previous)/delta
	_previous = velocity
	var local := skeleton.global_basis.orthonormalized().inverse()*change.limit_length(12.0)
	_lean = _lean.lerp(Vector2(local.z,-local.x)*0.011,1.0-exp(-delta*7.5))
	_effort = lerpf(_effort,clampf(velocity.length()/5.0,0.0,1.0),1.0-exp(-delta*2.8))
	_grounded = grounded
	var relax := idle and grounded
	idle_weight = move_toward(idle_weight, relaxation if relax else 0.0, delta * (3.2 if relax else 8.0))


func _rotate(skeleton: Skeleton3D, bone: int, rotation: Basis) -> void:
	var pose := skeleton.get_bone_global_pose(bone)
	pose.basis = rotation*pose.basis
	skeleton.set_bone_global_pose(bone,pose)


func _process_modification_with_delta(delta: float) -> void:
	var skeleton := get_skeleton()
	if skeleton == null or _head < 0 or _chest < 0:
		return
	_weight = move_toward(_weight,1.0 if _grounded else 0.0,8.0*delta)
	if _weight == 0.0:
		return
	# Leave a soft curl, drawing only tightly flexed joints back towards their rest rotations.
	var hands := maxf(idle_weight, relaxation * _weight * lerpf(0.95, 0.56, _effort))
	if hands > 0.0:
		for finger: int in _fingers:
			var bent := skeleton.get_bone_pose_rotation(finger)
			var open := skeleton.get_bone_rest(finger).basis.get_rotation_quaternion()
			var curl := smoothstep(0.35, 1.2, bent.angle_to(open))
			if curl > 0.0:
				skeleton.set_bone_pose_rotation(finger, bent.slerp(open, 0.78 * curl * hands))
	# The slower shoulder, head and hip cycles cross the end of each breath.
	_phase += delta * (1.47 + 1.92 * _effort)
	var breath := (sin(_phase) - 0.18*sin(2.0*_phase))*0.012*breathing
	if _adult != null:
		_adult.apply(skeleton, idle_weight, _weight, breath, _phase, _lean * balance, stabilization)
		return
	var forward := skeleton.get_bone_global_pose(_head).basis * skeleton.get_bone_global_rest(_head).basis.inverse() * Vector3.BACK
	var dip := asin(clampf(-forward.normalized().y,-1.0,1.0))
	# Preserve a slight downward gaze. Distribute larger corrections across the chain.
	var lift := minf(maxf(0.0,dip-0.09-0.065*_effort),0.47)*stabilization
	var roll := _lean.y*balance
	var pitch := _lean.x*balance
	_rotate(skeleton,_chest,Basis.from_euler(Vector3(pitch-breath-lift*0.29,0.0,roll)*_weight))
	if _neck >= 0:
		_rotate(skeleton,_neck,Basis(Vector3.RIGHT,-lift*0.32*_weight))
	var rest := 0.39 if _neck >= 0 else 0.71
	_rotate(skeleton,_head,Basis.from_euler(Vector3(-lift*rest-0.64*pitch+breath*0.55,0.0,-roll*0.69)*_weight))

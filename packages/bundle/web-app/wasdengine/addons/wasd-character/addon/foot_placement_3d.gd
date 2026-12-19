# SPDX-License-Identifier: CC0-1.0
# Puts a humanoid's feet on the ground it stands on. On stairs and slopes each foot reaches down or lifts to the
# surface under it, the hips sink far enough for the lower foot to reach, and the soles tilt with the slope. Each
# leg is bent from the pose the animation gave it, so a clip keeps its look and on level ground nothing changes.
# WasdCharacter3D adds one to a model whose skeleton has Godot's humanoid bone names; it works under any
# CharacterBody3D whose origin is at its feet.
class_name WasdFootPlacement3D
extends SkeletonModifier3D

## The body whose floor the feet stand on; none takes the nearest CharacterBody3D above the skeleton.
@export var body: CharacterBody3D
## Optional surface: a callable that takes x and z of a place in the world and returns the ground's y there, also in the
## world, in place of physics rays. WASD Look's WasdLandscape3D has world_height_at() for it.
var height_at: Callable
## Blend a wide-legged idle toward a standing pose, zero for authored poses.
var rest_weight := 0.0
## The physics layers the feet may stand on.
@export_flags_3d_physics var ground_mask := 1
## How far above and below the body's floor a foot follows the ground, in meters. A step or drop beyond it is left
## to the animation.
@export_range(0.05, 1.0, 0.01) var reach := 0.45
## How far the hips sink so that the lower foot reaches its ground, in meters. Further than a stair's height makes
## a climb look like a crouch; beyond it the lower leg stretches as far as it can.
@export_range(0.0, 0.6, 0.01) var sink := 0.24
## How far the soles tilt with the ground, in degrees; 0 keeps them as the animation has them.
@export_range(0.0, 60.0, 1.0) var sole_tilt := 30.0
## How fast the feet follow a change of ground: higher is snappier.
@export_range(1.0, 60.0, 0.5) var follow := 14.0

const LEGS := [["LeftUpperLeg", "LeftLowerLeg", "LeftFoot"], ["RightUpperLeg", "RightLowerLeg", "RightFoot"]]

var _hips := -1
## For each leg: its three bones, where its foot was last, the ground height wanted and reached, and the ground's slope.
var _legs: Array[Dictionary] = []
var _hips_drop := 0.0
var _weight := 0.0
var _grounded := false


## Whether the skeleton has the bones the feet need: Hips and both legs under Godot's humanoid names.
static func fits(skeleton: Skeleton3D) -> bool:
	if skeleton == null or skeleton.find_bone("Hips") < 0:
		return false
	for leg: Array in LEGS:
		for bone: String in leg:
			if skeleton.find_bone(bone) < 0:
				return false
	return true


func _ready() -> void:
	_find_bones()
	if body == null:
		var above := get_parent()
		while above != null and not above is CharacterBody3D:
			above = above.get_parent()
		body = above as CharacterBody3D


func _skeleton_changed(_old: Skeleton3D, _new: Skeleton3D) -> void:
	_find_bones()


func _find_bones() -> void:
	_legs.clear()
	_hips = -1
	var skeleton := get_skeleton()
	if not fits(skeleton):
		return
	_hips = skeleton.find_bone("Hips")
	for leg: Array in LEGS:
		_legs.append({
			"upper": skeleton.find_bone(leg[0]), "lower": skeleton.find_bone(leg[1]), "foot": skeleton.find_bone(leg[2]),
			"at": Vector3.ZERO, "seen": false, "wanted": 0.0, "offset": 0.0, "slope": Vector3.UP, "tilt": Vector3.UP,
		})


## Tells the feet that the body's floor rose, or fell, by this much at once, as on a stair: feet and hips keep their
## places and take the change up over a moment.
func floor_moved(by: float) -> void:
	_hips_drop -= by
	for leg: Dictionary in _legs:
		leg["offset"] = float(leg["offset"]) - by
		leg["wanted"] = float(leg["wanted"]) - by


## Looks for the ground under each foot while the modifier is active. The rays are cast in the physics step, where the
## physics space may be read whatever thread it runs on, from where the animation last had the feet.
func _physics_process(_delta: float) -> void:
	if not active:
		# Turned on again, the feet blend in from the pose the animation gives them.
		_weight = 0.0
		return
	if body == null or _legs.is_empty() or not is_inside_tree():
		return
	# A WasdCharacter3D also stands while it rests on a stair's edge.
	_grounded = body.call(&"is_grounded") if body.has_method(&"is_grounded") else body.is_on_floor()
	if not _grounded:
		return
	var space := body.get_world_3d().direct_space_state
	var floor_y := body.global_position.y
	for leg: Dictionary in _legs:
		if not leg["seen"]:
			continue
		var at: Vector3 = leg["at"]
		if height_at.is_valid():
			var level := float(height_at.call(at.x,at.z))-floor_y
			leg["wanted"] = level if is_finite(level) and absf(level) <= reach else 0.0
			var dx := float(height_at.call(at.x-0.07,at.z))-float(height_at.call(at.x+0.07,at.z))
			var dz := float(height_at.call(at.x,at.z-0.07))-float(height_at.call(at.x,at.z+0.07))
			var normal := Vector3(dx,0.14,dz).normalized()
			leg["slope"] = normal if normal.is_finite() and absf(level) <= reach else Vector3.UP
			continue
		var query := PhysicsRayQueryParameters3D.create(Vector3(at.x, floor_y + reach, at.z), Vector3(at.x, floor_y - reach, at.z), ground_mask, [body.get_rid()])
		var hit := space.intersect_ray(query)
		if hit.is_empty():
			leg["wanted"] = 0.0
			leg["slope"] = Vector3.UP
		else:
			leg["wanted"] = float(hit["position"].y) - floor_y
			leg["slope"] = hit["normal"]


func _process_modification_with_delta(delta: float) -> void:
	var skeleton := get_skeleton()
	if skeleton == null or _legs.is_empty() or body == null:
		return
	var to_world := skeleton.global_transform
	var to_skeleton := to_world.affine_inverse()
	# A wide idle often leaves one foot far behind the hips. Draw both ankles closer
	# beneath them, then raise the pelvis just enough to keep the knees softly bent.
	var rise := INF
	for leg: Dictionary in _legs:
		var ankle := to_world * skeleton.get_bone_global_pose(leg["foot"]).origin
		var adjust := Vector3.ZERO
		if rest_weight > 0.0:
			var hip := to_world * skeleton.get_bone_global_pose(leg["upper"]).origin
			var axis := hip - ankle
			var across := axis.slide(Vector3.UP)
			var amount := smoothstep(0.07, 0.21, across.length() / maxf(0.01, axis.length()))
			adjust = across * 0.71 * amount * rest_weight * _weight
			var height := sqrt(maxf(0.0, axis.length_squared() - (across - adjust).length_squared()))
			rise = minf(rise, maxf(0.0, height - axis.y))
		leg["shift"] = to_skeleton.basis * adjust
		leg["at"] = ankle + adjust
		leg["seen"] = true
	_weight = move_toward(_weight, 1.0 if _grounded else 0.0, delta * 6.0)
	var gain := 1.0 - exp(-follow * delta)
	var lowest := 0.0
	for leg: Dictionary in _legs:
		var wanted: float = leg["wanted"] if _grounded else 0.0
		# A foot rises to a step ahead of it twice as fast as it sinks to one below, so that it does not pass through.
		leg["offset"] = lerpf(leg["offset"], wanted, gain if wanted <= float(leg["offset"]) else 1.0 - exp(-follow * 2.0 * delta))
		leg["tilt"] = (leg["tilt"] as Vector3).lerp(leg["slope"] if _grounded else Vector3.UP, gain).normalized()
		lowest = minf(lowest, leg["offset"])
	_hips_drop = lerpf(_hips_drop, maxf(lowest, -sink), gain)
	if _weight <= 0.001:
		return
	# The hips sink until the lower foot reaches its ground; the other leg then bends up to its own.
	var up := to_skeleton.basis * Vector3.UP
	var hips := skeleton.get_bone_global_pose(_hips)
	var change := _hips_drop * _weight + (minf(rise, 0.04) if is_finite(rise) else 0.0)
	hips.origin += up * change
	skeleton.set_bone_global_pose(_hips, hips)
	for leg: Dictionary in _legs:
		var lift := up * (float(leg["offset"]) * _weight - change)
		_place(skeleton, leg, lift + (leg["shift"] as Vector3), to_skeleton.basis)


## Bends one leg so that its foot stands `lift` away from where the animation has it, in the skeleton's space.
func _place(skeleton: Skeleton3D, leg: Dictionary, lift: Vector3, to_skeleton: Basis) -> void:
	var upper := skeleton.get_bone_global_pose(leg["upper"])
	var lower := skeleton.get_bone_global_pose(leg["lower"])
	var foot := skeleton.get_bone_global_pose(leg["foot"])
	var hip := upper.origin
	var thigh := lower.origin - hip
	var shin := foot.origin - lower.origin
	var thigh_length := thigh.length()
	var shin_length := shin.length()
	if thigh_length < 0.0001 or shin_length < 0.0001:
		return
	var reach_now := foot.origin - hip
	var wanted := reach_now + lift
	var distance := clampf(wanted.length(), absf(thigh_length - shin_length) + 0.001, thigh_length + shin_length - 0.001)
	if wanted.length() < 0.0001 or reach_now.length() < 0.0001:
		return
	var along := wanted.normalized()
	var was_along := reach_now.normalized()
	# The knee keeps the side of the hip-to-foot line on which the animation has it; a straight leg bends forward.
	var bend := thigh - was_along * thigh.dot(was_along)
	if bend.length() < thigh_length * 0.02:
		# A humanoid skeleton faces +Z.
		bend = Vector3.BACK
	bend = _arc(was_along, along) * bend
	bend -= along * bend.dot(along)
	if bend.length() < 0.0001:
		return
	bend = bend.normalized()
	# Guide the knee forward as a splayed idle narrows. A planted foot keeps its yaw.
	if rest_weight > 0.0 and not (leg["shift"] as Vector3).is_zero_approx():
		var front := Vector3.BACK.slide(along).normalized()
		if front.dot(bend) > -0.1:
			bend = bend.lerp(front, 0.65 * rest_weight * _weight).normalized()
	var near := (thigh_length * thigh_length + distance * distance - shin_length * shin_length) / (2.0 * distance)
	var out := sqrt(maxf(thigh_length * thigh_length - near * near, 0.0))
	var knee := hip + along * near + bend * out
	var ankle := hip + along * distance
	upper.basis = Basis(_arc(thigh.normalized(), (knee - hip).normalized())) * upper.basis
	skeleton.set_bone_global_pose(leg["upper"], upper)
	lower = Transform3D(Basis(_arc(shin.normalized(), (ankle - knee).normalized())) * lower.basis, knee)
	skeleton.set_bone_global_pose(leg["lower"], lower)
	# The sole keeps the turn the animation gave it and leans with the ground under it.
	var up := (to_skeleton * Vector3.UP).normalized()
	var slope := (to_skeleton * (leg["tilt"] as Vector3)).normalized()
	var axis := up.cross(slope)
	var most := deg_to_rad(sole_tilt) * _weight
	if axis.length() > 0.001 and most > 0.0:
		foot.basis = Basis(axis.normalized(), minf(up.angle_to(slope), most)) * foot.basis
	foot.origin = ankle
	skeleton.set_bone_global_pose(leg["foot"], foot)


## The shortest turn that takes one direction to another; none when they are the same or opposite.
func _arc(from: Vector3, to: Vector3) -> Quaternion:
	var axis := from.cross(to)
	if axis.length() < 0.00001:
		return Quaternion.IDENTITY
	return Quaternion(axis.normalized(), from.angle_to(to))

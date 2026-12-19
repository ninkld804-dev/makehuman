extends Node3D
## The level that section 7 of the smoke test changes to: in its own `_ready()` it starts loading the next area, as
## the guide suggests, while the change that brings it in still runs.

var cave: Resource


func _ready() -> void:
	cave = await WasdLoader.load_resource("res://wasd_smoke/counted/late.tscn")
	get_tree().root.set_meta(&"late_loaded", true)

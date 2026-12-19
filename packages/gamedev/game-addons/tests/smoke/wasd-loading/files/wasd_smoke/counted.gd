extends Resource
## A file that section 7 of the smoke test writes many of: it counts each time it loads, in the Engine's meta
## "counted_loads".


func _init() -> void:
	Engine.set_meta(&"counted_loads", int(Engine.get_meta(&"counted_loads", 0)) + 1)

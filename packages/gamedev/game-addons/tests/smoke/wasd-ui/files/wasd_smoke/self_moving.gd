extends Control
## A control of a scene that hands itself to WasdUi in its own `_ready()`, as a game's scene may: Godot readies a
## node's children before the node, and the node cannot let a child go until it is ready itself.

## What the control asks for: "place" a place at the top right, "follow" to stand over the scene's Target, and "open"
## to open as a menu.
@export_enum("place", "follow", "open") var job := "place"


func _ready() -> void:
	match job:
		"place":
			WasdUi.place(self, "top_right")
		"follow":
			WasdUi.follow(self, get_node(^"../../Target"), Vector3(0, 0.4, 0))
		"open":
			WasdUi.open(self)

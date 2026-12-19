extends Node
## A game's own autoload, as override.cfg makes it one: it places a part of the HUD and sets key hints as the game
## starts, before a node of the first scene is ready. What it places and sets stays when the game loads its scene again.

var early: Control


func _ready() -> void:
	var kit := get_node_or_null(^"/root/WasdUi") as WasdUiKit
	if kit != null:
		early = kit.stat("flag", 1, "bottom_right")
		kit.hints([["Esc", "Pause"]])

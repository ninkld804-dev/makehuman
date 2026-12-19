extends Node
## A game's own autoload that gets ready before WasdUi, as one does that the game had before it installed the add-on:
## override.cfg takes WasdUi out of the autoloads and puts it back after this one. As the game starts, while WasdUi is
## in the tree and not yet ready, it adds a button, sets the look, and reads a setting that the player saved in an
## earlier run.

## Whether WasdUi was ready when this autoload got ready, and what `setting()` read then.
var kit_was_ready := true
var saved: Variant = null
## A button that was in the tree before WasdUi was ready, hidden until the test shows it.
var button := Button.new()


func _init() -> void:
	# The setting as an earlier run saved it, before WasdUi reads the file.
	var config := ConfigFile.new()
	config.load(WasdUiKit.SAVED)
	config.set_value("game", "wasd_smoke_early", true)
	config.save(WasdUiKit.SAVED)


func _ready() -> void:
	button.text = "Early"
	button.visible = false
	add_child(button)
	var kit := get_node_or_null(^"/root/WasdUi") as WasdUiKit
	if kit != null:
		kit_was_ready = kit.is_node_ready()
		kit.look = "fantasy"
		saved = kit.setting("wasd_smoke_early", false)

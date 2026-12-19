extends Node3D
## A scene that takes a sheet and a cape away while check_cloth.gd measures its cloth, as a game does with what the
## player tears down or takes off, and keeps another sheet.


func _ready() -> void:
	await get_tree().create_timer(0.5).timeout
	$Rag.queue_free()
	$Skeleton3D/Cape.queue_free()

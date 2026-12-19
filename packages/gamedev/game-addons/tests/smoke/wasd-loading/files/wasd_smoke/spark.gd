extends MeshInstance3D
## An effect the game spawns later that frees itself once its time is up, which passes while the game is paused too.


func _ready() -> void:
	get_tree().create_timer(0.0).timeout.connect(queue_free)

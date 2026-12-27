extends AnimatableBody3D

@export var travel := Vector3(6, 0, 0)
@export var time := 3.0

func _ready() -> void:
	var tween := create_tween().set_loops().set_process_mode(Tween.TWEEN_PROCESS_PHYSICS)
	tween.tween_property(self, "position", position + travel, time)
	tween.tween_property(self, "position", position, time)

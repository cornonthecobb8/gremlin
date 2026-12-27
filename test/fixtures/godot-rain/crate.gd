extends StaticBody3D
# Three hits and it is gone. It remembers that outside its own variables.

func soften() -> void:
	set_meta("hits", get_meta("hits", 0) + 1)
	if get_meta("hits") == 2: remove_from_group("fresh"); add_to_group("soft")
	if get_meta("hits") < 2: return
	$Shape.set_deferred("disabled", true)
	hide()
	await get_tree().create_timer(0.6).timeout
	queue_free()

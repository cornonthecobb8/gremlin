extends StaticBody3D

var falling := false

func _on_sensor_body_entered(body: Node3D) -> void:
	if falling or not body is Player:
		return
	falling = true
	await get_tree().create_timer(0.8).timeout
	$Shape.disabled = true
	hide()
	await get_tree().create_timer(2.0).timeout
	$Shape.disabled = false
	show()
	falling = false

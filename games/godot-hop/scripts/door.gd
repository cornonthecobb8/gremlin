extends StaticBody3D

func open() -> void:
	$Shape.set_deferred("disabled", true)
	hide()

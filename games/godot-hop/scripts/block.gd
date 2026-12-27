extends StaticBody3D

@export var size := Vector3(4, 1, 4)

func _ready() -> void:
	var box := BoxShape3D.new()
	box.size = size
	$Shape.shape = box
	var mesh := BoxMesh.new()
	mesh.size = size
	$Mesh.mesh = mesh

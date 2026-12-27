extends Area3D

var weight := 5.0
var big := false
var landed := false

func _ready() -> void:
	var shape := CollisionShape3D.new()
	shape.shape = SphereShape3D.new()
	shape.shape.radius = 0.4 if big else 0.2
	add_child(shape)
	body_entered.connect(_on_body_entered)
	get_tree().create_timer(3.0).timeout.connect(_too_old)

func _physics_process(delta: float) -> void:
	position.y -= weight * delta

func _on_body_entered(body: Node3D) -> void:
	if landed: return
	landed = true
	set_physics_process(false)
	if body.is_in_group("fresh"): body.soften()
	elif body.has_method("hurt"): body.velocity.y = 4.0
	var t := create_tween().set_parallel()
	t.tween_property(self, "scale", Vector3.ONE * 0.1, 0.3).set_trans(Tween.TRANS_BACK)
	t.chain().tween_interval(0.1)
	t.chain().tween_callback(queue_free)

func _too_old() -> void:
	if not landed: queue_free()

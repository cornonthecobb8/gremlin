extends Area3D

enum Kind { COIN, KEY, CHECKPOINT, SPIKES, GOAL }
@export var kind := Kind.COIN

func _ready() -> void:
	body_entered.connect(_on_body_entered)

func _on_body_entered(body: Node3D) -> void:
	if not body is Player:
		return
	match kind:
		Kind.COIN:
			Game.score += 1
			queue_free()
		Kind.KEY:
			body.has_key = true
			get_tree().call_group("doors", "open")
			queue_free()
		Kind.CHECKPOINT:
			body.spawn = global_position
		Kind.SPIKES:
			body.hurt()
		Kind.GOAL:
			Game.next_level()

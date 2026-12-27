extends Node3D
# Drops things at random places. None of them exist when the level starts.

var luck := RandomNumberGenerator.new()
var next := 0.3
var count := 0

func _ready() -> void:
	randomize()
	luck.randomize()
	var sway := create_tween().set_loops()
	sway.tween_property(self, "position:x", 1.5, 0.7).set_trans(Tween.TRANS_SINE)
	sway.tween_property(self, "position:x", -1.5, 0.7).set_ease(Tween.EASE_IN)

func _physics_process(delta: float) -> void:
	next -= delta
	if next > 0.0: return
	next = randf_range(0.15, 0.5)
	count += 1
	var drop := preload("res://scripts/drop.gd").new()
	drop.weight = luck.randf_range(4.0, 9.0)
	drop.big = count % 5 == 0
	add_child(drop)
	drop.global_position = global_position + Vector3(luck.randf_range(-1.5, 1.5), 0, randf_range(-1.5, 1.5))

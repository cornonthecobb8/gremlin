extends Node

signal changed

const LEVELS := ["res://scenes/level1.tscn", "res://scenes/level2.tscn", "res://scenes/the_end.tscn"]
var score := 0:
	set(v):
		score = v
		changed.emit()
var lives := 3:
	set(v):
		lives = v
		changed.emit()
var level := 0

func next_level() -> void:
	level = LEVELS.find(get_tree().current_scene.scene_file_path) + 1
	get_tree().change_scene_to_file.call_deferred(LEVELS[level])

func out_of_lives() -> void:
	lives = 3
	score = 0
	get_tree().reload_current_scene.call_deferred()

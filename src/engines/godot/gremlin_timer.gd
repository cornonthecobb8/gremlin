# Added to Gremlin's private copy of the project, never to the real one.
# Stands in for the timers of get_tree().create_timer(), for the same reason as gremlin_tween.gd.
class_name GremlinTimer

signal timeout

static var all: Array = []

var time_left := 0.0
var always := true
var physics := false

static func beat(delta: float, in_physics: bool) -> void:
	var ended := false
	for i in all.size():
		var t: GremlinTimer = all[i]
		if t.physics != in_physics or t.time_left <= 0 or (GremlinTween.tree.paused and not t.always): continue
		t.time_left -= delta
		if t.time_left <= 0:
			t.time_left = 0.0
			ended = true
			t.timeout.emit()
	if ended: all = all.filter(func(t): return t.time_left > 0)

# Added to Gremlin's private copy of the project, never to the real one.
# Stands in for Tween. It does the same, step by step, but everything about it is plain data that can be
# written down and put back, so Gremlin can return to a moment in the middle of an animation.
class_name GremlinTween

signal finished
signal loop_finished(loop_count: int)
signal step_finished(idx: int)

static var all: Array = [] # every animation that is running, in the order they were made
static var tree: SceneTree
static var hearts := []

var steps: Array = []
var node: Node = null
var bound := false
var physics := false
var pause_mode := 0
var speed := 1.0
var trans := 0
var easing := 2
var loops := 1
var beside := false       # does the next part start together with the last one?
var beside_all := false
var running := true
var started := false
var dead := false
var at := 0
var done := 0
var total := 0.0

class Part:
	signal finished
	var kind := 0 # see the names below
	var target = null
	var prop: NodePath
	var fn: Callable
	var curve: Callable
	var to = null
	var first = null
	var last = null
	var gap = null
	var time := 0.0
	var delay := 0.0
	var trans := 0
	var easing := 2
	var goes_on := true
	var late := false
	var relative := false
	var spent := 0.0
	var over := false
	var rest := 0.0

	func from(v) -> Part:
		first = fit(v, first)
		goes_on = false
		return self
	func from_current() -> Part: goes_on = false; return self
	func as_relative() -> Part: relative = true; return self
	func set_trans(v: int) -> Part: trans = v; return self
	func set_ease(v: int) -> Part: easing = v; return self
	func set_delay(v: float) -> Part: delay = v; return self
	func set_custom_interpolator(v: Callable) -> Part: curve = v; return self

	static func fit(v, like):
		if like is float and v is int: return float(v)
		if like is int and v is float: return int(v)
		return v
	static func between(a, b): return a.inverse() * b if a is Quaternion or a is Basis or a is Transform2D or a is Transform3D else b - a

	func start() -> void:
		spent = 0.0
		over = false
		if kind == TWEEN: target.stop(); target.play(); return
		if kind != PROPERTY: return
		if not GremlinTimers.valid(target): return
		if goes_on:
			if is_zero_approx(delay): first = target.get_indexed(prop)
			else: late = true
		if relative: last = first + to
		gap = between(first, last)

	func finish() -> void:
		over = true
		finished.emit()

	# True while there is more to do. `rest` is the time that is left for the next part.
	func step(delta: float) -> bool:
		rest = delta
		if over: return false
		if kind == PROPERTY and not GremlinTimers.valid(target): finish(); return false
		spent += delta
		match kind:
			INTERVAL:
				if spent < time: rest = 0.0; return true
				rest = spent - time
				finish()
				return false
			CALLBACK:
				if spent < delay: rest = 0.0; return true
				rest = spent - delay
				if fn.is_valid(): fn.call()
				finish()
				return false
			TWEEN:
				if spent < delay: rest = 0.0; return true
				if target.step(delta): rest = 0.0; return true
				rest = 0.0
				finish()
				return false
		if spent < delay: rest = 0.0; return true
		if late and not is_zero_approx(delay):
			first = target.get_indexed(prop)
			gap = between(first, last)
			late = false
		var now := minf(spent - delay, time)
		if now < time:
			if curve.is_valid(): give(lerp(first, last, curve.call(now / time)))
			else: give(Tween.interpolate_value(first, gap, now, time, trans, easing))
			rest = 0.0
			return true
		give(last)
		rest = spent - delay - time
		finish()
		return false

	func give(v) -> void:
		if kind == PROPERTY: target.set_indexed(prop, v)
		elif fn.is_valid(): fn.call(v)

enum { PROPERTY, INTERVAL, CALLBACK, METHOD, TWEEN }

# ---------------------------------------------------------------- what scripts call

func add(kind: int) -> Part:
	var p := Part.new()
	p.kind = kind
	p.trans = trans
	p.easing = easing
	if steps.is_empty() or not beside: steps.append([p])
	else: steps[-1].append(p)
	beside = beside_all
	return p

func tween_property(object: Object, property, final_val, duration: float) -> Part:
	var path := NodePath(String(property)).get_as_property_path()
	var p := add(PROPERTY)
	p.target = object
	p.prop = path
	p.time = duration
	p.first = object.get_indexed(path)
	p.to = Part.fit(final_val, p.first)
	p.last = p.to
	return p

func tween_interval(time: float) -> Part:
	var p := add(INTERVAL)
	p.time = time
	return p

func tween_callback(callback: Callable) -> Part:
	var p := add(CALLBACK)
	p.fn = callback
	return p

func tween_method(method: Callable, from, to, duration: float) -> Part:
	var p := add(METHOD)
	p.fn = method
	p.first = Part.fit(from, to)
	p.last = Part.fit(to, p.first)
	p.gap = Part.between(p.first, p.last)
	p.time = duration
	return p

func tween_subtween(sub: GremlinTween) -> Part:
	all.erase(sub)
	var p := add(TWEEN)
	p.target = sub
	return p

func set_parallel(v := true) -> GremlinTween: beside_all = v; beside = v; return self
func parallel() -> GremlinTween: beside = true; return self
func chain() -> GremlinTween: beside = false; return self
func set_trans(v: int) -> GremlinTween: trans = v; return self
func set_ease(v: int) -> GremlinTween: easing = v; return self
func set_loops(v := 0) -> GremlinTween: loops = v; return self
func get_loops_left() -> int: return -1 if loops <= 0 else loops - done
func set_speed_scale(v: float) -> GremlinTween: speed = v; return self
func set_ignore_time_scale(_v := true) -> GremlinTween: return self
func set_process_mode(v: int) -> GremlinTween: physics = v == Tween.TWEEN_PROCESS_PHYSICS; return self
func set_pause_mode(v: int) -> GremlinTween: pause_mode = v; return self
func bind_node(n: Node) -> GremlinTween: node = n; bound = true; return self
func get_total_elapsed_time() -> float: return total
func is_running() -> bool: return running and not dead
func is_valid() -> bool: return not dead
func has_tweeners() -> bool: return not steps.is_empty()
func pause() -> void: running = false
func play() -> void: running = true
func stop() -> void: started = false; running = false; total = 0.0
func kill() -> void: running = false; dead = true
func custom_step(delta: float) -> bool:
	var was := running
	running = true
	var more := step(delta)
	running = running and was
	return more

func step(delta: float) -> bool:
	if dead: return false
	if bound:
		if not GremlinTimers.valid(node): return false
		if not node.is_inside_tree(): return true
	if not running: return true
	if not started:
		if steps.is_empty(): return false
		at = 0
		done = 0
		total = 0.0
		begin()
		started = true
	var left := delta * speed
	total += left
	var idle := 0
	while left > 0.0 and running:
		var least := left
		var active := false
		for p in steps[at]:
			active = p.step(left) or active
			least = minf(least, p.rest)
			if dead: return false
		left = least
		if active: continue
		step_finished.emit(at)
		at += 1
		if at < steps.size(): begin(); continue
		done += 1
		if done == loops:
			running = false
			dead = true
			finished.emit()
			break
		loop_finished.emit(done)
		at = 0
		begin()
		idle += 1
		if idle > 1000: dead = true # a loop that takes no time
	return true

func begin() -> void:
	for p in steps[at]: p.start()

# ---------------------------------------------------------------- once per frame

static func watch(t: SceneTree) -> void:
	if tree == t and hearts.all(func(h): return h.is_valid()): return
	tree = t
	for h in hearts: if h.is_valid(): h.kill()
	hearts = []
	for mode in [Tween.TWEEN_PROCESS_PHYSICS, Tween.TWEEN_PROCESS_IDLE]:
		# One real animation that never ends calls the others at the moment when they would have moved.
		var h := t.create_tween().set_process_mode(mode).set_pause_mode(Tween.TWEEN_PAUSE_PROCESS)
		h.tween_method(GremlinTween.beat.bind(mode == Tween.TWEEN_PROCESS_PHYSICS), 0.0, 1.0, 1e9)
		hearts.append(h)

static func beat(_v: float, in_physics: bool) -> void:
	var delta := tree.root.get_physics_process_delta_time() if in_physics else tree.root.get_process_delta_time()
	GremlinTimer.beat(delta, in_physics)
	var ended := false
	for i in all.size(): # those that are made meanwhile start next time
		var t: GremlinTween = all[i]
		if t.physics != in_physics or not t.may_move(): continue
		if not t.step(delta): t.dead = true
		if t.dead: ended = true
	if ended: all = all.filter(func(t): return not t.dead)

func may_move() -> bool:
	if bound and pause_mode == 0 and GremlinTimers.valid(node): return node.is_inside_tree() and node.can_process()
	return not tree.paused or pause_mode == Tween.TWEEN_PAUSE_PROCESS

# ---------------------------------------------------------------- written down and put back

func note(pack: Callable) -> Array:
	var parts := []
	for s in steps: for p in s: parts.append([p.spent, p.over, p.first, p.last, p.gap, p.late, p.target.note(pack) if p.kind == TWEEN else pack.call(p.target) if is_instance_valid(p.target) and p.target is Node else null, pack.call(p.fn) if p.kind == CALLBACK or p.kind == METHOD else null])
	return [running, started, dead, at, done, total, speed, pack.call(node) if bound else null, steps.duplicate(), parts]

func put(s: Array, unpack: Callable) -> void:
	running = s[0]; started = s[1]; dead = s[2]; at = s[3]; done = s[4]; total = s[5]; speed = s[6]
	if bound: node = unpack.call(s[7])
	steps = s[8].duplicate()
	var i := 0
	for step in steps: for p in step:
		var q: Array = s[9][i]
		p.spent = q[0]; p.over = q[1]; p.first = q[2]; p.last = q[3]; p.gap = q[4]; p.late = q[5]
		if p.kind == TWEEN: p.target.put(q[6], unpack)
		elif q[6] != null: p.target = unpack.call(q[6])
		if q[7] != null: p.fn = unpack.call(q[7])
		i += 1

# Does anything here still point into a level that is gone?
func broken() -> bool:
	if bound and not is_instance_valid(node): return true
	for step in steps: for p in step:
		if (p.kind == CALLBACK or p.kind == METHOD) and not p.over and not p.fn.is_valid(): return true
		if p.kind == TWEEN and p.target.broken(): return true
	return false

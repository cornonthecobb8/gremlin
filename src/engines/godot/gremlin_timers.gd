# Added to Gremlin's private copy of the project, never to the real one.
# Makes the timers and animations that can be saved (see gremlin_tween.gd), and keeps nodes that the
# game removes on a shelf, so that they can be put back without loading the level again.
class_name GremlinTimers

static func make(tree: SceneTree, time: float, process_always := true, process_in_physics := false, _ignore_time_scale := false) -> GremlinTimer:
	GremlinTween.watch(tree)
	var t := GremlinTimer.new()
	t.time_left = maxf(time, 0.000001)
	t.always = process_always
	t.physics = process_in_physics
	GremlinTimer.all.append(t)
	return t

static func cancel() -> void: # nothing is running any more
	GremlinTimer.all = []
	GremlinTween.all = []

static func tween(x) -> GremlinTween: # stands in for x.create_tween()
	GremlinTween.watch(x.get_tree() if x is Node else x)
	var t := GremlinTween.new()
	if x is Node: t.bind_node(x)
	GremlinTween.all.append(t)
	return t

# Every game that is tested gets the same random numbers every time, but not every thing in it the same as the others.
static var beginning := true # is the level still being loaded?
static var made := 0
static func rng() -> RandomNumberGenerator:
	var r := RandomNumberGenerator.new()
	if beginning: made += 1
	r.seed = hash(made) if beginning else 1
	return r

# A real deleted node takes its animations with it. One on the shelf has to be helped with that.
static func stop_tweens(n: Node) -> void:
	for t in GremlinTween.all: if t.bound and is_instance_valid(t.node) and (t.node == n or n.is_ancestor_of(t.node)): t.dead = true

# ---------------------------------------------------------------- the shelf

static var keep := {}    # instance id of every node that may go on the shelf
static var shelf := {}   # instance id -> [node, parent, [[node, owner], ...], how many nodes]
static var leaving := {} # instance id -> the ghost that is about to take it away, or null once it is gone
static var missing := 0
static var guests := {}  # instance ids of nodes made while playing that Gremlin wants to keep (see newcomers in bridge.gd)

class Ghost extends Node: # leaves at the exact moment the real node would have been deleted
	var target: Node
	func _notification(what: int) -> void:
		if what == NOTIFICATION_PREDELETE and is_instance_valid(target): GremlinTimers.take(target)

static func gone(n: Node) -> void: # stands in for n.queue_free()
	var id := n.get_instance_id()
	if leaving.has(id): return
	if not (keep.has(id) or guests.has(id)) or not n.is_inside_tree(): n.queue_free(); return
	var g := Ghost.new()
	g.target = n
	leaving[id] = g
	g.queue_free()

static func is_leaving(n: Node) -> bool: # stands in for n.is_queued_for_deletion()
	return n.is_queued_for_deletion() or leaving.has(n.get_instance_id())

static func valid(x) -> bool: # stands in for is_instance_valid(x)
	if not is_instance_valid(x): return false
	if (shelf.is_empty() and guests.is_empty()) or not x is Node: return true
	var n: Node = x
	while n:
		if shelf.has(n.get_instance_id()): return false
		if guests.has(n.get_instance_id()) and n.get_parent() == null: return false
		n = n.get_parent()
	return true

# The level is about to go. What Gremlin still needs should not go with it.
static func put_away() -> void:
	for id in guests:
		var n = instance_from_id(id)
		if n and n.get_parent(): n.get_parent().remove_child(n)

static func moving_on(tree: SceneTree) -> SceneTree: # stands in for the tree when a script changes the scene
	if not guests.is_empty(): GremlinTimers.put_away.call_deferred()
	return tree

static func family(n: Node, out: Array) -> Array:
	out.append([n, n.owner])
	for c in n.get_children(): family(c, out)
	return out

static func take(n: Node) -> void:
	var id := n.get_instance_id()
	var parent := n.get_parent()
	if parent == null or shelf.has(id): return
	if guests.has(id): stop_tweens(n); parent.remove_child(n); leaving.erase(id); return
	if not keep.has(id): n.free(); return
	leaving[id] = null
	stop_tweens(n)
	var all := family(n, [])
	shelf[id] = [n, parent, all]
	missing += all.size()
	parent.remove_child(n)

static func back(n: Node, order: Dictionary) -> void:
	var id := n.get_instance_id()
	if leaving.get(id): leaving[id].target = null # it was about to go
	leaving.erase(id)
	if not shelf.has(id): return
	var was: Array = shelf[id]
	shelf.erase(id)
	missing -= was[2].size()
	was[1].add_child(n)
	for o in was[2]: if is_instance_valid(o[0]) and is_instance_valid(o[1]) and o[0].owner != o[1]: o[0].owner = o[1]
	var at := 0
	for c in was[1].get_children(): if c != n and order.get(c.get_instance_id(), 1 << 40) < order[id]: at += 1
	was[1].move_child(n, at)

static func forget() -> void: # the level is gone, so the shelf can be emptied
	for id in shelf: if is_instance_valid(shelf[id][0]): shelf[id][0].free()
	shelf = {}
	leaving = {}
	beginning = true
	made = 0
	missing = 0

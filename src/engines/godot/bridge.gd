# Lets Gremlin play a Godot game from outside. The game itself is not changed:
#   godot --headless --path <project> --fixed-fps 60 --script bridge.gd -- <port> <setup as JSON>
# It loads the level, presses buttons, reports where the player is, and can put the
# whole scene back to an earlier moment.
extends SceneTree

const STILL := ["Label", "Label3D", "RichTextLabel"]
var tcp := StreamPeerTCP.new()
var setup := {}
var is2d := false
var is_round := false
var unit := 1.0          # game units per meter
var ready_to_play := false

var level_path := ""
var packed: PackedScene
var scene: Node
var player: Node
var foot := Vector3.ZERO # from the player's origin to the middle of the feet
var size := Vector3.ONE
var goal: Node
var things := []         # [{ id, path, use }]
var thing_nodes := []
var boxes := []          # [{ id, key, ... }]
var marks := []          # hazards and checkpoints: [{ id, use, kind, path, moving, x, y, z, w, h, d }]
var mark_nodes := []
var most_health = null   # the full amount, if the game says what it is
var box_of := {}         # collider + shape -> box id
var shape_nodes := {}    # box id -> node that must stay enabled
var spans := {}          # tile layer instance -> { Vector2i: box id }
var exprs := {}
var snaps := []
var plan := {}           # where the player, goal and shapes are, so they are only searched for once
var autoload_base := {}
var props_cache := {}
var held := []
var log_catcher
var probe
var timers
var loose := []

var job = null
var queue := []
var results := []
var step_i := 0
var phase := ""
var settling := 0
var restarts := 0
var trace := []
var saved := {}
var last_pos := Vector3.ZERO
var last_hp := 0.0

class Catcher extends Logger:
	var errors := []
	var others := []
	var tick := 0
	var own := 0
	var lock := Mutex.new()
	func _log_error(function: String, file: String, line: int, code: String, rationale: String, _e: bool, type: int, traces: Array[ScriptBacktrace]) -> void:
		if type != Logger.ERROR_TYPE_SCRIPT: # something the engine complains about, such as a file that is not there
			if type == Logger.ERROR_TYPE_ERROR:
				lock.lock()
				if others.size() < 20: others.append([rationale if rationale != "" else code, "", tick])
				lock.unlock()
			return
		var text := rationale if rationale != "" else code
		if "after await" in text: return
		if file.ends_with("bridge.gd") or file.ends_with("probe.gd"): # a mistake in Gremlin, not in the game
			if own < 5: print("GREMLIN BUG: %s (line %d)" % [text, line])
			own += 1
			return
		lock.lock()
		if errors.size() < 50: errors.append([text, "%s:%d in %s()" % [file.trim_prefix("res://"), line, function], tick])
		lock.unlock()
	func take() -> Array:
		lock.lock()
		var e := errors
		errors = []
		lock.unlock()
		return e

func _initialize() -> void:
	log_catcher = Catcher.new()
	OS.add_logger(log_catcher)
	var kit = load(str(get_script().resource_path).get_base_dir().path_join("probe.gd"))
	if kit == null or not kit.can_instantiate(): print("GREMLIN BUG: probe.gd has a mistake in it"); quit(1); return
	probe = kit.new(self)
	tree_changed.connect(func(): things_old = true; shapes_old = true)
	var args := OS.get_cmdline_user_args()
	setup = JSON.parse_string(FileAccess.get_file_as_string(args[1]))
	if setup.get("ticks"): Engine.physics_ticks_per_second = int(setup.ticks)
	if setup.has("draw"): RenderingServer.frame_pre_draw.connect(probe.before); RenderingServer.frame_post_draw.connect(probe.drawn)
	tcp.connect_to_host("127.0.0.1", int(args[0]))
	while tcp.get_status() == StreamPeerTCP.STATUS_CONNECTING:
		tcp.poll()
		OS.delay_msec(1)
	tcp.set_no_delay(true)

# ---------------------------------------------------------------- the connection

func say(what: Dictionary) -> void:
	var data := (JSON.stringify(what) + "\n").to_utf8_buffer()
	tcp.put_data(data)

var inbox := PackedByteArray()
func listen() -> Dictionary:
	var idle := 0
	while true:
		var at := inbox.find(10)
		if at >= 0:
			var line := inbox.slice(0, at).get_string_from_utf8()
			inbox = inbox.slice(at + 1)
			return JSON.parse_string(line)
		tcp.poll()
		if tcp.get_status() != StreamPeerTCP.STATUS_CONNECTED: return { "do": "quit" }
		var n := tcp.get_available_bytes()
		if n > 0:
			inbox.append_array(tcp.get_data(n)[1])
			idle = 0
		else:
			idle += 1
			if idle > 200: OS.delay_usec(50)
	return {}

# ---------------------------------------------------------------- loading a level

func load_level() -> void:
	for t in tweens_now(): t.kill() # or the old level's animations stay in the list for a while
	timers.put_away()
	timers.cancel()
	timers.forget()
	level_no += 1
	age = 0
	for a in autoloads(): for n in walk(a, []):
		var was: Dictionary = autoload_base.get(str(root.get_path_to(n)), {})
		for p in was: if not (was[p] is Array and was[p] == KEEP): n.set(p, unpack(was[p]))
	if is_instance_valid(current_scene): current_scene.free()
	for c in root.get_children(): # leftovers the game put straight under the root
		if not autoload_base.has(str(c.name)): c.free()
	paused = false
	Engine.time_scale = 1.0
	new_world(false)
	scene = packed.instantiate()
	seed(1)
	root.add_child(scene)
	current_scene = scene
	timers.beginning = false
	level_tweens = tweens_now()
	nodes_current = false

func autoloads() -> Array:
	return root.get_children().filter(func(c): return c != current_scene and ProjectSettings.has_setting("autoload/" + c.name))

func walk(n: Node, out: Array) -> Array:
	if n.is_queued_for_deletion(): return out # as good as gone
	out.append(n)
	for c in n.get_children(): walk(c, out)
	return out

func find_player(all: Array) -> Node:
	if setup.get("player"):
		var n := (current_scene if current_scene else scene).get_node_or_null(NodePath(setup.player))
		if n == null: n = get_first_node_in_group(setup.player)
		return n
	# What Gremlin found out by pressing buttons (learn.js).
	var known: Dictionary = setup.get("learned", {})
	if known.get("player"):
		var here: Node = current_scene if current_scene else scene
		var n := here.get_node_or_null(NodePath(known.player))
		if n != null: return n
		for q in all: if q.get_script() != null and q.get_script().resource_path.get_file().get_basename() == known.get("playerScript", "?"): return q
	var best: Node = null
	var top := -1
	for n in all:
		if not (n is CharacterBody3D or n is CharacterBody2D or n is RigidBody3D or n is RigidBody2D): continue
		var v := 0
		if n.is_in_group("player") or n.is_in_group("players") or n.is_in_group("Player"): v += 8
		if "player" in n.name.to_lower(): v += 4
		if n.get_script() and "Input" in n.get_script().source_code: v += 4
		for c in n.find_children("*", "", true, false): if c is Camera2D or c is Camera3D: v += 2
		if v == 0 and n.get_script() == null: continue
		if v > top: best = n; top = v
	return best

# What touching it did, if that was tried: "goal", "key", "score", "latch", "enemy", "checkpoint", "spring", "hazard" or "none".
func role(n: Node) -> String:
	return setup.get("learned", {}).get("roles", {}).get(str(scene.get_path_to(n)) if scene.is_ancestor_of(n) else "", "")

func named(n: Node, words: Array) -> bool:
	var names := [n.name.to_lower()]
	for g in n.get_groups(): names.append(str(g).to_lower())
	if n.get_script(): names.append(n.get_script().resource_path.get_file().get_basename().to_lower())
	for s in names:
		for w in words: if w in s: return true
	return false

func pos3(n: Node) -> Vector3:
	if is2d: return Vector3(n.global_position.x, -n.global_position.y, 0) / unit
	return n.global_position / unit

func shape_rect(cs: Node) -> AABB: # in world meters
	if is2d:
		var r: Rect2
		if cs is CollisionPolygon2D:
			if cs.polygon.is_empty(): return AABB()
			r = Rect2(cs.polygon[0], Vector2.ZERO)
			for p in cs.polygon: r = r.expand(p)
		elif cs.shape == null: return AABB()
		else: r = cs.shape.get_rect()
		r = cs.global_transform * r
		return AABB(Vector3(r.position.x, -r.end.y, -0.5 * unit) / unit, Vector3(r.size.x, r.size.y, unit) / unit)
	if cs is CollisionPolygon3D or cs.shape == null: return AABB()
	var a: AABB = cs.global_transform * cs.shape.get_debug_mesh().get_aabb()
	return AABB(a.position / unit, a.size / unit)

func kind_of(b: Node) -> String:
	for w in ["lava", "spike", "bounce", "door", "wall"]: if named(b, [w]): return w
	if named(b, ["gate"]): return "door"
	if named(b, ["trampoline", "spring", "jumppad", "launchpad"]): return "bounce"
	if named(b, ["crumbl", "collaps", "falling", "breakable"]): return "crumble"
	return "mover" if b is AnimatableBody2D or b is AnimatableBody3D else "ground"

func is_square(cs: Node) -> bool:
	if is2d: return cs is CollisionShape2D and cs.shape is RectangleShape2D and absf(sin(2.0 * cs.global_rotation)) < 0.01 and not cs.one_way_collision
	if not (cs is CollisionShape3D and cs.shape is BoxShape3D): return false
	var b: Basis = cs.global_transform.basis.orthonormalized()
	for v in [b.x, b.y, b.z]: if maxf(absf(v.x), maxf(absf(v.y), absf(v.z))) < 0.9999: return false
	return true

func add_box(key: String, a: AABB, kind: String, exact: bool, moving: bool) -> int:
	boxes.append({ "id": boxes.size() + 1, "key": key, "kind": kind, "exact": exact, "moving": moving, "solid": true, "x": a.position.x, "y": a.position.y, "z": a.position.z, "w": a.size.x, "h": a.size.y, "d": a.size.z })
	return boxes.size()

# Find the player, the solid things and the things to collect in a freshly loaded scene.
func survey() -> String:
	if not plan.is_empty(): return resurvey()
	var all := walk(scene, [])
	player = find_player(all)
	if player == null: return "Gremlin could not find the player. Set \"player\" to its node path or group."
	is2d = player is Node2D
	var body := AABB()
	for c in player.get_children():
		if (c is CollisionShape2D or c is CollisionShape3D) and not c.disabled:
			unit = 1.0
			var a := shape_rect(c)
			if a.size.y > body.size.y:
				body = a
				is_round = not (c.shape is BoxShape3D or c.shape is RectangleShape2D)
	if body.size.y <= 0: return "The player has no collision shape."
	unit = float(setup.get("unitsPerMeter", 0))
	if unit <= 0: unit = body.size.y / 1.5 if is2d or body.size.y > 4 or body.size.y < 0.5 else 1.0
	body = AABB(body.position / unit, body.size / unit)
	size = body.size
	foot = Vector3(body.get_center().x, body.position.y, body.get_center().z) - pos3(player)
	if is2d: foot.z = 0

	var first := true
	var shapes := []
	var id := 0
	for n in all:
		if n is CollisionShape2D or n is CollisionShape3D or n is CollisionPolygon2D or n is CollisionPolygon3D:
			var b: Node = n.get_parent()
			if b == player or player.is_ancestor_of(n) or not (b is StaticBody2D or b is StaticBody3D): continue
			id += 1
			if first:
				add_box(str(scene.get_path_to(n)), shape_rect(n), kind_of(b), is_square(n), b is AnimatableBody2D or b is AnimatableBody3D)
				if not is2d: boxes[-1].opaque = opaque(b)
			shapes.append([scene.get_path_to(n), id, "/" + n.name])
		elif n is TileMapLayer and n.collision_enabled: id = tile_boxes(n, id, first)
		elif n is GridMap: id = grid_boxes(n, id, first)
		elif n is CSGShape3D and n.use_collision and n.is_root_shape():
			id += 1
			if first:
				var a: AABB = n.global_transform * n.get_aabb()
				add_box(str(scene.get_path_to(n)), AABB(a.position / unit, a.size / unit), "ground", n is CSGBox3D and n.get_child_count() == 0, false)
				boxes[-1].opaque = opaque(n)
			shapes.append([scene.get_path_to(n), id, ""])
	goal = null
	if setup.get("goal"): goal = scene.get_node_or_null(NodePath(setup.goal))
	var list := []
	for n in all:
		if n == player or player.is_ancestor_of(n) or not (n is Area2D or n is Area3D): continue
		var tried := role(n)
		if tried != "":
			if tried == "goal" and goal == null: goal = n
			elif tried in ["key", "score"]: list.append([n, tried])
			continue
		# One script is often shared by every kind of trigger, so the node's own name comes first.
		if goal == null and named(n, ["goal", "finish", "exit", "flag", "portal", "levelend", "level_end"]) and not named(n, ["check"]): goal = n
		elif named(n, ["check", "spike", "lava", "hazard", "trap", "saw", "enemy", "sensor", "trigger", "kill", "death", "hurt", "hit", "ladder", "water", "bounce", "spring"]): continue
		elif named(n, ["key"]): list.append([n, "key"])
		elif named(n, ["coin", "gem", "star", "collect", "pickup", "crystal", "fruit", "orb", "ring", "apple", "cherry", "token"]) or common(n, all): list.append([n, "score"])
	for t in list:
		things.append({ "id": things.size() + 1, "path": str(scene.get_path_to(t[0])), "use": t[1], "kind": str(t[0].name).rstrip("0123456789").to_snake_case().trim_suffix("_") })
		var taken = setup.get("learned", {}).get("taken", {}).get(things[-1].path) # it stays, but a value of its script says that it was taken
		if taken != null: things[-1].latch = taken
	# Bells, levers and the like. With very many of them, they are more likely to be something else.
	var latches: Dictionary = setup.get("latches", {})
	var latched := all.filter(func(n): return n != goal and n != player and not player.is_ancestor_of(n) and (n is Area2D or n is Area3D) and n.get_script() != null and latches.has(n.get_script().resource_path) and not list.any(func(t): return t[0] == n) and not named(n, ["check"]))
	if latched.size() <= 6:
		for n in latched: things.append({ "id": things.size() + 1, "path": str(scene.get_path_to(n)), "use": "latch", "kind": str(n.name).rstrip("0123456789").to_snake_case().trim_suffix("_"), "latch": latches[n.get_script().resource_path] })
	# Beating enemies often opens something, so keep track of them too.
	for n in all:
		if n == player or n == goal or player.is_ancestor_of(n) or list.any(func(t): return t[0] == n) or latched.has(n): continue
		if not (n is Area2D or n is Area3D or n is CharacterBody2D or n is CharacterBody3D or n is RigidBody2D or n is RigidBody3D) or n.get_script() == null: continue
		if role(n) not in ["", "hazard", "enemy"]: continue
		if role(n) == "enemy" or named(n, ["enemy", "enemies", "guard", "slime", "goblin", "monster", "ghost", "zombie", "skeleton", "boss"]) or ["die", "_die", "take_damage", "hurt", "kill", "defeat", "stomp", "stomped"].any(func(m): return n.has_method(m)):
			things.append({ "id": things.size() + 1, "path": str(scene.get_path_to(n)), "use": "enemy", "kind": "enemy" })
	for n in all:
		if n == player or n == goal or player.is_ancestor_of(n) or not (n is Area2D or n is Area3D): continue
		var use := "checkpoint" if named(n, ["check", "savepoint", "save_point"]) else "spring" if named(n, SPRINGS) else "hazard" if named(n, HAZARDS) and not named(n, ["sensor", "trigger", "detect"]) else ""
		var tried := role(n)
		if tried != "": use = "hazard" if tried == "enemy" else tried if tried in ["checkpoint", "spring", "hazard"] else ""
		if use == "": continue
		for c in n.get_children():
			if not (c is CollisionShape2D or c is CollisionShape3D) or c.disabled and use != "hazard": continue
			var a := shape_rect(c)
			if a.size.x <= 0 or a.size.y <= 0 or maxf(a.size.x, a.size.y) > 500: continue
			marks.append({ "id": marks.size() + 1, "use": use, "kind": (hazard_kind(n) if use == "hazard" else use), "path": str(scene.get_path_to(c)), "moving": false, "x": a.position.x, "y": a.position.y, "z": a.position.z, "w": a.size.x, "h": a.size.y, "d": a.size.z })
			break
	var layers := []
	for i in spans: layers.append([scene.get_path_to(instance_from_id(i)), spans[i]])
	plan = { "player": scene.get_path_to(player), "goal": scene.get_path_to(goal) if goal else NodePath(), "shapes": shapes, "layers": layers }
	return resurvey()

# Several things with a script that lets the player pick them up, whatever they are called.
func common(n: Node, all: Array) -> bool:
	var s = n.get_script()
	return s != null and s.resource_path in setup.get("pickups", []) and not ["heart", "health", "heal", "life", "potion", "med", "food", "power", "shield"].any(func(w): return w in n.name.to_lower()) and all.filter(func(o): return o.get_script() == s).size() > 2

const HAZARDS := ["spike", "lava", "hazard", "trap", "saw", "enemy", "enemies", "kill", "death", "hurt", "hit", "thorn", "fire", "acid", "laser", "blade", "slime", "walker", "damage", "spinner", "roller", "crusher", "stomper", "boulder", "bullet", "cannonball", "flame", "electric"]
const SPRINGS := ["spring", "bounc", "trampoline", "jumppad", "jump_pad", "launchpad", "launch_pad"]

# Can you see through this? Only sure if everything that is drawn for it is solid.
func opaque(b: Node) -> bool:
	var drawn: Array = b.find_children("*", "GeometryInstance3D", true, false)
	if b is GeometryInstance3D: drawn.append(b)
	if b.get_parent() is MeshInstance3D: drawn.append(b.get_parent())
	# In imported models, the picture often stands next to the solid part instead of around it.
	if drawn.is_empty() and b.get_parent() != null: for s in b.get_parent().get_children(): if s is MeshInstance3D and str(b.name).begins_with(str(s.name)): drawn.append(s)
	drawn = drawn.filter(func(m): return m.is_visible_in_tree() and not m is Label3D and not m is SpriteBase3D and not m is GPUParticles3D and not m is CPUParticles3D)
	for m in drawn:
		if m.transparency > 0.05: return false
		var skins: Array = [m.material_override]
		if m is MeshInstance3D and m.mesh: for i in m.mesh.get_surface_count(): skins.append(m.get_active_material(i))
		for s in skins: if s is ShaderMaterial or (s is BaseMaterial3D and s.transparency != BaseMaterial3D.TRANSPARENCY_DISABLED): return false
	return not drawn.is_empty()

func hazard_kind(n: Node) -> String: # a hitbox is usually part of something with a better name
	for w in HAZARDS.slice(0, 5) + HAZARDS.slice(11): if w in n.name.to_lower(): return w
	var p := n.get_parent()
	if not ["area", "box", "body", "shape", "zone"].any(func(w): return w in n.name.to_lower()): p = scene # that is its own name
	return str(n.name if p == scene or not named(p, HAZARDS) else p.name).rstrip("0123456789").to_snake_case()

var nodes_current := false # do `nodes` belong to the level that is loaded now?

func resurvey() -> String:
	player = scene.get_node_or_null(plan.player)
	if player == null: return "The player disappeared when the level was loaded again."
	goal = scene.get_node_or_null(plan.goal) if not plan.goal.is_empty() else null
	things_old = true
	shapes_old = true
	box_of.clear(); shape_nodes.clear(); spans.clear(); thing_nodes.clear()
	mark_nodes = marks.map(func(m): return scene.get_node_or_null(NodePath(m.path)))
	for s in plan.shapes:
		var n := scene.get_node_or_null(s[0])
		if n == null: continue
		if s[2] == "": box_of[n.get_instance_id()] = s[1]
		else:
			box_of[n.get_instance_id()] = s[1]
			shape_nodes[s[1]] = n
	for l in plan.layers:
		var n := scene.get_node_or_null(l[0])
		if n: spans[n.get_instance_id()] = l[1]
	for t in things: thing_nodes.append(scene.get_node_or_null(NodePath(t.path)))
	for k in ["won", "lost", "health", "score", "progress", "lives"]:
		var wrong := make_expr(k)
		if wrong != "": return wrong
	last_pos = feet()
	last_hp = value("health", 1.0)
	if not paths.is_empty(): bind_nodes()
	find_homes()
	nodes_current = true
	return ""

# Rows of touching tiles become one platform each.
func tile_boxes(layer: TileMapLayer, id: int, first: bool) -> int:
	var solid := {} # cell -> is it a plain full block? (not a slope, a half tile or a one-way ledge)
	for c in layer.get_used_cells():
		var d := layer.get_cell_tile_data(c)
		if d == null: continue
		for l in layer.tile_set.get_physics_layers_count(): if d.get_collision_polygons_count(l) > 0: solid[c] = solid.get(c, false) or full_block(d, l, layer.tile_set.tile_size)
	var cells := solid.keys()
	cells.sort_custom(func(a, b): return a.y < b.y if a.y != b.y else a.x < b.x)
	var map := {}
	var from: Vector2i
	var half := Vector2(layer.tile_set.tile_size) / 2
	for i in cells.size():
		var c: Vector2i = cells[i]
		# A stretch also ends where its top becomes covered, so floors and wall insides stay apart.
		var fresh: bool = i == 0 or cells[i - 1] != c - Vector2i(1, 0) or solid.has(c - Vector2i(0, 1)) != solid.has(cells[i - 1] - Vector2i(0, 1)) or solid[c] != solid[cells[i - 1]]
		if fresh: from = c; id += 1
		map[c] = id
		if first:
			var a := layer.to_global(layer.map_to_local(from) - half)
			var b := layer.to_global(layer.map_to_local(c) + half)
			var box := AABB(Vector3(a.x, -b.y, -0.5 * unit) / unit, Vector3(b.x - a.x, b.y - a.y, unit) / unit)
			if fresh: add_box("%s@%s" % [scene.get_path_to(layer), c], box, "ground", solid[c], false)
			else: boxes[-1].w = box.size.x
	spans[layer.get_instance_id()] = map
	return id

func full_block(d: TileData, l: int, tile: Vector2i) -> bool:
	if d.get_collision_polygons_count(l) != 1 or d.is_collision_polygon_one_way(l, 0): return false
	var points := d.get_collision_polygon_points(l, 0)
	if points.size() != 4: return false
	for p in points: if absf(absf(p.x) - tile.x / 2.0) > 0.6 or absf(absf(p.y) - tile.y / 2.0) > 0.6: return false
	return true

func grid_boxes(grid: GridMap, id: int, first: bool) -> int:
	var cells := grid.get_used_cells()
	cells.sort_custom(func(a, b): return a.y < b.y if a.y != b.y else (a.z < b.z if a.z != b.z else a.x < b.x))
	var map := {}
	for i in cells.size():
		var c: Vector3i = cells[i]
		var fresh: bool = i == 0 or cells[i - 1] != c - Vector3i(1, 0, 0)
		if fresh: id += 1
		map[c] = id
		if first:
			var p := (grid.to_global(grid.map_to_local(c)) - grid.cell_size / 2) / unit
			if fresh: add_box("%s@%s" % [scene.get_path_to(grid), c], AABB(p, grid.cell_size / unit), "ground", false, false)
			else: boxes[-1].w += grid.cell_size.x / unit
	spans[grid.get_instance_id()] = map
	return id

# ---------------------------------------------------------------- watching the game

const GUESS := { "health": ["health", "hp", "hearts", "current_health", "current_hp", "current_hearts", "hit_points", "health_points", "player_health", "health_left", "_health", "_hp"], "score": ["score", "coins", "points", "gems", "coin_count", "collected", "current_score", "total_score", "coins_collected", "gems_collected", "stars"], "lives": ["lives", "lives_left", "remaining_lives", "extra_lives"] }

func make_expr(k: String) -> String: # returns what is wrong with the setting, if anything
	exprs.erase(k)
	if setup.get(k):
		var e := Expression.new()
		var names := ["player", "scene", "goal"]
		var vals := [player, scene, goal]
		for a in autoloads(): names.append(str(a.name)); vals.append(a)
		if e.parse(setup[k], names) != OK: return "Gremlin cannot read the setting \"%s\": %s (%s)" % [k, setup[k], e.get_error_text()]
		exprs[k] = [e, vals]
		if k in ["health", "score"]:
			var v = e.execute(vals, null, false)
			if e.has_execute_failed() or not (v is int or v is float): return "The setting \"%s\": %s does not give a number. It can use player, scene, goal and the autoloads%s." % [k, setup[k], "".join(autoloads().map(func(a): return " " + str(a.name)))]
		return ""
	if setup.get("learned", {}).get(k):
		var e := Expression.new()
		var names := ["player", "scene", "goal"]
		var vals := [player, scene, goal]
		for a in autoloads(): names.append(str(a.name)); vals.append(a)
		if e.parse(setup.learned[k], names) == OK:
			var v = e.execute(vals, null, false)
			if not e.has_execute_failed() and (v is int or v is float): exprs[k] = [e, vals]; return ""
	if not GUESS.has(k): return ""
	# The player's own parts, such as a health component, come before the rest of the game.
	var parts := [player] + player.find_children("*", "", true, false) + autoloads() + [scene]
	for words in [GUESS[k], GUESS.lives if k == "health" else setup.get("counters", []) if k == "score" else []]: for n in parts:
		if n == null or n.get_script() == null: continue
		for g in words:
			var v = n.get(g)
			if v is int or v is float:
				exprs[k] = [n, g]
				return ""
	return ""

# Many games keep the full amount next to the health itself.
func full_health():
	for n in [player] + player.find_children("*", "", true, false) + autoloads() + [scene]:
		if n == null or n.get_script() == null: continue
		var consts: Dictionary = n.get_script().get_script_constant_map()
		for g in ["max_health", "max_hp", "max_hearts", "maximum_health", "health_max", "full_health"]:
			for v in [n.get(g), consts.get(g.to_upper()), consts.get(g)]: if v is int or v is float: return v
	return null

func value(k: String, otherwise):
	var e = exprs.get(k)
	if e == null: return otherwise
	if e[0] is Expression:
		# (The player may be gone while another level loads. The autoloads are still there.)
		var v = e[0].execute(e[1].map(func(o): return o if is_instance_valid(o) else null), null, false)
		return otherwise if e[0].has_execute_failed() else v
	return e[0].get(e[1]) if is_instance_valid(e[0]) else otherwise

func feet() -> Vector3:
	return pos3(player) + foot

func standing() -> int:
	var hit
	if player is CharacterBody2D or player is CharacterBody3D:
		if not player.is_on_floor(): return 0
	elif player.linear_velocity.length() / unit > 40: return 0
	if is2d:
		hit = player.move_and_collide(Vector2(0, 0.12 * unit), true)
	else: hit = player.move_and_collide(Vector3(0, -0.12 * unit, 0), true)
	if hit == null and (player is CharacterBody2D or player is CharacterBody3D):
		# Just ran off an edge: the floor is where the player was a moment ago.
		var back = player.global_transform
		back.origin -= player.velocity * 1.5 / Engine.physics_ticks_per_second
		if is2d:
			hit = KinematicCollision2D.new()
			if not player.test_move(back, Vector2(0, 0.12 * unit), hit): hit = null
		else:
			hit = KinematicCollision3D.new()
			if not player.test_move(back, Vector3(0, -0.12 * unit, 0), hit): hit = null
		for i in player.get_slide_collision_count(): # or the engine still knows what it was
			if hit == null and player.get_slide_collision(i).get_normal().dot(player.up_direction) > 0.6: hit = player.get_slide_collision(i)
		if hit == null: return -1
	if hit == null: return 0
	var c = hit.get_collider()
	if c == null: return -1
	if spans.has(c.get_instance_id()):
		var map: Dictionary = spans[c.get_instance_id()]
		if is2d:
			# Godot joins neighbouring tiles into bigger bodies, so look at the place, not at the body.
			var under: Vector2 = Vector2(0, 0.1 * unit)
			var p: Vector2 = Vector2(feet().x, -feet().y) * unit
			var side := Vector2(size.x * 0.45 * unit, 0)
			for q in [p + under, hit.get_position() - hit.get_normal() * 0.1 * unit, p + under - side, p + under + side, p + under - side * 2, p + under + side * 2]:
				var id: int = map.get(c.local_to_map(c.to_local(q)), 0)
				if id: return id
			return -1
		return map.get(c.local_to_map(c.to_local(hit.get_position() - Vector3(0, 0.1, 0))), -1)
	var s = hit.get_collider_shape()
	if s:
		var id: int = box_of.get(s.get_instance_id(), 0)
		if id: return id
	return box_of.get(c.get_instance_id(), -1)

var things_old := true # did nodes come or go since the last look?
var shapes_old := true
var things_here := []
func present(n) -> bool:
	if n is Area2D or n is Area3D:
		if not n.monitoring or not n.is_visible_in_tree(): return false
		# Often the shape is switched off first, while the item is still fading away.
		var shapes := 0
		for c in n.get_children():
			if c is CollisionShape2D or c is CollisionShape3D or c is CollisionPolygon2D or c is CollisionPolygon3D:
				if not c.disabled: return true
				shapes += 1
		return shapes == 0
	return n.is_visible_in_tree() and n.process_mode != Node.PROCESS_MODE_DISABLED

# Doors that slid open and floors that fell down. (Platforms that always move are followed in the film.)
var homes := {} # id -> [node, where it was]
func find_homes() -> void:
	homes = {}
	for id in shape_nodes:
		var n: Node = shape_nodes[id]
		if boxes[id - 1].moving or n is TileMapLayer or not (n is Node2D or n is Node3D): continue
		var p := n
		while p != null and p != scene:
			if p.get_script() != null or p is AnimatableBody2D or p is AnimatableBody3D or p.get_children().any(func(c): return c is AnimationPlayer): homes[id] = n.global_transform; break
			p = p.get_parent()

func moved(id: int, n: Node) -> bool:
	return homes.has(id) and (n.global_transform.origin - homes[id].origin).length_squared() > 0.09 * unit * unit

func missing() -> String: # solid things that are switched off, gone or not where they were
	var out := ""
	if not shapes_old: # nothing left or arrived, so only look at the switches
		for id in shape_nodes:
			var n = shape_nodes[id]
			if lost_shapes.has(id) or n.disabled or moved(id, n): out += str(id) + ","
		return out
	shapes_old = false
	lost_shapes = {}
	for id in shape_nodes:
		var n = shape_nodes[id]
		if not is_instance_valid(n) or not n.is_inside_tree(): lost_shapes[id] = true
		elif not n.disabled and not moved(id, n): continue
		out += str(id) + ","
	return out
var lost_shapes := {}

func nearest_name() -> String:
	var best := "something"
	var d := 4.0
	for n in walk(scene, []):
		if n == player or n == goal or not (n is Area2D or n is Area3D or n is CharacterBody2D or n is CharacterBody3D) or player.is_ancestor_of(n): continue
		var where := pos3(n)
		for c in n.get_children():
			if c is CollisionShape2D or c is CollisionShape3D:
				var a := shape_rect(c)
				where = last_pos.clamp(a.position, a.end)
				break
		var e := where.distance_to(last_pos)
		if e < d: d = e; best = str(n.name).rstrip("0123456789").to_snake_case().replace("_", " ")
	return best

var away := "" # solid things that are missing right now
var last_look := 0
func look() -> Array:
	# With a lot of shapes this is slow, so then it is only checked now and then.
	last_look += 1
	if shape_nodes.size() <= 40 or last_look % 12 == 0 or (job and queue.size() and step_i + 2 > int(queue[0].get("n", 0))): away = missing()
	var woke := 0
	if current_scene == null: return [last_pos.x, last_pos.y, last_pos.z, 0, last_hp, 0, "", "playing", 0, "", "", away] # between two scenes
	if current_scene != scene:
		var path: String = current_scene.scene_file_path
		if path != level_path: return [last_pos.x, last_pos.y, last_pos.z, 0, last_hp, 0, "", "lost" if named_path(path, ["over", "lose", "lost", "dead", "death", "menu"]) else "won", 0, "", "", away]
		scene = current_scene # the game started the level again
		# Animations of the old level stay around for a moment. The new ones have not moved yet.
		for t in tweens_now(): if t.get_total_elapsed_time() > 0: t.kill()
		var problem := survey()
		if problem != "": return [last_pos.x, last_pos.y, last_pos.z, 0, 0, 0, "", "lost", 0, "", "", away]
		woke = 2
	if not is_instance_valid(player) or not player.is_inside_tree(): return [last_pos.x, last_pos.y, last_pos.z, 0, 0, 0, "", "lost", 0, "", "", away]
	var p := feet()
	if woke == 0 and p.distance_to(last_pos) > 2.5: woke = 1
	var hp := float(value("health", 1.0))
	var by := nearest_name() if hp < last_hp or woke else ""
	var gone := ""
	if things_old: # something left or arrived
		things_old = false
		things_here = thing_nodes.map(func(n): return is_instance_valid(n) and n.is_inside_tree() and not timers.is_leaving(n))
	for i in things.size(): if not things_here[i] or (thing_nodes[i].get(things[i].latch) == true if things[i].has("latch") else not present(thing_nodes[i])): gone += str(i + 1) + ","
	var status := "playing"
	if exprs.has("won"):
		if value("won", false): status = "won"
	elif is_instance_valid(goal) and goal.monitoring and goal.overlaps_body(player): status = "won"
	if status == "playing" and value("lost", false): status = "lost"
	var out := [snappedf(p.x, 0.0001), snappedf(p.y, 0.0001), snappedf(p.z, 0.0001), standing(), hp, float(value("score", 0.0)), gone, status, woke, str(value("progress", "")) if exprs.has("progress") else "", by, away]
	last_pos = p
	last_hp = hp
	return out

func named_path(path: String, words: Array) -> bool:
	for w in words: if w in path.to_lower(): return true
	return false

# ---------------------------------------------------------------- pressing buttons

func press(names: Array) -> void:
	for a in held: if not a in names: button(a, false)
	for a in names: if not a in held: button(a, true)
	held = names
	Input.flush_buffered_events()

# An action of the project, a key ("key:A"), a button of a gamepad ("joy:0"), or one of its sticks ("axis:0:-0.5").
func button(a: String, down: bool) -> void:
	if a.begins_with("joy:"):
		var j := InputEventJoypadButton.new()
		j.button_index = int(a.trim_prefix("joy:")) as JoyButton
		j.pressed = down
		j.pressure = 1.0 if down else 0.0
		Input.parse_input_event(j)
		return
	if a.begins_with("axis:"):
		var m := InputEventJoypadMotion.new()
		m.axis = int(a.get_slice(":", 1)) as JoyAxis
		m.axis_value = float(a.get_slice(":", 2)) if down else 0.0
		Input.parse_input_event(m)
		return
	if a.begins_with("key:"):
		var k := InputEventKey.new()
		k.keycode = OS.find_keycode_from_string(a.trim_prefix("key:"))
		k.physical_keycode = k.keycode
		k.pressed = down
		Input.parse_input_event(k)
		return
	var e := InputEventAction.new()
	e.action = a
	e.pressed = down
	Input.parse_input_event(e)

# ---------------------------------------------------------------- saving and restoring

# Everything in the level, listed once in a fixed order. `nodes[i]` is the live node, `props[i]` what
# is watched about it and `base[i]` what that was right after the level loaded.
var paths := []
var nodes := []
var props := []
var base := []
var live := []       # the same as `base`, but with the nodes of the level that is loaded now filled in
var deep := []       # which properties hold script objects, that can change on the inside
var kinds := []      # what else has to be saved about it, see below
var is_busy := []
var busy := []       # the ones that can change by themselves
var waiters := []    # the ones a script can wait for: [node index, signal]
var index_of := {}   # instance id -> i
var base_special := []
var base_awake := []
var base_traits := []
var has_traits := false
var node_count := 0
var level_tweens := [] # animations that the level starts with, in order

const TIMER := 1
const ANIMATION := 2
const SPRITE := 4
const CHARACTER := 8
const MOVER := 16

const PLAIN := [TYPE_BOOL, TYPE_INT, TYPE_FLOAT, TYPE_VECTOR2, TYPE_VECTOR2I, TYPE_VECTOR3, TYPE_VECTOR3I, TYPE_RECT2]
const PLACE := ["transform", "position", "rotation", "rotation_degrees", "scale", "basis", "quaternion", "skew", "sync_to_physics"] # known already
func props_of(n: Object) -> Array:
	var key = n.get_class() + (n.get_script().resource_path + str(n.get_script().get_instance_id()) if n.get_script() else "")
	if props_cache.has(key): return props_cache[key]
	var out := []
	if n.get_script(): for p in n.get_property_list(): if p.usage & PROPERTY_USAGE_SCRIPT_VARIABLE: out.append(p.name)
	if n is Node3D: out.append_array(["transform", "visible"])
	elif n is Node2D: out.append_array(["position", "rotation", "scale", "visible"])
	elif n is Control and not n.get_class() in STILL: out.append("visible")
	if n is CharacterBody2D or n is CharacterBody3D: out.append_array(["velocity", "floor_snap_length"])
	if n is RigidBody2D or n is RigidBody3D: out.append_array(["linear_velocity", "angular_velocity", "freeze", "gravity_scale", "sleeping"])
	if n is CollisionShape2D or n is CollisionShape3D: out.append("disabled")
	if n is CollisionPolygon2D or n is CollisionPolygon3D: out.append("disabled")
	if (n is CollisionShape2D and n.get_parent() is CharacterBody2D) or (n is CollisionShape3D and n.get_parent() is CharacterBody3D): out.append("shape")
	if n is Area2D or n is Area3D: out.append_array(["monitoring", "monitorable"])
	if n is CollisionObject2D or n is CollisionObject3D: out.append_array(["collision_layer", "collision_mask"])
	if n is PathFollow2D or n is PathFollow3D: out.append("progress")
	if n is RayCast2D or n is RayCast3D: out.append("enabled")
	if sparks(n): out.append("emitting")
	if n is Node: out.append("process_mode")
	# Built-in properties that the game's own scripts change, such as sprite.flip_h or ray.target_position.
	if n is Node2D or n is Node3D:
		var here := {}
		for p in n.get_property_list(): if p.type in PLAIN and p.usage & PROPERTY_USAGE_STORAGE and not p.usage & PROPERTY_USAGE_SCRIPT_VARIABLE: here[p.name] = true
		for p in setup.get("touched", []): if here.has(p) and not p in out and not p in PLACE: out.append(p)
	out = out.map(func(p): return StringName(p))
	props_cache[key] = out
	return out

func kind_bits(n: Node) -> int:
	if n is Timer: return TIMER
	if n is AnimationPlayer: return ANIMATION
	if n is AnimatedSprite2D or n is AnimatedSprite3D: return SPRITE
	if n is CharacterBody2D or n is CharacterBody3D: return CHARACTER
	if n is AnimatableBody2D or n is AnimatableBody3D: return MOVER
	return 0

# Write down what the level looks like right after loading. Done once.
func remember_base() -> void:
	paths = []
	for a in autoloads(): for n in walk(a, []): paths.append(root.get_path_to(n))
	for n in walk(scene, []): paths.append(root.get_path_to(n))
	base = []; props = []; kinds = []; busy = []; waiters = []; base_special = []; base_awake = []; base_traits = []; has_traits = not setup.get("traits", []).is_empty(); deep = []; is_busy = []
	bind_nodes()
	var extra := []
	for i in nodes.size():
		var n: Node = nodes[i]
		props.append(props_of(n))
		kinds.append(kind_bits(n))
		var values := []
		var inside := {}
		for p in props[i]:
			var known := extra.size()
			values.append(pack_value(n.get(p), extra))
			if extra.size() > known or values[-1] is Object and values[-1].get_script() or values[-1] is Array and values[-1].size() == 3 and values[-1][0] is String and values[-1][0] == "@shape": inside[values.size() - 1] = true
		base.append(values)
		deep.append(inside)
		base_special.append(special(i))
		base_awake.append(awake(n) if n.get_script() else 0)
		base_traits.append(traits(n) if has_traits else null)
		if n.get_script() or kinds[i] != 0 or n is RigidBody2D or n is RigidBody3D or n is PathFollow2D or n is PathFollow3D: busy.append(i)
		is_busy.append(busy.size() > 0 and busy[-1] == i)
		if kinds[i] == TIMER: waiters.append([i, &"timeout"])
		if kinds[i] == ANIMATION or kinds[i] == SPRITE: waiters.append([i, &"animation_finished"])
	fill_in()

func fill_in() -> void:
	live = []
	for values in base:
		var now := []
		for v in values: now.append(v if typeof(v) == TYPE_ARRAY and v == KEEP else unpack(v))
		live.append(now)

# Look all of it up again after the level was loaded again.
func bind_nodes() -> void:
	nodes = []
	index_of = {}
	timers.keep = {}
	timers.forget()
	var stays := {} # nodes that notice when they are taken out of the level, and everything above them
	for i in paths.size():
		var n := root.get_node_or_null(paths[i])
		nodes.append(n)
		if n == null: continue
		index_of[n.get_instance_id()] = i
		if n.get_script() and (n.has_method("_exit_tree") or n.has_method("_enter_tree")):
			var up := n
			while up: stays[up] = true; up = up.get_parent()
	for n in nodes: if n != null and scene.is_ancestor_of(n) and n != player and not stays.has(n): timers.keep[n.get_instance_id()] = index_of[n.get_instance_id()]
	node_count = get_node_count()
	level_tweens = tweens_now()
	fill_in()

func special(i: int): return special_of(nodes[i], kinds[i])
func special_of(n: Node, kind: int): # timers, animations and so on
	match kind:
		TIMER: return [n.is_stopped(), n.time_left, n.paused, n.wait_time]
		ANIMATION: return [n.current_animation, n.current_animation_position if n.current_animation != "" else 0.0, n.is_playing()]
		SPRITE: return [n.animation, n.frame, n.frame_progress, n.is_playing()]
		CHARACTER: return n.is_on_floor()
		MOVER: return n.sync_to_physics
	return null

func set_special(i: int, v) -> void: set_special_of(nodes[i], kinds[i], v)
func set_special_of(n: Node, kind: int, v) -> void:
	match kind:
		TIMER:
			if v[0]: n.stop()
			else: n.start(maxf(v[1], 0.0001))
			if n.wait_time != v[3]: n.wait_time = v[3]
			n.paused = v[2]
		ANIMATION:
			if v[0] != "":
				n.play(v[0]); n.seek(v[1], true)
				if not v[2]: n.pause()
			elif n.is_playing(): n.stop(true)
		SPRITE:
			if v[3]: n.play(v[0])
			else: n.stop(); n.animation = v[0]
			n.set_frame_and_progress(v[1], v[2])
		CHARACTER:
			# Standing on the very edge of something only counts as "on the floor" if it already did before.
			if v and not n.is_on_floor():
				var at = n.transform
				var reach: float = n.floor_snap_length
				# A platform on its way down is still a little too high, so also try from above it.
				for up in [0.0, 0.03, 0.06, 0.12]:
					n.transform = at
					n.position += n.up_direction * up * unit
					n.floor_snap_length = reach + up * unit
					n.apply_floor_snap()
					if n.is_on_floor(): break
				n.floor_snap_length = reach
				n.transform = at
			elif not v and n.is_on_floor():
				# The only way to make it forget that is to let it move in empty air for a moment.
				var at = n.transform
				var speed = n.velocity
				n.position += n.up_direction * 5000 * unit
				n.velocity *= 0
				n.move_and_slide()
				n.transform = at
				n.velocity = speed

# Things that belong to the level (nodes, animations) are written down by name and looked up again
# later, because the level may have been loaded again by then. Those notes look like ["@node", path].
func has_objects(v) -> bool:
	if v is Array: return v.any(has_objects)
	if v is Dictionary: return v.keys().any(has_objects) or v.values().any(has_objects)
	return typeof(v) == TYPE_OBJECT or typeof(v) == TYPE_CALLABLE or typeof(v) == TYPE_SIGNAL

func pack_value(v, extra: Array):
	var type := typeof(v)
	if type == TYPE_ARRAY or type == TYPE_DICTIONARY:
		if not has_objects(v): return v.duplicate(true)
		var empty = v.duplicate()
		empty.clear() # keeps the type of a typed list
		if v is Array: return ["@list", empty, Array(v.map(func(e): return pack_value(e, extra)))]
		return ["@table", empty, v.keys().map(func(e): return pack_value(e, extra)), v.values().map(func(e): return pack_value(e, extra))]
	if type == TYPE_CALLABLE or type == TYPE_SIGNAL: return ["@keep"]
	if type != TYPE_OBJECT: return v
	if not is_instance_valid(v): return null
	if v is Node: return null if not v.is_inside_tree() else ["@guest", v] if guest_nodes.has(v.get_instance_id()) else ["@node", str(root.get_path_to(v))]
	if v.get_script() == Anim or v.get_script() == Clock: return v
	if v is Tween: return ["@tween", level_tweens.find(v)] if v in level_tweens else v
	if v is RandomNumberGenerator: return ["@random", v.seed, v.state]
	if v is Shape2D or v is Shape3D:
		var sizes := []
		for p in [&"size", &"radius", &"height"]: if p in v: sizes.append([p, v.get(p)])
		return ["@shape", v, sizes]
	if v.get_script() and not v is Script:
		for e in extra: if e[0] == v: return v
		var state := {}
		extra.append([v, state])
		for p in props_of(v): state[p] = pack_value(v.get(p), extra)
	return v

func unpack(v):
	if typeof(v) != TYPE_ARRAY and typeof(v) != TYPE_DICTIONARY: return v
	if v is Array and v.size() > 0 and v[0] is String and v[0].begins_with("@"):
		match v[0]:
			"@node": return root.get_node_or_null(NodePath(v[1]))
			"@guest": return v[1] if is_instance_valid(v[1]) else null
			"@tween": return level_tweens[v[1]] if v[1] < level_tweens.size() else null
			"@random":
				var r := RandomNumberGenerator.new()
				r.seed = v[1]
				r.state = v[2]
				return r
			"@shape":
				for s in v[2]: if v[1].get(s[0]) != s[1]: v[1].set(s[0], s[1])
				return v[1]
			"@list":
				var out: Array = v[1].duplicate()
				for e in v[2]: out.append(unpack(e))
				return out
			"@table":
				var out: Dictionary = v[1].duplicate()
				for i in v[2].size(): out[unpack(v[2][i])] = unpack(v[3][i])
				return out
	return v.duplicate(true)

const KEEP := ["@keep"]
const SPECIAL := -1
const AWAKE := -2
const TRAITS := -3

# What scripts can hang on a node besides its properties. Only looked at if the game's scripts do that at all.
func traits(n: Node) -> Array:
	var use: Array = setup.get("traits", [])
	var groups := []
	if "groups" in use:
		groups = n.get_groups().filter(func(g): return not String(g).begins_with("_")).map(func(g): return String(g))
		groups.sort()
	var meta := {}
	if "meta" in use: for k in n.get_meta_list(): if not String(k).begins_with("_"): meta[k] = n.get_meta(k)
	return [groups, meta.duplicate(true), n.get_collision_exceptions() if "exceptions" in use and (n is PhysicsBody2D or n is PhysicsBody3D) else []]
func set_traits(n: Node, v: Array) -> void:
	var now := traits(n)
	if now == v: return
	for g in now[0]: if not g in v[0]: n.remove_from_group(g)
	for g in v[0]: if not g in now[0]: n.add_to_group(g)
	for k in now[1]: if not v[1].has(k): n.remove_meta(k)
	for k in v[1]: if not now[1].has(k) or now[1][k] != v[1][k]: n.set_meta(k, v[1][k].duplicate(true) if v[1][k] is Array or v[1][k] is Dictionary else v[1][k])
	for b in now[2]: if not b in v[2]: n.remove_collision_exception_with(b)
	for b in v[2]: if is_instance_valid(b) and not b in now[2]: n.add_collision_exception_with(b)

# Scripts can switch themselves off: set_physics_process(false).
func awake(n: Node) -> int: return int(n.is_physics_processing()) + 2 * int(n.is_processing()) + 4 * int(n.is_processing_input()) + 8 * int(n.is_processing_unhandled_input()) + 16 * int(sparks(n) and n.is_processing_internal())
func sparks(n: Node) -> bool: return n is CPUParticles2D or n is GPUParticles2D or n is CPUParticles3D or n is GPUParticles3D
func set_awake(n: Node, v: int) -> void:
	if v & 16 > 0: n.restart() # some things leave when their sparks are gone
	if awake(n) == v: return
	n.set_physics_process(v & 1 > 0); n.set_process(v & 2 > 0); n.set_process_input(v & 4 > 0); n.set_process_unhandled_input(v & 8 > 0)

# What is different about one node compared to the freshly loaded level: { which property: value }.
func save_one(i: int, extra: Array):
	var n = nodes[i]
	var names: Array = props[i]
	var was: Array = live[i]
	var inside: Dictionary = deep[i]
	var out = null
	for j in names.size():
		var v = n.get(names[j])
		if typeof(v) == typeof(was[j]) and v == was[j] and not inside.has(j): continue
		v = pack_value(v, extra)
		if typeof(v) == TYPE_ARRAY and v == KEEP: continue
		if out == null: out = {}
		out[j] = v
	if kinds[i] != 0:
		if out == null: out = {}
		out[SPECIAL] = special(i)
	if n.get_script() and awake(n) != base_awake[i]:
		if out == null: out = {}
		out[AWAKE] = awake(n)
	if has_traits:
		var now := traits(n)
		if now != base_traits[i]:
			if out == null: out = {}
			out[TRAITS] = now
	return out

func apply_one(i: int, now) -> void:
	var n = nodes[i]
	if not is_instance_valid(n) or not n.is_inside_tree(): return
	var names: Array = props[i]
	var was: Array = live[i]
	var kind: int = kinds[i]
	# A body that is synced to physics still shows its old place right after it was moved, so switch that off for a moment.
	var synced: bool = kind == MOVER and n.sync_to_physics
	if synced: n.sync_to_physics = false
	if n.get_script(): set_awake(n, now[AWAKE] if now != null and now.has(AWAKE) else base_awake[i])
	if has_traits: set_traits(n, now[TRAITS] if now != null and now.has(TRAITS) else base_traits[i])
	if now == null:
		for j in names.size():
			var v = was[j]
			var old = n.get(names[j])
			if typeof(old) == typeof(v) and old == v and not deep[i].has(j): continue
			if typeof(v) == TYPE_ARRAY or typeof(v) == TYPE_DICTIONARY:
				if v is Array and v == KEEP: continue
				v = v.duplicate(true)
			n.set(names[j], v)
	else:
		for j in names.size():
			var v = unpack(now[j]) if now.has(j) else was[j]
			var old = n.get(names[j])
			if typeof(old) == typeof(v) and old == v: continue
			if typeof(v) == TYPE_ARRAY or typeof(v) == TYPE_DICTIONARY:
				if v is Array and v == KEEP: continue
				v = v.duplicate(true)
			n.set(names[j], v)
	if kind == 0: return
	if synced: sync(n)
	elif jumping and (kind == CHARACTER or kind == MOVER): tell_physics(n)
	# Whether someone stands on something depends on where that something is, so that comes last.
	if kind != CHARACTER: set_special(i, now[SPECIAL] if now != null and now.has(SPECIAL) else base_special[i])

# Switch a body's syncing back on. The physics engine has to be told where the body is now,
# or it puts the body back where it was before.
func sync(n: Node) -> void:
	n.sync_to_physics = true
	tell_physics(n)

# While `jumping`, a body goes straight to its new place. Otherwise the physics engine moves it there
# in one tick at an enormous speed, which throws off whoever stands on it and touches everything on the way.
var jumping := false
func tell_physics(n: Node) -> void:
	var id: RID = n.get_rid()
	if n is CollisionObject3D:
		if jumping: PhysicsServer3D.body_set_mode(id, PhysicsServer3D.BODY_MODE_STATIC)
		PhysicsServer3D.body_set_state(id, PhysicsServer3D.BODY_STATE_TRANSFORM, n.global_transform)
		if jumping: PhysicsServer3D.body_set_mode(id, PhysicsServer3D.BODY_MODE_KINEMATIC)
	else:
		if jumping: PhysicsServer2D.body_set_mode(id, PhysicsServer2D.BODY_MODE_STATIC)
		PhysicsServer2D.body_set_state(id, PhysicsServer2D.BODY_STATE_TRANSFORM, n.global_transform)
		if jumping: PhysicsServer2D.body_set_mode(id, PhysicsServer2D.BODY_MODE_KINEMATIC)

func tweens_now() -> Array:
	return get_processed_tweens().filter(func(t): return t.is_valid() and not t in Anim.hearts)

func is_waiting(what: Object, s: StringName) -> bool:
	if not what.has_connections(s): return false
	return what.get_signal_connection_list(s).any(func(c): return is_script_waiting(c.callable))

# (Asking for the object behind it is an error: Godot takes that for a forgotten "await".)
func is_script_waiting(c: Callable) -> bool: return c.get_method() == &"_signal_callback"

# Is any script paused until a timer or animation is done? Godot cannot save that.
func waiting() -> bool:
	for w in waiters:
		var n = nodes[w[0]]
		if is_instance_valid(n) and is_waiting(n, w[1]): return true
	for t in Clock.all: if is_waiting(t, &"timeout"): return true
	for t in Anim.all:
		if is_waiting(t, &"finished") or is_waiting(t, &"step_finished") or is_waiting(t, &"loop_finished"): return true
		for s in t.steps: for p in s: if is_waiting(p, &"finished"): return true
	return is_waiting(self, &"physics_frame") or is_waiting(self, &"process_frame")

# Stop everything that waits, as if the level had been loaded again.
func stop_waiting() -> void:
	timers.cancel()
	for t in tweens_now(): if not t in level_tweens: t.kill()
	var all := [[self, &"physics_frame"], [self, &"process_frame"]]
	for w in waiters: if is_instance_valid(nodes[w[0]]): all.append([nodes[w[0]], w[1]])
	for w in all: if w[0].has_connections(w[1]): for c in w[0].get_signal_connection_list(w[1]):
		if is_script_waiting(c.callable): w[0].disconnect(w[1], c.callable)

# Nodes that were made while playing, such as bullets.
func newcomers() -> Array:
	var out := []
	for top in [scene] + autoloads(): for n in walk(top, []): if not index_of.has(n.get_instance_id()) and (n.get_parent() == null or index_of.has(n.get_parent().get_instance_id())) and not n.is_queued_for_deletion(): out.append(n)
	for c in root.get_children(): if c != scene and not autoload_base.has(str(c.name)) and not c.is_queued_for_deletion(): out.append(c)
	return out

# Things that were made while playing are kept, once a saved moment needs them, and leave the level and
# come back as often as necessary.
var guests := {}      # instance id of the topmost node -> { top, all, names, kinds, links }
var guest_nodes := {} # instance id of every node in there -> true
var level_no := 0     # how many times a level was loaded
var age := 0          # how many ticks ago that was
var Anim
var Clock

func matters(top: Node) -> bool: # sparks and sounds do not
	return walk(top, []).any(func(n): return n.get_script() or n is CollisionObject2D or n is CollisionObject3D)

func gone_or_node(v) -> bool: return typeof(v) == TYPE_OBJECT and (not is_instance_valid(v) or v is Node)

func pack_ref(v): # like pack_value, but also for what an animation or a signal calls
	if v is Callable:
		var o = v.get_object()
		if not is_instance_valid(o) or not o.has_method(v.get_method()) or v.get_unbound_arguments_count() > 0: return ["@call", v, null, "", []]
		return ["@call", v, pack_value(o, []) if o is Node else o, v.get_method(), v.get_bound_arguments().map(func(a): return pack_value(a, []) if gone_or_node(a) else a)]
	return pack_value(v, [])

func unpack_ref(v):
	if not (v is Array and v.size() == 5 and v[0] is String and v[0] == "@call"): return unpack(v)
	var c: Callable = v[1]
	if c.is_valid() and c.get_bound_arguments().all(func(a): return typeof(a) != TYPE_OBJECT or is_instance_valid(a)): return c
	var o = unpack(v[2]) if v[2] is Array else v[2]
	return c if o == null else Callable(o, v[3]).bindv(v[4].map(unpack))

# Who listens to this? Only what comes from outside the `family`.
func links_of(o: Object, signals: Array, family := []) -> Array:
	var out := []
	for s in signals: for c in o.get_signal_connection_list(s):
		if is_script_waiting(c.callable): continue
		var to = c.callable.get_object()
		if to == null or to in family: continue
		out.append([o, s, pack_ref(c.callable), c.flags])
	return out

func relink(links: Array) -> void:
	for l in links:
		var o = unpack(l[0]) if l[0] is Array else l[0]
		var c: Callable = unpack_ref(l[2])
		if is_instance_valid(o) and c.is_valid() and not o.is_connected(l[1], c): o.connect(l[1], c, l[3])

func know(top: Node) -> void: # write down what kind of guest this is, once
	var all := walk(top, [])
	var links := []
	for n in all: guest_nodes[n.get_instance_id()] = true
	for n in all:
		links.append_array(links_of(n, n.get_signal_list().map(func(s): return s.name).filter(func(s): return n.has_connections(s)), all))
		for c in n.get_incoming_connections():
			var from: Object = c.signal.get_object()
			if from == null or from in all or not from is Node: continue
			links.append([pack_value(from, []), c.signal.get_name(), pack_ref(c.callable), c.flags])
	guests[top.get_instance_id()] = { "top": top, "all": all, "names": all.map(props_of), "kinds": all.map(kind_bits), "links": links, "level": level_no }
	timers.guests[top.get_instance_id()] = true

# What all guests are doing right now: [[id, above, place, [[values, special], ...]], ...], or null if that cannot be saved.
func save_guests(extra: Array):
	if get_node_count() == node_count - timers.missing: return []
	var here := newcomers().filter(matters)
	for top in here:
		var g = guests.get(top.get_instance_id())
		if g == null:
			if walk(top, []).any(func(n): return n.get_script() and (n.has_method("_exit_tree") or n.has_method("_enter_tree"))): return null
			know(top)
		elif walk(top, []).size() != g.all.size(): return null
	var out := []
	for top in here:
		var id: int = top.get_instance_id()
		if timers.leaving.has(id): continue
		var g: Dictionary = guests[id]
		var states := []
		for i in g.all.size():
			var n = g.all[i]
			if not is_instance_valid(n) or not n.is_inside_tree(): return null
			var kind: int = g.kinds[i]
			if (kind == TIMER and is_waiting(n, &"timeout")) or ((kind == ANIMATION or kind == SPRITE) and is_waiting(n, &"animation_finished")): return null
			states.append([g.names[i].map(func(p): return pack_value(n.get(p), extra)), special_of(n, kind) if kind else null, awake(n), traits(n) if has_traits else null])
		out.append([id, str(root.get_path_to(top.get_parent())), top.get_index(), states])
	return out

func send_away(top: Node) -> void:
	var id := top.get_instance_id()
	if guests.has(id): timers.leaving.erase(id); top.get_parent().remove_child(top)
	else: top.free()

# Only these guests should be there.
func invite(list: Array) -> void:
	if list.is_empty() and get_node_count() == node_count - timers.missing: return
	var wanted := {}
	for e in list: wanted[e[0]] = true
	for top in newcomers():
		if not wanted.has(top.get_instance_id()): send_away(top)
		elif timers.leaving.get(top.get_instance_id()): timers.leaving[top.get_instance_id()].target = null; timers.leaving.erase(top.get_instance_id())
	for e in list:
		var g: Dictionary = guests[e[0]]
		var above := root.get_node_or_null(NodePath(e[1]))
		if above == null: continue
		if g.top.get_parent() == null: above.add_child(g.top)
		if g.top.get_index() != e[2]: above.move_child(g.top, mini(e[2], above.get_child_count() - 1))
		if g.level != level_no: g.level = level_no; relink(g.links)

func place_guests(list: Array) -> void:
	for e in list:
		var g: Dictionary = guests.get(e[0], {})
		if g.is_empty() or not g.top.is_inside_tree(): continue
		for i in g.all.size():
			var n = g.all[i]
			if not is_instance_valid(n) or not n.is_inside_tree(): continue
			var names: Array = g.names[i]
			var kind: int = g.kinds[i]
			var synced: bool = kind == MOVER and n.sync_to_physics
			if synced: n.sync_to_physics = false
			set_awake(n, e[3][i][2])
			if has_traits: set_traits(n, e[3][i][3])
			for j in names.size():
				var v = e[3][i][0][j]
				if v is Array and v == KEEP: continue
				v = unpack(v)
				var old = n.get(names[j])
				if typeof(old) != typeof(v) or old != v: n.set(names[j], v)
			if synced: sync(n)
			elif jumping and (kind == CHARACTER or kind == MOVER): tell_physics(n)
			if kind != 0 and e[3][i][1] != null and (kind != CHARACTER or not jumping): set_special_of(n, kind, e[3][i][1])

# Animations and timers that scripts started.
func save_moving() -> Array:
	return [Anim.all.map(func(t): return [t, t.note(pack_ref), links_of(t, [&"finished", &"step_finished", &"loop_finished"])]), Clock.all.map(func(t): return [t, t.time_left, links_of(t, [&"timeout"])])]

func place_moving(s: Array) -> void:
	Anim.all = s[0].map(func(e): return e[0])
	for e in s[0]:
		e[0].put(e[1], unpack_ref)
		if e[2].size(): relink(e[2])
	Clock.all = s[1].map(func(e): return e[0])
	for e in s[1]:
		e[0].time_left = e[1]
		if e[2].size(): relink(e[2])

# After the level was loaded again, a function written in the middle of another one may be lost.
func lost_for_good(s: Dictionary) -> bool:
	for list in [s.guests] + s.trail.map(func(w): return w.guests):
		if list.any(func(e): return not is_instance_valid(guests[e[0]].top)): return true
	return false

func broken(s: Dictionary) -> bool:
	if lost_for_good(s): return true
	if s.level_no == level_no: return false
	return s.moving[0].any(func(e): return e[0].broken()) or s.moving[1].any(func(e): return e[2].any(func(l): return not unpack_ref(l[2]).is_valid()))

# The engine keeps things to itself that cannot be saved: whether a body is on the floor, who is
# touching whom, which button was only just pressed. So the last few ticks before each saved moment
# are kept too, and played again every time Gremlin goes back there.
const TRAIL := 3
var ticks_seen := {} # tick -> { nodes, held, press: [let go first, buttons] }

func light() -> Dictionary: # like save_all, but only the nodes that can change by themselves
	var out := {}
	var extra := []
	for i in busy: if is_instance_valid(nodes[i]) and nodes[i].is_inside_tree():
		var s = save_one(i, extra)
		if s != null: out[i] = s
	var visitors = save_guests(extra)
	return { "nodes": out, "extra": extra, "held": held.duplicate(), "press": [false, []], "guests": visitors if visitors != null else [], "moving": save_moving() }

func light_of(s: Dictionary) -> Dictionary:
	return { "nodes": s.nodes, "extra": s.extra, "held": s.held, "press": [false, []], "guests": s.guests, "moving": s.moving }

func trail_to(step: int) -> Array:
	var out := []
	for k in range(step - TRAIL, step): if ticks_seen.has(k): out.append(ticks_seen[k])
	return out

func apply_objects(extra: Array) -> void: # script objects that are not nodes
	for e in extra: if is_instance_valid(e[0]):
		for p in e[1]: if not (e[1][p] is Array and e[1][p] == KEEP): e[0].set(p, unpack(e[1][p]))

func go_back(w: Dictionary) -> void:
	apply_objects(w.extra)
	for i in busy: apply_one(i, w.nodes.get(i))
	place_guests(w.guests)
	place_moving(w.moving)

# Only what differs from a freshly loaded level is kept, which is usually very little.
func save_all() -> Dictionary:
	var extra := []
	var out := {}
	var lost := {}
	for i in nodes.size():
		var n = nodes[i]
		if not is_instance_valid(n) or not n.is_inside_tree() or timers.is_leaving(n): lost[i] = true; continue
		var s = save_one(i, extra)
		if s != null: out[i] = s
	var tweens := []
	for t in level_tweens: tweens.append(t.get_total_elapsed_time() if t.is_valid() else -1.0)
	# A script that waits for something cannot be saved. Neither can animations that Gremlin did not make itself.
	var visitors = save_guests(extra)
	var loose: bool = visitors == null or waiting() or on_nothing() or tweens_now().any(func(t): return not t in level_tweens)
	if loose and setup.has("debug"): print("LOOSE ", visitors == null, waiting(), tweens_now().filter(func(t): return not t in level_tweens).size(), " nodes ", get_node_count(), " ", node_count, " ", lost.size(), " ", newcomers())
	return { "loose": loose, "guests": visitors if visitors != null else [], "moving": save_moving(), "level_no": level_no, "age": age, "nodes": out, "lost": lost, "extra": extra, "tweens": tweens, "hp": last_hp, "pos": last_pos, "scale": Engine.time_scale, "held": held.duplicate(), "trail": trail_to(step_i) }

# Can this moment be put back without loading the level again?
func can_stay(s: Dictionary) -> bool:
	if current_scene != scene or not is_instance_valid(player) or not player.is_inside_tree() or not nodes_current or change_coming(): return false
	for i in nodes.size(): if not s.lost.has(i) and not is_instance_valid(nodes[i]): return false
	if s.tweens.size() != level_tweens.size(): return false
	for i in s.tweens.size(): if s.tweens[i] >= 0 and not level_tweens[i].is_valid(): return false
	return true

# A scene change that the game asked for but that has not happened yet cannot be called off.
func change_coming() -> bool:
	return current_scene == null or current_scene.is_queued_for_deletion()

func tidy_up(s: Dictionary) -> void:
	stop_waiting()
	paused = false
	for i in nodes.size(): if not s.lost.has(i): timers.back(nodes[i], index_of)

# The physics remembers in which order things came and went, and that decides ties (say, running over the seam
# between two floors). So every run gets a world of its own, or the same inputs could end differently.
func new_world(playing: bool) -> void:
	# A sensor would never notice that something left it while the worlds changed, so it starts afresh as well.
	var sensors := []
	if playing: for n in walk(root, []): if (n is Area2D or n is Area3D) and n.monitoring and not n.is_blocking_signals(): sensors.append(n)
	for n in sensors: n.set_block_signals(true); n.monitoring = false
	if is2d or not playing: root.world_2d = World2D.new()
	if not is2d or not playing: root.world_3d = World3D.new()
	for n in sensors: n.monitoring = true; n.set_block_signals(false)

func apply_all(s: Dictionary, first: bool) -> void:
	if first:
		for i in s.lost:
			var n = nodes[i]
			if is_instance_valid(n) and n != player and n.is_inside_tree(): timers.take(n)
		rewind(s)
		invite(s.guests)
	else:
		stop_waiting()
		# Something may have been picked up a second time while everything was being put back.
		for id in timers.leaving.keys(): if index_of.has(id) and not s.lost.has(index_of[id]): timers.back(nodes[index_of[id]], index_of)
		invite(s.guests)
	apply_objects(s.extra)
	# At first, things go back to where they were a few ticks before the saved moment.
	var from: Dictionary = s.nodes
	if first and s.trail.size():
		apply_objects(s.trail[0].extra)
		from = s.trail[0].nodes
	for i in nodes.size(): apply_one(i, from.get(i) if is_busy[i] else s.nodes.get(i))
	for i in nodes.size():
		if kinds[i] != CHARACTER or not is_instance_valid(nodes[i]) or not nodes[i].is_inside_tree(): continue
		var now = from.get(i) if is_busy[i] else s.nodes.get(i)
		set_special(i, now[SPECIAL] if now != null and now.has(SPECIAL) else base_special[i])
	place_guests(s.guests)
	if first and s.trail.size(): place_guests(s.trail[0].guests)
	place_moving(s.trail[0].moving if first and s.trail.size() else s.moving)
	if first: new_world(true)
	if first and s.trail.size(): first_step()
	Engine.time_scale = s.scale
	last_hp = s.hp
	last_pos = s.pos

# For one tick after a jump, a body synced to physics falls back to where it was before the jump. An animation
# that starts its next part in that tick would start from there. So make that one step for them.
var resting := []
func first_step() -> void:
	var movers := []
	for i in busy: if kinds[i] == MOVER and is_instance_valid(nodes[i]) and nodes[i].is_inside_tree() and nodes[i].sync_to_physics: movers.append(nodes[i])
	if movers.is_empty(): return
	var places := movers.map(func(n): return n.global_transform)
	for n in movers: n.sync_to_physics = false
	for t in level_tweens:
		if not t.is_valid() or not t.is_running(): continue
		t.custom_step(1.0 / Engine.physics_ticks_per_second)
		if not t.is_valid(): continue
		t.pause()
		resting.append(t)
	for i in movers.size():
		var n = movers[i]
		var to = n.global_transform
		n.global_transform = places[i]
		n.sync_to_physics = true
		if is2d: PhysicsServer2D.body_set_state(n.get_rid(), PhysicsServer2D.BODY_STATE_TRANSFORM, to)
		else: PhysicsServer3D.body_set_state(n.get_rid(), PhysicsServer3D.BODY_STATE_TRANSFORM, to)

func wake_up() -> void:
	for t in resting: if t.is_valid(): t.play()
	resting.clear()

# Something that was stood on can vanish. For one tick the player still counts as standing then, and that
# cannot be put back, because there is nothing left to stand on.
func on_nothing() -> bool:
	for i in busy:
		var n = nodes[i]
		if kinds[i] != CHARACTER or not is_instance_valid(n) or not n.is_inside_tree() or not n.is_on_floor(): continue
		var down = -n.up_direction * maxf(n.floor_snap_length, 0.12 * unit)
		if n.move_and_collide(down, true, 0.08 if is2d else 0.001) == null: return true
	return false

# Move the animations that started with the level (looping platforms, mostly) to where they were.
func rewind(s: Dictionary) -> void:
	if level_tweens.is_empty(): return
	var tps := float(Engine.physics_ticks_per_second)
	# Bodies synced to physics report their old position for a while, which confuses tweens.
	var movers := []
	for i in busy: if kinds[i] == MOVER and is_instance_valid(nodes[i]) and nodes[i].sync_to_physics: movers.append(nodes[i]); nodes[i].sync_to_physics = false
	var ready_for := false
	for i in mini(level_tweens.size(), s.tweens.size()):
		var t: Tween = level_tweens[i]
		if not t.is_valid(): continue
		if s.tweens[i] < 0: t.kill(); continue # it was over by then
		# A few ticks short, because those still have to pass before the run begins.
		var steps := roundi((s.tweens[i] - t.get_total_elapsed_time()) * tps) - frames
		if steps < 0: # it is past that point, so start over
			if not ready_for:
				ready_for = true
				for k in nodes.size(): apply_one(k, null)
			t.stop()
			t.play()
			steps = roundi(s.tweens[i] * tps) - frames
		# In the same small steps as the game itself, or the rounding turns platforms around a tick early.
		var small := 1.0 / tps
		for k in steps: t.custom_step(small)
	for n in movers: sync(n)

# ---------------------------------------------------------------- the main loop

func _physics_process(_delta: float) -> bool:
	if not ready_to_play:
		ready_to_play = true
		var extra := []
		level_path = setup.get("scene", ProjectSettings.get_setting("application/run/main_scene"))
		if level_path.begins_with("uid://"): level_path = ResourceUID.get_id_path(ResourceUID.text_to_id(level_path))
		packed = load(level_path)
		timers = load("res://gremlin_timers.gd")
		Anim = load("res://gremlin_tween.gd")
		Clock = load("res://gremlin_timer.gd")
		for a in root.get_children(): if ProjectSettings.has_setting("autoload/" + a.name): for n in walk(a, []):
			var was := {}
			for p in props_of(n): was[p] = pack_value(n.get(p), extra)
			autoload_base[str(root.get_path_to(n))] = was
		if packed == null: say({ "error": "Could not load %s." % level_path }); return true
		load_level()
		phase = "first"
		return false
	if phase == "first":
		var trouble := survey()
		if trouble != "": say({ "error": trouble }); return true
		phase = "watch"
		step_i = 0
		results = boxes.map(func(b): return [b.x, b.y, b.z])
		return false
	if phase == "watch": # see which things move by themselves
		step_i += 1
		if step_i % 20 == 0:
			for id in shape_nodes:
				if not is_instance_valid(shape_nodes[id]): continue
				var a := shape_rect(shape_nodes[id])
				if a.position.distance_to(Vector3(results[id - 1][0], results[id - 1][1], results[id - 1][2])) > 0.05:
					boxes[id - 1].moving = true
					if boxes[id - 1].kind == "ground": boxes[id - 1].kind = "mover"
		if step_i % 5 == 0: for i in marks.size():
			if not is_instance_valid(mark_nodes[i]) or not mark_nodes[i].is_inside_tree(): continue
			if not mark_nodes[i].disabled: marks[i].awake = true
			if step_i % 20 == 0 and shape_rect(mark_nodes[i]).position.distance_to(Vector3(marks[i].x, marks[i].y, marks[i].z)) > 0.05: marks[i].moving = true
		if step_i < 400: return false
		marks = marks.filter(func(m): return m.has("awake")) # never switched on by itself
		for i in marks.size(): marks[i].id = i + 1
		most_health = full_health()
		var list := things.map(func(t): return { "id": t.id, "use": t.use, "kind": t.kind })
		load_level()
		survey()
		remember_base()
		for i in things.size():
			var p := pos3(thing_nodes[i])
			list[i].merge({ "x": p.x, "y": p.y, "z": p.z })
		var g = null
		if goal:
			g = pos3(goal)
			for c in goal.get_children(): if c is CollisionShape2D or c is CollisionShape3D: g = shape_rect(c).get_center(); break
			g = { "x": g.x, "y": g.y, "z": g.z }
		var low := INF
		for b in boxes: low = minf(low, b.y)
		var errors: Array = log_catcher.take()
		say({ "info": { "tps": Engine.physics_ticks_per_second, "flat": is2d, "unit": unit, "down": is2d, "round": is_round, "radius": minf(size.x, size.z if not is2d else size.x) / 2, "height": size.y, "bottom": low - 12, "goal": g, "boxes": boxes, "things": list, "marks": marks, "maxHealth": most_health,
			"start": look(), "level": level_path, "player": str(scene.get_path_to(player)), "sees": exprs.keys().map(func(k): return "%s: %s" % [k, "%s.%s" % [exprs[k][0].name, exprs[k][1]] if not exprs[k][0] is Expression else (setup[k] if setup.get(k) else setup.learned[k])]) }, "errors": errors })
		phase = "idle"
	while phase == "idle":
		if job == null:
			job = listen()
			results = []
			queue = []
			probe.begin(job)
			log_catcher.others = []
			match job.do:
				"quit": return true
				"run": queue = [job]
				"diary": queue = [job]; diary = []; last_note = []; last_scene = 0; loads = 0; followed = null; followed_in = 0; steps = []; signs_load = -1; signs_seen = []
				"tries": queue = job.list
		if queue.is_empty():
			say({ "ok": results })
			job = null
			continue
		# Set the scene up for the next run.
		var past: bool = int(queue[0].from) > 0 and lost_for_good(snaps[int(queue[0].from)])
		if not past: start_run(queue[0])
		if past or int(queue[0].from) > 0 and broken(snaps[int(queue[0].from)]): # this moment cannot be put back any more
			if job.do == "tries": results.append(-1); queue.pop_front(); continue
			say({ "ok": { "stale": true } })
			job = null
			continue
		phase = "settle"
		settling = 0
		restarts = 0
		return false
	wake_up()
	if phase == "settle":
		# The physics needs a tick to notice where everything is, and another to get moving
		# platforms up to speed. Put everything back in place after each.
		if (current_scene != scene or not is_instance_valid(player)) and restarts < 5:
			# The last attempt ended with a scene change that only happens now. Begin again.
			restarts += 1
			start_run(queue[0])
			settling = 0
			return false
		settling += 1
		if int(queue[0].from) > 0:
			var s: Dictionary = snaps[int(queue[0].from)]
			if settling < frames and settling < s.trail.size(): replay(s.trail[settling])
			else: apply_all(s, false)
		if settling < frames: return false
		if int(queue[0].from) > 0: age = snaps[int(queue[0].from)].age
		phase = "play"
		log_catcher.take()
		away = missing()
		press_step()
		return false
	# phase "play": one tick has just been played
	if job.do == "diary":
		step_i += 1
		log_catcher.tick = step_i
		write_diary()
		probe.look()
		var left: bool = job.get("stop", false) and diary[-1][1] != level_path and diary[-1][1] != "" and step_i > diary[-1][0] + 20
		if step_i < queue[0].n and not left:
			press_step()
			return false
		say({ "ok": { "diary": diary, "ticks": step_i, "steps": steps, "signs": signs_seen, "errors": log_catcher.take(), "watched": probe.watched, "complaints": log_catcher.others, "trouble": probe.trouble, "pictures": probe.pictures, "described": probe.describe() if job.has("describe") else null, "unit": unit } })
		job = null
		finish()
		return false
	var t := look()
	step_i += 1
	if job.do == "run":
		if job.has("film"): t.append(film())
		if setup.has("debug") and job.has("film"): t[10] = hidden_state()
		trace.append(t)
		if queue[0].has("save"): for k in range(1, TRAIL + 1): if queue[0].save.has(str(step_i + k)): ticks_seen[step_i] = light(); break
		if queue[0].has("save") and queue[0].save.has(str(step_i)):
			snaps.append(save_all())
			saved[str(step_i)] = snaps.size() - 1
			# Without a few ticks before it to warm up with, sensors would still show the previous attempt.
			if snaps[-1].loose or snaps[-1].trail.size() < TRAIL: loose.append(snaps.size() - 1)
	else:
		var node := "%s|%d" % [key_of(t), t[3]]
		var done = null
		if step_i <= int(queue[0].get("skip", 0)): done = false if t[7] != "playing" else null
		elif t[7] == "won": done = job.to == "goal"
		elif t[7] != "playing" or t[8] or t[4] < queue[0].hp: done = false
		elif t[3] and node == job.to: done = true
		elif step_i >= queue[0].n: done = false
		queue[0].hp = t[4]
		if done != null: results.append(1 if done else 0); finish()
		else: press_step()
		return false
	if t[7] != "playing" or step_i >= queue[0].n + (0 if t[3] else int(queue[0].get("rest", 0))):
		var report := { "ticks": trace, "saved": saved, "loose": loose, "errors": log_catcher.take() }
		say({ "ok": report })
		job = null
		finish()
	else: press_step()
	return false

func hidden_state() -> String: # for working on Gremlin itself
	var out := []
	for i in nodes.size():
		var n = nodes[i]
		if not is_instance_valid(n) or not n.is_inside_tree(): out.append("%s:gone" % paths[i]); continue
		var s = save_one(i, [])
		if s != null: for j in s:
			var name: String = "special" if j == SPECIAL else String(props[i][j])
			if not s[j] is Transform3D: out.append("%s.%s=%s" % [paths[i], name, s[j]])
		if n is CharacterBody3D: out.append("floor=%s at=%.6v" % [n.is_on_floor(), n.position])
		if (n is Area3D or n is Area2D) and n.monitoring and n.has_overlapping_bodies(): out.append("%s touches" % paths[i])
	for i in level_tweens.size(): if level_tweens[i].is_valid(): out.append("tween%d=%.4f" % [i, level_tweens[i].get_total_elapsed_time()])
	var places := newcomers().filter(matters).map(func(n): return "%.2v %s" % [n.position, n.get_meta("x", "")] if n is Node2D or n is Node3D else n.name)
	places.sort()
	for i in places.size(): out.append("guest%d=%s" % [i, places[i]])
	for i in Anim.all.size(): out.append("anim%d=%.3f %s %s" % [i, Anim.all[i].total, Anim.all[i].running, Anim.all[i].dead])
	for i in Clock.all.size(): out.append("clock%d=%.3f" % [i, Clock.all[i].time_left])
	return " ; ".join(out)

func film() -> Array: # where the moving things are, for replays
	var out := []
	for id in shape_nodes:
		if not boxes[id - 1].moving: continue
		var n = shape_nodes[id]
		if not is_instance_valid(n) or n.disabled: continue
		var a := shape_rect(n)
		var row := [id, snappedf(a.position.x, 0.01), snappedf(a.position.y, 0.01), snappedf(a.position.z, 0.01)]
		var b: Dictionary = boxes[id - 1]
		if (a.size - Vector3(b.w, b.h, b.d)).length() > 0.05: row.append_array([snappedf(a.size.x, 0.01), snappedf(a.size.y, 0.01), snappedf(a.size.z, 0.01)]) # it grew or shrank
		out.append(row)
	for i in marks.size():
		if not marks[i].moving or not is_instance_valid(mark_nodes[i]) or not mark_nodes[i].is_inside_tree(): continue
		var a := shape_rect(mark_nodes[i])
		out.append([10000 + marks[i].id, snappedf(a.position.x, 0.01), snappedf(a.position.y, 0.01), snappedf(a.position.z, 0.01)])
	var words := [] # numbers on the screen
	for n in walk(get_root(), []): if (n is Label or n is RichTextLabel) and n.is_visible_in_tree() and words.size() < 20: words.append([str(n.get_path()), n.text])
	if words: out.append([-2, words])
	if job.has("looks"): out.append([-3, looks(job.looks)])
	if is2d: # what the camera shows
		var r: Rect2 = get_root().get_canvas_transform().affine_inverse() * get_root().get_visible_rect()
		out.append([-4] + [r.position.x, -r.end.y, r.end.x, -r.position.y].map(func(v): return snappedf(v / unit, 0.01)))
		return out
	var eye := get_root().get_camera_3d()
	if eye and eye.projection == Camera3D.PROJECTION_PERSPECTIVE:
		var p: Vector3 = eye.global_position / unit
		var row := [-1, snappedf(p.x, 0.01), snappedf(p.y, 0.01), snappedf(p.z, 0.01)]
		var box := get_root().get_visible_rect().size
		var wide := eye.fov if eye.keep_aspect == Camera3D.KEEP_WIDTH else rad_to_deg(2.0 * atan(tan(deg_to_rad(eye.fov) / 2.0) * box.x / box.y))
		var tall := eye.fov if eye.keep_aspect == Camera3D.KEEP_HEIGHT else rad_to_deg(2.0 * atan(tan(deg_to_rad(eye.fov) / 2.0) * box.y / box.x))
		for v in [-eye.global_basis.z.normalized(), eye.global_basis.y.normalized()]: for k in 3: row.append(snappedf(v[k], 0.001))
		out.append(row + [snappedf(wide, 0.1), snappedf(tall, 0.1)])
	return out

# What some things look like right now, boiled down to a number. It says if anything about them can be seen
# (or heard) changing before they hurt, and if something looks solid that is not. `ids` as in film().
func looks(ids: Array) -> Array:
	return ids.map(func(id): return [int(id), look_of(mark_nodes[int(id) - 10001] if id > 10000 else shape_nodes.get(int(id)))])

func whole_thing(shape: Node) -> Node: # a shape is usually part of something bigger
	var top: Node = shape.get_parent()
	var p := top
	while p != null and p != scene:
		if p.scene_file_path != "": return p
		p = p.get_parent()
	while top.get_parent() != null and top.get_parent() != scene and top.get_parent().get_script() != null: top = top.get_parent()
	return top

func look_of(shape) -> int:
	if not is_instance_valid(shape) or not shape.is_inside_tree(): return 0
	var out := []
	for n in walk(whole_thing(shape), []):
		if n is AudioStreamPlayer or n is AudioStreamPlayer2D or n is AudioStreamPlayer3D:
			if n.playing: out.append("sound")
			continue
		if not (n is CanvasItem or n is Node3D) or not n.is_visible_in_tree(): continue
		var from := out.size()
		if n is CanvasItem:
			if n.get_script() != null and n.get_script().get_script_method_list().any(func(m): return m.name == "_draw"): out.append(step_i) # it draws itself, so nobody knows
			if n is Sprite2D: out.append_array([n.frame, n.texture, n.flip_h])
			elif n is AnimatedSprite2D: out.append_array([n.animation, n.frame])
			elif n is CPUParticles2D or n is GPUParticles2D: out.append(n.emitting)
			elif n is Light2D: out.append_array([n.enabled, snappedf(n.energy, 0.02), n.color])
			elif n is Polygon2D or n is ColorRect: out.append(n.color)
			elif n is Line2D: out.append_array([n.default_color, n.width, n.points.size()])
			elif n is Label: out.append(n.text)
			elif not (n is MeshInstance2D or n is Control or n is TileMapLayer): continue
			var tint: Color = n.modulate * n.self_modulate
			for v in [tint.r, tint.g, tint.b, tint.a]: out.append(snappedf(v, 0.04))
			out.append_array(paint_of(n.material))
			var t: Transform2D = n.get_global_transform()
			for v in [t.origin / unit, t.x, t.y]: out.append(v.snapped(Vector2(0.02, 0.02)))
		elif n is VisualInstance3D:
			if n is Light3D: out.append_array([snappedf(n.light_energy, 0.02), n.light_color])
			elif n is AnimatedSprite3D: out.append_array([n.animation, n.frame])
			elif n is Sprite3D: out.append_array([n.frame, n.texture])
			elif n is CPUParticles3D or n is GPUParticles3D: out.append(n.emitting)
			if n is SpriteBase3D or n is Label3D: out.append(n.modulate)
			if n is GeometryInstance3D:
				out.append(snappedf(n.transparency, 0.04)); out.append_array(paint_of(n.material_override))
				if n is MeshInstance3D and n.mesh: for i in n.mesh.get_surface_count(): out.append_array(paint_of(n.get_active_material(i)))
			var t: Transform3D = n.global_transform
			for v in [t.origin / unit, t.basis.x, t.basis.y]: out.append(v.snapped(Vector3(0.02, 0.02, 0.02)))
		if out.size() > from: out.append(str(n.name))
	return hash(out) if out else 0

func paint_of(m) -> Array: # a material that is changed while playing
	if m is BaseMaterial3D: return [m.get_instance_id(), m.albedo_color, m.emission_enabled, m.emission, snappedf(m.emission_energy_multiplier, 0.05)]
	if m is ShaderMaterial and m.shader: return [m.get_instance_id()] + m.shader.get_shader_uniform_list().map(func(u): return m.get_shader_parameter(u.name))
	return [m.get_instance_id()] if m else []

func signs() -> Array: # everything on the screen that does not belong to the level itself: labels and icons
	var out := []
	for n in walk(get_root(), []): if (n is Label or n is RichTextLabel or n is TextureRect) and n.is_visible_in_tree() and n.modulate.a * n.self_modulate.a > 0.05 and out.size() < 60: out.append([str(n.get_path()), "" if n is TextureRect else n.text])
	return out

# What happens in the game as a whole: which scene, how much health, how many lives. Unlike a run,
# this carries on after the level is won or lost.
var diary := []
var last_note := []
var last_scene := 0
var loads := 0
func write_diary() -> void:
	if current_scene != null and current_scene.get_instance_id() != last_scene:
		if last_scene: loads += 1
		last_scene = current_scene.get_instance_id()
		if loads > 0 and current_scene.scene_file_path == level_path: # started over
			scene = current_scene
			survey()
	var path: String = current_scene.scene_file_path if current_scene else ""
	var note := [path, loads, value("health", null), value("lives", null), value("score", null)]
	if note != last_note: diary.append([step_i] + note)
	last_note = note
	if job.get("signs", false): # what the screen says, a moment after each time a level is loaded
		if signs_load != loads: signs_load = loads; signs_from = step_i
		if step_i - signs_from == 45: signs_seen.append([loads, signs()])
	# Follow the player into the next level too.
	if not job.get("follow", false): return
	if loads > 0 and current_scene != null and followed_in != current_scene.get_instance_id():
		followed_in = current_scene.get_instance_id()
		var all := walk(current_scene, [])
		followed = find_player(all) if is_instance_valid(current_scene) else null
	if loads > 0 and is_instance_valid(followed) and followed.is_inside_tree():
		var p := pos3(followed) + foot
		steps.append([step_i, snappedf(p.x, 0.01), snappedf(p.y, 0.01), snappedf(p.z, 0.01)])
var signs_load := -1
var signs_from := 0
var signs_seen := []
var followed = null
var followed_in := 0
var steps := []

func key_of(t: Array) -> String: # what has been opened up so far
	var keys := ""
	for i in things.size(): if things[i].use == "key" and str(i + 1) + "," in t[6]: keys += "k%d" % (i + 1)
	return str(t[9]) + keys

func start_run(q: Dictionary) -> void:
	wake_up()
	frames = 2
	ticks_seen = {}
	if int(q.from) == 0 or not can_stay(snaps[int(q.from)]):
		load_level()
		survey()
	if int(q.from) > 0:
		var s: Dictionary = snaps[int(q.from)]
		age = s.age - s.trail.size()
		frames = maxi(1, s.trail.size())
		tidy_up(s)
		press(s.trail[0].held if s.trail.size() else s.held)
		jumping = true
		apply_all(s, true)
		if s.trail.size(): press_again(s.trail[0])
		jumping = false
		for i in s.trail.size(): ticks_seen[i - s.trail.size()] = s.trail[i].duplicate()
		ticks_seen[0] = light_of(s)
	else:
		press([])
		snaps.resize(maxi(snaps.size(), 1))
		ticks_seen[0] = { "nodes": {}, "extra": [], "held": [], "press": [false, []], "guests": [], "moving": save_moving() }
	things_old = true
	shapes_old = true
	step_i = 0
	trace = []
	saved = {}
	loose = []
	q.n = 0
	q.hp = last_hp
	for a in q.acts: q.n += int(a[1])
	q.at = 0
	q.left = int(q.acts[0][1]) if q.acts.size() else 0
	q.fresh = true

# Luck depends on how long ago the level began, so that it is the same every time.
func luck() -> void:
	age += 1
	seed(hash(age))

func press_step() -> void:
	var q: Dictionary = queue[0]
	if not probe.pokes.is_empty(): probe.poke(step_i)
	probe.aim(step_i + 1)
	var buttons: Array = job.buttons if job.get("buttons") != null else setup.buttons
	luck()
	while q.left <= 0 and q.at < q.acts.size() - 1:
		q.at += 1
		q.left = int(q.acts[q.at][1])
		q.fresh = true
	if q.left <= 0: press([]); return
	var a := int(q.acts[q.at][0])
	var first: bool = q.fresh and a >= 1000
	if first: press([]) # let go of everything first
	if ticks_seen.has(step_i): ticks_seen[step_i].press = [first, buttons[a % 1000]]
	q.fresh = false
	q.left -= 1
	press(buttons[a % 1000])

var frames := 2 # how many ticks pass before a run begins
func replay(w: Dictionary) -> void:
	go_back(w)
	press_again(w)

func press_again(w: Dictionary) -> void:
	luck()
	if w.press[0]: press([])
	press(w.press[1])

func finish() -> void:
	queue.pop_front()
	phase = "idle"

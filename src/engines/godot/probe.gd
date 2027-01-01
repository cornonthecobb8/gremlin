# For experiments: describes everything in a level, watches any value, and changes things on purpose.
# All places here are the game's own coordinates, not Gremlin's meters. (In 2D, y points down in Godot.)
extends RefCounted

var b # the bridge
var eyes := [] # what to look at after every tick
var watched := []
var trouble = null
var pokes := []
var shots := {}      # after which ticks to take a picture
var pictures := []   # [[tick, file, feet on the picture, head on the picture], ...]
var due := 0
var album := ""
var view = null      # for pictures from somewhere else: { turn, tilt (degrees), zoom (times as far away) }
var turned = null    # where the camera is for this one picture

func _init(bridge) -> void: b = bridge

func begin(job: Dictionary) -> void:
	watched = []
	trouble = null
	pokes = job.get("pokes", []) if job.get("pokes") != null else []
	eyes = job.get("watch", []) if job.get("watch") != null else []
	shots = {}
	pictures = []
	due = 0
	for t in job.get("shots", []) if job.get("shots") != null else []: shots[int(t)] = true
	album = str(job.get("album", ""))
	view = job.get("view")
	if b.setup.has("draw"): RenderingServer.render_loop_enabled = false

# ---------------------------------------------------------------- pictures

# Called before every tick. Only what comes shortly before a picture has to be drawn.
func aim(tick: int) -> void:
	if not b.setup.has("draw"): return
	stay_away()
	if shots.has(tick): due = tick
	var soon := false
	for t in shots: if t >= tick and t < tick + 60: soon = true; break
	RenderingServer.render_loop_enabled = soon

# The window is far outside the screen. A game that switches to full screen should not end up in front of somebody.
func stay_away() -> void:
	if DisplayServer.window_get_mode() != DisplayServer.WINDOW_MODE_WINDOWED: DisplayServer.window_set_mode(DisplayServer.WINDOW_MODE_WINDOWED)
	if DisplayServer.window_get_position().x > -5000: DisplayServer.window_set_position(Vector2i(-12000, -12000))

# Just before a picture is drawn, the camera is moved for that one picture only. The game does not notice.
func before() -> void:
	turned = null
	var p = hero()
	var camera = b.root.get_camera_3d() if not b.is2d else null
	if due == 0 or view == null or p == null or camera == null: return
	var middle: Vector3 = p.global_position + low() + Vector3(0, b.size.y * b.unit / 2, 0)
	var was: Transform3D = camera.get_camera_transform()
	var side := Basis(Vector3.UP, deg_to_rad(float(view.get("turn", 0))))
	var tip := Basis(was.basis.x.normalized(), deg_to_rad(-float(view.get("tilt", 0))))
	turned = Transform3D(side * tip * was.basis, middle + side * tip * (was.origin - middle) * float(view.get("zoom", 1)))
	RenderingServer.camera_set_transform(camera.get_camera_rid(), turned)

func drawn() -> void: # a frame is ready
	if due == 0: return
	var image: Image = b.root.get_texture().get_image()
	if image == null: return
	image.convert(Image.FORMAT_RGB8)
	var file := "%s/%05d.png" % [album, due]
	image.save_png(file)
	pictures.append([due, file, on_screen(low()), on_screen(low() + (Vector2(0, -b.size.y * b.unit) if b.is2d else Vector3(0, b.size.y * b.unit, 0)))])
	due = 0
	if turned != null:
		var camera = b.root.get_camera_3d()
		if camera != null: RenderingServer.camera_set_transform(camera.get_camera_rid(), camera.get_camera_transform())
		turned = null

# Where in the picture is this part of the player? Null if it is behind the camera.
func on_screen(part):
	var p = hero()
	if p == null: return null
	var v: Viewport = p.get_viewport()
	var at: Vector2
	if b.is2d: at = p.get_global_transform_with_canvas().origin + p.get_canvas_transform().basis_xform(part)
	else:
		var camera := v.get_camera_3d()
		if camera == null: return null
		if turned != null:
			var q: Vector3 = turned.affine_inverse() * (p.global_position + part)
			var flat: Vector4 = camera.get_camera_projection() * Vector4(q.x, q.y, q.z, 1)
			if flat.w <= 0: return null
			at = Vector2(flat.x / flat.w + 1, 1 - flat.y / flat.w) / 2 * v.get_visible_rect().size
		elif camera.is_position_behind(p.global_position + part): return null
		else: at = camera.unproject_position(p.global_position + part)
	at = v.get_screen_transform() * at
	return [snappedf(at.x, 0.1), snappedf(at.y, 0.1)]

func hero(): # the player, also after another level was loaded
	if b.followed != null and is_instance_valid(b.followed) and b.followed.is_inside_tree() and b.loads > 0: return b.followed
	return b.player if is_instance_valid(b.player) and b.player.is_inside_tree() else null

func look() -> void:
	if eyes.is_empty(): return
	watched.append(eyes.map(func(e): return see(e)))

func see(e: String):
	if e == "@feet":
		var p = hero()
		return show(p.global_position + low()) if p != null else null
	if e == "@scene": return b.current_scene.scene_file_path.get_file().get_basename() if is_instance_valid(b.current_scene) else ""
	if e == "@eye": # the camera
		var eye = b.root.get_camera_3d()
		return show(eye.global_position) if eye != null and not b.is2d else null
	if e == "@pose": return pose()
	if e == "@numbers": return numbers()
	if e == "@hidden": return hidden()
	if e.begins_with("@own "): return own(node(e.substr(5)))
	if e.begins_with("@at "):
		var n = node(e.substr(4))
		return show(n.global_position) if n != null and (n is Node2D or n is Node3D) else null
	if e == "@timeScale": return 0.0 if b.paused else Engine.time_scale
	var r = find(e)
	return "?? " + r[1] if r[1] != "" else show(r[0])

# What the character looks like: where its parts are, which pictures they show, their color, and what can be seen.
# Which way it faces does not count, so that looking left is the same as looking right.
func pose():
	var p = hero()
	if p == null: return null
	var nums := []
	var words := []
	var count := 0
	for n in b.walk(p, []):
		if not (n is CanvasItem or n is Node3D) or n is CollisionShape2D or n is CollisionShape3D or n is CollisionPolygon2D or n is CollisionPolygon3D or n is CollisionObject2D and n != p or n is CollisionObject3D and n != p: continue
		if n is Camera2D or n is Camera3D or n is RayCast2D or n is RayCast3D or n is Light3D or n is Light2D or n is Marker2D or n is Marker3D or n is GPUParticles2D or n is GPUParticles3D or n is CPUParticles2D or n is CPUParticles3D or n is AudioStreamPlayer2D or n is AudioStreamPlayer3D or n is Decal: continue
		count += 1
		if count > 60: break
		words.append("x" if n.is_visible_in_tree() else "-")
		if n is Sprite2D or n is Sprite3D: words.append("%s %d" % [n.texture.resource_path.get_file() if n.texture else "", n.frame])
		if n is AnimatedSprite2D or n is AnimatedSprite3D: words.append("%s %d" % [n.animation, n.frame])
		if n is CanvasItem: var c: Color = n.modulate * n.self_modulate; nums.append_array([c.r, c.g, c.b, c.a])
		if n is GeometryInstance3D: nums.append(n.transparency)
		var first: bool = n == p or n.get_parent() == p
		if n is Node2D:
			nums.append_array([absf(n.scale.x), absf(n.scale.y)])
			if n != p: nums.append_array([absf(n.position.x) / b.unit, n.position.y / b.unit, absf(n.rotation) if first else n.rotation])
		if n is Node3D:
			var s: Vector3 = n.basis.get_scale()
			nums.append_array([s.x, s.y, s.z])
			if n != p: nums.append_array([n.position.y / b.unit, n.rotation.x, n.rotation.z])
			if not first: nums.append_array([n.position.x / b.unit, n.position.z / b.unit, n.rotation.y])
		if n is Skeleton3D:
			for i in mini(n.get_bone_count(), 60):
				var q: Quaternion = n.get_bone_pose_rotation(i)
				nums.append_array([q.x, q.y, q.z, q.w])
	return { "numbers": nums.map(func(v): return snappedf(v, 0.001) if is_finite(v) else 0.0), "words": " ".join(words) }

# Every number and yes/no in the game's scripts, by an expression that reads it. For things that exist more than once,
# only those of the player.
func numbers() -> Dictionary:
	var out := {}
	var p = hero()
	var here = b.current_scene
	if not is_instance_valid(here): return out
	var many := {}
	var all: Array = b.walk(here, [])
	for n in all: if n.get_script(): many[n.get_script()] = many.get(n.get_script(), 0) + 1
	for a in b.autoloads(): all.append_array(b.walk(a, []))
	for n in all:
		var s = n.get_script()
		if s == null or s.resource_path.contains("gremlin_"): continue
		var from := ""
		if n == p: from = "player"
		elif p != null and p.is_ancestor_of(n): from = "player.get_node(\"%s\")" % p.get_path_to(n)
		elif n == here: from = "scene"
		elif here.is_ancestor_of(n):
			if many[s] > 1: continue
			from = "scene.get_node(\"%s\")" % here.get_path_to(n)
		else:
			var top: Node = n
			while top.get_parent() != b.root: top = top.get_parent()
			from = str(top.name) if top == n else "%s.get_node(\"%s\")" % [top.name, top.get_path_to(n)]
		for q in n.get_property_list(): if q.usage & PROPERTY_USAGE_SCRIPT_VARIABLE:
			var v = n.get(q.name)
			if v is int or v is bool: out["%s.%s" % [from, q.name]] = v
			elif v is float: out["%s.%s" % [from, q.name]] = num(v)
	return out

# The numbers and yes/no values of one thing and its parts, by their names.
func own(n) -> Dictionary:
	var out := {}
	if n == null: return out
	for q in [n] + n.find_children("*", "", true, false): if q.get_script() != null:
		for p in q.get_property_list(): if p.usage & PROPERTY_USAGE_SCRIPT_VARIABLE:
			var v = q.get(p.name)
			if (v is bool or v is int) and not p.name in out: out[p.name] = v
	return out

var faces := {} # mesh -> its triangles
# What is between the camera and the player? Only in 3D.
func hidden():
	var p = hero()
	var eye = b.root.get_camera_3d()
	if b.is2d or p == null or eye == null: return null
	var from: Vector3 = eye.global_position
	var to: Vector3 = p.global_position + low() + Vector3(0, b.size.y * b.unit * 0.6, 0)
	var ask := PhysicsRayQueryParameters3D.create(from, to)
	if p is CollisionObject3D: ask.exclude = [p.get_rid()]
	var hit: Dictionary = p.get_world_3d().direct_space_state.intersect_ray(ask)
	if not hit.is_empty() and hit.collider is Node and not p.is_ancestor_of(hit.collider) and b.opaque(hit.collider): return str(b.current_scene.get_path_to(hit.collider))
	for n in b.current_scene.find_children("*", "MeshInstance3D", true, false): # pictures without anything solid hide things too
		if n.mesh == null or not n.is_visible_in_tree() or p.is_ancestor_of(n): continue
		var back: Transform3D = n.global_transform.affine_inverse()
		if n.get_aabb().intersects_segment(back * from, back * to) == null or not b.opaque(n): continue
		if not n.mesh in faces: faces[n.mesh] = n.mesh.generate_triangle_mesh()
		if faces[n.mesh] != null and not faces[n.mesh].intersect_segment(back * from, back * to).is_empty(): return str(b.current_scene.get_path_to(n))
	return null

func low(): # from the player's origin to the feet
	return Vector2(b.foot.x, -b.foot.y) * b.unit if b.is2d else b.foot * b.unit

# "@Spring3@.power" starts at a node with that name or path. Anything else is an expression with player, scene, goal and the autoloads.
func find(text: String) -> Array: # [value, what went wrong]
	var names := ["player", "scene", "goal", "tree", "Engine", "Input", "InputMap", "ProjectSettings", "AudioServer"]
	var vals := [hero(), b.current_scene, b.goal if is_instance_valid(b.goal) else null, b, Engine, Input, InputMap, ProjectSettings, AudioServer]
	for a in b.autoloads(): names.append(str(a.name)); vals.append(a)
	while text.contains("@"):
		var from := text.find("@")
		var to := text.find("@", from + 1)
		if to < 0: return [null, "\"%s\" needs a second @ after the name" % text]
		var name := text.substr(from + 1, to - from - 1)
		var n = node(name)
		if n == null: return [null, "there is no node called \"%s\" now" % name]
		var word := "thing%d_" % names.size()
		names.append(word); vals.append(n)
		text = text.substr(0, from) + word + text.substr(to + 1)
	var e := Expression.new()
	if e.parse(text, names) != OK: return [null, e.get_error_text()]
	var v = e.execute(vals, b.current_scene, false)
	return [null, e.get_error_text()] if e.has_execute_failed() else [v, ""]

func node(name: String):
	if not is_instance_valid(b.current_scene): return null
	var n = b.current_scene.get_node_or_null(NodePath(name))
	if n == null and name.begins_with("/root/"): n = b.root.get_node_or_null(NodePath(name))
	if n == null:
		for q in b.walk(b.root, []): if str(q.name) == name: return q
	return n

# ---------------------------------------------------------------- changing things on purpose

func poke(step: int) -> void:
	for p in pokes: if int(p[0]) == step: change(p[1])

func change(q: Dictionary) -> void:
	var p = hero()
	if q.has("place") and p != null:
		var a: Array = q.place
		var at = Vector2(a[0], a[1]) if b.is2d else Vector3(a[0], a[1], a[2] if a.size() > 2 else p.global_position.z)
		p.global_position = at - low()
		if "velocity" in p: p.velocity = p.velocity * 0.0
		if p is RigidBody2D or p is RigidBody3D:
			p.linear_velocity = p.linear_velocity * 0.0
			var server = PhysicsServer2D if b.is2d else PhysicsServer3D
			server.body_set_state(p.get_rid(), 0, p.global_transform)
		p.reset_physics_interpolation()
		b.last_pos = b.pos3(p) + b.foot
	for k in q.get("set", {}):
		var cut: int = k.rfind(".")
		var r := find(k.substr(0, cut))
		if r[1] == "" and typeof(r[0]) in [TYPE_VECTOR2, TYPE_VECTOR3, TYPE_COLOR]: # a part of a value, such as player.velocity.y
			var whole = r[0]
			var up_to: int = k.rfind(".", cut - 1)
			var owner := find(k.substr(0, up_to))
			if k.substr(cut + 1) in ["x", "y", "z", "r", "g", "b", "a"] and owner[0] is Object:
				whole[k.substr(cut + 1)] = float(q.set[k])
				owner[0].set(k.substr(up_to + 1, cut - up_to - 1), whole)
				continue
		if r[1] != "" or not r[0] is Object: trouble = "%s: %s" % [k, r[1] if r[1] != "" else "that is not an object"]; continue
		var name: String = k.substr(cut + 1)
		if not name in r[0]: trouble = "%s has no \"%s\"" % [k.substr(0, cut), name]; continue
		var was = r[0].get(name)
		var v = q.set[k]
		if v is String and v.begins_with("="):
			var got := find(v.substr(1))
			if got[1] != "": trouble = "%s: %s" % [v, got[1]]; continue
			v = got[0]
		elif v is String and was != null and not (was is String or was is StringName or was is NodePath): trouble = "%s is not a text. To use the value of something else, write \"=%s\"" % [k, v]; continue
		if v is Array and was is Vector2: v = Vector2(v[0], v[1])
		elif v is Array and was is Vector3: v = Vector3(v[0], v[1], v[2])
		elif was is int and v is float: v = int(v)
		r[0].set(name, v)
	for c in q.get("call", []):
		var r := find(c)
		if r[1] != "": trouble = "%s: %s" % [c, r[1]]

# ---------------------------------------------------------------- describing

func num(f: float): return snappedf(f, 0.001) if is_finite(f) else str(f)
func show(v, deep := 0):
	if v == null: return null
	if v is Object:
		if not is_instance_valid(v): return "gone"
		if v is Node: return "-> %s" % (b.current_scene.get_path_to(v) if is_instance_valid(b.current_scene) and v.is_inside_tree() else v.name)
		if v is Resource: return "%s %s" % [v.get_class(), v.resource_path.get_file() if v.resource_path != "" and not v.resource_path.contains("::") else v.resource_name]
		return v.get_class()
	match typeof(v):
		TYPE_BOOL, TYPE_INT, TYPE_STRING: return v
		TYPE_FLOAT: return num(v)
		TYPE_VECTOR2, TYPE_VECTOR2I: return [num(v.x), num(v.y)]
		TYPE_VECTOR3, TYPE_VECTOR3I: return [num(v.x), num(v.y), num(v.z)]
		TYPE_COLOR: return "#" + v.to_html()
		TYPE_RECT2, TYPE_AABB: return [show(v.position), show(v.end)]
		TYPE_NODE_PATH, TYPE_STRING_NAME: return str(v)
		TYPE_CALLABLE: return "calls %s" % v.get_method()
		TYPE_DICTIONARY:
			if deep > 1: return "%d entries" % v.size()
			var out := {}
			for k in v.keys().slice(0, 12): out[str(k)] = show(v[k], deep + 1)
			return out
	if v is Array or typeof(v) >= TYPE_PACKED_BYTE_ARRAY:
		if deep > 1: return "%d items" % v.size()
		var out := []
		for i in mini(v.size(), 12): out.append(show(v[i], deep + 1))
		if v.size() > 12: out.append("... %d in total" % v.size())
		return out
	return str(v)

func layers(bits: int, kind: String) -> String: # collision layers, with their names if they have any
	var out := []
	for i in 32: if bits & (1 << i):
		var name = ProjectSettings.get_setting("layer_names/%s_physics/layer_%d" % ["2d" if b.is2d else "3d", i + 1], "")
		out.append(name if name else str(i + 1))
	return "%s %s" % [kind, "+".join(out) if out.size() else "none"]

func box_of(n: Node) -> Array: # [min, max] of a collision shape
	if b.is2d:
		var r: Rect2
		if n is CollisionPolygon2D:
			if n.polygon.is_empty(): return []
			r = Rect2(n.polygon[0], Vector2.ZERO)
			for p in n.polygon: r = r.expand(p)
		elif n.shape == null: return []
		else: r = n.shape.get_rect()
		r = n.global_transform * r
		return [[num(r.position.x), num(r.position.y), 0], [num(r.end.x), num(r.end.y), 0]]
	var a: AABB
	if n is CollisionPolygon3D:
		for p in n.polygon: a = AABB(Vector3(p.x, p.y, -n.depth / 2), Vector3(0, 0, n.depth)) if a.size == Vector3.ZERO else a.expand(Vector3(p.x, p.y, 0))
	elif n.shape == null: return []
	elif n.shape is BoxShape3D: a = AABB(-n.shape.size / 2, n.shape.size)
	else: a = n.shape.get_debug_mesh().get_aabb()
	a = n.global_transform * a
	return [show(a.position), show(a.end)]

func picture(n: Node): # what is drawn here
	var look := { "type": n.get_class() }
	if b.is2d:
		var r = null
		if n is Sprite2D: r = n.get_rect(); look.picture = n.texture.resource_path.get_file() if n.texture else "none"
		elif n is AnimatedSprite2D:
			var t = n.sprite_frames.get_frame_texture(n.animation, 0) if n.sprite_frames and n.sprite_frames.has_animation(n.animation) else null
			if t: r = Rect2((-t.get_size() / 2 if n.centered else Vector2.ZERO) + n.offset, t.get_size())
			look.picture = str(n.animation) if n.sprite_frames else "none"
		elif n is Polygon2D and n.polygon.size():
			r = Rect2(n.polygon[0], Vector2.ZERO)
			for p in n.polygon: r = r.expand(p)
			look.color = show(n.color)
		elif n is Line2D and n.points.size():
			r = Rect2(n.points[0], Vector2.ZERO)
			for p in n.points: r = r.expand(p)
			look.color = show(n.default_color)
		elif n is ColorRect or n is TextureRect or n is NinePatchRect: r = Rect2(Vector2.ZERO, n.size)
		if r == null: return null
		if n is ColorRect: look.color = show(n.color)
		var g: Rect2 = n.get_global_transform() * r
		look.min = [num(g.position.x), num(g.position.y), 0]; look.max = [num(g.end.x), num(g.end.y), 0]
		if n.modulate != Color.WHITE: look.color = "%s tinted %s" % [look.get("color", ""), show(n.modulate)]
	else:
		if not n is GeometryInstance3D or n is Label3D or (n is CSGShape3D and not n.is_root_shape()): return null
		var g: AABB = n.global_transform * n.get_aabb()
		look.min = show(g.position); look.max = show(g.end)
		var skin = n.material_override
		if n is MeshInstance3D and n.mesh:
			look.picture = n.mesh.get_class()
			if skin == null and n.mesh.get_surface_count() > 0: skin = n.get_active_material(0)
		if n is CSGPrimitive3D and skin == null and "material" in n: skin = n.material
		if skin is BaseMaterial3D:
			look.color = show(skin.albedo_color)
			if skin.transparency != BaseMaterial3D.TRANSPARENCY_DISABLED: look.mask = "see-through"
		var also := [] # what only shows from some distance, or when something is in front of it
		for m in ([skin] if n.material_override or not (n is MeshInstance3D and n.mesh) else range(n.mesh.get_surface_count()).map(func(i): return n.get_active_material(i))): if m is BaseMaterial3D:
			if m.no_depth_test: look.through = true
			if m.distance_fade_mode != BaseMaterial3D.DISTANCE_FADE_DISABLED: look.fade = [num(m.distance_fade_min_distance), num(m.distance_fade_max_distance)]
		if look.has("through"): also.append("drawn in front of everything")
		if look.has("fade"): also.append("fades with the distance to the camera: invisible at %s, solid at %s" % look.fade)
		if n.visibility_range_end > 0: also.append("only visible up to %s from the camera" % num(n.visibility_range_end))
		if n.visibility_range_begin > 0: also.append("only visible from %s from the camera" % num(n.visibility_range_begin))
		if n.cast_shadow == GeometryInstance3D.SHADOW_CASTING_SETTING_OFF: also.append("no shadow")
		if also.size(): look.also = ", ".join(also)
		if n.transparency > 0: look.mask = "%d%% transparent" % int(n.transparency * 100)
	if not n.is_visible_in_tree(): look.off = true
	if n is CanvasItem and n.z_index != 0: look.order = n.z_index
	return look

var paths := RegEx.create_from_string("\\$([A-Za-z_][\\w/]*|%[A-Za-z_]\\w*)|\\$\"([^\"]+)\"|\\bget_node\\(\"([^\"]+)\"\\)")
func describe() -> Array:
	var out := []
	var all: Array = b.walk(b.current_scene, [])
	for a in b.autoloads(): all.append_array(b.walk(a, []))
	for n in all:
		var in_scene: bool = b.current_scene == n or b.current_scene.is_ancestor_of(n)
		if n is CollisionShape2D or n is CollisionShape3D or n is CollisionPolygon2D or n is CollisionPolygon3D: continue # listed with their owner
		var o := { "path": str(b.current_scene.get_path_to(n)) if in_scene else str(n.get_path()), "name": str(n.name), "at": show(n.global_position) if (n is Node2D or n is Node3D) and n.is_inside_tree() else [0, 0, 0] }
		if n is Node2D or n is Node3D: o.local = show(n.position); o.localTurn = show(n.rotation_degrees)
		var plain := o.size()
		if o.at.size() == 2: o.at.append(0)
		if n == b.player: o.player = true
		if n == b.goal: o.goal = true
		var groups: Array = n.get_groups().filter(func(g): return not str(g).begins_with("_")).map(func(g): return str(g))
		if groups.size(): o.tag = "+".join(groups)
		if n is Node3D and n.global_rotation_degrees.length() > 0.05: o.turn = show(n.global_rotation_degrees)
		if n is Node2D and absf(n.global_rotation_degrees) > 0.05: o.turn = num(n.global_rotation_degrees)
		if (n is Node3D and (n.global_basis.get_scale() - Vector3.ONE).length() > 0.002) or (n is Node2D and (n.global_scale - Vector2.ONE).length() > 0.002): o.scale = show(n.global_basis.get_scale() if n is Node3D else n.global_scale)
		if n is Node3D or n is CanvasItem: if not n.is_visible_in_tree(): o.off = true
		if n.process_mode == Node.PROCESS_MODE_DISABLED: o.more = "processing is off"
		if n is CollisionObject2D or n is CollisionObject3D:
			o.body = n.get_class()
			o.layer = "%s, %s" % [layers(n.collision_layer, "on"), layers(n.collision_mask, "sees")]
			if (n is Area2D or n is Area3D) and not n.monitoring: o.body += ", monitoring OFF"
			if (n is RigidBody2D or n is RigidBody3D): o.body += ", gravity %s%s" % [num(n.gravity_scale), ", frozen" if n.freeze else ""]
			if "constant_linear_velocity" in n and n.constant_linear_velocity.length() > 0: o.body += ", moves things at %s" % [show(n.constant_linear_velocity)]
			if "physics_material_override" in n and n.physics_material_override: o.body += ", friction %s bounce %s" % [num(n.physics_material_override.friction), num(n.physics_material_override.bounce)]
			o.shapes = []
			for c in n.get_children(): if c is CollisionShape2D or c is CollisionShape3D or c is CollisionPolygon2D or c is CollisionPolygon3D:
				var where := box_of(c)
				if where.is_empty(): o.shapes.append({ "type": "%s WITHOUT A SHAPE" % c.get_class(), "min": o.at, "max": o.at }); continue
				var s := { "type": c.shape.get_class() if "shape" in c else c.get_class(), "min": where[0], "max": where[1] }
				if n is Area2D or n is Area3D: s.trigger = true
				if c.disabled: s.off = true
				if b.is2d and c.one_way_collision: s.effector = true
				o.shapes.append(s)
			if o.shapes.is_empty(): o.more = "no collision shape"
		if n is CSGShape3D and n.is_root_shape(): o.shapes = [{ "type": "CSG", "min": show((n.global_transform * n.get_aabb()).position), "max": show((n.global_transform * n.get_aabb()).end) }] if n.use_collision else []
		if n is GridMap: o.shapes = b.boxes.filter(func(q): return q.key.begins_with(o.path + "@")).map(func(q): return { "type": "GridMap", "min": [num(q.x * b.unit), num(q.y * b.unit), num(q.z * b.unit)], "max": [num((q.x + q.w) * b.unit), num((q.y + q.h) * b.unit), num((q.z + q.d) * b.unit)] })
		if n is TileMapLayer:
			o.tiles = tiles(n)
			if n.collision_enabled: o.shapes = []
		else:
			var look = picture(n)
			if look != null: o.looks = [look]
		if n is Camera2D: o.camera = "2D, zoom %s, offset %s, limits left %d top %d right %d bottom %d%s" % [show(n.zoom), show(n.offset), n.limit_left, n.limit_top, n.limit_right, n.limit_bottom, "" if n.enabled else ", OFF"]
		if n is Camera3D: o.camera = "%s, %s, far %s%s" % ["perspective" if n.projection == 0 else "orthogonal", "%s degrees" % num(n.fov) if n.projection == 0 else "size %s" % num(n.size), "%s, near %s" % [num(n.far), num(n.near)], ", current" if n.current else ""]; o.eye = [num(n.near), num(n.far)]; if n.current: o.current = true
		if n is Light3D: o.light = "%s energy %s%s" % [n.get_class(), num(n.light_energy), ", shadows" if n.shadow_enabled else ", no shadows"]
		if n is DirectionalLight3D and n.shadow_enabled: o.shadow = num(n.directional_shadow_max_distance); o.light += " up to %s from the camera" % o.shadow
		if n is OmniLight3D: o.light += ", range %s" % num(n.omni_range)
		if n is SpotLight3D: o.light += ", range %s" % num(n.spot_range)
		if n is Label or n is Label3D or n is RichTextLabel or n is Button: o.text = n.text
		if n is Timer: o.more = "Timer %s s%s%s" % [num(n.wait_time), ", once" if n.one_shot else ", again and again", ", starts by itself" if n.autostart else ""]
		if n is AnimationPlayer: o.animator = ", ".join(Array(n.get_animation_list()).map(func(a): return "%s %s s%s" % [a, num(n.get_animation(a).length), " loops" if n.get_animation(a).loop_mode else ""])) + (" (autoplay %s)" % n.autoplay if n.autoplay != "" else "")
		if (n is AudioStreamPlayer or n is AudioStreamPlayer2D or n is AudioStreamPlayer3D): o.more = "sound %s" % (n.stream.resource_path.get_file() if n.stream else "none")
		if n is GPUParticles2D or n is GPUParticles3D or n is CPUParticles2D or n is CPUParticles3D: o.more = "particles %s, %s" % ["on" if n.emitting else "off", "moving along with it" if n.local_coords else "staying behind"]; o.sticky = n.local_coords
		if n is RayCast2D or n is RayCast3D: o.more = "ray to %s, %s%s" % [show(n.target_position), layers(n.collision_mask, "sees"), "" if n.enabled else ", OFF"]
		var wires := []
		for s in n.get_signal_list(): for c in n.get_signal_connection_list(s.name):
			var to = c.callable.get_object()
			if to == null or to == b or not to is Node or to.get_script() == null or "::" in str(c.callable.get_method()): continue # (the engine's own)
			wires.append("%s -> %s.%s" % [s.name, "itself" if to == n else str(b.current_scene.get_path_to(to)) if b.current_scene.is_ancestor_of(to) else str(to.name), c.callable.get_method()])
		if wires.size(): o.signals = wires
		var s = n.get_script()
		if s != null and not s.resource_path.contains("gremlin_"):
			var values := {}
			for p in n.get_property_list(): if p.usage & PROPERTY_USAGE_SCRIPT_VARIABLE and p.usage & PROPERTY_USAGE_EDITOR: values[p.name] = show(n.get(p.name))
			# Paths in the code, such as $Box/Title, that lead nowhere.
			var lost := []
			for m in paths.search_all(s.source_code):
				var to_node: String = m.get_string(1) + m.get_string(2) + m.get_string(3)
				var before: String = s.source_code.substr(0, m.get_start()).get_slice("\n", s.source_code.substr(0, m.get_start()).count("\n"))
				if before.strip_edges().begins_with("#") or before.count("\"") % 2 == 1 or "%" in m.get_string(0).substr(1) or n.has_node(NodePath(to_node)): continue
				if not to_node in lost: lost.append(to_node)
			if lost.size(): o.lost = lost
			o.scripts = [{ "script": s.resource_path.get_file().get_basename(), "values": values }]
		if o.size() > plain or (n.get_child_count() == 0 and (n is Node2D or n is Node3D)): out.append(o)
		elif n is Node2D or n is Node3D: o.plain = true; out.append(o) # says nothing, but it has a name and a place
	return out

func tiles(layer: TileMapLayer) -> Dictionary:
	var r := layer.get_used_rect()
	var kinds := []
	var rows := []
	for y in range(r.position.y, r.end.y):
		var line := ""
		for x in range(r.position.x, r.end.x):
			var c := Vector2i(x, y)
			var d := layer.get_cell_tile_data(c)
			if layer.get_cell_source_id(c) < 0 or d == null: line += "."; continue
			var solid := false
			var one_way := false
			for l in layer.tile_set.get_physics_layers_count(): for i in d.get_collision_polygons_count(l):
				solid = true
				if d.is_collision_polygon_one_way(l, i): one_way = true
			var name := "tile %s%s%s" % [layer.get_cell_atlas_coords(c), "" if solid else " (not solid)", " (one way)" if one_way else ""]
			if not name in kinds: kinds.append(name)
			line += String.chr(65 + mini(kinds.find(name), 25))
		rows.append(line)
	var size := Vector2(layer.tile_set.tile_size) * layer.global_scale
	var first := layer.to_global(layer.map_to_local(r.position)) - size / 2
	return { "left": num(first.x), "top": num(first.y), "cell": [num(size.x), num(size.y), 0], "kinds": kinds, "rows": rows }

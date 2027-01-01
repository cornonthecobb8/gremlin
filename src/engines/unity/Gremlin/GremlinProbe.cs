// For experiments: describes everything in a level, watches any value, and changes things on purpose.
// All places here are the game's own world coordinates, not Gremlin's meters.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Reflection;
using UnityEngine;
using UnityEngine.Events;
using UnityEngine.SceneManagement;
using UnityEngine.Tilemaps;
using Map = System.Collections.Generic.Dictionary<string, object>;
using Row = System.Collections.Generic.List<object>;

public static partial class GremlinBridge
{
    static object N(float f) => float.IsNaN(f) || float.IsInfinity(f) ? f.ToString(CultureInfo.InvariantCulture) : (object)Math.Round(f, 3);
    static Row V(Vector3 v) => new Row { N(v.x), N(v.y), N(v.z) };

    // ------------------------------------------------------------ watching

    static Func<object>[] eyes = new Func<object>[0];
    static Row watched;
    static bool borrowed; // are the buttons from this job only?

    // Called for every new job. "watch" is a list of what to look at after every tick.
    static void SetupProbe(Map q)
    {
        eyes = q.TryGetValue("watch", out object w) && w is Row list ? list.Select(x => Eye((string)x)).ToArray() : new Func<object>[0];
        watched = new Row();
        pokeTrouble = null;
        SetupFilm(q);
        if (q.TryGetValue("buttons", out object b) && b is Row own) { SetupButtons(own); borrowed = true; } else if (borrowed) { SetupButtons(); borrowed = false; }
        pokes = q.TryGetValue("pokes", out object p) && p is Row todo ? todo.Cast<Row>().ToList() : null;
    }

    static Func<object> Eye(string text)
    {
        if (text == "@feet") return () => player == null || body == null ? null : V(Feet() * unit);
        if (text == "@scene") return () => SceneManager.GetActiveScene().name;
        if (text == "@timeScale") return () => N(Time.timeScale);
        if (text == "@eye") return () => is2d || Camera.main == null ? null : V(Camera.main.transform.position);
        if (text == "@pose") return Pose;
        if (text == "@numbers") return Numbers;
        if (text == "@hidden") return Hidden;
        if (text.StartsWith("@at ")) return () => { GameObject g = Everything().FirstOrDefault(o => PathOf(o) == text.Substring(4)); return g == null ? null : V(g.transform.position); };
        if (text.StartsWith("@own ")) return () => Own(text.Substring(5));
        return () => { try { return Show(Find(text)); } catch (Exception e) { return "?? " + (e.InnerException ?? e).Message; } };
    }
    // The whole numbers and yes/no values of one thing and its parts, by their names.
    static object Own(string path)
    {
        var found = new Map();
        GameObject g = Everything().FirstOrDefault(o => PathOf(o) == path);
        if (g == null) return found;
        foreach (UnityEngine.MonoBehaviour m in g.GetComponentsInChildren<UnityEngine.MonoBehaviour>(true)) if (m != null && Ours(m.GetType()))
            foreach (FieldInfo f in m.GetType().GetFields(BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic)) if ((f.FieldType == typeof(bool) || f.FieldType == typeof(int)) && !f.Name.Contains("<") && !found.ContainsKey(f.Name)) found[f.Name] = f.GetValue(m);
        return found;
    }

    // What is between the camera and the player? Only in 3D.
    static object Hidden()
    {
        Camera eye = Camera.main;
        if (is2d || player == null || body == null || eye == null) return null;
        Vector3 from = eye.transform.position, to = (Feet() + Vector3.up * size.y * 0.6f) * unit, way = to - from;
        if (Physics.Raycast(from, way.normalized, out RaycastHit hit, way.magnitude, ~0, QueryTriggerInteraction.Ignore) && !hit.collider.transform.IsChildOf(player.transform) && Opaque(hit.collider.gameObject)) return PathOf(hit.collider.gameObject);
        return null;
    }

    // What the character looks like: where its parts are, which pictures they show, their color, and what can be seen.
    // Which way it faces does not count, so that looking left is the same as looking right.
    static object Pose()
    {
        if (player == null) return null;
        var numbers = new Row(); var words = new List<string>();
        void Add(params float[] all) { foreach (float f in all) numbers.Add(float.IsNaN(f) || float.IsInfinity(f) ? 0 : Math.Round(f, 3)); }
        foreach (Animator a in player.GetComponentsInChildren<Animator>()) a.cullingMode = AnimatorCullingMode.AlwaysAnimate; // nobody is watching, but it should move
        foreach (Transform t in player.GetComponentsInChildren<Transform>(true).Take(80))
        {
            if (t.GetComponent<Camera>() != null || t.GetComponent<Light>() != null || t.GetComponent<ParticleSystem>() != null) continue;
            bool own = t == player.transform, first = own || t.parent == player.transform;
            var r = t.GetComponent<Renderer>();
            words.Add(!t.gameObject.activeInHierarchy ? "-" : r != null && !r.enabled ? "o" : "x");
            if (r is SpriteRenderer s) { words.Add(s.sprite != null ? s.sprite.name : ""); Add(s.color.r, s.color.g, s.color.b, s.color.a); }
            Vector3 size = t.localScale, at = t.localPosition / unit;
            Quaternion q = t.localRotation;
            Add(Mathf.Abs(size.x), Mathf.Abs(size.y), Mathf.Abs(size.z));
            if (!own) Add(Mathf.Abs(at.x), at.y);
            if (!first) Add(at.z, q.x, q.y, q.z, q.w);
        }
        return new Map { ["numbers"] = numbers, ["words"] = string.Join(" ", words) };
    }

    // Every number and yes/no in the game's scripts, by an expression that reads it. For classes that exist more than once,
    // only those of the player.
    static object Numbers()
    {
        var found = new Map();
        var own = Everything().SelectMany(g => g.GetComponents<UnityEngine.MonoBehaviour>()).Where(m => m != null && Ours(m.GetType())).GroupBy(m => m.GetType());
        const BindingFlags mine = BindingFlags.Instance | BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.DeclaredOnly;
        void Add(Type t, object self, string from)
        {
            for (Type at = t; at != null && Ours(at); at = at.BaseType)
            {
                foreach (FieldInfo f in at.GetFields(mine)) if (!f.IsLiteral && !f.Name.Contains("<") && (f.IsStatic || self != null) && Plain(f.FieldType)) found[from + "." + f.Name] = Show(f.GetValue(f.IsStatic ? null : self));
                foreach (PropertyInfo p in at.GetProperties(mine)) if (p.CanRead && p.GetIndexParameters().Length == 0 && Plain(p.PropertyType) && (p.GetMethod.IsStatic || self != null)) try { found[from + "." + p.Name] = Show(p.GetValue(p.GetMethod.IsStatic ? null : self)); } catch { }
            }
        }
        foreach (var kind in own)
        {
            var all = kind.ToList();
            if (all.Count == 1) Add(kind.Key, all[0], kind.Key.Name);
            else foreach (var m in all) if (player != null && m.transform.IsChildOf(player.transform)) { Add(kind.Key, m, "player." + kind.Key.Name); break; }
        }
        foreach (Assembly a in AppDomain.CurrentDomain.GetAssemblies()) if (GremlinState.gameAssemblies.Contains(a.GetName().Name) || a.GetName().Name.StartsWith("Assembly-CSharp"))
            foreach (Type t in a.GetTypes()) if (t.IsAbstract && t.IsSealed && !t.Name.Contains("<")) Add(t, null, t.Name); // static classes
        return found;
    }
    static bool Plain(Type t) => t == typeof(int) || t == typeof(float) || t == typeof(bool);
    static bool Ours(Type t) => t.Assembly.GetName().Name is string n && (GremlinState.gameAssemblies.Contains(n) || n.StartsWith("Assembly-CSharp"));
    static void WatchTick() { if (eyes.Length > 0) watched.Add(new Row(eyes.Select(e => e()))); }

    // "@Spring (1)@.Spring.launchSpeed" starts at an object with that name (or path), "GameManager.Instance.Lives" at a class.
    static object Find(string text) { object at = Root(ref text); foreach (string s in Steps(text)) { if (at == null) return null; at = Watcher.Step(at, s); } return at is UnityEngine.Object o && o == null ? null : at; }
    static IEnumerable<string> Steps(string text) => text.Split(new[] { '.' }, StringSplitOptions.RemoveEmptyEntries);
    static object Root(ref string text)
    {
        if (text.StartsWith("@"))
        {
            int end = text.IndexOf('@', 1);
            string name = text.Substring(1, end - 1);
            text = text.Substring(end + 1);
            return Everything().FirstOrDefault(g => PathOf(g) == name) ?? Everything().FirstOrDefault(g => g.name == name) ?? throw new Exception($"There is no object called \"{name}\" now");
        }
        string first = Steps(text).First();
        text = text.Substring(first.Length);
        if (first == "player") return player;
        return AppDomain.CurrentDomain.GetAssemblies().OrderBy(a => GremlinState.gameAssemblies.Contains(a.GetName().Name) || a.GetName().Name.StartsWith("Assembly-CSharp") ? 0 : 1).Select(a => { try { return a.GetTypes().FirstOrDefault(t => t.Name == first); } catch { return null; } }).FirstOrDefault(t => t != null) ?? throw new Exception($"There is no class called \"{first}\"");
    }
    static IEnumerable<GameObject> Everything()
    {
        IEnumerable<GameObject> roots = Enumerable.Range(0, SceneManager.sceneCount).SelectMany(i => SceneManager.GetSceneAt(i).GetRootGameObjects());
        var kept = GameObject.FindObjectsByType<Transform>(FindObjectsInactive.Include, FindObjectsSortMode.InstanceID).Select(t => t.root.gameObject).Distinct();
        return roots.Concat(kept).Distinct().SelectMany(r => r.GetComponentsInChildren<Transform>(true)).Select(t => t.gameObject);
    }

    // ------------------------------------------------------------ changing things on purpose

    static string pokeTrouble;
    static List<Row> pokes; // [[tick, { place, set, call }], ...]
    static void PokeNow()
    {
        if (pokes == null) return;
        foreach (Row p in pokes) if (I(p[0]) == step) try { Poke((Map)p[1]); } catch (Exception e) { pokeTrouble ??= $"{(e.InnerException ?? e).Message} (in {GremlinJson.Write(p[1])})"; }
    }

    static void Poke(Map q)
    {
        if (q.TryGetValue("place", out object place) && place is Row at && player != null)
        {
            Vector3 to = new Vector3(F(at[0]), F(at[1]), at.Count > 2 ? F(at[2]) : player.transform.position.z), move = to - Feet() * unit;
            if (is2d) move.z = 0;
            var cc = player.GetComponentInChildren<CharacterController>();
            if (cc != null) cc.enabled = false;
            player.transform.position += move;
            if (cc != null) cc.enabled = true;
            foreach (Rigidbody2D rb in player.GetComponentsInChildren<Rigidbody2D>()) { rb.position = rb.transform.position; if (rb.bodyType != RigidbodyType2D.Static) rb.linearVelocity = Vector2.zero; }
            foreach (Rigidbody rb in player.GetComponentsInChildren<Rigidbody>()) { rb.position = rb.transform.position; if (!rb.isKinematic) rb.linearVelocity = Vector3.zero; }
            Physics.SyncTransforms(); Physics2D.SyncTransforms();
            lastPos = Feet();
        }
        if (q.TryGetValue("set", out object set) && set is Map values) foreach (var kv in values) Change(kv.Key, kv.Value is string s && s.StartsWith("=") ? Find(s.Substring(1)) : kv.Value);
        if (q.TryGetValue("call", out object call) && call is Row calls) foreach (string c in calls) Find(c);
    }

    static void Change(string text, object value)
    {
        object at = Root(ref text);
        string[] steps = Steps(text).ToArray();
        for (int i = 0; i < steps.Length - 1; i++) at = Watcher.Step(at, steps[i]);
        const BindingFlags flags = BindingFlags.Instance | BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.FlattenHierarchy;
        string name = steps.Last();
        for (Type b = at as Type ?? at.GetType(); b != null; b = b.BaseType)
        {
            object self = at is Type t ? UnityEngine.Object.FindAnyObjectByType(t) : at;
            FieldInfo f = b.GetField(name, flags) ?? b.GetField($"<{name}>k__BackingField", flags);
            if (f != null) { f.SetValue(f.IsStatic ? null : self, To(value, f.FieldType)); return; }
            PropertyInfo p = b.GetProperty(name, flags);
            if (p != null && p.CanWrite) { p.SetValue(p.SetMethod.IsStatic ? null : self, To(value, p.PropertyType)); return; }
        }
        throw new WrongSetting($"There is nothing called \"{name}\" to change.");
    }
    static object To(object v, Type t)
    {
        if (v is Row r) return t == typeof(Vector2) ? new Vector2(F(r[0]), F(r[1])) : (object)new Vector3(F(r[0]), F(r[1]), r.Count > 2 ? F(r[2]) : 0);
        return t.IsEnum ? Enum.ToObject(t, I(v)) : Convert.ChangeType(v, t, CultureInfo.InvariantCulture);
    }

    // ------------------------------------------------------------ describing

    static object Show(object v, int deep = 0)
    {
        switch (v)
        {
            case null: return null;
            case UnityEngine.Object gone when gone == null: return "none";
            case bool or string or int: return v;
            case float f: return N(f);
            case double d: return Math.Round(d, 3);
            case Vector2 a: return new Row { N(a.x), N(a.y) };
            case Vector3 a: return V(a);
            case Quaternion q: return V(q.eulerAngles);
            case Color c: return "#" + ColorUtility.ToHtmlStringRGBA(c);
            case LayerMask m: return "layers " + string.Join("+", Enumerable.Range(0, 32).Where(i => (m.value & 1 << i) != 0).Select(i => LayerMask.LayerToName(i) is string s && s != "" ? s : i.ToString()));
            case Enum e: return $"{e.GetType().Name}.{e}";
            case Bounds b: return new Row { V(b.min), V(b.max) };
            case AnimationCurve k: return "curve " + string.Join(" ", k.keys.Select(x => $"{x.time:0.##}:{x.value:0.##}"));
            case UnityEventBase e: return "calls " + (e.GetPersistentEventCount() == 0 ? "nothing" : string.Join(", ", Enumerable.Range(0, e.GetPersistentEventCount()).Select(i => $"{(e.GetPersistentTarget(i) == null ? "MISSING" : e.GetPersistentTarget(i).name)}.{e.GetPersistentMethodName(i)}")));
            case GameObject g: return "-> " + (g.scene.IsValid() ? PathOf(g) : $"prefab {g.name}");
            case Component c: return $"-> {(c.gameObject.scene.IsValid() ? PathOf(c.gameObject) : $"prefab {c.name}")} ({c.GetType().Name})";
            case UnityEngine.Object o: return $"{o.GetType().Name} {o.name}";
            case IDictionary d: return deep > 1 ? $"{d.Count} entries" : d.Keys.Cast<object>().Take(12).ToDictionary(k => k.ToString(), k => Show(d[k], deep + 1));
            case IEnumerable list: { var all = list.Cast<object>().Take(200).ToList(); return deep > 1 ? $"{all.Count} items" : new Row(all.Take(12).Select(x => Show(x, deep + 1)).Concat(all.Count > 12 ? new object[] { $"... {all.Count} in total" } : new object[0])); }
        }
        Type t = v.GetType();
        if (t.IsPrimitive) return v.ToString();
        if (deep < 2 && t.IsSerializable) return t.GetFields(BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic).ToDictionary(f => f.Name, f => Show(f.GetValue(v), deep + 1));
        return t.Name;
    }

    static bool Serialized(FieldInfo f) => !f.IsStatic && !f.IsInitOnly && !f.Name.Contains("<") && !f.IsNotSerialized && (f.IsPublic || f.GetCustomAttributes().Any(a => a.GetType().Name == "SerializeField")) && (!typeof(Delegate).IsAssignableFrom(f.FieldType));

    // From how far away shadows can be seen. Newer render pipelines have their own setting.
    static float ShadowsEnd()
    {
        object pipe = UnityEngine.Rendering.GraphicsSettings.currentRenderPipeline;
        try { object own = pipe?.GetType().GetProperty("shadowDistance")?.GetValue(pipe); if (own != null) return Convert.ToSingle(own); } catch { }
        return QualitySettings.shadowDistance;
    }

    static Row Describe()
    {
        var list = new Row();
        foreach (GameObject g in Everything())
        {
            Transform t = g.transform;
            var o = new Map { ["path"] = PathOf(g), ["name"] = g.name, ["at"] = V(t.position), ["local"] = V(t.localPosition), ["localTurn"] = V(t.localEulerAngles) };
            if (!g.activeInHierarchy) o["off"] = true;
            if (g.CompareTag("Untagged") == false) o["tag"] = g.tag;
            if (g.layer != 0) o["layer"] = LayerMask.LayerToName(g.layer);
            if ((t.rotation.eulerAngles).magnitude > 0.01f) o["turn"] = V(t.rotation.eulerAngles);
            if ((t.lossyScale - Vector3.one).magnitude > 0.001f) o["scale"] = V(t.lossyScale);
            if (g == player) o["player"] = true;
            if (g == goal) o["goal"] = true;
            var solids = new Row(); var looks = new Row(); var scripts = new Row();
            foreach (Component c in g.GetComponents<Component>())
            {
                if (c == null) { scripts.Add(new Map { ["script"] = "MISSING SCRIPT" }); continue; }
                Type k = c.GetType();
                if (c is Transform) continue;
                if (c is Collider || c is Collider2D)
                {
                    bool on = On(c), trigger = c is Collider a ? a.isTrigger : ((Collider2D)c).isTrigger;
                    Bounds b = RectOf(c);
                    var m = new Map { ["type"] = k.Name, ["min"] = V(b.min * unit), ["max"] = V(b.max * unit) };
                    if (trigger) m["trigger"] = true;
                    if (!on) m["off"] = true;
                    if (c is Collider2D d) { if (d.usedByEffector) m["effector"] = true; if (d.sharedMaterial != null) m["material"] = $"friction {d.sharedMaterial.friction} bounce {d.sharedMaterial.bounciness}"; }
                    solids.Add(m);
                }
                else if (c is Renderer r)
                {
                    var m = new Map { ["type"] = k.Name, ["min"] = V(r.bounds.min), ["max"] = V(r.bounds.max) };
                    if (!r.enabled) m["off"] = true;
                    if (c is SpriteRenderer s) { m["picture"] = s.sprite == null ? "none" : s.sprite.name; if (s.color != Color.white) m["color"] = Show(s.color); if (s.sortingOrder != 0) m["order"] = s.sortingOrder; if (s.sortingLayerName != "Default") m["sorting"] = s.sortingLayerName; if (s.maskInteraction != SpriteMaskInteraction.None) m["mask"] = s.maskInteraction.ToString(); }
                    else if (r.sharedMaterial != null) { m["material"] = r.sharedMaterial.name; try { if (r.sharedMaterial.HasProperty("_Color") || r.sharedMaterial.HasProperty("_BaseColor")) m["color"] = Show(r.sharedMaterial.color); } catch { }
                        if (r.sharedMaterial.renderQueue >= 3000) m["mask"] = "see-through";
                        if (r.sharedMaterial.HasProperty("_ZTest") && r.sharedMaterial.GetFloat("_ZTest") == 8) { m["through"] = true; m["also"] = "drawn in front of everything"; } }
                    if (!(c is SpriteRenderer) && r.shadowCastingMode == UnityEngine.Rendering.ShadowCastingMode.Off) m["also"] = m.TryGetValue("also", out object so) ? so + ", no shadow" : "no shadow";
                    looks.Add(m);
                }
                else if (c is Rigidbody2D rb) o["body"] = $"{rb.bodyType}{(rb.simulated ? "" : " NOT SIMULATED")} gravity {rb.gravityScale:0.##} sleep {rb.sleepMode} {rb.collisionDetectionMode} {rb.interpolation}{(rb.constraints != 0 ? " " + rb.constraints : "")}";
                else if (c is Rigidbody rb3) o["body"] = $"{(rb3.isKinematic ? "Kinematic" : "Dynamic")}{(rb3.useGravity ? "" : " no gravity")} {rb3.collisionDetectionMode}{(rb3.constraints != 0 ? " " + rb3.constraints : "")}";
                else if (c is Camera cam) { o["camera"] = (cam.orthographic ? $"orthographic size {cam.orthographicSize:0.##} aspect {cam.aspect:0.##}" : $"perspective {cam.fieldOfView:0.#} degrees") + $", near {cam.nearClipPlane:0.##}, far {cam.farClipPlane:0.##}"; o["eye"] = new Row { cam.nearClipPlane, cam.farClipPlane }; if (cam == Camera.main) o["current"] = true; }
                else if (c is Light li) { o["light"] = $"{li.type} intensity {li.intensity:0.##} range {li.range:0.##}, {(li.shadows == LightShadows.None ? "no shadows" : "shadows")}"; if (li.type == LightType.Directional && li.shadows != LightShadows.None) o["shadow"] = ShadowsEnd(); }
                else if (k.Name == "ParticleSystem") { try { object main = k.GetProperty("main").GetValue(c); bool along = main.GetType().GetProperty("simulationSpace").GetValue(main).ToString() == "Local"; o["more"] = "particles " + (along ? "moving along with it" : "staying behind"); o["sticky"] = along; } catch { } }
                else if (c is Effector2D ef) o["effector"] = ef is PlatformEffector2D pe ? $"platform one way {pe.useOneWay} arc {pe.surfaceArc}" : ef.GetType().Name;
                else if (c is Animator an) o["animator"] = an.runtimeAnimatorController == null ? "none" : an.runtimeAnimatorController.name;
                else if (c is Tilemap map) o["tiles"] = Tiles(map);
                else
                {
                    PropertyInfo text = k.Name.Contains("Text") ? k.GetProperty("text", typeof(string)) : null;
                    if (text != null) { o["text"] = text.GetValue(c); if (c is Behaviour tb && !tb.enabled) o["textOff"] = true; }
                    else if (GremlinState.gameAssemblies.Contains(k.Assembly.GetName().Name) || k.Assembly.GetName().Name.StartsWith("Assembly-CSharp"))
                    {
                        var m = new Map { ["script"] = k.Name };
                        if (c is Behaviour bh && !bh.enabled) m["off"] = true;
                        var values = new Map();
                        for (Type at = k; at != null && at != typeof(object) && at.Assembly == k.Assembly; at = at.BaseType)
                            foreach (FieldInfo f in at.GetFields(BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.DeclaredOnly)) if (Serialized(f)) { try { values[f.Name] = Show(f.GetValue(c)); } catch { } }
                        m["values"] = values;
                        scripts.Add(m);
                    }
                }
            }
            if (solids.Count > 0) o["shapes"] = solids;
            if (looks.Count > 0) o["looks"] = looks;
            if (scripts.Count > 0) o["scripts"] = scripts;
            if (o.Count <= 5 && t.childCount > 0) o["plain"] = true; // says nothing, but it has a name and a place
            list.Add(o); // (empty ones mark places, such as where the player wakes up)
        }
        return list;
    }

    // Rows of tiles from top to bottom: which cells have a tile, and whether it is solid.
    static Map Tiles(Tilemap map)
    {
        map.CompressBounds();
        BoundsInt b = map.cellBounds;
        var kinds = new List<string>();
        var rows = new Row();
        for (int y = b.yMax - 1; y >= b.yMin; y--)
        {
            var line = new System.Text.StringBuilder();
            for (int x = b.xMin; x < b.xMax; x++)
            {
                var c = new Vector3Int(x, y, 0);
                TileBase tile = map.GetTile(c);
                if (tile == null) { line.Append('.'); continue; }
                string name = $"{tile.name}{(map.GetColliderType(c) == Tile.ColliderType.None ? " (not solid)" : "")}{(map.GetColor(c).a < 0.1f ? " (invisible)" : "")}";
                if (!kinds.Contains(name)) kinds.Add(name);
                line.Append((char)('A' + Math.Min(25, kinds.IndexOf(name))));
            }
            rows.Add(line.ToString());
        }
        Vector3 first = map.CellToWorld(new Vector3Int(b.xMin, b.yMax, 0)), size = map.CellToWorld(Vector3Int.one) - map.CellToWorld(Vector3Int.zero);
        return new Map { ["left"] = N(first.x), ["top"] = N(first.y), ["cell"] = V(size), ["kinds"] = new Row(kinds), ["rows"] = rows };
    }
}

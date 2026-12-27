// Saves everything that can change in a scene, and puts it back exactly.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.Serialization;
using UnityEngine;
using UnityEngine.SceneManagement;
using Object = UnityEngine.Object;

static class GremlinState
{
    const BindingFlags All = BindingFlags.Instance | BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.DeclaredOnly;

    sealed class Same : IEqualityComparer<object>
    {
        public new bool Equals(object a, object b) => ReferenceEquals(a, b);
        public int GetHashCode(object o) => RuntimeHelpers.GetHashCode(o);
    }

    // ------------------------------------------------------------ copying values

    sealed class Ref { public int obj, comp; }                       // something in the scene
    sealed class Asis { public static readonly Asis one = new Asis(); } // leave the field alone
    sealed class Copy { public Type type; public Array array; public object[] items; public FieldInfo[] fields; public object[] keys; public int[] sizes; }
    sealed class Call { public Type type; public MethodInfo[] methods; public object[] targets; }

    static readonly Dictionary<Type, bool> plain = new Dictionary<Type, bool>();
    static bool Plain(Type t)
    {
        if (t.IsPrimitive || t.IsEnum || t == typeof(string) || t == typeof(decimal)) return true;
        if (!t.IsValueType) return false;
        if (plain.TryGetValue(t, out bool yes)) return yes;
        plain[t] = true;
        yes = t.GetFields(All).All(f => f.IsStatic || Plain(f.FieldType));
        return plain[t] = yes;
    }

    static readonly Dictionary<Assembly, bool> mine = new Dictionary<Assembly, bool>();
    public static HashSet<string> gameAssemblies = new HashSet<string>();
    static bool Mine(Assembly a) // written by the game's developer (or by Gremlin)
    {
        if (!mine.TryGetValue(a, out bool yes)) mine[a] = yes = gameAssemblies.Contains(a.GetName().Name) || a.GetName().Name.StartsWith("Assembly-CSharp") || a == typeof(GremlinState).Assembly;
        return yes;
    }

    static bool Copyable(Type t)
    {
        if (t.IsArray) return Plain(t.GetElementType()) || t.GetElementType().IsInterface || typeof(Object).IsAssignableFrom(t.GetElementType()) || Copyable(t.GetElementType());
        if (t == typeof(object) || t == typeof(System.Random)) return true;
        if (Mine(t.Assembly)) return true;
        string n = t.Namespace ?? "";
        if (n.StartsWith("System.Collections") && !n.Contains("Concurrent")) return true;
        if (t.IsValueType) return n == "System" || n == "UnityEngine" || n.StartsWith("System.Collections");
        return typeof(YieldInstruction).IsAssignableFrom(t) && t.Assembly == typeof(Object).Assembly || typeof(CustomYieldInstruction).IsAssignableFrom(t) || n == "System" && t.Name.StartsWith("Tuple") || t.FullName == "System.Text.StringBuilder" || t.Assembly == typeof(Enumerable).Assembly && n == "System.Linq";
    }

    static readonly Dictionary<Type, FieldInfo[]> fieldsOf = new Dictionary<Type, FieldInfo[]>();
    static FieldInfo[] Fields(Type t, Type stop = null)
    {
        if (stop == null && fieldsOf.TryGetValue(t, out FieldInfo[] known)) return known;
        var list = new List<FieldInfo>();
        for (Type at = t; at != null && at != typeof(object) && at != stop; at = at.BaseType) list.AddRange(at.GetFields(All).Where(f => !f.IsStatic && !f.FieldType.IsPointer));
        FieldInfo[] all = list.ToArray();
        if (stop == null) fieldsOf[t] = all;
        return all;
    }

    static object Pack(object v, Dictionary<object, object> seen, bool nested = true)
    {
        if (v == null) return null;
        Type t = v.GetType();
        if (Plain(t)) return v;
        if (v is Object o)
        {
            if (o == null) return null;
            if (v is GameObject g) return idOf.TryGetValue(g, out int id) ? new Ref { obj = id, comp = -1 } : v;
            if (v is Component c && idOf.TryGetValue(c.gameObject, out int cid)) { int at = Array.IndexOf(comps[cid], c); return at >= 0 ? new Ref { obj = cid, comp = at } : v; }
            return v;
        }
        if (v is Type || v is MemberInfo || v is Assembly) return v;
        if (seen.TryGetValue(v, out object had)) return had;
        if (v is Delegate d)
        {
            Delegate[] list = d.GetInvocationList();
            var call = new Call { type = t, methods = list.Select(x => x.Method).ToArray(), targets = new object[list.Length] };
            seen[v] = call;
            for (int i = 0; i < list.Length; i++) call.targets[i] = Pack(list[i].Target, seen);
            return call;
        }
        if (!Copyable(t)) return nested ? v : Asis.one;
        if (v is Array a)
        {
            var copy = new Copy { type = t };
            seen[v] = copy;
            if (Plain(t.GetElementType())) { copy.array = (Array)a.Clone(); return copy; }
            copy.items = new object[a.Length];
            copy.sizes = Enumerable.Range(0, a.Rank).Select(a.GetLength).ToArray();
            int i = 0;
            foreach (object x in a) copy.items[i++] = Pack(x, seen);
            return copy;
        }
        if (v is IDictionary map && t.IsGenericType && t.GetGenericTypeDefinition() == typeof(Dictionary<,>))
        {
            var copy = new Copy { type = t, keys = new object[map.Count], items = new object[map.Count] };
            seen[v] = copy;
            int i = 0;
            foreach (DictionaryEntry e in map) { copy.keys[i] = Pack(e.Key, seen); copy.items[i++] = Pack(e.Value, seen); }
            return copy;
        }
        if (t.IsGenericType && t.GetGenericTypeDefinition() == typeof(HashSet<>))
        {
            var copy = new Copy { type = t, items = ((IEnumerable)v).Cast<object>().ToArray() };
            seen[v] = copy;
            for (int i = 0; i < copy.items.Length; i++) copy.items[i] = Pack(copy.items[i], seen);
            return copy;
        }
        var made = new Copy { type = t, fields = Fields(t) };
        if (!t.IsValueType) seen[v] = made;
        made.items = new object[made.fields.Length];
        for (int i = 0; i < made.fields.Length; i++) made.items[i] = Pack(made.fields[i].GetValue(v), seen);
        return made;
    }

    static object Unpack(object p, Dictionary<object, object> made)
    {
        if (p is Ref r) { GameObject g = objs[r.obj]; if (g == null) return null; return r.comp < 0 ? g : r.comp < comps[r.obj].Length ? (object)comps[r.obj][r.comp] : null; }
        if (p is Call call)
        {
            if (made.TryGetValue(p, out object had)) return had;
            Delegate all = null;
            for (int i = 0; i < call.methods.Length; i++)
            {
                object target = Unpack(call.targets[i], made);
                if (target == null && !call.methods[i].IsStatic) continue;
                all = Delegate.Combine(all, Delegate.CreateDelegate(call.type, target, call.methods[i]));
            }
            return made[p] = all;
        }
        if (!(p is Copy c)) return p;
        if (made.TryGetValue(p, out object done)) return done;
        if (c.array != null) return made[p] = c.array.Clone();
        if (c.type.IsArray)
        {
            Array a = Array.CreateInstance(c.type.GetElementType(), c.sizes);
            made[p] = a;
            if (c.sizes.Length == 1) for (int i = 0; i < c.items.Length; i++) a.SetValue(Unpack(c.items[i], made), i);
            else for (int i = 0; i < c.items.Length; i++)
            {
                var at = new int[c.sizes.Length];
                for (int k = at.Length - 1, rest = i; k >= 0; k--) { at[k] = rest % c.sizes[k]; rest /= c.sizes[k]; }
                a.SetValue(Unpack(c.items[i], made), at);
            }
            return a;
        }
        if (c.keys != null)
        {
            var map = (IDictionary)Activator.CreateInstance(c.type);
            made[p] = map;
            for (int i = 0; i < c.keys.Length; i++) { object k = Unpack(c.keys[i], made); if (k != null) map[k] = Unpack(c.items[i], made); }
            return map;
        }
        if (c.fields == null)
        {
            object set = Activator.CreateInstance(c.type);
            made[p] = set;
            MethodInfo add = c.type.GetMethod("Add");
            foreach (object x in c.items) add.Invoke(set, new[] { Unpack(x, made) });
            return set;
        }
        object fresh = FormatterServices.GetUninitializedObject(c.type);
        if (!c.type.IsValueType) made[p] = fresh;
        for (int i = 0; i < c.fields.Length; i++) c.fields[i].SetValue(fresh, Unpack(c.items[i], made));
        return fresh;
    }

    // ------------------------------------------------------------ the scene

    public static GameObject[] objs = new GameObject[0];
    public static Component[][] comps = new Component[0][];
    static readonly Dictionary<object, int> idOf = new Dictionary<object, int>(new Same());
    static bool[] busy; // has scripts, physics or animations, so it may change every tick
    static Scene keep;

    public static List<GameObject> Roots()
    {
        var roots = new List<GameObject>();
        for (int i = 0; i < SceneManager.sceneCount; i++) { Scene s = SceneManager.GetSceneAt(i); if (s.isLoaded && s != keep) roots.AddRange(s.GetRootGameObjects()); }
        if (!keep.IsValid())
        {
            var anchor = new GameObject("GremlinAnchor");
            Object.DontDestroyOnLoad(anchor);
            keep = anchor.scene;
        }
        roots.AddRange(keep.GetRootGameObjects().Where(g => g.name != "GremlinAnchor" && g.name != "GremlinShelf"));
        return roots;
    }

    static void Walk(Transform t, List<GameObject> list)
    {
        list.Add(t.gameObject);
        for (int i = 0; i < t.childCount; i++) Walk(t.GetChild(i), list);
    }

    public static List<GameObject> Everything()
    {
        var list = new List<GameObject>();
        foreach (GameObject g in Roots()) Walk(g.transform, list);
        return list;
    }

    public static string[] names;
    // Number every object. The same level always loads in the same order, so the numbers stay valid.
    public static void Track()
    {
        List<GameObject> list = Everything();
        if (names != null && list.Count != names.Length)
        {
            // Something is missing or extra. Match what we can by name, in order.
            var byName = new Dictionary<string, Queue<GameObject>>();
            foreach (GameObject g in list) { if (!byName.TryGetValue(g.name, out var q)) byName[g.name] = q = new Queue<GameObject>(); q.Enqueue(g); }
            list = names.Select(n => byName.TryGetValue(n, out var q) && q.Count > 0 ? q.Dequeue() : null).ToList();
        }
        names ??= list.Select(g => g.name).ToArray();
        foreach (Kept k in shelved.Values) if (k.objs[0] != null) Object.DestroyImmediate(k.objs[0]);
        shelved.Clear();
        foreach (int id in spares.Keys.Where(k => k < names.Length).ToArray()) { if (spares[id].copy != null) Object.DestroyImmediate(spares[id].copy); spares.Remove(id); }
        while (list.Count < names.Length + slotCount) list.Add(null);
        objs = list.ToArray();
        comps = objs.Select(g => g == null ? new Component[0] : g.GetComponents<Component>()).ToArray();
        idOf.Clear();
        for (int i = 0; i < objs.Length; i++) if (!(objs[i] is null)) idOf[objs[i]] = i;
        busy = comps.Select(Busy).ToArray();
        bases = comps.Select(cs => cs.Length).ToArray();
        foreach (int id in wished) if (id < names.Length) MakeSpare(id);
    }
    static bool Busy(Component[] cs) => cs.Any(c => c is UnityEngine.MonoBehaviour || c is Rigidbody || c is Rigidbody2D || c is Animator || c is Animation || c is CharacterController);
    public static int IdOf(GameObject g) => g != null && idOf.TryGetValue(g, out int i) ? i : -1;

    // ------------------------------------------------------------ things that come and go

    // Bullets and the like are made during play. Every kind gets a few numbers of its own after those of the
    // level, and one that looks the same can use a number again when the one before it is gone.
    static int slotCount;
    static readonly Dictionary<string, List<int>> slots = new Dictionary<string, List<int>>();
    // An untouched copy of something, to make it again after the game destroyed it. (By the number of its topmost object.)
    sealed class Spare { public GameObject copy; public int[] ids; }
    static readonly Dictionary<int, Spare> spares = new Dictionary<int, Spare>();
    static readonly HashSet<int> wished = new HashSet<int>(); // what a spare should be made of when the level loads again
    // Something that only Gremlin took away, by going to a moment where it is not there.
    sealed class Kept { public int[] ids; public GameObject[] objs; public Component[][] comps; }
    static readonly Dictionary<int, Kept> shelved = new Dictionary<int, Kept>();
    static Transform shelf;
    static Transform Shelf()
    {
        if (shelf) return shelf;
        var g = new GameObject("GremlinShelf");
        g.SetActive(false); // nothing on it wakes up
        Object.DontDestroyOnLoad(g);
        return shelf = g.transform;
    }
    static List<GameObject> Family(GameObject top) { var list = new List<GameObject>(); Walk(top.transform, list); return list; }
    static void Name(int id, GameObject g)
    {
        if (!(objs[id] is null)) idOf.Remove(objs[id]);
        objs[id] = g;
        comps[id] = g.GetComponents<Component>();
        bases[id] = comps[id].Length;
        busy[id] = Busy(comps[id]);
        idOf[g] = id;
    }
    static void MakeSpare(int id)
    {
        if (objs[id] == null || spares.ContainsKey(id)) return;
        spares[id] = new Spare { ids = Family(objs[id]).Select(IdOf).ToArray(), copy = Object.Instantiate(objs[id], Shelf(), false) };
    }
    static string Looks(GameObject top) => string.Join("/", Family(top).Select(g => System.Text.RegularExpressions.Regex.Replace(g.name, @"\d+", "") + ":" + string.Join(",", g.GetComponents<Component>().Select(c => c == null ? "" : c.GetType().Name))));
    static bool Matters(GameObject top) => Family(top).Any(g => g.GetComponents<Component>().Any(c => c is Collider || c is Collider2D || c is Rigidbody || c is Rigidbody2D || c is UnityEngine.MonoBehaviour));
    static readonly PropertyInfo didStart = typeof(UnityEngine.MonoBehaviour).GetProperty("didStart");

    // Give everything that was made during play a number. Returns false if this moment cannot be saved because of it.
    static bool Welcome()
    {
        bool fine = true;
        List<GameObject> all = New();
        if (all.Count == 0) return true;
        foreach (GameObject top in all)
        {
            if (idOf.ContainsKey(top) || top.transform.parent && !idOf.ContainsKey(top.transform.parent.gameObject) || !Matters(top)) continue;
            List<GameObject> family = Family(top);
            // Its Start() still has to run, and that cannot be undone or repeated.
            if (didStart == null || family.Any(g => g.GetComponents<UnityEngine.MonoBehaviour>().Any(m => m != null && m.isActiveAndEnabled && !(bool)didStart.GetValue(m)))) { fine = false; continue; }
            string looks = Looks(top);
            if (!slots.TryGetValue(looks, out List<int> free)) slots[looks] = free = new List<int>();
            int id = free.FindIndex(k => objs[k] == null && !was.Any(w => w.Any(x => x.obj == k)));
            if (id >= 0) id = free[id];
            else
            {
                id = objs.Length;
                free.Add(id);
                slotCount += family.Count;
                int n = objs.Length + family.Count;
                Array.Resize(ref objs, n); Array.Resize(ref comps, n); Array.Resize(ref busy, n); Array.Resize(ref bases, n);
                if (after != null) Array.Resize(ref after, n);
                for (int i = id; i < n; i++) comps[i] = new Component[0];
            }
            if (shelved.TryGetValue(id, out Kept old)) { if (old.objs[0] != null) Object.DestroyImmediate(old.objs[0]); shelved.Remove(id); }
            for (int i = 0; i < family.Count; i++) { Name(id + i, family[i]); if (after != null) after[id + i] = family[i].transform.position; }
            MakeSpare(id);
        }
        return fine;
    }

    // Take something away, but keep it for later.
    static void Shelve(int id)
    {
        List<GameObject> family = Family(objs[id]);
        var k = new Kept { ids = family.Select(IdOf).ToArray(), objs = family.ToArray() };
        k.comps = k.ids.Select(i => i < 0 ? null : comps[i]).ToArray();
        if (shelved.TryGetValue(id, out Kept old) && old.objs[0] != null) Object.DestroyImmediate(old.objs[0]);
        shelved[id] = k;
        objs[id].transform.SetParent(Shelf(), false);
        foreach (int i in k.ids) if (i >= 0) objs[i] = null;
    }

    static readonly List<int> covered = new List<int>();
    // Everything that has to be there and is not, by its topmost object. Null if something cannot be brought back.
    static List<int> Missing(Snap s)
    {
        var tops = new List<int>();
        covered.Clear();
        for (int i = 0; i < s.objs.Length; i++)
        {
            if (s.gone[i] || covered.Contains(i)) continue;
            if (objs[i] != null && !Broken(i, s)) continue;
            if (objs[i] == null && shelved.TryGetValue(i, out Kept k) && k.objs[0] != null) covered.AddRange(k.ids);
            else if (spares.TryGetValue(i, out Spare p) && p.copy != null) covered.AddRange(p.ids);
            else { wished.Add(i); return null; }
            tops.Add(i);
        }
        return tops;
    }
    // Did it lose a component since then?
    static bool Broken(int i, Snap s)
    {
        object[] cs = s.objs[i].comps;
        for (int k = 0; k < cs.Length && k < bases[i]; k++) if (!(cs[k] is Dead) && (k >= comps[i].Length || comps[i][k] == null)) return true;
        return false;
    }
    // Returns true if a new one was made, whose Start() still has to run.
    static bool BringBack(int id, Snap s)
    {
        int above = s.objs[id].parent;
        Transform parent = above >= 0 && objs[above] != null ? objs[above].transform : null;
        if (objs[id] != null) Object.DestroyImmediate(objs[id]);
        else if (shelved.TryGetValue(id, out Kept k) && k.objs[0] != null)
        {
            shelved.Remove(id);
            k.objs[0].transform.SetParent(parent, false);
            if (parent == null) SceneManager.MoveGameObjectToScene(k.objs[0], SceneManager.GetActiveScene());
            for (int i = 0; i < k.ids.Length; i++) if (k.ids[i] >= 0 && k.objs[i] != null) { if (objs[k.ids[i]] != null) Object.DestroyImmediate(k.objs[i]); else { objs[k.ids[i]] = k.objs[i]; comps[k.ids[i]] = k.comps[i]; idOf[k.objs[i]] = k.ids[i]; } }
            return false;
        }
        Spare p = spares[id];
        GameObject made = parent ? Object.Instantiate(p.copy, parent, false) : Object.Instantiate(p.copy);
        List<GameObject> family = Family(made), originals = Family(p.copy);
        for (int i = 0; i < family.Count && i < p.ids.Length; i++)
        {
            if (family[i] == null) continue;
            family[i].name = originals[i].name.EndsWith("(Clone)") && i == 0 && id < names.Length ? names[id] : originals[i].name;
            if (p.ids[i] < 0 || p.ids[i] != id && objs[p.ids[i]] != null) Object.DestroyImmediate(family[i]); else Name(p.ids[i], family[i]);
        }
        return true;
    }

    internal struct Obj { public bool active; public int layer; public string tag; public Vector3 pos, scale; public Quaternion rot; public int parent; public object[] comps; }
    public sealed class Snap
    {
        internal Obj[] objs;
        internal bool[] gone;
        internal object[] statics;
        internal object routines;
        internal double time, fixedTime, unscaled, levelStart;
        internal int frame, steps;
        internal Was[][] was;
        internal (int, Vector3, Quaternion)[] bodies;
        internal float scale;
        internal UnityEngine.Random.State random;
        public Vector3 lastPos;
        public float lastHp;
        public bool loose;
        internal (KeyCode[], float[]) held;
    }

    static FieldInfo[] statics;
    static object[] staticStart;
    static FieldInfo[] ScriptFields(Type t)
    {
        if (!scriptFields.TryGetValue(t, out FieldInfo[] f)) scriptFields[t] = f = Fields(t, typeof(UnityEngine.MonoBehaviour)).Where(x => Mine(x.DeclaringType.Assembly)).ToArray();
        return f;
    }
    static readonly Dictionary<Type, FieldInfo[]> scriptFields = new Dictionary<Type, FieldInfo[]>();

    // Remember what every static field was before the game did anything.
    public static void RememberStatics()
    {
        var list = new List<FieldInfo>();
        foreach (Assembly a in AppDomain.CurrentDomain.GetAssemblies())
        {
            if (!Mine(a)) continue;
            foreach (Type t in a.GetTypes())
            {
                if (t.ContainsGenericParameters || a == typeof(GremlinState).Assembly && t != typeof(PlayerPrefs)) continue;
                foreach (FieldInfo f in t.GetFields(All)) if (f.IsStatic && !f.IsLiteral && !(t.Name.Contains("<>") && f.Name.StartsWith("<>"))) list.Add(f);
            }
            // Singleton<Player> and friends keep their static fields on a type of their own.
            foreach (Type t in a.GetTypes())
                for (Type b = t.BaseType; b != null; b = b.BaseType)
                    if (b.IsConstructedGenericType && !b.ContainsGenericParameters && Mine(b.Assembly))
                        foreach (FieldInfo f in b.GetFields(All)) if (f.IsStatic && !f.IsLiteral && !list.Contains(f)) list.Add(f);
        }
        statics = list.Where(f => { try { f.GetValue(null); return true; } catch { return false; } }).ToArray();
        staticStart = PackStatics(new Dictionary<object, object>(new Same()));
    }
    static object[] PackStatics(Dictionary<object, object> seen) => statics.Select(f => Pack(f.GetValue(null), seen, false)).ToArray();
    static void SetStatics(object[] want, Dictionary<object, object> made)
    {
        for (int i = 0; i < statics.Length; i++)
        {
            if (want[i] is Asis) continue;
            try { if (statics[i].IsInitOnly) Refill(statics[i].GetValue(null), Unpack(want[i], made)); else statics[i].SetValue(null, Unpack(want[i], made)); }
            catch (Exception e) { GremlinBridge.Bug("could not restore " + statics[i].DeclaringType.Name + "." + statics[i].Name + ": " + e.Message); }
        }
    }
    // A readonly list keeps being the same list, so only its contents are put back.
    static void Refill(object now, object want)
    {
        if (now == null || want == null || now.GetType() != want.GetType() || now.GetType().IsValueType || now is Delegate) return;
        if (now is Array a) { Array.Copy((Array)want, a, a.Length); return; }
        foreach (FieldInfo f in Fields(now.GetType())) f.SetValue(now, f.GetValue(want));
    }

    // Throw the level away, together with everything the game kept between levels.
    public static void Clean()
    {
        foreach (GameObject g in Roots()) if (g != null) Object.DestroyImmediate(g);
        GremlinRoutines.all.Clear();
        SetStatics(staticStart, new Dictionary<object, object>(new Same()));
        GremlinClock.time = GremlinClock.fixedTime = GremlinClock.unscaled = GremlinClock.levelStart = 0;
        GremlinClock.frame = GremlinClock.steps = 0;
        was.Clear();
        UnityEngine.Time.timeScale = 1;
        UnityEngine.Random.InitState(1);
    }

    sealed class Dead { public static readonly Dead one = new Dead(); } // a component that was destroyed
    public static bool grows; // do the game's scripts add components?
    static readonly List<Component> found = new List<Component>();
    static int[] bases; // how many components each object had at first
    static readonly Dictionary<int, List<Type>> added = new Dictionary<int, List<Type>>(); // the kinds that came after those

    // Give components that a script added a number too. Returns false if one of them cannot be saved.
    static bool Grow(int i)
    {
        objs[i].GetComponents(found);
        bool fine = true;
        foreach (Component c in found)
        {
            if (Array.IndexOf(comps[i], c) >= 0) continue;
            if (c is UnityEngine.MonoBehaviour) { fine = false; continue; } // its Start() still has to run
            if (!added.TryGetValue(i, out List<Type> kinds)) added[i] = kinds = new List<Type>();
            int k = kinds.FindIndex(t => t == c.GetType());
            while (k >= 0 && bases[i] + k < comps[i].Length && comps[i][bases[i] + k] != null) k = kinds.FindIndex(k + 1, t => t == c.GetType());
            if (k < 0) { k = kinds.Count; kinds.Add(c.GetType()); }
            if (comps[i].Length <= bases[i] + k) Array.Resize(ref comps[i], bases[i] + k + 1);
            comps[i][bases[i] + k] = c;
            busy[i] = true;
        }
        return fine;
    }
    // The components that scripts added have to be the same ones as in the saved moment.
    static void Prune(int i, object[] cs)
    {
        objs[i].GetComponents(found);
        foreach (Component c in found.ToArray()) if (Array.IndexOf(comps[i], c) < 0) Object.DestroyImmediate(c);
        for (int k = bases[i]; k < Math.Max(cs.Length, comps[i].Length); k++)
        {
            bool want = k < cs.Length && !(cs[k] is Dead), have = k < comps[i].Length && comps[i][k] != null;
            if (have && !want) Object.DestroyImmediate(comps[i][k]);
            if (have || !want) continue;
            if (comps[i].Length <= k) Array.Resize(ref comps[i], k + 1);
            comps[i][k] = objs[i].AddComponent(added[i][k - bases[i]]);
            busy[i] = true;
        }
    }

    // Texts on the screen, of either kind, without needing the packages they come from.
    static readonly Dictionary<Type, PropertyInfo> labels = new Dictionary<Type, PropertyInfo>();
    static PropertyInfo Label(Type t)
    {
        if (!labels.TryGetValue(t, out PropertyInfo p)) labels[t] = p = t.Namespace == "UnityEngine.UI" && t.Name == "Text" || t.Namespace == "TMPro" && t.Name.StartsWith("TextMeshPro") ? t.GetProperty("text") : null;
        return p;
    }

    static object SaveComp(Component c, Dictionary<object, object> seen)
    {
        if (c is UnityEngine.MonoBehaviour m)
        {
            if (Label(m.GetType()) is PropertyInfo label) return new object[] { m.enabled, label.GetValue(m) };
            FieldInfo[] fs = ScriptFields(m.GetType());
            var v = new object[fs.Length + 1];
            v[0] = m.enabled;
            for (int i = 0; i < fs.Length; i++) v[i + 1] = Pack(fs[i].GetValue(m), seen, false);
            return v;
        }
        switch (c)
        {
            case CharacterController cc: return new object[] { cc.enabled, cc.enabled && cc.isGrounded, cc.height, cc.center, cc.radius };
            case BoxCollider x: return new object[] { x.enabled, x.isTrigger, x.center, x.size };
            case SphereCollider x: return new object[] { x.enabled, x.isTrigger, x.center, x.radius };
            case CapsuleCollider x: return new object[] { x.enabled, x.isTrigger, x.center, x.radius, x.height };
            case Collider x: return new object[] { x.enabled, x.isTrigger };
            case BoxCollider2D x: return new object[] { x.enabled, x.isTrigger, x.offset, x.size };
            case CircleCollider2D x: return new object[] { x.enabled, x.isTrigger, x.offset, x.radius };
            case CapsuleCollider2D x: return new object[] { x.enabled, x.isTrigger, x.offset, x.size };
            case Collider2D x: return new object[] { x.enabled, x.isTrigger };
            case Rigidbody b: return new object[] { b.isKinematic, b.useGravity, b.isKinematic ? Vector3.zero : b.linearVelocity, b.isKinematic ? Vector3.zero : b.angularVelocity, (int)b.constraints, b.linearDamping };
            case Rigidbody2D b: return new object[] { (int)b.bodyType, b.gravityScale, b.linearVelocity, b.angularVelocity, (int)b.constraints, b.linearDamping, b.simulated };
            case SpriteRenderer r: return new object[] { r.enabled, r.flipX, r.flipY };
            case Renderer r: return new object[] { r.enabled };
            case Animator a: return SaveAnimator(a);
            case Animation a: return SaveAnimation(a);
            case Behaviour b: return new object[] { b.enabled };
        }
        return null;
    }

    static object SaveAnimator(Animator a)
    {
        if (!a.isActiveAndEnabled || a.runtimeAnimatorController == null) return new object[] { a.enabled };
        var layers = new object[a.layerCount];
        for (int i = 0; i < layers.Length; i++) { AnimatorStateInfo s = a.GetCurrentAnimatorStateInfo(i); layers[i] = (s.fullPathHash, s.normalizedTime, a.GetLayerWeight(i)); }
        var ps = a.parameters.Select(p => (object)(p.nameHash, (int)p.type, p.type == AnimatorControllerParameterType.Float ? a.GetFloat(p.nameHash) : p.type == AnimatorControllerParameterType.Int ? a.GetInteger(p.nameHash) : a.GetBool(p.nameHash) ? 1f : 0f)).ToArray();
        return new object[] { a.enabled, a.speed, layers, ps };
    }

    static object SaveAnimation(Animation a) => new object[] { a.enabled, a.Cast<AnimationState>().Select(s => (object)(s.name, s.enabled, s.time, s.weight, s.speed)).ToArray() };

    static void LoadComp(Component c, object[] v, Dictionary<object, object> made)
    {
        if (c is UnityEngine.MonoBehaviour m)
        {
            if (m.enabled != (bool)v[0]) m.enabled = (bool)v[0];
            if (Label(m.GetType()) is PropertyInfo label) { if ((string)label.GetValue(m) != (string)v[1]) label.SetValue(m, v[1]); return; }
            FieldInfo[] fs = ScriptFields(m.GetType());
            for (int i = 0; i < fs.Length; i++) if (!(v[i + 1] is Asis)) fs[i].SetValue(m, Unpack(v[i + 1], made));
            return;
        }
        switch (c)
        {
            case CharacterController cc:
                if (cc.enabled != (bool)v[0]) cc.enabled = (bool)v[0];
                if (cc.height != (float)v[2]) cc.height = (float)v[2];
                if (cc.center != (Vector3)v[3]) cc.center = (Vector3)v[3];
                if (cc.radius != (float)v[4]) cc.radius = (float)v[4];
                break;
            case Collider x:
                if (x.enabled != (bool)v[0]) x.enabled = (bool)v[0];
                if (x.isTrigger != (bool)v[1]) x.isTrigger = (bool)v[1];
                if (x is BoxCollider box) { if (box.center != (Vector3)v[2]) box.center = (Vector3)v[2]; if (box.size != (Vector3)v[3]) box.size = (Vector3)v[3]; }
                else if (x is SphereCollider ball) { if (ball.center != (Vector3)v[2]) ball.center = (Vector3)v[2]; if (ball.radius != (float)v[3]) ball.radius = (float)v[3]; }
                else if (x is CapsuleCollider pill) { if (pill.center != (Vector3)v[2]) pill.center = (Vector3)v[2]; if (pill.radius != (float)v[3]) pill.radius = (float)v[3]; if (pill.height != (float)v[4]) pill.height = (float)v[4]; }
                break;
            case Collider2D x:
                if (x.enabled != (bool)v[0]) x.enabled = (bool)v[0];
                if (x.isTrigger != (bool)v[1]) x.isTrigger = (bool)v[1];
                if (v.Length > 2 && x.offset != (Vector2)v[2]) x.offset = (Vector2)v[2];
                if (x is BoxCollider2D box2) { if (box2.size != (Vector2)v[3]) box2.size = (Vector2)v[3]; }
                else if (x is CircleCollider2D ball2) { if (ball2.radius != (float)v[3]) ball2.radius = (float)v[3]; }
                else if (x is CapsuleCollider2D pill2 && pill2.size != (Vector2)v[3]) pill2.size = (Vector2)v[3];
                break;
            case Rigidbody b:
                b.isKinematic = (bool)v[0]; b.useGravity = (bool)v[1]; b.constraints = (RigidbodyConstraints)(int)v[4]; b.linearDamping = (float)v[5];
                if (!b.isKinematic) { b.linearVelocity = (Vector3)v[2]; b.angularVelocity = (Vector3)v[3]; b.WakeUp(); }
                break;
            case Rigidbody2D b:
                b.bodyType = (RigidbodyType2D)(int)v[0]; b.gravityScale = (float)v[1]; b.constraints = (RigidbodyConstraints2D)(int)v[4]; b.linearDamping = (float)v[5]; b.simulated = (bool)v[6];
                if (b.bodyType != RigidbodyType2D.Static) { b.linearVelocity = (Vector2)v[2]; b.angularVelocity = (float)v[3]; }
                break;
            case Renderer r:
                if (r.enabled != (bool)v[0]) r.enabled = (bool)v[0];
                if (r is SpriteRenderer sr) { if (sr.flipX != (bool)v[1]) sr.flipX = (bool)v[1]; if (sr.flipY != (bool)v[2]) sr.flipY = (bool)v[2]; }
                break;
            case Animator a:
                if (a.enabled != (bool)v[0]) a.enabled = (bool)v[0];
                if (v.Length < 3 || !a.isActiveAndEnabled) break;
                a.speed = (float)v[1];
                foreach (object o in (object[])v[3])
                {
                    var (hash, type, value) = ((int, int, float))o;
                    var kind = (AnimatorControllerParameterType)type;
                    if (kind == AnimatorControllerParameterType.Float) a.SetFloat(hash, value);
                    else if (kind == AnimatorControllerParameterType.Int) a.SetInteger(hash, (int)value);
                    else if (kind == AnimatorControllerParameterType.Bool) a.SetBool(hash, value > 0);
                    else if (value > 0) a.SetTrigger(hash); else a.ResetTrigger(hash);
                }
                int layer = 0;
                foreach (object o in (object[])v[2]) { var (hash, time, weight) = ((int, float, float))o; if (hash != 0) a.Play(hash, layer, time); if (layer > 0) a.SetLayerWeight(layer, weight); layer++; }
                a.Update(0);
                break;
            case Animation a:
                if (a.enabled != (bool)v[0]) a.enabled = (bool)v[0];
                foreach (object o in (object[])v[1]) { var (name, on, time, weight, speed) = ((string, bool, float, float, float))o; AnimationState s = a[name]; s.enabled = on; s.time = time; s.weight = weight; s.speed = speed; }
                a.Sample();
                break;
            case Behaviour b: if (b.enabled != (bool)v[0]) b.enabled = (bool)v[0]; break;
        }
    }

    static readonly float[] downs = { -0.02f, -0.04f, -0.1f, -0.2f, -0.4f }, ups = { 0.0001f, 0.01f, 0.05f };
    static Obj[] baseObjs;
    public static Snap Save(bool isBase = false)
    {
        bool fine = Welcome();
        var seen = new Dictionary<object, object>(new Same());
        var s = new Snap { objs = new Obj[objs.Length], gone = new bool[objs.Length], time = GremlinClock.time, fixedTime = GremlinClock.fixedTime, unscaled = GremlinClock.unscaled, levelStart = GremlinClock.levelStart, frame = GremlinClock.frame, steps = GremlinClock.steps, was = was.ToArray(), scale = UnityEngine.Time.timeScale, random = UnityEngine.Random.state, held = Input.Held() };
        for (int i = 0; i < objs.Length; i++)
        {
            GameObject g = objs[i];
            if (g == null) { s.gone[i] = true; continue; }
            if (grows && !Grow(i)) fine = false;
            Transform t = g.transform;
            s.objs[i] = new Obj { active = g.activeSelf, layer = g.layer, tag = g.tag, pos = t.localPosition, rot = t.localRotation, scale = t.localScale, parent = t.parent ? IdOf(t.parent.gameObject) : -1, comps = new object[comps[i].Length] };
            for (int k = 0; k < comps[i].Length; k++) s.objs[i].comps[k] = comps[i][k] != null ? SaveComp(comps[i][k], seen) : Dead.one;
        }
        // A body that was just teleported is already elsewhere than the object you see, until the next step.
        s.bodies = new (int, Vector3, Quaternion)[0];
        for (int i = 0; i < objs.Length; i++)
        {
            if (!busy[i] || objs[i] == null || !objs[i].activeInHierarchy) continue;
            // If the object itself was moved since the last step, the body will follow it, and not the other way around.
            if (after == null || after.Length != objs.Length || objs[i].transform.position != after[i]) continue;
            foreach (Component c in comps[i])
            {
                if (c == null) continue;
                if (c is Rigidbody2D a && a.simulated && ((Vector2)a.transform.position - a.position).sqrMagnitude > 1e-9f) s.bodies = s.bodies.Append((i, (Vector3)a.position, Quaternion.Euler(0, 0, a.rotation))).ToArray();
                else if (c is Rigidbody b && (b.transform.position - b.position).sqrMagnitude > 1e-9f) s.bodies = s.bodies.Append((i, b.position, b.rotation)).ToArray();
            }
        }
        s.statics = PackStatics(seen);
        s.routines = Pack(GremlinRoutines.all, seen);
        if (isBase) baseObjs = s.objs;
        s.loose = !fine || TweensRunning() || InOneWay();
        return s;
    }

    // What the physics saw just before each of the last few steps. Unity only reports a touch a step or two
    // after it happens, so going back to a moment means letting the physics take these steps again.
    internal struct Was { public int obj; public bool active; public Vector3 pos, speed, spin, at; public Quaternion rot, turn; public bool[] on; }
    static Vector3[] after; // where every object was right after the last physics step
    public static void Stepped()
    {
        if (objs == null || busy == null) return;
        if (after == null || after.Length != objs.Length) after = new Vector3[objs.Length];
        for (int i = 0; i < objs.Length; i++) if (busy[i] && objs[i] != null) after[i] = objs[i].transform.position;
    }
    static Component BodyOf(int i) => objs[i] == null ? null : comps[i].FirstOrDefault(c => (c is Rigidbody2D || c is Rigidbody) && c != null);
    static readonly List<Was[]> was = new List<Was[]>();
    static bool Lit(Component c) => c is Collider a ? a.enabled : c is Collider2D b && b.enabled;
    public static void Note()
    {
        if (objs == null || busy == null) return;
        var list = new List<Was>();
        for (int i = 0; i < objs.Length; i++)
        {
            if (!busy[i] || objs[i] == null) continue;
            Transform t = objs[i].transform;
            var on = new bool[comps[i].Length];
            for (int k = 0; k < on.Length; k++) on[k] = comps[i][k] != null && Lit(comps[i][k]);
            var w = new Was { obj = i, active = objs[i].activeSelf, pos = t.localPosition, rot = t.localRotation, on = on };
            foreach (Component c in comps[i])
            {
                if (c == null) continue;
                if (c is Rigidbody2D a) { w.at = a.position; w.turn = Quaternion.Euler(0, 0, a.rotation); w.speed = a.linearVelocity; w.spin.z = a.angularVelocity; }
                else if (c is Rigidbody b) { w.at = b.position; w.turn = b.rotation; if (!b.isKinematic) { w.speed = b.linearVelocity; w.spin = b.angularVelocity; } }
            }
            list.Add(w);
        }
        if (was.Count == 4) was.RemoveAt(0);
        was.Add(list.ToArray());
    }
    public static void Retrace(Snap s, Action step)
    {
        // Bodies that are moved by a script are on their way to wherever they were next.
        var next = new Dictionary<int, (Vector3, Quaternion)>[s.was.Length];
        for (int n = 0; n < next.Length; n++)
        {
            next[n] = new Dictionary<int, (Vector3, Quaternion)>();
            if (n + 1 < next.Length) foreach (Was w in s.was[n + 1]) next[n][w.obj] = (w.at, w.turn);
            else foreach (Was w in s.was[n]) if (BodyOf(w.obj) is Rigidbody2D a) next[n][w.obj] = (a.position, Quaternion.Euler(0, 0, a.rotation)); else if (BodyOf(w.obj) is Rigidbody b) next[n][w.obj] = (b.position, b.rotation);
        }
        for (int n = 0; n < next.Length; n++)
        {
            foreach (Was w in s.was[n])
            {
                GameObject g = objs[w.obj];
                if (g == null) continue;
                if (g.activeSelf != w.active) g.SetActive(w.active);
                g.transform.localPosition = w.pos;
                g.transform.localRotation = w.rot;
                for (int k = 0; k < w.on.Length && k < comps[w.obj].Length; k++)
                {
                    if (comps[w.obj][k] is Collider a) { if (a.enabled != w.on[k]) a.enabled = w.on[k]; }
                    else if (comps[w.obj][k] is Collider2D b && b.enabled != w.on[k]) b.enabled = w.on[k];
                }
            }
            Physics.SyncTransforms();
            Physics2D.SyncTransforms();
            foreach (Was w in s.was[n])
            {
                if (!w.active || !next[n].TryGetValue(w.obj, out var to)) continue;
                Component body = BodyOf(w.obj);
                if (body is Rigidbody2D a && a.simulated && a.gameObject.activeInHierarchy)
                {
                    if (a.bodyType == RigidbodyType2D.Dynamic) { a.linearVelocity = w.speed; a.angularVelocity = w.spin.z; }
                    else if (a.bodyType == RigidbodyType2D.Kinematic) { a.MovePosition(to.Item1); a.MoveRotation(to.Item2); }
                }
                else if (body is Rigidbody b && b.gameObject.activeInHierarchy)
                {
                    if (b.isKinematic) { b.MovePosition(to.Item1); b.MoveRotation(to.Item2); } else { b.linearVelocity = w.speed; b.angularVelocity = w.spin; }
                }
            }
            step();
        }
        was.Clear();
        was.AddRange(s.was);
    }

    // Objects that were made during play.
    static List<GameObject> New()
    {
        List<GameObject> all = Everything();
        all.RemoveAll(idOf.ContainsKey);
        return all;
    }

    // Halfway through a one-way platform, the physics remembers which side something came from.
    // That cannot be saved.
    static bool InOneWay()
    {
        for (int i = 0; i < objs.Length; i++)
        {
            if (objs[i] == null || !(objs[i].GetComponent<PlatformEffector2D>() is PlatformEffector2D e) || !e.enabled || !e.useOneWay) continue;
            foreach (Component c in comps[i])
            {
                if (!(c is Collider2D way) || !way.usedByEffector || !way.enabled) continue;
                for (int k = 0; k < objs.Length; k++)
                {
                    if (k == i || !busy[k] || objs[k] == null) continue;
                    foreach (Component o in comps[k])
                    {
                        if (!(o is Collider2D other) || other.isTrigger || !other.isActiveAndEnabled || other.attachedRigidbody == null || !other.bounds.Intersects(way.bounds)) continue;
                        ColliderDistance2D gap = Physics2D.Distance(other, way);
                        if (gap.isValid && gap.isOverlapped && gap.distance < -.03f) return true;
                    }
                }
            }
        }
        return false;
    }

    static MethodInfo tweens;
    static bool looked;
    static bool TweensRunning()
    {
        if (!looked)
        {
            looked = true;
            foreach (Assembly a in AppDomain.CurrentDomain.GetAssemblies()) tweens ??= a.GetType("DG.Tweening.DOTween")?.GetMethod("TotalPlayingTweens", BindingFlags.Public | BindingFlags.Static);
        }
        return tweens != null && (int)tweens.Invoke(null, null) > 0;
    }

    // Can this be put back without loading the level again?
    public static bool Handy(Snap s)
    {
        return !TweensRunning() && Missing(s) != null;
    }

    // Returns true when something was switched on that has never been on before. Its Start() still has to run.
    public static bool Load(Snap s)
    {
        bool woken = false;
        bool before = MonoBehaviour.restoring;
        MonoBehaviour.restoring = true;
        foreach (GameObject g in New()) if (g != null) Object.DestroyImmediate(g);
        for (int i = 0; i < objs.Length; i++) if ((i >= s.objs.Length || s.gone[i]) && objs[i] != null) Shelve(i);
        foreach (int i in Missing(s) ?? new List<int>()) woken |= BringBack(i, s);
        for (int i = 0; i < s.objs.Length; i++) if (s.gone[i] && objs[i] != null) Shelve(i);
        if (grows) for (int i = 0; i < s.objs.Length; i++) if (objs[i] != null && !s.gone[i]) Prune(i, s.objs[i].comps);
        for (int i = 0; i < s.objs.Length; i++)
        {
            GameObject g = objs[i];
            if (g == null || s.gone[i]) continue;
            Obj want = s.objs[i];
            Transform t = g.transform;
            int parent = t.parent ? IdOf(t.parent.gameObject) : -1;
            if (parent != want.parent && (want.parent < 0 || objs[want.parent] != null)) t.SetParent(want.parent < 0 ? null : objs[want.parent].transform, false);
            if (t.localPosition != want.pos || busy[i]) t.localPosition = want.pos;
            if (t.localRotation != want.rot || busy[i]) t.localRotation = want.rot;
            if (t.localScale != want.scale) t.localScale = want.scale;
            if (g.layer != want.layer) g.layer = want.layer;
            if (!g.CompareTag(want.tag)) g.tag = want.tag;
            if (g.activeSelf != want.active) { g.SetActive(want.active); if (want.active && i < baseObjs.Length && !baseObjs[i].active) woken = true; }
        }
        var made = new Dictionary<object, object>(new Same());
        for (int i = 0; i < s.objs.Length; i++)
        {
            if (objs[i] == null || s.gone[i]) continue;
            object[] cs = s.objs[i].comps;
            for (int k = 0; k < cs.Length && k < comps[i].Length; k++)
                if (comps[i][k] == null || cs[k] == null) continue;
                else if (cs[k] is Dead) Object.DestroyImmediate(comps[i][k]);
                else LoadComp(comps[i][k], (object[])cs[k], made);
        }
        MonoBehaviour.restoring = before;
        SetStatics(s.statics, made);
        GremlinRoutines.all = (List<Coroutine>)Unpack(s.routines, made);
        GremlinClock.time = s.time; GremlinClock.fixedTime = s.fixedTime; GremlinClock.unscaled = s.unscaled; GremlinClock.levelStart = s.levelStart; GremlinClock.frame = s.frame; GremlinClock.steps = s.steps;
        UnityEngine.Time.timeScale = s.scale;
        UnityEngine.Random.state = s.random;
        Input.Hold(s.held);
        for (int i = 0; i < s.objs.Length; i++)
        {
            if (objs[i] == null || s.gone[i] || !busy[i]) continue;
            for (int k = 0; k < comps[i].Length; k++)
                if (comps[i][k] is CharacterController cc && cc.enabled && s.objs[i].comps[k] is object[] v && cc.isGrounded != (bool)v[1])
                {
                    // Whether it is on the ground is only known from its last move, so make that move again.
                    Physics.SyncTransforms();
                    foreach (float d in (bool)v[1] ? downs : ups)
                    {
                        cc.Move(new Vector3(0, d, 0));
                        cc.transform.localPosition = s.objs[i].pos;
                        if (cc.isGrounded == (bool)v[1]) break;
                        Physics.SyncTransforms();
                    }
                }
        }
        Physics.SyncTransforms();
        Physics2D.SyncTransforms();
        foreach (var (i, at, turn) in s.bodies)
        {
            Component c = BodyOf(i);
            if (c is Rigidbody2D a) { a.position = at; a.rotation = turn.eulerAngles.z; } else if (c is Rigidbody b) { b.position = at; b.rotation = turn; }
        }
        return woken;
    }
}

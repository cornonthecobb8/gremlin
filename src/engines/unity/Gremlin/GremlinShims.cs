// Stand-ins for a few Unity classes. They have the same names but no namespace, and C# prefers
// those, so the game's own scripts use them without being changed. That is how Gremlin can press
// buttons, turn back the clock, and save a coroutine that is halfway through.
// This only happens in Gremlin's private copy of the project.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Reflection;
using UE = UnityEngine;

public static class Time
{
    public static float time => (float)timeAsDouble;
    public static double timeAsDouble => UE.Time.inFixedTimeStep ? GremlinClock.fixedTime : GremlinClock.time;
    public static float deltaTime => UE.Time.deltaTime;
    public static float fixedTime => (float)GremlinClock.fixedTime;
    public static double fixedTimeAsDouble => GremlinClock.fixedTime;
    public static float unscaledTime => (float)GremlinClock.unscaled;
    public static double unscaledTimeAsDouble => GremlinClock.unscaled;
    public static float fixedUnscaledTime => (float)GremlinClock.unscaled;
    public static double fixedUnscaledTimeAsDouble => GremlinClock.unscaled;
    public static float unscaledDeltaTime => GremlinClock.step / GremlinClock.draws;
    public static float fixedUnscaledDeltaTime => GremlinClock.step;
    public static float smoothDeltaTime => UE.Time.deltaTime;
    public static float realtimeSinceStartup => (float)GremlinClock.unscaled;
    public static double realtimeSinceStartupAsDouble => GremlinClock.unscaled;
    public static float timeSinceLevelLoad => (float)(timeAsDouble - GremlinClock.levelStart);
    public static double timeSinceLevelLoadAsDouble => timeAsDouble - GremlinClock.levelStart;
    public static int frameCount => GremlinClock.frame;
    public static int renderedFrameCount => GremlinClock.frame;
    public static bool inFixedTimeStep => UE.Time.inFixedTimeStep;
    public static float timeScale { get => UE.Time.timeScale; set => UE.Time.timeScale = value; }
    public static float fixedDeltaTime { get => UE.Time.fixedDeltaTime; set { } }
    public static float maximumDeltaTime { get => UE.Time.maximumDeltaTime; set { } }
    public static float maximumParticleDeltaTime { get => UE.Time.maximumParticleDeltaTime; set { } }
    public static int captureFramerate { get => 0; set { } }
    public static float captureDeltaTime { get => 0; set { } }
}

public static class GremlinClock
{
    public static double time, fixedTime, unscaled, levelStart;
    public static int frame, steps; // steps: physics steps so far
    public static float step = 0.02f;
    public static int draws = 1; // frames drawn per physics step
}

public static class PlayerPrefs // so a test never touches real saves
{
    static Dictionary<string, object> kept = new Dictionary<string, object>();
    static T Get<T>(string key, T other) => kept.TryGetValue(key, out object v) && v is T t ? t : other;
    public static int GetInt(string key, int other = 0) => Get(key, other);
    public static float GetFloat(string key, float other = 0) => Get(key, other);
    public static string GetString(string key, string other = "") => Get(key, other);
    public static void SetInt(string key, int value) => kept[key] = value;
    public static void SetFloat(string key, float value) => kept[key] = value;
    public static void SetString(string key, string value) => kept[key] = value;
    public static bool HasKey(string key) => kept.ContainsKey(key);
    public static void DeleteKey(string key) => kept.Remove(key);
    public static void DeleteAll() => kept.Clear();
    public static void Save() { }
}

public static class Input
{
    internal class Axis { public string name; public UE.KeyCode[] minus, plus; public float gravity, sensitivity; public bool snap, invert; }
    internal static List<Axis> axes = new List<Axis>();
    static HashSet<UE.KeyCode> now = new HashSet<UE.KeyCode>(), before = new HashSet<UE.KeyCode>();
    static float[] smooth = new float[0];

    internal static void Set(IEnumerable<UE.KeyCode> down)
    {
        before = now;
        now = new HashSet<UE.KeyCode>(down);
        if (smooth.Length != axes.Count) smooth = new float[axes.Count];
        for (int i = 0; i < axes.Count; i++)
        {
            Axis a = axes[i];
            float want = Raw(a), dt = GremlinClock.step / GremlinClock.draws;
            if (want != 0)
            {
                if (a.snap && smooth[i] * want < 0) smooth[i] = 0;
                smooth[i] = UE.Mathf.MoveTowards(smooth[i], want, a.sensitivity * dt);
            }
            else smooth[i] = UE.Mathf.MoveTowards(smooth[i], 0, a.gravity * dt);
        }
    }

    internal static void Again() => Set(now); // another frame with the same keys down

    // What is held down, for saving and going back.
    internal static (UE.KeyCode[], float[]) Held() { var k = new UE.KeyCode[now.Count]; now.CopyTo(k); return (k, (float[])smooth.Clone()); }
    internal static void Hold((UE.KeyCode[], float[]) held) { now = new HashSet<UE.KeyCode>(held.Item1); before = now; smooth = (float[])held.Item2.Clone(); }

    static bool Any(UE.KeyCode[] keys, HashSet<UE.KeyCode> set) { foreach (UE.KeyCode k in keys) if (set.Contains(k)) return true; return false; }
    static float Raw(Axis a) => ((Any(a.plus, now) ? 1 : 0) - (Any(a.minus, now) ? 1 : 0)) * (a.invert ? -1 : 1);

    public static float GetAxisRaw(string name) { foreach (Axis a in Named(name)) { float v = Raw(a); if (v != 0) return v; } return 0; }
    public static float GetAxis(string name)
    {
        float best = 0;
        for (int i = 0; i < axes.Count; i++) if (axes[i].name == name && i < smooth.Length && UE.Mathf.Abs(smooth[i]) > UE.Mathf.Abs(best)) best = smooth[i];
        Named(name);
        return best;
    }
    static List<Axis> Named(string name)
    {
        List<Axis> found = axes.FindAll(a => a.name == name);
        if (found.Count == 0) throw new ArgumentException($"Input Axis {name} is not setup.");
        return found;
    }
    static bool Button(string name, HashSet<UE.KeyCode> set) { foreach (Axis a in Named(name)) if (Any(a.plus, set)) return true; return false; }
    public static bool GetButton(string name) => Button(name, now);
    public static bool GetButtonDown(string name) => Button(name, now) && !Button(name, before);
    public static bool GetButtonUp(string name) => !Button(name, now) && Button(name, before);
    public static bool GetKey(UE.KeyCode k) => now.Contains(k);
    public static bool GetKeyDown(UE.KeyCode k) => now.Contains(k) && !before.Contains(k);
    public static bool GetKeyUp(UE.KeyCode k) => !now.Contains(k) && before.Contains(k);
    public static bool GetKey(string k) => GetKey(Code(k));
    public static bool GetKeyDown(string k) => GetKeyDown(Code(k));
    public static bool GetKeyUp(string k) => GetKeyUp(Code(k));
    static UE.KeyCode MouseKey(int b) => UE.KeyCode.Mouse0 + b;
    public static bool GetMouseButton(int b) => GetKey(MouseKey(b));
    public static bool GetMouseButtonDown(int b) => GetKeyDown(MouseKey(b));
    public static bool GetMouseButtonUp(int b) => GetKeyUp(MouseKey(b));
    public static bool anyKey => now.Count > 0;
    public static bool anyKeyDown { get { foreach (UE.KeyCode k in now) if (!before.Contains(k)) return true; return false; } }
    public static string inputString => "";
    public static UE.Vector3 mousePosition => new UE.Vector3(UE.Screen.width / 2f, UE.Screen.height / 2f, 0);
    public static UE.Vector3 mousePositionDelta => UE.Vector3.zero;
    public static UE.Vector2 mouseScrollDelta => UE.Vector2.zero;
    public static bool mousePresent => true;
    public static UE.Vector3 acceleration => UE.Vector3.zero;
    public static int touchCount => 0;
    public static UE.Touch[] touches => new UE.Touch[0];
    public static UE.Touch GetTouch(int i) => throw new ArgumentException("Index out of bounds.");
    public static bool touchSupported => false;
    public static bool multiTouchEnabled { get; set; }
    public static bool simulateMouseWithTouches { get; set; }
    public static string[] GetJoystickNames() => new string[0];
    public static void ResetInputAxes() { now.Clear(); before.Clear(); smooth = new float[axes.Count]; }

    static readonly Dictionary<string, UE.KeyCode> codes = new Dictionary<string, UE.KeyCode>();
    internal static UE.KeyCode Code(string name)
    {
        if (codes.TryGetValue(name, out UE.KeyCode k)) return k;
        string s = name.Trim().ToLowerInvariant();
        if (s == "left" || s == "right" || s == "up" || s == "down") s += "arrow";
        else if (s.Length == 1 && char.IsDigit(s[0])) s = "alpha" + s;
        else if (s == "enter") s = "return";
        else if (s == "esc") s = "escape";
        s = s.Replace(" ", "").Replace("ctrl", "control").Replace("cmd", "command");
        if (!Enum.TryParse(s, true, out k)) k = UE.KeyCode.None;
        return codes[name] = k;
    }
}

// A coroutine that Gremlin runs itself, so that it can be copied halfway through.
public sealed class Coroutine : UE.YieldInstruction
{
    internal UE.MonoBehaviour owner;
    internal string name;
    internal List<IEnumerator> stack = new List<IEnumerator>();
    internal object waiting;     // null: next frame
    internal double until, untilUnscaled;
    internal int since;          // the physics step it started waiting in
    internal bool done;
    // The same class runs Invoke, InvokeRepeating and Destroy with a delay.
    internal string method;
    internal float every;
    internal UE.Object doomed;
}

public abstract class MonoBehaviour : UE.MonoBehaviour
{
    public new Coroutine StartCoroutine(IEnumerator routine) => GremlinRoutines.Start(this, routine, null);
    public new Coroutine StartCoroutine(string method) => StartCoroutine(method, null);
    public new Coroutine StartCoroutine(string method, object value)
    {
        MethodInfo m = GremlinRoutines.Find(this, method);
        return GremlinRoutines.Start(this, (IEnumerator)m.Invoke(this, m.GetParameters().Length == 0 ? null : new[] { value }), method);
    }
    public new void StopCoroutine(Coroutine c) { if (c != null) c.done = true; }
    public new void StopCoroutine(IEnumerator e) { foreach (Coroutine c in GremlinRoutines.all) if (c.owner == this && c.stack.Count > 0 && c.stack[0] == e) c.done = true; }
    public new void StopCoroutine(string method) { foreach (Coroutine c in GremlinRoutines.all) if (c.owner == this && c.name == method) c.done = true; }
    public new void StopAllCoroutines() { foreach (Coroutine c in GremlinRoutines.all) if (c.owner == this && c.method == null && c.doomed is null) c.done = true; }
    public new void Invoke(string method, float delay) => InvokeRepeating(method, delay, 0);
    public new void InvokeRepeating(string method, float delay, float every) => GremlinRoutines.all.Add(new Coroutine { owner = this, method = method, every = every, until = Time.timeAsDouble + delay });
    public new void CancelInvoke() { foreach (Coroutine c in GremlinRoutines.all) if (c.owner == this && c.method != null) c.done = true; }
    public new void CancelInvoke(string method) { foreach (Coroutine c in GremlinRoutines.all) if (c.owner == this && c.method == method) c.done = true; }
    public new bool IsInvoking() => GremlinRoutines.all.Exists(c => !c.done && c.owner == this && c.method != null);
    public new bool IsInvoking(string method) => GremlinRoutines.all.Exists(c => !c.done && c.owner == this && c.method == method);
    internal static bool restoring; // nothing is really destroyed while Gremlin goes back to a moment
    public static new void Destroy(UE.Object o) { if (!restoring) UE.Object.Destroy(o); }
    public static new void Destroy(UE.Object o, float delay)
    {
        if (delay <= 0) Destroy(o); else GremlinRoutines.all.Add(new Coroutine { doomed = o, until = Time.timeAsDouble + delay });
    }
}

public static class GremlinRoutines
{
    internal static List<Coroutine> all = new List<Coroutine>();
    internal enum When { Update, Fixed, End }

    internal static MethodInfo Find(object o, string method)
    {
        for (Type t = o.GetType(); t != null; t = t.BaseType)
        {
            MethodInfo m = t.GetMethod(method, BindingFlags.Instance | BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.DeclaredOnly);
            if (m != null) return m;
        }
        throw new MissingMethodException($"There is no method called {method} on {o.GetType().Name}.");
    }

    internal static Coroutine Start(UE.MonoBehaviour owner, IEnumerator routine, string name)
    {
        if (routine == null) throw new NullReferenceException("routine is null");
        var c = new Coroutine { owner = owner, name = name };
        if (!owner.gameObject.activeInHierarchy)
        {
            UE.Debug.LogError($"Coroutine couldn't be started because the the game object '{owner.name}' is inactive!");
            c.done = true;
            return c;
        }
        c.stack.Add(routine);
        all.Add(c);
        Advance(c);
        return c;
    }

    // Runs one coroutine until it has to wait for something again.
    static void Advance(Coroutine c)
    {
        for (int guard = 0; guard < 10000 && !c.done; guard++)
        {
            IEnumerator top = c.stack[c.stack.Count - 1];
            bool more;
            try { more = top.MoveNext(); }
            catch (Exception e) { UE.Debug.LogException(e, c.owner); c.done = true; return; }
            if (!more)
            {
                c.stack.RemoveAt(c.stack.Count - 1);
                if (c.stack.Count == 0) { c.done = true; return; }
                continue;
            }
            object y = top.Current;
            c.waiting = y;
            c.since = GremlinClock.steps;
            if (top is UE.CustomYieldInstruction) { c.waiting = null; return; } // ask again next frame
            if (y is UE.WaitForSecondsRealtime real) { c.untilUnscaled = GremlinClock.unscaled + real.waitTime; return; }
            if (y is IEnumerator inner) { c.stack.Add(inner); continue; }
            if (y is UE.WaitForSeconds w) c.until = Time.timeAsDouble + (float)seconds.GetValue(w);
            return;
        }
    }
    static readonly FieldInfo seconds = typeof(UE.WaitForSeconds).GetField("m_Seconds", BindingFlags.Instance | BindingFlags.NonPublic | BindingFlags.Public);

    static bool Ready(Coroutine c, When when)
    {
        object w = c.waiting;
        if (c.method != null || !(c.doomed is null)) return when == When.Update && GremlinClock.time >= c.until - 1e-6;
        // Unity does this right after the physics step. Here it waits until just before the next one, so that
        // a platform's next move is never half done at the moment that gets saved.
        if (w is UE.WaitForFixedUpdate) return when == When.Fixed && GremlinClock.steps > c.since;
        if (w is UE.WaitForEndOfFrame) return when == When.End;
        if (when != When.Update) return false;
        if (w is UE.WaitForSeconds) return GremlinClock.time >= c.until - 1e-6;
        if (w is UE.WaitForSecondsRealtime) return GremlinClock.unscaled >= c.untilUnscaled - 1e-6;
        if (w is Coroutine other) return other.done;
        if (w is UE.AsyncOperation op) return op.isDone;
        return true;
    }

    internal static void Run(When when)
    {
        if (all.Count == 0) return;
        foreach (Coroutine c in all.ToArray())
        {
            if (c.done) continue;
            if (!(c.doomed is null)) { if (Ready(c, when)) { c.done = true; if (c.doomed != null) UE.Object.Destroy(c.doomed); } continue; }
            if (c.owner == null || (c.method == null && !c.owner.gameObject.activeInHierarchy)) { c.done = true; continue; }
            if (!Ready(c, when)) continue;
            if (c.method != null)
            {
                if (c.every > 0) c.until += c.every; else c.done = true;
                try { Find(c.owner, c.method).Invoke(c.owner, null); }
                catch (Exception e) { UE.Debug.LogException(e is TargetInvocationException && e.InnerException != null ? e.InnerException : e, c.owner); }
                continue;
            }
            Advance(c);
        }
        all.RemoveAll(c => c.done);
    }
}

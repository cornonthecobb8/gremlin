// Lets Gremlin play a Unity game from outside: loads a level, presses buttons, reports where
// the player is, and puts the whole scene back to an earlier moment when asked.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net.Sockets;
using System.Reflection;
using System.Text;
using UnityEngine;
using UnityEngine.LowLevel;
using UnityEngine.SceneManagement;
using UnityEngine.Tilemaps;
using Loop = UnityEngine.PlayerLoop;
using Map = System.Collections.Generic.Dictionary<string, object>;
using Row = System.Collections.Generic.List<object>;
using UTime = UnityEngine.Time;

public static partial class GremlinBridge
{
    static Map setup;
    static StreamReader reader;
    static StreamWriter writer;
    static readonly List<Row> errors = new List<Row>();
    static int bugs;
    public static void Bug(string what) { if (bugs++ < 5) Console.WriteLine("GREMLIN BUG: " + what); }

    [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.SubsystemRegistration)]
    static void Boot()
    {
        string[] args = Environment.GetCommandLineArgs();
        int at = Array.IndexOf(args, "--gremlin");
        if (at < 0) return;
        setup = (Map)GremlinJson.Read(File.ReadAllText(args[at + 2]));
        var tcp = new TcpClient("127.0.0.1", int.Parse(args[at + 1])) { NoDelay = true };
        reader = new StreamReader(tcp.GetStream(), new UTF8Encoding(false), false, 1 << 16);
        writer = new StreamWriter(tcp.GetStream(), new UTF8Encoding(false), 1 << 16);
        GremlinState.grows = setup.TryGetValue("grows", out object grows) && grows is true;
        foreach (object a in (Row)setup["assemblies"]) GremlinState.gameAssemblies.Add((string)a);
        foreach (Map a in (Row)setup["axes"])
            Input.axes.Add(new Input.Axis { name = (string)a["name"], minus = Keys(a, "minus"), plus = Keys(a, "plus"), gravity = F(a["gravity"]), sensitivity = F(a["sensitivity"]), snap = (bool)a["snap"], invert = (bool)a["invert"] });
        GremlinState.RememberStatics();
        Application.logMessageReceived += (text, trace, type) =>
        {
            if (type != LogType.Exception || errors.Count >= 50) return;
            string line = trace.Split('\n').FirstOrDefault(l => l.Trim() != "" && !l.Contains("Gremlin") && !l.StartsWith("UnityEngine.") && !l.StartsWith("System.")) ?? trace.Split('\n')[0];
            errors.Add(new Row { text, line.Trim(), step });
        };
        Application.runInBackground = true;
        Application.targetFrameRate = -1;
        QualitySettings.vSyncCount = 0;
        AudioListener.volume = 0;
        GremlinClock.step = UTime.fixedDeltaTime;
        if (setup.TryGetValue("fps", out object fps) && fps != null) GremlinClock.draws = Mathf.Max(1, Mathf.RoundToInt(F(fps) * UTime.fixedDeltaTime));
        SetupButtons();

        PlayerLoopSystem loop = PlayerLoop.GetCurrentPlayerLoop();
        var parts = loop.subSystemList.ToList();
        for (int i = 0; i < parts.Count; i++)
        {
            if (parts[i].type == typeof(Loop.FixedUpdate))
            {
                Add(parts, i, FixedBegin, true);
                Add(parts, i, () => GremlinClock.steps++, false);
                // Right before the physics takes a step, note what it is about to see.
                PlayerLoopSystem p = parts[i];
                var subs = p.subSystemList.ToList();
                int spot = subs.FindIndex(s => s.type != null && s.type.Name.StartsWith("Physics"));
                subs.Insert(spot < 0 ? subs.Count - 1 : spot, new PlayerLoopSystem { type = typeof(GremlinBridge), updateDelegate = () => { if (phase != "over") GremlinState.Note(); } });
                int last = subs.FindLastIndex(s => s.type != null && s.type.Name.StartsWith("Physics"));
                subs.Insert(last < 0 ? subs.Count - 1 : last + 1, new PlayerLoopSystem { type = typeof(GremlinBridge), updateDelegate = GremlinState.Stepped });
                p.subSystemList = subs.ToArray();
                parts[i] = p;
            }
            if (parts[i].type == typeof(Loop.Update)) Add(parts, i, () => GremlinRoutines.Run(GremlinRoutines.When.Update), false);
        }
        // Nobody is watching, so skip drawing, sound and the like. (For pictures, only the sound.)
        if (setup.ContainsKey("draw")) idle = new[] { "Audio", "Video", "XR", "PlayerConnection", "Analytics" };
        for (int i = 0; i < parts.Count; i++)
        {
            PlayerLoopSystem p = parts[i];
            if (p.subSystemList == null || p.type == typeof(Loop.TimeUpdate)) continue;
            p.subSystemList = p.subSystemList.Where(s => !(s.type != null && idle.Any(s.type.Name.Contains))).ToArray();
            parts[i] = p;
        }
        parts.Insert(0, new PlayerLoopSystem { type = typeof(GremlinBridge), updateDelegate = Begin });
        parts.Add(new PlayerLoopSystem { type = typeof(GremlinBridge), updateDelegate = End });
        if (setup.ContainsKey("debug")) foreach (PlayerLoopSystem p in parts) Console.WriteLine("LOOP " + p.type?.Name + ": " + string.Join(" ", (p.subSystemList ?? new PlayerLoopSystem[0]).Select(s => s.type?.Name)));
        loop.subSystemList = parts.ToArray();
        PlayerLoop.SetPlayerLoop(loop);
        SceneManager.sceneLoaded += (s, m) => { if (m == LoadSceneMode.Single) { loads++; GremlinClock.levelStart = GremlinClock.time; } };
    }

    static string[] idle = { "Render", "Audio", "Video", "XR", "Profiler", "PlayerConnection", "Analytics", "WebRequest", "Present", "Enlighten", "Batch", "VFX", "Wind", "Cloth", "SortingGroup", "Canvases", "SendMouseEvents", "ClearLines", "ClearIntermediate", "InputEndFrame", "Screen", "TextureStreaming", "Substance", "GameCenter", "Tango", "AR", "Cursor", "Kinect", "Resolution", "Lights", "Skin", "GUI", "ParticleSystem", "MemoryFrame", "Presentation", "Batches", "LineRenderer", "TrailRenderer", "LateUpdateVideo" };

    static void Add(List<PlayerLoopSystem> parts, int i, PlayerLoopSystem.UpdateFunction what, bool first)
    {
        PlayerLoopSystem p = parts[i];
        var subs = p.subSystemList.ToList();
        var mine = new PlayerLoopSystem { type = typeof(GremlinBridge), updateDelegate = what };
        if (first) subs.Insert(0, mine); else subs.Add(mine);
        p.subSystemList = subs.ToArray();
        parts[i] = p;
    }

    static float F(object o) => Convert.ToSingle(o, CultureInfo.InvariantCulture);
    static int I(object o) => Convert.ToInt32(o, CultureInfo.InvariantCulture);
    static KeyCode[] Keys(Map a, string k) => ((Row)a[k]).Select(x => Input.Code((string)x)).Where(x => x != KeyCode.None).ToArray();

    static void Say(object what) { writer.Write(GremlinJson.Write(what)); writer.Write('\n'); writer.Flush(); }

    // ------------------------------------------------------------ frames

    static int loads, seenLoads;
    static bool paced;
    static void Begin()
    {
        // One physics step per frame (or per few frames, to see what a faster screen does). Unity rounds both numbers, so make sure they are rounded the same way.
        if (!paced) { paced = true; UTime.captureDeltaTime = UTime.fixedDeltaTime; UTime.fixedDeltaTime = UTime.captureDeltaTime; UTime.captureDeltaTime = UTime.fixedDeltaTime / GremlinClock.draws; }
        GremlinClock.unscaled += GremlinClock.step / GremlinClock.draws;
        GremlinClock.time += GremlinClock.step / GremlinClock.draws * (double)UTime.timeScale;
        GremlinClock.frame++;
    }
    static void FixedBegin()
    {
        GremlinRoutines.Run(GremlinRoutines.When.Fixed);
        GremlinClock.fixedTime += GremlinClock.step;
    }

    static string phase = "boot";
    static int count;
    static Map job;
    static List<Map> queue = new List<Map>();
    static Row results, trace, loose;
    static Map saved;
    static int step;
    static readonly List<GremlinState.Snap> snaps = new List<GremlinState.Snap>();
    static int level;
    static string levelPath;

    static void LoadLevel()
    {
        GremlinState.Clean();
        SceneManager.LoadScene(level);
        ours = true;
    }
    static bool ours;
    static int drawn;

    static void End()
    {
        try { GremlinRoutines.Run(GremlinRoutines.When.End); if (++drawn % GremlinClock.draws == 0) Next(); else Input.Again(); }
        catch (WrongSetting e) { Stop(e.Message); }
        catch (Exception e) { Bug(e.ToString().Replace("\r", "").Replace("\n", " | ")); try { Stop("Gremlin's Unity bridge failed: " + e.Message); } catch { Quit(); } }
    }
    sealed class WrongSetting : Exception { public WrongSetting(string why) : base(why) { } }
    static void Quit() { phase = "over"; try { writer.Close(); } catch { } System.Diagnostics.Process.GetCurrentProcess().Kill(); }
    static void Stop(string why) { Say(new Map { ["error"] = why }); Quit(); }

    static void Next()
    {
        switch (phase)
        {
            case "over": return;
            case "boot":
                levelPath = setup.TryGetValue("scene", out object path) && path != null ? (string)path : SceneManager.GetSceneByBuildIndex(0).path;
                level = SceneUtility.GetBuildIndexByScenePath(levelPath);
                if (level < 0) { Stop($"Could not load {levelPath}. Is it in the project's build settings?"); return; }
                LoadLevel();
                phase = "first";
                return;
            case "first":
            {
                GremlinState.Track();
                string trouble = Survey(true);
                if (trouble != null) { Stop(trouble); return; }
                count = 0;
                phase = "watch";
                watch = boxes.Select(b => b.at.min).ToArray();
                return;
            }
            case "watch": // see which things move by themselves
                count++;
                if (count % 20 == 0)
                    foreach (Box b in boxes)
                    {
                        if (b.collider == null || b.moving) continue;
                        if ((RectOf(b.collider).min - watch[b.id - 1]).magnitude > 0.05f) { b.moving = true; if (b.kind == "ground") b.kind = "mover"; }
                    }
                if (count % 20 == 0) foreach (Mark m in marks) if (m.now != null && (RectOf(m.now).min - m.at.min).magnitude > 0.05f) m.moving = true;
                if (count % 5 == 0) foreach (Mark m in marks) if (On(m.now)) m.awake = true;
                if (count < 400) return;
                marks.RemoveAll(m => !m.awake); // never switched on by itself
                for (int i = 0; i < marks.Count; i++) marks[i].id = i + 1;
                fullHealth = FullHealth();
                LoadLevel();
                phase = "ready";
                return;
            case "ready":
            {
                GremlinState.Track();
                string trouble = Survey(false);
                if (trouble != null) { Stop(trouble); return; }
                ours = false; seenLoads = loads;
                Remember(GremlinState.Save(true));
                Introduce();
                phase = "idle";
                Work();
                return;
            }
            case "idle": Work(); return;
            case "loading":
                GremlinState.Track();
                Survey(false);
                ours = false; seenLoads = loads;
                Restore();
                return;
            case "waking": Restore(); return;
            case "play": Played(); return;
        }
    }
    static Vector3[] watch;

    static int Remember(GremlinState.Snap s) { s.lastPos = lastPos; s.lastHp = lastHp; snaps.Add(s); return snaps.Count - 1; }

    static void Work()
    {
        while (true)
        {
            if (job == null)
            {
                string line = reader.ReadLine();
                if (line == null) { Quit(); return; }
                job = (Map)GremlinJson.Read(line);
                results = new Row();
                SetupProbe(job);
                switch ((string)job["do"])
                {
                    case "quit": Quit(); return;
                    case "run": queue = new List<Map> { job }; break;
                    case "diary": queue = new List<Map> { job }; diary = new Row(); signs = new Row(); signsLoad = -1; lastNote = null; notedLoads = 0; steps = new Row(); follow = job.TryGetValue("follow", out object f) && f is true; break;
                    case "tries": queue = ((Row)job["list"]).Cast<Map>().ToList(); break;
                }
            }
            if (queue.Count == 0) { Say(new Map { ["ok"] = results }); job = null; continue; }
            StartRun(queue[0]);
            return;
        }
    }

    static void StartRun(Map q)
    {
        trace = new Row(); saved = new Map(); loose = new Row(); step = 0;
        acts = ((Row)q["acts"]).Select(a => (I(((Row)a)[0]), I(((Row)a)[1]))).ToArray();
        total = acts.Sum(a => a.Item2);
        actAt = 0; actLeft = acts.Length > 0 ? acts[0].Item2 : 0; actFresh = true;
        woken = false;
        want = snaps[I(q["from"])];
        rest = q.TryGetValue("rest", out object r) ? I(r) : 0;
        skip = q.TryGetValue("skip", out object s) ? I(s) : 0;
        if (SceneManager.GetActiveScene().buildIndex == level && loads == seenLoads && GremlinState.Handy(want)) Restore();
        else { LoadLevel(); phase = "loading"; }
    }
    static GremlinState.Snap want;
    static bool woken;
    static (int, int)[] acts;
    static int total, actAt, actLeft, rest, skip;
    static bool actFresh;
    static float runHp;

    static void Restore()
    {
        bool needsStart = GremlinState.Load(want);
        if (needsStart && !woken) { woken = true; phase = "waking"; return; } // let new objects run their Start()
#if GREMLIN_INPUTSYSTEM
        Send(want.held.Item1);
        UnityEngine.InputSystem.InputSystem.Update();
#endif
        // Let the physics notice who touched whom just before, then undo whatever that caused.
        SimulationMode mode = Physics.simulationMode;
        SimulationMode2D mode2 = Physics2D.simulationMode;
        if (is2d) Physics2D.simulationMode = SimulationMode2D.Script; else Physics.simulationMode = SimulationMode.Script;
        MonoBehaviour.restoring = true;
        GremlinState.Retrace(want, () => { if (is2d) Physics2D.Simulate(GremlinClock.step); else Physics.Simulate(GremlinClock.step); });
        MonoBehaviour.restoring = false;
        if (is2d) Physics2D.simulationMode = mode2; else Physics.simulationMode = mode;
        GremlinState.Load(want);
        lastPos = want.lastPos; lastHp = want.lastHp; runHp = lastHp;
        errors.Clear();
        Refind();
        phase = "play";
        PressStep();
    }

    // What happens in the game as a whole: which scene, how much health, how many lives. Unlike a run,
    // this carries on after the level is won or lost.
    static Row diary, signs;
    static int signsLoad, signsFrom;
    static string lastNote;
    static int notedLoads;
    static bool follow;
    static Row steps; // where the player was after another level was loaded
    static void Diary()
    {
        step++;
        Scene now = SceneManager.GetActiveScene();
        if (loads != seenLoads)
        {
            notedLoads += loads - seenLoads;
            seenLoads = loads;
            if (now.buildIndex == level) { GremlinState.Track(); Refind(); }
            // Follow the player into the next level too.
            else if (follow)
            {
                player = FindPlayer(now.GetRootGameObjects().SelectMany(g => g.GetComponentsInChildren<Transform>()).Select(t => t.gameObject).ToList());
                body = player == null ? null : Body();
            }
        }
        if (follow && notedLoads > 0 && player != null && body != null) { Vector3 p = Feet(); steps.Add(new Row { step, Math.Round(p.x, 2), Math.Round(p.y, 2), Math.Round(p.z, 2) }); }
        var note = new Row { step, now.path, notedLoads, Maybe("health"), Maybe("lives"), Maybe("score") };
        string text = GremlinJson.Write(new Row(note.Skip(1)));
        if (text != lastNote) diary.Add(note);
        lastNote = text;
        if (job.TryGetValue("signs", out object ask) && ask is true) // what the screen says, a moment after each time a level is loaded
        {
            if (signsLoad != notedLoads) { signsLoad = notedLoads; signsFrom = step; }
            if (step - signsFrom == 45) signs.Add(new Row { notedLoads, Signs() });
        }
        var last = (Row)diary[diary.Count - 1];
        bool left = job.TryGetValue("stop", out object stop) && stop is true && (string)last[1] != levelPath && step > (int)last[0] + 20;
        WatchTick();
        Shoot();
        if (step < total && !left) { PressStep(); return; }
        Say(new Map { ["ok"] = new Map { ["diary"] = diary, ["ticks"] = step, ["steps"] = steps, ["signs"] = signs, ["errors"] = new Row(errors), ["watched"] = watched, ["trouble"] = pokeTrouble, ["pictures"] = pictures, ["described"] = job.ContainsKey("describe") ? Describe() : null, ["unit"] = unit } });
        errors.Clear();
        seenLoads = -1; // start the next run from a fresh level
        job = null;
        Work();
    }

    static void Played()
    {
        if ((string)job["do"] == "diary") { Diary(); return; }
        Row t = Look();
        step++;
        string status = (string)t[7];
        bool grounded = (int)t[3] != 0;
        if ((string)job["do"] == "run")
        {
            if (job.ContainsKey("film")) t.Add(Film());
            trace.Add(t);
            WatchTick();
            if (job.TryGetValue("save", out object save) && ((Map)save).ContainsKey(step.ToString()))
            {
                int id = Remember(GremlinState.Save());
                saved[step.ToString()] = id;
                if (snaps[id].loose) loose.Add(id);
            }
            if (status != "playing" || step >= total + (grounded ? 0 : rest))
            {
                Say(new Map { ["ok"] = new Map { ["ticks"] = trace, ["saved"] = saved, ["loose"] = loose, ["errors"] = new Row(errors), ["watched"] = watched, ["described"] = job.ContainsKey("describe") ? Describe() : null, ["unit"] = unit } });
                errors.Clear();
                job = null;
                Work();
            }
            else PressStep();
            return;
        }
        bool? done = null;
        string node = $"{KeyOf(t)}|{t[3]}", to = (string)job["to"];
        float hp = (float)t[4];
        if (step <= skip) { if (status != "playing") done = false; }
        else if (status == "won") done = to == "goal";
        else if (status != "playing" || (int)t[8] != 0 || hp < runHp) done = false;
        else if (grounded && node == to) done = true;
        else if (step >= total) done = false;
        runHp = hp;
        if (done == null) { PressStep(); return; }
        results.Add(done.Value ? 1 : 0);
        queue.RemoveAt(0);
        Work();
    }

    // ------------------------------------------------------------ pressing buttons

    static KeyCode[][] buttons;
    static void SetupButtons(Row own = null) => buttons = (own ?? (Row)setup["buttons"]).Select(b => ((Row)b).Select(k => Input.Code((string)k)).ToArray()).ToArray();

    static void Press(KeyCode[] down)
    {
        down ??= new KeyCode[0];
        Input.Set(down);
#if GREMLIN_INPUTSYSTEM
        Send(down);
#endif
    }

    static void PressStep()
    {
        PokeNow();
        while (actLeft <= 0 && actAt < acts.Length - 1) { actAt++; actLeft = acts[actAt].Item2; actFresh = true; }
        if (actLeft <= 0) { Press(null); return; }
        int a = acts[actAt].Item1;
        if (actFresh && a >= 1000) Press(null); // let go of everything first
        actFresh = false;
        actLeft--;
        Press(buttons[a % 1000]);
    }

#if GREMLIN_INPUTSYSTEM
    static UnityEngine.InputSystem.Keyboard board;
    static KeyCode[] sent = new KeyCode[0];
    static void Send(KeyCode[] down)
    {
        if (board == null)
        {
            UnityEngine.InputSystem.InputSystem.settings.backgroundBehavior = UnityEngine.InputSystem.InputSettings.BackgroundBehavior.IgnoreFocus;
            board = UnityEngine.InputSystem.InputSystem.AddDevice<UnityEngine.InputSystem.Keyboard>("Gremlin");
            board.MakeCurrent();
        }
        if (down.Length == sent.Length && down.All(sent.Contains)) return;
        sent = down;
        UnityEngine.InputSystem.InputSystem.QueueStateEvent(board, new UnityEngine.InputSystem.LowLevel.KeyboardState(down.Select(KeyFor).Where(k => k != UnityEngine.InputSystem.Key.None).ToArray()));
    }
    static UnityEngine.InputSystem.Key KeyFor(KeyCode k)
    {
        string s = k.ToString().Replace("Alpha", "Digit").Replace("Return", "Enter").Replace("Control", "Ctrl");
        return Enum.TryParse(s, out UnityEngine.InputSystem.Key key) ? key : UnityEngine.InputSystem.Key.None;
    }
#endif

    // ------------------------------------------------------------ finding things

    sealed class Box { public int id; public string key, kind; public bool exact, moving, opaque; public Bounds at; public Component collider; public int obj, comp; public Vector3 home; public Quaternion turned; }
    sealed class Thing { public int id, obj; public string use, kind, latch; public GameObject now; }
    // Things that hurt, and checkpoints.
    sealed class Mark { public int id, obj, comp; public string use, kind; public bool moving, awake; public Bounds at; public Component now; }
    static readonly List<Mark> marks = new List<Mark>();
    static float? fullHealth;
    static readonly List<Box> boxes = new List<Box>();
    static readonly List<Thing> things = new List<Thing>();
    static readonly Dictionary<Component, Box> boxOf = new Dictionary<Component, Box>();
    static readonly Dictionary<Tilemap, Dictionary<Vector3Int, Box>> tiles = new Dictionary<Tilemap, Dictionary<Vector3Int, Box>>();
    static GameObject player, goal;
    static int playerId, goalId = -1;
    static bool is2d;
    static float unit = 1;
    static Vector3 size;
    static bool round;
    static Vector3 lastPos;
    static float lastHp;

    static string Text(GameObject g)
    {
        var names = new List<string> { g.name.ToLowerInvariant() };
        if (!g.CompareTag("Untagged")) names.Add(g.tag.ToLowerInvariant());
        foreach (UnityEngine.MonoBehaviour m in g.GetComponents<UnityEngine.MonoBehaviour>()) if (m != null) names.Add(m.GetType().Name.ToLowerInvariant());
        return string.Join(" ", names);
    }
    static bool Named(GameObject g, params string[] words) { string s = Text(g); return words.Any(s.Contains); }
    static string Neat(string name) => System.Text.RegularExpressions.Regex.Replace(System.Text.RegularExpressions.Regex.Replace(name, @"\s*\(.*\)|[\d_ ]+$", ""), "(?<=[a-z])(?=[A-Z])|[ -]", "_").ToLowerInvariant();

    static GameObject FindPlayer(List<GameObject> all)
    {
        if (setup.TryGetValue("player", out object given) && given != null)
            return all.FirstOrDefault(g => PathOf(g) == (string)given || g.name == (string)given) ?? all.FirstOrDefault(g => !g.CompareTag("Untagged") && g.tag == (string)given);
        // What Gremlin found out by pressing buttons (learn.js).
        if (Learned("player") is string known)
        {
            GameObject same = all.FirstOrDefault(g => PathOf(g) == known) ?? all.FirstOrDefault(g => Learned("playerScript") is string s && g.GetComponents<MonoBehaviour>().Any(m => m != null && m.GetType().Name == s));
            if (same != null) return same;
        }
        GameObject best = null;
        int top = -1;
        foreach (GameObject g in all)
        {
            if (!g.activeInHierarchy || !(g.GetComponent<CharacterController>() || g.GetComponent<Rigidbody>() || g.GetComponent<Rigidbody2D>())) continue;
            int v = 0;
            if (g.CompareTag("Player")) v += 8;
            if (Named(g, "player")) v += 4;
            if (g.GetComponent<CharacterController>()) v += 2;
            if (g.GetComponentInChildren<Camera>()) v += 2;
            if (v == 0 && !g.GetComponents<MonoBehaviour>().Any(m => m != null && Ours(m.GetType()))) continue;
            if (v > top) { top = v; best = g; }
        }
        return best;
    }
    static object Learned(string k) => setup.TryGetValue("learned", out object l) && l is Map m && m.TryGetValue(k, out object v) ? v : null;
    // What touching it did, if that was tried: "goal", "key", "score", "latch", "enemy", "checkpoint", "spring", "hazard" or "none".
    static string Role(GameObject g) => Learned("roles") is Map m && m.TryGetValue(PathOf(g), out object r) ? (string)r : null;
    static string PathOf(GameObject g) => g.transform.parent ? PathOf(g.transform.parent.gameObject) + "/" + g.name : g.name;

    static Vector3 Pos(Vector3 p) => is2d ? new Vector3(p.x, p.y, 0) / unit : p / unit;

    static Bounds RectOf(Component c) // in world meters
    {
        Bounds b;
        if (c is BoxCollider x)
        {
            b = new Bounds(x.transform.TransformPoint(x.center), Vector3.zero);
            for (int i = 0; i < 8; i++) b.Encapsulate(x.transform.TransformPoint(x.center + Vector3.Scale(x.size, new Vector3((i & 1) - .5f, (i >> 1 & 1) - .5f, (i >> 2) - .5f))));
        }
        else if (c is BoxCollider2D y)
        {
            b = new Bounds(y.transform.TransformPoint(y.offset), Vector3.zero);
            for (int i = 0; i < 4; i++) b.Encapsulate(y.transform.TransformPoint(y.offset + Vector2.Scale(y.size, new Vector2((i & 1) - .5f, (i >> 1) - .5f))));
        }
        else if (c is CharacterController cc) { b = cc.bounds; b.Expand(cc.skinWidth * 2); }
        else b = c is Collider a ? a.bounds : ((Collider2D)c).bounds;
        if (!is2d) return new Bounds(b.center / unit, b.size / unit);
        return new Bounds(new Vector3(b.center.x, b.center.y, 0) / unit, new Vector3(b.size.x / unit, b.size.y / unit, 1));
    }
    static bool Square(Component c)
    {
        if (c is BoxCollider2D b) return Mathf.Abs(Mathf.Sin(2 * b.transform.eulerAngles.z * Mathf.Deg2Rad)) < 0.01f && !b.usedByEffector && b.edgeRadius == 0;
        if (!(c is BoxCollider)) return false;
        foreach (Vector3 v in new[] { c.transform.right, c.transform.up, c.transform.forward }) if (Mathf.Max(Mathf.Abs(v.x), Mathf.Abs(v.y), Mathf.Abs(v.z)) < 0.9999f) return false;
        return true;
    }
    // Can you see through this? Only sure if everything that is drawn for it is solid.
    static bool Opaque(GameObject g)
    {
        List<Renderer> drawn = g.GetComponentsInChildren<Renderer>().Where(r => r.enabled && (r is MeshRenderer || r is SkinnedMeshRenderer)).ToList();
        if (drawn.Count == 0 && g.transform.parent && g.transform.parent.TryGetComponent(out MeshRenderer above) && above.enabled) drawn.Add(above);
        return drawn.Count > 0 && drawn.All(r => r.sharedMaterials.All(m => m != null && m.renderQueue < 2500));
    }
    static readonly string[] springs = { "spring", "bounc", "trampoline", "jumppad", "jump_pad", "launchpad", "launch_pad" };
    static string KindOf(GameObject g)
    {
        foreach (string w in new[] { "lava", "spike", "bounce", "door", "wall" }) if (Named(g, w)) return w;
        if (Named(g, "gate")) return "door";
        if (Named(g, "trampoline", "spring", "jumppad", "launchpad")) return "bounce";
        if (Named(g, "crumbl", "collaps", "falling", "breakable")) return "crumble";
        return "ground";
    }

    // Find the player, the solid things and the things to collect in a freshly loaded level.
    static string Survey(bool first)
    {
        if (!first) { Refind(); if (player == null) return "The player disappeared when the level was loaded again."; lastPos = Feet(); lastHp = Hp(); return null; }
        List<GameObject> all = GremlinState.objs.ToList();
        player = FindPlayer(all);
        if (player == null) return "Gremlin could not find the player. Set \"player\" in the setup file to its name or tag.";
        playerId = GremlinState.IdOf(player);
        is2d = player.GetComponentInChildren<Collider2D>();
        Component body = Body();
        if (body == null) return "The player has no collider.";
        unit = 1;
        Bounds at = RectOf(body);
        unit = setup.TryGetValue("unitsPerMeter", out object u) && u != null ? F(u) : at.size.y > 4 || at.size.y < 0.5f ? at.size.y / 1.5f : 1;
        size = at.size / unit;
        round = !(body is BoxCollider || body is BoxCollider2D);

        for (int i = 0; i < all.Count; i++)
        {
            GameObject g = all[i];
            if (g == player || g.transform.IsChildOf(player.transform)) continue;
            for (int k = 0; k < GremlinState.comps[i].Length; k++)
            {
                Component c = GremlinState.comps[i][k];
                bool solid = c is Collider a && !a.isTrigger && !(a is CharacterController) && !(a.attachedRigidbody && !a.attachedRigidbody.isKinematic)
                    || c is Collider2D b && !b.isTrigger && b.compositeOperation == Collider2D.CompositeOperation.None && !(b.attachedRigidbody && b.attachedRigidbody.bodyType == RigidbodyType2D.Dynamic);
                if (c is TilemapCollider2D && g.TryGetComponent(out Tilemap map)) { AddTiles(map, i); continue; }
                if (!solid || c is CompositeCollider2D) continue;
                boxes.Add(new Box { id = boxes.Count + 1, key = PathOf(g), kind = KindOf(g), exact = Square(c), opaque = !is2d && Opaque(g), at = RectOf(c), collider = c, obj = i, comp = k, home = c.transform.position, turned = c.transform.rotation });
            }
        }
        foreach (GameObject g in all)
        {
            if (g == player || g.transform.IsChildOf(player.transform) || !HasTrigger(g)) continue;
            bool given = setup.TryGetValue("goal", out object where) && where != null;
            string tried = Role(g);
            if (tried != null && !given) { if (tried == "goal" && goal == null) { goal = g; goalId = GremlinState.IdOf(g); } else if (tried == "key" || tried == "score") { Thing t = NewThing(g, tried); if (Learned("taken") is Map taken && taken.TryGetValue(PathOf(g), out object by)) t.latch = (string)by; things.Add(t); } continue; }
            if (goal == null && (given ? PathOf(g) == (string)where || g.name == (string)where : IsGoal(g))) { goal = g; goalId = GremlinState.IdOf(g); }
            else if (OwnName(g, "check", "spike", "lava", "hazard", "trap", "saw", "enemy", "sensor", "trigger", "kill", "death", "hurt", "hit", "ladder", "water", "bounce", "spring", "wind", "goal", "exit", "finish", "door", "zone")) continue;
            else if (OwnName(g, "key")) things.Add(NewThing(g, "key"));
            else if (Named(g, "coin", "gem", "star", "collect", "crystal", "fruit", "orb", "ring", "apple", "cherry", "token") || Common(g, all)) things.Add(NewThing(g, "score"));
        }
        // Bells, levers and the like. With very many of them, they are more likely to be something else.
        if (setup.TryGetValue("latches", out object known) && known is Map latches)
        {
            var latched = all.Where(g => g != null && g != player && g != goal && !g.transform.IsChildOf(player.transform) && HasTrigger(g) && !Named(g, "check") && things.All(t => t.now != g) && LatchOf(g, latches) != null).ToList();
            if (latched.Count <= 6) foreach (GameObject g in latched) { Thing t = NewThing(g, "latch"); t.latch = LatchOf(g, latches); things.Add(t); }
        }
        // Beating enemies often opens something, so keep track of them too.
        foreach (GameObject g in GremlinState.objs)
            if (g != null && g != player && g != goal && !g.transform.IsChildOf(player.transform) && things.All(t => t.now != g) && (Role(g) is string r ? r == "enemy" || r == "hazard" && IsEnemy(g) : IsEnemy(g))) things.Add(NewThing(g, "enemy"));
        for (int i = 0; i < all.Count; i++)
        {
            GameObject g = all[i];
            if (g == null || g == player || g == goal || g.transform.IsChildOf(player.transform) || things.Any(t => t.now == g && t.use != "enemy")) continue;
            string use = Named(g, "check", "savepoint", "save_point") ? "checkpoint" : Named(g, springs) ? "spring" : Named(g, hazards) && !Named(g, "sensor", "detect") ? "hazard" : null;
            if (Role(g) is string tried) use = tried == "enemy" ? "hazard" : tried == "checkpoint" || tried == "spring" || tried == "hazard" ? tried : null;
            int k = use == null ? -1 : Array.FindIndex(GremlinState.comps[i], c => (On(c) || use == "hazard") && (c is Collider a && a.isTrigger || c is Collider2D b && b.isTrigger));
            if (k < 0) continue;
            Bounds at2 = RectOf(GremlinState.comps[i][k]);
            if (at2.size.x <= 0 || at2.size.y <= 0 || Mathf.Max(at2.size.x, at2.size.y) > 500) continue;
            GameObject named = g.transform.parent && !OwnName(g, hazards.Take(6).ToArray()) && OwnName(g, "area", "box", "body", "shape", "zone", "beam", "bar", "arm", "part", "cube", "collider", "trigger") && Named(g.transform.parent.gameObject, hazards) ? g.transform.parent.gameObject : g;
            marks.Add(new Mark { id = marks.Count + 1, obj = i, comp = k, use = use, kind = use == "hazard" ? Neat(named.name) : use, at = at2, now = GremlinState.comps[i][k] });
        }
        MakeWatchers();
        lastPos = Feet();
        lastHp = Hp();
        return null;
    }
    static readonly string[] hazards = { "spike", "lava", "hazard", "trap", "saw", "enemy", "enemies", "kill", "death", "hurt", "hit", "thorn", "fire", "acid", "laser", "blade", "slime", "walker", "damage", "spinner", "roller", "crusher", "stomper", "boulder", "bullet", "cannonball", "flame", "electric" };
    static string LatchOf(GameObject g, Map latches) => g.GetComponents<MonoBehaviour>().Where(m => m != null && latches.ContainsKey(m.GetType().Name)).Select(m => (string)latches[m.GetType().Name]).FirstOrDefault();
    static bool Latched(Thing t) => t.now != null && t.now.GetComponents<MonoBehaviour>().Any(m => m != null && m.GetType().GetField(t.latch, System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.NonPublic)?.GetValue(m) is true);
    static Thing NewThing(GameObject g, string use) => new Thing { id = things.Count + 1, obj = GremlinState.IdOf(g), use = use, kind = Neat(g.name), now = g };
    static bool OwnName(GameObject g, params string[] words) => words.Any(g.name.ToLowerInvariant().Contains);
    // Several things with a script that lets the player pick them up, whatever they are called.
    static bool Common(GameObject g, List<GameObject> all)
    {
        if (OwnName(g, "heart", "health", "heal", "life", "potion", "med", "food", "power", "shield")) return false;
        MonoBehaviour own = g.GetComponents<MonoBehaviour>().FirstOrDefault(m => m != null && ((Row)setup["pickups"]).Contains(m.GetType().Name));
        return own != null && all.Count(o => o.GetComponent(own.GetType()) != null) > 2;
    }
    static bool IsGoal(GameObject g) => Named(g, "goal", "finish", "exit", "flag", "portal", "levelend", "level_end", "winzone") && !Named(g, "check");
    static readonly string[] beaten = { "Die", "TakeDamage", "Hurt", "Kill", "Defeat", "Stomp", "Damage" };
    static bool IsEnemy(GameObject g)
    {
        MonoBehaviour[] own = g.GetComponents<MonoBehaviour>().Where(m => m != null && !(m.GetType().Namespace ?? "").StartsWith("Unity")).ToArray();
        if (own.Length == 0 || (g.GetComponentInChildren<Collider>() == null && g.GetComponentInChildren<Collider2D>() == null)) return false;
        if (OwnName(g, "enemy", "guard", "slime", "goblin", "monster", "ghost", "zombie", "skeleton", "boss")) return true;
        return own.Any(m => beaten.Any(n => m.GetType().GetMethods(System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.NonPublic).Any(x => x.Name == n)));
    }
    // A tile that fills its whole cell, rather than a slope, a half tile or a one-way ledge.
    static bool FullTile(Tilemap map, Vector3Int c)
    {
        TilemapCollider2D own = map.GetComponent<TilemapCollider2D>();
        if (own != null && own.usedByEffector) return false;
        if (map.GetColliderType(c) == Tile.ColliderType.Grid) return true;
        Sprite s = map.GetSprite(c);
        if (s == null || s.GetPhysicsShapeCount() != 1) return false;
        var points = new List<Vector2>();
        s.GetPhysicsShape(0, points);
        Vector2 half = (Vector2)map.cellSize / 2;
        return points.Count == 4 && points.All(p => Mathf.Abs(Mathf.Abs(p.x) - half.x) < .03f * map.cellSize.x && Mathf.Abs(Mathf.Abs(p.y) - half.y) < .03f * map.cellSize.y);
    }
    static bool HasTrigger(GameObject g) => g.GetComponents<Collider>().Any(c => c.isTrigger) || g.GetComponents<Collider2D>().Any(c => c.isTrigger);

    static Component Body()
    {
        Component best = null;
        float tall = 0;
        foreach (Component c in is2d ? player.GetComponentsInChildren<Collider2D>().Where(c => !c.isTrigger).Cast<Component>() : player.GetComponentsInChildren<Collider>().Where(c => !c.isTrigger)) { float h = RectOf(c).size.y; if (h > tall) { tall = h; best = c; } }
        return best;
    }

    static void AddTiles(Tilemap map, int obj)
    {
        var solid = new HashSet<Vector3Int>();
        foreach (Vector3Int c in map.cellBounds.allPositionsWithin) if (map.HasTile(c) && map.GetColliderType(c) != Tile.ColliderType.None) solid.Add(c);
        var of = new Dictionary<Vector3Int, Box>();
        Box b = null;
        bool wasFull = false;
        foreach (Vector3Int c in solid.OrderByDescending(c => c.y).ThenBy(c => c.x))
        {
            Vector3Int left = c + Vector3Int.left, up = c + Vector3Int.up;
            // A stretch also ends where its top becomes covered, so floors and wall insides stay apart.
            bool fresh = b == null || !solid.Contains(left) || solid.Contains(up) != solid.Contains(left + Vector3Int.up), full = FullTile(map, c);
            if (full != wasFull) fresh = true;
            wasFull = full;
            Vector3 low = map.CellToWorld(c), high = map.CellToWorld(c + new Vector3Int(1, 1, 0));
            var at = new Bounds(); at.SetMinMax(new Vector3(low.x, low.y, -.5f * unit) / unit, new Vector3(high.x, high.y, .5f * unit) / unit);
            if (fresh) boxes.Add(b = new Box { id = boxes.Count + 1, key = $"{PathOf(map.gameObject)}@{c}", kind = "ground", exact = full, at = at, obj = obj, comp = -1 });
            else b.at.Encapsulate(at);
            of[c] = b;
        }
        tileRows[obj] = of;
    }
    static readonly Dictionary<int, Dictionary<Vector3Int, Box>> tileRows = new Dictionary<int, Dictionary<Vector3Int, Box>>();

    // The same things again, after the level was loaded again.
    static void Refind()
    {
        GameObject[] objs = GremlinState.objs;
        player = objs[playerId];
        goal = goalId >= 0 ? objs[goalId] : null;
        boxOf.Clear(); tiles.Clear();
        foreach (Box b in boxes) if (b.comp >= 0) { b.collider = objs[b.obj] == null ? null : GremlinState.comps[b.obj][b.comp]; if (!(b.collider is null)) boxOf[b.collider] = b; }
        foreach (var t in tileRows) if (objs[t.Key] != null) tiles[objs[t.Key].GetComponent<Tilemap>()] = t.Value;
        foreach (Thing t in things) t.now = objs[t.obj];
        foreach (Mark m in marks) m.now = objs[m.obj] == null ? null : GremlinState.comps[m.obj][m.comp];
        body = player == null ? null : Body();
        foreach (Watcher w in watchers.Values) w.Refresh();
    }
    static Component body;

    static void Introduce()
    {
        float low = boxes.Count > 0 ? boxes.Min(b => b.at.min.y) : 0;
        Map Spot(Vector3 p) => new Map { ["x"] = p.x, ["y"] = p.y, ["z"] = p.z };
        Vector3 Middle(GameObject g) { Component c = (Component)g.GetComponent<Collider>() ?? g.GetComponent<Collider2D>(); return c ? RectOf(c).center : Pos(g.transform.position); }
        var list = new Row();
        foreach (Thing t in things) { Map m = Spot(Middle(t.now)); m["id"] = t.id; m["use"] = t.use; m["kind"] = t.kind; list.Add(m); }
        Say(new Map
        {
            ["info"] = new Map
            {
                ["tps"] = Mathf.RoundToInt(1 / GremlinClock.step), ["flat"] = is2d, ["unit"] = unit, ["down"] = false, ["round"] = round, ["radius"] = (is2d ? size.x : Mathf.Min(size.x, size.z)) / 2, ["height"] = size.y, ["bottom"] = low - 12,
                ["goal"] = goal ? Spot(Middle(goal)) : null,
                ["boxes"] = new Row(boxes.Select(b => (object)new Map { ["id"] = b.id, ["key"] = b.key, ["kind"] = b.kind, ["exact"] = b.exact, ["moving"] = b.moving, ["opaque"] = b.opaque, ["solid"] = true, ["x"] = b.at.min.x, ["y"] = b.at.min.y, ["z"] = b.at.min.z, ["w"] = b.at.size.x, ["h"] = b.at.size.y, ["d"] = b.at.size.z })),
                ["marks"] = new Row(marks.Select(m => (object)new Map { ["id"] = m.id, ["use"] = m.use, ["kind"] = m.kind, ["moving"] = m.moving, ["x"] = m.at.min.x, ["y"] = m.at.min.y, ["z"] = m.at.min.z, ["w"] = m.at.size.x, ["h"] = m.at.size.y, ["d"] = m.at.size.z })),
                ["maxHealth"] = fullHealth, ["things"] = list, ["start"] = Look(), ["level"] = levelPath, ["player"] = PathOf(player),
                ["sees"] = new Row(watchers.Select(w => (object)$"{w.Key}: {w.Value.text}")),
            },
            ["errors"] = new Row(errors),
        });
        errors.Clear();
    }

    // ------------------------------------------------------------ watching the game

    static readonly Dictionary<string, Watcher> watchers = new Dictionary<string, Watcher>();
    static readonly Dictionary<string, string[]> guess = new Dictionary<string, string[]>
    {
        ["health"] = new[] { "health", "hp", "hearts", "currenthealth", "currenthp", "currenthearts", "hitpoints", "healthpoints", "playerhealth", "healthleft", "remaininghealth", "lives", "currentlives" },
        ["score"] = new[] { "score", "coins", "points", "gems", "coincount", "collected", "currentscore", "totalscore", "playerscore", "gemscollected", "coinscollected", "collectedcoins", "stars" },
        ["lives"] = new[] { "lives", "currentlives", "livesleft", "remaininglives", "extralives" },
    };

    // Reads one value from the game, such as "GameManager.Instance.lives" or "player.Health.current <= 0".
    sealed class Watcher
    {
        public string text;
        UnityEngine.Object root;
        Type rootType;
        string[] steps;
        string op;
        object right;
        int rootObj = -1, rootComp;

        public static Watcher Parse(string text)
        {
            var w = new Watcher { text = text };
            string left = text.Trim();
            foreach (string op in new[] { "<=", ">=", "==", "!=", "<", ">" })
            {
                int i = left.IndexOf(op, StringComparison.Ordinal);
                if (i < 0) continue;
                w.op = op;
                string r = left.Substring(i + op.Length).Trim();
                w.right = float.TryParse(r, NumberStyles.Float, CultureInfo.InvariantCulture, out float f) ? f : bool.TryParse(r, out bool b) ? b : (object)r.Trim('"', '\'');
                left = left.Substring(0, i).Trim();
                break;
            }
            if (left.StartsWith("!")) { w.op = "=="; w.right = false; left = left.Substring(1).Trim(); }
            w.steps = left.Split('.');
            if (w.steps[0] != "player")
                w.rootType = AppDomain.CurrentDomain.GetAssemblies().Select(a => a.GetTypes().FirstOrDefault(t => (t.Name == w.steps[0] || t.FullName == w.steps[0]) && (t.Assembly.GetName().Name.StartsWith("Assembly-CSharp") || GremlinState.gameAssemblies.Contains(t.Assembly.GetName().Name)))).FirstOrDefault(t => t != null);
            return w;
        }
        public static Watcher On(Component c, string member) => new Watcher { text = $"{c.GetType().Name}.{member}", steps = new[] { "", member }, root = c, rootObj = GremlinState.IdOf(c.gameObject), rootComp = Array.IndexOf(GremlinState.comps[GremlinState.IdOf(c.gameObject)], c) };
        public void Refresh() { if (rootObj >= 0) root = GremlinState.objs[rootObj] == null ? null : GremlinState.comps[rootObj][rootComp]; }

        public object Value()
        {
            object at;
            int i = 1;
            if (rootObj >= 0) at = root;
            else if (rootType != null) at = rootType;
            else at = player;
            for (; i < steps.Length && at != null; i++) at = Step(at, steps[i]);
            if (at is UnityEngine.Object o && o == null) at = null;
            if (op == null) return at;
            if (at == null) return right is string s && s == "null" ? op == "==" : (object)false;
            if (right is float f && !(at is bool))
            {
                float v = Convert.ToSingle(at, CultureInfo.InvariantCulture);
                return op == "<=" ? v <= f : op == ">=" ? v >= f : op == "<" ? v < f : op == ">" ? v > f : op == "==" ? v == f : v != f;
            }
            bool same = right is bool b ? at is bool ab && ab == b : at.ToString() == right.ToString();
            return op == "==" ? same : !same;
        }

        public static object Step(object at, string name)
        {
            const BindingFlags flags = BindingFlags.Instance | BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.FlattenHierarchy;
            Type t = at as Type ?? at.GetType();
            object self = at is Type ? null : at;
            bool call = name.EndsWith("()");
            if (call) name = name.Substring(0, name.Length - 2);
            for (Type b = t; b != null; b = b.BaseType)
            {
                if (call) { MethodInfo m = b.GetMethod(name, flags, null, Type.EmptyTypes, null); if (m != null) return m.Invoke(m.IsStatic ? null : self ?? UnityEngine.Object.FindAnyObjectByType(t), null); }
                FieldInfo f = b.GetField(name, flags);
                if (f != null) return f.GetValue(f.IsStatic ? null : self ?? UnityEngine.Object.FindAnyObjectByType(t));
                PropertyInfo p = b.GetProperty(name, flags | BindingFlags.DeclaredOnly);
                if (p != null) return p.GetValue(p.GetMethod.IsStatic ? null : self ?? UnityEngine.Object.FindAnyObjectByType(t));
            }
            GameObject g = at as GameObject ?? (at as Component)?.gameObject;
            return g == null ? null : g.GetComponents<Component>().FirstOrDefault(c => c.GetType().Name == name);
        }
    }

    static void MakeWatchers()
    {
        foreach (string k in new[] { "won", "lost", "health", "score", "progress", "lives" })
        {
            if (setup.TryGetValue(k, out object given) && given != null) 
            {
                watchers[k] = Watcher.Parse((string)given);
                object now = null;
                try { now = watchers[k].Value(); } catch { /* reported below */ }
                if ((k == "health" || k == "score" || k == "lives") && !(now is IConvertible)) throw new WrongSetting($"The setting \"{k}\": {given} does not give a number. Write the class and field, such as GameManager.Instance.lives.");
                continue;
            }
            if (Learned(k) is string found) { watchers[k] = Watcher.Parse(found); try { if (watchers[k].Value() is IConvertible) continue; } catch { } watchers.Remove(k); }
            if (!guess.TryGetValue(k, out string[] words)) continue;
            IEnumerable<Component> scripts = Keepers();
            foreach (string w in k == "score" ? words.Concat(((Row)setup["counters"]).Cast<string>()) : words)
            {
                foreach (Component c in scripts)
                {
                    if (c == null || c.GetType().Namespace != null && c.GetType().Namespace.StartsWith("Unity")) continue;
                    MemberInfo m = Members(c.GetType()).FirstOrDefault(f => f.Name.Trim('_').Replace("_", "").ToLowerInvariant() == w);
                    if (m == null) continue;
                    watchers[k] = Watcher.On(c, m.Name);
                    break;
                }
                if (watchers.ContainsKey(k)) break;
            }
        }
    }
    // On the player first, then on anything that sounds like it keeps the score.
    static IEnumerable<Component> Keepers() => player.GetComponentsInChildren<UnityEngine.MonoBehaviour>().Cast<Component>()
        .Concat(GremlinState.comps.SelectMany(c => c).Where(c => c is UnityEngine.MonoBehaviour && new[] { "manager", "game", "state", "session", "player", "score", "health", "stats", "lives" }.Any(c.GetType().Name.ToLowerInvariant().Contains)));
    // The most health the player should ever have, if the game says so.
    static float? FullHealth()
    {
        if (player == null) return null;
        var words = new[] { "maxhealth", "maxhp", "maxhearts", "maximumhealth", "healthmax", "fullhealth" };
        foreach (Component c in Keepers())
        {
            if (c == null) continue;
            foreach (FieldInfo f in c.GetType().GetFields(BindingFlags.Instance | BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.FlattenHierarchy))
                if ((f.FieldType == typeof(int) || f.FieldType == typeof(float)) && words.Contains(f.Name.Replace("_", "").ToLowerInvariant()))
                    return Convert.ToSingle(f.GetValue(f.IsStatic ? null : c), CultureInfo.InvariantCulture);
        }
        return null;
    }
    static object Maybe(string k) => watchers.TryGetValue(k, out Watcher w) ? float.IsNaN(Number(k, float.NaN)) ? null : (object)Number(k, 0) : null;
    static IEnumerable<MemberInfo> Members(Type t)
    {
        bool Number(Type x) => x == typeof(int) || x == typeof(float);
        for (; t != null && t != typeof(MonoBehaviour) && t != typeof(UnityEngine.MonoBehaviour); t = t.BaseType)
        {
            foreach (FieldInfo f in t.GetFields(BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.DeclaredOnly)) if (Number(f.FieldType) && !f.Name.Contains("<")) yield return f;
            foreach (PropertyInfo p in t.GetProperties(BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.DeclaredOnly)) if (Number(p.PropertyType) && p.CanRead) yield return p;
        }
    }

    static float Number(string k, float otherwise)
    {
        if (!watchers.TryGetValue(k, out Watcher w)) return otherwise;
        try { object v = w.Value(); return v == null ? otherwise : Convert.ToSingle(v, CultureInfo.InvariantCulture); } catch { return otherwise; }
    }
    static bool True(string k)
    {
        if (!watchers.TryGetValue(k, out Watcher w)) return false;
        try { return w.Value() is bool b && b; } catch { return false; }
    }
    static float Hp() => Number("health", 1);

    static Vector3 Feet()
    {
        // Worked out from the shape itself, because the physics only updates its own copy later.
        Component c = body ??= Body();
        Vector3 scale = c.transform.lossyScale, middle, half;
        if (c is CharacterController cc) { middle = c.transform.TransformPoint(cc.center); half = new Vector3(0, Mathf.Max(cc.height * Mathf.Abs(scale.y) / 2, cc.radius * Mathf.Max(Mathf.Abs(scale.x), Mathf.Abs(scale.z))) + cc.skinWidth, 0); }
        else if (c is CapsuleCollider cap && cap.direction == 1) { middle = c.transform.TransformPoint(cap.center); half = new Vector3(0, Mathf.Max(cap.height * Mathf.Abs(scale.y) / 2, cap.radius * Mathf.Max(Mathf.Abs(scale.x), Mathf.Abs(scale.z))), 0); }
        else if (c is CapsuleCollider2D cap2) { middle = c.transform.TransformPoint(cap2.offset); half = new Vector3(0, cap2.size.y * Mathf.Abs(scale.y) / 2, 0); }
        else if (c is SphereCollider s) { middle = c.transform.TransformPoint(s.center); half = new Vector3(0, s.radius * Mathf.Max(Mathf.Abs(scale.x), Mathf.Abs(scale.y), Mathf.Abs(scale.z)), 0); }
        else if (c is CircleCollider2D s2) { middle = c.transform.TransformPoint(s2.offset); half = new Vector3(0, s2.radius * Mathf.Max(Mathf.Abs(scale.x), Mathf.Abs(scale.y)), 0); }
        else { Bounds b = RectOf(c); return new Vector3(b.center.x, b.min.y, b.center.z); }
        return Pos(middle - half);
    }

    static readonly RaycastHit[] hits = new RaycastHit[16];
    static readonly RaycastHit2D[] hits2 = new RaycastHit2D[16];
    static int Standing()
    {
        Vector3 feet = Feet();
        if (is2d)
        {
            var c = (Collider2D)body;
            Rigidbody2D rb = c.attachedRigidbody;
            var filter = new ContactFilter2D { useTriggers = false };
            filter.SetLayerMask(Physics2D.GetLayerCollisionMask(c.gameObject.layer));
            Physics2D.SyncTransforms();
            int n = c.Cast(Vector2.down, filter, hits2, 0.08f * unit);
            RaycastHit2D best = default;
            for (int i = 0; i < n; i++)
            {
                RaycastHit2D h = hits2[i];
                if (h.normal.y < 0.5f || h.collider.transform.IsChildOf(player.transform)) continue;
                float up = (rb ? rb.linearVelocity.y : 0) - (h.rigidbody ? h.rigidbody.linearVelocity.y : 0);
                if (up > 0.6f * unit) continue;
                if (best.collider == null || h.distance < best.distance) best = h;
            }
            if (best.collider == null) return 0;
            Collider2D on = best.collider;
            if (boxOf.TryGetValue(on, out Box b2)) return b2.id;
            foreach (var t in tiles) if (t.Key != null && (t.Key.gameObject == on.gameObject || t.Key.transform.IsChildOf(on.transform))) { if (t.Value.TryGetValue(t.Key.WorldToCell(best.point - best.normal * 0.05f * unit), out Box row)) return row.id; }
            return -1;
        }
        if (body is CharacterController cc) { if (!cc.isGrounded) return 0; }
        else { Rigidbody rb = ((Collider)body).attachedRigidbody; if (rb && rb.linearVelocity.y > 1.5f * unit) return 0; }
        float r = Mathf.Min(size.x, size.z) / 2 * 0.95f * unit;
        int got = Physics.SphereCastNonAlloc((feet + Vector3.up * 0.1f) * unit + Vector3.up * r, r, Vector3.down, hits, 0.3f * unit, Physics.AllLayers, QueryTriggerInteraction.Ignore);
        float near = float.PositiveInfinity;
        Collider floor = null;
        for (int i = 0; i < got; i++)
        {
            RaycastHit h = hits[i];
            if (h.collider.transform.IsChildOf(player.transform) || h.normal.y < 0.3f || h.distance >= near) continue;
            near = h.distance; floor = h.collider;
        }
        if (floor == null && body is CharacterController)
        {
            // Hanging on an edge: whatever touches the round bottom of the player.
            float whole = Mathf.Min(size.x, size.z) / 2 * unit, best = float.NegativeInfinity;
            Vector3 middle = feet * unit + Vector3.up * whole;
            foreach (Collider c in Physics.OverlapSphere(middle, whole + 0.12f * unit, Physics.AllLayers, QueryTriggerInteraction.Ignore))
            {
                if (c.transform.IsChildOf(player.transform) || c is MeshCollider m && !m.convex) continue;
                Vector3 touch = c.ClosestPoint(middle);
                if (touch.y < middle.y && touch.y > best) { best = touch.y; floor = c; }
            }
            if (floor != null) near = 0;
        }
        if (floor == null) return body is CharacterController ? -1 : 0;
        if (!(body is CharacterController) && near > 0.2f * unit) return 0;
        return boxOf.TryGetValue(floor, out Box b) ? b.id : -1;
    }

    static bool Present(GameObject g)
    {
        if (g == null || !g.activeInHierarchy) return false;
        Collider c = g.GetComponent<Collider>();
        if (c) return c.enabled;
        Collider2D d = g.GetComponent<Collider2D>();
        return !d || d.enabled;
    }
    static bool On(Component c) => c != null && c.gameObject.activeInHierarchy && (c is Collider a ? a.enabled : c is Collider2D b && b.enabled);

    // Doors that slid open and floors that fell down. (Platforms that always move are followed in the film.)
    static bool Moved(Box b)
    {
        if (b.moving) return false;
        Transform t = b.collider.transform;
        return (t.position - b.home).sqrMagnitude > 0.09f * unit * unit || Mathf.Abs(Quaternion.Dot(t.rotation, b.turned)) < 0.99f;
    }
    static string Missing() // solid things that are switched off, gone or not where they were
    {
        StringBuilder s = null;
        foreach (Box b in boxes) if (b.comp >= 0 && (!On(b.collider) || Moved(b))) (s ??= new StringBuilder()).Append(b.id).Append(',');
        return s?.ToString() ?? "";
    }

    static string Nearest()
    {
        string best = "something";
        float d = 4;
        foreach (GameObject g in GremlinState.Everything())
        {
            if (g == goal || !g.activeInHierarchy || g.transform.IsChildOf(player.transform)) continue;
            Component c = (Component)g.GetComponents<Collider>().FirstOrDefault(x => x.isTrigger || x.attachedRigidbody) ?? g.GetComponents<Collider2D>().FirstOrDefault(x => x.isTrigger || x.attachedRigidbody);
            if (!c || boxOf.ContainsKey(c) && KindOf(g) == "ground") continue;
            float e = (RectOf(c).ClosestPoint(lastPos) - lastPos).magnitude;
            if (e < d) { d = e; best = Neat(g.name).Replace('_', ' '); }
        }
        return best;
    }

    static double Snap(float v) => Math.Round(v, 4);
    static Row Look()
    {
        int woke = 0;
        Row Gone(string status) => new Row { Snap(lastPos.x), Snap(lastPos.y), Snap(lastPos.z), 0, lastHp, 0f, "", status, 0, "", "", "" };
        if (loads != seenLoads)
        {
            seenLoads = loads;
            Scene now = SceneManager.GetActiveScene();
            if (now.buildIndex != level) return Gone(new[] { "over", "lose", "lost", "dead", "death", "menu" }.Any(now.path.ToLowerInvariant().Contains) ? "lost" : "won");
            GremlinState.Track(); // the game started the level again
            Refind();
            woke = 2;
        }
        if (player == null || !player.activeInHierarchy) return Gone("lost");
        Vector3 p = Feet();
        if (woke == 0 && (p - lastPos).magnitude > 2.5f) woke = 1;
        float hp = Hp();
        string by = hp < lastHp || woke > 0 ? Nearest() : "";
        var gone = new StringBuilder();
        foreach (Thing t in things) if (t.latch != null ? t.now == null || Latched(t) : !Present(t.now)) gone.Append(t.id).Append(',');
        string status = watchers.ContainsKey("won") ? True("won") ? "won" : "playing" : goal != null && Touching(goal) ? "won" : "playing";
        if (status == "playing" && True("lost")) status = "lost";
        object progress = watchers.TryGetValue("progress", out Watcher w) ? w.Value() : "";
        var row = new Row { Snap(p.x), Snap(p.y), Snap(p.z), Standing(), hp, Number("score", 0), gone.ToString(), status, woke, progress?.ToString() ?? "", by, Missing() };
        if (setup.ContainsKey("debug")) row[10] = GremlinClock.time.ToString("F3") + " " + string.Join(" ", GremlinRoutines.all.Select(c => $"{c.owner?.name}:{c.stack.Count}:{c.waiting?.GetType().Name}:{c.until - GremlinClock.time:F2}"));
        lastPos = p;
        lastHp = hp;
        return row;
    }

    // The player is round, so being near the corner of the goal is not the same as touching it.
    static bool Overlaps(CharacterController cc, Collider c)
    {
        Vector3 s = cc.transform.lossyScale, mid = cc.transform.TransformPoint(cc.center);
        float r = cc.radius * Mathf.Max(Mathf.Abs(s.x), Mathf.Abs(s.z)), half = Mathf.Max(0, cc.height * Mathf.Abs(s.y) / 2 - r);
        if (c is MeshCollider m && !m.convex) return true;
        Vector3 p = mid;
        for (int i = 0; i < 4; i++)
        {
            Vector3 q = c.ClosestPoint(p);
            if ((q - p).sqrMagnitude < r * r) return true;
            p = mid + Vector3.up * Mathf.Clamp(q.y - mid.y, -half, half);
        }
        return false;
    }

    static bool Touching(GameObject g)
    {
        if (!g.activeInHierarchy) return false;
        if (is2d) return g.GetComponents<Collider2D>().Any(c => c.isTrigger && c.enabled && c.Distance((Collider2D)body).isOverlapped);
        foreach (Collider c in g.GetComponents<Collider>())
        {
            if (!c.isTrigger || !c.enabled) continue;
            if (!c.bounds.Intersects(((Collider)body).bounds)) continue;
            if (body is CharacterController cc ? Overlaps(cc, c) : Physics.ComputePenetration(c, c.transform.position, c.transform.rotation, (Collider)body, body.transform.position, body.transform.rotation, out _, out _)) return true;
        }
        return false;
    }

    static string KeyOf(Row t) // what has been opened up so far
    {
        string gone = "," + t[6];
        return t[9] + string.Concat(things.Where(x => (x.use == "key" || x.use == "latch") && gone.Contains("," + x.id + ",")).Select(x => "k" + x.id));
    }

    static List<Component> texts;
    static Row Film() // where the moving things are, for replays
    {
        var list = new Row();
        foreach (Box b in boxes)
        {
            if (!b.moving || !On(b.collider)) continue;
            Bounds now = RectOf(b.collider);
            Vector3 p = now.min;
            var row = new Row { b.id, Math.Round(p.x, 2), Math.Round(p.y, 2), Math.Round(p.z, 2) };
            if ((now.size - b.at.size).magnitude > 0.05f) foreach (float v in new[] { now.size.x, now.size.y, now.size.z }) row.Add(Math.Round(v, 2)); // it grew or shrank
            list.Add(row);
        }
        foreach (Mark m in marks)
        {
            if (!m.moving || !On(m.now)) continue;
            Vector3 p = RectOf(m.now).min;
            list.Add(new Row { 10000 + m.id, Math.Round(p.x, 2), Math.Round(p.y, 2), Math.Round(p.z, 2) });
        }
        // Numbers on the screen. (Text made in OnGUI cannot be read.)
        if (step <= 1 || texts == null || texts.Any(q => q == null)) texts = UnityEngine.Object.FindObjectsByType<Component>(FindObjectsSortMode.InstanceID).Where(q => q.GetType().Name is "Text" or "TextMeshProUGUI").Take(20).ToList();
        if (texts.Count > 0) list.Add(new Row { -2, new Row(texts.Where(q => q.gameObject.activeInHierarchy).Select(q => (object)new Row { PathOf(q.gameObject), q.GetType().GetProperty("text").GetValue(q) as string ?? "" })) });
        if (job.TryGetValue("looks", out object wanted)) list.Add(new Row { -3, new Row(((Row)wanted).Select(q => { int id = Convert.ToInt32(q); return (object)new Row { id, LookOf(id > 10000 ? marks[id - 10001].now : boxes[id - 1].collider) }; })) });
        Camera eye = Camera.main;
        if (!eye) return list;
        const float wide = 16f / 9; // there is no window, so assume a common one
        if (is2d)
        {
            if (!eye.orthographic) return list;
            Vector3 p = eye.transform.position; float h = eye.orthographicSize;
            list.Add(new Row { -4, Math.Round((p.x - h * wide) / unit, 2), Math.Round((p.y - h) / unit, 2), Math.Round((p.x + h * wide) / unit, 2), Math.Round((p.y + h) / unit, 2) });
        }
        else if (!eye.orthographic)
        {
            Vector3 p = Pos(eye.transform.position), f = eye.transform.forward, u = eye.transform.up;
            list.Add(new Row { -1, Math.Round(p.x, 2), Math.Round(p.y, 2), Math.Round(p.z, 2), Math.Round(f.x, 3), Math.Round(f.y, 3), Math.Round(f.z, 3), Math.Round(u.x, 3), Math.Round(u.y, 3), Math.Round(u.z, 3),
                Math.Round(2 * Mathf.Atan(Mathf.Tan(eye.fieldOfView * Mathf.Deg2Rad / 2) * wide) * Mathf.Rad2Deg, 1), Math.Round(eye.fieldOfView, 1) });
        }
        return list;
    }

    // What something looks like right now, boiled down to a number. It says if anything about it can be seen
    // (or heard) changing before it hurts, and if something looks solid that is not.
    static readonly Dictionary<Component, Component[]> partsOf = new Dictionary<Component, Component[]>();
    static double LookOf(Component shape)
    {
        if (shape == null) return 0;
        if (!partsOf.TryGetValue(shape, out Component[] parts) || parts.Any(q => q == null))
        {
            // A collider is usually part of something bigger, and a script further up runs all of it.
            Transform top = shape.transform;
            for (Transform t = shape.transform; t != null; t = t.parent) if (t.GetComponents<UnityEngine.MonoBehaviour>().Any(q => q != null && !(q.GetType().Namespace ?? "").StartsWith("Unity")) && t.GetComponentsInChildren<Collider>(true).Length < 20) top = t;
            partsOf[shape] = parts = top.GetComponentsInChildren<Component>(true).Where(q => q is Renderer || q is Light || q is AudioSource || q is ParticleSystem).ToArray();
        }
        long h = 17;
        bool any = false;
        void Add(float v) { h = unchecked(h * 31 + (long)Mathf.Round(v * 50)); any = true; }
        void Paint(Color c) { Add(c.r); Add(c.g); Add(c.b); Add(c.a); }
        for (int i = 0; i < parts.Length; i++)
        {
            Component c = parts[i];
            if (!c.gameObject.activeInHierarchy) continue;
            if (c is AudioSource a) { if (a.isPlaying) Add(i + 1000); continue; }
            if (c is ParticleSystem s) { Add(s.isEmitting ? i + 2000 : -i - 2000); continue; }
            if (c is Light l) { if (!l.enabled) continue; Add(i); Add(l.intensity); Paint(l.color); }
            else if (c is Renderer r)
            {
                if (!r.enabled || r is ParticleSystemRenderer) continue;
                Add(i);
                foreach (Material m in r.sharedMaterials)
                {
                    if (m == null) continue;
                    Add(m.name.GetHashCode() % 10007);
                    foreach (string p in new[] { "_Color", "_BaseColor", "_EmissionColor" }) if (m.HasProperty(p)) Paint(m.GetColor(p));
                }
                if (r is SpriteRenderer sprite) { Paint(sprite.color); Add(sprite.sprite == null ? 0 : sprite.sprite.name.GetHashCode() % 10007); }
            }
            Vector3 at = c.transform.position / unit, size = c.transform.lossyScale, turn = c.transform.eulerAngles;
            Add(at.x); Add(at.y); Add(at.z); Add(size.x); Add(size.y); Add(size.z); Add(turn.x / 10); Add(turn.y / 10); Add(turn.z / 10);
        }
        return any ? h % 1000000007 : 0;
    }

    static Row Signs() => new Row(UnityEngine.Object.FindObjectsByType<Component>(FindObjectsSortMode.InstanceID) // labels and icons on the screen
        .Where(q => q.GetType().Name is "Text" or "TextMeshProUGUI" or "Image" or "RawImage" && q is Behaviour { isActiveAndEnabled: true } && (!(q.GetType().GetProperty("color")?.GetValue(q) is Color c) || c.a > 0.05f)).Take(60)
        .Select(q => (object)new Row { PathOf(q.gameObject), q.GetType().Name.Contains("mage") ? "" : q.GetType().GetProperty("text").GetValue(q) as string ?? "" }));
}

static class GremlinJson
{
    public static object Read(string s) { int i = 0; return Value(s, ref i); }

    static void Space(string s, ref int i) { while (i < s.Length && char.IsWhiteSpace(s[i])) i++; }

    static object Value(string s, ref int i)
    {
        Space(s, ref i);
        char c = s[i];
        if (c == '{')
        {
            var map = new Map();
            i++; Space(s, ref i);
            if (s[i] == '}') { i++; return map; }
            while (true)
            {
                Space(s, ref i);
                string k = Word(s, ref i);
                Space(s, ref i); i++; // :
                map[k] = Value(s, ref i);
                Space(s, ref i);
                if (s[i++] == '}') return map;
            }
        }
        if (c == '[')
        {
            var row = new Row();
            i++; Space(s, ref i);
            if (s[i] == ']') { i++; return row; }
            while (true) { row.Add(Value(s, ref i)); Space(s, ref i); if (s[i++] == ']') return row; }
        }
        if (c == '"') return Word(s, ref i);
        if (c == 't') { i += 4; return true; }
        if (c == 'f') { i += 5; return false; }
        if (c == 'n') { i += 4; return null; }
        int from = i;
        while (i < s.Length && "+-.eE0123456789".IndexOf(s[i]) >= 0) i++;
        return double.Parse(s.Substring(from, i - from), CultureInfo.InvariantCulture);
    }

    static string Word(string s, ref int i)
    {
        var b = new StringBuilder();
        for (i++; s[i] != '"'; i++)
        {
            if (s[i] != '\\') { b.Append(s[i]); continue; }
            i++;
            switch (s[i])
            {
                case 'n': b.Append('\n'); break;
                case 't': b.Append('\t'); break;
                case 'r': b.Append('\r'); break;
                case 'b': b.Append('\b'); break;
                case 'f': b.Append('\f'); break;
                case 'u': b.Append((char)Convert.ToInt32(s.Substring(i + 1, 4), 16)); i += 4; break;
                default: b.Append(s[i]); break;
            }
        }
        i++;
        return b.ToString();
    }

    public static string Write(object v) { var b = new StringBuilder(); Put(b, v); return b.ToString(); }
    static void Put(StringBuilder b, object v)
    {
        switch (v)
        {
            case null: b.Append("null"); return;
            case bool x: b.Append(x ? "true" : "false"); return;
            case string s:
                b.Append('"');
                foreach (char c in s) if (c == '"' || c == '\\') b.Append('\\').Append(c); else if (c < ' ') b.Append("\\u").Append(((int)c).ToString("x4")); else b.Append(c);
                b.Append('"');
                return;
            case Map m:
            {
                b.Append('{');
                bool first = true;
                foreach (var e in m) { if (!first) b.Append(','); first = false; Put(b, e.Key); b.Append(':'); Put(b, e.Value); }
                b.Append('}');
                return;
            }
            case Row r:
                b.Append('[');
                for (int i = 0; i < r.Count; i++) { if (i > 0) b.Append(','); Put(b, r[i]); }
                b.Append(']');
                return;
            case float f: b.Append(float.IsNaN(f) || float.IsInfinity(f) ? "0" : f.ToString("R", CultureInfo.InvariantCulture)); return;
            case double d: b.Append(double.IsNaN(d) || double.IsInfinity(d) ? "0" : d.ToString("R", CultureInfo.InvariantCulture)); return;
            default: b.Append(Convert.ToString(v, CultureInfo.InvariantCulture)); return;
        }
    }
}

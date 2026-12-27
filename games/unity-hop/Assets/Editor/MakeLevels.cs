using System.Linq;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;

// Builds the level scenes from the lists below: Tools > Make Levels.
public static class MakeLevels
{
    [MenuItem("Tools/Make Levels")]
    public static void Make()
    {
        System.IO.Directory.CreateDirectory("Assets/Scenes");
        New();
        Player(0, 1.3f, 0);
        Block(0, 0, 0, 5, 1, 5);
        Trigger(Pickup.Kind.Coin, 0, 1.3f, 5, .6f, .6f, .6f);
        Block(0, 0, 5, 3, 1, 3);
        Mover(2.5f, 0, 8.5f, new Vector3(5, 0, 0), 3);
        Block(11.5f, 0, 8.5f, 4, 1, 4);
        Trigger(Pickup.Kind.Checkpoint, 11.5f, 1.5f, 8.5f, 1.5f, 2, 1.5f);
        Block(11.5f, .5f, 14, 3, 1, 7);
        Trigger(Pickup.Kind.Spikes, 11.5f, 1.2f, 13.5f, 2, .4f, 2);
        Crumble(11.5f, 1.2f, 20);
        Trigger(Pickup.Kind.Coin, 11.5f, 2.4f, 20, .6f, .6f, .6f);
        Block(11.5f, 1, 24.5f, 5, 1, 4);
        Trigger(Pickup.Kind.Goal, 11.5f, 2.5f, 24.5f, 1, 2, 1);
        Save("Level1");

        New();
        Player(0, 1.3f, 0);
        Block(0, 0, 0, 6, 1, 6);
        Block(7, .5f, 0, 4, 1, 4);
        Trigger(Pickup.Kind.Key, 7, 1.8f, 0, .6f, .6f, .6f);
        Block(0, 0, 8, 4, 1, 10);
        Block(0, 2.5f, 9, 4, 4, .5f, "Door").AddComponent<Door>();
        Block(-3.5f, 0, 5, 2, 1, 2);
        Trigger(Pickup.Kind.Coin, -3.5f, 1.3f, 5, .6f, .6f, .6f);
        // Wide enough that nobody can jump around them and skip the key.
        Block(-3.75f, 2.5f, 9, 3.5f, 8, 1, "Wall");
        Block(3.75f, 2.5f, 9, 3.5f, 8, 1, "Wall");
        Crumble(0, .5f, 15.5f);
        Mover(0, .5f, 19, new Vector3(0, 4, 0), 2.5f);
        Block(0, 4.5f, 24, 5, 1, 5);
        Trigger(Pickup.Kind.Goal, 0, 6, 24.5f, 1, 2, 1);
        Save("Level2");

        New();
        Save("TheEnd");
        EditorBuildSettings.scenes = new[] { "Level1", "Level2", "TheEnd" }.Select(n => new EditorBuildSettingsScene($"Assets/Scenes/{n}.unity", true)).ToArray();
    }

    static void New()
    {
        EditorSceneManager.NewScene(NewSceneSetup.EmptyScene);
        new GameObject("GameManager").AddComponent<GameManager>();
        Light sun = new GameObject("Sun").AddComponent<Light>();
        sun.type = LightType.Directional;
        sun.transform.rotation = Quaternion.Euler(50, -30, 0);
    }

    static void Save(string name) => EditorSceneManager.SaveScene(EditorSceneManager.GetActiveScene(), $"Assets/Scenes/{name}.unity");

    static GameObject Block(float x, float y, float z, float w, float h, float d, string name = "Block")
    {
        GameObject g = GameObject.CreatePrimitive(PrimitiveType.Cube);
        g.name = name;
        g.GetComponent<Renderer>().sharedMaterial = Paint(name);
        g.transform.position = new Vector3(x, y, z);
        g.transform.localScale = new Vector3(w, h, d);
        return g;
    }

    static Material Paint(string name) => AssetDatabase.LoadAssetAtPath<Material>($"Assets/Materials/{name}.mat");

    static void Mover(float x, float y, float z, Vector3 travel, float seconds)
    {
        GameObject g = Block(x, y, z, 3, .5f, 3, "Mover");
        g.AddComponent<Rigidbody>().isKinematic = true;
        MovingPlatform m = g.AddComponent<MovingPlatform>();
        m.travel = travel;
        m.seconds = seconds;
    }

    static void Crumble(float x, float y, float z)
    {
        GameObject g = Block(x, y, z, 2.5f, .5f, 2.5f, "Crumble");
        BoxCollider sensor = g.AddComponent<BoxCollider>();
        sensor.isTrigger = true;
        sensor.center = new Vector3(0, .8f, 0);
        sensor.size = new Vector3(.9f, .6f, .9f);
        g.AddComponent<Crumble>();
    }

    static void Trigger(Pickup.Kind kind, float x, float y, float z, float w, float h, float d)
    {
        GameObject g = Block(x, y, z, w, h, d, kind.ToString());
        g.GetComponent<Collider>().isTrigger = true;
        g.AddComponent<Pickup>().kind = kind;
    }

    static void Player(float x, float y, float z)
    {
        GameObject g = GameObject.CreatePrimitive(PrimitiveType.Capsule);
        Object.DestroyImmediate(g.GetComponent<Collider>());
        g.name = "Player";
        g.tag = "Player";
        g.GetComponent<Renderer>().sharedMaterial = Paint("Player");
        g.transform.position = new Vector3(x, y, z);
        g.transform.localScale = Vector3.one * .7f;
        CharacterController c = g.AddComponent<CharacterController>();
        c.radius = .5f;
        c.height = 2;
        g.AddComponent<PlayerController>();
        Camera cam = new GameObject("Main Camera").AddComponent<Camera>();
        cam.tag = "MainCamera";
        cam.clearFlags = CameraClearFlags.SolidColor;
        cam.backgroundColor = new Color(.62f, .78f, .92f);
        cam.transform.SetParent(g.transform);
        cam.transform.localPosition = new Vector3(0, 8, -12);
        cam.transform.localRotation = Quaternion.Euler(35, 0, 0);
    }
}

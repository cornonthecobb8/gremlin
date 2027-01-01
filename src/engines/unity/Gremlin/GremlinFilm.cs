// Takes pictures of the game. There is no window: the cameras draw into memory, and what is normally drawn on top of
// them (canvases) is hung in front of the last camera for a moment.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using UnityEngine;
using Map = System.Collections.Generic.Dictionary<string, object>;
using Row = System.Collections.Generic.List<object>;

public static partial class GremlinBridge
{
    static HashSet<int> shots;
    static string album;
    static Row pictures;
    static RenderTexture paper;
    static Map view; // for pictures from somewhere else: turn, tilt (degrees), zoom (times as far away)

    static void SetupFilm(Map q)
    {
        shots = q.TryGetValue("shots", out object s) && s is Row list ? new HashSet<int>(list.Select(I)) : null;
        album = q.TryGetValue("album", out object a) ? a as string : null;
        view = q.TryGetValue("view", out object v) ? v as Map : null;
        pictures = new Row();
    }

    static void Shoot()
    {
        if (shots == null || !shots.Contains(step)) return;
        int wide = I(((Row)setup["draw"])[0]), high = I(((Row)setup["draw"])[1]);
        if (paper == null) paper = new RenderTexture(wide, high, 24);
        var cameras = Camera.allCameras.Where(c => c.targetTexture == null).OrderBy(c => c.depth).ToList();
        Camera top = cameras.LastOrDefault(), eye = Camera.main != null ? Camera.main : top;
        var back = new List<Action>();
        if (view != null && !is2d && eye != null && player != null && body != null)
        {
            float Get(string k, float other) => view.TryGetValue(k, out object n) && n != null ? Convert.ToSingle(n) : other;
            Transform t = eye.transform;
            Vector3 place = t.position, middle = (Feet() + Vector3.up * size.y / 2) * unit;
            Quaternion facing = t.rotation, by = Quaternion.AngleAxis(-Get("turn", 0), Vector3.up) * Quaternion.AngleAxis(Get("tilt", 0), t.right);
            t.SetPositionAndRotation(middle + by * (place - middle) * Get("zoom", 1), by * facing);
            back.Add(() => t.SetPositionAndRotation(place, facing));
        }
        foreach (Camera c in cameras) { Camera mine = c; mine.targetTexture = paper; back.Add(() => mine.targetTexture = null); }
        if (top != null) foreach (Canvas c in UnityEngine.Object.FindObjectsByType<Canvas>(FindObjectsSortMode.None))
        {
            if (!c.isRootCanvas || c.renderMode != RenderMode.ScreenSpaceOverlay || !c.isActiveAndEnabled) continue;
            Canvas mine = c;
            int order = c.sortingOrder, layer = c.sortingLayerID, mask = top.cullingMask;
            float far = c.planeDistance;
            c.renderMode = RenderMode.ScreenSpaceCamera; c.worldCamera = top; c.planeDistance = top.nearClipPlane * 1.05f + 0.001f;
            c.sortingLayerID = SortingLayer.layers.Last().id; c.sortingOrder = Mathf.Min(32767, 30000 + order);
            top.cullingMask |= 1 << c.gameObject.layer;
            // The size of texts and pictures depends on the size of the screen, and is only worked out when this is switched on.
            var scaler = c.GetComponent("CanvasScaler") as Behaviour;
            if (scaler != null && scaler.enabled) { scaler.enabled = false; scaler.enabled = true; }
            back.Add(() => { mine.renderMode = RenderMode.ScreenSpaceOverlay; mine.worldCamera = null; mine.planeDistance = far; mine.sortingLayerID = layer; mine.sortingOrder = order; top.cullingMask = mask; if (scaler != null && scaler.enabled) { scaler.enabled = false; scaler.enabled = true; } });
        }
        Canvas.ForceUpdateCanvases();
        RenderTexture was = RenderTexture.active;
        RenderTexture.active = paper;
        GL.Clear(true, true, Color.black);
        foreach (Camera c in cameras) c.Render();
        RenderTexture.active = paper;
        var picture = new Texture2D(wide, high, TextureFormat.RGB24, false);
        picture.ReadPixels(new Rect(0, 0, wide, high), 0, 0);
        RenderTexture.active = was;
        Row At(Vector3 p) { if (eye == null) return null; Vector3 v = eye.WorldToScreenPoint(p); return !is2d && v.z < 0 ? null : new Row { Math.Round(v.x, 1), Math.Round(high - v.y, 1) }; }
        Row feet = player == null || body == null ? null : At(Feet() * unit), head = feet == null ? null : At((Feet() + Vector3.up * size.y) * unit);
        foreach (Action undo in back) undo();
        // Plain colors, line by line from the bottom: the other side makes a file of it.
        string file = $"{album}/{step:00000}.rgb";
        using (var f = new BinaryWriter(File.Create(file))) { f.Write(wide); f.Write(high); f.Write(picture.GetRawTextureData()); }
        UnityEngine.Object.Destroy(picture);
        pictures.Add(new Row { step, file, feet, head });
    }
}

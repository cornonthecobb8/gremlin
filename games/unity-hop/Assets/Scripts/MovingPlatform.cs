using UnityEngine;

[DefaultExecutionOrder(-10)]
public class MovingPlatform : MonoBehaviour
{
    public Vector3 travel = new Vector3(6, 0, 0);
    public float seconds = 3f;
    public Vector3 Delta { get; private set; }
    Vector3 start;

    void Awake() => start = transform.position;

    void Update()
    {
        Vector3 before = transform.position;
        transform.position = start + travel * Mathf.PingPong(Time.timeSinceLevelLoad / seconds, 1f);
        Delta = transform.position - before;
    }
}

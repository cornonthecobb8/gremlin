using UnityEngine;

public class Shot : MonoBehaviour
{
    public Vector3 speed;
    float age;
    int bounces;

    void Start() => age = -0.2f;

    void FixedUpdate()
    {
        age += Time.fixedDeltaTime;
        transform.position += speed * Time.fixedDeltaTime * (bounces > 0 ? .5f : 1);
        if (age > 2.4f) Destroy(gameObject);
    }

    void OnTriggerEnter(Collider other)
    {
        if (other.TryGetComponent(out PlayerController player)) { player.Hurt(); Destroy(gameObject); }
        else bounces++;
    }
}

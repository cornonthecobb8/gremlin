using UnityEngine;

public class Turret : MonoBehaviour
{
    public GameObject shot;
    public float every = 1.1f, spread = 0;
    public Vector3 speed = new Vector3(4, 0, 0);
    float next = .5f;

    void Update()
    {
        next -= Time.deltaTime;
        if (next > 0) return;
        next += every;
        GameObject g = Instantiate(shot, transform.position + new Vector3(Random.Range(-spread, spread), 0, Random.Range(-spread, spread)), Quaternion.identity);
        g.SetActive(true);
        g.GetComponent<Shot>().speed = speed;
    }
}

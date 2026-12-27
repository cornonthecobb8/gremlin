using UnityEngine;

public class Spark : MonoBehaviour
{
    void OnTriggerEnter(Collider other)
    {
        if (!other.CompareTag("Player")) return;
        GameManager.Instance.score++;
        Destroy(gameObject, .1f);
        GetComponent<Collider>().enabled = false;
    }
}

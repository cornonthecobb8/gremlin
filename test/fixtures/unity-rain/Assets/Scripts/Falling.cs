using System.Collections;
using UnityEngine;

public class Falling : MonoBehaviour
{
    bool going;
    void OnTriggerEnter(Collider other) { if (!going && other.CompareTag("Player")) StartCoroutine(Fall()); }
    IEnumerator Fall()
    {
        going = true;
        yield return new WaitForSeconds(.4f);
        gameObject.AddComponent<Rigidbody>();
        gameObject.layer = 2;
    }
}

using System.Collections;
using UnityEngine;

public class Crumble : MonoBehaviour
{
    public float holdFor = 0.8f;
    public float goneFor = 2f;
    bool falling;

    void OnTriggerEnter(Collider other)
    {
        if (!falling && other.CompareTag("Player")) StartCoroutine(Fall());
    }

    IEnumerator Fall()
    {
        falling = true;
        yield return new WaitForSeconds(holdFor);
        SetSolid(false);
        yield return new WaitForSeconds(goneFor);
        SetSolid(true);
        falling = false;
    }

    void SetSolid(bool solid)
    {
        foreach (Collider c in GetComponents<Collider>()) c.enabled = solid;
        GetComponent<Renderer>().enabled = solid;
    }
}

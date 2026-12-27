using UnityEngine;

public class Pickup : MonoBehaviour
{
    public enum Kind { Coin, Key, Checkpoint, Spikes, Goal }
    public Kind kind;

    void OnTriggerEnter(Collider other)
    {
        if (!other.TryGetComponent(out PlayerController player)) return;
        switch (kind)
        {
            case Kind.Coin:
                GameManager.Instance.score++;
                Destroy(gameObject);
                break;
            case Kind.Key:
                player.hasKey = true;
                foreach (Door door in FindObjectsByType<Door>(FindObjectsSortMode.None)) door.Open();
                gameObject.SetActive(false);
                break;
            case Kind.Checkpoint:
                player.SetSpawn(transform.position);
                break;
            case Kind.Spikes:
                player.Hurt();
                break;
            case Kind.Goal:
                GameManager.Instance.NextLevel();
                break;
        }
    }
}

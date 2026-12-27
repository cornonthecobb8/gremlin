using UnityEngine;

[RequireComponent(typeof(CharacterController))]
public class PlayerController : MonoBehaviour
{
    public float speed = 6f;
    public float jumpSpeed = 9f;
    public float gravity = 24f;
    public bool hasKey;

    CharacterController body;
    Vector3 velocity;
    Vector3 spawn;
    float lastGrounded = -1f;
    float safeUntil;

    void Start()
    {
        body = GetComponent<CharacterController>();
        spawn = transform.position;
    }

    void Update()
    {
        if (body.isGrounded)
        {
            lastGrounded = Time.time;
            if (velocity.y < 0) velocity.y = -2f;
        }
        Vector3 move = new Vector3(Input.GetAxisRaw("Horizontal"), 0, Input.GetAxisRaw("Vertical"));
        move = Vector3.ClampMagnitude(move, 1f) * speed;
        if (Input.GetButtonDown("Jump") && Time.time - lastGrounded < 0.1f)
        {
            velocity.y = jumpSpeed;
            lastGrounded = -1f;
        }
        velocity.y -= gravity * Time.deltaTime;
        velocity.x = move.x;
        velocity.z = move.z;

        Vector3 step = velocity * Time.deltaTime;
        if (Physics.Raycast(transform.position, Vector3.down, out RaycastHit hit, 1.2f) && hit.collider.TryGetComponent(out MovingPlatform platform) && velocity.y <= 0)
            step += platform.Delta;
        // Unlike a Rigidbody, a CharacterController does not stop this speed when the player hits a ceiling.
        if ((body.Move(step) & CollisionFlags.Above) != 0 && velocity.y > 0) velocity.y = 0;

        if (transform.position.y < -12f) Die();
    }

    public void Hurt()
    {
        if (Time.time < safeUntil) return;
        Die();
    }

    void Die()
    {
        GameManager.Instance.LoseLife();
        body.enabled = false;
        transform.position = spawn;
        body.enabled = true;
        velocity = Vector3.zero;
        safeUntil = Time.time + 1f;
    }

    public void SetSpawn(Vector3 point) => spawn = point;
}

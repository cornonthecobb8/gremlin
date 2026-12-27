class_name Player
extends CharacterBody3D

@export var speed := 6.0
@export var jump_speed := 9.0
@export var gravity := 24.0
@onready var spawn := global_position
var coyote := 0.0
var safe := 0.0
var has_key := false

func _physics_process(delta: float) -> void:
	safe = maxf(safe - delta, 0.0)
	if is_on_floor():
		coyote = 0.1
	else:
		coyote -= delta
		velocity.y -= gravity * delta
	var input := Input.get_vector("move_left", "move_right", "move_forward", "move_back")
	velocity.x = input.x * speed
	velocity.z = input.y * speed
	move_and_slide()
	if global_position.y < -12.0:
		die()

func _unhandled_input(event: InputEvent) -> void:
	if event.is_action_pressed("jump") and coyote > 0.0:
		velocity.y = jump_speed
		coyote = 0.0

func hurt() -> void:
	if safe <= 0.0:
		die()

func die() -> void:
	Game.lives -= 1
	if Game.lives <= 0:
		Game.out_of_lives()
		return
	global_position = spawn
	velocity = Vector3.ZERO
	safe = 1.0

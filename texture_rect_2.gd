extends TextureRect

@export var min_rotation_speed: float = 30  # Minimum speed (degrees/sec)
@export var max_rotation_speed: float = 90  # Maximum speed (degrees/sec)

@export var min_stop_time: float = 1  # Minimum stop time (seconds)
@export var max_stop_time: float = 4  # Maximum stop time (seconds)

@export var min_rotate_time: float = 2  # Minimum rotation time (seconds)
@export var max_rotate_time: float = 6  # Maximum rotation time (seconds)

var current_speed: float = 0  # Current rotation speed
var is_rotating: bool = false  # Whether it's rotating

func _ready():
	# Ensure pivot is at the center so rotation happens in place
	await get_tree().process_frame  # Ensures size is set before setting pivot
	pivot_offset = size / 2  

	randomize()  # Ensure random behavior every run
	_toggle_rotation()  # Start the rotation logic

func _process(delta):
	if is_rotating:
		rotation_degrees += current_speed * delta  # Rotate smoothly

func _toggle_rotation():
	while true:
		is_rotating = false  # Stop rotation
		await get_tree().create_timer(randf_range(min_stop_time, max_stop_time)).timeout  # Wait during stop

		# Randomly set rotation speed and direction
		current_speed = randf_range(min_rotation_speed, max_rotation_speed) * [-1, 1].pick_random()
		is_rotating = true  # Resume rotating

		await get_tree().create_timer(randf_range(min_rotate_time, max_rotate_time)).timeout  # Rotate for time

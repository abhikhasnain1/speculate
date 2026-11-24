extends TextureRect

@export var jitter_amount: float = 5.0  # Max pixel movement
@export var glitch_frequency: float = 3.0  # How often a glitch happens
@export var glitch_duration: float = 0.1  # How long the glitch lasts

var original_position: Vector2
var original_scale: Vector2

func _ready():
	original_position = position
	original_scale = scale
	start_glitching()

func start_glitching():
	while true:
		await get_tree().create_timer(randf_range(1, glitch_frequency)).timeout
		apply_glitch()
		await get_tree().create_timer(glitch_duration).timeout
		reset_glitch()

func apply_glitch():
	# Random Jitter Effect
	position = original_position + Vector2(randf_range(-jitter_amount, jitter_amount), randf_range(-jitter_amount, jitter_amount))
	
	# Optional: Random Scale Change (Glitchy Effect)
	scale = original_scale * randf_range(0.9, 1.1)
	
	# Optional: Change Color Tint (Flickering Effect)
	modulate = Color(1, 1, 1, randf_range(0.5, 1.0))  # Vary transparency slightly

func reset_glitch():
	position = original_position
	scale = original_scale
	modulate = Color(1, 1, 1, 1)  # Reset color

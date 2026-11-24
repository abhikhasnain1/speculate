extends RichTextLabel

@export var speed: float = 0.2  # Delay between characters in seconds

func _ready():
	visible_characters = 0  # Start with no visible characters
	await type_out_text()

func type_out_text() -> void:
	for i in range(text.length() + 1):  # Iterate through character count
		visible_characters = i  # Reveal the next character
		await get_tree().create_timer(speed).timeout  # Wait before revealing the next one

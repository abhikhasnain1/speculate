extends LineEdit



var original_placeholder_text = ""  # Stores the original placeholder

func _ready():
	original_placeholder_text = placeholder_text  # Save the placeholder text
	focus_entered.connect(_on_focus_entered)
	focus_exited.connect(_on_focus_exited)

func _on_focus_entered():
	placeholder_text = ""  # Remove placeholder when focused

func _on_focus_exited():
	if text.is_empty():
		placeholder_text = original_placeholder_text  # Restore if empty

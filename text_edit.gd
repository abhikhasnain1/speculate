extends TextEdit

const MAX_LINES = 10
@onready var popup = get_node("../PopupDialog")  # Adjust path if needed

func _ready():
	grab_focus()
	if popup:
		popup.confirmed.connect(_on_popup_closed)  # Correct signal for AcceptDialog
		print("Popup found and signal connected!")  # Debugging print
	else:
		print("Error: PopupDialog not found!")  # Debugging print

func _input(event):
	if event is InputEventKey and event.keycode == KEY_ENTER:
		if text.split("\n").size() >= MAX_LINES:
			accept_event()  # Prevents Enter from adding a new line
			popup.dialog_text = "You can only write a 10-line poem."
			popup.popup_centered()  # Show the popup

func _on_popup_closed():
	set_caret_line(MAX_LINES - 1)
	set_caret_column(text.split("\n")[MAX_LINES - 1].length())  # Move cursor to end of last allowed line

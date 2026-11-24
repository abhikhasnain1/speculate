extends Control

# existing combined huge word list (if needed)
var word_variants = [
	"time dilation",
	"temporal paradox",
	"multiverse",
	"parallel universe",
	"alternate reality",
	"quantum uncertainty",
	"continuum",
	"infinity",
	"simulation",
	"virtuality",
	"digital dream",
	"neural network",
	"cybernetic",
	"holography",
	"resonance",
	"frequency",
	"oscillation",
	"flux",
	"entropy",
	"chaos",
	"order",
	"anomaly",
	"nexus",
	"dimension shift",
	"phase shift",
	"time vortex",
	"chronosphere",
	"spacetime curvature",
	"transcendence",
	"ethereality",
	"hyperreality",
	"spectral",
	"luminescence",
	"ephemeral",
	"catalyst",
	"convergence",
	"divergence",
	"interstice",
	"fractal",
	"algorithm",
	"synergy",
	"digital ether",
	"cosmic code"
]

var futuristic_variants = [
	"warp drive",
	"hyperdrive",
	"quantum reactor",
	"antimatter engine",
	"neural interface",
	"holographic display",
	"zero-point energy module",
	"plasma cannon",
	"ion thruster",
	"gravity well generator",
	"nanite swarm",
	"molecular assembler",
	"subspace communicator",
	"cryostasis chamber",
	"augmented reality visor",
	"bio-mimetic armor",
	"exosuit",
	"energy shield",
	"tachyon accelerator",
	"positron emitter",
	"cybernetic implant",
	"neural lace",
	"genetic splicer",
	"fusion reactor",
	"dimensional rift generator",
	"time dilation chamber",
	"soliton beam projector",
	"subatomic particle collider",
	"quantum entanglement communicator",
	"electromagnetic pulse cannon",
	"plasma beam emitter",
	"fusion plasma injector",
	"gravimetric stabilizer",
	"photon torpedo launcher",
	"magneto-hydrodynamic drive",
	"ionized gas ventilator",
	"molecular nanofabricator",
	"subspace rift stabilizer",
	"electro-magnetic field generator",
	"transwarp conduit",
	"anti-gravity engine",
	"tachyonic field modulator",
	"biometric scanner",
	"hologram projector",
	"virtual reality matrix",
	"singularity generator",
	"energy matrix"
]

var cosmic_variants = [
	"nebula",
	"supernova",
	"pulsar",
	"quasar",
	"black hole",
	"event horizon",
	"wormhole",
	"singularity",
	"celestial sphere",
	"galactic core",
	"binary star",
	"planetary ring",
	"asteroid belt",
	"meteor shower",
	"comet tail",
	"cosmic void",
	"dark matter cloud",
	"stellar nursery",
	"interstellar medium",
	"cosmic ray",
	"solar flare",
	"coronal mass ejection",
	"plasma storm",
	"magnetar",
	"celestial alignment",
	"orbital resonance",
	"gravity well",
	"lagrange point",
	"stellar remnant",
	"quantum foam",
	"dark energy field",
	"cosmic microwave background",
	"celestial archive",
	"galactic halo",
	"space-time vortex",
	"celestial anomaly",
	"astral plane",
	"cosmic tapestry",
	"extragalactic realm",
	"intergalactic void",
	"stellar wind",
	"radiant supercluster",
	"nova burst",
	"constellation",
	"cosmic dawn",
	"interplanetary dust",
	"spacetime continuum",
	"relativistic jet",
	"solar wind",
	"photon cloud",
	"celestial beacon",
	"subspace anomaly"
]

var alien_variants = [
	"android",
	"cyborg",
	"xenomorph",
	"synthoid",
	"bioengineered organism",
	"extraterrestrial",
	"sentient ai",
	"genetic chimera",
	"post-human",
	"hivemind",
	"nanite swarm (as a collective lifeform)",
	"augmented lifeform",
	"digital consciousness",
	"transhuman",
	"cyber-organic hybrid",
	"psi-entity",
	"celestial emissary",
	"rogue ai",
	"cybernetic organism",
	"evolutionary offshoot",
	"metamorphic entity",
	"alien arbiter",
	"void dweller",
	"synthetic life",
	"gene splicer",
	"psychic mutant",
	"radiant specter",
	"omnipresent consciousness",
	"data daemon",
	"cyber soul",
	"bio-synthetic conduit",
	"hyperintelligent being",
	"quantum entity",
	"parallel being",
	"proto-being",
	"neural net consciousness",
	"exo-sapient",
	"chromatic lifeform",
	"bioluminescent creature",
	"morphing entity",
	"celestial nomad",
	"exobiological specimen",
	"digital avatar",
	"mechanized intelligence",
	"evolved specimen",
	"adaptive organism",
	"sentient drone",
	"starborn entity",
	"cosmic observer",
	"alien sentinel"
]

var emoji_variants = [
	"🚀", "👽", "🤖", "🛸", "🌌", "🌠", "⭐", "☄️", "🛰️", "🔭", "📡", "🌕", "🌑", "🌙", "💫", "✨", "👾", "💥", "⚡", "🪐", "🧬", "⚙️", "💡", "🔌", "🔋", "🌟", "💎", "🕹️", "📀", "💻", "🤯", "🧪", "🎛️", "🖥️", "⌨️", "📱", "🌐", "🛠️", "🚧"
]

var effect_variants = [
	"[pulse freq=1.0 color=#ffffff40 ease=-2.0]%s[/pulse]",
	"[wave amp=50.0 freq=5.0 connected=1]%s[/wave]",
	"[tornado radius=10.0 freq=1.0 connected=1]%s[/tornado]",
	"[shake rate=20.0 level=5 connected=1]%s[/shake]",
	"[fade start=4 length=14]%s[/fade]",
	"[rainbow freq=1.0 sat=0.8 val=0.8]%s[/rainbow]"
]

var abstract_variants = [
	"time dilation",
	"temporal paradox",
	"multiverse",
	"parallel universe",
	"alternate reality",
	"quantum uncertainty",
	"continuum",
	"infinity",
	"simulation",
	"virtuality",
	"digital dream",
	"neural network",
	"holography",
	"resonance",
	"oscillation",
	"flux",
	"entropy",
	"chaos",
	"order",
	"anomaly",
	"nexus",
	"dimension shift",
	"phase shift",
	"time vortex",
	"chronosphere",
	"spacetime curvature",
	"transcendence",
	"ethereality",
	"hyperreality",
	"spectral",
	"luminescence",
	"ephemeral",
	"catalyst",
	"convergence",
	"divergence",
	"interstice",
	"fractal",
	"algorithm",
	"synergy",
	"digital ether",
	"cosmic code",
	
]

var cyber_variants = [
	"cyberspace",
	"datastream",
	"virtual reality",
	"matrix",
	"code",
	"encryption",
	"firewall",
	"databank",
	"hacker",
	"cybernetic grid",
	"digital frontier",
	"network node",
	"protocol",
	"algorithmic",
	"bitstream",
	"cyberpulse",
	"nanocode",
	"cybervoid",
	"digitized",
	"cybersurge"
]

var biotech_variants = [
	"genome",
	"dna",
	"biohacker",
	"biomimicry",
	"organoid",
	"cytogenesis",
	"nanomedicine",
	"biophotonics",
	"genetic splice",
	"biofusion",
	"synthetic cell",
	"bioprinting",
	"genetic algorithm",
	"evolutionary",
	"bioluminescence",
	"organismic",
	"xenobiology",
	"biomechanics",
	"gene therapy",
	"phylogenetic"
]

var mech_variants = [
	"i", "me", "mine",
	"you", "your", "yours",
	"he", "him", "his",
	"she", "her", "hers",
	"it", "its",
	"we", "us", "our", "ours",
	"they", "them", "theirs",
	
	# queer/nonbinary pronouns (first set)
	"ze", "hir", "hirs",
	# queer/nonbinary pronouns (second set)
	"ze", "zir", "zirs",
	# queer/nonbinary pronouns (third set)
	"xe", "xem", "xyr",
	# queer/nonbinary pronouns (fourth set)
	"ey", "em", "eirs",
	# queer/nonbinary pronouns (fifth set)
	"ve", "ver", "vis",
	# queer/nonbinary pronouns (sixth set)
	"ne", "nem", "nirs",
	# queer/nonbinary pronouns (seventh set)
	"per", "per", "pers",
	# queer/nonbinary pronouns (eighth set)
	"fae", "faer", "fers",
	# queer/nonbinary pronouns (ninth set)
	"ae", "aer", "aers"
]

var quantum_variants = [
	"quantum leap",
	"superposition",
	"entanglement",
	"quantum flux",
	"wavefunction",
	"uncertainty",
	"quantum foam",
	"quantum tunneling",
	"spin",
	"qubit",
	"nonlocality",
	"decoherence",
	"eigenstate",
	"quantum singularity",
	"quantum oscillation",
	"probability",
	"quantum realm",
	"quantum mirror",
	"planck scale",
	"quantum vibration"
]

var dystopian_variants = [
	"post-apocalypse",
	"decay",
	"ruin",
	"desolation",
	"anarchy",
	"entropy",
	"subjugation",
	"totalitarian",
	"collapse",
	"dictatorship",
	"surveillance",
	"rebellion",
	"dystopia",
	"apocalypse",
	"resistance",
	"despair",
	"melancholy",
	"void",
	"desperation",
	"cataclysm"
]

var new_variant_1 = [
	"a", "an", "the"
]

var new_variant_2 = [
	"!", "\"", "#", "$", "%", "&", "'", "(", ")", "*", "+", ",", "-", ".", "/", 
	":", ";", "<", "=", ">", "?", "@", "[", "\\", "]", "^", "_", "`", "{", "|", "}", "~"
]

var new_variant_3 = [
	"android",
	"automaton",
	"mecha",
	"exoskeleton",
	"servo",
	"drone",
	"cybernetics",
	"mechanism",
	"golem",
	"droid",
	"mechatron",
	"steampunk",
	"rustbucket",
	"hydraulics",
	"rotor",
	"cog",
	"gearwork",
	"synthmech",
	"biomech",
	"technoid"
]

# global_selected_list mapping:
# 0 = word_variants,
# 1 = emoji_variants,
# 2 = effect_variants,
# 3 = futuristic_variants,
# 4 = cosmic_variants,
# 5 = alien_variants,
# 6 = abstract_variants,
# 7 = cyber_variants,
# 8 = biotech_variants,
# 9 = mech_variants,
# 10 = quantum_variants,
# 11 = dystopian_variants
# 12 = new_variant_1,
# 13 = new_variant_2,
# 14 = new_variant_3
var global_selected_list = 0  # default to word_variants

var word_states = {}  # stores each word's selected dictionary and index
var is_displaying_text = false  # track whether we're in text or display mode
var selected_word = ""  # currently selected word (if any)

@onready var input_field = $TextEdit
@onready var text_display = $RichTextLabel
@onready var process_button = $Button3
@onready var save_button = $SaveButton
@onready var file_dialog = $FileDialog
@onready var selection_menu = $SelectionMenu  # popup for choosing a variant list

func _ready():
	text_display.visible = false  
	selection_menu.visible = false  # hide selection menu initially
	_update_button_states()
	process_button.text = "transmit signal"
	save_button.visible = false
	

func _on_RichTextLabel_meta_clicked(meta):
	if word_states.has(meta):
		var state = word_states[meta]
		# if a global list is selected, assign it; otherwise, cycle through current variant
		if global_selected_list != -1:
			state["dict"] = global_selected_list
			state["index"] = 0
		else:
			state["index"] = (state["index"] + 1) % get_dict_size(state["dict"])
		_update_text_display()


# existing buttons
func _on_Button_WordVariant_pressed():
	_toggle_word_list(0)

func _on_Button_EmojiVariant_pressed():
	_toggle_word_list(1)

func _on_Button_EffectVariant_pressed():
	_toggle_word_list(2)

func _on_Button_FuturisticVariant_pressed():
	_toggle_word_list(3)

func _on_Button_CosmicVariant_pressed():
	_toggle_word_list(4)

func _on_Button_AlienVariant_pressed():
	_toggle_word_list(5)

# new variant button functions
func _on_Button_AbstractVariant_pressed():
	_toggle_word_list(6)

func _on_Button_CyberVariant_pressed():
	_toggle_word_list(7)

func _on_Button_BiotechVariant_pressed():
	_toggle_word_list(8)

func _on_Button_MechVariant_pressed():
	_toggle_word_list(9)

func _on_Button_QuantumVariant_pressed():
	_toggle_word_list(10)

func _on_Button_DystopianVariant_pressed():
	_toggle_word_list(11)

func _on_Button_NewVariant1_pressed():
	_toggle_word_list(12)

func _on_Button_NewVariant2_pressed():
	_toggle_word_list(13)

func _on_Button_NewVariant3_pressed():
	_toggle_word_list(14)


func _toggle_word_list(dictionary_index):
	global_selected_list = dictionary_index  # update the global selection
	if selected_word and word_states.has(selected_word):
		word_states[selected_word]["dict"] = dictionary_index
		word_states[selected_word]["index"] = 0  # reset to the first item
	_update_button_states()  # update button visual states
	_update_text_display()


func _update_button_states():
	$SelectionMenu/Button_WordVariant.button_pressed = (global_selected_list == 0)
	$SelectionMenu/Button_EmojiVariant.button_pressed = (global_selected_list == 1)
	$SelectionMenu/Button_EffectVariant.button_pressed = (global_selected_list == 2)
	$SelectionMenu/Button_FuturisticVariant.button_pressed = (global_selected_list == 3)
	$SelectionMenu/Button_CosmicVariant.button_pressed = (global_selected_list == 4)
	$SelectionMenu/Button_AlienVariant.button_pressed = (global_selected_list == 5)
	$SelectionMenu/Button_AbstractVariant.button_pressed = (global_selected_list == 6)
	$SelectionMenu/Button_CyberVariant.button_pressed = (global_selected_list == 7)
	$SelectionMenu/Button_BiotechVariant.button_pressed = (global_selected_list == 8)
	$SelectionMenu/Button_MechVariant.button_pressed = (global_selected_list == 9)
	$SelectionMenu/Button_QuantumVariant.button_pressed = (global_selected_list == 10)
	$SelectionMenu/Button_DystopianVariant.button_pressed = (global_selected_list == 11)
	$SelectionMenu/Button_NewVariant1.button_pressed = (global_selected_list == 12)
	$SelectionMenu/Button_NewVariant2.button_pressed = (global_selected_list == 13)
	$SelectionMenu/Button_NewVariant3.button_pressed = (global_selected_list == 14)

	if global_selected_list == -1:
		$SelectionMenu/Button_WordVariant.button_pressed = false
		$SelectionMenu/Button_EmojiVariant.button_pressed = false
		$SelectionMenu/Button_EffectVariant.button_pressed = false
		$SelectionMenu/Button_FuturisticVariant.button_pressed = false
		$SelectionMenu/Button_CosmicVariant.button_pressed = false
		$SelectionMenu/Button_AlienVariant.button_pressed = false
		$SelectionMenu/Button_AbstractVariant.button_pressed = false
		$SelectionMenu/Button_CyberVariant.button_pressed = false
		$SelectionMenu/Button_BiotechVariant.button_pressed = false
		$SelectionMenu/Button_MechVariant.button_pressed = false
		$SelectionMenu/Button_QuantumVariant.button_pressed = false
		$SelectionMenu/Button_DystopianVariant.button_pressed = false
		$SelectionMenu/Button_NewVariant1.button_pressed = false
		$SelectionMenu/Button_NewVariant2.button_pressed = false
		$SelectionMenu/Button_NewVariant3.button_pressed = false

		

func _on_Button_ResetSelection_pressed():
	global_selected_list = -1  # no list selected
	_update_button_states()


func _cycle_word_variant(meta):
	if word_states.has(meta):
		var state = word_states[meta]
		state["index"] = (state["index"] + 1) % get_dict_size(state["dict"])  # cycle to next variant
		_update_text_display()


func _update_text_display():
	text_display.clear()
	var formatted_text = ""
	var word_counter = {}
	
	var lines = input_field.text.split("\n", false)
	for line in lines:
		var words = line.split(" ", false)
		for word in words:
			if word == "":
				formatted_text += " "  
			else:
				if not word_counter.has(word):
					word_counter[word] = 0
				var unique_key = word + str(word_counter[word])
				word_counter[word] += 1

				if not word_states.has(unique_key):
					word_states[unique_key] = {"dict": -1, "index": 0}

				var new_word = word if word_states[unique_key]["dict"] == -1 else get_transformed_word(word, word_states[unique_key])
				formatted_text += "[url=%s]%s[/url] " % [unique_key, new_word]
		formatted_text += " \n"

	text_display.append_text(formatted_text.strip_edges())


func get_transformed_word(word, state):
	var dictionary = state["dict"]
	var index = state["index"]
	match dictionary:
		0:
			return word_variants[index % word_variants.size()]
		1:
			return emoji_variants[index % emoji_variants.size()]
		2:
			# substitute the word into the effect's %s placeholder
			return effect_variants[index % effect_variants.size()] % word
		3:
			return futuristic_variants[index % futuristic_variants.size()]
		4:
			return cosmic_variants[index % cosmic_variants.size()]
		5:
			return alien_variants[index % alien_variants.size()]
		6:
			return abstract_variants[index % abstract_variants.size()]
		7:
			return cyber_variants[index % cyber_variants.size()]
		8:
			return biotech_variants[index % biotech_variants.size()]
		9:
			return mech_variants[index % mech_variants.size()]
		10:
			return quantum_variants[index % quantum_variants.size()]
		11:
			return dystopian_variants[index % dystopian_variants.size()]
		12:
			return new_variant_1[index % dystopian_variants.size()]
		13:
			return new_variant_2[index % dystopian_variants.size()]
		14:
			return new_variant_3[index % dystopian_variants.size()]
	return word


func get_dict_size(dictionary):
	match dictionary:
		0:
			return word_variants.size()
		1:
			return emoji_variants.size()
		2:
			return effect_variants.size()
		3:
			return futuristic_variants.size()
		4:
			return cosmic_variants.size()
		5:
			return alien_variants.size()
		6:
			return abstract_variants.size()
		7:
			return cyber_variants.size()
		8:
			return biotech_variants.size()
		9:
			return mech_variants.size()
		10:
			return quantum_variants.size()
		11:
			return dystopian_variants.size()
		12:
			return new_variant_1.size()
		13:
			return new_variant_2.size()
		14:
			return new_variant_3.size()
	return 1


func _on_Button3_pressed():
	if is_displaying_text:
		# go back to textedit mode
		text_display.visible = false
		input_field.visible = true
		process_button.text = "transmit signal"
		save_button.visible = false  # hide save button
		is_displaying_text = false
		selection_menu.visible = false  # hide menu when going back
	else:
		# process text and show richtextlabel
		text_display.clear()
		text_display.bbcode_enabled = true

		var lines = input_field.text.split("\n", false)
		var formatted_text = ""
		var word_counter = {}

		for line in lines:
			var words = line.split(" ", false)
			for word in words:
				if word == "":
					formatted_text += " "  
				else:
					if not word_counter.has(word):
						word_counter[word] = 0
					var unique_key = word + str(word_counter[word])
					word_counter[word] += 1

					if not word_states.has(unique_key):
						word_states[unique_key] = {"dict": -1, "index": 0}

					var new_word = word if word_states[unique_key]["dict"] == -1 else get_transformed_word(word, word_states[unique_key])
					formatted_text += "[url=%s]%s[/url] " % [unique_key, new_word]
			formatted_text += " \n"

		text_display.append_text(formatted_text.strip_edges())

		# hide textedit, show richtextlabel, change button text, show save button
		input_field.visible = false
		text_display.visible = true
		process_button.text = "transmit another"
		save_button.visible = true  # show save button
		is_displaying_text = true
		selection_menu.visible = true  # show menu in display mode
		

func _on_SaveButton_pressed():
	file_dialog.file_mode = FileDialog.FILE_MODE_SAVE_FILE
	file_dialog.access = FileDialog.ACCESS_FILESYSTEM
	file_dialog.filters = ["*.txt ; text files"]
	file_dialog.popup_centered()  # open the file save dialog


func _on_FileDialog_file_selected(path):
	var file = FileAccess.open(path, FileAccess.WRITE)
	if file:
		file.store_string(text_display.get_parsed_text())  # save text as plain text
		file.close()
		print("✅ file saved at:", path)
	else:
		print("❌ failed to save file.")

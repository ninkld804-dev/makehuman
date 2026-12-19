extends Node3D
## WASD UI smoke test (render run on the Compatibility renderer, the one every Web build uses).
## Looks: the autoload puts a look on Godot's own controls wherever they stand, and on the tooltips that Godot shows
## for them, in the look's own typefaces from the add-on's font files, changes it by name, takes an accent and a
## scale, and gives Godot's own theme back; a look that a game's autoload sets before WasdUi is ready (early.gd, which
## override.cfg puts before WasdUi) is on as the game starts, and a setting that it reads then is the one an earlier
## run saved; WasdUi builds a look again only when something it is built from changes, and leaves no panel smaller
## than what it holds; buttons that `button()` made keep the words, the variation, and the icon that the game gave
## them through builds of the look; keyboard focus shows on every kind of control that takes it, in every look; icons
## draw by their names and by the words of games, and follow the look.
## HUD: the parts of the guide's HUD stand in their places, clear of one another and inside the window, also when a
## place is given as a Corner, as WASD UI 1 took it, and a part placed again takes the size flags of its new place but
## keeps a flag that the game set; a bar glides, shows on screen, tells when it is empty, and keeps its value within its
## most, bars that stack begin at one line whatever the lengths of their words, a low bar's fill pulses lighter and
## never white, also in a bar lower than the picture of its look's frame, and bars from a pixel high up show their fill
## in every look; a stat chip counts to its value and writes a fraction as its format says; slots are picked with the
## keys of the number row by their places, also on a French keyboard, and by an event made in code with a typed key
## alone, and cool down, and while the game is paused their cooldowns wait and the keys pick nothing; key hints that
## take more than a third of the window's width stand on lines under one another and leave the bottom's middle to the
## hotbar, and hints set again for another place move there; a panel's rows change by their ids; toasts come and go,
## also over the panels of a theme of the game's own (the project's theme/custom, empty until the test fills it); the
## feed, the banner, the key hints, and the prompt show and leave, and the prompt's key reads light on a dark cap;
## numbers rise from places before the camera and not from behind it; a control follows a node and goes with it; the
## hurt flash and the fades show and leave; the crosshair stands in the middle wherever it is placed, and the radar
## draws and follows a center that turns only its model and looks through a camera rig, as a WasdCharacter3D does.
## Messages beside a HUD, in four looks in the window and on canvases twice its size, of its size at a scale of 1, and
## of a phone held upright: toasts stand between the top's corners, or under the corner that ends higher where those
## leave less than a third of the width, a line too long for that room wraps, and the oldest gives way rather than reach
## what is placed under them, the window's edge, or a banner; a banner stands under the toasts, whether it shows before
## them or after, with its words inside the window and clear of every place, moves down for toasts that come in and
## never up for those that leave, and shrinks a title too wide for a phone; a toast moves neither sideways while others
## come and go nor down while a corner grows.
## With its scene: what a scene placed in the HUD is freed when the game loads that scene again, as Retry on a results
## screen that nothing listens to does once before anything else; when the scene leaves the tree, it is out of its
## places at once, with its hints, its feed, and its prompt, and is freed with the scene, or stands where it stood again
## when the game adds the scene back, but for the prompt and for hints set meanwhile; what a game's autoload placed and
## the key hints that it set as the game started (boot.gd, which override.cfg makes one) stay, also through a build of
## the look while a scene stands, as do what another scene placed and a part with the meta "wasd_kept"; and the next
## scene's hints, feed, and prompt show. A part placed in the frame in which the game changes its scene goes with the
## scene that comes in, and while there is no current scene, a part waits for one and `clear_hud()` takes it away.
## Menus: a menu over a dimmed game takes the focus, shows a captured mouse pointer, and gives the focus and the pointer
## back, also when the game frees it, unless the game, another menu, or a change of scene takes them first; a menu whose
## first button is hidden gives the focus to its first button that shows, also when a menu over it closes, and so does
## one whose first controls take the focus only for a screen reader or let it go; a hidden menu of a scene shows while
## it is open and, kept, goes back to its place there, hidden, laid out as it was, with the scene's `%` names, and when
## its scene leaves the tree it goes back into it while a menu made in code is freed; a panel filled a line at a time
## tells which button was pressed, and Escape presses its back button; its rows that the player chooses take the focus,
## hold their values inside them, clear of their words, change by their ids, and tell which was chosen, but not one that
## cannot be chosen; labels of the game's own in a panel keep their text sizes; a button told again by its id takes the
## old one's place and its focus, and a line that the game freed goes with `remove()`. A menu taller than the window
## stands inside it and scrolls to the focus; the buttons of a row or a grid of a menu take one width while it is open;
## the places of the HUD and the prompt fade out under a menu that dims the game; a menu that the game frees or moves
## closes.
## Screens: the title screen gives its first item the focus, opens the settings panel over itself, and tells what was
## chosen; through a change of the look it keeps the focus, and its words stay hidden under the settings, and a screen
## kept out of the tree takes the look as it comes back, and a pause screen pauses the game again; Escape pauses the
## game under the pause screen and resumes it; the pause takes items of the game's own, tells of a choice once its
## screen has closed and the game runs again, pauses and resumes on an input action of the game's own, and on Escape in
## place of an action that the project lacks, until `pause_off()`; settings rows of the game's own, once given, show on
## every later settings panel; the results screen tells of a retry without loading the scene again while the game
## listens; the title screen's buttons take their own width, not the title's, and its kicker and footer read over a
## picture; a long value of a result wraps on a line of its own; a question, a choice of cards, and lines of dialogue
## return their answers, a tap on a touch screen and a click that Godot makes a touch of act on a line once, and a
## change of scene closes them and, once the scene is gone, answers no or -1 to code that outlives it and to none of its
## own, while a line said meanwhile waits for an answer of its own; a gamepad pauses with Start, moves the focus,
## accepts with A, and goes back with B, unless the game gave the action a button of its own; Quit on a title screen
## ends the game, as the test ends.
## Sounds: they are made in code, and `cue` tells of what happens, also of a press on a button that was in the tree
## before WasdUi was ready (early.gd's), once, also after the button comes into the tree again.
## Check: nothing that WasdUi built in this test is cut off or overlaps, by its own check; two labels set over one
## another, a button over the screen's edge, buttons of one row of two widths, long words set larger than their row,
## words against their panel's edge, and a menu taller than the window are found by `audit()`, and the check that runs
## by itself reports mistakes once, as the error that smoke.json allows.
## Parts that hand themselves over: controls of a scene that place themselves, follow a node, or open as a menu in
## their own `_ready()` (self_moving.tscn) do so once their parent is ready, and none stays in the scene; a control
## told to follow another node follows that one alone; and a panel's line asked for again by its id as another kind
## gives way to one of that kind in its place.

const ID := "wasd-ui"
## A tip too long for one line between the top's corners, and four toasts that a game shows at once, the third that tip.
const TIP := "Monsters drop ingredients. Each station cooks them its own way: experiment!"
const FOUR: Array[String] = ["Room 1 · 3 monsters · Bread Oven", "Room 2 · 3 monsters · Bread Oven", TIP, "Room 4 · 3 monsters · Bread Oven"]
const Icons := preload("res://addons/wasd_ui/ui_icons.gd")
const Sounds := preload("res://addons/wasd_ui/ui_sounds.gd")
## The typeface of each look's text and of its titles: what the names that the font files give themselves begin with.
const FACES := {
	"clean": ["Manrope", "Manrope"], "light": ["Nunito", "Nunito"], "fantasy": ["Lora", "Cinzel"],
	"scifi": ["Oxanium", "Oxanium"], "playful": ["Fredoka", "Fredoka"], "pixel": ["Pixelify Sans", "Pixelify Sans"],
}

var camera: Camera3D
var ui: WasdUiKit
var layer: CanvasLayer
var marker: Node3D
## A picture of the game with nothing over it.
var plain: Image
var failed := false
## Whether the game loaded this scene again, as the test does once before anything else, and what the HUD held before
## that and holds after it, each as `_hud_now()` tells it.
static var loaded_again := false
static var hud_before: Array = []
var hud_after: Array = []
## The instance id of the part that the scene placed in the frame in which it loaded itself again, and whether the
## scene that came in took it.
static var landed := 0
var landed_tied := false
## Whether what a game's autoload placed as the game started, and the key hints that it set, were still in the HUD
## after that.
var early_stayed := false
var early_hints := false


func _ready() -> void:
	if not loaded_again and get_node_or_null("/root/WasdUi") != null:
		_load_again()
		return
	get_tree().create_timer(180.0).timeout.connect(func() -> void: _fail("timed out"))
	_run()


## A HUD as a game's first scene builds it, under the key hints that boot.gd set as the game started, and the look
## built again, as a change of the window's size builds it; then Retry on a results screen that no code listens to
## loads the scene again, and a part placed in that frame goes with the scene that comes in. After Retry this scene is
## out of the tree, and its code reaches only WasdUi.
func _load_again() -> void:
	var kit: WasdUiKit = get_node("/root/WasdUi")
	kit.bar("HP")
	kit.stat("coins", 3)
	kit.crosshair()
	kit.feed("Key found")
	kit.prompt("E", "Open")
	kit.accent = Color(0.9, 0.3, 0.2)
	kit.accent = null
	await _frames(3)
	hud_before = _hud_now(kit)
	loaded_again = true
	var defeat := kit.results_screen({"title": "Defeat", "items": ["Retry"]})
	await _wait(0.3)
	# Connected to this scene, which goes when Retry loads it again.
	get_tree().create_timer(10.0).timeout.connect(_fail.bind("Retry on a results screen that nothing listens to left the scene as it was"))
	defeat.choose("retry")
	landed = kit.stat("coins", 1, "bottom").get_instance_id()


## How many parts stand in the places of the HUD, how many crosshairs and followers there are, and whether the prompt
## shows.
func _hud_now(kit: WasdUiKit) -> Array:
	var parts := 0
	for stack: Node in ((kit.get(&"_hud") as Object).get(&"stacks") as Dictionary).values():
		parts += stack.get_child_count()
	return [parts, (kit.get(&"_plates") as Node).get_child_count(), (kit.get(&"_prompt") as Control).visible]


func _fail(reason: String) -> bool:
	if not failed:
		failed = true
		print("SMOKE_FAIL ", reason)
		get_tree().quit(1)
	return false


## Waits in game time, the clock of the add-on's motion: however long a frame takes, Godot moves game time by less
## than 0.15 s in it (eight physics steps and the rest of a ninth), so on a renderer whose frames are long, such as one
## that draws on the processor, a wait takes as many frames as the motion it waits for. A frame's timers run before
## its Tweens and before it frees what was queued, and a long frame can hold the whole of a short wait, so the wait
## ends as the next frame begins: motion of the same length has ended by then, and what it freed is gone.
func _wait(seconds: float) -> void:
	await get_tree().create_timer(seconds).timeout
	await get_tree().process_frame


func _frames(count: int) -> void:
	for _i in count:
		await get_tree().process_frame


func _picture(file: String) -> Image:
	await RenderingServer.frame_post_draw
	var image := get_viewport().get_texture().get_image()
	if file != "":
		image.save_png(ProjectSettings.globalize_path("res://wasd_smoke/" + file))
	return image


## How many pixels of a rectangle differ clearly between two pictures.
func _changed(before: Image, after: Image, rect: Rect2i) -> int:
	var count := 0
	var inside := rect.intersection(Rect2i(Vector2i.ZERO, before.get_size()))
	for y: int in range(inside.position.y, inside.end.y):
		for x: int in range(inside.position.x, inside.end.x):
			var was := before.get_pixel(x, y)
			var now := after.get_pixel(x, y)
			if absf(was.r - now.r) + absf(was.g - now.g) + absf(was.b - now.b) > 0.15:
				count += 1
	return count


## How many pixels of a rectangle are white or nearly white.
func _white(image: Image, rect: Rect2i) -> int:
	var count := 0
	var inside := rect.intersection(Rect2i(Vector2i.ZERO, image.get_size()))
	for y: int in range(inside.position.y, inside.end.y):
		for x: int in range(inside.position.x, inside.end.x):
			var pixel := image.get_pixel(x, y)
			if pixel.r > 0.85 and pixel.g > 0.85 and pixel.b > 0.85:
				count += 1
	return count


## How many pixels of a rectangle are clearly pink, also where a line a pixel high lies across two rows of them.
func _pink(image: Image, rect: Rect2i) -> int:
	var count := 0
	var inside := rect.intersection(Rect2i(Vector2i.ZERO, image.get_size()))
	for y: int in range(inside.position.y, inside.end.y):
		for x: int in range(inside.position.x, inside.end.x):
			var pixel := image.get_pixel(x, y)
			if pixel.r > pixel.g + 0.3 and pixel.b > pixel.g + 0.3:
				count += 1
	return count


## How many pixels of a rectangle are clearly red.
func _red(image: Image, rect: Rect2i) -> int:
	var count := 0
	var inside := rect.intersection(Rect2i(Vector2i.ZERO, image.get_size()))
	for y: int in range(inside.position.y, inside.end.y):
		for x: int in range(inside.position.x, inside.end.x):
			var pixel := image.get_pixel(x, y)
			if pixel.r > 0.6 and pixel.g < 0.35 and pixel.b < 0.35:
				count += 1
	return count


## The family of a font, under whatever cuts were made of it.
func _family(font: Font) -> String:
	var at := font
	while at is FontVariation and (at as FontVariation).base_font != null:
		at = (at as FontVariation).base_font
	return at.get_font_name() if at != null else ""


## Presses and lets go of an action, as a key bound to it would.
func _tap(action: StringName) -> void:
	for down: bool in [true, false]:
		var event := InputEventAction.new()
		event.action = action
		event.pressed = down
		Input.parse_input_event(event)
		await _frames(3)


## Presses and lets go of the key at the place of `code` on a US keyboard, which types `typed` where the layout makes
## another key of it, as the 1 key types & on a French one. A `code` of KEY_NONE sends the typed key alone, as an event
## that a game makes in code may.
func _tap_key(code: Key, typed: Key = KEY_NONE) -> void:
	for down: bool in [true, false]:
		var event := InputEventKey.new()
		event.keycode = typed if typed != KEY_NONE else code
		event.physical_keycode = code
		event.pressed = down
		Input.parse_input_event(event)
		await _frames(3)


## Presses and lets go of a gamepad's button; what WasdUi makes of it arrives a frame later.
func _tap_pad(button: JoyButton) -> void:
	for down: bool in [true, false]:
		var event := InputEventJoypadButton.new()
		event.button_index = button
		event.pressed = down
		Input.parse_input_event(event)
		await _frames(4)


## Touches the screen and lifts the finger, as a tap on a touch screen does.
func _touch(at: Vector2) -> void:
	for down: bool in [true, false]:
		var event := InputEventScreenTouch.new()
		event.position = at
		event.pressed = down
		Input.parse_input_event(event)
		await _frames(3)


## Presses the left mouse button and lets go of it.
func _click(at: Vector2) -> void:
	for down: bool in [true, false]:
		var event := InputEventMouseButton.new()
		event.button_index = MOUSE_BUTTON_LEFT
		event.position = at
		event.pressed = down
		Input.parse_input_event(event)
		await _frames(3)


## The menus that WasdUi shows now, the lowest first.
func _menus() -> Array:
	return (ui.get(&"_stage") as Node).call(&"menus")


## Whether a control holds a label of these words.
func _has_words(under: Node, words: String) -> bool:
	for label: Label in under.find_children("*", "Label", true, false):
		if label.text == words:
			return true
	return false


## The words of the button that has the focus.
func _focused() -> String:
	var owner_now := get_viewport().gui_get_focus_owner() as Button
	return owner_now.text if owner_now != null else "nothing"


## What WasdUi's check finds wrong on screen now: the lines of `audit()` that are problems.
func _problems() -> PackedStringArray:
	var lines := PackedStringArray()
	for line: String in ui.audit().split("\n"):
		if line.begins_with("- problem:"):
			lines.append(line)
	return lines


func _run() -> void:
	if RenderingServer.get_current_rendering_method() != "gl_compatibility":
		_fail("the run draws with %s" % [RenderingServer.get_current_rendering_method()])
		return
	ui = get_node_or_null("/root/WasdUi")
	if ui == null:
		_fail("the installation added no autoload named WasdUi")
		return
	# What is left of the HUD that this scene built before the game loaded it again; section 14 tells of it.
	hud_after = _hud_now(ui)
	var boot := get_node_or_null("/root/WasdSmokeBoot")
	var early: Control = boot.get(&"early") if boot != null else null
	early_stayed = early != null and is_instance_valid(early) and early.is_inside_tree()
	if early_stayed:
		early.free()
	var hints: Variant = ui.get(&"_hints")
	early_hints = is_instance_valid(hints) and (hints as Control).is_inside_tree() and not (hints as Control).has_meta(&"wasd_scene") and _has_words(hints, "Pause")
	ui.hints([])
	var world := WorldEnvironment.new()
	world.environment = Environment.new()
	world.environment.background_mode = Environment.BG_COLOR
	world.environment.background_color = Color(0.1, 0.3, 0.1)
	add_child(world)
	camera = Camera3D.new()
	camera.position = Vector3(0, 1, 5)
	add_child(camera)
	marker = Node3D.new()
	marker.position = Vector3(1, 1, 0)
	add_child(marker)
	layer = CanvasLayer.new()
	add_child(layer)
	await _wait(0.2)
	# The part that the scene before placed as it loaded this one went with this one; section 14 tells of it.
	var came := instance_from_id(landed) as Control
	landed_tied = came != null and came.get_meta(&"wasd_scene", 0) == get_instance_id()
	if came != null:
		came.free()
	plain = await _picture("plain.png")
	for part: Callable in [_looks, _accent_and_scale, _focus_rings, _icons, _hud_places, _bar, _chips_slots_panel, _messages, _marks, _crosshair_and_radar,
			_menus_and_pointer, _hidden_first_button, _scene_menus, _scene_hud, _panel_menu, _screens, _dialogs, _gamepad, _sounds, _messages_clear,
			_menus_fit, _screens_fit, _audit_kinds, _check, _self_moving_parts, _panel_ids]:
		if not await part.call():
			return
	# Quit on a title screen ends the game: the test ends so.
	var last := ui.title_screen({"title": "Ember Deep", "items": ["Play", "Quit"]})
	await _wait(0.3)
	get_tree().create_timer(10.0).timeout.connect(_fail.bind("Quit on the title screen left the game running"))
	print("SMOKE_PASS ", ID)
	last.choose("quit")


## 1. The look that a game's autoload set before WasdUi was ready is on, and the setting that it read then is the one
## an earlier run saved. The look reaches Godot's own controls even under a CanvasLayer, and the tooltip that Godot
## shows for a control's `tooltip_text`, in its own typefaces, changes by name, and can be taken off, which gives
## Godot's own theme back.
func _looks() -> bool:
	var button := Button.new()
	button.text = "Play"
	button.position = Vector2(40, 200)
	layer.add_child(button)
	var header := Label.new()
	header.text = "Ember Deep"
	header.theme_type_variation = &"HeaderLarge"
	header.position = Vector2(40, 120)
	layer.add_child(header)
	var words := Label.new()
	words.text = "The mountain remembers."
	words.position = Vector2(40, 260)
	layer.add_child(words)
	await _frames(2)
	var early := get_node_or_null(^"/root/WasdSmokeEarly")
	var started: Array = [early.get(&"kit_was_ready"), early.get(&"saved")] if early != null else [null, null]
	started.append_array([ui.look, _family(words.get_theme_font(&"font"))])
	if started.slice(0, 3) != [false, true, "fantasy"] or not (started[3] as String).begins_with(FACES["fantasy"][0]):
		return _fail("an autoload that got ready before WasdUi found it ready %s, read a saved setting as %s, and left the look %s with text in %s" % started)
	ui.look = "clean"
	await _frames(2)
	var looks := ui.names()
	if looks.size() != 6 or ui.look != "clean":
		return _fail("%d looks; the look is %s" % [looks.size(), ui.look])
	var boxes := {}
	var tips := {}
	var shots := {}
	for look: String in looks:
		ui.look = look
		await _frames(2)
		var faces := [_family(words.get_theme_font(&"font")), _family(header.get_theme_font(&"font"))]
		if not (faces[0] as String).begins_with(FACES[look][0]) or not (faces[1] as String).begins_with(FACES[look][1]):
			return _fail("in the %s look a line of text and a header are set in %s, not in %s" % [look, faces, FACES[look]])
		var tip_face := _family(button.get_theme_font(&"font", &"TooltipLabel"))
		if not tip_face.begins_with(FACES[look][0]):
			return _fail("in the %s look a tooltip is set in %s, not in %s" % [look, tip_face, FACES[look][0]])
		boxes[look] = button.get_theme_stylebox(&"normal")
		tips[look] = button.get_theme_stylebox(&"panel", &"TooltipPanel")
		shots[look] = await _picture("look_%s.png" % [look])
	for look: String in looks:
		for other: String in looks:
			if look < other and (boxes[look] == boxes[other] or _changed(shots[look], shots[other], Rect2i(button.get_global_rect())) < 60):
				return _fail("a button looks the same in the %s and the %s look" % [look, other])
			if look < other and tips[look] == tips[other]:
				return _fail("a tooltip has the same plate in the %s and the %s look" % [look, other])
	ui.look = "no such look"
	if ui.look != "clean":
		return _fail("an unknown look left %s" % [ui.look])
	for variation: StringName in [&"AccentButton", &"QuietButton", &"IconButton", &"Display", &"HeaderLarge", &"HeaderMedium", &"HeaderSmall", &"Caption", &"MutedLabel",
			&"Number", &"GoodLabel", &"WarnLabel", &"BadLabel", &"HudLabel", &"HudNumber", &"HudPanel", &"WellPanel", &"CardPanel"]:
		if ThemeDB.get_default_theme().get_type_variation_base(variation) == &"":
			return _fail("the look has no %s" % [variation])
	ui.look = ""
	await _frames(2)
	if not ThemeDB.get_default_theme().has_stylebox(&"normal", &"Button"):
		return _fail("with no look Godot's own theme is not back: it has no frame for a button")
	if button.get_theme_stylebox(&"normal") == boxes["clean"] or _family(button.get_theme_font(&"font")).begins_with("Manrope"):
		return _fail("with no look a button still has the clean look's box or typeface")
	if button.get_theme_stylebox(&"panel", &"TooltipPanel") == tips["clean"] or _family(button.get_theme_font(&"font", &"TooltipLabel")).begins_with("Manrope"):
		return _fail("with no look a tooltip still has the clean look's plate or typeface")
	ui.look = "clean"
	for part: Node in [button, header, words]:
		part.queue_free()
	await _frames(2)
	return true


## 2. An accent of the game's own, and a scale. A resize that keeps the scale builds nothing again. Buttons that
## `button()` made keep the words, the variation, and the icon that the game gave them through builds of the look, and
## the words that WasdUi gave them take each look's case. A menu that stands while the accent changes stays as large
## as what it holds.
func _accent_and_scale() -> bool:
	var button := Button.new()
	button.text = "Play"
	button.theme_type_variation = &"AccentButton"
	button.position = Vector2(40, 200)
	layer.add_child(button)
	ui.accent = Color(0.1, 0.8, 0.3)
	await _frames(3)
	var shot := await _picture("accent.png")
	var green := 0
	var rect := Rect2i(button.get_global_rect())
	for y: int in range(rect.position.y, rect.end.y):
		for x: int in range(rect.position.x, rect.end.x):
			var pixel := shot.get_pixel(x, y)
			if pixel.g > pixel.r + 0.25 and pixel.g > pixel.b + 0.25:
				green += 1
	if green * 3 < rect.get_area() or ui.values()["accent"] != Color(0.1, 0.8, 0.3) or ui.color("accent") != Color(0.1, 0.8, 0.3):
		return _fail("with a green accent %d of the accent button's %d pixels are green; the accent is %s" % [green, rect.get_area(), ui.color("accent")])
	ui.accent = null
	ui.scale_by = 1.0
	var plain_size := button.get_theme_font_size(&"font_size")
	ui.scale_by = 2.0
	if button.get_theme_font_size(&"font_size") != plain_size * 2 or not is_equal_approx(ui.get_ui_scale(), 2.0) or ui.size_of("body") != plain_size * 2:
		return _fail("at a scale of 2 the text is %d, at 1 it was %d" % [button.get_theme_font_size(&"font_size"), plain_size])
	ui.scale_by = 1.0
	var rebuilt := [0]
	var count_builds := func() -> void: rebuilt[0] += 1
	ui.look_changed.connect(count_builds)
	var kept := button.get_theme_stylebox(&"normal")
	get_tree().root.size_changed.emit()
	ui.look = "clean"
	ui.look_changed.disconnect(count_builds)
	if rebuilt[0] != 0 or button.get_theme_stylebox(&"normal") != kept:
		return _fail("a resize that kept the scale, and the look set to the one on, built the look %d times" % [rebuilt[0]])
	button.queue_free()
	var play := ui.button("Play", "play", "accent")
	var back := ui.button("Back")
	var map := ui.button("Map", "map")
	var own_icon := ImageTexture.create_from_image(Image.create_empty(8, 8, false, Image.FORMAT_RGBA8))
	play.text = "Continue"
	play.theme_type_variation = &""
	back.theme_type_variation = &"AccentButton"
	map.icon = own_icon
	ui.look = "scifi"
	var upper := [play.text, play.theme_type_variation, back.text, back.theme_type_variation, map.icon == own_icon]
	ui.look = "clean"
	var lower := [play.text, play.theme_type_variation, back.text, back.theme_type_variation, map.icon == own_icon]
	for made: Button in [play, back, map]:
		made.free()
	if upper != ["Continue", &"", "BACK", &"AccentButton", true] or lower != ["Continue", &"", "Back", &"AccentButton", true]:
		return _fail("buttons that button() made, changed by the game: in the scifi look %s, in the clean look again %s" % [upper, lower])
	var standing := PanelContainer.new()
	standing.position = Vector2(40, 40)
	layer.add_child(standing)
	var rows := VBoxContainer.new()
	standing.add_child(rows)
	for kind: String in ["Label", "CheckBox", "Button", "Button"]:
		var row: Control = ClassDB.instantiate(kind)
		row.set(&"text", kind)
		rows.add_child(row)
	ui.look = "fantasy"
	await _frames(3)
	ui.accent = Color(0.2, 0.8, 0.3)
	await _frames(3)
	var held_size := standing.size
	var least := standing.get_combined_minimum_size()
	ui.accent = null
	ui.look = "clean"
	# From here on the scale is the one WasdUi works out for the window.
	ui.scale_by = 0.0
	standing.queue_free()
	await _frames(2)
	if held_size.x < least.x or held_size.y < least.y:
		return _fail("after an accent change a menu panel is %s, smaller than the %s it holds" % [held_size, least])
	return true


## 3. Keyboard and gamepad focus shows on every kind of control that takes it, in every look.
func _focus_rings() -> bool:
	var settings := PanelContainer.new()
	settings.position = Vector2(16, 16)
	layer.add_child(settings)
	var lines := VBoxContainer.new()
	settings.add_child(lines)
	var plain_button := Button.new()
	plain_button.text = "Apply"
	lines.add_child(plain_button)
	var check := CheckBox.new()
	check.text = "Subtitles"
	lines.add_child(check)
	var toggle := CheckButton.new()
	toggle.text = "Music"
	lines.add_child(toggle)
	var slider := HSlider.new()
	slider.custom_minimum_size = Vector2(200, 0)
	slider.value = 60.0
	lines.add_child(slider)
	var tabs := TabBar.new()
	tabs.add_tab("Video")
	tabs.add_tab("Audio")
	lines.add_child(tabs)
	for look: String in ui.names():
		ui.look = look
		await _frames(2)
		var calm := await _picture("")
		for control: Control in [plain_button, check, toggle, slider, tabs]:
			control.grab_focus()
			await _frames(2)
			var focused := await _picture("focus_%s.png" % [look] if control == check else "")
			var shown := _changed(calm, focused, Rect2i(control.get_global_rect().grow(4.0)))
			control.release_focus()
			if shown < 30:
				return _fail("in the %s look focus on a %s changes %d pixels" % [look, control.get_class(), shown])
	ui.look = "clean"
	settings.queue_free()
	await _frames(2)
	return true


## 4. Icons draw by their names and by the words of games, follow the look, and a name that is not there gives none.
func _icons() -> bool:
	var names := ui.icons()
	var heart := ui.icon("heart", Color.RED, 32)
	var drawn := 0
	if heart != null:
		var image := heart.get_image()
		for y: int in image.get_height():
			for x: int in image.get_width():
				if image.get_pixel(x, y).a > 0.5:
					drawn += 1
	if names.size() < 400 or heart == null or drawn < 40 or Icons.find("health") != "heart" or ui.icon("health", Color.RED, 32) != heart:
		return _fail("%d icons; the heart draws %d pixels; \"health\" finds %s" % [names.size(), drawn, Icons.find("health")])
	for word: String in Icons.ALIASES:
		if not names.has(Icons.ALIASES[word]) or names.has(word):
			return _fail("the word %s leads to %s" % [word, Icons.ALIASES[word]])
	for name: String in ["coins", "sword", "shield", "timer", "flag", "bow-arrow", "flask-round", "gem", "star", "x"]:
		if ui.icon(name) == null:
			return _fail("no icon named %s" % [name])
	var before := heart.get_image()
	ui.look = "pixel"
	var blocks := heart.get_image()
	ui.look = "clean"
	if _changed(before, blocks, Rect2i(Vector2i.ZERO, before.get_size())) < 20 or before.get_size() != blocks.get_size():
		return _fail("an icon handed out before the look changed draws the same in the pixel look")
	if ui.icon("no-such-icon") != null:
		return _fail("an icon that is not there came back as a texture")
	return true


## 5. The parts of a HUD stand in their places, inside the window and clear of one another, and a place given as a
## Corner, as WASD UI 1 took it, is that corner. A part placed again takes the size flags of its new place, but one
## with a flag that the game set keeps its flags.
func _hud_places() -> bool:
	var made: Array[Node] = []
	var health := ui.bar("HP", Color(0.86, 0.2, 0.22))
	health.icon = "heart"
	health.max_value = 120.0
	health.value = 120.0
	made.append(health)
	var coins := ui.stat("coins", 0)
	made.append(coins)
	var time := ui.stat("timer", "02:41", "top")
	made.append(time)
	var hotbar := ui.slots(4)
	hotbar.set_slot(0, "sword")
	hotbar.set_slot(1, "flask-round", 3)
	hotbar.selected = 0
	made.append(hotbar)
	var goals := ui.panel("Objectives", "top_right")
	goals.check("key", "Find the key")
	made.append(goals)
	ui.hints([["WASD", "Move"], ["Space", "Jump"]])
	var score := Label.new()
	score.text = "Score 10"
	ui.place(score, CORNER_BOTTOM_RIGHT)
	made.append(score)
	var stamina := ui.bar("ST", Color(0.2, 0.7, 0.9), CORNER_TOP_LEFT)
	made.append(stamina)
	await _wait(0.4)
	var hud := await _picture("hud.png")
	var whole := Rect2(Vector2.ZERO, get_viewport().get_visible_rect().size)
	var stacks: Dictionary = (ui.get(&"_hud") as Object).get(&"stacks")
	var taken := {}
	for place: String in stacks:
		var stack := stacks[place] as Control
		if stack.get_child_count() > 0 and stack.size.x > 0.0 and stack.size.y > 0.0:
			taken[place] = stack.get_global_rect()
	if taken.keys() != ["top_left", "top", "top_right", "bottom_left", "bottom", "bottom_right"]:
		return _fail("the HUD's parts stand in %s" % [taken.keys()])
	for place: String in taken:
		if not whole.encloses(taken[place]):
			return _fail("the %s of the HUD is %s, outside the window's %s" % [place, taken[place], whole])
		for other: String in taken:
			if place < other and (taken[place] as Rect2).intersects(taken[other]):
				return _fail("the %s of the HUD, %s, lies over its %s, %s" % [place, taken[place], other, taken[other]])
	var corner := score.get_global_rect()
	var problems := _problems()
	if (score.theme_type_variation != &"HudLabel" or score.get_parent() != stacks["bottom_right"] or corner.end.x > whole.end.x or corner.end.y > whole.end.y
			or stamina.get_parent() != stacks["top_left"] or stamina.get_global_rect().position.y <= health.get_global_rect().position.y or not problems.is_empty()):
		return _fail("a label placed by a Corner is a %s at %s; a second bar stands at %s under the first at %s; the check finds %s" % [
			score.theme_type_variation, corner, stamina.get_global_rect(), health.get_global_rect(), problems])
	if _changed(plain, hud, Rect2i(hotbar.get_global_rect())) < 400 or _changed(plain, hud, Rect2i(goals.get_global_rect())) < 400:
		return _fail("the slots or the objectives panel draw next to nothing")
	# Placed again, a part takes the size flags of its new place, but a flag that the game set stays with the others.
	var flags := [[time.size_flags_horizontal, time.size_flags_vertical]]
	for place: String in ["top_left", "bottom_right"]:
		ui.place(time, place)
		flags.append([time.size_flags_horizontal, time.size_flags_vertical])
	time.size_flags_vertical = Control.SIZE_EXPAND_FILL
	ui.place(time, "top")
	flags.append([time.size_flags_horizontal, time.size_flags_vertical])
	if flags != [[Control.SIZE_FILL, Control.SIZE_SHRINK_BEGIN], [Control.SIZE_SHRINK_BEGIN, Control.SIZE_FILL], [Control.SIZE_SHRINK_END, Control.SIZE_FILL],
			[Control.SIZE_SHRINK_END, Control.SIZE_EXPAND_FILL]]:
		return _fail("a chip placed at the top, at the top left, at the bottom right, and at the top with a flag of the game's own has the size flags %s" % [flags])
	for part: Node in made:
		part.queue_free()
	ui.hints([])
	await _frames(3)
	return true


## 6. A bar: it shows in its place in its color, glides to a new value, tells when it is empty, and keeps its value
## within its most. Bars that stack in one place begin at one line, after the longest of their words, and a bar left
## alone begins after its own. A low bar's fill pulses lighter and never white, also where the bar is lower than the
## picture of its look's frame, as in the fantasy and the pixel look, and a flat box stands in for the picture. Bars 1,
## 2, 4, and 8 pixels high show their fill in every look, also where it stands inside the bar by more than that.
func _bar() -> bool:
	var health := ui.bar("HP", Color(1.0, 0.0, 0.0))
	health.numbers = true
	await _wait(0.3)
	var with_bar := await _picture("bar.png")
	var rect := Rect2i(health.get_global_rect())
	var red := _red(with_bar, rect)
	var emptied := [false]
	health.emptied.connect(func() -> void: emptied[0] = true)
	health.value = 40.0
	# What was lost stays in view for a moment and then follows.
	await _wait(1.7)
	var red_after := _red(await _picture("bar_hit.png"), rect)
	health.value = 0.0
	if red < 600 or red_after > red * 0.6 or red_after < red * 0.2 or not emptied[0]:
		return _fail("the bar showed %d red pixels full and %d at 40 of 100; emptied %s" % [red, red_after, emptied[0]])
	# The value stays within the most: a lower one takes it down. A value given before a bar is in play is no hit.
	health.max_value = 120.0
	health.value = 120.0
	health.max_value = 50.0
	var waiting := WasdBar.new()
	waiting.value = 30.0
	var flashed := float(waiting.get(&"_flash"))
	waiting.free()
	if not is_equal_approx(health.value, 50.0) or flashed != 0.0:
		return _fail("with its most lowered to 50 a bar holds %f; a bar not yet in play flashed %f" % [health.value, flashed])
	var alone := float(health.get(&"_bar_from"))
	var stamina := ui.bar("Stamina", Color(0.2, 0.7, 0.3))
	await _frames(2)
	var together := [float(health.get(&"_bar_from")), float(stamina.get(&"_bar_from"))]
	var wide := [health.size.x, stamina.size.x]
	stamina.free()
	await _frames(2)
	if alone <= 0.0 or together[0] <= alone or together[0] != together[1] or wide[0] != wide[1] or float(health.get(&"_bar_from")) != alone:
		return _fail("a bar alone begins at %f; under one with a longer word the two begin at %s and are %s wide; alone again it begins at %f" % [
			alone, together, wide, float(health.get(&"_bar_from"))])
	# A bar of the game's own over an enemy, as the guide makes one.
	var life := WasdBar.new()
	life.length = 72.0
	life.height = 8.0
	ui.follow(life, marker, Vector3(0, 0.4, 0))
	await _frames(3)
	var over := camera.unproject_position(marker.position + Vector3(0, 0.4, 0))
	var foot := life.get_global_rect().position + Vector2(life.size.x * 0.5, life.size.y)
	if not life.visible or foot.distance_to(over) > 3.0:
		return _fail("a bar that follows a node stands with its foot at %s, and the node shows at %s" % [foot, over])
	var low := WasdBar.new()
	low.length = 160.0
	low.height = 11.0
	low.color = Color(0.86, 0.2, 0.22)
	low.value = 20.0
	low.position = Vector2(40, 300)
	layer.add_child(low)
	ui.scale_by = 1.0
	# Two pictures apart by more than the moment of each pulse in which the fill shows no light.
	var white := []
	for look: String in ["fantasy", "pixel"]:
		ui.look = look
		await _wait(0.1)
		for _i in 2:
			white.append(_white(await _picture(""), Rect2i(low.get_global_rect())))
			await _wait(0.2)
	low.queue_free()
	if white.max() > 0:
		return _fail("a low bar shows white pixels in its fill in the fantasy and the pixel look: %s" % [white])
	var thin: Array[WasdBar] = []
	for high: float in [1.0, 2.0, 4.0, 8.0]:
		var made := WasdBar.new()
		made.length = 60.0
		made.height = high
		made.color = Color(0.95, 0.2, 0.85)
		made.position = Vector2(40.0 + 80.0 * thin.size(), 330.0)
		layer.add_child(made)
		thin.append(made)
	var blank := []
	for look: String in ui.names():
		ui.look = look
		await _wait(0.1)
		var shot := await _picture("")
		for made: WasdBar in thin:
			# The middle of the bar, clear of its track's corners, where the game shows through.
			if _pink(shot, Rect2i(made.get_global_rect().grow_individual(-15.0, 0.0, -15.0, 0.0))) == 0:
				blank.append("%s %d px" % [look, made.height])
	ui.look = "clean"
	ui.scale_by = 0.0
	for made: WasdBar in thin:
		made.queue_free()
	if not blank.is_empty():
		return _fail("bars show no fill: %s" % [blank])
	health.queue_free()
	life.queue_free()
	await _frames(2)
	return true


## 7. A stat chip counts to its value and writes it as it is told, a fraction too; slots are picked with the keys of
## the number row by their places, also where the layout types another key, and by an event with a typed key alone,
## and cool down, and while the game is paused their cooldowns wait and the keys pick nothing; a panel's lines change
## by their ids.
func _chips_slots_panel() -> bool:
	var coins := ui.stat("coins", 0)
	var words := coins.get(&"_value") as Label
	coins.value = 12480
	await _wait(0.1)
	var counting := words.text
	await _wait(1.0)
	var counted := words.text
	coins.format = "x%d"
	coins.value = 3
	await _wait(1.0)
	var formatted := words.text
	coins.format = "%.1f s"
	coins.value = 2.5
	await _wait(1.0)
	var fraction := words.text
	coins.format = ""
	coins.value = "3 / 5"
	await _frames(2)
	if counting == "12,480" or counted != "12,480" or formatted != "x3" or fraction != "2.5 s" or words.text != "3 / 5":
		return _fail("a chip set to 12480 shows %s on its way and %s there, x%%d of 3 shows %s, %%.1f s of 2.5 shows %s, and a String shows %s" % [
			counting, counted, formatted, fraction, words.text])
	var hotbar := ui.slots(4)
	hotbar.set_slot(0, "sword")
	hotbar.set_slot(1, "flask-round", 3)
	hotbar.selected = 0
	var picked := []
	hotbar.picked.connect(func(index: int) -> void: picked.append(index))
	await _frames(2)
	await _tap_key(KEY_2)
	hotbar.cooldown(1, 0.3)
	var cooling := hotbar.is_cooling(1)
	await _wait(0.6)
	if picked != [1] or hotbar.selected != 1 or not cooling or hotbar.is_cooling(1):
		return _fail("the 2 key picked %s and left slot %d in hand; a cooldown runs %s and then %s" % [picked, hotbar.selected, cooling, hotbar.is_cooling(1)])
	# The keys pick by their places, whatever the layout types: the 1 key of a French keyboard types &. An event made in
	# code with a typed key alone picks by that key.
	await _tap_key(KEY_1, KEY_AMPERSAND)
	var by_place := hotbar.selected
	await _tap_key(KEY_NONE, KEY_2)
	if picked != [1, 0, 1] or by_place != 0 or hotbar.selected != 1:
		return _fail("the 1 key of a French keyboard and a 2 typed in code picked %s, leaving slot %d and then %d in hand" % [picked.slice(1), by_place, hotbar.selected])
	hotbar.cooldown(0, 0.3)
	get_tree().paused = true
	await _wait(0.6)
	await _tap_key(KEY_1)
	var paused := [hotbar.is_cooling(0), picked, hotbar.selected]
	get_tree().paused = false
	await _wait(0.6)
	if paused != [true, [1, 0, 1], 1] or hotbar.is_cooling(0):
		return _fail("while the game was paused a cooldown ran on %s and the 1 key picked %s, leaving slot %d in hand; after it the cooldown runs %s" % [
			paused[0], paused[1], paused[2], hotbar.is_cooling(0)])
	var goals := ui.panel("Objectives", "top_right")
	goals.check("key", "Find the key")
	goals.row("gems", "Gems", "2 / 5", "gem")
	await _frames(2)
	var column := goals.get(&"_column") as Node
	var lines := column.get_child_count()
	goals.check("key", "Find the key", true)
	goals.row("gems", "Gems", "3 / 5", "gem")
	await _frames(2)
	var same := column.get_child_count()
	goals.remove("gems")
	await _frames(2)
	if lines != same or column.get_child_count() != lines - 1 or not goals.compact:
		return _fail("a panel of %d lines has %d after two of them changed by their ids and %d after one was removed" % [lines, same, column.get_child_count()])
	for part: Node in [coins, hotbar, goals]:
		part.queue_free()
	await _frames(2)
	return true


## 8. Toasts come and go, four at the most, also over the panels of a theme of the game's own: one drawn from a
## texture stays as it is, and over one that draws nothing the line reads over the game. The feed, the banner, the
## key hints, and the prompt show and leave; key hints set again for another place move there, and six stand on lines
## under one another, beside a hotbar that keeps the middle; the prompt's key is dark on a light cap and light on a
## dark one.
func _messages() -> bool:
	var toasts: Node = ui.get(&"_toasts")
	# These stay a second: a slow renderer takes the picture below some frames after its wait ends.
	for index: int in 6:
		ui.toast("Message %d" % [index], {"seconds": 1.0, "icon": "flag"})
	if toasts.get_child_count() != 4:
		return _fail("six toasts left %d on screen" % [toasts.get_child_count()])
	await _wait(0.3)
	var with_toasts := await _picture("toasts.png")
	if _changed(plain, with_toasts, Rect2i(Rect2(160, 0, 320, 180))) < 1500:
		return _fail("four toasts change next to nothing under the top of the screen")
	await _wait(1.4)
	if toasts.get_child_count() != 0:
		return _fail("%d toasts stayed" % [toasts.get_child_count()])
	var own := ThemeDB.get_project_theme()
	if own == null:
		return _fail("the project has no theme of its own")
	own.set_stylebox(&"panel", &"PanelContainer", StyleBoxTexture.new())
	ui.toast("Framed", {"seconds": 0.2})
	var framed := toasts.get_child_count() == 1 and (toasts.get_child(0).get_child(0) as Control).get_theme_stylebox(&"panel") is StyleBoxTexture
	own.set_stylebox(&"panel", &"PanelContainer", StyleBoxEmpty.new())
	ui.toast("Bare", {"seconds": 0.2})
	var bare_words := toasts.get_child(toasts.get_child_count() - 1).find_children("*", "Label", true, false)
	var bare := toasts.get_child_count() == 2 and bare_words.size() == 1 and (bare_words[0] as Label).theme_type_variation == &"HudLabel"
	own.clear_stylebox(&"panel", &"PanelContainer")
	if not framed or not bare:
		return _fail("over a theme of the game's own %d toasts show; the framed one kept its panel %s, the bare one reads %s" % [toasts.get_child_count(), framed, bare])
	await _wait(1.0)
	if toasts.get_child_count() != 0:
		return _fail("%d toasts over the game's own panels stayed" % [toasts.get_child_count()])

	for index: int in 8:
		ui.feed("+%d arrows" % [index], {"icon": "bow-arrow", "seconds": 0.2})
	var feed: Node = ui.get(&"_feed")
	if feed == null or feed.get_child_count() != 6 or feed.get_parent() != ((ui.get(&"_hud") as Object).get(&"stacks") as Dictionary)["bottom_left"]:
		return _fail("eight lines of the feed left %s at the bottom left" % [feed.get_child_count() if feed != null else -1])
	# A line stands on a plate, with a picture of the game's own.
	var cheese := ImageTexture.create_from_image(Image.create(8, 8, false, Image.FORMAT_RGBA8))
	ui.feed("+1 Cheese", {"icon": cheese, "seconds": 0.2})
	var newest := feed.get_child(feed.get_child_count() - 1)
	var pictures := newest.find_children("*", "TextureRect", true, false)
	if not newest is PanelContainer or pictures.size() != 1 or (pictures[0] as TextureRect).texture != cheese:
		return _fail("a line of the feed with a picture of the game's own is a %s with %d pictures" % [newest.get_class(), pictures.size()])
	ui.banner("Wave 3", "12 enemies", {"seconds": 1.0, "icon": "swords"})
	var banners: Node = ui.get(&"_banners")
	await _wait(0.35)
	var with_banner := await _picture("banner.png")
	if banners.get_child_count() != 1 or _changed(plain, with_banner, Rect2i(Rect2(120, 40, 400, 120))) < 1500:
		return _fail("a banner changes next to nothing across the screen")
	await _wait(1.5)
	if banners.get_child_count() != 0 or feed.get_child_count() != 0:
		return _fail("%d banners and %d lines of the feed stayed" % [banners.get_child_count(), feed.get_child_count()])

	ui.hints([["WASD", "Move"], ["Space", "Jump"]])
	var hints: Node = ui.get(&"_hints")
	var two := hints.get_child_count()
	ui.hints([["E", "Use"]])
	var one := (ui.get(&"_hints") as Node).get_child_count()
	# Set again with another place, they move there and begin at its edge.
	ui.hints([["E", "Use"]], "bottom_right")
	var moved := [ui.get(&"_hints") == hints, hints.get_parent() == ((ui.get(&"_hud") as Object).get(&"stacks") as Dictionary)["bottom_right"],
			(hints as HFlowContainer).alignment, (hints as Control).size_flags_horizontal]
	ui.hints([])
	await _frames(2)
	if two != 2 or one != 1 or ui.get(&"_hints") != null or is_instance_valid(hints):
		return _fail("two key hints are %d, replaced by one they are %d, and taken away they stay %s" % [two, one, is_instance_valid(hints)])
	if moved != [true, true, FlowContainer.ALIGNMENT_END, Control.SIZE_SHRINK_END]:
		return _fail("key hints set again for the bottom right: the same %s, there %s, aligned %s, with the size flags %s" % moved)
	# More hints than fit a third of the window's width stand on lines under one another, within that width, and what
	# stands in the middle of the bottom stays in the middle.
	ui.hints([["WASD", "Move"], ["Space", "Jump"], ["E", "Use"], ["Q", "Swap"], ["R", "Reload"], ["Esc", "Pause"]])
	var hotbar := ui.slots(3)
	await _frames(4)
	var block := ui.get(&"_hints") as Control
	var tops := {}
	for hint: Control in block.get_children():
		tops[roundi(hint.get_global_rect().position.y)] = true
	var across := get_viewport().get_visible_rect().size.x
	var block_rect := block.get_global_rect()
	var bar_middle := hotbar.get_global_rect().get_center().x
	var hint_problems := _problems()
	ui.hints([])
	hotbar.queue_free()
	await _frames(2)
	if tops.size() < 2 or block_rect.size.x > across * 0.32 + 1.0 or block_rect.position.x < 0.0 or absf(bar_middle - across * 0.5) > 1.0 or not hint_problems.is_empty():
		return _fail("six key hints stand on %d lines, %.0f of %.0f pixels wide, with the hotbar's middle at %.0f, and the check finds %s" % [tops.size(), block_rect.size.x, across, bar_middle, hint_problems])

	# The prompt shows a key and a word, a picture of a key in place of its letter, and leaves.
	var prompt: Control = ui.get(&"_prompt")
	ui.prompt("E", "Open")
	await _wait(0.3)
	var where := prompt.get_global_rect().get_center()
	if (not prompt.visible or prompt.modulate.a < 0.9 or (ui.get(&"_prompt_key") as Label).text != "E" or (ui.get(&"_prompt_text") as Label).text != "Open"
			or absf(where.x - 320.0) > 2.0 or where.y < 240.0):
		return _fail("the prompt is visible %s at %f, in the middle at %s" % [prompt.visible, prompt.modulate.a, where])
	# The key's letter is dark on a light cap and light on a dark one, as on the scifi look's cap in a dark accent.
	var cap := ui.get(&"_prompt_key") as Label
	ui.look = "scifi"
	var on_light := cap.get_theme_color(&"font_color")
	ui.accent = Color(0.35, 0.1, 0.55)
	var on_dark := cap.get_theme_color(&"font_color")
	ui.accent = null
	ui.look = "clean"
	if on_light.get_luminance() > 0.3 or on_dark.get_luminance() < 0.7:
		return _fail("a key cap's letter is %s on the scifi look's cap and %s on the cap in a dark accent" % [on_light, on_dark])
	var gradient := GradientTexture2D.new()
	gradient.width = 32
	gradient.height = 32
	ui.prompt(gradient, "Jump")
	var prompt_icon := ui.get(&"_prompt_icon") as TextureRect
	if not prompt_icon.visible or prompt_icon.texture != gradient or (ui.get(&"_prompt_key") as Label).visible or (ui.get(&"_prompt_text") as Label).text != "Jump":
		return _fail("the prompt did not take a picture for its key")
	ui.prompt("F", "Use")
	if prompt_icon.visible or not (ui.get(&"_prompt_key") as Label).visible:
		return _fail("the prompt kept the picture when given a letter")
	ui.prompt()
	await _wait(0.3)
	if prompt.visible:
		return _fail("the prompt stayed")
	return true


## 9. Numbers rise from places before the camera, in 3D and in 2D, and not from behind it; a control follows a node
## and goes when the node does; the hurt flash reddens the screen's edges and dies away; fades cover the screen and
## uncover it.
func _marks() -> bool:
	var pops: Node = ui.get(&"_pops")
	ui.pop("-25", Vector3(0, 1, 0), Color.YELLOW)
	ui.pop("+5", Vector2(100, 100))
	ui.pop("behind", Vector3(0, 1, 20))
	ui.pop("node", marker)
	if pops.get_child_count() != 3:
		return _fail("four pops, one behind the camera, made %d numbers" % [pops.get_child_count()])
	var first := pops.get_child(0) as Label
	var where := camera.unproject_position(Vector3(0, 1, 0))
	if (first.position + first.size * 0.5).distance_to(where) > 40.0:
		return _fail("a number for %s stands at %s" % [where, first.position + first.size * 0.5])
	await _wait(1.2)
	if pops.get_child_count() != 0:
		return _fail("%d numbers stayed" % [pops.get_child_count()])

	var walker := Node3D.new()
	walker.position = Vector3(-1, 1, 0)
	add_child(walker)
	var name_plate := Label.new()
	name_plate.text = "Mira"
	ui.follow(name_plate, walker, Vector3(0, 0.5, 0))
	await _frames(3)
	var at := camera.unproject_position(walker.position + Vector3(0, 0.5, 0))
	var foot := name_plate.get_global_rect().position + Vector2(name_plate.size.x * 0.5, name_plate.size.y)
	var plate_kind := name_plate.theme_type_variation
	walker.position = Vector3(-1, 1, 20)
	await _frames(3)
	var behind := name_plate.visible
	walker.queue_free()
	await _frames(3)
	if plate_kind != &"HudLabel" or foot.distance_to(at) > 3.0 or behind or is_instance_valid(name_plate):
		return _fail("a name that follows a node stands at %s for %s, shows %s behind the camera, and stays %s after its node" % [foot, at, behind, is_instance_valid(name_plate)])

	var calm := await _picture("calm.png")
	# The flash fades from its first frame on, so the picture is of the frame after the call.
	ui.hurt(1.0)
	var hurt := await _picture("hurt.png")
	var corner := Vector2i(20, hurt.get_height() - 20)
	var middle := hurt.get_size() / 2
	if hurt.get_pixelv(corner).r < calm.get_pixelv(corner).r + 0.25 or absf(hurt.get_pixelv(middle).r - calm.get_pixelv(middle).r) > 0.08:
		return _fail("hurt: the corner went from %s to %s, the middle from %s to %s" % [calm.get_pixelv(corner), hurt.get_pixelv(corner), calm.get_pixelv(middle), hurt.get_pixelv(middle)])
	await _wait(1.3)
	if (ui.get(&"_hurt") as Control).visible:
		return _fail("the hurt flash stayed")

	await ui.fade(Color.BLACK, 0.1).finished
	var covered := await _picture("covered.png")
	if covered.get_pixelv(middle).get_luminance() > 0.02:
		return _fail("a fade to black left %s in the middle" % [covered.get_pixelv(middle)])
	await ui.clear(0.1).finished
	await _frames(1)
	var shown := await _picture("uncovered.png")
	if shown.get_pixelv(middle).g < 0.15:
		return _fail("after clear() the middle shows %s" % [shown.get_pixelv(middle)])
	return true


## 10. The crosshair stands in the middle of the screen wherever it is placed and whatever else stands in the middle;
## the radar draws, and follows a center
## that turns only its model and looks through a camera rig, as a WasdCharacter3D does.
func _crosshair_and_radar() -> bool:
	var middle := get_viewport().get_visible_rect().size * 0.5
	var crosshair := ui.crosshair()
	crosshair.spread = 4.0
	crosshair.hit(true)
	var placed := WasdCrosshair.new()
	ui.place(placed, CORNER_TOP_LEFT)
	var aim := Label.new()
	aim.text = "Hold to aim"
	ui.place(aim, "center")
	var radar := WasdRadar.new()
	radar.center = camera
	ui.place(radar, CORNER_TOP_RIGHT)
	radar.track(marker, Color.RED, true)
	await _wait(0.3)
	var hud := await _picture("crosshair.png")
	var radar_middle := Vector2i(radar.get_global_rect().get_center())
	if (crosshair.get_global_rect().get_center().distance_to(middle) > 1.5 or placed.get_global_rect().get_center().distance_to(middle) > 1.5
			or _changed(plain, hud, Rect2i(Rect2(middle - Vector2(24, 24), Vector2(48, 48)))) < 12 or hud.get_pixelv(radar_middle).is_equal_approx(plain.get_pixelv(radar_middle))):
		return _fail("the crosshair's middle is %s, a crosshair placed in a corner's is %s, and the screen's is %s; the radar's middle shows %s" % [
			crosshair.get_global_rect().get_center(), placed.get_global_rect().get_center(), middle, hud.get_pixelv(radar_middle)])
	for part: Node in [placed, crosshair, aim]:
		part.queue_free()
	radar.untrack(marker)
	# The radar turns with a center that turns only its model, as a WasdCharacter3D does, and with its camera rig: a
	# goal to the east shows ahead, at the top, while the model faces east, and at the left once the rig looks south.
	var walker := GDScript.new()
	walker.source_code = "extends Node3D\nvar model: Node3D\nvar model_turn := 180.0\nvar camera_rig: Node3D\n"
	walker.reload()
	var hero: Node3D = walker.new()
	var body := Node3D.new()
	hero.add_child(body)
	hero.set(&"model", body)
	add_child(hero)
	# A model that faces -Z, turned by `model_turn` on top of facing east.
	body.rotation.y = PI * 1.5
	var goal := Node3D.new()
	goal.position = Vector3(20, 0, 0)
	add_child(goal)
	radar.center = hero
	radar.track(goal, Color(1, 0, 1), true)
	await _frames(2)
	var ahead := await _picture("radar_ahead.png")
	var rig := Node3D.new()
	add_child(rig)
	rig.rotation.y = PI
	hero.set(&"camera_rig", rig)
	await _frames(2)
	var aside := await _picture("radar_aside.png")
	var disc := radar.get_global_rect()
	var halfway := (minf(disc.size.x, disc.size.y) * 0.5 - 2.0 - 4.0 * ui.get_ui_scale()) * 0.5
	var top := ahead.get_pixelv(Vector2i(disc.get_center() + Vector2(0, -halfway)))
	var left := aside.get_pixelv(Vector2i(disc.get_center() + Vector2(-halfway, 0)))
	if top.r < 0.8 or top.g > 0.3 or top.b < 0.8 or left.r < 0.8 or left.g > 0.3 or left.b < 0.8:
		return _fail("a goal east of a center whose model faces east shows %s at the radar's top; with its camera rig looking south, %s at its left" % [top, left])
	# The call that makes a radar puts it in a place as well.
	var made := ui.radar(hero, "bottom_right")
	await _frames(2)
	var stacks: Dictionary = (ui.get(&"_hud") as Object).get(&"stacks")
	if made.center != hero or made.get_parent() != stacks["bottom_right"]:
		return _fail("radar() made a radar round %s in %s" % [made.center, made.get_parent()])
	for part: Node in [radar, made, hero, goal, rig]:
		part.queue_free()
	await _frames(2)
	return true


## 11. A menu opens in the middle over a dimmed game, takes the focus, and shows the mouse pointer that the game
## captured. A menu opened from it takes the focus unless the game gives it to one of its controls, and gives it back
## to its button when it closes unless the game gives it elsewhere; the last one closed gives the focus and the
## captured pointer back to the game. Menus that the game frees give them back so too: the focus to the button of the
## menu beneath that had it, and then the focus and the captured pointer to the game. A menu that gives way to another
## in one go leaves the pointer shown, and a scene changed to after the last close, as a title screen, keeps the pointer
## as it is.
func _menus_and_pointer() -> bool:
	var middle := Vector2i(get_viewport().get_visible_rect().size * 0.5)
	var corner := Vector2i(20, middle.y * 2 - 20)
	var playing := Button.new()
	playing.text = "Map"
	playing.position = Vector2(500, 20)
	layer.add_child(playing)
	playing.grab_focus()
	Input.mouse_mode = Input.MOUSE_MODE_CAPTURED
	var menu := PanelContainer.new()
	var choices := VBoxContainer.new()
	menu.add_child(choices)
	var start := Button.new()
	start.text = "Resume"
	choices.add_child(start)
	var options := Button.new()
	options.text = "Options"
	choices.add_child(options)
	ui.open(menu)
	await _wait(0.4)
	var dimmed := await _picture("menu.png")
	var menu_middle := menu.get_global_rect().get_center()
	if (dimmed.get_pixelv(corner).g > plain.get_pixelv(corner).g * 0.7 or menu_middle.distance_to(Vector2(middle)) > 20.0
			or get_viewport().gui_get_focus_owner() != start or Input.mouse_mode != Input.MOUSE_MODE_VISIBLE or _menus() != [menu]):
		return _fail("menu: the corner shows %s (before %s), the menu's middle is %s, focus is on %s, the mouse mode is %d" % [dimmed.get_pixelv(corner), plain.get_pixelv(corner), menu_middle, get_viewport().gui_get_focus_owner(), Input.mouse_mode])
	options.grab_focus()
	var more := PanelContainer.new()
	var audio := VBoxContainer.new()
	more.add_child(audio)
	var back := Button.new()
	back.text = "Back"
	audio.add_child(back)
	var volume := HSlider.new()
	volume.custom_minimum_size = Vector2(120, 0)
	audio.add_child(volume)
	ui.open(more)
	volume.grab_focus()
	await _frames(2)
	var chosen := get_viewport().gui_get_focus_owner()
	ui.close(more, true)
	await _frames(2)
	var given_back := get_viewport().gui_get_focus_owner()
	ui.open(more)
	await _frames(2)
	var in_more := get_viewport().gui_get_focus_owner()
	ui.close(more)
	start.grab_focus()
	await _frames(2)
	if (chosen != volume or given_back != options or in_more != back or get_viewport().gui_get_focus_owner() != start
			or Input.mouse_mode != Input.MOUSE_MODE_VISIBLE):
		return _fail("a second menu: the focus is on %s after the game chose its slider, on %s when it closed, on %s when it opened again, and on %s after the game chose Resume as it closed; the mouse mode is %d" % [chosen, given_back, in_more, get_viewport().gui_get_focus_owner(), Input.mouse_mode])
	ui.close(menu)
	await _wait(0.1)
	if is_instance_valid(menu) or (ui.get(&"_stage") as Control).visible:
		return _fail("the closed menu or its dim stayed")
	if get_viewport().gui_get_focus_owner() != playing or Input.mouse_mode != Input.MOUSE_MODE_CAPTURED:
		return _fail("after the last menu the focus is on %s and the mouse mode is %d" % [get_viewport().gui_get_focus_owner(), Input.mouse_mode])
	# Menus that the game frees in place of `close()`, as a pause menu that its Resume button frees.
	var paused := PanelContainer.new()
	var paused_rows := VBoxContainer.new()
	paused.add_child(paused_rows)
	for words: String in ["Resume", "Bag"]:
		var made := Button.new()
		made.text = words
		paused_rows.add_child(made)
	ui.open(paused)
	await _frames(2)
	(paused_rows.get_child(1) as Button).grab_focus()
	var bag := PanelContainer.new()
	var drop := Button.new()
	drop.text = "Drop"
	bag.add_child(drop)
	ui.open(bag)
	await _frames(2)
	var in_bag := _focused()
	bag.queue_free()
	await _frames(3)
	var bag_freed := _focused()
	paused.queue_free()
	await _frames(3)
	var all_freed := [_focused(), Input.mouse_mode, _menus().size()]
	if in_bag != "Drop" or bag_freed != "Bag" or all_freed != ["Map", Input.MOUSE_MODE_CAPTURED, 0]:
		return _fail("menus that the game freed: the focus is on %s in the upper one, on %s once the game freed it, and on %s with the mouse mode %d and %d menus open once it freed the last" % [
			in_bag, bag_freed, all_freed[0], all_freed[1], all_freed[2]])
	var pause := PanelContainer.new()
	pause.add_child(Button.new())
	ui.open(pause)
	await _frames(2)
	ui.close(pause)
	var closing := Input.mouse_mode
	var sound := PanelContainer.new()
	sound.add_child(Button.new())
	ui.open(sound)
	var between := Input.mouse_mode
	await _frames(2)
	var after := Input.mouse_mode
	ui.close(sound)
	await _frames(2)
	var resumed := Input.mouse_mode
	var last := PanelContainer.new()
	last.add_child(Button.new())
	ui.open(last)
	await _frames(2)
	var title := Node.new()
	get_tree().root.add_child(title)
	var here := get_tree().current_scene
	ui.close(last)
	get_tree().current_scene = title
	await _frames(2)
	var on_title := Input.mouse_mode
	get_tree().current_scene = here
	title.queue_free()
	Input.mouse_mode = Input.MOUSE_MODE_VISIBLE
	playing.queue_free()
	if (closing != Input.MOUSE_MODE_VISIBLE or between != Input.MOUSE_MODE_VISIBLE or after != Input.MOUSE_MODE_VISIBLE
			or resumed != Input.MOUSE_MODE_CAPTURED or on_title != Input.MOUSE_MODE_VISIBLE):
		return _fail("mouse modes: %d as one menu closed, %d as another opened in its place, %d after, %d once both closed, and %d on a scene changed to after the last close" % [closing, between, after, resumed, on_title])
	return true


## 12. A menu whose first button is hidden, as a Continue with no save to continue, gives the focus to its first
## button that shows, and ui_down moves it on; a menu closed over it gives the focus to that button again when no
## control had the focus as it opened, and when the button that had it is hidden by then. A menu that begins with a
## text, a link, and a menu button, which take the focus only for a screen reader, and a button that lets the focus go
## as it gets it, gives the focus to the first button after them, also when a menu over it closes.
func _hidden_first_button() -> bool:
	var title_menu := PanelContainer.new()
	var title_rows := VBoxContainer.new()
	title_menu.add_child(title_rows)
	var continue_button := Button.new()
	continue_button.text = "Continue"
	continue_button.visible = false
	title_rows.add_child(continue_button)
	var new_game := Button.new()
	new_game.text = "New game"
	title_rows.add_child(new_game)
	var quit_button := Button.new()
	quit_button.text = "Quit"
	title_rows.add_child(quit_button)
	ui.open(title_menu)
	await _frames(2)
	var first_shown := _focused()
	await _tap(&"ui_down")
	var moved_on := _focused()
	get_viewport().gui_release_focus()
	var over := PanelContainer.new()
	var over_button := Button.new()
	over_button.text = "Over"
	over.add_child(over_button)
	ui.open(over)
	await _frames(2)
	ui.close(over)
	await _frames(2)
	var beneath := _focused()
	# The button that had the focus before a menu over it opened is hidden when that menu closes.
	quit_button.grab_focus()
	var over_again := PanelContainer.new()
	over_again.add_child(Button.new())
	ui.open(over_again)
	await _frames(2)
	quit_button.hide()
	ui.close(over_again)
	await _frames(2)
	var instead_of_hidden := _focused()
	ui.close(title_menu)
	await _frames(2)
	if [first_shown, moved_on, beneath, instead_of_hidden] != ["New game", "Quit", "New game", "New game"]:
		return _fail("a menu whose first button is hidden gave the focus to %s, ui_down to %s, a menu closed over it to %s, and one closed after the button that had the focus was hidden to %s" % [first_shown, moved_on, beneath, instead_of_hidden])
	# Godot gives a text, a link, and a menu button the focus only while a screen reader runs.
	var shop := PanelContainer.new()
	var shop_rows := VBoxContainer.new()
	shop.add_child(shop_rows)
	var blurb := RichTextLabel.new()
	blurb.text = "A sword for 10 coins."
	blurb.fit_content = true
	blurb.custom_minimum_size = Vector2(240, 0)
	shop_rows.add_child(blurb)
	var link := LinkButton.new()
	link.text = "Read more"
	shop_rows.add_child(link)
	var sort := MenuButton.new()
	sort.text = "Sort"
	shop_rows.add_child(sort)
	var shy := Button.new()
	shy.text = "Shy"
	shy.focus_entered.connect(shy.release_focus)
	shop_rows.add_child(shy)
	var buy := Button.new()
	buy.text = "Buy"
	shop_rows.add_child(buy)
	var wanted: Control = blurb if get_tree().is_accessibility_enabled() else buy
	ui.open(shop)
	await _frames(2)
	var first_given := get_viewport().gui_get_focus_owner()
	get_viewport().gui_release_focus()
	var note := PanelContainer.new()
	note.add_child(Button.new())
	ui.open(note)
	await _frames(2)
	ui.close(note)
	await _frames(2)
	var again_given := get_viewport().gui_get_focus_owner()
	var given := [first_given == wanted, again_given == wanted]
	var named := [str(first_given), str(again_given), str(wanted)]
	ui.close(shop)
	await _frames(2)
	if given != [true, true]:
		return _fail("a menu that begins with a text, a link, a menu button, and a button that lets the focus go gave the focus to %s, and a menu closed over it to %s, not to %s" % named)
	return true


## 13. A menu of a scene, hidden there until it opens, shows while it is open; closed to be kept, it goes back to its
## place, hidden, laid out as it was, on the Center preset, as a menu on the Full Rect preset does too, and the
## scene's `%` names reach it again. When its scene leaves the tree, as on a change of scene, the menu goes back into
## it, a menu made in code over it is freed, the dim goes, and the pointer that the menus showed stays shown for the
## next scene.
func _scene_menus() -> bool:
	var level := Node.new()
	var first_child := Node.new()
	level.add_child(first_child)
	var pause_menu := PanelContainer.new()
	pause_menu.name = "PauseMenu"
	pause_menu.visible = false
	pause_menu.set_anchors_preset(Control.PRESET_CENTER)
	for side: Side in [SIDE_LEFT, SIDE_TOP, SIDE_RIGHT, SIDE_BOTTOM]:
		pause_menu.set_offset(side, [-100.0, -60.0, 100.0, 60.0][side])
	level.add_child(pause_menu)
	var pause_rows := VBoxContainer.new()
	pause_menu.add_child(pause_rows)
	var resume := Button.new()
	resume.name = "Resume"
	resume.text = "Resume"
	pause_rows.add_child(resume)
	level.add_child(Node.new())
	var full_menu := Control.new()
	full_menu.visible = false
	full_menu.set_anchors_preset(Control.PRESET_FULL_RECT)
	var full_box := PanelContainer.new()
	full_box.set_anchors_preset(Control.PRESET_CENTER)
	full_box.add_child(Button.new())
	full_menu.add_child(full_box)
	level.add_child(full_menu)
	for part: Node in [first_child, pause_menu, pause_rows, resume]:
		part.owner = level
	resume.unique_name_in_owner = true
	get_tree().root.add_child(level)
	var smoke_scene := get_tree().current_scene
	get_tree().current_scene = level
	var stage: Control = ui.get(&"_stage")
	var layout_of := func(control: Control) -> String:
		return "anchors %s offsets %s rect %s" % [[control.anchor_left, control.anchor_top, control.anchor_right, control.anchor_bottom], [control.offset_left, control.offset_top, control.offset_right, control.offset_bottom], control.get_rect()]
	await _frames(1)
	var laid_out := [layout_of.call(pause_menu), layout_of.call(full_menu)]
	ui.open(pause_menu)
	await _frames(2)
	var while_open := [pause_menu.is_visible_in_tree(), get_viewport().gui_get_focus_owner() == resume]
	ui.close(pause_menu, true)
	await _frames(2)
	var returned := [pause_menu.get_parent() == level, pause_menu.get_index(), pause_menu.visible, level.get_node_or_null("%Resume") == resume, stage.visible]
	ui.open(full_menu)
	await _frames(2)
	ui.close(full_menu, true)
	await _frames(2)
	var laid_out_again := [layout_of.call(pause_menu), layout_of.call(full_menu)]
	if laid_out_again != laid_out:
		get_tree().current_scene = smoke_scene
		level.free()
		return _fail("menus of a scene kept and closed are laid out as %s, not as before, %s" % [laid_out_again, laid_out])
	Input.mouse_mode = Input.MOUSE_MODE_CAPTURED
	ui.open(pause_menu)
	var options_menu := PanelContainer.new()
	options_menu.add_child(Button.new())
	ui.open(options_menu)
	await _frames(2)
	get_tree().root.remove_child(level)
	await _frames(2)
	var scene_left := [pause_menu.get_parent() == level, pause_menu.visible, is_instance_valid(options_menu), _menus().size(), stage.visible, Input.mouse_mode]
	get_tree().current_scene = smoke_scene
	level.free()
	Input.mouse_mode = Input.MOUSE_MODE_VISIBLE
	if while_open != [true, true] or returned != [true, 1, false, true, false] or scene_left != [true, false, false, 0, false, Input.MOUSE_MODE_VISIBLE]:
		return _fail("a menu of a scene: while open %s, kept and closed %s, after its scene left %s" % [while_open, returned, scene_left])
	return true


## 14. The HUD goes with its scene. Loaded again, as the test's scene was before anything else, the scene found none of
## the HUD it had built before, but what a game's autoload placed as the game started and the key hints that it set,
## which a build of the look while the scene stood left the autoload's, and the part that the scene before placed in the
## frame that loaded it, which went with the scene that came in. When a scene leaves the tree, what it placed is out of
## its places at once, with a label in a row of its own, its crosshair, its hints, its feed, and its prompt, while its
## own code still reaches a part; what the scene before it placed and a part with the meta "wasd_kept" stay. Added
## again, the scene finds its parts where they stood, its hints, and its feed, but its prompt hidden, and hints set
## while it was out stay in place of its own; once it is freed, so is what it placed; and the hints, the feed, and the
## prompt of the next scene show. `clear_hud()` takes the HUD away without a change of scene, also what was placed in
## the same frame and a part that waits for a scene while there is no current one, but for a part that is kept.
func _scene_hud() -> bool:
	if hud_before != [5, 1, true] or hud_after != [3, 0, false] or not landed_tied or not early_stayed or not early_hints:
		return _fail("the HUD held %s before the game loaded its scene again and %s after; the part placed as it did went with the new scene %s; what an autoload placed as the game started stayed %s, and the key hints it set %s" % [
			hud_before, hud_after, landed_tied, early_stayed, early_hints])
	var stacks: Dictionary = (ui.get(&"_hud") as Object).get(&"stacks")
	var plates: Node = ui.get(&"_plates")
	var prompt: Control = ui.get(&"_prompt")
	var smoke_scene := get_tree().current_scene
	var own := ui.stat("gem", 1, "top")
	await _frames(2)
	var level := Node.new()
	get_tree().root.add_child(level)
	get_tree().current_scene = level
	var health := ui.bar("HP")
	var coins := ui.stat("coins", 3)
	var line := ui.row("top_right")
	var word := Label.new()
	word.text = "Lv 2"
	ui.place(word, line)
	var aim := ui.crosshair()
	var kept := ui.stat("star", 5, "top")
	kept.set_meta(&"wasd_kept", true)
	ui.hints([["E", "Use"]])
	ui.feed("Key found", {"seconds": 0.1})
	ui.prompt("E", "Open")
	await _frames(3)
	var hints: Control = ui.get(&"_hints")
	var feed: Control = ui.get(&"_feed")
	var crosshairs := plates.get_child_count()
	var built := [health.get_parent() == stacks["top_left"], line.get_parent() == stacks["top_right"], word.get_parent() == line, hints.is_inside_tree(), feed.is_inside_tree(), prompt.visible]
	var places_now := func() -> Array:
		return [health.get_parent(), health.get_index(), coins.get_parent(), coins.get_index(), line.get_parent(), line.get_index(), word.get_parent(), aim.get_parent(),
				hints.get_parent(), hints.get_index(), feed.get_parent(), feed.get_index()]
	var stood: Array = places_now.call()
	get_tree().root.remove_child(level)
	var at_once := [health.is_inside_tree(), coins.is_inside_tree(), line.is_inside_tree(), aim.is_inside_tree(), hints.is_inside_tree(), feed.is_inside_tree(), prompt.visible,
			stacks["top_left"].get_child_count(), stacks["top_right"].get_child_count(), crosshairs - plates.get_child_count()]
	health.value = 10.0
	var stayed := [own.is_inside_tree(), kept.is_inside_tree(), ui.get(&"_hints") == null, ui.get(&"_feed") == null]
	# The game adds the scene again, as an overworld kept while a battle played: its HUD comes back as it stood.
	await _frames(2)
	var while_out := [is_instance_valid(health), is_instance_valid(line), is_instance_valid(word), is_instance_valid(aim), is_instance_valid(hints), is_instance_valid(feed)]
	if while_out.has(false):
		get_tree().current_scene = smoke_scene
		level.free()
		return _fail("the HUD of a scene that the game took out of the tree is gone before the scene is: still there %s" % [while_out])
	get_tree().root.add_child(level)
	get_tree().current_scene = level
	await _frames(2)
	var back := [places_now.call() == stood, ui.get(&"_hints") == hints and _has_words(hints, "Use"), ui.get(&"_feed") == feed, health.value, prompt.visible]
	# Hints that the battle set meanwhile stay, in place of the scene's own.
	get_tree().root.remove_child(level)
	ui.hints([["Q", "Map"]])
	var battle: Control = ui.get(&"_hints")
	get_tree().root.add_child(level)
	get_tree().current_scene = level
	await _frames(2)
	var kept_hints := [ui.get(&"_hints") == battle, _has_words(battle, "Map"), battle.is_inside_tree(), is_instance_valid(hints), health.is_inside_tree()]
	get_tree().root.remove_child(level)
	get_tree().current_scene = smoke_scene
	level.free()
	await _frames(3)
	var freed := [is_instance_valid(health), is_instance_valid(coins), is_instance_valid(line), is_instance_valid(word), is_instance_valid(aim), is_instance_valid(hints), is_instance_valid(feed)]
	if (built != [true, true, true, true, true, true] or at_once != [false, false, false, false, false, false, false, 0, 0, 1]
			or stayed != [true, true, true, true] or back != [true, true, true, 10.0, false] or kept_hints != [true, true, true, false, true] or freed.has(true)):
		return _fail("the HUD of a scene: built %s; as the scene left, in the tree and counted %s; of another scene and kept %s; back with it %s; with hints set meanwhile %s; still there once it was freed %s" % [
			built, at_once, stayed, back, kept_hints, freed])
	ui.hints([["Space", "Jump"]])
	ui.feed("Door opened", {"seconds": 0.1})
	ui.prompt("F", "Talk")
	await _frames(3)
	var next := [ui.get(&"_hints") != null and (ui.get(&"_hints") as Control).is_inside_tree(), ui.get(&"_feed") != null and (ui.get(&"_feed") as Control).is_inside_tree(), prompt.visible]
	# A game that starts over in place: the HUD goes in one call, with a part placed in that very frame.
	var late := ui.bar("MP")
	ui.clear_hud()
	var cleared := [own.is_inside_tree(), late.is_inside_tree(), ui.get(&"_hints") == null, ui.get(&"_feed") == null, prompt.visible, kept.is_inside_tree()]
	var after := _hud_now(ui)
	kept.queue_free()
	await _wait(1.0)
	if next != [true, true, true] or cleared != [false, false, true, true, false, true] or after != [1, 0, false] or is_instance_valid(own) or is_instance_valid(late):
		return _fail("the next scene's hints, feed, and prompt show %s; after clear_hud() parts are in the tree, the hints and the feed gone, the prompt shown, and a kept part there %s, and the HUD holds %s" % [
			next, cleared, after])
	# Between two scenes, while there is no current one, a part waits for the next scene in its place.
	get_tree().current_scene = null
	var waiting := ui.stat("coins", 1, "top")
	await _frames(2)
	var waited := [waiting.is_inside_tree(), waiting.has_meta(&"wasd_scene")]
	ui.clear_hud()
	get_tree().current_scene = smoke_scene
	await _frames(2)
	if waited != [true, false] or is_instance_valid(waiting):
		return _fail("a part placed while there was no current scene: in the tree and tied %s, and still there after clear_hud() %s" % [waited, is_instance_valid(waiting)])
	return true


## 15. A panel filled a line at a time, before it is shown: its accent button is dressed and has an icon, its first
## button has the focus, it tells which button was pressed, and Escape presses its back button. Rows that the player
## chooses: the first has the focus, each is as wide as the panel and tall enough for a finger, with its value inside
## it at the right, clear of its words; a row told again by its id changes and adds none; Enter tells of the row that
## has the focus; and a row that cannot be chosen dims its value and tells of nothing. Labels of the game's own in a
## panel keep their text sizes, also through a build of the look, while the panel's own text takes the size of text.
## A button told again by its id takes the old one's place and its focus, and `remove()` takes away the id of a line
## that the game freed itself.
func _panel_menu() -> bool:
	var shop := ui.panel("Shop")
	shop.row("potion", "Potion", "30", "flask-round")
	shop.text("Gold: 142")
	var buy := shop.button("buy", "Buy", "accent", "coins")
	shop.button("close", "Close")
	shop.back = "close"
	var dressed := [buy.theme_type_variation, buy.icon != null]
	var heard := []
	shop.pressed.connect(func(id: String) -> void: heard.append(id))
	ui.open(shop)
	await _wait(0.4)
	var shot := await _picture("shop.png")
	var focus := get_viewport().gui_get_focus_owner()
	var problems := _problems()
	var drawn := _changed(plain, shot, Rect2i(shop.get_global_rect()))
	var small := shop.compact
	await _tap(&"ui_accept")
	await _tap(&"ui_cancel")
	ui.close(shop)
	await _frames(3)
	if dressed != [&"AccentButton", true] or focus != buy or heard != ["buy", "close"] or not problems.is_empty() or small or drawn < 3000 or not _menus().is_empty():
		return _fail("a shop panel: its accent button is %s, the focus is on %s, it told of %s, it changes %d pixels, and the check finds %s" % [dressed, focus, heard, drawn, problems])

	var bag := ui.panel("Inventory")
	var sword := bag.item("sword", "Iron sword", "", "sword")
	var potion := bag.item("potion", "Potion of the deep", 3, "flask-round")
	var key := bag.item("key", "Rusty key", 1)
	key.disabled = true
	bag.button("close", "Close")
	bag.back = "close"
	bag.item("potion", "Potion of the deep", 12, "flask-round")
	var picked := []
	bag.pressed.connect(func(id: String) -> void: picked.append(id))
	ui.open(bag)
	await _wait(0.4)
	var bag_shot := await _picture("inventory.png")
	var bag_focus := _focused()
	var bag_problems := _problems()
	var value := potion.get_node(^"Value") as Label
	var row_rect := potion.get_global_rect()
	var value_rect := value.get_global_rect()
	var rows := bag.find_children("Item_*", "Button", true, false).size()
	var made := [potion.theme_type_variation, value.text, potion.icon != null, sword.icon != null, key.icon != null, (sword.get_node(^"Value") as Label).visible]
	var fits := [row_rect.encloses(value_rect), value_rect.position.x - row_rect.position.x >= potion.get_minimum_size().x - 1.0,
			is_equal_approx(row_rect.size.x, sword.get_global_rect().size.x), row_rect.size.y >= 26.0 * ui.get_ui_scale()]
	var lit := _changed(plain, bag_shot, Rect2i(row_rect))
	var dimmed := (key.get_node(^"Value") as Label).modulate.a < 0.6 and is_equal_approx(value.modulate.a, 1.0)
	await _tap(&"ui_down")
	var second_row := _focused()
	await _tap(&"ui_accept")
	key.grab_focus()
	await _tap(&"ui_accept")
	await _tap(&"ui_cancel")
	bag.remove("sword")
	await _frames(3)
	var left := bag.find_children("Item_*", "Button", true, false).size()
	ui.close(bag)
	await _frames(3)
	if (bag_focus != "Iron sword" or second_row != "Potion of the deep" or rows != 3 or made != [&"RowButton", "12", true, true, false, false] or fits != [true, true, true, true] or lit < 300 or not dimmed
			or picked != ["potion", "close"] or left != 2 or not bag_problems.is_empty() or not _menus().is_empty()):
		return _fail("rows to choose: the focus is on %s and then on %s, there are %d rows and then %d, a row is %s, it fits %s, it changes %d pixels, a row that cannot be chosen is dimmed %s, they told of %s, and the check finds %s" % [
				bag_focus, second_row, rows, left, made, fits, lit, dimmed, picked, bag_problems])

	var notes := ui.panel("Notes")
	var big := Label.new()
	big.text = "Sale"
	big.add_theme_font_size_override(&"font_size", 30)
	notes.add(big)
	var heading := Label.new()
	heading.text = "Potions"
	heading.theme_type_variation = &"HeaderSmall"
	notes.add(heading)
	var gold := notes.text("Gold: 142")
	ui.open(notes)
	await _wait(0.4)
	ui.accent = Color(0.9, 0.3, 0.2)
	await _frames(2)
	var sizes := [big.get_theme_font_size(&"font_size"), heading.has_theme_font_size_override(&"font_size"), gold.get_theme_font_size(&"font_size") == ui.size_of("body")]
	ui.accent = null
	ui.close(notes)
	await _frames(3)
	if sizes != [30, false, true] or not _menus().is_empty():
		return _fail("labels of the game's own in a panel: one set to 30 is %d, a header has a size set on it %s, and the panel's own text is as large as text %s" % sizes)

	# A button told again by its id takes the old one's place and its focus, and a line that the game freed itself
	# goes with `remove()`.
	var menu := ui.panel("Menu")
	var play := menu.button("play", "Play", "accent")
	var quit := menu.button("quit", "Quit")
	ui.open(menu)
	await _wait(0.3)
	var had := get_viewport().gui_get_focus_owner() == play
	var again := menu.button("play", "Continue", "accent")
	await _frames(2)
	var shown: Array = (menu.get(&"_column") as Node).find_children("*", "Button", false, false).map(func(made: Button) -> String: return made.text)
	var replaced := [had, shown, get_viewport().gui_get_focus_owner() == again, is_instance_valid(play)]
	quit.free()
	menu.remove("quit")
	var ids: Array = (menu.get(&"_lines") as Dictionary).keys()
	ui.close(menu)
	await _frames(3)
	if replaced != [true, ["Continue", "Quit"], true, false] or ids != ["play"] or not _menus().is_empty():
		return _fail("a button told again by its id: the first had the focus %s, the panel shows %s, the new one has the focus %s, and the old one is still there %s; after a freed line was removed the ids are %s" % [
			replaced[0], replaced[1], replaced[2], replaced[3], ids])
	return true


## 16. The title screen gives its first item the focus and the accent, covers the game with its background, opens the
## settings panel over itself, and tells what was chosen. A change of the look restyles it in place: the focus stays,
## what the settings hide stays hidden, and a screen kept out of the tree takes the look as it comes back. A pause
## screen kept out of the tree gives the game back and pauses it again as it comes back. Settings rows of the game's own
## show on a later panel that was given none. Escape pauses the game under the pause screen and resumes it; the pause
## takes items of the game's own and tells of a choice once its screen has closed and the game runs again; Escape pauses
## in place of an input action that the project lacks, an action of the game's own pauses and resumes in place of
## Escape, which still resumes, and `pause_off()` ends it. The results screen tells of a retry without loading the scene
## again while the game listens.
func _screens() -> bool:
	var title := ui.title_screen({"title": "Ember Deep", "subtitle": "The mountain remembers.", "items": ["Play", "Options", "Quit"], "background": Color(0.09, 0.07, 0.06)})
	var chosen := []
	title.chosen.connect(func(id: String) -> void: chosen.append(id))
	await _wait(0.5)
	var shot := await _picture("title.png")
	var first := get_viewport().gui_get_focus_owner() as Button
	# The background shades from a little lighter at the top to darker at the bottom.
	var corner := shot.get_pixel(8, 8)
	var problems := _problems()
	if (first == null or first.text != "Play" or first.theme_type_variation != &"AccentButton" or absf(corner.r - 0.09) > 0.08 or absf(corner.g - 0.07) > 0.08
			or not problems.is_empty() or _menus() != [title]):
		return _fail("the title screen: the focus is on %s, its corner shows %s, and the check finds %s" % [first, corner, problems])
	# A change of the look, as a window that changes its size makes one of its scale, restyles the screen in place, and
	# the button that has the focus keeps it.
	ui.look = "scifi"
	var restyled := _has_words(title, "EMBER DEEP")
	ui.look = "clean"
	await _frames(2)
	# A freed button would compare equal to no focus at all.
	var holder := get_viewport().gui_get_focus_owner()
	if not restyled or not _has_words(title, "Ember Deep") or holder == null or holder != first:
		return _fail("the title screen through a change of the look: in capitals %s, and the focus is on %s" % [restyled, _focused()])
	await _tap(&"ui_down")
	var second := _focused()
	await _tap(&"ui_accept")
	await _wait(0.4)
	var over := _menus()
	var settings := over[-1] as WasdPanel if over.size() == 2 else null
	var settings_shot := await _picture("settings.png")
	var settings_problems := _problems()
	if second != "Options" or settings == null or settings.title != "Options" or not is_instance_valid(title) or not chosen.is_empty() or not settings_problems.is_empty():
		return _fail("Options on the title screen: the focus was on %s, %d menus are open, the screen told of %s, and the check finds %s" % [second, over.size(), chosen, settings_problems])
	if _changed(shot, settings_shot, Rect2i(settings.get_global_rect())) < 3000:
		return _fail("the settings panel draws next to nothing over the title screen")
	# A change of the look while the settings stand over the screen leaves its words and buttons hidden under them.
	ui.accent = Color(0.9, 0.3, 0.2)
	ui.accent = null
	await _frames(2)
	var hidden := is_instance_valid(first) and not first.is_visible_in_tree() and not (title.get(&"_title") as Label).is_visible_in_tree()
	await _tap(&"ui_cancel")
	await _wait(0.3)
	var back_on := _focused()
	await _tap(&"ui_up")
	await _tap(&"ui_accept")
	await _wait(0.3)
	if not hidden or back_on != "Options" or chosen != ["play"] or is_instance_valid(title) or not _menus().is_empty():
		return _fail("after a change of the look under the settings the screen stayed hidden %s, and after them the focus is on %s; Play told of %s and left %d menus" % [
			hidden, back_on, chosen, _menus().size()])
	# A screen kept out of the tree takes a change of the look as it comes back.
	var kept := ui.title_screen({"title": "Ember Deep", "items": ["Play"]})
	await _wait(0.3)
	ui.close(kept, true)
	ui.look = "scifi"
	ui.open(kept, 0.0)
	await _frames(2)
	var came_back := [kept.is_inside_tree(), _has_words(kept, "EMBER DEEP")]
	ui.look = "clean"
	ui.close(kept)
	await _frames(2)
	if came_back != [true, true] or not _menus().is_empty():
		return _fail("a screen kept out of the tree through a change of the look: back in the tree %s, in capitals %s" % came_back)
	# A pause screen kept out of the tree pauses the game again as it comes back.
	var held := ui.pause_screen({"keep": true})
	await _wait(0.3)
	var pauses := [get_tree().paused]
	ui.close(held, true)
	await _frames(2)
	pauses.append(get_tree().paused)
	ui.open(held)
	await _frames(2)
	pauses.append(get_tree().paused)
	ui.close(held)
	await _wait(0.3)
	pauses.append(get_tree().paused)
	if pauses != [true, false, true, false] or not _menus().is_empty():
		return _fail("a kept pause screen: the game was paused %s as it showed, was kept, came back, and closed" % [pauses])

	ui.pause_on()
	await _tap(&"ui_cancel")
	await _wait(0.4)
	var paused := [get_tree().paused, _menus().size(), _focused()]
	var pause_problems := ui.audit()
	await _picture("pause.png")
	await _tap(&"ui_cancel")
	await _wait(0.3)
	if paused != [true, 1, "Resume"] or get_tree().paused or not _menus().is_empty() or pause_problems.contains("- problem:") or pause_problems.contains("keyboard"):
		return _fail("Escape paused %s and Escape again left the game paused %s with %d menus; the check says %s" % [paused, get_tree().paused, _menus().size(), pause_problems])

	var told_pause := []
	var listen := func(id: String) -> void: told_pause.append([id, get_tree().paused, _menus().size()])
	ui.pause_chosen.connect(listen)
	ui.pause_on({"items": ["Resume", "Main menu"], "action": "wasd_smoke_none"})
	await _tap(&"ui_cancel")
	await _wait(0.4)
	var own_pause := _menus()[-1] as WasdScreen if _menus().size() == 1 else null
	var own_items: Array = (own_pause.get(&"_buttons") as Array).map(func(item: Button) -> String: return item.text) if own_pause != null else []
	await _tap(&"ui_down")
	await _tap(&"ui_accept")
	await _wait(0.3)
	if own_items != ["Resume", "Main menu"] or told_pause != [["main_menu", false, 0]] or get_tree().paused or not _menus().is_empty():
		return _fail("a pause on an action that the project lacks, with items of the game's own: Escape showed %s, and the choice was told as %s with the game paused %s" % [own_items, told_pause, get_tree().paused])
	InputMap.add_action(&"wasd_smoke_pause")
	var own_key := InputEventKey.new()
	own_key.physical_keycode = KEY_P
	InputMap.action_add_event(&"wasd_smoke_pause", own_key)
	ui.pause_on({"action": "wasd_smoke_pause"})
	await _tap(&"ui_cancel")
	await _wait(0.2)
	var on_escape := [get_tree().paused, _menus().size()]
	await _tap_key(KEY_P)
	await _wait(0.3)
	var on_own := [get_tree().paused, _menus().size(), _focused()]
	await _tap_key(KEY_P)
	await _wait(0.3)
	var resumed := [get_tree().paused, _menus().size()]
	await _tap_key(KEY_P)
	await _wait(0.3)
	var again := [get_tree().paused, _menus().size()]
	await _tap(&"ui_cancel")
	await _wait(0.3)
	var on_cancel := [get_tree().paused, _menus().size()]
	ui.pause_off()
	await _tap_key(KEY_P)
	await _tap(&"ui_cancel")
	await _wait(0.2)
	var off := [get_tree().paused, _menus().size()]
	InputMap.erase_action(&"wasd_smoke_pause")
	ui.pause_chosen.disconnect(listen)
	ui.pause_on()
	if on_escape != [false, 0] or on_own != [true, 1, "Resume"] or resumed != [false, 0] or again != [true, 1] or on_cancel != [false, 0] or off != [false, 0]:
		return _fail("a pause on an action of the game's own: Escape gave %s, the action's key %s, the key again %s, and once more %s, Escape then %s, and after pause_off() both gave %s" % [
			on_escape, on_own, resumed, again, on_cancel, off])

	var with_rows := ui.settings([{"id": "wasd_smoke_shake", "text": "Screen shake", "value": true}])
	await _wait(0.3)
	var given := _has_words(with_rows, "Screen shake")
	await _tap(&"ui_cancel")
	await _wait(0.3)
	var closed := not is_instance_valid(with_rows)
	var without := ui.settings()
	await _wait(0.3)
	var remembered := _has_words(without, "Screen shake")
	var rows_problems := _problems()
	await _tap(&"ui_cancel")
	await _wait(0.3)
	if not given or not closed or not remembered or not rows_problems.is_empty() or not _menus().is_empty():
		return _fail("settings rows of the game's own: the first panel shows the row %s and is freed %s, a later panel without rows shows it %s, and the check finds %s" % [given, closed, remembered, rows_problems])

	var result := ui.results_screen({"title": "Victory", "stars": 2, "stats": [["Score", 12480], ["Time", "3:42"]], "items": ["Next level", "Retry"]})
	var told := []
	result.chosen.connect(func(id: String) -> void: told.append(id))
	await _wait(0.5)
	await _picture("results.png")
	var result_focus := _focused()
	var result_problems := _problems()
	await _tap(&"ui_down")
	await _tap(&"ui_accept")
	await _wait(0.3)
	if result_focus != "Next level" or told != ["retry"] or not result_problems.is_empty() or not _menus().is_empty() or get_tree().current_scene != self:
		return _fail("the results screen: the focus was on %s, Retry told of %s, and the check finds %s" % [result_focus, told, result_problems])
	return true


## 17. A question returns yes on Enter and no on Escape, a choice of cards the card picked, and dialogue reads on and
## returns the answer picked. A tap on a touch screen, and a click where the project makes a touch of each click, writes
## out the line that is being typed or reads on, once, though Godot makes two events of it. A change of scene closes
## them all at once, and once the scene is gone they answer code that outlives it, no and -1, and none of the scene's
## own; a line said meanwhile waits for an answer of its own.
func _dialogs() -> bool:
	var answers := []
	var ask := func() -> void: answers.append(await ui.confirm("Leave the level?", "Leave", "Stay"))
	ask.call()
	await _wait(0.3)
	var asked_focus := _focused()
	var ask_problems := _problems()
	await _tap(&"ui_accept")
	await _wait(0.2)
	ask.call()
	await _wait(0.3)
	await _tap(&"ui_cancel")
	await _wait(0.2)
	if answers != [true, false] or asked_focus != "Leave" or not ask_problems.is_empty() or not _menus().is_empty():
		return _fail("a question answered with Enter and then Escape gave %s; the focus was on %s; the check finds %s" % [answers, asked_focus, ask_problems])

	var picks := []
	var offer := func() -> void:
		picks.append(await ui.choose("Level up", [{"title": "Swift", "text": "+20% speed", "icon": "wind"}, {"title": "Ironhide", "text": "+40 health", "icon": "shield"}]))
	offer.call()
	await _wait(0.4)
	var cards := await _picture("choose.png")
	var card_problems := _problems()
	await _tap(&"ui_right")
	await _tap(&"ui_accept")
	await _wait(0.2)
	if picks != [1] or not card_problems.is_empty() or _changed(plain, cards, Rect2i(Rect2(120, 60, 400, 240))) < 8000 or not _menus().is_empty():
		return _fail("the second of two cards picked gave %s; the check finds %s" % [picks, card_problems])

	var heard := []
	var talk := func() -> void:
		heard.append(await ui.say("Mira", "You came back, and the mountain has been waiting for you."))
		heard.append(await ui.say("Mira", "Will you help?", ["Yes", "Not now"]))
	talk.call()
	await _frames(4)
	var typing := bool(ui.get(&"_say_typing"))
	await _tap(&"ui_accept")
	var written := [bool(ui.get(&"_say_typing")), bool(ui.get(&"_say_waiting")), heard.size()]
	await _picture("say.png")
	var say_problems := _problems()
	await _tap(&"ui_accept")
	await _wait(0.8)
	var asked := [heard.duplicate(), _focused(), _menus().size()]
	await _tap(&"ui_down")
	await _tap(&"ui_accept")
	await _wait(0.4)
	if not typing or written != [false, true, 0] or asked != [[-1], "Yes", 1] or heard != [-1, 1] or not _menus().is_empty() or not say_problems.is_empty():
		return _fail("dialogue: typing %s; after Enter %s; at the question %s; in the end %s with %d menus; the check finds %s" % [typing, written, asked, heard, _menus().size(), say_problems])

	# A tap on a touch screen writes out the line that is being typed and the next tap reads on, though Godot makes a
	# click of each tap; a click reads on once where the project makes a touch of each click.
	var corner := Vector2(16, 344)
	Input.emulate_mouse_from_touch = true
	var tapped := []
	var tell := func() -> void:
		tapped.append(await ui.say("Mira", "The bridge is out, and the river runs high tonight, higher than it has run in years."))
		tapped.append(await ui.say("Mira", "We go around by the old mine, and we keep to the lamps that still burn on its walls."))
	tell.call()
	await _frames(4)
	await _touch(corner)
	var on_tap := [bool(ui.get(&"_say_typing")), bool(ui.get(&"_say_waiting")), tapped.size()]
	await _touch(corner)
	var on_tap_again := [bool(ui.get(&"_say_typing")), tapped.size()]
	await _tap(&"ui_accept")
	await _tap(&"ui_accept")
	await _wait(0.4)
	var clicked := []
	var click_line := func() -> void: clicked.append(await ui.say("Mira", "Something moves in the dark below the bridge, and it has heard us coming."))
	Input.emulate_touch_from_mouse = true
	click_line.call()
	await _frames(4)
	await _click(corner)
	var on_click := [bool(ui.get(&"_say_typing")), bool(ui.get(&"_say_waiting")), clicked.size()]
	await _click(corner)
	Input.emulate_touch_from_mouse = false
	await _wait(0.4)
	if on_tap != [false, true, 0] or on_tap_again != [true, 1] or tapped != [-1, -1] or on_click != [false, true, 0] or clicked != [-1] or not _menus().is_empty():
		return _fail("dialogue by touch: after a tap typing, waiting, and read on %s, after the next %s, in the end %s; by clicks that make touches %s and %s; %d menus are left" % [
			on_tap, on_tap_again, tapped, on_click, clicked, _menus().size()])

	# A change of scene closes the dialogs at once. Once the scene that left is gone, code that outlives it hears a
	# question answered no and cards and dialogue -1, and code of that scene does not go on; a line said in the next
	# scene meanwhile waits for an answer of its own.
	var smoke_scene := get_tree().current_scene
	var level := Node.new()
	var waiter := Node.new()
	var waiting := GDScript.new()
	waiting.source_code = "extends Node\n\n\nfunc wait_for(kit: Node, heard: Array) -> void:\n\theard.append(await kit.confirm(\"Quit?\"))\n"
	waiting.reload()
	waiter.set_script(waiting)
	level.add_child(waiter)
	get_tree().root.add_child(level)
	get_tree().current_scene = level
	var of_level := []
	waiter.call(&"wait_for", ui, of_level)
	var ended := {}
	var question := func() -> void: ended["confirm"] = await ui.confirm("Leave the level?", "Leave", "Stay")
	question.call()
	var offer_again := func() -> void: ended["choose"] = await ui.choose("Level up", ["Swift", "Ironhide"])
	offer_again.call()
	var line := func() -> void: ended["say"] = await ui.say("Mira", "You came back.")
	line.call()
	await _wait(0.3)
	var opened := _menus()
	get_tree().root.remove_child(level)
	await _frames(2)
	var at_once := [_menus().size(), ended.size()]
	get_tree().current_scene = smoke_scene
	var reply := func() -> void: ended["next"] = await ui.say("Mira", "Welcome back to the valley, where the river has been waiting for you.")
	reply.call()
	await _frames(4)
	# The first press writes the line out and the second reads on.
	await _tap(&"ui_accept")
	await _tap(&"ui_accept")
	await _wait(0.3)
	var before_gone := ended.duplicate()
	level.free()
	await _frames(4)
	# A freed dialog is no Control to a typed parameter.
	var left_open := opened.filter(func(menu: Variant) -> bool: return is_instance_valid(menu)).size()
	if (opened.size() != 4 or at_once != [0, 0] or before_gone != {"next": -1} or ended != {"next": -1, "confirm": false, "choose": -1, "say": -1}
			or not of_level.is_empty() or left_open != 0 or not _menus().is_empty()):
		return _fail("dialogs through a change of scene: %d open, then %s menus and answers at once; answered %s before the scene was gone and %s after; its own code heard %s; %d dialogs and %d menus are left" % [
			opened.size(), at_once, before_gone, ended, of_level, left_open, _menus().size()])
	return true


## 18. A gamepad: Start pauses, the pad moves the focus, A accepts, and B and Start go back; a choice of the pause
## screen but Resume comes through `pause_chosen`, and a Restart that the game listens to loads nothing; a button
## that the game gave the action itself is the one that counts.
func _gamepad() -> bool:
	var chosen := []
	var listen := func(id: String) -> void: chosen.append(id)
	ui.pause_chosen.connect(listen)
	await _tap_pad(JOY_BUTTON_START)
	await _wait(0.3)
	var started := [get_tree().paused, _menus().size(), _focused()]
	await _tap_pad(JOY_BUTTON_DPAD_DOWN)
	var down := _focused()
	await _tap_pad(JOY_BUTTON_DPAD_UP)
	var up := _focused()
	await _tap_pad(JOY_BUTTON_A)
	await _wait(0.2)
	var resumed := [get_tree().paused, _menus().size()]
	await _tap_pad(JOY_BUTTON_START)
	await _wait(0.2)
	await _tap_pad(JOY_BUTTON_B)
	await _wait(0.2)
	var back := [get_tree().paused, _menus().size()]
	await _tap_pad(JOY_BUTTON_START)
	await _wait(0.2)
	await _tap_pad(JOY_BUTTON_START)
	await _wait(0.2)
	var again := [get_tree().paused, _menus().size()]
	await _tap_pad(JOY_BUTTON_START)
	await _wait(0.2)
	await _tap_pad(JOY_BUTTON_DPAD_DOWN)
	await _tap_pad(JOY_BUTTON_DPAD_DOWN)
	var third := _focused()
	await _tap_pad(JOY_BUTTON_A)
	await _wait(0.3)
	ui.pause_chosen.disconnect(listen)
	ui.pause_off()
	if (started != [true, 1, "Resume"] or down != "Options" or up != "Resume" or resumed != [false, 0] or back != [false, 0] or again != [false, 0]
			or third != "Restart" or chosen != ["restart"] or get_tree().paused or not _menus().is_empty() or get_tree().current_scene != self):
		return _fail("a gamepad: Start %s, down %s, up %s, A %s, Start and B %s, Start twice %s, A on %s told of %s" % [started, down, up, resumed, back, again, third, chosen])
	await _tap_pad(JOY_BUTTON_START)
	await _wait(0.2)
	if get_tree().paused or not _menus().is_empty():
		return _fail("with the pause turned off, Start paused the game")

	var shop := ui.panel("Shop")
	shop.button("buy", "Buy", "accent")
	shop.button("close", "Close")
	shop.back = "close"
	var heard := []
	shop.pressed.connect(func(id: String) -> void: heard.append(id))
	ui.open(shop)
	await _wait(0.3)
	await _tap_pad(JOY_BUTTON_A)
	await _tap_pad(JOY_BUTTON_B)
	# A game that gave ui_accept a button of its own keeps it, and A is left alone.
	var own := InputEventJoypadButton.new()
	own.button_index = JOY_BUTTON_X
	InputMap.action_add_event(&"ui_accept", own)
	await _tap_pad(JOY_BUTTON_A)
	var left_alone := heard.duplicate()
	await _tap_pad(JOY_BUTTON_X)
	InputMap.action_erase_event(&"ui_accept", own)
	ui.close(shop)
	await _frames(3)
	if left_alone != ["buy", "close"] or heard != ["buy", "close", "buy"]:
		return _fail("on a panel A and B told of %s; with a button of the game's own for ui_accept, A told of %s and that button of %s" % [left_alone.slice(0, 2), left_alone.slice(2), heard.slice(left_alone.size())])
	return true


## 19. The interface's sounds are made in code, and what happens is told through `cue` whether they play or not. A
## press on a button that was in the tree before WasdUi was ready, early.gd's, is told of once, also after the button
## comes into the tree again.
func _sounds() -> bool:
	var cues := []
	var listen := func(kind: String) -> void: cues.append(kind)
	ui.cue.connect(listen)
	var menu := ui.panel("Sound")
	menu.button("ok", "OK")
	ui.open(menu)
	await _wait(0.3)
	await _tap(&"ui_accept")
	ui.toast("Saved", {"seconds": 0.1})
	ui.close(menu)
	await _wait(0.6)
	ui.cue.disconnect(listen)
	for kind: String in ["open", "hover", "press", "toast", "close"]:
		if not cues.has(kind):
			return _fail("a menu opened, pressed, and closed, with a toast, told of %s" % [cues])
	var early := get_node(^"/root/WasdSmokeEarly")
	var before := early.get(&"button") as Button
	before.show()
	cues.clear()
	ui.cue.connect(listen)
	before.button_down.emit()
	early.remove_child(before)
	early.add_child(before)
	before.button_down.emit()
	ui.cue.disconnect(listen)
	var hooks := before.button_down.get_connections().size()
	before.free()
	if cues != ["press", "press"] or hooks != 1:
		return _fail("a button that was in the tree before WasdUi was ready, pressed, then pressed again once it came into the tree again, told of %s, and its button_down has %d connections" % [
			cues, hooks])
	for voice: String in ["soft", "ornate", "tech", "sticker", "pixel"]:
		for kind: String in Sounds.names():
			var made := Sounds.blip(kind, voice)
			# Each is a sound and a short one: at the least a hundredth of a second, and under a second.
			if made == null or made.data.size() < 300 or made.get_length() > 1.0 or Sounds.blip(kind, voice) != made:
				return _fail("the %s sound of the %s looks is %s, %.2f seconds long" % [kind, voice, made, made.get_length() if made != null else 0.0])
	if Sounds.names().size() < 7 or Sounds.blip("no such sound") != null:
		return _fail("%d sounds" % [Sounds.names().size()])
	return true


## 20. Messages keep clear of the HUD: in the window, on a canvas twice its size, on one of its size at a scale of 1, as
## a game drawn in pixels has, and on a phone held upright, and in four looks. Toasts stand between the top's corners,
## or, where those leave less than a third of the width, under the corner that ends higher; a line too long for that
## room wraps; and the oldest gives way rather than reach what is placed under them, the window's edge, or a banner. A
## banner stands under the toasts, whether it shows before them or after, with its words inside the window and clear of
## every place; it moves down for toasts that come in and never up for those that leave, and a title too wide for a
## phone shrinks and its subtitle wraps. A toast moves neither sideways while others come and go nor down while a corner
## beside it grows, and the check finds nothing wrong with any of it.
func _messages_clear() -> bool:
	var window := get_window()
	var was := [window.content_scale_mode, window.content_scale_aspect, window.content_scale_size]
	var wrong := PackedStringArray()
	var health := ui.bar("HP", Color(0.86, 0.2, 0.22))
	health.icon = "heart"
	health.numbers = true
	var food := ui.bar("Food", Color(0.92, 0.6, 0.18))
	food.icon = "drumstick"
	food.numbers = true
	var parts := {"the HP bar": health, "the Food bar": food, "the ROOM chip": ui.stat("castle", 3, "top_right", "ROOM"),
		"the SLAIN chip": ui.stat("skull", 6, "top_right", "SLAIN")}
	await _frames(3)
	wrong.append_array(await _two_toasts("in the window", parts))
	wrong.append_array(await _corner_grows(parts))
	wrong.append_array(await _banner_stays())
	for look: String in ["clean", "fantasy", "light", "pixel"]:
		ui.look = look
		await _frames(3)
		wrong.append_array(await _messages_beside("in the window in the %s look" % [look], parts))
	ui.look = "clean"
	# A game drawn at 640 by 360 and stretched to the window, where WasdUi stays at a scale of 1: the corners leave less
	# than a third of the width between them.
	_stretch(Vector2i(640, 360), Window.CONTENT_SCALE_ASPECT_EXPAND, 1.0)
	await _frames(3)
	wrong.append_array(await _two_toasts("on a canvas of 640 by 360 at a scale of 1", parts))
	wrong.append_array(await _messages_beside("on a canvas of 640 by 360 at a scale of 1", parts))
	# A part in every place, as a game's HUD has them; in the window the middle stays empty, as it has no room for a
	# banner between a label there and the toasts.
	var more := _whole_hud()
	parts.merge(more)
	var middle := more["the label in the middle"] as Control
	middle.visible = false
	_stretch(Vector2i.ZERO)
	await _wait(0.2)
	for problem: String in _problems():
		wrong.append("in the window with every place taken, before any message, the check finds %s" % [problem])
	wrong.append_array(await _messages_beside("in the window with every place taken", parts, ["alone", "banner", "toasts"]))
	middle.visible = true
	_stretch(Vector2i(1280, 720), Window.CONTENT_SCALE_ASPECT_EXPAND, 1.0)
	await _wait(0.2)
	for problem: String in _problems():
		wrong.append("on a canvas of 1280 by 720 with every place taken, before any message, the check finds %s" % [problem])
	wrong.append_array(await _messages_beside("on a canvas of 1280 by 720 with every place taken", parts, ["alone", "banner", "toasts"]))
	for name: String in more:
		if name != "the key hints" and name != "the prompt":
			(more[name] as Node).queue_free()
	ui.hints([])
	ui.prompt()
	for part: Control in parts.values():
		if is_instance_valid(part) and not part.is_queued_for_deletion() and not more.values().has(part):
			part.queue_free()
	# A phone held upright, at the scale that a game sets there: a chip in each top corner leaves no third of the width
	# between them, and the banner's title and subtitle are wider than the screen.
	_stretch(Vector2i(390, 844), Window.CONTENT_SCALE_ASPECT_KEEP, 1.15)
	var chips := {"the ROOM chip": ui.stat("castle", 3, "top_left", "ROOM"), "the SLAIN chip": ui.stat("skull", 6, "top_right", "SLAIN")}
	await _wait(0.2)
	var whole := get_viewport().get_visible_rect()
	ui.toast("Key found", {"icon": "key", "seconds": 0.8})
	ui.banner("Boss defeated", "The Skeleton King falls, and a chest appears in his hall.", {"icon": "skull", "seconds": 0.6})
	await _wait(0.4)
	var shown := _messages_now()
	var said := "on a phone's canvas of 390 by 844,"
	var words := {"the banner's words": shown[1].get("the banner's words")}
	if shown[0].size() != 1 or words.values()[0] == null:
		wrong.append("%s %d toasts and the banner's words %s show" % [said, shown[0].size(), words.values()[0]])
	wrong.append_array(_clashes(said, shown[0], chips, whole))
	wrong.append_array(_clashes(said, words, chips, whole))
	wrong.append_array(_clashes(said, words, shown[0], whole))
	for problem: String in _problems():
		wrong.append("%s the check finds %s" % [said, problem])
	# The banner is WasdUi's own, drawn over the game for a moment: the check does not tell the game to move a label of
	# its own off the banner's words, here one on a layer over WasdUi's.
	if words.values()[0] != null:
		var higher := CanvasLayer.new()
		higher.layer = 101
		add_child(higher)
		var over := Label.new()
		over.text = "Over the banner"
		over.theme_type_variation = &"HudLabel"
		over.position = (words.values()[0] as Control).get_global_rect().position
		higher.add_child(over)
		await _frames(2)
		for problem: String in _problems():
			wrong.append("%s with a label of the game's own over the banner's words, the check finds %s" % [said, problem])
		higher.free()
	await _wait(1.0)
	for chip: Control in chips.values():
		chip.queue_free()
	window.content_scale_size = was[2]
	window.content_scale_aspect = was[1]
	window.content_scale_mode = was[0]
	ui.scale_by = 0.0
	await _frames(3)
	if not wrong.is_empty():
		return _fail("messages beside a HUD: %s" % ["; ".join(wrong)])
	return true


## Draws the game on a canvas of `size` stretched to the window and kept to its shape as `aspect` says, with WasdUi at a
## scale of `scale`, as in a project that stretches its window; Vector2i.ZERO draws it in the window itself again, at
## the scale that WasdUi works out.
func _stretch(size: Vector2i, aspect := Window.CONTENT_SCALE_ASPECT_EXPAND, scale := 1.0) -> void:
	var window := get_window()
	window.content_scale_mode = Window.CONTENT_SCALE_MODE_DISABLED if size == Vector2i.ZERO else Window.CONTENT_SCALE_MODE_CANVAS_ITEMS
	window.content_scale_aspect = aspect
	window.content_scale_size = size
	ui.scale_by = 0.0 if size == Vector2i.ZERO else scale


## A part in every other place of the HUD, each by its name, as a game's HUD has them: a timer at the top, a label in
## the middle, a panel on the right, slots at the bottom, key hints at the bottom left, the weapon at the bottom right,
## and a prompt over the bottom's middle.
func _whole_hud() -> Dictionary:
	var made := {"the timer": ui.stat("timer", "02:41", "top")}
	var middle := Label.new()
	middle.text = "Hold E to open"
	ui.place(middle, "center")
	made["the label in the middle"] = middle
	var cooking := ui.panel("Cooking", "right")
	cooking.row("stew", "Boar Stew", "0:12")
	cooking.row("bread", "Bread", "0:30")
	made["the Cooking panel"] = cooking
	made["the slots"] = ui.slots(6, "bottom")
	var weapon := Label.new()
	weapon.text = "Cleaver"
	ui.place(weapon, "bottom_right")
	made["the weapon"] = weapon
	ui.hints([["WASD", "Move"], ["LMB", "Attack"], ["E", "Use"], ["Tab", "Bag"]])
	made["the key hints"] = ui.get(&"_hints")
	ui.prompt("E", "Cook at the Hearth")
	made["the prompt"] = ui.get(&"_prompt")
	return made


## Two toasts, the second a tip too long for one line, which wraps: they keep clear of `parts`, of each other, and of
## the window's edge.
func _two_toasts(at: String, parts: Dictionary) -> PackedStringArray:
	var whole := get_viewport().get_visible_rect()
	ui.toast("Room 3 · 3 monsters · Hearth", {"icon": "castle", "seconds": 0.6})
	ui.toast(TIP, {"icon": "lightbulb", "seconds": 0.6})
	await _wait(0.3)
	var cards: Dictionary = _messages_now()[0]
	var lines := PackedStringArray()
	if cards.size() != 2:
		lines.append("%s two toasts show %d cards" % [at, cards.size()])
	lines.append_array(_clashes(at, cards, parts, whole))
	lines.append_array(_clashes(at, cards, cards, whole))
	await _wait(1.0)
	return lines


## While toasts show, a chip in the top right corner grows by three digits: no toast moves down, nor sideways by more
## than the corner grew, nor onto it.
func _corner_grows(parts: Dictionary) -> PackedStringArray:
	var whole := get_viewport().get_visible_rect()
	var slain := parts["the SLAIN chip"] as WasdStat
	var corner := slain.get_parent() as Control
	ui.toast("Key found", {"icon": "key", "seconds": 1.6})
	ui.toast(TIP, {"icon": "lightbulb", "seconds": 1.6})
	await _wait(0.4)
	var before: Dictionary = _messages_now()[0]
	var wide := corner.size.x
	slain.value = 1000
	await _wait(0.8)
	var after: Dictionary = _messages_now()[0]
	var grew := corner.size.x - wide
	var lines := PackedStringArray()
	if grew <= 0.0 or before.keys() != after.keys():
		lines.append("as a corner grew by %d pixels the toasts went from %s to %s" % [grew, before.keys(), after.keys()])
	for name: String in after:
		if before.has(name):
			var from := (before[name] as Control).get_global_rect()
			var to := (after[name] as Control).get_global_rect()
			if to.position.y != from.position.y or absf(to.position.x - from.position.x) > grew:
				lines.append("as a corner grew by %d pixels %s went from %s to %s" % [grew, name, from, to])
	lines.append_array(_clashes("as a corner grew,", after, parts, whole))
	slain.value = 6
	await _wait(1.1)
	return lines


## While a banner shows, toasts come in one at a time and leave again, one of them too long for one line, frame by
## frame: the banner moves down to stand under them and never up, and the first toast never moves sideways.
func _banner_stays() -> PackedStringArray:
	var lines := PackedStringArray()
	ui.banner("The Cellars", "Room 0 · find food, fight, survive", {"seconds": 2.4})
	await _wait(0.4)
	var banners := ui.get(&"_banners") as Node
	if banners.get_child_count() != 1:
		return PackedStringArray(["%d banners show" % [banners.get_child_count()]])
	var words := banners.get_child(0).get_child(1) as Control
	var first_y := words.get_global_rect().position.y
	var last_y := first_y
	var first: Control = null
	var first_x := 0.0
	var texts := ["Key found", "Room 1 · 3 monsters", "You found the Silver Key of the Lower Cellars, which opens the door below", "Room 3 · 3 monsters"]
	for index: int in 5:
		if index < 4:
			ui.toast(texts[index], {"icon": "key", "seconds": 0.5 + 0.15 * index})
		if index == 0:
			first = (ui.get(&"_toasts") as Node).get_child(-1).get_child(0) as Control
		var clock := get_tree().create_timer(0.25 if index < 4 else 1.2)
		while clock.time_left > 0.0:
			await get_tree().process_frame
			if not is_instance_valid(words):
				return PackedStringArray(["the banner left before the toasts"])
			var y := words.get_global_rect().position.y
			if y < last_y - 0.5:
				lines.append("the banner moved up, from %d to %d, while toasts came and went" % [last_y, y])
			last_y = y
			if is_instance_valid(first) and first.is_inside_tree():
				var x := first.get_global_rect().position.x
				if first_x == 0.0:
					first_x = x
				elif absf(x - first_x) > 0.5:
					lines.append("the first toast moved sideways, from %d to %d" % [first_x, x])
					first_x = x
	if last_y <= first_y:
		lines.append("the banner stood at %d under four toasts as over none" % [last_y])
	await _wait(0.9)
	return lines


## Four toasts, the third a tip too long for one line, and a banner, in each of `orders`: first the banner and then
## the toasts, the other way round, or the toasts alone. What shows keeps clear of `parts`, of one another, and of the
## window's edge, the toasts that show are the newest, and the check finds nothing wrong.
func _messages_beside(at: String, parts: Dictionary, orders: Array[String] = ["banner", "toasts"]) -> PackedStringArray:
	var whole := get_viewport().get_visible_rect()
	var lines := PackedStringArray()
	for first: String in orders:
		if first == "alone":
			_four_toasts(0.6)
		elif first == "banner":
			ui.banner("The Cellars", "Room 0 · find food, fight, survive", {"seconds": 0.7})
			await _wait(0.3)
			_four_toasts(0.4)
		else:
			_four_toasts(0.6)
			await _wait(0.2)
			ui.banner("Lair cleared!", "Max HP +15. A chest appears.", {"seconds": 0.4})
		await _wait(0.4)
		var said := "%s with the toasts alone," % [at] if first == "alone" else "%s with the %s first," % [at, first]
		var shown := _messages_now()
		var names: Array = shown[0].keys()
		var newest := []
		for text: String in FOUR.slice(FOUR.size() - names.size()):
			newest.append("the toast \"%s\"" % [text])
		if names.is_empty() or names != newest:
			lines.append("%s the toasts that show are %s" % [said, names])
		var words := {"the banner's words": shown[1].get("the banner's words")}
		if (words.values()[0] == null) != (first == "alone"):
			lines.append("%s the banner's words are %s" % [said, words.values()[0]])
		lines.append_array(_clashes(said, shown[0], parts, whole))
		lines.append_array(_clashes(said, shown[0], shown[0], whole))
		lines.append_array(_clashes(said, words, shown[0], whole))
		lines.append_array(_clashes(said, words, parts, whole))
		for problem: String in _problems():
			lines.append("%s the check finds %s" % [said, problem])
		await _wait(0.8)
	return lines


## Four toasts at once, as a game shows them while the player runs through rooms.
func _four_toasts(seconds: float) -> void:
	for text: String in FOUR:
		ui.toast(text, {"icon": "castle", "seconds": seconds})


## What the messages show now, each by its name: the toasts' cards, by their words, and the banner's band and its words.
func _messages_now() -> Array[Dictionary]:
	var cards := {}
	for holder: Node in (ui.get(&"_toasts") as Node).get_children():
		var card := holder.get_child(0) as Control
		var words: Array[Node] = card.find_children("*", "Label", true, false)
		cards["the toast \"%s\"" % [(words[0] as Label).text if not words.is_empty() else ""]] = card
	var banner := {}
	for holder: Node in (ui.get(&"_banners") as Node).get_children():
		for part: Node in holder.get_children():
			banner["the banner's band" if part is TextureRect else "the banner's words"] = part
	return [cards, banner]


## Where each part of `parts` lies over another of `others` that shows or out of the window `whole`, each as words that
## say where.
func _clashes(at: String, parts: Dictionary, others: Dictionary, whole: Rect2) -> PackedStringArray:
	var lines := PackedStringArray()
	for name: String in parts:
		if parts[name] == null:
			continue
		var rect := (parts[name] as Control).get_global_rect()
		if not whole.encloses(rect):
			lines.append("%s %s, %s, is not inside the window" % [at, name, rect])
		for other: String in others:
			var part := others[other] as Control
			if part != parts[name] and part.is_visible_in_tree() and rect.intersects(part.get_global_rect()):
				lines.append("%s %s, %s, lies over %s, %s" % [at, name, rect, other, part.get_global_rect()])
	return lines


## 21. Menus fit the window. One taller than the window stands inside it, clear of its edges, scrolls to the control
## that takes the focus, and the check tells of it; the places of the HUD, the prompt, banners, and a toast that shows
## fade out under it and come back as it closes, and stay under a menu that does not dim the game; a toast made while
## it is open shows over it, at the top, under the cover. The buttons of a grid and of a row of a menu take the width
## of the widest while it is open, also one added then, and get their own back as it closes. A menu that the game
## frees, or moves out of WasdUi, closes, and one moved gets its own widths and size flags back.
func _menus_fit() -> bool:
	ui.checks = false
	var whole := get_viewport().get_visible_rect()
	var edge: float = (ui.get(&"_stage") as Object).get(&"edge")
	var chip := ui.stat("coin", 5, "top_left")
	ui.prompt("E", "Cook")
	await _wait(0.3)
	var stack := chip.get_parent() as Control
	var prompt: Control = ui.get(&"_prompt")
	var long := PanelContainer.new()
	var rows := VBoxContainer.new()
	long.add_child(rows)
	for index: int in 24:
		var item := Button.new()
		item.text = "Recipe %d" % [index + 1]
		rows.add_child(item)
	ui.banner("Wave 2", "", {"seconds": 0.5})
	ui.toast("Checkpoint reached", {"seconds": 3.0})
	var toasts: Node = ui.get(&"_toasts")
	var early := toasts.get_child(-1) as Control
	ui.open(long)
	await _wait(0.4)
	ui.toast("Saved", {"seconds": 0.5})
	var toast := toasts.get_child(-1) as Control
	var toast_over := _drawn_z(toast) > _drawn_z(long) and _drawn_z(ui.get(&"_cover")) > _drawn_z(toast)
	var banners: Control = ui.get(&"_banners")
	var frame := long.get_parent() as ScrollContainer
	var seen := frame.get_global_rect() if frame != null else long.get_global_rect()
	var inside := whole.grow(1.0 - edge).encloses(seen) and long.size.y > seen.size.y + 1.0
	var told := Array(_problems()).any(func(line: String) -> bool: return line.contains("needs") and line.contains("scrolls"))
	var faded := [stack.modulate.a, prompt.modulate.a, banners.modulate.a, early.modulate.a if early.visible else 0.0]
	var last := rows.get_child(rows.get_child_count() - 1) as Button
	last.grab_focus()
	await _wait(0.3)
	var reached := seen.grow(1.0).encloses(last.get_global_rect())
	toast_over = toast_over and toast.position.y < 1.0
	ui.close(long)
	await _wait(0.3)
	var back := [stack.modulate.a, prompt.modulate.a, banners.modulate.a, early.modulate.a if early.visible else 0.0]
	for holder: Node in toasts.get_children():
		holder.queue_free()
	if not inside or not told or not reached or faded.max() > 0.01 or back.min() < 0.99 or not toast_over:
		return _fail("a menu taller than the window stands at %s in %s, the check tells of it %s, its last button is in sight with the focus %s, the HUD, the prompt, banners, and a toast are at %s under it and %s after it, and a toast made then stands over it at the top %s" % [
			seen, whole, told, reached, faded, back, toast_over])

	var cook := PanelContainer.new()
	var column := VBoxContainer.new()
	cook.add_child(column)
	var grid := GridContainer.new()
	grid.columns = 3
	column.add_child(grid)
	for words: String in ["Egg", "Mushroom", "Cheese", "Rat tail", "Bread", "Slime jelly"]:
		var made := Button.new()
		made.text = words
		grid.add_child(made)
	var row := HBoxContainer.new()
	column.add_child(row)
	for words: String in ["Fry", "Empty pot", "Leave"]:
		var made := Button.new()
		made.text = words
		row.add_child(made)
	ui.open(cook, 0.0)
	await _wait(0.3)
	var shown := stack.modulate.a
	var later := Button.new()
	later.text = "Taste the soup"
	row.add_child(later)
	await _frames(3)
	var widths := []
	for box: Node in [grid, row]:
		var across := []
		for made: Button in box.get_children():
			across.append(made.size.x)
		widths.append(across)
	var even: bool = widths.all(func(across: Array) -> bool: return across.max() - across.min() < 1.0)
	var problems := _problems()
	ui.close(cook, true)
	await _frames(2)
	var given_back := (grid.get_children() + row.get_children()).all(func(made: Button) -> bool: return made.custom_minimum_size.x == 0.0)
	cook.free()
	if not even or shown < 0.99 or not given_back or not problems.is_empty():
		return _fail("buttons of a menu's grid and row are %s wide, the HUD under a menu that does not dim is at %s, the buttons have their own widths back %s, and the check finds %s" % [
			widths, shown, given_back, problems])

	var gone := PanelContainer.new()
	gone.add_child(Button.new())
	ui.open(gone)
	await _frames(2)
	gone.queue_free()
	await _wait(0.3)
	var stage := ui.get(&"_stage") as Control
	var after_free := [_menus().size(), stage.visible, stage.get_child_count(), stack.modulate.a > 0.99]
	var moved := PanelContainer.new()
	moved.size_flags_horizontal = Control.SIZE_SHRINK_END
	var answers := HBoxContainer.new()
	moved.add_child(answers)
	for words: String in ["Yes", "Not now"]:
		var made := Button.new()
		made.text = words
		answers.add_child(made)
	ui.open(moved)
	await _frames(3)
	moved.reparent(layer)
	await _wait(0.3)
	var after_move := [_menus().size(), stage.visible, stage.get_child_count(), is_instance_valid(moved) and moved.get_parent() == layer, moved.size_flags_horizontal == Control.SIZE_SHRINK_END,
		answers.get_children().all(func(made: Button) -> bool: return made.custom_minimum_size.x == 0.0), stack.modulate.a > 0.99]
	moved.free()
	chip.queue_free()
	ui.prompt()
	ui.checks = true
	await _frames(2)
	if after_free != [0, false, 1, true] or after_move != [0, false, 1, true, true, true, true]:
		return _fail("a menu that the game freed leaves %s, and one that it moved %s" % [after_free, after_move])
	return true


## How high a control is drawn among the others of its canvas layer: its z_index and those of its parents up to the
## first that is not relative to its own.
func _drawn_z(item: CanvasItem) -> int:
	var z := 0
	var at: Node = item
	while at is CanvasItem:
		z += (at as CanvasItem).z_index
		if not (at as CanvasItem).z_as_relative:
			break
		at = at.get_parent()
	return z


## 22. The title screen's buttons take the width of the widest of them and not that of a title wider than they are,
## and over a picture its kicker and its footer are as large as text and outlined. A result's value too long for a
## number stands on a line of its own under its name, in text that wraps, and its panel keeps its width.
func _screens_fit() -> bool:
	ui.checks = false
	var picture := ImageTexture.create_from_image(Image.create(16, 16, false, Image.FORMAT_RGBA8))
	var title := ui.title_screen({"title": "Cook of the Deep", "kicker": "A dungeon kitchen", "items": ["Play", "Options", "Quit"], "footer": "Made with WASD Engine", "background": picture})
	await _wait(0.5)
	var big: Label = null
	var kicker: Label = null
	var footer: Label = null
	for words: Label in title.find_children("*", "Label", true, false):
		if words.theme_type_variation == &"Display":
			big = words
		elif words.text == ui.cased("A dungeon kitchen"):
			kicker = words
		elif words.text == "Made with WASD Engine":
			footer = words
	var buttons: Array = title.get(&"_buttons")
	var across: Array = buttons.map(func(made: Button) -> float: return made.size.x)
	var body := ui.size_of("body")
	var fits := [big != null and across.max() - across.min() < 1.0 and across.max() < big.size.x * 0.8,
		kicker != null and kicker.get_theme_font_size(&"font_size") >= body and kicker.get_theme_constant(&"outline_size") > 0,
		footer != null and footer.get_theme_font_size(&"font_size") >= body and footer.get_theme_constant(&"outline_size") > 0]
	var title_problems := _problems()
	ui.close(title)
	await _wait(0.2)
	if fits != [true, true, true] or not title_problems.is_empty():
		return _fail("the title screen's buttons are %s wide under a title %s wide, its kicker and footer read over a picture %s, and the check finds %s" % [
			across, big.size.x if big != null else -1.0, fits, title_problems])

	var dish := "Golden mushroom stew with roasted garlic and thyme"
	var result := ui.results_screen({"title": "Victory", "stats": [["Score", 120], ["Best dish", dish]], "items": ["Next level", "Retry"]})
	await _wait(0.5)
	var value: Label = null
	var card: Control = null
	for words: Label in result.find_children("*", "Label", true, false):
		if words.text == dish:
			value = words
	for panel: PanelContainer in result.find_children("*", "PanelContainer", true, false):
		if panel.theme_type_variation == &"WellPanel":
			card = panel
	var wraps := value != null and card != null and value.theme_type_variation != &"Number" and value.get_line_count() >= 2 and card.size.x <= roundf(340.0 * ui.get_ui_scale()) + 1.0 \
		and card.get_global_rect().encloses(value.get_global_rect())
	var result_problems := _problems()
	ui.close(result)
	await _wait(0.2)
	ui.checks = true
	if not wraps or not result_problems.is_empty():
		return _fail("a long value of a result is %s in %s lines, its panel %s wide, and the check finds %s" % [
			value.theme_type_variation if value != null else &"missing", value.get_line_count() if value != null else 0, card.size.x if card != null else -1.0, result_problems])
	return true


## 23. What else the check finds in a game's own interface: buttons of one row of different widths, long words set
## larger than the rest of their row, and words against the edge of the panel they are on.
func _audit_kinds() -> bool:
	ui.checks = false
	var row := HBoxContainer.new()
	row.position = Vector2(40, 40)
	layer.add_child(row)
	for words: String in ["Fry", "Empty the pot"]:
		var made := Button.new()
		made.text = words
		row.add_child(made)
	var line := HBoxContainer.new()
	line.position = Vector2(40, 120)
	layer.add_child(line)
	var name := Label.new()
	name.text = "Best dish"
	line.add_child(name)
	var value := Label.new()
	value.text = "Golden mushroom stew"
	value.theme_type_variation = &"HeaderLarge"
	line.add_child(value)
	var plate := PanelContainer.new()
	var flat := StyleBoxFlat.new()
	flat.bg_color = Color(0.1, 0.1, 0.12)
	plate.add_theme_stylebox_override(&"panel", flat)
	plate.position = Vector2(40, 220)
	layer.add_child(plate)
	var tight := Label.new()
	tight.text = "Seven dishes cooked"
	plate.add_child(tight)
	await _frames(3)
	var found := _problems()
	var kinds := [0, 0, 0]
	for problem: String in found:
		if problem.contains("differ in width"):
			kinds[0] += 1
		if problem.contains("Golden mushroom stew") and problem.contains("long words"):
			kinds[1] += 1
		if problem.contains("Seven dishes cooked") and problem.contains("from the edge"):
			kinds[2] += 1
	for part: Node in [row, line, plate]:
		part.free()
	ui.checks = true
	await _frames(2)
	if kinds != [1, 1, 1] or found.size() != 3:
		return _fail("of buttons of two widths in a row, long words larger than their row, and words against their panel's edge the check finds %s" % [found])
	return true


## 24. Nothing that WasdUi built so far was cut off or lay over another, by the check that runs by itself; mistakes
## made on purpose are found by `audit()` and reported once by that check.
func _check() -> bool:
	var told: Dictionary = ui.get(&"_told")
	if not told.is_empty():
		return _fail("the check that runs by itself found, in what this test built: %s" % [told.keys()])
	var clean := ui.audit()
	# From here on the test looks when it chooses to, and the clock of the check stands still.
	for child: Node in ui.get_children():
		if child is Timer:
			(child as Timer).stop()
	var health := Label.new()
	health.text = "Health 100"
	health.theme_type_variation = &"HudLabel"
	health.position = Vector2(40, 40)
	layer.add_child(health)
	var ammo := Label.new()
	ammo.text = "Ammo 30"
	ammo.theme_type_variation = &"HudLabel"
	ammo.position = Vector2(60, 44)
	layer.add_child(ammo)
	var cut := Button.new()
	cut.text = "Continue"
	cut.position = Vector2(600, 300)
	layer.add_child(cut)
	var left_out := Control.new()
	left_out.set_meta(&"wasd_unchecked", true)
	layer.add_child(left_out)
	for at: Vector2 in [Vector2(300, 200), Vector2(304, 204)]:
		var words := Label.new()
		words.text = "Left out"
		words.theme_type_variation = &"HudLabel"
		words.position = at
		left_out.add_child(words)
	await _frames(3)
	var found := _problems()
	var over := 0
	var off := 0
	for line: String in found:
		if line.contains("Health 100") and line.contains("Ammo 30") and line.contains("lie over one another"):
			over += 1
		if line.contains("Continue"):
			off += 1
	if not clean.begins_with("WasdUi.audit: no problems") or found.size() != 2 or over != 1 or off != 1:
		return _fail("before the mistakes the check says \"%s\"; of two labels over one another and a button over the screen's edge it finds %s" % [clean, found])
	# The check that runs by itself tells of what stays wrong, once each.
	ui.call(&"_check")
	var at_first := told.size()
	ui.call(&"_check")
	var then := told.size()
	ui.call(&"_check")
	ui.checks = false
	var later := Label.new()
	later.text = "Later"
	later.theme_type_variation = &"HudLabel"
	later.position = Vector2(620, 100)
	layer.add_child(later)
	await _frames(2)
	ui.call(&"_check")
	ui.call(&"_check")
	if at_first != 0 or then != 2 or told.size() != 2:
		return _fail("the check that runs by itself told of %d mistakes at first sight, %d at the second, and %d once it was turned off" % [at_first, then, told.size()])
	return true


## 25. Controls of a scene that hand themselves to WasdUi in their own `_ready()`, while Godot readies the scene and
## their parent cannot let them go yet (self_moving.tscn): one takes a place, one follows a node, and one opens as a
## menu with the focus once their parent is ready, and none stays in the scene. Told to follow another node, the
## control follows that one alone, and stays when the first one goes.
func _self_moving_parts() -> bool:
	var level := (load("res://wasd_smoke/self_moving.tscn") as PackedScene).instantiate() as Node3D
	var gems := level.get_node(^"Gems") as Control
	var name_plate := level.get_node(^"Box/Name") as Control
	var menu := level.get_node(^"Box/Menu") as Control
	var target := level.get_node(^"Target") as Node3D
	var smoke_scene := get_tree().current_scene
	get_tree().root.add_child(level)
	get_tree().current_scene = level
	await _frames(3)
	var stacks: Dictionary = (ui.get(&"_hud") as Object).get(&"stacks")
	var plates: Node = ui.get(&"_plates")
	var foot_of := func(control: Control) -> Vector2:
		return control.get_global_rect().position + Vector2(control.size.x * 0.5, control.size.y)
	var over_target := (foot_of.call(name_plate) as Vector2).distance_to(camera.unproject_position(target.global_position + Vector3(0, 0.4, 0)))
	var moved := [gems.get_parent() == stacks["top_right"], name_plate.get_parent() == plates, over_target <= 3.0, _menus() == [menu], _focused(), level.get_node(^"Box").get_child_count()]
	ui.follow(name_plate, marker, Vector3(0, 0.4, 0))
	target.free()
	await _frames(3)
	var followed := [is_instance_valid(name_plate), -1.0]
	if is_instance_valid(name_plate):
		followed[1] = (foot_of.call(name_plate) as Vector2).distance_to(camera.unproject_position(marker.position + Vector3(0, 0.4, 0)))
	if is_instance_valid(menu):
		ui.close(menu)
	get_tree().current_scene = smoke_scene
	level.free()
	for part: Variant in [gems, name_plate]:
		if is_instance_valid(part):
			(part as Node).free()
	await _frames(3)
	if moved != [true, true, true, true, "Play", 0] or not followed[0] or followed[1] > 3.0 or not _menus().is_empty():
		return _fail("controls of a scene that place, follow, and open themselves as it is readied: placed, following, %f px from their node, open, with the focus on %s, and %d left in the scene: %s; told to follow another node, the name stayed %s and stands %f px from it" % [
			over_target, moved[4], moved[5], moved, followed[0], followed[1]])
	return true


## 26. A panel's line asked for again by its id as another kind gives way to a line of that kind in its place: a row
## where a chosen row and a button were, a thing to do where a text was, and a text where a row was.
func _panel_ids() -> bool:
	var shop := ui.panel("Shop")
	shop.item("sword", "Sword", 100)
	shop.button("buy", "Buy")
	shop.text("A fine shop", "note")
	shop.row("sword", "Sword", "Owned")
	shop.row("buy", "Bought", 1)
	shop.check("note", "Read the note", true)
	shop.text("Gold is heavy", "sword")
	var lines := []
	for line: Node in (shop.get(&"_column") as Node).get_children():
		if line == shop.get(&"_title"):
			continue
		if line is Label:
			lines.append("text " + (line as Label).text)
		elif line is HBoxContainer:
			lines.append("row " + (line.get_node(^"Text") as Label).text)
		else:
			lines.append(line.get_class())
	shop.free()
	if lines != ["text Gold is heavy", "row Bought", "row Read the note"]:
		return _fail("a panel's lines asked for again by their ids as other kinds are %s" % [lines])
	return true

# SPDX-License-Identifier: CC0-1.0
# The icons of WASD UI: line drawings by name, drawn at any size and in any color from the shapes in icon_shapes.gd.
# `WasdUi.icon("heart")` returns one; the words a game is likely to ask for, such as "health" or "gold", find an icon
# too.
extends RefCounted

const Shapes := preload("res://addons/wasd_ui/icon_shapes.gd")
const Frames := preload("res://addons/wasd_ui/ui_skin.gd")

## Words of games for icons that have another name.
const ALIASES: Dictionary[String, String] = {
	"health": "heart", "hp": "heart", "life": "heart", "lives": "heart", "heal": "heart-plus",
	"healing": "heart-plus", "armor": "shield", "armour": "shield", "defense": "shield", "defence": "shield",
	"block": "shield", "mana": "droplet", "mp": "droplet", "water": "droplet", "energy": "zap", "stamina": "zap",
	"lightning": "zap", "electricity": "zap", "fire": "flame", "burn": "flame", "heat": "flame", "ice": "snowflake",
	"cold": "snowflake", "frost": "snowflake", "poison": "biohazard", "toxic": "biohazard", "death": "skull",
	"dead": "skull", "kill": "skull", "kills": "skull", "enemy": "skull", "enemies": "skull", "boss": "crown",
	"king": "crown", "xp": "sparkles", "experience": "sparkles", "magic": "wand-sparkles", "spell": "wand-sparkles",
	"level": "chevrons-up", "level-up": "chevrons-up", "upgrade": "circle-plus", "rank": "medal", "gold": "coins",
	"coin": "coins", "money": "coins", "cash": "banknote", "currency": "coins", "price": "tag", "cost": "tag",
	"gems": "gem", "crystal": "gem", "crystals": "gem", "jewel": "gem", "shop": "store", "buy": "shopping-cart",
	"sell": "hand-coins", "inventory": "backpack", "bag": "backpack", "items": "backpack", "item": "package",
	"loot": "package-open", "chest": "package", "crate": "box", "quest": "scroll-text", "quests": "scroll-text",
	"mission": "scroll-text", "objective": "target", "objectives": "list-checks", "journal": "book-open",
	"lore": "book-open", "notes": "notebook-pen", "score": "star", "points": "star", "highscore": "trophy",
	"win": "trophy", "victory": "trophy", "achievement": "award", "reward": "gift", "time": "clock",
	"countdown": "timer", "stopwatch": "timer", "day": "sun", "night": "moon", "date": "calendar-days",
	"attack": "sword", "damage": "sword", "melee": "sword", "weapon": "sword", "weapons": "swords",
	"battle": "swords", "combat": "swords", "fight": "swords", "bow": "bow-arrow", "ranged": "bow-arrow",
	"arrow": "bow-arrow", "ammo": "crosshair", "ammunition": "crosshair", "aim": "crosshair", "gun": "crosshair",
	"shoot": "crosshair", "explosion": "bomb", "grenade": "bomb", "critical": "sparkle", "speed": "wind",
	"dash": "wind", "walk": "footprints", "steps": "footprints", "jump": "arrow-big-up", "strength": "hand-fist",
	"punch": "hand-fist", "grab": "hand-grab", "interact": "hand", "use": "hand", "wood": "trees", "lumber": "trees",
	"stone": "mountain", "rock": "mountain", "ore": "pickaxe", "mine": "pickaxe", "mining": "pickaxe",
	"iron": "anvil", "metal": "anvil", "craft": "hammer", "crafting": "hammer", "build": "hammer",
	"construction": "hard-hat", "repair": "wrench", "tools": "wrench", "food": "apple", "hunger": "drumstick",
	"meat": "beef", "bread": "wheat", "grain": "wheat", "farm": "wheat", "crops": "sprout", "seed": "sprout",
	"plant": "sprout", "grow": "sprout", "drink": "cup-soda", "thirst": "cup-soda", "potion": "flask-round",
	"elixir": "flask-round", "science": "flask-conical", "research": "microscope", "medicine": "pill",
	"medkit": "cross", "population": "users", "people": "users", "citizens": "users", "workers": "hard-hat",
	"villager": "user", "player": "user", "players": "users", "team": "users", "friend": "user-plus",
	"ally": "handshake", "trade": "handshake", "happiness": "face-slightly-smiling", "happy": "face-slightly-smiling",
	"smile": "face-slightly-smiling", "sad": "face-slightly-frowning", "angry": "face-angry", "mood": "face-neutral",
	"home": "house", "housing": "house", "base": "castle", "town": "building-complex", "city": "building-complex",
	"industry": "factory", "storage": "warehouse", "bank": "landmark", "temple": "church", "inn": "bed",
	"rest": "bed", "sleep": "bed", "electric": "plug-zap", "oil": "fuel", "gas": "fuel", "idea": "lightbulb",
	"hint": "lightbulb", "tip": "lightbulb", "tech": "cpu", "technology": "cpu", "computer": "monitor",
	"robot": "bot", "ai": "bot", "pet": "paw-print", "animal": "paw-print", "monster": "ghost", "spirit": "ghost",
	"boat": "sailboat", "vehicle": "car", "flight": "plane", "launch": "rocket", "world": "globe", "planet": "earth",
	"location": "map-pin", "waypoint": "map-pin", "marker": "map-pin", "minimap": "map", "direction": "compass",
	"north": "compass", "travel": "route", "weather": "cloud-sun", "rain": "cloud-rain", "storm": "cloud-lightning",
	"snow": "cloud-snow", "fog": "cloud-fog", "temperature": "thermometer", "sea": "waves-horizontal",
	"ocean": "waves-horizontal", "wave": "waves-horizontal", "forest": "trees", "tree": "tree-pine", "nature": "leaf",
	"camp": "tent", "campfire": "flame-kindling", "torch": "flashlight", "light": "lightbulb", "locked": "lock",
	"unlocked": "lock-open", "unlock": "lock-open", "secret": "eye-off", "stealth": "eye-off", "visible": "eye",
	"vision": "eye", "look": "eye", "detect": "radar", "alert": "triangle-exclamation-point",
	"warning": "triangle-exclamation-point", "danger": "triangle-exclamation-point", "error": "circle-x",
	"fail": "circle-x", "failed": "circle-x", "success": "circle-check", "done": "circle-check", "ok": "check",
	"yes": "check", "no": "x", "close": "x", "cancel": "x", "confirm": "check", "accept": "check",
	"help": "circle-question-mark", "question": "circle-question-mark", "unknown": "question-mark",
	"information": "info", "add": "plus", "remove": "minus", "new": "plus", "discard": "trash", "edit": "pencil",
	"rename": "pencil", "options": "settings", "config": "settings", "gear": "settings", "controls": "gamepad-2",
	"controller": "gamepad-2", "sound": "volume-2", "audio": "volume-2", "mute": "volume-x", "muted": "volume-x",
	"music": "eighth-note", "song": "eighth-note", "voice": "mic", "chat": "message-circle", "talk": "message-circle",
	"dialogue": "messages-square", "dialog": "messages-square", "message": "mail", "notification": "bell",
	"notifications": "bell", "news": "megaphone", "resume": "play", "start": "play", "continue": "play",
	"stop": "square", "restart": "rotate-ccw", "retry": "rotate-ccw", "reset": "rotate-ccw", "undo": "undo-2",
	"redo": "redo-2", "reload": "refresh-cw", "refresh": "refresh-cw", "loop": "repeat", "random": "dices",
	"dice": "dices", "luck": "clover", "chance": "dices", "next": "chevron-right", "previous": "chevron-left",
	"back": "arrow-left", "forward": "arrow-right", "up": "arrow-up", "down": "arrow-down", "left": "arrow-left",
	"right": "arrow-right", "exit": "log-out", "quit": "log-out", "leave": "log-out", "enter": "log-in",
	"join": "log-in", "door": "door-open", "portal": "orbit", "save-game": "save", "load": "folder-open",
	"open": "folder-open", "export": "upload", "import": "download", "screenshot": "camera", "photo": "camera",
	"picture": "image", "replay": "film", "online": "wifi", "network": "wifi", "multiplayer": "users",
	"language": "languages", "color": "palette", "paint": "brush", "skin": "swatch-book", "customize": "palette",
	"more": "ellipsis", "grid": "layout-grid", "zoom": "zoom-in", "find": "search", "favorite": "star",
	"favourite": "star", "like": "thumbs-up", "dislike": "thumbs-down", "stats": "chart-column",
	"statistics": "chart-column", "graph": "chart-line", "growth": "trending-up", "income": "trending-up",
	"profit": "trending-up", "loss": "trending-down", "decline": "trending-down", "tax": "percent",
	"capacity": "boxes", "cargo": "boxes", "delivery": "truck", "piece": "puzzle", "card": "spade", "cards": "spade",
	"chess": "chess-knight", "sport": "volleyball", "ball": "volleyball", "fitness": "dumbbell", "fishing": "anchor",
	"insect": "bug", "bones": "bone", "mind": "brain", "intelligence": "brain", "wisdom": "book-open",
	"skill": "sparkle", "skills": "sparkles", "ability": "sparkle", "abilities": "sparkles", "buff": "chevrons-up",
	"debuff": "chevrons-down", "shield-broken": "shield-off", "invincible": "shield-check",
	"radioactive": "radiation", "alarm": "siren", "police": "siren", "checkpoint": "flag",
	"finish": "flag-triangle-right", "race": "flag-triangle-right", "lap": "rotate-cw", "charge": "battery-charging",
	"pause-game": "pause", "mouse-click": "mouse-left", "window": "minimize", "brightness": "sun",
	"graphics": "monitor", "display": "monitor", "gameplay": "gamepad-2", "accessibility": "person-standing",
	"credits": "users", "about": "info",
}

## The most pictures kept: past it they are all drawn again when asked for.
const KEPT := 600

static var _pictures: Dictionary[String, ImageTexture] = {}


## Every icon's name, in the order of the alphabet.
static func names() -> PackedStringArray:
	var all := PackedStringArray(Shapes.SHAPES.keys())
	all.sort()
	return all


## The icon that a name or a word of a game means: "heart" for "heart", "health", "HP", and "Health". Empty if none.
static func find(word: String) -> String:
	var name := word.strip_edges().to_lower().replace(" ", "-").replace("_", "-")
	if Shapes.SHAPES.has(name):
		return name
	if ALIASES.has(name):
		return ALIASES[name]
	# One of several is as good a picture as one: "hearts" finds "heart".
	if name.ends_with("s") and name.length() > 3:
		var one := name.left(-1)
		if Shapes.SHAPES.has(one):
			return one
		if ALIASES.has(one):
			return ALIASES[one]
	return ""


## The names nearest to a word that has no icon, for the warning that says so: those that hold one of the word's own
## words, and those spelled much like it.
static func near(word: String) -> PackedStringArray:
	var name := word.strip_edges().to_lower().replace(" ", "-").replace("_", "-")
	var parts := name.split("-", false)
	var scored: Array[Array] = []
	for known: String in Shapes.SHAPES:
		var alike := known.similarity(name)
		for part: String in parts:
			if part.length() < 3:
				continue
			for own: String in known.split("-", false):
				if own.begins_with(part) or (own.length() >= 3 and part.begins_with(own)):
					alike += 0.5
		if alike > 0.45:
			scored.append([alike, known])
	scored.sort_custom(func(left: Array, right: Array) -> bool: return left[0] > right[0])
	var found := PackedStringArray()
	for pair: Array in scored.slice(0, 6):
		found.append(pair[1])
	return found


## The picture of an icon as an Image, `pixels` wide and high, in `color`. `stroke` is the width of its lines on the
## icon's grid of 24, `fill` fills the shapes its lines close, `blocky` draws it in large pixels, each `blocky` pixels
## wide, for looks made of them, and `shade` from 0 to 1 puts a dark line under the icon's own, for one that stands
## over the game itself. Where the project stretches its canvas the image holds more pixels than `pixels`. Null for a
## name that is not an icon's.
static func image(name: String, color: Color, pixels: int, stroke := 2.0, fill := false, blocky := 0, shade := 0.0) -> Image:
	if not Shapes.SHAPES.has(name) or pixels < 1:
		return null
	var ink := "#" + color.to_html(false)
	var shape: String = (Shapes.SHAPES[name] as String).replace("currentColor", ink)
	# A picture made of blocks is drawn whole, and what its color lets through is set on its blocks afterwards.
	var see := 1.0 if blocky > 0 else color.a
	var drawing := "<g fill='%s' stroke='%s' stroke-width='%s' stroke-linecap='round' stroke-linejoin='round'%s>%s</g>" % [
		ink if fill else "none", ink, String.num(stroke, 2), " opacity='%s'" % String.num(see, 3) if see < 1.0 else "", shape]
	var across := 24.0
	if shade > 0.0:
		# The dark line is wider than the icon's own, so the drawing takes a little less of its square.
		across = 27.0
		drawing = "<g transform='translate(1.5 1.5)'><g fill='none' stroke='#05060a' stroke-opacity='%s' stroke-width='%s' stroke-linecap='round' stroke-linejoin='round'>%s</g>%s</g>" % [
			String.num(shade * see, 3), String.num(stroke + 2.6, 2), (Shapes.SHAPES[name] as String).replace("currentColor", "#05060a"), drawing]
	return Frames.image(drawing, pixels, pixels, across, across, blocky, color.a)


## The picture of an icon as a texture, as `image()` describes it. Pictures are kept: asking twice gives the same one.
static func picture(name: String, color: Color, pixels: int, stroke := 2.0, fill := false, blocky := 0, shade := 0.0) -> ImageTexture:
	var key := "%s|%s|%d|%.2f|%s|%d|%.2f|%s" % [name, color.to_html(true), pixels, stroke, fill, blocky, shade, Frames.oversample]
	if _pictures.has(key):
		return _pictures[key]
	var drawn := image(name, color, pixels, stroke, fill, blocky, shade)
	if drawn == null:
		return null
	if _pictures.size() >= KEPT:
		_pictures.clear()
	var made := ImageTexture.create_from_image(drawn)
	if drawn.get_width() != pixels:
		made.set_size_override(Vector2i(pixels, pixels))
	_pictures[key] = made
	return made

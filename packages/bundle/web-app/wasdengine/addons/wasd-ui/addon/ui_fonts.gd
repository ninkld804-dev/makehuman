# SPDX-License-Identifier: CC0-1.0
# The typefaces of WASD UI: the font files in fonts/ beside this file, each loaded once, and cuts of them by weight
# and letter spacing. Every file is a variable font under the SIL Open Font License, whose text for each family is in
# licenses/. A family whose file is missing, as when a game deletes the ones it does not use, gives Godot's own font.
extends RefCounted

const FOLDER := "res://addons/wasd_ui/fonts/"
## The family whose letters stand in for the ones another family lacks, such as Cyrillic in Cinzel.
const WIDE := "Manrope"

static var _faces: Dictionary[String, Font] = {}
static var _cuts: Dictionary[String, FontVariation] = {}


## The font of a family by its file's name, such as "Manrope". `crisp` gives a copy drawn without smoothing, for faces
## made of pixels.
static func face(family: String, crisp := false) -> Font:
	var key := family + ("|crisp" if crisp else "")
	if _faces.has(key):
		return _faces[key]
	var file := _load(family)
	var made: Font = ThemeDB.fallback_font
	if file != null:
		if crisp:
			var sharp := FontFile.new()
			sharp.data = file.data
			sharp.antialiasing = TextServer.FONT_ANTIALIASING_NONE
			sharp.hinting = TextServer.HINTING_NONE
			sharp.subpixel_positioning = TextServer.SUBPIXEL_POSITIONING_DISABLED
			file = sharp
		var others: Array[Font] = []
		if family != WIDE:
			var wide := _load(WIDE)
			if wide != null:
				others.append(wide)
		others.append(ThemeDB.fallback_font)
		file.fallbacks = others
		made = file
	_faces[key] = made
	return made


## A cut of a font: `weight` from 100 to 1000, where 400 is regular and 700 bold, `spacing` in pixels between letters,
## and OpenType features by name, such as `{"tnum": 1}` for figures of one width. A font without a weight axis, as a
## game's own may be, is made bolder or left as it is.
static func cut(base: Font, weight: int, spacing := 0, features := {}) -> FontVariation:
	var key := "%d|%d|%d|%s" % [base.get_instance_id(), weight, spacing, features]
	if _cuts.has(key):
		return _cuts[key]
	var server := TextServerManager.get_primary_interface()
	var made := FontVariation.new()
	made.base_font = base
	var axis := server.name_to_tag("wght")
	var axes: Dictionary = base.get_supported_variation_list()
	if axes.has(axis):
		var range: Vector3i = axes[axis]
		made.variation_opentype = {axis: clampi(weight, range.x, range.y)}
	elif weight > 500:
		made.variation_embolden = (weight - 400) / 400.0 * 0.8
	made.spacing_glyph = spacing
	if not features.is_empty():
		var tags := {}
		var known: Dictionary = base.get_supported_feature_list()
		for feature: String in features:
			var tag := server.name_to_tag(feature)
			if known.has(tag):
				tags[tag] = features[feature]
		made.opentype_features = tags
	_cuts[key] = made
	return made


## Forgets the cuts, which hold on to the fonts they were made from: called when the game changes its own font.
static func forget() -> void:
	_cuts.clear()


static func _load(family: String) -> FontFile:
	var path := FOLDER + family + ".ttf"
	if ResourceLoader.exists(path):
		return load(path) as FontFile
	if FileAccess.file_exists(path):
		# A project that Godot has not imported yet still has the file itself.
		var file := FontFile.new()
		file.data = FileAccess.get_file_as_bytes(path)
		return file
	return null

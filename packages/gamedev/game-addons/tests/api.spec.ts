/**
 * What action api lists of a Godot add-on's GDScript: the scripts an agent reaches by name, those that the guide names
 * first, each with its public declarations, their types and defaults, the first sentence of their comments, and the
 * keys of constant dictionaries; the cuts that keep a list within its limit and the lines that name what they cut, at
 * exact and tiny limits; the GDScript forms it reads and the ones it leaves out; the copy it reads, the project's or
 * the catalog's, without the add-on's tests and examples; and every shipped WASD Engine add-on's list within the result
 * limit, with WASD FX's pinned.
 */
import { chmod, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  declarationList, declaresNames, readAddonSource, referencedScript, scriptDeclarationList, scriptFiles,
  type AddonSource, type ScriptSource,
} from '../src/api.ts'
import { loadCatalog } from '../src/catalog.ts'
import GameAddons from '../src/index.ts'
import type { GameAddon } from '../src/types.ts'
import { catalogEntries, PROJECT_GODOT, scratch, writeProject, type Scratch } from './fixtures.ts'
import { CATALOG_DIR } from './shipped-catalog.ts'

let dir: Scratch | undefined

afterEach(async () => {
  await dir?.cleanup()
  dir = undefined
})

/** An autoload that preloads two scripts, one under a public constant, with every kind of declaration. */
const FX = `# A comment that is not documentation.
class_name TestFxLibrary
extends Node

const Presets := preload("presets.gd")
const _Hidden := preload("hidden.gd")
## Effects of one name kept for use again.
const STORE_SIZE := 16
## The effects by name.
const EFFECTS := {
\t## Sparks off metal: a sword on a shield, a bullet on steel.
\t"sparks": {
\t\t"layers": [],
\t\t"light": {"color": Color(1.0, 0.8, 0.5), "energy": 2.0, "range": 3.0},
\t},
\t"smoke": {"looping": true},
\t"fire": {"looping": true},
}
## Other names for icons.
const ALIASES := {
\t"close": "x",
\t"ok": "check",
}

## Emitted when an effect is over. It fires once.
signal finished
signal hit(damage: int, at: Vector3)

enum Mode { WALK, RUN, _HIDDEN }
enum { LEFT, RIGHT }

## How brightly smoke is lit: 1 by day.
var light_level := -1.0
var target
var _cache := {}
@export var color := Color.WHITE
@export_enum("Small", "Large") var size: String = "Small"
@export_group("Look")
var tint: Color = Color(1, 1, 1)
var broken := (1 +
func after() -> void:
\tpass

## Plays an effect at a place in the world and returns it. Options: see below.
func play(effect: String, at: Vector3, options := {}) -> Node3D:
\treturn null

## Makes one.
static func make(size := 1.0) -> TestFxLibrary:
\treturn null

func _ready() -> void:
\tpass
`

/** A class with its \`extends\` on the \`class_name\` line, under an annotation. */
const BODY = `@tool
class_name TestBody extends CharacterBody3D
## Meters a second.
@export var speed := 4.0
func jump(height: float = 1.5) -> void:
\tpass
`

/** A script that {@link FX} preloads under a public constant. */
const PRESETS = `extends RefCounted
## A preset's look.
const LOOKS := {
\t## A bright day.
\t"day": {"sun": 1.0},  ## Noon.
\t## A dark night.
\t"night": {"sun": 0.1},
}
`

/** A script that only a private constant preloads, which no agent reaches by name. */
const HIDDEN = 'extends RefCounted\nvar nothing := 0\n'

/** The fixture add-on's scripts as the catalog's copy gives them, with its autoload. */
const SOURCE: AddonSource = {
  from: 'catalog',
  resFolder: 'res://addons/test_fx/',
  scripts: [
    { file: 'body.gd', text: BODY },
    { file: 'fx.gd', text: FX },
    { file: 'hidden.gd', text: HIDDEN },
    { file: 'presets.gd', text: PRESETS },
  ],
  autoloads: new Map([['fx.gd', 'TestFx']]),
}

const HEADING = 'What test-fx declares (names that start with _ are left out):'

/** {@link FX}'s whole list. */
const FX_WHOLE = [
  'fx.gd: autoload TestFx, class_name TestFxLibrary, extends Node',
  '  const STORE_SIZE := 16  # Effects of one name kept for use again.',
  '  const EFFECTS := …  # The effects by name.',
  '    "sparks"  # Sparks off metal: a sword on a shield, a bullet on steel.',
  '      light: {"color": Color(1.0, 0.8, 0.5), "energy": 2.0, "range": 3.0}',
  '    "smoke", "fire"',
  '  const ALIASES := …  # Other names for icons.',
  '    close: x, ok: check',
  '  signal finished  # Emitted when an effect is over.',
  '  signal hit(damage: int, at: Vector3)',
  '  enum Mode { WALK, RUN }',
  '  enum { LEFT, RIGHT }',
  '  var light_level := -1.0  # How brightly smoke is lit:',
  '  var target',
  '  @export var color := Color.WHITE',
  '  @export_enum("Small", "Large") var size: String = "Small"',
  '  var tint: Color = Color(1, 1, 1)',
  '  func after() -> void',
  '  func play(effect: String, at: Vector3, options := {}) -> Node3D  # Plays an effect at a place in the world and returns it.',
  '  static func make(size := 1.0) -> TestFxLibrary  # Makes one.',
].join('\n')

/** {@link BODY}'s whole list. */
const BODY_WHOLE = ['body.gd: class_name TestBody, extends CharacterBody3D', '  @export var speed := 4.0  # Meters a second.', '  func jump(height: float = 1.5) -> void'].join('\n')

/** {@link PRESETS}' whole list. */
const PRESETS_WHOLE = [
  'presets.gd: extends RefCounted, preloaded as Presets by fx.gd',
  '  const LOOKS := …  # A preset\'s look.',
  '    "day"  # A bright day.',
  '    "night"  # A dark night.',
].join('\n')

/** The fixture's whole list: 1,326 code points. */
const FULL = [HEADING, FX_WHOLE, BODY_WHOLE, PRESETS_WHOLE].join('\n')

/** {@link FX}'s declarations without comments, with the keys of its dictionaries and its exported properties. */
const FX_KEYS = [
  'fx.gd: autoload TestFx, class_name TestFxLibrary, extends Node',
  '  const STORE_SIZE := 16',
  '  const EFFECTS := …',
  '    "sparks"',
  '      light: {"color": Color(1.0, 0.8, 0.5), "energy": 2.0, "range": 3.0}',
  '    "smoke", "fire"',
  '  const ALIASES := …',
  '    close: x, ok: check',
  '  signal finished',
  '  signal hit(damage: int, at: Vector3)',
  '  enum Mode { WALK, RUN }',
  '  enum { LEFT, RIGHT }',
  '  var light_level := -1.0',
  '  var target',
  '  @export var color := Color.WHITE',
  '  @export_enum("Small", "Large") var size: String = "Small"',
  '  var tint: Color = Color(1, 1, 1)',
  '  func after() -> void',
  '  func play(effect: String, at: Vector3, options := {}) -> Node3D',
  '  static func make(size := 1.0) -> TestFxLibrary',
].join('\n')

/** {@link FX}'s declarations without comments, keys, and exported properties. */
const FX_SHORTEST = [
  'fx.gd: autoload TestFx, class_name TestFxLibrary, extends Node',
  '  const STORE_SIZE := 16',
  '  const EFFECTS := …',
  '  const ALIASES := …',
  '  signal finished',
  '  signal hit(damage: int, at: Vector3)',
  '  enum Mode { WALK, RUN }',
  '  enum { LEFT, RIGHT }',
  '  var light_level := -1.0',
  '  var target',
  '  var tint: Color = Color(1, 1, 1)',
  '  func after() -> void',
  '  func play(effect: String, at: Vector3, options := {}) -> Node3D',
  '  static func make(size := 1.0) -> TestFxLibrary',
].join('\n')

/** The line that ends a list of the fixture that names the scripts it shows without some of their lines. */
function shortened(names: string): string {
  return `Shortened to fit by leaving out comments, dictionary keys, or exported properties: ${names}; one script's whole list: game_addons action api, id test-fx, reference <script file>`
}

/** The line that ends a list of the fixture without its last two scripts, naming both. */
const LEFT_OUT = '… and 2 more scripts (body.gd, presets.gd): game_addons action api, id test-fx, reference <script file>'

/** The length of a text in Unicode code points. */
function codePoints(text: string): number {
  return Array.from(text).length
}

/** The fixture's script at a path, as action api finds the one that a reference names. */
function scriptAt(path: string): ScriptSource {
  const script = referencedScript(SOURCE, path)
  if (script === undefined) throw new Error(`The fixture has no script ${path}.`)
  return script
}

/** The fixture add-on as a catalog entry that ships its whole source under `test-fx/addon`, with the autoload TestFx. */
function fxEntry(): GameAddon {
  const { archive, ...withoutArchive } = catalogEntries()['test-camera'] as GameAddon
  expect(archive).toBeDefined()
  return {
    ...withoutArchive, id: 'test-fx',
    godot: { addonDir: 'test_fx', overlay: ['test-fx/addon'], autoloads: [{ name: 'TestFx', path: 'res://addons/test_fx/fx.gd' }] },
  }
}

describe('the declaration list of action api', () => {
  it('lists the scripts an agent reaches by name with their public declarations, types, defaults, and first comment sentences', () => {
    expect(declarationList('test-fx', SOURCE, Number.MAX_SAFE_INTEGER)).toBe(FULL)
    expect(codePoints(FULL)).toBe(1326)
    // The list keeps to the declarations, not to how the source spells them.
    expect(FULL).not.toMatch(/_HIDDEN|_cache|_ready|broken|hidden\.gd|not documentation|It fires once|see below/u)
  })

  it('drops the comment sentences of the longest script first and names the scripts it shortened, or says that some are when no name fits, at the exact limit and one below', () => {
    expect(declarationList('test-fx', SOURCE, 1326)).toBe(FULL)
    const shorter = [HEADING, FX_KEYS, BODY_WHOLE, PRESETS_WHOLE, shortened('fx.gd')].join('\n')
    expect(codePoints(shorter)).toBe(1209)
    expect(declarationList('test-fx', SOURCE, 1325)).toBe(shorter)
    expect(declarationList('test-fx', SOURCE, 1209)).toBe(shorter)
    expect(declarationList('test-fx', SOURCE, 1208)).toBe([
      HEADING,
      FX_KEYS,
      BODY_WHOLE,
      'presets.gd: extends RefCounted, preloaded as Presets by fx.gd',
      '  const LOOKS := …',
      '    "day", "night"',
      shortened('fx.gd, presets.gd'),
    ].join('\n'))
    // A 96-character path does not fit in a quarter of 873 beside the rest of its line.
    const file = `deep/${'nested/'.repeat(12)}long.gd`
    const steps = [0, 1, 2, 3, 4, 5, 6, 7]
    const long: AddonSource = {
      from: 'catalog',
      resFolder: 'res://addons/test_long/',
      scripts: [
        { file, text: `class_name Long\n${steps.map(step => `## Step number ${String(step)} of the long work, which takes a while.\nfunc step_${String(step)}() -> void:\n\tpass\n`).join('')}` },
        { file: 'short.gd', text: 'class_name Short\n## Runs.\nfunc run() -> void:\n\tpass\n' },
      ],
      autoloads: new Map(),
    }
    const heading = 'What test-long declares (names that start with _ are left out):'
    const whole = declarationList('test-long', long, 874)
    expect(codePoints(whole)).toBe(874)
    expect(whole).toBe(declarationList('test-long', long, Number.MAX_SAFE_INTEGER))
    expect(declarationList('test-long', long, 873)).toBe([
      heading,
      `${file}: class_name Long`,
      ...steps.map(step => `  func step_${String(step)}() -> void`),
      'short.gd: class_name Short',
      '  func run() -> void  # Runs.',
      'Shortened to fit by leaving out comments, dictionary keys, or exported properties: some scripts above; one script\'s whole list: game_addons action api, id test-long, reference <script file>',
    ].join('\n'))
  })

  it('drops the keys of constant dictionaries and then exported properties, says when it shortened every script, and then names the scripts that do not fit', () => {
    const shortest = [
      HEADING,
      FX_SHORTEST,
      'body.gd: class_name TestBody, extends CharacterBody3D',
      '  func jump(height: float = 1.5) -> void',
      'presets.gd: extends RefCounted, preloaded as Presets by fx.gd',
      '  const LOOKS := …',
      shortened('every script above'),
    ].join('\n')
    expect(codePoints(shortest)).toBe(873)
    expect(declarationList('test-fx', SOURCE, 873)).toBe(shortest)
    expect(declarationList('test-fx', SOURCE, 872)).toBe([HEADING, FX_SHORTEST, LEFT_OUT, shortened('fx.gd')].join('\n'))
  })

  it('shows as many of the first script\'s declarations as fit with where the rest are, names the other scripts while they fit, and cuts only the heading at a tiny limit', () => {
    const first = [
      HEADING,
      ...FX_SHORTEST.split('\n').slice(0, -1),
      '… and 3 more declarations of fx.gd: read them in res://addons/test_fx/fx.gd',
      LEFT_OUT,
    ].join('\n')
    expect(codePoints(first)).toBe(640)
    expect(declarationList('test-fx', SOURCE, 787)).toBe(first)
    expect(declarationList('test-fx', SOURCE, 640)).toBe(first)
    // The line that names the scripts left out gets a quarter of the limit: both names at 412, one at 411, none at 375.
    const four = [HEADING, ...FX_SHORTEST.split('\n').slice(0, 5), '… and 11 more declarations of fx.gd: read them in res://addons/test_fx/fx.gd'].join('\n')
    expect(declarationList('test-fx', SOURCE, 412)).toBe(`${four}\n${LEFT_OUT}`)
    expect(declarationList('test-fx', SOURCE, 411)).toBe(`${four}\n… and 2 more scripts (body.gd, …): game_addons action api, id test-fx, reference <script file>`)
    expect(declarationList('test-fx', SOURCE, 375)).toBe(`${four}\n… and 2 more scripts: game_addons action api, id test-fx, reference <script file>`)
    expect(declarationList('test-fx', SOURCE, 290)).toBe([
      HEADING,
      'fx.gd: autoload TestFx, class_name TestFxLibrary, extends Node',
      '… and 15 more declarations of fx.gd: read them in res://addons/test_fx/fx.gd',
      '… and 2 more scripts: game_addons action api, id test-fx, reference <script file>',
    ].join('\n'))
    expect(declarationList('test-fx', SOURCE, 282)).toBe(HEADING)
    expect(declarationList('test-fx', SOURCE, 10)).toBe('What test-')
    for (const limit of [1, 10, 61, 62, 200, 282, 283, 290, 375, 411, 412, 639, 640, 787, 788, 872, 873, 1000, 1208, 1209, 1325]) {
      expect(codePoints(declarationList('test-fx', SOURCE, limit)), String(limit)).toBeLessThanOrEqual(limit)
    }
    // One declaration that does not fit is counted as one.
    const one: AddonSource = {
      from: 'catalog',
      resFolder: 'res://addons/test_one/',
      scripts: [{ file: 'one.gd', text: 'class_name One\nfunc short() -> void:\n\tpass\nfunc long_one(first_parameter: int, second_parameter: String, third_parameter: Vector3, fourth: Array) -> Dictionary:\n\treturn {}\n' }],
      autoloads: new Map(),
    }
    expect(codePoints(declarationList('test-one', one, 8192))).toBe(227)
    expect(declarationList('test-one', one, 226)).toBe('What test-one declares (names that start with _ are left out):\none.gd: class_name One\n  func short() -> void\n… and 1 more declaration of one.gd: read it in res://addons/test_one/one.gd')
  })

  it('puts first the scripts whose autoload name, class_name, or preloading constant the guide has as a word, so that a list too long leaves out the others', () => {
    // TestBodyPart is a word of its own, not the name TestBody.
    expect(declarationList('test-fx', SOURCE, Number.MAX_SAFE_INTEGER, 'Add a `TestBody` node.')).toBe([HEADING, BODY_WHOLE, FX_WHOLE, PRESETS_WHOLE].join('\n'))
    expect(declarationList('test-fx', SOURCE, Number.MAX_SAFE_INTEGER, 'TestBodyPart')).toBe(FULL)
    expect(declarationList('test-fx', SOURCE, Number.MAX_SAFE_INTEGER, 'Read TestFx.Presets.LOOKS.')).toBe([HEADING, FX_WHOLE, PRESETS_WHOLE, BODY_WHOLE].join('\n'))
    expect(declarationList('test-fx', SOURCE, Number.MAX_SAFE_INTEGER, 'Presets and TestBody')).toBe([HEADING, BODY_WHOLE, PRESETS_WHOLE, FX_WHOLE].join('\n'))
    expect(declarationList('test-fx', SOURCE, 450, 'TestBody'))
      .toBe([HEADING, BODY_WHOLE, '… and 2 more scripts (fx.gd, presets.gd): game_addons action api, id test-fx, reference <script file>'].join('\n'))
  })

  it('lists one script by its path or its res:// path, also one that no name reaches, in full or shortened to fit with where the rest is', () => {
    expect(scriptFiles(SOURCE)).toEqual(['body.gd', 'fx.gd', 'hidden.gd', 'presets.gd'])
    expect(referencedScript(SOURCE, 'res://addons/test_fx/presets.gd')?.file).toBe('presets.gd')
    expect(referencedScript(SOURCE, './presets.gd')?.file).toBe('presets.gd')
    expect(referencedScript(SOURCE, 'missing.gd')).toBeUndefined()
    expect(scriptDeclarationList('test-fx', SOURCE, scriptAt('presets.gd'), 8192)).toBe(['What presets.gd of test-fx declares (names that start with _ are left out):', PRESETS_WHOLE].join('\n'))
    expect(scriptDeclarationList('test-fx', SOURCE, scriptAt('hidden.gd'), 8192))
      .toBe('What hidden.gd of test-fx declares (names that start with _ are left out):\nhidden.gd: extends RefCounted\n  var nothing := 0')
    const heading = 'What fx.gd of test-fx declares (names that start with _ are left out):'
    const whole = [heading, FX_WHOLE].join('\n')
    expect(codePoints(whole)).toBe(1036)
    expect(scriptDeclarationList('test-fx', SOURCE, scriptAt('fx.gd'), 1036)).toBe(whole)
    expect(scriptDeclarationList('test-fx', SOURCE, scriptAt('fx.gd'), 1035))
      .toBe([heading, FX_KEYS, 'Shortened to fit by leaving out comments, dictionary keys, or exported properties; read them in res://addons/test_fx/fx.gd'].join('\n'))
    expect(scriptDeclarationList('test-fx', SOURCE, scriptAt('fx.gd'), 300))
      .toBe([heading, ...FX_SHORTEST.split('\n').slice(0, 5), '… and 11 more declarations of fx.gd: read them in res://addons/test_fx/fx.gd'].join('\n'))
    for (const limit of [1, 70, 71, 133, 209, 210, 300, 1035]) {
      expect(codePoints(scriptDeclarationList('test-fx', SOURCE, scriptAt('fx.gd'), limit)), String(limit)).toBeLessThanOrEqual(limit)
    }
  })

  it('reads GDScript that it does not understand without throwing, leaving out what it cannot read', () => {
    const odd: AddonSource = {
      ...SOURCE,
      scripts: [{ file: 'odd.gd', text: 'class_name Odd\nfunc (:\nconst TABLE := {\n\t"a": [1, 2,\nsignal done\nvar text := "never closed\n' }],
      autoloads: new Map(),
    }
    expect(declarationList('test-odd', odd, 8192)).toBe('What test-odd declares (names that start with _ are left out):\nodd.gd: class_name Odd\n  signal done')
    const none: AddonSource = { ...SOURCE, scripts: [{ file: 'plugin.gd', text: '@tool\nextends EditorPlugin\n' }], autoloads: new Map() }
    expect(declarationList('test-tool', none, 8192)).toBe('What test-tool declares (names that start with _ are left out):\nNo script of test-tool has a class_name, an autoload, or a preload under a constant of one that has; its guide says how to use it.')
    expect(declarationList('test-tool', none, 10)).toBe('What test-')
    for (const limit of [1, 63, 64, 100, 199, 200]) expect(codePoints(declarationList('test-tool', none, limit)), String(limit)).toBeLessThanOrEqual(limit)
    expect(declaresNames(none)).toBe(false)
    expect(declaresNames(SOURCE)).toBe(true)
    expect(declaresNames({ ...none, scripts: [{ file: 'body.gd', text: BODY }] })).toBe(true)
  })

  it('reads backslash continuations, strings over several lines or with escaped quotes, inner classes, static variables, and preloads by path, and leaves out private names', () => {
    const forms = `class_name Forms
## Made from parts.
static func make(a: int, \\
\t\tb: int) -> Array:
\treturn []
func chunk(a: int, count: int) \\
\t\t-> Node:
\treturn null
const SHADER := """
shader_type spatial;
func fake() -> void:
"""
var label := "a \\"quoted\\" word"
const BY_ID := {
\t1: "one",
\t2: "two",
}
const SHORT := {1: "one"}
const KEYS := {
\t"move": "w, a",
\t"jump": "space",
\t"a:b": "c",
}
class Inner extends Node:
\tvar inside := 1
class _Private:
\tpass
enum _Hidden { A, B }
static var count := 0
var broken := [1,
@export var after := 2
`
    const loader = [
      'class_name Loader',
      'const Inside := preload("res://addons/test_forms/sub/inside.gd")',
      'const Outside := preload("res://addons/other/outside.gd")',
      'const Up := preload("../up.gd")',
      'const Scene := preload("scene.tscn")',
    ].join('\n')
    const source: AddonSource = {
      from: 'catalog',
      resFolder: 'res://addons/test_forms/',
      scripts: [
        { file: 'forms.gd', text: forms },
        { file: 'loader.gd', text: `${loader}\n` },
        { file: 'sub/inside.gd', text: 'extends Node\nconst Sibling := preload("sibling.gd")\nconst Back := preload("../loader.gd")\nfunc inside() -> void:\n\tpass\n' },
        { file: 'sub/sibling.gd', text: 'extends Node\nfunc sibling() -> void:\n\tpass\n' },
      ],
      autoloads: new Map(),
    }
    expect(declarationList('test-forms', source, 8192)).toBe([
      'What test-forms declares (names that start with _ are left out):',
      'forms.gd: class_name Forms',
      '  static func make(a: int, b: int) -> Array  # Made from parts.',
      '  func chunk(a: int, count: int) -> Node',
      // A string over several lines is the constant's value, so the function inside it is no declaration.
      '  const SHADER := …',
      '  var label := "a \\"quoted\\" word"',
      // Keys that are not strings name nothing; a short dictionary shows whole.
      '  const BY_ID := …',
      '  const SHORT := {1: "one"}',
      '  const KEYS := …',
      // A pair's part with a comma or a colon is quoted.
      '    move: "w, a", jump: space, "a:b": c',
      '  class Inner extends Node',
      '  static var count := 0',
      // The annotation after an unclosed bracket starts a declaration of its own.
      '  @export var after := 2',
      'loader.gd: class_name Loader',
      // A preload of a script outside the add-on's folder, or of another kind of file, is a plain constant.
      '  const Outside := preload("res://addons/other/outside.gd")',
      '  const Up := preload("../up.gd")',
      '  const Scene := preload("scene.tscn")',
      'sub/inside.gd: extends Node, preloaded as Inside by loader.gd',
      '  func inside() -> void',
      'sub/sibling.gd: extends Node, preloaded as Sibling by sub/inside.gd',
      '  func sibling() -> void',
    ].join('\n'))
  })

  it('reads the project\'s copy with the autoloads its project.godot registers, else the catalog\'s own copy, without tests and examples', async () => {
    dir = await scratch('api')
    const catalogDir = join(dir.root, 'catalog')
    const files: ReadonlyArray<readonly [string, string]> = [['fx.gd', FX], ['tests/test_fx.gd', 'class_name TestOfFx\n'], ['examples/demo.gd', 'class_name Demo\n']]
    for (const [file, text] of files) {
      await mkdir(join(catalogDir, 'test-fx', 'addon', file, '..'), { recursive: true })
      await writeFile(join(catalogDir, 'test-fx', 'addon', file), text)
    }
    const camera = catalogEntries()['test-camera'] as GameAddon
    const addon = fxEntry()
    const fromCatalog = await readAddonSource(addon, catalogDir, undefined)
    expect(fromCatalog?.from).toBe('catalog')
    expect(fromCatalog === undefined ? [] : scriptFiles(fromCatalog)).toEqual(['fx.gd'])
    // A project without the add-on's folder reads the catalog's copy too.
    const project = await writeProject(join(dir.root, 'game'), `${PROJECT_GODOT}\n[autoload]\n\nBodies="*res://addons/test_fx/body.gd"\n`)
    expect((await readAddonSource(addon, catalogDir, project))?.from).toBe('catalog')
    await mkdir(join(project, 'addons', 'test_fx', 'demo'), { recursive: true })
    await writeFile(join(project, 'addons', 'test_fx', 'body.gd'), 'extends Node\nfunc spawn() -> void:\n\tpass\n')
    await writeFile(join(project, 'addons', 'test_fx', 'demo', 'demo.gd'), 'class_name Demo\n')
    const fromProject = await readAddonSource(addon, catalogDir, project)
    expect(fromProject?.from).toBe('project')
    expect(fromProject === undefined ? '' : declarationList('test-fx', fromProject, 8192)).toBe(`${HEADING}\nbody.gd: autoload Bodies, extends Node\n  func spawn() -> void`)
    // An add-on that comes as a download has no copy to read outside a project that has it.
    expect(await readAddonSource(camera, catalogDir, undefined)).toBeUndefined()
    expect(await readAddonSource(catalogEntries()['test-trees'] as GameAddon, catalogDir, project)).toBeUndefined()
  })
  it('reads a project\'s copy without byte order marks, with the catalog\'s autoloads and the first name project.godot gives a script of the add-on', async () => {
    dir = await scratch('api-project')
    const autoloads = '[autoload]\n\nOutside="*res://addons/other/thing.gd"\nFirst="*res://addons/test_fx/body.gd"\nSecond="*res://addons/test_fx/body.gd"\nRenamed="*res://addons/test_fx/fx.gd"\n'
    const project = await writeProject(join(dir.root, 'game'), `${PROJECT_GODOT}\n${autoloads}`)
    const folder = join(project, 'addons', 'test_fx')
    await mkdir(folder, { recursive: true })
    // Godot reads a script that starts with a byte order mark, which some editors write.
    await writeFile(join(folder, 'fx.gd'), '\uFEFF## How fast effects play.\nconst SPEED := 2.0\n')
    await writeFile(join(folder, 'body.gd'), 'extends Node\nfunc spawn() -> void:\n\tpass\n')
    await writeFile(join(folder, 'bom.gd'), '\uFEFFclass_name Bom\nfunc go() -> void:\n\tpass\n')
    const source = await readAddonSource(fxEntry(), join(dir.root, 'catalog'), project)
    expect(source?.scripts.map(script => script.text.startsWith('\uFEFF'))).toEqual([false, false, false])
    const fx = ['fx.gd: autoload TestFx', '  const SPEED := 2.0  # How fast effects play.']
    const bom = ['bom.gd: class_name Bom', '  func go() -> void']
    expect(source === undefined ? '' : declarationList('test-fx', source, 8192)).toBe([HEADING, 'body.gd: autoload First, extends Node', '  func spawn() -> void', ...fx, ...bom].join('\n'))
    expect(source === undefined ? false : declaresNames({ ...source, scripts: source.scripts.filter(script => script.file === 'bom.gd'), autoloads: new Map() })).toBe(true)
    // Without project.godot, only the catalog names autoloads.
    await writeFile(join(project, 'project.godot'), PROJECT_GODOT)
    const unnamed = await readAddonSource(fxEntry(), join(dir.root, 'catalog'), project)
    expect(unnamed === undefined ? '' : declarationList('test-fx', unnamed, 8192)).toBe([HEADING, ...fx, ...bom].join('\n'))
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('lists the other scripts of a copy when one cannot be read', async () => {
    dir = await scratch('api-unreadable')
    const project = await writeProject(join(dir.root, 'game'))
    const folder = join(project, 'addons', 'test_fx')
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, 'body.gd'), BODY)
    await writeFile(join(folder, 'locked.gd'), 'class_name Locked\nfunc open() -> void:\n\tpass\n')
    await chmod(join(folder, 'locked.gd'), 0o000)
    const source = await readAddonSource(fxEntry(), join(dir.root, 'catalog'), project)
    expect(source === undefined ? [] : scriptFiles(source)).toEqual(['body.gd'])
    expect(source === undefined ? '' : declarationList('test-fx', source, 8192)).toBe([HEADING, BODY_WHOLE].join('\n'))
  })
})

/** The shipped catalog. */
const catalog = await loadCatalog(CATALOG_DIR)

/** The `resultChars` of the plugin's default Config, which the shipped results spec holds to the profiles' pruner threshold. */
const RESULT_CHARS = GameAddons.Config({ catalogDir: '/unused/catalog', dataRoot: '/unused/data', blenderStore: '/unused/store' }).resultChars

describe('the declaration lists of the shipped catalog', () => {
  /** The Godot add-ons whose whole source the catalog ships, which WASD Engine writes. */
  const own = catalog.entries.filter(entry => entry.godot?.overlay !== undefined && entry.archive === undefined)

  it('lists every add-on whose source the catalog ships within the result limit', async () => {
    expect(own.length).toBeGreaterThan(10)
    for (const entry of own) {
      const source = await readAddonSource(entry, CATALOG_DIR, undefined)
      expect(source, entry.id).toBeDefined()
      if (source === undefined) continue
      const list = declarationList(entry.id, source, RESULT_CHARS)
      expect(list.split('\n')[0], entry.id).toBe(`What ${entry.id} declares (names that start with _ are left out):`)
      expect(list, entry.id).not.toContain('No script of')
      expect(codePoints(list), entry.id).toBeLessThanOrEqual(RESULT_CHARS)
      expect(declaresNames(source), entry.id).toBe(true)
    }
  })

  it('pins the list of WASD FX, whose effects come with their comments and lights', async () => {
    const fx = catalog.get('wasd-fx')
    const source = fx === undefined ? undefined : await readAddonSource(fx, CATALOG_DIR, undefined)
    expect(source).toBeDefined()
    if (source === undefined) return
    expect(declarationList('wasd-fx', source, RESULT_CHARS)).toMatchSnapshot('wasd-fx')
  })
})

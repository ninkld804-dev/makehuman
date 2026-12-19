/**
 * A Godot project's multiplayer setup: the WASD Multiplayer add-on in `res://addons/wasd_multiplayer/`, which this
 * package ships in its `addon/wasd_multiplayer/` folder, its `WasdMultiplayer` autoload and editor plugin in
 * `project.godot`, and the add-on's configuration `res://wasd_multiplayer.cfg`, whose `[wasd]` section names the
 * mode (`player_hosted` or `dedicated`), the most players, the site's origins, and the released game's id; a read
 * takes them over the same keys under `wasd_multiplayer/config/` in Project Settings, as the add-on does. Edits of
 * `project.godot` change only the two keys they own, and edits of `res://wasd_multiplayer.cfg` only the `[wasd]` keys
 * WASD Engine writes; both keep every other line byte for byte. The setup installs the add-on and a release brings an
 * older, unchanged copy up to date; neither overwrites an example or Markdown file the game changed, and neither writes
 * through a link in the add-on's folder, nor through `addons/` or the add-on's folder when that is a link leading
 * outside the project, where the setup reads nothing and a release only the version that `plugin.cfg` names
 * ({@link linkedFolder}). The setup replaces the add-on's own files whatever their changes, and first keeps the
 * ones the game changed in a backup folder of the add-on ({@link ADDON_BACKUPS_DIR}); its refusals are
 * {@link MultiplayerSetupError}s.
 * @module @deepseek-ai/dsh-wasd-plugins/src/multiplayer-project
 */
import { constants } from 'node:fs'
import { copyFile, lstat, mkdir, readdir, readFile, readlink, realpath, rename, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { addonFileDigest, isShippedAddonFile, shippedAddonHas } from './multiplayer-addon-files.ts'
import { STATE_DIR, writeWhole } from './state.ts'

/** The add-on's folder inside a project. */
export const ADDON_DIR = 'addons/wasd_multiplayer'

/** The add-on's autoload name. */
export const AUTOLOAD_NAME = 'WasdMultiplayer'

/** The add-on's main script, as a path in its folder. */
const MAIN_SCRIPT = 'wasd_multiplayer.gd'

/** The add-on's autoload value in `project.godot`: a singleton of the add-on's main script. */
export const AUTOLOAD_VALUE = `"*res://${ADDON_DIR}/${MAIN_SCRIPT}"`

/** The add-on's editor plugin. */
export const PLUGIN_PATH = `res://${ADDON_DIR}/plugin.cfg`

/** The add-on's configuration file inside a project. */
export const CONFIG_FILE = 'wasd_multiplayer.cfg'

/**
 * Project-relative folder of the add-on's backups: one folder per setup that replaced files of the add-on that the game
 * had changed, beside the game add-ons' backups.
 */
export const ADDON_BACKUPS_DIR = `${STATE_DIR}/backups/wasd_multiplayer`

/** The two ways a game goes online. */
export const MULTIPLAYER_MODES = ['player_hosted', 'dedicated'] as const

/** One of {@link MULTIPLAYER_MODES}. */
export type MultiplayerMode = (typeof MULTIPLAYER_MODES)[number]

/**
 * Who hears whom in a game's voice chat: everyone in the session, the players of one party (a team or a squad), or the
 * players near each other.
 */
export const VOICE_MODES = ['lobby', 'party', 'proximity'] as const

/** One of {@link VOICE_MODES}. */
export type VoiceMode = (typeof VOICE_MODES)[number]

/**
 * A game's multiplayer configuration: the `[wasd]` section of `res://wasd_multiplayer.cfg`, or, as the add-on reads it
 * ({@link readMultiplayerConfig}), that section over the same keys under `wasd_multiplayer/config/` in Project Settings.
 */
export interface MultiplayerConfig {
  /** How the game goes online. */
  readonly mode: MultiplayerMode
  /** Most players in one session or on one server. */
  readonly maxPlayers: number
  /** Origin of the site's API, such as `https://app.wasdengine.com`. */
  readonly apiOrigin: string
  /** Origin of the site's pages, where players sign in. */
  readonly appOrigin: string
  /** The released game's id on the site; empty before the first release. */
  readonly gameId: string
  /** The release the build belongs to; 0 for builds that were never released. */
  readonly version: number
  /**
   * The game's voice chat: its {@link VoiceMode}, or `''` for none. Undefined leaves the file's `voice` key as it is. A
   * key reads as the add-on reads it ({@link voiceOf}), and a configuration without the key, or with an empty one,
   * reads as undefined.
   */
  readonly voice?: VoiceMode | ''
  /** In proximity mode, whether the players of one party also hear each other at any distance; undefined leaves the key as it is. */
  readonly voicePartyRadio?: boolean
  /**
   * Whether voice chat turns on by itself as a player's game hosts or joins (`voice_auto_start`); undefined leaves the
   * key as it is, and a configuration without the key, or with a value other than a boolean, reads as undefined.
   */
  readonly voiceAutoStart?: boolean
  /**
   * The input action players hold to talk, or `''` for an open microphone (`voice_push_to_talk`); undefined leaves the
   * key as it is, and a configuration without the key reads as undefined.
   */
  readonly voicePushToTalk?: string
}

const SECTION_LINE = /^\[([^\]\r\n]+)\]\s*$/u
const KEY_LINE = /^([^=;\s[][^=]*?)\s*=(.*)$/u

/** The `project.godot` section of the add-on's Project Settings, which holds `wasd_multiplayer/config/<key>` as `config/<key>`. */
const SETTINGS_SECTION = 'wasd_multiplayer'

/** The start of the add-on's keys in {@link SETTINGS_SECTION}. */
const SETTINGS_PREFIX = 'config/'

/**
 * Read a Godot ConfigFile value this package writes: a quoted string, an integer, or a boolean.
 * @param value - the text after `=`.
 * @returns the string, the number, or the boolean, or undefined for another kind of value.
 */
function configValue(value: string): string | number | boolean | undefined {
  const text = value.trim()
  const quoted = /^"((?:[^"\\]|\\.)*)"$/u.exec(text)
  if (quoted !== null) return (quoted[1] as string).replace(/\\(.)/gu, '$1')
  if (text === 'true' || text === 'false') return text === 'true'
  return /^-?\d+$/u.test(text) ? Number(text) : undefined
}

function quote(text: string): string {
  return `"${text.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`
}

/**
 * Each key's value text in the sections of one name of a ConfigFile, such as `project.godot`; a key's last line wins,
 * as Godot reads the file.
 * @param text - the file's text.
 * @param name - the sections' name.
 * @param prefix - the start of the keys to take, which their names in the result leave out.
 * @returns each key's text after `=`, trimmed.
 */
function sectionTexts(text: string, name: string, prefix = ''): Map<string, string> {
  const texts = new Map<string, string>()
  let section = ''
  for (const raw of text.split(/\r?\n/u)) {
    const header = SECTION_LINE.exec(raw)
    if (header !== null) {
      section = (header[1] as string).trim()
      continue
    }
    const item = section === name ? KEY_LINE.exec(raw) : null
    const key = item === null ? '' : (item[1] as string).trim()
    if (item !== null && key.startsWith(prefix)) texts.set(key.slice(prefix.length), (item[2] as string).trim())
  }
  return texts
}

/**
 * Parse the `[wasd]` section of `res://wasd_multiplayer.cfg`.
 * @param text - the file's text.
 * @returns the configuration, or undefined when the file has no usable mode.
 */
export function parseMultiplayerConfig(text: string): MultiplayerConfig | undefined {
  return configOf(sectionTexts(text, 'wasd'))
}

/**
 * The configuration that the add-on's keys give.
 * @param texts - each key's value text.
 * @returns the configuration, or undefined without a usable mode.
 */
function configOf(texts: ReadonlyMap<string, string>): MultiplayerConfig | undefined {
  const value = (key: string): string | number | boolean | undefined => {
    const text = texts.get(key)
    return text === undefined ? undefined : configValue(text)
  }
  const mode = value('mode')
  if (mode !== 'player_hosted' && mode !== 'dedicated') return undefined
  // As the add-on's int() reads a value: a fraction without its fractional part, and text as String.to_int() reads it.
  const number = (key: string, fallback: number): number => {
    const found = value(key)
    if (typeof found === 'number') return found
    if (typeof found === 'string') return textInt(found)
    if (typeof found === 'boolean') return Number(found)
    const text = texts.get(key)?.trim() ?? ''
    return /^-?\d+(?:\.\d*)?(?:e[-+]?\d+)?$/iu.test(text) ? Math.trunc(Number(text)) : fallback
  }
  const string = (key: string): string => {
    const found = value(key)
    return typeof found === 'string' ? found : ''
  }
  // The add-on reads any value of the key as text, a fraction too.
  const voice = value('voice') ?? (texts.get('voice') || undefined)
  const radio = value('voice_party_radio')
  const autoStart = value('voice_auto_start')
  const talk = value('voice_push_to_talk') ?? texts.get('voice_push_to_talk')
  return {
    mode,
    maxPlayers: number('max_players', 8),
    apiOrigin: string('api_origin'),
    appOrigin: string('app_origin'),
    gameId: string('game_id'),
    version: number('version', 0),
    ...voice === undefined ? {} : { voice: voiceOf(voice) },
    ...typeof radio !== 'boolean' ? {} : { voicePartyRadio: radio },
    ...typeof autoStart !== 'boolean' ? {} : { voiceAutoStart: autoStart },
    // As the add-on's str() reads the value, without the spaces around it.
    ...talk === undefined ? {} : { voicePushToTalk: String(talk).trim() },
  }
}

/**
 * The integer that Godot's `String.to_int()` reads from a text: its digits before the first `.`, negative for each `-`
 * that precedes them.
 * @param text - the text.
 * @returns the integer, 0 for a text without digits.
 */
function textInt(text: string): number {
  const end = text.indexOf('.')
  let integer = 0
  let sign = 1
  for (const char of end < 0 ? text : text.slice(0, end)) {
    if (char >= '0' && char <= '9') integer = integer * 10 + Number(char)
    else if (integer === 0 && char === '-') sign = -sign
  }
  return integer * sign
}

/**
 * The voice chat that the add-on's `config.gd` gives a game for a `voice` value of its configuration: none for an
 * empty value, `none`, or `off`, the {@link VoiceMode} that the value names, and lobby voice, with a warning, for any
 * other value, such as a misspelt mode, `true`, or `1`. Case and surrounding spaces do not count.
 * @param value - the value, as {@link configValue} reads it, or the text of one that it reads none from, such as `1.5`.
 * @returns the mode, or `''` for none.
 */
function voiceOf(value: string | number | boolean): VoiceMode | '' {
  const text = String(value).trim().toLowerCase()
  if (text === '' || text === 'none' || text === 'off') return ''
  return isVoiceMode(text) ? text : 'lobby'
}

/**
 * Whether a text names a {@link VoiceMode}.
 * @param text - the text.
 * @returns true for `lobby`, `party`, and `proximity`.
 */
export function isVoiceMode(text: string): text is VoiceMode {
  return (VOICE_MODES as readonly string[]).includes(text)
}

/**
 * The first add-on version whose voice chat turns on by itself as a player's game hosts or joins (`voice_auto_start`)
 * and talks with an open microphone (`voice_push_to_talk` `""`). Before it, voice chat stayed off until the game turned
 * it on, and players talked while holding `voice_talk`.
 */
export const VOICE_ON_VERSION = '1.5.0'

/** The voice keys that keep a game's voice chat as an add-on before {@link VOICE_ON_VERSION} ran it ({@link earlierVoiceKeys}). */
export type EarlierVoice = Pick<MultiplayerConfig, 'voiceAutoStart' | 'voicePushToTalk'>

/**
 * The voice keys that keep a game's voice chat as its add-on before {@link VOICE_ON_VERSION} ran it, for a copy of the
 * shipped add-on over that one: `voice_auto_start=false` and `voice_push_to_talk="voice_talk"`, each unless the
 * configuration sets it, so that the game's code, written for voice chat that the game turns on and for push-to-talk,
 * still fits it.
 * @param config - the project's configuration before the copy.
 * @param version - the version the project's add-on named, or undefined when it named none.
 * @returns the keys; none when the configuration names no voice chat, or the add-on is {@link VOICE_ON_VERSION} or later.
 */
export function earlierVoiceKeys(config: MultiplayerConfig | undefined, version: string | undefined): EarlierVoice {
  if (config?.voice === undefined || config.voice === '') return {}
  if (version !== undefined && !olderAddonVersion(version, VOICE_ON_VERSION)) return {}
  return {
    ...config.voiceAutoStart === undefined ? { voiceAutoStart: false } : {},
    ...config.voicePushToTalk === undefined ? { voicePushToTalk: 'voice_talk' } : {},
  }
}

/**
 * What a setup's or a release's result says once it kept a game's voice chat as the game's earlier add-on ran it.
 * @param kept - the keys it wrote ({@link earlierVoiceKeys}), at least one.
 * @param by - what wrote them, such as `the release`.
 * @returns the note.
 */
export function keptVoiceNote(kept: EarlierVoice, by: string): string {
  const keys = [...configValues(kept)].map(([key, value]) => `${key}=${value}`)
  return `Since WASD Multiplayer ${VOICE_ON_VERSION}, voice chat turns on by itself as a player hosts or joins, with an open microphone. This game was made with an earlier add-on, so ${by} kept its voice chat as it was by writing ${keys.join(' and ')} into res://${CONFIG_FILE}. To use the new defaults, make the game's voice controls fit them, such as its push-to-talk hint, then remove ${keys.length === 1 ? 'that key' : 'those keys'}.`
}

/** The keys of the `[wasd]` section that WASD Engine writes, in the order it writes them; the section's other keys are the game's. */
const CONFIG_KEYS = [
  'mode', 'max_players', 'api_origin', 'app_origin', 'game_id', 'version', 'voice', 'voice_party_radio', 'voice_auto_start', 'voice_push_to_talk',
] as const

/**
 * The value text of each key that WASD Engine writes ({@link CONFIG_KEYS}) and the configuration sets: a whole
 * configuration sets all but the voice keys it leaves undefined.
 * @param config - the configuration, or some of its keys.
 * @returns each key's text after `=`, in the order of {@link CONFIG_KEYS}.
 */
function configValues(config: Partial<MultiplayerConfig>): ReadonlyMap<string, string> {
  const values: Record<(typeof CONFIG_KEYS)[number], string | undefined> = {
    mode: config.mode === undefined ? undefined : quote(config.mode),
    max_players: config.maxPlayers === undefined ? undefined : String(config.maxPlayers),
    api_origin: config.apiOrigin === undefined ? undefined : quote(config.apiOrigin),
    app_origin: config.appOrigin === undefined ? undefined : quote(config.appOrigin),
    game_id: config.gameId === undefined ? undefined : quote(config.gameId),
    version: config.version === undefined ? undefined : String(config.version),
    voice: config.voice === undefined ? undefined : quote(config.voice),
    voice_party_radio: config.voicePartyRadio === undefined ? undefined : String(config.voicePartyRadio),
    voice_auto_start: config.voiceAutoStart === undefined ? undefined : String(config.voiceAutoStart),
    voice_push_to_talk: config.voicePushToTalk === undefined ? undefined : quote(config.voicePushToTalk),
  }
  return new Map(CONFIG_KEYS.flatMap((key) => {
    const value = values[key]
    return value === undefined ? [] : [[key, value] as const]
  }))
}

/**
 * Render a new `res://wasd_multiplayer.cfg`.
 * @param config - the configuration.
 * @returns the file's text.
 */
export function renderMultiplayerConfig(config: MultiplayerConfig): string {
  return renderValues(configValues(config))
}

/**
 * Render a new `res://wasd_multiplayer.cfg` of some keys.
 * @param values - each key's text after `=` ({@link configValues}).
 * @returns the file's text.
 */
function renderValues(values: ReadonlyMap<string, string>): string {
  return [
    '; WASD Multiplayer: how this game goes online. WASD Engine sets the keys below and keeps any others; Release fills in game_id.',
    '[wasd]',
    '',
    ...[...values].map(([key, value]) => `${key}=${value}`),
    '',
  ].join('\n')
}

/**
 * The text of a file of a project, such as its `res://wasd_multiplayer.cfg`.
 * @param projectDir - absolute folder holding `project.godot`.
 * @param file - the file's path in the project.
 * @returns the text, or undefined when the project has no such file.
 */
async function projectText(projectDir: string, file: string): Promise<string | undefined> {
  try {
    return await readFile(join(projectDir, file), 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

/**
 * Read a project's multiplayer configuration as the add-on reads it: each key of the `[wasd]` section of
 * `res://wasd_multiplayer.cfg` over the same key under `wasd_multiplayer/config/` in Project Settings, which
 * `project.godot` holds.
 * @param projectDir - absolute folder holding `project.godot`.
 * @param mode - a mode in place of the one they name, as for a setup that writes it.
 * @returns the configuration, or undefined when neither names a usable mode and `mode` is undefined.
 */
export async function readMultiplayerConfig(projectDir: string, mode?: MultiplayerMode): Promise<MultiplayerConfig | undefined> {
  const settings = sectionTexts(await projectText(projectDir, 'project.godot') ?? '', SETTINGS_SECTION, SETTINGS_PREFIX)
  const file = sectionTexts(await projectText(projectDir, CONFIG_FILE) ?? '', 'wasd')
  return configOf(new Map([...settings, ...file, ...mode === undefined ? [] : [['mode', quote(mode)] as const]]))
}

/**
 * Write a project's multiplayer configuration: into its `res://wasd_multiplayer.cfg` as {@link withMultiplayerConfig}
 * does, keeping the file's other keys, sections, and comments, or as a new file ({@link renderMultiplayerConfig}) when
 * the project has none or an empty one.
 * @param projectDir - absolute folder holding `project.godot`.
 * @param config - the configuration.
 */
export async function writeMultiplayerConfig(projectDir: string, config: MultiplayerConfig): Promise<void> {
  await writeValues(projectDir, configValues(config))
}

/**
 * Write some keys into a project's `res://wasd_multiplayer.cfg` as {@link writeMultiplayerConfig} writes a
 * configuration's.
 * @param projectDir - absolute folder holding `project.godot`.
 * @param values - each key's text after `=` ({@link configValues}).
 */
async function writeValues(projectDir: string, values: ReadonlyMap<string, string>): Promise<void> {
  const text = await projectText(projectDir, CONFIG_FILE)
  const written = text === undefined || text.trim() === '' ? renderValues(values) : withValues(text, values)
  // Replaced whole, so an export that reads it meanwhile never packs part of it.
  if (written !== text) await writeWhole(join(projectDir, CONFIG_FILE), written)
}

/** A `[section]`'s line range in a ConfigFile. */
interface Section {
  /** Index of the header line. */
  readonly header: number
  /** Index after the section's last line. */
  readonly end: number
}

function findSection(lines: readonly string[], name: string): Section | undefined {
  for (let index = 0; index < lines.length; index++) {
    const header = SECTION_LINE.exec(lines[index] as string)
    if (header === null || (header[1] as string).trim() !== name) continue
    let end = index + 1
    while (end < lines.length && SECTION_LINE.exec(lines[end] as string) === null) end++
    return { header: index, end }
  }
  return undefined
}

/**
 * Set one key of a ConfigFile section, adding the key at the end of the section, or the section at the end of the
 * file, when absent. The value must fit on one line.
 * @param lines - the file's lines; changed in place.
 * @param name - the section.
 * @param key - the key.
 * @param value - the value text after `=`.
 * @returns whether the file changed.
 */
function setKey(lines: string[], name: string, key: string, value: string): boolean {
  const section = findSection(lines, name)
  if (section === undefined) {
    while (lines.length > 0 && (lines.at(-1) as string).trim() === '') lines.pop()
    lines.push('', `[${name}]`, '', `${key}=${value}`, '')
    return true
  }
  for (let index = section.header + 1; index < section.end; index++) {
    const item = KEY_LINE.exec(lines[index] as string)
    if (item === null || (item[1] as string).trim() !== key) continue
    if ((item[2] as string).trim() === value) return false
    lines[index] = `${key}=${value}`
    return true
  }
  let insert = section.end
  while (insert > section.header + 1 && (lines[insert - 1] as string).trim() === '') insert--
  lines.splice(insert, 0, `${key}=${value}`)
  return true
}

/**
 * Write a configuration into the text of a `res://wasd_multiplayer.cfg`: each key that WASD Engine writes gets its value
 * wherever a `[wasd]` section holds it, a key the file lacks goes at the end of its first `[wasd]` section, or of a new
 * one at the end of the file, and every other line stays byte for byte, such as the section's other keys, other
 * sections, and comments. Lines are read one by one, as Godot writes the file; a value of another key that spans lines
 * can be misread.
 * @param text - the file's text.
 * @param config - the configuration.
 * @returns the new text, which equals `text` when it held the configuration already.
 */
export function withMultiplayerConfig(text: string, config: MultiplayerConfig): string {
  return withValues(text, configValues(config))
}

/**
 * Write some keys into the text of a `res://wasd_multiplayer.cfg` as {@link withMultiplayerConfig} writes a
 * configuration's.
 * @param text - the file's text.
 * @param values - each key's text after `=` ({@link configValues}).
 * @returns the new text.
 */
function withValues(text: string, values: ReadonlyMap<string, string>): string {
  const newline = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(/\r?\n/u)
  const found = new Set<string>()
  let section = ''
  for (let index = 0; index < lines.length; index++) {
    const header = SECTION_LINE.exec(lines[index] as string)
    if (header !== null) {
      section = (header[1] as string).trim()
      continue
    }
    const item = section === 'wasd' ? KEY_LINE.exec(lines[index] as string) : null
    if (item === null) continue
    const key = (item[1] as string).trim()
    const value = values.get(key)
    if (value === undefined) continue
    found.add(key)
    if ((item[2] as string).trim() !== value) lines[index] = `${key}=${value}`
  }
  for (const [key, value] of values) {
    if (!found.has(key)) setKey(lines, 'wasd', key, value)
  }
  const joined = lines.join(newline)
  return joined.endsWith(newline) ? joined : `${joined}${newline}`
}

/** The result of {@link stringList} for a value whose text ends inside the list, as when the next line continues it. */
const UNFINISHED = Symbol('unfinished')

/** The escapes of Godot's text format that stand for another character; any other escaped character stands for itself. */
const ESCAPES: Readonly<Record<string, string>> = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r' }

/**
 * The strings of a list of strings in Godot's text format, as `[editor_plugins] enabled` holds them: a
 * `PackedStringArray(...)`, its Godot 3 names `PoolStringArray(...)` and `StringArray(...)`, an array `[...]`, or a typed
 * array `Array[String]([...])`, with any whitespace between the parts and an optional comma after the last string.
 * @param value - the value text after `=`, its lines joined with `\n`.
 * @returns the strings in order; {@link UNFINISHED} when the text ends inside the list; undefined for any other value,
 *   text after the list, and a `\u` or `\U` escape.
 */
function stringList(value: string): string[] | typeof UNFINISHED | undefined {
  let at = 0
  // Whether a character other than whitespace is left, at `at`.
  const more = (): boolean => {
    while (at < value.length && /\s/u.test(value[at] as string)) at++
    return at < value.length
  }
  const quoted = (): string | typeof UNFINISHED | undefined => {
    let text = ''
    for (at++; at < value.length; at++) {
      const char = value[at] as string
      if (char === '"') {
        at++
        return text
      }
      if (char !== '\\') {
        text += char
        continue
      }
      at++
      const escaped = value[at]
      if (escaped === undefined) return UNFINISHED
      if (escaped === 'u' || escaped === 'U') return undefined
      text += ESCAPES[escaped] ?? escaped
    }
    return UNFINISHED
  }
  const items = (close: string): string[] | typeof UNFINISHED | undefined => {
    const found: string[] = []
    for (;;) {
      if (!more()) return UNFINISHED
      if (value[at] === close) break
      if (value[at] !== '"') return undefined
      const item = quoted()
      if (typeof item !== 'string') return item
      found.push(item)
      if (!more()) return UNFINISHED
      if (value[at] === ',') at++
      else if (value[at] !== close) return undefined
    }
    at++
    return found
  }
  // Each of `parts` in turn, each after any whitespace: true when all follow, undefined when another text does.
  const take = (...parts: string[]): true | typeof UNFINISHED | undefined => {
    for (const part of parts) {
      if (!more()) return UNFINISHED
      if (!value.startsWith(part, at)) return undefined
      at += part.length
    }
    return true
  }
  if (!more()) return UNFINISHED
  const name = /^[A-Za-z_]\w*/u.exec(value.slice(at))?.[0] ?? ''
  at += name.length
  let list: string[] | typeof UNFINISHED | undefined
  if (name === '') {
    const opened = take('[')
    list = opened === true ? items(']') : opened
  } else if (name === 'PackedStringArray' || name === 'PoolStringArray' || name === 'StringArray') {
    const opened = take('(')
    list = opened === true ? items(')') : opened
  } else if (name === 'Array') {
    const opened = take('[', 'String', ']', '(', '[')
    list = opened === true ? items(']') : opened
    const closed = Array.isArray(list) ? take(')') : true
    if (closed !== true) return closed
  } else {
    return undefined
  }
  if (!Array.isArray(list)) return list
  return more() ? undefined : list
}

/**
 * The refusal of a `project.godot` whose `[editor_plugins] enabled` {@link stringList} cannot read.
 * @returns the error.
 */
function unreadablePlugins(): MultiplayerSetupError {
  return new MultiplayerSetupError('The setup changed nothing: [editor_plugins] enabled in project.godot is not a list of plugin paths that the setup reads, so adding the add-on\'s plugin could lose the plugins it enables. Make it a list such as PackedStringArray("res://addons/a/plugin.cfg", "res://addons/b/plugin.cfg"), then call wasd_multiplayer_setup again.', 'WASD_MULTIPLAYER_EDITOR_PLUGINS_UNREADABLE')
}

/**
 * The plugins that `[editor_plugins] enabled` turns on, and the lines that hold the key, whose value may go on over
 * further lines, including one that reads like a section header, as Godot reads them.
 * @param lines - the file's lines.
 * @returns the plugins, with the first line and the line after the last; no lines when the file lacks the key.
 * @throws {MultiplayerSetupError} `WASD_MULTIPLAYER_EDITOR_PLUGINS_UNREADABLE` when the value is not a list of strings
 *   that {@link stringList} reads, or the file ends before the list does.
 */
function enabledPlugins(lines: readonly string[]): { readonly plugins: readonly string[]; readonly lines?: readonly [number, number] } {
  const section = findSection(lines, 'editor_plugins')
  if (section === undefined) return { plugins: [] }
  for (let index = section.header + 1; index < section.end; index++) {
    const item = KEY_LINE.exec(lines[index] as string)
    if (item === null || (item[1] as string).trim() !== 'enabled') continue
    let value = item[2] as string
    for (let end = index + 1; ; end++) {
      const plugins = stringList(value)
      if (Array.isArray(plugins)) return { plugins, lines: [index, end] }
      if (plugins === undefined || end === lines.length) throw unreadablePlugins()
      value = `${value}\n${lines[end] as string}`
    }
  }
  return { plugins: [] }
}

/**
 * Turn the add-on on in a `project.godot` text: the `WasdMultiplayer` autoload and the editor plugin. The plugins that
 * `[editor_plugins] enabled` already turns on stay, in any form of a list of strings that Godot reads, written on one
 * line as a `PackedStringArray` when the add-on's plugin joins them.
 * @param text - the file's text.
 * @returns the new text, which equals `text` when both were on already.
 * @throws {MultiplayerSetupError} `WASD_MULTIPLAYER_EDITOR_PLUGINS_UNREADABLE` when `[editor_plugins] enabled` holds
 *   another value, which the add-on's plugin would replace.
 */
export function withMultiplayerAddon(text: string): string {
  const newline = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(/\r?\n/u)
  setKey(lines, 'autoload', AUTOLOAD_NAME, AUTOLOAD_VALUE)
  const enabled = enabledPlugins(lines)
  if (!enabled.plugins.includes(PLUGIN_PATH)) {
    const value = `PackedStringArray(${[...enabled.plugins, PLUGIN_PATH].map(quote).join(', ')})`
    if (enabled.lines === undefined) setKey(lines, 'editor_plugins', 'enabled', value)
    else lines.splice(enabled.lines[0], enabled.lines[1] - enabled.lines[0], `enabled=${value}`)
  }
  const joined = lines.join(newline)
  return joined.endsWith(newline) ? joined : `${joined}${newline}`
}

/**
 * Turn microphone input on in a `project.godot` text (`audio/driver/enable_input`), which a desktop build's voice chat
 * reads the microphone through; a desktop export then names the microphone in its macOS privacy settings.
 * @param text - the file's text.
 * @returns the new text, which equals `text` when input was on already.
 */
export function withAudioInput(text: string): string {
  const newline = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(/\r?\n/u)
  if (!setKey(lines, 'audio', 'driver/enable_input', 'true')) return text
  const joined = lines.join(newline)
  return joined.endsWith(newline) ? joined : `${joined}${newline}`
}

/** Endings of the files Godot keeps beside a project's files: a script's UID, an asset's import settings. */
const GODOT_SIDECARS = ['.uid', '.import'] as const

/** The add-on's entries in a folder ({@link addonEntries}). */
interface AddonEntries {
  /** Each regular file's absolute path, by its forward-slash path in the folder. */
  readonly files: ReadonlyMap<string, string>
  /** The forward-slash paths of the entries that are neither regular files nor folders, such as links. */
  readonly links: ReadonlySet<string>
}

/**
 * The add-on's entries in a folder, without hidden entries, the `.i18n.yaml` translation records of this repository's
 * documentation, and the files Godot keeps beside a project's files ({@link GODOT_SIDECARS}). Each entry is read as it
 * is: a link inside the folder is one of {@link AddonEntries.links}, and the walk never enters it, while the folder
 * itself may be a link, which a project's copy follows only inside the project ({@link linkedFolder}). Reads go
 * through `node:fs/promises`, which Electron's `app.asar` support resolves, so the folder may sit inside a packaged
 * Desktop app.
 * @param folder - absolute folder.
 * @returns its files and its other entries; none when the folder does not exist.
 */
async function addonEntries(folder: string): Promise<AddonEntries> {
  const files = new Map<string, string>()
  const links = new Set<string>()
  const walk = async (dir: string, prefix: string): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true }).catch((error: unknown) => {
      // A project without the folder has none of the add-on's files.
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    })
    for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
      if (entry.name.startsWith('.') || entry.name.endsWith('.i18n.yaml')) continue
      if (GODOT_SIDECARS.some(ending => entry.name.endsWith(ending))) continue
      const path = `${prefix}${entry.name}`
      if (entry.isDirectory()) await walk(join(dir, entry.name), `${path}/`)
      else if (entry.isFile()) files.set(path, join(dir, entry.name))
      else links.add(path)
    }
  }
  await walk(folder, '')
  return { files, links }
}

/** A project's copy of the add-on as a copy over it finds it. */
interface PresentCopy extends AddonEntries {
  /** The {@link addonFileDigest} of each regular file, by its path in the folder. */
  readonly digests: ReadonlyMap<string, string>
  /** The version its `plugin.cfg` names. */
  readonly version: string | undefined
}

/**
 * Read a project's copy of the add-on.
 * @param folder - absolute add-on folder.
 * @param version - the version its `plugin.cfg` names ({@link copyVersion}).
 * @returns its entries and their digests; none when the folder does not exist.
 */
async function presentCopy(folder: string, version: string | undefined): Promise<PresentCopy> {
  const entries = await addonEntries(folder)
  const digests = new Map<string, string>()
  for (const [path, file] of entries.files) digests.set(path, addonFileDigest(path, await readFile(file)))
  return { ...entries, digests, version }
}

/**
 * The version an add-on folder's `plugin.cfg` names.
 * @param folder - absolute add-on folder.
 * @returns the version, or undefined when the folder has no `plugin.cfg` or it names none.
 */
async function copyVersion(folder: string): Promise<string | undefined> {
  try {
    return pluginVersion(await readFile(join(folder, 'plugin.cfg'), 'utf8'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

/**
 * Whether add-on version `older` comes before `newer`, comparing their dot-separated whole numbers in order.
 * @param older - a version, such as `1.2.0`.
 * @param newer - another version.
 * @returns true when `older` is the earlier version; false when either is not dot-separated whole numbers.
 */
export function olderAddonVersion(older: string, newer: string): boolean {
  const parse = (version: string): number[] | undefined => /^\d+(?:\.\d+)*$/u.test(version) ? version.split('.').map(Number) : undefined
  const left = parse(older)
  const right = parse(newer)
  if (left === undefined || right === undefined) return false
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0)
    if (difference !== 0) return difference < 0
  }
  return false
}

/** Whether a path in the add-on folder is one of its examples, or their folder, which a game may adapt where they are. */
function isExample(path: string): boolean {
  return path === 'examples' || path.startsWith('examples/')
}

/**
 * Whether a path in the add-on folder is the game's to change: an example ({@link isExample}), or a Markdown file, which
 * documents the add-on. The other paths are the add-on's own code.
 */
function isAdaptable(path: string): boolean {
  return isExample(path) || extname(path) === '.md'
}

/**
 * The first of a copy's links on the way to a path: one of the path's folders, or the path itself.
 * @param path - a path in the add-on folder.
 * @param links - the copy's entries that are neither files nor folders ({@link AddonEntries.links}).
 * @returns the link's path, or undefined when none is on the way.
 */
function linkOnTheWay(path: string, links: ReadonlySet<string>): string | undefined {
  const parts = path.split('/')
  for (let end = 1; end <= parts.length; end++) {
    const way = parts.slice(0, end).join('/')
    if (links.has(way)) return way
  }
  return undefined
}

/** The backup of the add-on's own files that a copy replaced although the game had changed them. */
export interface AddonBackup {
  /** Project-relative backup folder, `.wasdengine/backups/wasd_multiplayer/<time>` ({@link ADDON_BACKUPS_DIR}). */
  readonly folder: string
  /**
   * The forward-slash paths in the add-on folder that the backup keeps, each at `<folder>/addons/wasd_multiplayer/<path>`:
   * a copy of each file the game changed, and each link that stood in place of a file of the add-on or of one of its
   * folders, kept so that it leads where it led ({@link keepInBackup}).
   */
  readonly files: readonly string[]
}

/** What copying the shipped add-on into a project wrote, kept, and backed up. */
export interface AddonCopy {
  /** The files written, as forward-slash paths in the add-on folder. */
  readonly written: readonly string[]
  /**
   * The game's own entries that stayed as they were: example and Markdown files it changed or added, links in their
   * place, and files and links it added beside the add-on's own.
   */
  readonly kept: readonly string[]
  /** The add-on's own files that the game changed and the copy replaced; absent when it replaced none. */
  readonly backup?: AddonBackup
}

/**
 * The codes of a setup's refusals ({@link MultiplayerSetupError}), each made before the setup changed the add-on's folder
 * or `project.godot`:
 * - `WASD_MULTIPLAYER_OUTSIDE_PROJECT`: `addons/` or the add-on's folder is a link that leads outside the project or to
 *   no folder, or a folder of the backups is a link that leads outside the project; make it a folder of the project.
 * - `WASD_MULTIPLAYER_LINK_REFUSED`: the system refused to make the link that keeps one of the game's links in the
 *   backup, as Windows does outside Developer Mode; turn that on, or replace the game's link with a copy of what it
 *   leads to.
 * - `WASD_MULTIPLAYER_EDITOR_PLUGINS_UNREADABLE`: `[editor_plugins] enabled` in `project.godot` is not a list of plugin
 *   paths that {@link withMultiplayerAddon} reads; make it a `PackedStringArray` of them.
 */
export type MultiplayerSetupErrorCode = 'WASD_MULTIPLAYER_OUTSIDE_PROJECT' | 'WASD_MULTIPLAYER_LINK_REFUSED' | 'WASD_MULTIPLAYER_EDITOR_PLUGINS_UNREADABLE'

/** A setup that refused to install the add-on, with a message for the model that says what to do. */
export class MultiplayerSetupError extends HarnessError {
  override readonly code: MultiplayerSetupErrorCode

  /**
   * @param message - what stopped the setup and what to do.
   * @param code - the refusal's code.
   * @param options - the failure that caused it.
   */
  constructor(message: string, code: MultiplayerSetupErrorCode, options?: ErrorOptions) {
    super(message, code, options)
    this.name = 'MultiplayerSetupError'
    this.code = code
  }
}

/**
 * Whether a real path lies outside a project.
 * @param root - the project folder's real path.
 * @param real - the real path.
 * @returns true when `real` is neither `root` nor inside it.
 */
function leadsOutside(root: string, real: string): boolean {
  const rest = relative(root, real)
  return rest === '..' || rest.startsWith(`..${sep}`) || isAbsolute(rest)
}

/**
 * Make the folders of {@link ADDON_BACKUPS_DIR} in a project one at a time, each checked by its real path, so that no
 * folder is made and no backup kept outside the project.
 * @param projectDir - absolute folder holding `project.godot`.
 * @returns the real path of each folder on the way, `.wasdengine` first.
 * @throws {MultiplayerSetupError} `WASD_MULTIPLAYER_OUTSIDE_PROJECT` when one of the folders is a link that leads outside
 *   the project, before anything changes outside it.
 */
async function backupFolders(projectDir: string): Promise<string[]> {
  const root = await realpath(projectDir)
  const segments = ADDON_BACKUPS_DIR.split('/')
  const reals: string[] = []
  for (const [index, segment] of segments.entries()) {
    const next = join(reals.at(-1) ?? root, segment)
    try {
      await mkdir(next)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
    const real = await realpath(next)
    if (leadsOutside(root, real)) {
      throw new MultiplayerSetupError(`The setup changed nothing: ${segments.slice(0, index + 1).join('/')} in ${projectDir} leads outside the project, to ${real}, where the setup would keep the game's versions of the add-on files it replaces. Make it a folder of the project, then call wasd_multiplayer_setup again.`, 'WASD_MULTIPLAYER_OUTSIDE_PROJECT')
    }
    reals.push(real)
  }
  return reals
}

/** A folder on the way to a project's folder that is a link leading outside the project or to no folder ({@link linkedFolder}). */
export interface LinkedFolder {
  /** Its path in the project, with forward slashes, such as `addons` or `addons/wasd_multiplayer`. */
  readonly folder: string
  /** Where the link leads: its real path, or the absolute path of its target when no folder is there. */
  readonly target: string
  /** True when the link leads to a folder outside the project, false when it leads to no folder. */
  readonly outside: boolean
}

/**
 * The first of the folders on the way to a project's folder, such as `addons` and then `addons/wasd_multiplayer` for the
 * add-on's, that is a link leading outside the project or to no folder. Each is checked by its real path, as
 * {@link backupFolders} checks the backup's, so a link that stays inside the project counts as a folder of the project.
 * The check reads nothing through a link; a folder outside the project may be one that other projects link to, which
 * writing there would change for all of them.
 * @param projectDir - absolute folder holding `project.godot`.
 * @param path - the folder's path in the project, with forward slashes, such as {@link ADDON_DIR}.
 * @returns the folder and where it leads, or undefined when each folder is the project's or absent.
 */
export async function linkedFolder(projectDir: string, path: string): Promise<LinkedFolder | undefined> {
  const root = await realpath(projectDir)
  const segments = path.split('/')
  for (let end = 1; end <= segments.length; end++) {
    const folder = segments.slice(0, end).join('/')
    const absolute = join(projectDir, ...segments.slice(0, end))
    let real: string
    try {
      real = await realpath(absolute)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'ENOENT' && code !== 'ELOOP') throw error
      // Absent, the folder is the setup's to make in the project; a link to a missing path, or in a loop, leads to no
      // folder.
      const absent = await lstat(absolute).then(() => false, (missing: unknown) => {
        if ((missing as NodeJS.ErrnoException).code === 'ENOENT') return true
        throw missing
      })
      if (absent) return undefined
      return { folder, target: resolve(await realpath(dirname(absolute)), await readlink(absolute)), outside: false }
    }
    if (leadsOutside(root, real)) return { folder, target: real, outside: true }
  }
  return undefined
}

/**
 * Keep the entries of the add-on's folder that a copy replaces in a new backup folder ({@link newBackup}), in two steps,
 * so that a backup that fails leaves the add-on's folder as it was. First the backup gets a copy of each file, and for
 * each link with a relative target, which would lead elsewhere from the backup's folder, a link to that target resolved
 * against the real folder that holds the game's link; then `beforeChange` runs. Only then do the other entries that are
 * neither files nor folders, such as a link with an absolute target, move to the backup as they are, and the game's
 * links that the backup made again go. Files stay in place until the shipped ones replace them whole, so a copy that
 * stops part way leaves no file out.
 * @param projectDir - absolute folder holding `project.godot`.
 * @param backup - the project-relative backup folder, which is empty.
 * @param paths - forward-slash paths in the add-on's folder to keep.
 * @param links - the add-on folder's entries that are neither files nor folders ({@link AddonEntries.links}).
 * @param beforeChange - the end of the first step, which runs once the backup can no longer refuse and changes nothing
 *   when it fails.
 * @throws {MultiplayerSetupError} `WASD_MULTIPLAYER_LINK_REFUSED` when the system refuses to make a link, as Windows does
 *   outside Developer Mode. On that and any other failure of the first step, the backup folder goes and the add-on's
 *   folder stays as it was.
 */
async function keepInBackup(
  projectDir: string, backup: string, paths: readonly string[], links: ReadonlySet<string>, beforeChange: () => Promise<void>,
): Promise<void> {
  const destination = join(projectDir, ADDON_DIR)
  const moves: (readonly [string, string])[] = []
  const remade: string[] = []
  try {
    for (const path of paths) {
      const from = join(destination, ...path.split('/'))
      const to = join(projectDir, ...`${backup}/${ADDON_DIR}/${path}`.split('/'))
      await mkdir(dirname(to), { recursive: true })
      const target = links.has(path) && (await lstat(from)).isSymbolicLink() ? await readlink(from) : undefined
      if (!links.has(path)) await copyFile(from, to, constants.COPYFILE_EXCL)
      else if (target === undefined || isAbsolute(target)) moves.push([from, to])
      else {
        await remakeLink(path, resolve(await realpath(dirname(from)), target), to)
        remade.push(from)
      }
    }
    await beforeChange()
  } catch (error) {
    // The new backup folder is all that changed, so it goes too.
    await rm(join(projectDir, ...backup.split('/')), { recursive: true, force: true })
    throw error
  }
  for (const [from, to] of moves) await rename(from, to)
  for (const from of remade) await rm(from)
}

/**
 * Make the link of the backup that keeps a link of the game's.
 * @param path - the game's link, as a forward-slash path in the add-on's folder.
 * @param target - absolute path where the game's link leads.
 * @param to - absolute path in the backup, whose folder exists.
 * @throws {MultiplayerSetupError} `WASD_MULTIPLAYER_LINK_REFUSED` when the system refuses to make the link.
 */
async function remakeLink(path: string, target: string, to: string): Promise<void> {
  try {
    await symlink(target, to)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EPERM') throw error
    throw new MultiplayerSetupError(`The setup changed nothing: the system refused to make the link in the backup folder that keeps ${ADDON_DIR}/${path}, the game's link to ${target}. On Windows, turn on Developer Mode, which lets programs make links, or replace ${ADDON_DIR}/${path} with a copy of what it leads to; then call wasd_multiplayer_setup again.`, 'WASD_MULTIPLAYER_LINK_REFUSED', { cause: error })
  }
}

/**
 * Make a new backup folder of the add-on in {@link ADDON_BACKUPS_DIR}, named by the time, with `-2`, `-3`, and so on
 * added when an earlier backup took the name. A `.gitignore` in `.wasdengine/backups/` keeps the backups out of version
 * control, as it does the game add-ons' backups there.
 * @param projectDir - absolute folder holding `project.godot`.
 * @returns the project-relative backup folder.
 * @throws {MultiplayerSetupError} when a folder on the way leads outside the project ({@link backupFolders}).
 */
async function newBackup(projectDir: string): Promise<string> {
  const reals = await backupFolders(projectDir)
  const parent = reals.at(-1) as string
  try {
    // Exclusive creation keeps a .gitignore that is there, and never writes through a link in its place.
    await writeFile(join(reals.at(-2) as string, '.gitignore'), '*\n', { flag: 'wx' })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
  const stamp = new Date().toISOString().replaceAll(':', '-')
  for (let count = 1; ; count++) {
    const name = count === 1 ? stamp : `${stamp}-${String(count)}`
    try {
      await mkdir(join(parent, name))
      return `${ADDON_BACKUPS_DIR}/${name}`
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
}

/**
 * Copy the shipped add-on's files over a project's add-on folder. An example or a Markdown file that the game changed
 * stays, and so does a link in its place or in place of its folder, and so does the removal of an example that the
 * copy's version shipped; a file of an earlier add-on that the shipped one leaves out goes, with the files Godot keeps
 * beside it; files and links of the game's own stay. A file of the add-on's own code that the game changed, and a link
 * in place of such a file or of its folder, first go to a new backup folder of the add-on, the files as copies and the
 * links so that they lead where they led ({@link keepInBackup}), so the copy never writes through a link. Each file is
 * replaced whole, and `plugin.cfg` last, so a copy that stops part way still names the version it replaces and the next
 * one finishes it. The caller has checked that `addons/` and the add-on's folder lead nowhere outside the project
 * ({@link linkedFolder}). The voice keys that keep the game's voice chat as its earlier add-on ran it go into
 * `res://wasd_multiplayer.cfg` once nothing can refuse the copy, before it changes the add-on's folder: they change
 * nothing for the earlier add-on, and a failure of the copy, or of a step after it, leaves them in place, where a later
 * copy that finds the shipped version would write none.
 * @param projectDir - absolute folder holding `project.godot`.
 * @param shipped - the shipped add-on's files ({@link addonEntries}).
 * @param present - the project's copy, empty for a project without one.
 * @param voice - the voice keys to write ({@link earlierVoiceKeys}), none for a game that keeps no earlier voice chat.
 * @returns what was written, kept, and backed up.
 * @throws {MultiplayerSetupError} when the copy needs a backup and its folder leads outside the project
 *   ({@link backupFolders}), or the system refuses a link of the backup ({@link keepInBackup}); the add-on folder and
 *   `res://wasd_multiplayer.cfg` stay as they were then.
 */
async function copyAddon(
  projectDir: string, shipped: ReadonlyMap<string, string>, present: PresentCopy, voice: EarlierVoice,
): Promise<AddonCopy> {
  const destination = join(projectDir, ADDON_DIR)
  const kept = new Set<string>()
  const replaced = new Set<string>()
  const writes: (readonly [string, string])[] = []
  const order = [...shipped].sort(([left], [right]) => Number(left === 'plugin.cfg') - Number(right === 'plugin.cfg') || left.localeCompare(right))
  for (const [path, file] of order) {
    const link = linkOnTheWay(path, present.links)
    const digest = present.digests.get(path)
    if (isAdaptable(path)) {
      // An example or a Markdown file the game changed stays, and so does the removal of an example its version shipped.
      const adapted = link !== undefined || (digest !== undefined && !isShippedAddonFile(path, digest))
      const removed = link === undefined && digest === undefined && isExample(path)
        && present.version !== undefined && shippedAddonHas(present.version, path)
      if (adapted) kept.add(link ?? path)
      if (adapted || removed) continue
    } else if (link !== undefined) replaced.add(link)
    else if (digest !== undefined && !isShippedAddonFile(path, digest)) replaced.add(path)
    writes.push([path, file])
  }
  const voiceKeys = configValues(voice)
  const keepVoice = async (): Promise<void> => {
    if (voiceKeys.size > 0) await writeValues(projectDir, voiceKeys)
  }
  const backup = replaced.size === 0 ? undefined : await newBackup(projectDir)
  if (backup === undefined) await keepVoice()
  else await keepInBackup(projectDir, backup, [...replaced].sort(), present.links, keepVoice)
  const written: string[] = []
  for (const [path, file] of writes) {
    const target = join(destination, ...path.split('/'))
    await mkdir(dirname(target), { recursive: true })
    await writeWhole(target, await readFile(file))
    written.push(path)
  }
  for (const [path, digest] of present.digests) {
    if (shipped.has(path)) continue
    if (isShippedAddonFile(path, digest)) {
      for (const ending of ['', ...GODOT_SIDECARS]) await rm(join(destination, ...`${path}${ending}`.split('/')), { force: true })
    } else kept.add(path)
  }
  for (const path of present.links) if (!replaced.has(path)) kept.add(path)
  return {
    written,
    kept: [...kept].sort(),
    ...backup === undefined ? {} : { backup: { folder: backup, files: [...replaced].sort() } },
  }
}

/**
 * Install the shipped add-on into a project, over any copy it has: the setup's copy, which replaces the add-on's own
 * code whatever its version and changes, after keeping the files of it that the game changed in a backup folder, and
 * keeps the example and Markdown files the game changed and the files it added ({@link copyAddon}). Over an add-on
 * before {@link VOICE_ON_VERSION}, it writes the voice keys that keep the game's voice chat as that add-on ran it
 * ({@link earlierVoiceKeys}) before it changes the add-on's folder, as a release's update does. It refuses `addons/` or
 * the add-on's folder when that is a link leading outside the project or to no folder ({@link linkedFolder}), before it
 * reads anything there.
 * @param projectDir - absolute folder holding `project.godot`.
 * @param source - absolute folder of the shipped add-on.
 * @param config - the project's configuration before the setup, for a game that keeps voice chat; absent for a game
 *   that the setup leaves without voice chat, which keeps no earlier voice keys.
 * @returns what was written, kept, and backed up, and the voice keys it wrote.
 * @throws {MultiplayerSetupError} with the project as it was: `WASD_MULTIPLAYER_OUTSIDE_PROJECT` when `addons/` or the
 *   add-on's folder is a link leading outside the project or to no folder, or when the files the game changed need a
 *   backup and `.wasdengine/backups/wasd_multiplayer/` leads outside the project; `WASD_MULTIPLAYER_LINK_REFUSED` when the
 *   system refuses a link of the backup ({@link keepInBackup}).
 */
export async function installMultiplayerAddon(projectDir: string, source: string, config?: MultiplayerConfig): Promise<AddonInstall> {
  const linked = await linkedFolder(projectDir, ADDON_DIR)
  if (linked !== undefined) {
    const where = linked.outside
      ? `leads outside the project, to ${linked.target}, where the setup would write the add-on's files and change them for every project that links there`
      : `is a link to ${linked.target}, where no folder exists`
    throw new MultiplayerSetupError(`The setup changed nothing: ${linked.folder} in ${projectDir} ${where}. Make it a folder of the project, then call wasd_multiplayer_setup again.`, 'WASD_MULTIPLAYER_OUTSIDE_PROJECT')
  }
  const destination = join(projectDir, ADDON_DIR)
  const present = await presentCopy(destination, await copyVersion(destination))
  // A folder without the main script holds no add-on whose voice chat the game could keep.
  const had = present.files.has(MAIN_SCRIPT) || present.links.has(MAIN_SCRIPT)
  const keptVoice = had ? earlierVoiceKeys(config, present.version) : {}
  const copied = await copyAddon(projectDir, (await addonEntries(source)).files, present, keptVoice)
  return { ...copied, ...configValues(keptVoice).size === 0 ? {} : { keptVoice } }
}

/** What the setup's install of the add-on did ({@link installMultiplayerAddon}). */
export interface AddonInstall extends AddonCopy {
  /**
   * The voice keys the install wrote to keep the game's voice chat as its earlier add-on ran it
   * ({@link earlierVoiceKeys}); absent when it wrote none.
   */
  readonly keptVoice?: EarlierVoice
}

/** What a release's update of a project's older add-on did ({@link updateMultiplayerAddon}). */
export type AddonUpdate =
  /**
   * The project has the shipped add-on now; `kept` names the game's own files that stayed ({@link AddonCopy.kept}), and
   * `keptVoice` the voice keys the update wrote to keep the game's voice chat as its earlier add-on ran it
   * ({@link earlierVoiceKeys}).
   */
  | { readonly outcome: 'updated'; readonly from?: string; readonly to: string; readonly kept: readonly string[]; readonly keptVoice?: EarlierVoice }
  /**
   * The project's copy stayed as it was, because the game changed or added the entries `changed` of the add-on's own
   * code: files, or links in place of a file or a folder.
   */
  | { readonly outcome: 'changed'; readonly from?: string; readonly to: string; readonly changed: readonly string[] }
  /**
   * The project's copy stayed as it was because `folder`, `addons` or `addons/wasd_multiplayer`, is a link that leads
   * outside the project, to `target`, where an update would change the add-on of every project that links there. Of
   * that copy the update read only `plugin.cfg`, whose version `from`, or none, is older than `to`.
   */
  | { readonly outcome: 'linked'; readonly from?: string; readonly to: string; readonly folder: string; readonly target: string }

/**
 * Bring a project's add-on up to the shipped one when its `plugin.cfg` names an older version, or none, and every entry
 * of its own code is a file that WASD Engine shipped ({@link isShippedAddonFile}), never a link; the examples and the
 * Markdown files do not count, and the copy keeps the ones the game changed, and the examples it removed
 * ({@link copyAddon}). The update thus replaces no file that the game changed, and needs no backup. Over an add-on
 * before {@link VOICE_ON_VERSION}, it first writes the voice keys that keep the game's voice chat as that add-on ran
 * it ({@link earlierVoiceKeys}). A project whose
 * `addons/` or add-on folder is a link leading outside the project keeps its copy, of which the update reads only
 * `plugin.cfg`, as the builds do, so that it reports an older copy and says nothing of a current one
 * ({@link linkedFolder}).
 * @param projectDir - absolute folder holding `project.godot`.
 * @param source - absolute folder of the shipped add-on.
 * @returns the update, or why the copy stayed; undefined when the project has no add-on or one as new as the shipped one.
 * @throws {Error} when the shipped add-on's `plugin.cfg` names no version.
 */
export async function updateMultiplayerAddon(projectDir: string, source: string): Promise<AddonUpdate | undefined> {
  if (!await hasMultiplayerAddon(projectDir)) return undefined
  const to = pluginVersion(await readFile(join(source, 'plugin.cfg'), 'utf8'))
  if (to === undefined) throw new Error(`${join(source, 'plugin.cfg')} names no version.`)
  const destination = join(projectDir, ADDON_DIR)
  // The version reads through links, as the builds read the add-on.
  const from = await copyVersion(destination)
  if (from !== undefined && !olderAddonVersion(from, to)) return undefined
  const named = from === undefined ? {} : { from }
  // The main script is there, so a link on the way leads to a folder.
  const linked = await linkedFolder(projectDir, ADDON_DIR)
  if (linked !== undefined) return { outcome: 'linked', ...named, to, folder: linked.folder, target: linked.target }
  const present = await presentCopy(destination, from)
  const changed = [
    ...[...present.digests].filter(([path, digest]) => !isAdaptable(path) && !isShippedAddonFile(path, digest)).map(([path]) => path),
    ...[...present.links].filter(path => !isAdaptable(path)),
  ].sort()
  if (changed.length > 0) return { outcome: 'changed', ...named, to, changed }
  const keptVoice = earlierVoiceKeys(await readMultiplayerConfig(projectDir), from)
  const { kept } = await copyAddon(projectDir, (await addonEntries(source)).files, present, keptVoice)
  return { outcome: 'updated', ...named, to, kept, ...configValues(keptVoice).size === 0 ? {} : { keptVoice } }
}

/**
 * Whether a project has the add-on's main script.
 * @param projectDir - absolute folder holding `project.godot`.
 * @returns true when `res://addons/wasd_multiplayer/wasd_multiplayer.gd` is a file.
 */
export async function hasMultiplayerAddon(projectDir: string): Promise<boolean> {
  try {
    return (await stat(join(projectDir, ADDON_DIR, MAIN_SCRIPT))).isFile()
  } catch {
    // A project without the add-on's folder has no add-on.
    return false
  }
}

/**
 * The version of a project's add-on as its builds carry it: read through links, which Godot's exports follow.
 * @param projectDir - absolute folder holding `project.godot`.
 * @returns the version its `plugin.cfg` names, or undefined when the project has no add-on ({@link hasMultiplayerAddon})
 *   or its `plugin.cfg` names none.
 */
export async function multiplayerAddonVersion(projectDir: string): Promise<string | undefined> {
  return await hasMultiplayerAddon(projectDir) ? await copyVersion(join(projectDir, ADDON_DIR)) : undefined
}

/**
 * The add-on version a `plugin.cfg` names.
 * @param text - the file's text.
 * @returns the version, or undefined when it names none.
 */
export function pluginVersion(text: string): string | undefined {
  return /^version="([^"]*)"/mu.exec(text)?.[1]
}
